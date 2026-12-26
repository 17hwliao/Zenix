const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
if (!process.env.ZENIX_TEST_USER_DATA || !process.env.ZENIX_TEST_UI_URL) throw Error('Isolated UI fixture is required');
app.setPath('userData', process.env.ZENIX_TEST_USER_DATA);
app.disableHardwareAcceleration();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
app.whenReady().then(async () => {
  const checkpoint = label => console.log(`PLAYER_UI_CHECKPOINT ${Date.now()} ${label}`);
  checkpoint('Electron ready');
  const window = new BrowserWindow({ show: false, width: 1200, height: 800, webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  window.webContents.debugger.attach('1.3');
  const mouse = (type, point, options = {}) => window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {type, ...point, ...options});
  window.webContents.on('console-message', event => { if (event.level === 'error') console.error('Renderer:', event.message); });
  const evaluate = script => window.webContents.executeJavaScript(script, true).catch(error => { throw Error(script + '\n' + error.message); });
  const wait = async script => { for (let i = 0; i < 300; i++) { if (await evaluate(script)) return; await sleep(50); } throw Error('UI assertion timeout: ' + script + ' state ' + JSON.stringify(await evaluate('({hidden:document.hidden,shell:document.querySelector(".yz-shell")?.className,home:!!document.querySelector(".zenix-desktop-home"),pages:[...document.querySelectorAll(".yz-page")].map(el=>({className:el.className,opacity:getComputedStyle(el).opacity,animations:el.getAnimations().map(a=>a.playState)}))})'))); };
  const resize = async (width,height) => {
    window.setContentSize(width,height);
    const actual=window.getContentSize();
    await wait(`Math.abs(innerWidth-${actual[0]})<=1&&Math.abs(innerHeight-${actual[1]})<=1`);
  };
  const assertVersionControls = async (width,height,current,shotName) => {
    await resize(width,height);
    if(await evaluate('!!document.querySelector(".space-display-onboarding [data-space-display-choice=sticker]")')){
      await evaluate('document.querySelector(".space-display-onboarding [data-space-display-choice=sticker]").click()');
      await wait('!document.querySelector(".space-display-onboarding")');
    }
    await evaluate('window.fixture.renderVersionStress('+Boolean(current)+')');
    await wait(`!!document.querySelector('.yz-sticker.is-expanded .track-versions-trigger')&&document.querySelector('.yz-sticker.is-expanded').classList.contains('is-current')===${Boolean(current)}`);
    await sleep(800);
    const layout=await evaluate(`(()=>{
      const sticker=document.querySelector('.yz-sticker.is-expanded');
      const version=sticker.querySelector('.track-versions-trigger');
      const controls=sticker.querySelector('.yz-sticker-focus-controls');
      const meta=sticker.querySelector('.yz-sticker-focus-meta');
      const rect=element=>{const value=element.getBoundingClientRect();return{left:value.left,top:value.top,right:value.right,bottom:value.bottom,width:value.width,height:value.height};};
      const overlap=(first,second)=>!(first.right<=second.left||second.right<=first.left||first.bottom<=second.top||second.bottom<=first.top);
      const versionRect=rect(version),controlsRect=rect(controls),stickerRect=rect(sticker),metaRect=rect(meta);
      const otherControls=[...controls.querySelectorAll('button:not(.track-versions-trigger),input')].map(element=>({label:element.getAttribute('aria-label')||element.tagName,rect:rect(element)})).filter(item=>item.rect.width>1&&item.rect.height>1);
      const centerElement=document.elementFromPoint(versionRect.left+versionRect.width/2,versionRect.top+versionRect.height/2);
      return {
        viewport:{width:innerWidth,height:innerHeight},
        sticker:stickerRect,controls:controlsRect,version:versionRect,meta:metaRect,otherControls,
        textClipped:version.scrollWidth>version.clientWidth+1||version.scrollHeight>version.clientHeight+1,
        insideSticker:versionRect.left>=stickerRect.left-.5&&versionRect.right<=stickerRect.right+.5&&versionRect.top>=stickerRect.top-.5&&versionRect.bottom<=stickerRect.bottom+.5,
        insideViewport:versionRect.left>=-.5&&versionRect.right<=innerWidth+.5&&versionRect.top>=-.5&&versionRect.bottom<=innerHeight+.5,
        overlapsOther:otherControls.some(item=>overlap(versionRect,item.rect)),
        overlapsMeta:overlap(versionRect,metaRect),
        centerReachable:Boolean(centerElement&&version.contains(centerElement)),centerHit:centerElement?.outerHTML.slice(0,300),
      };
    })()`);
    const failed=[];
    for(const key of ['textClipped','overlapsOther','overlapsMeta'])if(layout[key])failed.push(key);
    for(const key of ['insideSticker','insideViewport','centerReachable'])if(!layout[key])failed.push(key);
    assert.deepEqual(failed,[],`version controls remain readable and isolated at ${width}x${height} (${current?'current':'not-current'}): ${JSON.stringify(layout)}`);
    await fs.writeFile(path.join(app.getPath('userData'),shotName),(await window.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})).toPNG());
  };
  await window.loadURL(process.env.ZENIX_TEST_UI_URL);
  checkpoint('fixture loaded');
  await wait('!!document.querySelector(".yz-playerbar-track")');
  await evaluate(`(()=>{window.yzqxy={sources:{list:async()=>[],onChanged:()=>()=>{},diagnostics:async()=>({smooth:false,sources:{}}),configureDiagnostics:async smooth=>({smooth,sources:{}})},cache:{stats:async()=>({usedBytes:0,limitMiB:512,metadataBytes:0,metadataLimitMiB:32})}};return true;})()`);
  await wait('!!document.querySelector(".zenix-desktop-home")');
  for(const [width,height] of [[1440,900],[980,620],[760,620]]){
    await resize(width,height);
    const geometry=await evaluate(`(async()=>{await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));const box=selector=>{const r=document.querySelector(selector).getBoundingClientRect();return{left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};const shell=document.querySelector('.yz-shell--library'),shellStyle=getComputedStyle(shell);return{innerWidth,innerHeight,devicePixelRatio,visualViewport:{width:visualViewport?.width,height:visualViewport?.height,scale:visualViewport?.scale},compact:matchMedia('(max-width: 800px)').matches,navWidth:shellStyle.getPropertyValue('--desktop-nav-width'),dockHeight:shellStyle.getPropertyValue('--desktop-dock-height'),nav:box('.zenix-desktop-nav'),search:box('[data-destination=search]'),drag:box('.yz-titlebar-drag'),heading:box('.zx-home-heading'),oldDock:!!document.querySelector('.yz-home-search-dock'),home:box('.is-library-layout'),dock:box('.yz-playerbar'),controls:box('.yz-window-controls-zone')};})()`);
    const epsilon=1.5;
    const checks={
      navBeforeContent:geometry.nav.right<=geometry.home.left+epsilon,
      noHomeDock:!geometry.oldDock,
      searchInNav:geometry.search.left>=geometry.nav.left-epsilon&&geometry.search.right<=geometry.nav.right+epsilon,
      searchBelowControls:geometry.search.top>=geometry.controls.bottom,
      dragStrip:geometry.drag.height===32&&geometry.heading.top>=geometry.drag.bottom,
      homeInset:Math.abs(geometry.home.top-36)<=epsilon,
      navMeetsDock:Math.abs(geometry.nav.bottom-geometry.dock.top)<=epsilon,
      homeMeetsDock:Math.abs(geometry.home.bottom-geometry.dock.top)<=epsilon,
      dockSpansWidth:Math.abs(geometry.dock.left)<=epsilon&&Math.abs(geometry.dock.right-geometry.innerWidth)<=epsilon,
      homeContained:geometry.home.right<=geometry.innerWidth+epsilon,
    };
    const failed=Object.entries(checks).filter(([,passes])=>!passes).map(([name])=>name);
    assert.deepEqual(failed,[],`desktop layout keeps navigation, search and the player separate at ${width}: ${JSON.stringify(geometry)}`);
  }
  await resize(1200,800);
  const navSearch = await evaluate(`(()=>{const b=document.querySelector('[data-destination=search]'),r=b.getBoundingClientRect();
    const x=r.left+r.width/2,y=r.top+r.height/2;return {x,y,hit:b.contains(document.elementFromPoint(x,y))};})()`);
  assert(navSearch.hit,'sidebar search can be reached with the pointer');
  const point={x:navSearch.x,y:navSearch.y};
  await mouse('mousePressed',point,{button:'left',clickCount:1});
  await mouse('mouseReleased',point,{button:'left',clickCount:1});
  await wait('!!document.querySelector(".yz-search-overlay .yz-search-large input")');
  assert.equal(await evaluate('document.querySelectorAll(".yz-search-large svg.lucide-search").length'),1);
  assert(await evaluate(`!!document.querySelector('.yz-search-large button[aria-label="搜索"] .lucide-arrow-right')`));
  const inputStyle = await evaluate(`(()=>{const style=getComputedStyle(document.querySelector('.yz-search-large input'));return [style.borderTopWidth,style.boxShadow]})()`);
  assert.deepEqual(inputStyle,['0px','none'],'search input has no second frame');
  await evaluate('document.querySelector(".yz-search-close").click()');
  await wait('!document.querySelector(".yz-search-overlay")');
  await evaluate('window.dispatchEvent(new KeyboardEvent("keydown",{key:"k",ctrlKey:true}))');
  await wait('!!document.querySelector(".yz-search-overlay .yz-search-large input")');
  await evaluate('document.querySelector(".yz-search-close").click()');
  await wait('!document.querySelector(".yz-search-overlay")');
  assert.equal(await evaluate('!!document.querySelector(".zenix-desktop-home")'),true,'default home renders');
  assert.equal(await evaluate('!!document.querySelector(".zenix-desktop-identity,.zenix-home-profile,.zenix-card-center")'),false,'personal-card home surfaces are retired');
  const productHome=await evaluate(`(()=>{const hero=document.querySelector('.zx-home-hero').getBoundingClientRect(),character=document.querySelector('.zx-home-character').getBoundingClientRect(),copy=document.querySelector('.zx-home-copy').getBoundingClientRect();return{contained:character.left>=hero.left+8&&character.right<=hero.right-8&&character.top>=hero.top+8&&character.bottom<=hero.bottom-8,separate:copy.right<=character.left+1};})()`);
  assert(productHome.contained&&productHome.separate,'home copy and Zenbot occupy separate rendered regions: '+JSON.stringify(productHome));
  await evaluate('document.querySelector(".zenix-desktop-playlist-play").click()');
  assert.deepEqual(await evaluate('window.fixture.plays.splice(0)'),['B'],'playlist preview plays the first track');
  await evaluate('document.querySelector(".zenix-desktop-playlist-open").click()');
  await wait('document.querySelector(".zenix-manager main h2")?.textContent.includes("\u6d4b\u8bd5\u6b4c\u5355")');
  assert.equal(await evaluate('!!document.querySelector(".zenix-manager[aria-modal=true]")'),false,'desktop collections stay inside the shell');
  await evaluate('document.querySelector(".zenix-workspace-breadcrumb button").click()');
  await wait('!document.querySelector(".zenix-manager")');
  await evaluate('document.querySelector("[data-destination=karaoke]").click()');
  await wait('document.querySelector("[data-workspace=\\"tool:karaoke\\"]")?.textContent.includes("K \u6b4c")');
  assert.equal(await evaluate('document.querySelector("[data-destination=karaoke]").getAttribute("aria-current")'),'page');
  await evaluate('document.querySelector(".zenix-workspace-breadcrumb button").click()');
  await wait('!!document.querySelector(".zenix-desktop-home")');
  await evaluate('document.querySelector("[data-destination=space]").click()');
  await wait('!!document.querySelector(".yz-page.yz-player")');
  assert.equal(await evaluate('document.querySelector("[data-destination=space]").getAttribute("aria-current")'),'page');
  await evaluate('document.querySelector("[data-destination=home]").click()');
  await wait('!!document.querySelector(".zenix-desktop-home")');
  await evaluate('window.originalDesktopNav=document.querySelector(".zenix-desktop-nav");window.settingsTrigger=document.querySelector("[data-destination=settings]");window.settingsTrigger.focus();window.settingsTrigger.click()');
  await wait('!!document.querySelector(".yz-settings-search input")');
  assert.equal(await evaluate('document.querySelector(".yz-settings-redesign")?.getAttribute("aria-modal")'),'true');
  const focusTrap=await evaluate(`(()=>{const modal=document.querySelector('.yz-settings-redesign');const nodes=[...modal.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea,select:not(:disabled),[tabindex="0"]')].filter(node=>!node.closest('[inert],[aria-hidden="true"]')&&node.getClientRects().length>0&&getComputedStyle(node).visibility!=='hidden');const last=nodes.at(-1);last.focus();window.focusTrapLast=last;return{inside:modal.contains(last),last:last.getAttribute('aria-label')||last.textContent.trim().slice(-20)};})()`);
  assert.equal(focusTrap.inside,true,'settings expose focusable controls');
  await window.webContents.sendInputEvent({type:'keyDown',keyCode:'TAB'});
  await window.webContents.sendInputEvent({type:'keyUp',keyCode:'TAB'});
  await wait('document.querySelector(".yz-settings-redesign")?.contains(document.activeElement)&&document.activeElement!==window.focusTrapLast');
  await sleep(100);
  await evaluate(`document.querySelector('.yz-settings-close').click()`);
  await wait('!document.querySelector(".yz-settings-redesign")&&document.activeElement===window.settingsTrigger');
  await evaluate('window.settingsTrigger.click()');
  await wait('!!document.querySelector(".yz-settings-search input")');
  assert.equal(await evaluate('document.querySelector(".yz-home-search-dock")'),null,'settings never shows homepage music search');
  assert.equal(await evaluate('document.querySelectorAll(".yz-settings-group").length'),3,'playback settings have three separated sections');
  for(const [width,height]of [[1440,900],[1000,800]]){
    await resize(width,height);
    await wait('(()=>{const modal=document.querySelector(".yz-settings-redesign"),content=modal?.querySelector(".yz-settings-content");if(!content)return false;const m=modal.getBoundingClientRect();return m.width>0&&m.height>0&&content.clientWidth>0&&content.clientHeight>0&&!modal.getAnimations().some(animation=>animation.playState==="running"||animation.pending);})()');
    await sleep(120);
    assert.equal(await evaluate('(()=>{const modal=document.querySelector(".yz-settings-redesign").getBoundingClientRect(),content=document.querySelector(".yz-settings-content");return modal.left>=0&&modal.right<=innerWidth&&modal.top>=0&&modal.bottom<=innerHeight&&content.scrollWidth<=content.clientWidth+1;})()'),true,'settings fit '+width+'x'+height);
    const categories=await evaluate('(()=>{const nav=document.querySelector(".yz-settings-category-tabs"),tabs=[...nav.querySelectorAll("button")],area=nav.getBoundingClientRect();return {count:tabs.length,height:area.height,visible:tabs.every(tab=>{const rect=tab.getBoundingClientRect();return rect.top>=area.top&&rect.bottom<=area.bottom&&rect.width>100;} )};})()');
    assert.equal(categories.count,6,'desktop category count at '+width);assert(categories.height>300,'desktop categories are not collapsed at '+width+': '+JSON.stringify(categories));assert(categories.visible,'every desktop category is visible at '+width+': '+JSON.stringify(categories));
  }
  await fs.writeFile(path.join(app.getPath('userData'),'desktop-settings.png'),(await window.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})).toPNG());
  await evaluate(`(()=>{const input=document.querySelector(".yz-settings-search input");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"\u4e3b\u9898");input.dispatchEvent(new Event("input",{bubbles:true}));})()`);
  await wait(`document.querySelector(".yz-settings-result-list")?.textContent.includes("\u6b4c\u8bcd\u4e3b\u9898")`);
  await evaluate(`[...document.querySelectorAll(".yz-settings-result-list>button")].find(button=>button.textContent.includes("\u6b4c\u8bcd\u4e3b\u9898")).click()`);
  await wait('document.querySelectorAll(".zenix-theme-card").length===4&&document.querySelector("[data-setting=themes]")?.classList.contains("yz-setting-search-target")');
  assert.equal(await evaluate('/tokens|theme\\.json|fontSize|maxWidth|motionMs|\\u767d\\u540d\\u5355/.test(document.querySelector("[data-setting=themes]").innerText)'),false,'desktop theme settings use consumer language');
  assert.equal(await evaluate('!!document.querySelector("[data-setting=simple-list]")'),false,'desktop settings no longer expose the static list shell');
  await evaluate('document.querySelector(".zenix-theme-card[data-theme-preview=minimal-ivory] .zenix-theme-card-select").click()');
  await wait('localStorage.getItem("zenix.theme.active.v1")==="minimal-ivory"&&document.querySelector(".zenix-theme-card.is-selected")?.dataset.themePreview==="minimal-ivory"');
  await evaluate(`(()=>{const input=document.querySelector(".yz-settings-search input");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"\u7eaf\u6b4c\u8bcd");input.dispatchEvent(new Event("input",{bubbles:true}));})()`);
  await wait(`document.querySelector(".yz-settings-result-list")?.textContent.includes("\u7eaf\u6b4c\u8bcd")`);
  await evaluate(`[...document.querySelectorAll(".yz-settings-result-list>button")].find(button=>button.textContent.includes("\u7eaf\u6b4c\u8bcd")).click()`);
  await wait('document.querySelector("[data-setting=pure-lyrics]")?.classList.contains("yz-setting-search-target")');
  await evaluate(`(()=>{const tab=document.querySelector('[role=tab][aria-selected=true]');tab.focus();tab.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowRight",bubbles:true}));})()`);
  await wait('document.activeElement?.getAttribute("role")==="tab"&&document.activeElement?.getAttribute("aria-selected")==="true"&&document.activeElement?.textContent.includes("\u97f3\u4e50\u6e90")');
  await evaluate(`(()=>{const input=document.querySelector(".yz-settings-search input");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"\u91cd\u65b0\u89c2\u770b\u5f00\u5c4f");input.dispatchEvent(new Event("input",{bubbles:true}));})()`);
  await wait(`document.querySelector(".yz-settings-result-list")?.textContent.includes("\u91cd\u65b0\u89c2\u770b\u5f00\u5c4f")`);
  await evaluate(`[...document.querySelectorAll(".yz-settings-result-list>button")].find(button=>button.textContent.includes("\u91cd\u65b0\u89c2\u770b\u5f00\u5c4f")).click()`);
  await wait('document.querySelector("[data-setting=replay-intro]")?.classList.contains("yz-setting-search-target")');
  await evaluate('document.querySelector("[data-setting=replay-intro] button").click()');
  await wait('!document.querySelector(".yz-settings-redesign")&&window.fixture.replays===1');
  const homeSizes=[];
  for(const [width,height]of [[641,720],[960,640],[1200,800],[1920,1080],[2560,1600]]){
    await resize(width,height);
    const layout=await evaluate(`(()=>{const home=document.querySelector('.zenix-desktop-home').getBoundingClientRect(),scroll=document.querySelector('.zenix-home-scroll').getBoundingClientRect(),hero=document.querySelector('.zx-home-hero').getBoundingClientRect(),character=document.querySelector('.zx-home-character').getBoundingClientRect(),copy=document.querySelector('.zx-home-copy').getBoundingClientRect(),dock=document.querySelector('.yz-playerbar').getBoundingClientRect();return{width:innerWidth,height:innerHeight,home:{left:home.left,right:home.right,bottom:home.bottom},scroll:{bottom:scroll.bottom},hero:{left:hero.left,right:hero.right,top:hero.top,bottom:hero.bottom},character:{left:character.left,right:character.right,top:character.top,bottom:character.bottom},copy:{left:copy.left,right:copy.right},dockTop:dock.top};})()`);
    assert(layout.hero.left>=layout.home.left-.5&&layout.hero.right<=layout.home.right+.5,'home hero stays contained at '+width+': '+JSON.stringify(layout));
    assert(layout.character.left>=layout.hero.left+8&&layout.character.right<=layout.hero.right-8&&layout.character.bottom<=layout.hero.bottom-8,'Zenbot stays inside its rendered region at '+width+': '+JSON.stringify(layout));
    assert(layout.copy.right<=layout.character.left+1,'home copy and Zenbot never overlap at '+width+': '+JSON.stringify(layout));
    assert(layout.scroll.bottom<=layout.dockTop+1,'scroll viewport ends at the playback dock at '+width+': '+JSON.stringify(layout));
    homeSizes.push(layout);
  }
  await fs.writeFile(path.join(app.getPath('userData'),'home-layout.json'),JSON.stringify(homeSizes,null,2));
  await fs.writeFile(path.join(app.getPath('userData'),'home-maximized.png'),(await window.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})).toPNG());
  checkpoint('product home responsive layout');
  await evaluate('document.querySelector(".yz-playerbar [aria-label=\u64ad\u653e]").click()'); await sleep(400);
  assert.equal(await evaluate('window.fixture.toggles'), 1); assert.equal(await evaluate('!!document.querySelector(".yz-shell--home")'), true);
  checkpoint('transport');
  // Actual React state and DOM: double-click survives the home/player mount.
  await evaluate('(()=>{const track=document.querySelector(".yz-playerbar-track");track.click();track.click();return true;})()');
  await wait('!!document.querySelector(".yz-lattice.is-immersive")'); await sleep(450);
  assert.equal(await evaluate('document.querySelectorAll(".yz-sticker.is-expanded").length'), 1);
  assert.match(await evaluate('document.querySelector(".yz-sticker.is-expanded h1").textContent'), /Fixture A/);
  // Queue is view-only; viewing another collection must not change playback.
  await evaluate('document.querySelector(".yz-lattice-mini [aria-label=\u64ad\u653e\u961f\u5217]").click()'); await wait('!!document.querySelector(".zenix-queue")');
  assert.equal(await evaluate('document.querySelectorAll(".zenix-queue-row").length'), 2);
  assert.equal(await evaluate('!!document.querySelector(".zenix-queue-remove")'), false);
  await evaluate('document.querySelector(".zenix-queue-switch button").click()'); await wait('!!document.querySelector(".zenix-queue-menu")');
  await evaluate('[...document.querySelectorAll(".zenix-queue-menu button")].find(button=>button.textContent.includes("\u6211\u7684\u559c\u6b22")).click()');
  await wait('document.querySelectorAll(".zenix-queue-row").length === 1'); assert.equal(await evaluate('window.fixture.plays.length'), 0);
  assert.match(await evaluate('document.querySelector(".zenix-queue-track").textContent'), /Fixture B/);
  await evaluate('document.querySelector(".zenix-queue-track").click()'); assert.equal(await evaluate('window.fixture.plays.join()'), 'B');
  await evaluate('document.querySelector(".zenix-queue-head button").click()'); await sleep(300);
  // Capture the offscreen fixture without presenting it on the user desktop.
  await sleep(800);
  await fs.writeFile(path.join(app.getPath('userData'), 'expanded-song.png'), (await window.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})).toPNG());
  checkpoint('queue and capture');
  // Going home and singly entering must not replay an old expansion request.
  await evaluate('document.querySelector("[aria-label=\u4e2a\u4eba\u4e3b\u9875]").click()'); await wait('!!document.querySelector(".yz-page.yz-home")&&!document.querySelector(".yz-page.yz-player")');
  await evaluate('document.querySelector(".yz-playerbar-track").click()'); await wait('!!document.querySelector(".yz-lattice")'); await sleep(450);
  assert.equal(await evaluate('!!document.querySelector(".yz-lattice.is-immersive")'), false);
  await evaluate('document.querySelector(".yz-lattice-mini-focus").click()'); await sleep(70); await evaluate('document.querySelector(".yz-lattice-mini-focus").click()'); await wait('!!document.querySelector(".yz-lattice.is-immersive")');
  // Progressive search results extend the collage after the user pans it.
  process.stdout.write('PLAYER_UI_APPEND_BEGIN\n');
  await evaluate('window.fixture.renderWall(12)'); await wait('document.querySelectorAll(".yz-sticker").length===12'); await sleep(400);
  checkpoint('progressive wall');
  const originalCamera=await evaluate('document.querySelector(".yz-sticker-world").style.transform');
  await evaluate(`document.querySelector('.yz-sticker-viewport').dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,deltaX:60,deltaY:40}))`);await sleep(400);
  const beforeAppend=await evaluate('document.querySelector(".yz-sticker-world").style.transform');
  const beforeSize=await evaluate('document.querySelector(".yz-sticker-world").style.width+":"+document.querySelector(".yz-sticker-world").style.height');
  process.stdout.write(`PLAYER_UI_APPEND_CAMERA ${beforeAppend} SIZE ${beforeSize}\n`);
  assert.notEqual(beforeAppend,originalCamera,'fixture actually pans before appending');
  await evaluate('window.fixture.renderWall(24)');await wait(`document.querySelector(".yz-sticker-world").style.width+":"+document.querySelector(".yz-sticker-world").style.height!==${JSON.stringify(beforeSize)}`);await sleep(400);
  assert.equal(await evaluate('document.querySelector(".yz-sticker-world").style.transform'),beforeAppend,'append preserves user camera');
  assert.match(await evaluate('document.querySelector(".yz-sticker.is-expanded h1").textContent'),/Fixture 0/);
  for(const [width,height]of [[526,330],[760,620],[320,620]]){
    await assertVersionControls(width,height,false,`version-controls-${width}x${height}-not-current.png`);
    await assertVersionControls(width,height,true,`version-controls-${width}x${height}-current.png`);
  }
  await evaluate('window.fixture.renderLyrics()');
  await wait('!!document.querySelector(".yz-pure-lyrics-toggle")');
  await evaluate('document.querySelector(".yz-pure-lyrics-toggle").click()');
  await wait('!!document.querySelector(".yz-lattice.is-immersive .yz-lattice-lyrics.is-theme-window")');
  await evaluate('window.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape"}))');
  await wait('!!document.querySelector(".yz-lattice:not(.is-immersive) .yz-lattice-lyrics:not(.is-theme-window)")');
  process.stdout.write('PLAYER_UI_INTEGRATION_PASS\n'); app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
