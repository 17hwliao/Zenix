const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

if (!process.env.ZENIX_TEST_USER_DATA || !process.env.ZENIX_TEST_UI_URL) {
  throw Error('Isolated mobile companion fixture is required');
}

app.setPath('userData', process.env.ZENIX_TEST_USER_DATA);
app.disableHardwareAcceleration();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

app.whenReady().then(async () => {
  const window = new BrowserWindow({
    show: false,
    useContentSize: true,
    width: 360,
    height: 740,
    webPreferences: {
      offscreen: true,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  const evaluate = code => window.webContents.executeJavaScript(code, true);
  const wait = async (code, attempts = 400) => {
    for (let index = 0; index < attempts; index += 1) {
      if (await evaluate(code)) return;
      await sleep(50);
    }
    throw Error('Mobile companion timeout: ' + code);
  };
  const resize = async (width, height) => {
    window.setContentSize(width, height);
    const actual = window.getContentSize();
    await wait(`Math.abs(innerWidth-${actual[0]})<=1&&Math.abs(innerHeight-${actual[1]})<=1`);
  };
  const measure = () => evaluate(`(()=>{
    const character=document.querySelector('.assistant-corner-character');
    const layer=document.querySelector('.assistant-corner-layer');
    const mini=document.querySelector('.mobile-mini:not([inert])');
    const nav=document.querySelector('.mobile-nav:not([inert])');
    const ground=mini||nav;
    if(!character||!layer||!ground)return{missing:true};
    const rect=node=>{const value=node.getBoundingClientRect();return{left:value.left,top:value.top,right:value.right,bottom:value.bottom,width:value.width,height:value.height};};
    return{
      viewport:{width:innerWidth,height:innerHeight},
      character:rect(character),
      ground:{kind:mini?'playback':'navigation',rect:rect(ground)},
      gap:rect(ground).top-rect(character).bottom,
      conversationOpen:Boolean(document.querySelector('.assistant-chat')),
      callCount:window.fixture?.calls?.length||0,
    };
  })()`);
  const assertGrounded = async label => {
    await wait('!document.querySelector(".assistant-corner-character canvas:not([data-renderer])")');
    let sample;
    for (let attempt = 0; attempt < 80; attempt += 1) {
      sample = await measure();
      if (!sample.missing && Math.abs(sample.gap) <= 2) break;
      await sleep(50);
    }
    assert.equal(sample.missing, undefined, label + ' companion surfaces are mounted: ' + JSON.stringify(sample));
    assert(Math.abs(sample.gap) <= 2, label + ' feet align to the active dock: ' + JSON.stringify(sample));
    assert(sample.character.left >= -1 && sample.character.right <= sample.viewport.width + 1, label + ' stays horizontally visible');
    assert(sample.character.top >= -1 && sample.character.bottom <= sample.viewport.height + 1, label + ' stays vertically visible');
    return sample;
  };
  const assertAssistantSuppressed = async label => {
    await wait('document.querySelector(".assistant-conversation")?.hidden===true');
    const sample = await evaluate(`(()=>{
      const assistant=document.querySelector('.assistant-conversation');
      const character=document.querySelector('.assistant-corner-character');
      const rect=character.getBoundingClientRect();
      const hit=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2);
      return{
        hidden:assistant.hidden,
        display:getComputedStyle(assistant).display,
        pointerEvents:getComputedStyle(assistant).pointerEvents,
        hitInsideAssistant:Boolean(hit?.closest('.assistant-conversation')),
      };
    })()`);
    assert.equal(sample.hidden,true,label+' assistant surface is hidden');
    assert.equal(sample.display,'none',label+' assistant has no rendered box');
    assert.equal(sample.pointerEvents,'none',label+' assistant cannot intercept input');
    assert.equal(sample.hitInsideAssistant,false,label+' topmost hit does not belong to the assistant');
    return sample;
  };
  const assertAssistantAvailable = async label => {
    await wait('document.querySelector(".assistant-conversation")?.hidden===false');
    const visible = await evaluate(`(()=>{
      const assistant=document.querySelector('.assistant-conversation');
      return assistant&&getComputedStyle(assistant).display!=='none';
    })()`);
    assert.equal(visible,true,label+' assistant returns after the modal surface closes');
  };

  await window.loadURL('about:blank');
  // Windows Server CI runners disable OS animations by default; emulate
  // standard motion via CDP BEFORE loading the app so framer-motion's
  // useReducedMotion() initializes with no-preference from first paint.
  window.webContents.debugger.attach('1.3');
  await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
  });
  await window.loadURL(process.env.ZENIX_TEST_UI_URL);
  await wait('window.fixture&&!document.querySelector(".mobile-boot,.zenix-intro")', 600);
  await wait('document.querySelector(".assistant-corner-character canvas")?.dataset.renderer==="rig"');
  await wait('document.querySelector(".mobile-content")?.dataset.page==="home"&&document.querySelector(".mobile-backdrop > img")?.complete');
  const homeSurface = await evaluate(`(() => {
    const cardSelectors='.mobile-profile-card,.gold-card';
    const background=document.querySelector('.mobile-backdrop > img,.mobile-backdrop > video');
    const backgroundStyle=background?getComputedStyle(background):null;
    const backgroundRect=background?.getBoundingClientRect();
    return {
      legacyCardVisible:Boolean(document.querySelector(cardSelectors)),
      legacyCardLabel:/\\u7f16\\u8f91\\u540d\\u7247/.test(document.body.innerText),
      backgroundMounted:Boolean(background),
      backgroundObjectFit:backgroundStyle?.objectFit||'',
      backgroundOpacity:Number(backgroundStyle?.opacity||0),
      backgroundRect:backgroundRect?{left:backgroundRect.left,top:backgroundRect.top,right:backgroundRect.right,bottom:backgroundRect.bottom,width:backgroundRect.width,height:backgroundRect.height}:null,
      viewport:{width:innerWidth,height:innerHeight},
    };
  })()`);
  assert.equal(homeSurface.legacyCardVisible,false,'mobile home does not render the retired personal-card system');
  assert.equal(homeSurface.legacyCardLabel,false,'mobile home has no edit-card call to action');
  assert.equal(homeSurface.backgroundMounted,true,'the user background renders on the mobile home surface');
  assert.equal(homeSurface.backgroundObjectFit,'cover','the user background covers the full viewport');
  assert(homeSurface.backgroundOpacity>=.7,'the home background remains visibly present');
  assert(homeSurface.backgroundRect.left<=0&&homeSurface.backgroundRect.top<=0&&homeSurface.backgroundRect.right>=homeSurface.viewport.width-.5&&homeSurface.backgroundRect.bottom>=homeSurface.viewport.height-.5,'the mobile background fills the complete viewport: '+JSON.stringify(homeSurface));
  const initial = await assertGrounded('initial mobile playback');
  assert.equal(initial.conversationOpen, false, 'the mobile companion is visible while chat starts closed');
  let walking = initial;
  for (let step = 0; step < 30; step++) {
    await sleep(300);
    walking = await measure();
    if (Math.abs(walking.character.left - initial.character.left) > 5) break;
  }
  assert(Math.abs(walking.character.left - initial.character.left) > 5, 'companion wakes after initial surface measurement and walks: ' + JSON.stringify({ initialLeft: initial.character.left, walkingLeft: walking.character.left, diag: await evaluate('(() => { const c = document.querySelector(".assistant-corner-character"); return { movement: c?.dataset.movement, motion: c?.dataset.motion, state: c?.dataset.state, hidden: document.hidden, rm: matchMedia("(prefers-reduced-motion: reduce)").matches, width: document.querySelector(".assistant-corner-layer")?.clientWidth, bodyW: c?.offsetWidth }; })()') }));

  const output = path.resolve('release/regression');
  await fs.mkdir(output, { recursive: true });
  await fs.writeFile(path.join(output, 'mobile-companion-default.png'), (await window.webContents.capturePage()).toPNG());

  await evaluate('document.querySelector(".mobile-info,.mobile-mini .mini-info").click()');
  await sleep(20);
  await evaluate('document.querySelector(".mobile-mini .mini-info").click()');
  await wait('!!document.querySelector(".mobile-full-player")');
  const fullPlayerSuppression = await assertAssistantSuppressed('full player');
  await evaluate('document.querySelector(".mobile-full-player>header>button").click()');
  await wait('!document.querySelector(".mobile-full-player")');
  await assertAssistantAvailable('full player close');

  await evaluate('document.querySelectorAll(".mobile-header>div>button")[0].click()');
  await wait('!!document.querySelector(".mobile-search")');
  const searchSuppression = await assertAssistantSuppressed('music search');
  await evaluate('document.querySelector(".mobile-overlay").click()');
  await wait('!document.querySelector(".mobile-search")');
  await assertAssistantAvailable('music search close');

  await evaluate('[...document.querySelectorAll(".mobile-mini>button")].at(-1).click()');
  await wait('!!document.querySelector(".mobile-sheet")');
  const sheetSuppression = await assertAssistantSuppressed('bottom sheet');
  await evaluate('document.querySelector(".mobile-overlay.sheet-overlay").click()');
  await wait('!document.querySelector(".mobile-sheet")');
  await assertAssistantAvailable('bottom sheet close');

  await evaluate('document.querySelector(".assistant-corner-hitbox").click()');
  await wait('!!document.querySelector(".assistant-chat")');
  for(const width of [430,390,360,320]){
    await resize(width,740);await sleep(150);await assertGrounded('chat at '+width);
    const pocket=await evaluate(`(()=>{const panel=document.querySelector('.assistant-chat'),character=document.querySelector('.assistant-corner-character'),topHandle=panel.querySelector('[data-edge-toggle=top]'),bottomHandle=panel.querySelector('[data-edge-toggle=bottom]'),r=panel.getBoundingClientRect(),c=character.getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,height:r.height,characterTop:c.top,focus:document.activeElement?.tagName,settings:!!panel.querySelector('.assistant-preferences'),topDock:panel.dataset.topDock,bottomDock:panel.dataset.bottomDock,topArrow:topHandle?.dataset.arrow,bottomArrow:bottomHandle?.dataset.arrow};})()`);
    assert(pocket.left>=0&&pocket.right<=width+1&&pocket.top>=0&&pocket.height<=381,'compact chat fits '+width+': '+JSON.stringify(pocket));
    assert(pocket.bottom<=pocket.characterTop+1,'chat clears walking lane at '+width);
    assert.notEqual(pocket.focus,'TEXTAREA','opening chat does not force the phone keyboard');
    assert.equal(pocket.settings,false,'connection settings stay outside the mobile chat pocket');
    assert.equal(pocket.topDock,'collapsed','top edge bar starts collapsed at '+width);
    assert.equal(pocket.bottomDock,'collapsed','bottom edge bar starts collapsed at '+width);
    assert.equal(pocket.topArrow,'outward','collapsed top handle points outward');
    assert.equal(pocket.bottomArrow,'outward','collapsed bottom handle points outward');
    assert(await evaluate('document.querySelector(".assistant-chat .zenix-chat-feed").clientHeight>=240'),'collapsed edge docks maximize dialogue height at '+width);
    if(width===390) await fs.writeFile(path.join(output,'mobile-chat-390-collapsed.png'),(await window.webContents.capturePage()).toPNG());
    await evaluate('document.querySelector(".assistant-chat [data-edge-toggle=bottom]").click()');
    await wait('document.querySelector(".assistant-chat")?.dataset.bottomDock==="open"');
    await sleep(280);
    assert.equal(await evaluate('document.querySelector(".assistant-chat [data-edge-toggle=bottom]")?.dataset.arrow'),'inward','expanded bottom handle flips inward');
    const controls=await evaluate(`(()=>{const panel=document.querySelector('.assistant-chat').getBoundingClientRect();return [...document.querySelectorAll('.assistant-chat .zenix-chat-input textarea,.assistant-chat .zenix-chat-compose-actions button,.assistant-chat>.assistant-hold-voice')].map(n=>{const r=n.getBoundingClientRect();return{label:n.getAttribute('aria-label')||n.textContent,inside:r.top>=panel.top&&r.bottom<=panel.bottom&&r.left>=panel.left&&r.right<=panel.right,height:r.height};});})()`);
    assert(controls.every(control=>control.inside&&control.height>=43),'expanded bottom dock controls fully visible at '+width+': '+JSON.stringify(controls));
    await fs.writeFile(path.join(output,'mobile-chat-'+width+'.png'),(await window.webContents.capturePage()).toPNG());
    // Clicking the dialogue feed outside the dock auto-collapses the bottom dock.
    await evaluate('document.querySelector(".assistant-chat .zenix-chat-feed").click()');
    await wait('document.querySelector(".assistant-chat")?.dataset.bottomDock==="collapsed"');
    assert.equal(await evaluate('document.querySelector(".assistant-chat [data-edge-toggle=bottom]")?.dataset.arrow'),'outward');
    // Expanding the top dock flips its arrow inward and collapses when clicking the feed.
    await evaluate('document.querySelector(".assistant-chat [data-edge-toggle=top]").click()');
    await wait('document.querySelector(".assistant-chat")?.dataset.topDock==="open"');
    await sleep(280);
    assert.equal(await evaluate('document.querySelector(".assistant-chat [data-edge-toggle=top]")?.dataset.arrow'),'inward');
    if(width===390) await fs.writeFile(path.join(output,'mobile-chat-390-top-open.png'),(await window.webContents.capturePage()).toPNG());
    await evaluate('document.querySelector(".assistant-chat .zenix-chat-feed").click()');
    await wait('document.querySelector(".assistant-chat")?.dataset.topDock==="collapsed"');
  }
  await evaluate('document.querySelector(".assistant-chat [data-edge-toggle=top]").click()');
  await wait('document.querySelector(".assistant-chat")?.dataset.topDock==="open"');
  await evaluate('document.querySelector(".assistant-chat [aria-label=\\"关闭语音助手\\"]").click()');
  await wait('!document.querySelector(".assistant-chat")');

  await evaluate('window.fixture.openNativeAssistant()');
  await wait('!!document.querySelector(".assistant-chat")');
  assert.equal(await evaluate('!!document.querySelector(".zenix-feature-workbench")'),false,'native overlay opens chat without the assistant settings workbench');
  await evaluate('document.querySelector(".assistant-chat [data-edge-toggle=top]").click()');
  await wait('document.querySelector(".assistant-chat")?.dataset.topDock==="open"');
  await evaluate('document.querySelector(".assistant-chat [aria-label=\\"关闭语音助手\\"]").click()');
  await wait('!document.querySelector(".assistant-chat")');

  await resize(320, 620);
  await sleep(120);
  await assertGrounded('narrow mobile playback');

  await evaluate(`(() => {
    window.__routeCover = { sawCover: false, suppressed: false };
    const host = document.querySelector('.mobile-route-transition');
    if (host) {
      const obs = new MutationObserver(() => {
        if (host.dataset.phase === 'cover') {
          const assistant = document.querySelector('.assistant-conversation');
          const style = assistant ? getComputedStyle(assistant) : null;
          window.__routeCover = {
            sawCover: true,
            suppressed: Boolean(assistant && assistant.hidden && style?.display === 'none'),
          };
          obs.disconnect();
        }
      });
      obs.observe(host, { attributes: true, attributeFilter: ['data-phase'] });
    }
    document.querySelectorAll('.mobile-nav>button')[1].click();
  })()`);
  await wait('document.querySelector(".mobile-content")?.dataset.page==="space"&&document.querySelector(".mobile-route-transition")?.dataset.phase==="idle"');
  const routeCover = await evaluate('window.__routeCover');
  assert.equal(routeCover.sawCover, true, 'mobile route transition enters cover phase');
  assert.equal(routeCover.suppressed, true, 'route cover suppresses the companion');
  const routeCoverSuppression = routeCover;
  await assertAssistantAvailable('route reveal');
  await assertGrounded('mobile route change');

  await evaluate('document.querySelectorAll(".mobile-header>div>button")[1].click()');
  await wait('document.querySelector(".mobile-content")?.dataset.page==="settings"&&document.querySelector(".mobile-route-transition")?.dataset.phase==="idle"&&document.querySelector(".mobile-settings-search input")');
  await evaluate(`(()=>{const input=document.querySelector('.mobile-settings-search input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'\u754c\u9762\u5916\u89c2');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await wait(`document.querySelector('.yz-settings-result-list')?.textContent.includes('\u754c\u9762\u5916\u89c2')`);
  await evaluate(`[...document.querySelectorAll('.yz-settings-result-list>button')].find(button=>button.textContent.includes('\u754c\u9762\u5916\u89c2')).click()`);
  await wait(`document.querySelector('[data-mobile-setting="application-style"]')?.classList.contains('is-search-target')`);
  const settingsSurface = await evaluate(`(()=>({
    implementationTerms:/tokens|\u6570\u636e\u5951\u7ea6|theme\.json|fontSize|maxWidth|motionMs|\u767d\u540d\u5355/i.test(document.querySelector('.mobile-settings')?.innerText||''),
    profileEditor:Boolean(document.querySelector('[data-mobile-setting="profile"]')),
    simpleList:Boolean(document.querySelector('[data-mobile-setting="simple-list"]')),
    applicationStyle:Boolean(document.querySelector('[data-mobile-setting="application-style"]')),
  }))()`);
  assert.equal(settingsSurface.implementationTerms,false,'mobile settings use consumer language');
  assert.equal(settingsSurface.profileEditor,false,'mobile settings no longer offer an unused profile editor');
  assert.equal(settingsSurface.simpleList,false,'mobile settings no longer expose the static list shell');
  assert.equal(settingsSurface.applicationStyle,true,'mobile settings search reaches the live appearance controls');

  await evaluate(`window.fixture.setSnapshot({
    playback:{...window.fixture.state.playback,track:undefined,queue:[],queueIndex:-1}
  })`);
  await wait('!document.querySelector(".mobile-mini")');
  const navigation = await assertGrounded('mobile without playback');
  assert.equal(navigation.ground.kind, 'navigation');
  await evaluate(`window.fixture.setSnapshot({storageError:'isolated storage feedback'})`);
  await wait('!!document.querySelector(".mobile-toast")');
  const feedback = await evaluate(`(()=>{
    const character=document.querySelector('.assistant-corner-character');
    const toast=document.querySelector('.mobile-toast');
    const rect=node=>{const value=node.getBoundingClientRect();return{left:value.left,top:value.top,right:value.right,bottom:value.bottom,width:value.width,height:value.height};};
    const characterRect=rect(character),toastRect=rect(toast);
    const overlap=!(toastRect.right<=characterRect.left||characterRect.right<=toastRect.left||toastRect.bottom<=characterRect.top||characterRect.bottom<=toastRect.top);
    return{
      viewport:{width:innerWidth,height:innerHeight},
      character:characterRect,
      toast:toastRect,
      overlap,
      contained:toastRect.left>=0&&toastRect.right<=innerWidth+.5&&toastRect.top>=0&&toastRect.bottom<=innerHeight+.5,
    };
  })()`);
  assert.equal(feedback.overlap,false,'mobile feedback never covers the visible companion: '+JSON.stringify(feedback));
  assert.equal(feedback.contained,true,'mobile feedback remains inside the viewport: '+JSON.stringify(feedback));
  await evaluate('document.querySelector(".mobile-toast button")?.click()');
  await wait('!document.querySelector(".mobile-toast")');

  await fs.writeFile(path.join(output, 'mobile-companion-navigation.png'), (await window.webContents.capturePage()).toPNG());
  console.log('MOBILE_COMPANION_PASS', JSON.stringify({ initial, fullPlayerSuppression, searchSuppression, sheetSuppression, routeCoverSuppression, navigation, settingsSurface, feedback }));
  window.destroy();
  app.exit(0);
}).catch(error => {
  console.error(error);
  app.exit(1);
});
