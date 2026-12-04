const {app,BrowserWindow}=require('electron'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
if(!process.env.ZENIX_TEST_USER_DATA||!process.env.ZENIX_TEST_UI_URL)throw Error('Isolated fixture required');
app.setPath('userData',process.env.ZENIX_TEST_USER_DATA);app.disableHardwareAcceleration();
// Full-motion assertions need a deterministic host preference. The fixture
// still exercises the application-owned reduced-motion setting below.
app.commandLine.appendSwitch('force-prefers-no-reduced-motion');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,width:1440,height:1000,useContentSize:true,webPreferences:{offscreen:true,sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
  const peer=new BrowserWindow({show:false,webPreferences:{offscreen:true,sandbox:true,contextIsolation:true,nodeIntegration:false}});
  if(process.env.CI){win.setSkipTaskbar(true);win.setOpacity(0);}
  win.webContents.setAudioMuted(true);peer.webContents.setAudioMuted(true);
  const js=code=>win.webContents.executeJavaScript(code,true).catch(error=>{throw Error(code+'\n'+error.message);}),other=code=>peer.webContents.executeJavaScript(code,true);
  const wait=async(code,attempts=500)=>{for(let n=0;n<attempts;n++){if(await js(code))return;await sleep(35);}throw Error('Style wait: '+code);};
  const otherWait=async(code,attempts=500)=>{for(let n=0;n<attempts;n++){if(await other(code))return;await sleep(35);}throw Error('Remote style wait: '+code);};
  const click=async selector=>{await js(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.focus();e.click();})()`);await sleep(70);};
  const clickOther=async selector=>{await other(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.focus();e.click();})()`);await sleep(70);};
  const settingsGeometry=()=>js(`(() => {
    try {
      const dialog=document.querySelector('dialog.zx-style-dialog');
      if(!dialog)return {ok:false,error:'style dialog missing'};
      const pane=dialog.querySelector('.zx-style-scroll');
      const card=dialog.querySelector('.zenix-style-settings');
      if(!pane||!card)return {ok:false,error:'style dialog structure missing',dialog:!!dialog,pane:!!pane,card:!!card};
      const box=element=>{const value=element.getBoundingClientRect();return {left:value.left,top:value.top,right:value.right,bottom:value.bottom,width:value.width,height:value.height};};
      const intersects=(left,right)=>left.left<right.right-1&&right.left<left.right-1&&left.top<right.bottom-1&&right.top<left.bottom-1;
      const inside=(child,parent)=>child.left>=parent.left-1&&child.right<=parent.right+1&&child.top>=parent.top-1&&child.bottom<=parent.bottom+1;
      const styleCards=[...dialog.querySelectorAll('[data-style-option]')],swatches=[...dialog.querySelectorAll('.zx-swatches button')];
      const styleBoxes=styleCards.map(box),swatchBoxes=swatches.map(box);
      const textOverflow=[...card.querySelectorAll('button,strong,small,legend,h3,p')].filter(element=>element.textContent.replace(/\s+/g,'').length>0&&(element.scrollWidth>element.clientWidth+1||element.scrollHeight>element.clientHeight+1)).map(element=>({text:element.textContent.trim().slice(0,60),clientWidth:element.clientWidth,scrollWidth:element.scrollWidth,clientHeight:element.clientHeight,scrollHeight:element.scrollHeight}));
      const textOutside=styleCards.flatMap((element,index)=>[element.querySelector('strong'),element.querySelector('small')].filter(Boolean).map(text=>({text,index}))).filter(({text,index})=>!inside(box(text),styleBoxes[index])).map(({text})=>text.textContent);
      const cardOverlaps=styleBoxes.flatMap((left,index)=>styleBoxes.slice(index+1).map(right=>intersects(left,right))).some(Boolean);
      const swatchOverlaps=swatchBoxes.flatMap((left,index)=>swatchBoxes.slice(index+1).map(right=>intersects(left,right))).some(Boolean);
      const blocks=[dialog.querySelector('header'),...card.querySelectorAll('fieldset'),card.querySelector('.zx-style-switch'),card.querySelector('.zx-style-reset')].filter(Boolean).map(box);
      const blockOverlaps=blocks.flatMap((left,index)=>blocks.slice(index+1).map(right=>intersects(left,right))).some(Boolean);
      const dialogBox=box(dialog),paneBox=box(pane);
      const forbidden=['按钮设计','圆角 / 切角','按压厚度','按钮高度','LIVE PREVIEW','Chamfer','博客原版','Default','Glass','Neon','Paper','Sharp'];
      return {ok:true,
        viewport:{width:innerWidth,height:innerHeight},documentOverflow:document.documentElement.scrollWidth>innerWidth+1,
        dialogInside:dialogBox.left>=-1&&dialogBox.right<=innerWidth+1&&dialogBox.top>=-1&&dialogBox.bottom<=innerHeight+1,
        paneInside:inside(paneBox,dialogBox),styles:styleCards.length,swatches:swatches.length,cardOverlaps,swatchOverlaps,blockOverlaps,textOutside,textOverflow,
        visibleForbidden:forbidden.filter(term=>dialog.innerText.includes(term)),
        ranges:[...dialog.querySelectorAll('input[type=range]')].map(input=>input.getAttribute('aria-label'))
      };
    }catch(error){return {ok:false,error:String(error),stack:error?.stack};}
  })()`);
  const output=path.resolve('release/style-migration');await fs.mkdir(output,{recursive:true});
  const capture=async name=>{await sleep(450);await fs.writeFile(path.join(output,name+'.png'),(await win.webContents.capturePage()).toPNG());};
  await win.loadURL(process.env.ZENIX_TEST_UI_URL);
  if(process.env.CI){win.show();await wait('document.visibilityState==="visible"');}
  await wait('document.querySelector(".zx-blog-turntable-sprite")?.dataset.spriteReady==="true"',1200);
  const turntable = await js(`(() => {
    const area = document.querySelector('.zx-blog-turntable');
    const sprite = area.querySelector('.zx-blog-turntable-sprite');
    area.focus();
    area.dispatchEvent(new KeyboardEvent('keydown', {key:'Home', bubbles:true}));
    area.dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowRight', bubbles:true}));
    return {frame:sprite.dataset.frame, position:sprite.style.backgroundPosition};
  })()`);
  assert.deepEqual(turntable,{frame:'1',position:'100% 100%'},'rightward rotation uses the blog corrected atlas order');
  assert.equal(await js('document.documentElement.dataset.bentoStyle'),'neon');assert.equal(await js('document.documentElement.dataset.theme'),'dark');
  await peer.loadURL(new URL('application-style-peer.html',process.env.ZENIX_TEST_UI_URL).href);
  peer.setContentSize(320,800);await otherWait('!!document.querySelector(".zx-native-style-open")');
  await other(`localStorage.setItem('zenix.ui-sounds.v1',JSON.stringify({enabled:true,hover:true,volume:.4,enter:1,cancel:1,slide:1}))`);
  await clickOther('.zx-native-style-open');await otherWait('document.querySelector(".zx-native-style-dialog")?.open');
  const remoteGeometry=await other(`(() => {
    const dialog=document.querySelector('.zx-native-style-dialog'),rect=dialog.getBoundingClientRect();
    const labels=[...dialog.querySelectorAll('label')].map(label=>{const value=label.getBoundingClientRect();return {text:label.textContent.trim(),left:value.left,right:value.right};});
    const visibleForbidden=['按钮设计','博客原版','LIVE PREVIEW','Chamfer','Default','Glass','Neon','Paper','Sharp','圆角','描边','按压厚度','按钮高度'].filter(term=>dialog.innerText.includes(term));
    return {
      viewport:{width:innerWidth,height:innerHeight},documentOverflow:document.documentElement.scrollWidth>innerWidth+1,
      dialogInside:rect.left>=-1&&rect.right<=innerWidth+1&&rect.top>=-1&&rect.bottom<=innerHeight+1,
      labelsInside:labels.every(label=>label.left>=rect.left-1&&label.right<=rect.right+1),
      styles:dialog.querySelectorAll('[data-appearance-key=style] option').length,
      accents:dialog.querySelectorAll('[data-appearance-key=accent] option').length,
      ranges:[...dialog.querySelectorAll('input[type=range]')].map(input=>input.getAttribute('aria-label')),
      visibleForbidden
    };
  })()`);
  assert(Math.abs(remoteGeometry.viewport.width-320)<=2&&Math.abs(remoteGeometry.viewport.height-800)<=2,JSON.stringify(remoteGeometry));
  assert.equal(remoteGeometry.documentOverflow,false,JSON.stringify(remoteGeometry));assert(remoteGeometry.dialogInside&&remoteGeometry.labelsInside,JSON.stringify(remoteGeometry));
  assert.equal(remoteGeometry.styles,5);assert.equal(remoteGeometry.accents,6);assert.deepEqual(remoteGeometry.visibleForbidden,[],JSON.stringify(remoteGeometry));
  assert.deepEqual(remoteGeometry.ranges,['界面音效音量'],JSON.stringify(remoteGeometry));
  const hoverCues=await other(`(async()=>{
    const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    window.__nativeCueCount=0;
    window.__nativeCreateOscillator=AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator=function(){window.__nativeCueCount+=1;return window.__nativeCreateOscillator.call(this);};
    const dialog=document.querySelector('.zx-native-style-dialog');
    const control=dialog.querySelector('.zx-native-style-reset');
    const enter=(target,pointerType='mouse',relatedTarget=document.body)=>target.dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType,relatedTarget}));
    const setSounds=value=>localStorage.setItem('zenix.ui-sounds.v1',JSON.stringify(value));
    const base={enabled:true,hover:true,volume:.4,enter:1,cancel:1,slide:1};
    await wait(120);enter(control);await wait(40);const first=window.__nativeCueCount;
    enter(control,'mouse',control);await wait(120);const descendant=window.__nativeCueCount;
    enter(control,'touch');await wait(40);const touch=window.__nativeCueCount;
    const disabled=document.createElement('button');disabled.disabled=true;disabled.textContent='disabled';dialog.append(disabled);enter(disabled);await wait(40);const disabledCount=window.__nativeCueCount;
    const silent=dialog.querySelector('[data-ui-sound=off]');enter(silent);await wait(40);const silentCount=window.__nativeCueCount;
    setSounds({...base,hover:false});enter(control);await wait(120);const hoverDisabled=window.__nativeCueCount;
    setSounds({...base,enabled:false});enter(control);await wait(120);const allDisabled=window.__nativeCueCount;
    setSounds(base);enter(control);await wait(120);const beforeHide=window.__nativeCueCount;
    window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));enter(control);await wait(120);const afterHide=window.__nativeCueCount;
    window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));await wait(80);enter(control);await wait(120);const afterRestore=window.__nativeCueCount;
    disabled.remove();return{first,descendant,touch,disabledCount,silentCount,hoverDisabled,allDisabled,beforeHide,afterHide,afterRestore};
  })()`);
  assert.equal(hoverCues.first,hoverCues.descendant,'the first mouse entry plays one hover cue');
  assert.equal(hoverCues.touch,hoverCues.descendant,'touch pointerover cannot replay the hover cue');
  assert.equal(hoverCues.disabledCount,hoverCues.touch,'disabled controls stay silent');
  assert.equal(hoverCues.silentCount,hoverCues.disabledCount,'data-ui-sound=off stays silent');
  assert.equal(hoverCues.hoverDisabled,hoverCues.silentCount,'hover feedback can be disabled independently');
  assert.equal(hoverCues.allDisabled,hoverCues.hoverDisabled,'the master mute suppresses hover feedback');
  assert.equal(hoverCues.afterHide,hoverCues.beforeHide,'pagehide releases the remote hover listener');
  assert.equal(hoverCues.afterRestore,hoverCues.afterHide+1,'cached pageshow reattaches one hover listener');
  await other(`(()=>{const control=document.querySelector('[data-appearance-key=style]');control.value='paper';control.dispatchEvent(new Event('change',{bubbles:true}));void 0})()`);
  await otherWait('document.documentElement.dataset.bentoStyle==="paper"');
  await other(`window.remoteSavedSet=Storage.prototype.setItem;Storage.prototype.setItem=function(){throw Error('remote quota')};void 0`);
  await other(`(()=>{const control=document.querySelector('[data-appearance-key=style]');control.value='glass';control.dispatchEvent(new Event('change',{bubbles:true}));void 0})()`);
  assert.equal(await other('document.documentElement.dataset.bentoStyle'),'paper');
  assert.equal(await other('document.querySelector(".zx-native-style-error").textContent'),'外观未能保存，请重试。');
  await other('Storage.prototype.setItem=window.remoteSavedSet;void 0');
  await clickOther('.zx-native-style-dialog form button[type=submit]');await otherWait('!document.querySelector(".zx-native-style-dialog")?.open');
  assert.equal(await other('document.activeElement.classList.contains("zx-native-style-open")'),true);
  peer.setContentSize(800,600);
  for(const width of [1440,900,640]){
    win.setContentSize(width,1000);await sleep(100);
    const geometry=await js(`(()=>{const r=s=>document.querySelector(s).getBoundingClientRect();const hero=r('.zx-home-hero'),character=r('.zx-home-character'),copy=r('.zx-home-copy');return{viewport:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth,contained:character.left>=hero.left+10&&character.right<=hero.right-10&&character.bottom<=hero.bottom-10,separate:copy.right<=character.left+1};})()`);
    assert.equal(geometry.overflow,false,JSON.stringify(geometry));assert(geometry.contained&&geometry.separate,JSON.stringify(geometry));await capture('home-'+width);
  }
  win.setContentSize(1440,1000);await js(`localStorage.setItem('zenix.ui-sounds.v1',JSON.stringify({enabled:true,hover:true,volume:.4,enter:1,cancel:1,slide:1}));window.dispatchEvent(new Event('zenix:sounds-changed'))`);
  await click('.zx-home-heading .zx-style-trigger');await wait('document.querySelector("dialog.zx-style-dialog")?.open');
  for(const style of ['default','glass','neon','paper','sharp']){
    await click(`[data-style-option=${style}]`);await wait(`document.documentElement.dataset.bentoStyle==='${style}'`);
    assert.equal(await other('document.documentElement.dataset.bentoStyle'),style,'same-origin peer updates');
    const expected={default:'rgb(23, 24, 28)',glass:'rgba(13, 22, 42, 0.48)',neon:'rgb(7, 12, 21)',paper:'rgb(34, 32, 28)',sharp:'rgb(18, 18, 20)'}[style];
    await wait(`getComputedStyle(document.querySelector('.zx-home-hero')).backgroundColor===${JSON.stringify(expected)}`);
    assert.equal(await js('getComputedStyle(document.querySelector(".zx-home-hero")).backgroundColor'),expected);
  }
  await click('[data-style-option=glass]');await click('.zx-style-dialog [aria-label="冰青"]');
  assert.equal(await other('document.documentElement.dataset.bentoAccent'),'cyan');
  await js(`window.savedSet=Storage.prototype.setItem;Storage.prototype.setItem=function(){throw Error('test quota')};void 0`);
  await click('[data-style-option=paper]');assert.equal(await js('document.documentElement.dataset.bentoStyle'),'glass');
  assert.equal(await js('document.querySelector(".zenix-style-settings [role=alert]").textContent'),'外观未能保存，请重试。');
  await js('Storage.prototype.setItem=window.savedSet;void 0');
  await click('.zx-style-reset');
  const wide=await settingsGeometry();
  assert.equal(wide.ok,true,JSON.stringify(wide));
  assert(Math.abs(wide.viewport.width-1440)<=2&&Math.abs(wide.viewport.height-1000)<=2,JSON.stringify(wide));
  assert.equal(wide.documentOverflow,false,JSON.stringify(wide));assert(wide.dialogInside&&wide.paneInside,JSON.stringify(wide));
  assert.equal(wide.styles,5);assert.equal(wide.swatches,6);assert(!wide.cardOverlaps&&!wide.swatchOverlaps&&!wide.blockOverlaps,JSON.stringify(wide));
  assert.deepEqual(wide.textOutside,[],JSON.stringify(wide));assert.deepEqual(wide.textOverflow,[],JSON.stringify(wide));assert.deepEqual(wide.visibleForbidden,[],JSON.stringify(wide));
  assert.deepEqual(wide.ranges,['界面音效音量']);
  await capture('style-dialog');
  win.setContentSize(320,900);await sleep(180);
  const narrow=await settingsGeometry();
  assert(Math.abs(narrow.viewport.width-320)<=2&&Math.abs(narrow.viewport.height-900)<=2,JSON.stringify(narrow));
  assert.equal(narrow.documentOverflow,false,JSON.stringify(narrow));assert(narrow.dialogInside&&narrow.paneInside,JSON.stringify(narrow));
  assert(!narrow.cardOverlaps&&!narrow.swatchOverlaps&&!narrow.blockOverlaps,JSON.stringify(narrow));
  assert.deepEqual(narrow.textOutside,[],JSON.stringify(narrow));assert.deepEqual(narrow.textOverflow,[],JSON.stringify(narrow));assert.deepEqual(narrow.visibleForbidden,[],JSON.stringify(narrow));
  await js(`(()=>{[...document.querySelectorAll('.zx-style-dialog [data-style-option]')].forEach((button,index)=>{const strong=button.querySelector('strong'),small=button.querySelector('small');strong.textContent=index===0?'通透玻璃层次与柔和背景效果':strong.textContent;small.textContent=index===0?'适合窄屏和较长中文描述的外观方案':small.textContent;});void 0})()`);
  const longLabels=await settingsGeometry();
  assert.equal(longLabels.documentOverflow,false,JSON.stringify(longLabels));assert(!longLabels.cardOverlaps&&!longLabels.blockOverlaps,JSON.stringify(longLabels));
  assert.deepEqual(longLabels.textOutside,[],JSON.stringify(longLabels));assert.deepEqual(longLabels.textOverflow,[],JSON.stringify(longLabels));
  await capture('style-dialog-320-long-labels');
  await click('.zx-style-dialog>header>button');assert.equal(await js('document.activeElement.classList.contains("zx-style-trigger")'),true);
  win.setContentSize(1440,1000);await sleep(120);
  await click('[data-destination=liked]');await wait('!!document.querySelector("[data-workspace=\\"collection:liked\\"]")');
  await js(`(async()=>{window.styleApi=await import('/ui/appearance.js');return window.styleApi.saveAppearance({...window.styleApi.defaults,style:'paper',mode:'light',button:'outline'});})()`);
  await wait('document.documentElement.dataset.theme==="light"');await sleep(220);await capture('collection-paper');
  assert.equal(await js('getComputedStyle(document.querySelector(".zenix-workspace-body")).backgroundColor'),'rgb(255, 253, 248)');
  await click('[data-destination=home]');await wait('!!document.querySelector(".zx-home-hero")');
  assert.equal(await js('document.documentElement.dataset.bentoStyle'),'paper');
  await js(`localStorage.setItem('zenix.ui-appearance.v1','{broken');window.dispatchEvent(new Event('zenix:appearance-changed'))`);
  await wait('document.documentElement.dataset.bentoStyle==="neon"');await click('.zx-home-heading .zx-style-trigger');
  assert(await js('!!document.querySelector(".zenix-style-settings [role=alert]")'));
  await click('[data-style-option=glass]');assert.equal(await js('localStorage.getItem("zenix.ui-appearance.v1")'),'{broken');await click('.zx-style-reset');
  await click('.zx-style-dialog>header>button');await js(`window.styleApi.saveAppearance({...window.styleApi.defaults,motion:false})`);
  await click('[data-destination=tasks]');await wait('!!document.querySelector(".zenix-offline-tasks")');assert.equal(await js('getComputedStyle(document.querySelector(".zx-route-transition")).display'),'none');
  await click('[data-destination=connections]');await click('[data-destination=home]');await wait('!!document.querySelector(".zx-home-hero")');
  await js('window.styleApi.saveAppearance({...window.styleApi.defaults})');
  await wait('getComputedStyle(document.querySelector(".zx-route-transition")).opacity==="0"');
  await click('[data-destination=tasks]');
  await wait('document.querySelector(".zx-route-transition").style.opacity==="1"');
  await wait('document.querySelector(".zx-route-transition").style.opacity==="0"');
  await wait('!!document.querySelector(".zenix-offline-tasks")');
  await other(`localStorage.setItem('zenix.ui-sounds.v1',JSON.stringify({enabled:true,volume:.4,enter:1,cancel:1,slide:1}))`);
  await click('[data-destination=settings]');await wait('!!document.querySelector(".yz-settings-redesign")');
  assert.equal(await js('document.querySelector("[aria-label=界面音效]").getAttribute("aria-checked")'),'true');
  await other(`localStorage.setItem('zenix.ui-sounds.v1',JSON.stringify({enabled:false,volume:.2,enter:1,cancel:1,slide:1}))`);
  await wait('document.querySelector("[aria-label=界面音效]").getAttribute("aria-checked")==="false"');
  await click('[aria-label=减少动效]');
  assert.equal(await js('document.querySelector("[aria-label=减少动效]").getAttribute("aria-checked")'),'true');
  await click('[aria-label=关闭设置]');await wait('!document.querySelector(".yz-settings-redesign")');
  await click('[data-destination=tasks]');await wait('!!document.querySelector(".zenix-offline-tasks")');
  assert.equal(await js('getComputedStyle(document.querySelector(".zx-route-transition")).display'),'none','application reduce-motion switch suppresses the grid wave');
  await click('[data-destination=home]');await wait('!!document.querySelector(".zx-home-hero")');
  await click('.zx-home-heading .zx-style-trigger');
  await js(`window.styleApi.saveAppearance({...window.styleApi.defaults,button:'solid',buttonFrame:true,radius:24,stroke:3,depth:8,height:52})`);await sleep(80);
  assert.equal(await js('document.documentElement.dataset.buttonStyle'),'blog');
  assert.equal(await js('document.documentElement.dataset.buttonFrame'),'normal');
  assert.equal(await js('document.documentElement.style.getPropertyValue("--zx-button-radius")'),'8px');
  assert.equal(await js('document.documentElement.style.getPropertyValue("--zx-button-stroke")'),'1px');
  assert.equal(await js('document.documentElement.style.getPropertyValue("--zx-button-depth")'),'2px');
  assert.equal(await js('document.documentElement.style.getPropertyValue("--zx-button-height")'),'40px');
  assert.deepEqual(await js(`(()=>{const saved=JSON.parse(localStorage.getItem('zenix.ui-appearance.v1'));return {button:saved.button,buttonFrame:saved.buttonFrame,radius:saved.radius,stroke:saved.stroke,depth:saved.depth,height:saved.height};})()`),{button:'solid',buttonFrame:true,radius:24,stroke:3,depth:8,height:52},'legacy fields remain readable and stored');
  console.log('APPLICATION_STYLE_PASS');peer.destroy();win.destroy();app.quit();
}).catch(error=>{console.error(error);app.exit(1);});
