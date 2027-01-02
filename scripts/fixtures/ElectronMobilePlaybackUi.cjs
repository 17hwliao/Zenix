const {app,BrowserWindow}=require('electron'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
if(!process.env.ZENIX_TEST_USER_DATA||!process.env.ZENIX_TEST_UI_URL)throw Error('Isolated fixture required');
app.setPath('userData',process.env.ZENIX_TEST_USER_DATA);
// Stable geometry/interaction fixture; this is not a hardware frame-rate benchmark.
app.disableHardwareAcceleration();
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
app.whenReady().then(async()=>{
  const window=new BrowserWindow({show:false,width:390,height:820,useContentSize:true,webPreferences:{offscreen:true,sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
  // Hosted Windows runners can request reduced motion. These assertions exercise
  // the full animation path, so establish that preference before React mounts.
  await window.loadURL('about:blank');
  window.webContents.debugger.attach('1.3');
  window.webContents.setAudioMuted(true);
  await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
  window.webContents.on('console-message',event=>{if(event.level==='error')console.error(event.message);});
  const evaluate=async code=>{try{return await window.webContents.executeJavaScript(code,true);}catch(error){console.error('Fixture expression failed:',code);throw error;}};
  const wait=async(code,attempts=320)=>{for(let i=0;i<attempts;i++){if(await evaluate(code))return;await sleep(50);}console.error(await evaluate('JSON.stringify({playback:window.fixture?.state.playback.track?.id,selectionRevision:window.fixture?.state.playback.selectionRevision,mini:document.querySelector(".mobile-mini strong")?.textContent,queue:window.fixture?.state.playback.queue.map(t=>t.id),calls:window.fixture?.calls.slice(-8),events:window.fixture?.events?.slice(-16),rows:[...document.querySelectorAll(".swipe-track-row")].map(e=>({text:e.textContent,rect:e.getBoundingClientRect().toJSON(),style:e.getAttribute("style")})),layout:(()=>{const mini=document.querySelector(".mobile-mini"),rect=mini?.getBoundingClientRect(),point=rect?{x:Math.round(rect.x+rect.width/2),y:Math.round(rect.y+rect.height/2)}:null,hit=point?document.elementFromPoint(point.x,point.y):null,status=document.querySelector(".mobile-source-status")?.getBoundingClientRect();return{page:document.querySelector(".mobile-content")?.dataset.page,phase:document.querySelector(".mobile-route-transition")?.dataset.phase,full:Boolean(document.querySelector(".mobile-full-player")),search:Boolean(document.querySelector(".mobile-search")),miniInert:mini?.inert,miniHidden:mini?.getAttribute("aria-hidden"),miniRect:rect?.toJSON(),hit:String(hit?.className||hit?.tagName||""),statusRect:status?.toJSON()};})()})'));throw Error('UI timeout: '+code);};
  const click=async selector=>{await wait(`!!document.querySelector(${JSON.stringify(selector)})`);await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);await sleep(100);};
  const bounds=selector=>evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};})()`);
  const pointer=async(selector,dx=0,dy=0,hold=0)=>{const point=await bounds(selector);window.webContents.sendInputEvent({type:'mouseMove',...point});window.webContents.sendInputEvent({type:'mouseDown',...point,button:'left',clickCount:1});if(hold)await sleep(hold);if(dx||dy){for(let step=1;step<=5;step++){window.webContents.sendInputEvent({type:'mouseMove',x:point.x+Math.round(dx*step/5),y:point.y+Math.round(dy*step/5),modifiers:['leftButtonDown']});await sleep(20);}}window.webContents.sendInputEvent({type:'mouseUp',x:point.x+dx,y:point.y+dy,button:'left',clickCount:1});await sleep(100);};
  const doubleClick=async selector=>{await wait(`!!document.querySelector(${JSON.stringify(selector)})`);await evaluate(`(()=>{const node=document.querySelector(${JSON.stringify(selector)});node.click();node.click();})()`);await sleep(100);};
  const screenshot=async name=>{for(let i=0;i<14;i++){const phase=await evaluate('document.querySelector(".mobile-route-transition")?.dataset.phase');if(!phase||phase==='idle')break;await sleep(50);}await sleep(140);let bytes;try{bytes=(await window.webContents.capturePage()).toPNG();}catch(error){
    // Readback can fail in offscreen software Viz without a DOM/renderer failure.
    // Keep every behavioral assertion; use one actual CDP screenshot as fallback.
    console.error('Offscreen screenshot fallback:',name,String(error));
    const captured=await window.webContents.debugger.sendCommand('Page.captureScreenshot',{format:'png'});bytes=Buffer.from(captured.data,'base64');
  }await fs.writeFile(path.join(app.getPath('userData'),name),bytes);};
  const assertVersionToolbar=async(width,current,shotName)=>{
    window.setContentSize(width,820);
    await sleep(450);
    await wait(`Math.abs(innerWidth-${width})<=2&&!!document.querySelector('.space-sticker.is-expanded .track-versions-trigger')`);
    const layout=await evaluate(`(()=>{
      const sticker=document.querySelector('.space-sticker.is-expanded');
      const toolbar=sticker.querySelector('.sticker-toolbar');
      const version=toolbar.querySelector('.track-versions-trigger');
      const title=sticker.querySelector('.space-song');
      const rect=element=>{const value=element.getBoundingClientRect();return{left:value.left,top:value.top,right:value.right,bottom:value.bottom,width:value.width,height:value.height};};
      const overlap=(first,second)=>!(first.right<=second.left||second.right<=first.left||first.bottom<=second.top||second.bottom<=first.top);
      const versionRect=rect(version),toolbarRect=rect(toolbar),stickerRect=rect(sticker),titleRect=rect(title);
      const otherButtons=[...toolbar.querySelectorAll('button:not(.track-versions-trigger)')].map(button=>({label:button.getAttribute('aria-label')||button.textContent.trim(),rect:rect(button)})).filter(item=>item.rect.width>1&&item.rect.height>1);
      const centerElement=document.elementFromPoint(versionRect.left+versionRect.width/2,versionRect.top+versionRect.height/2);
      return {
        viewport:{width:innerWidth,height:innerHeight},sticker:stickerRect,toolbar:toolbarRect,version:versionRect,title:titleRect,otherButtons,
        textClipped:version.scrollWidth>version.clientWidth+1||version.scrollHeight>version.clientHeight+1,
        insideSticker:versionRect.left>=stickerRect.left-.5&&versionRect.right<=stickerRect.right+.5&&versionRect.top>=stickerRect.top-.5&&versionRect.bottom<=stickerRect.bottom+.5,
        insideViewport:versionRect.left>=-.5&&versionRect.right<=innerWidth+.5&&versionRect.top>=-.5&&versionRect.bottom<=innerHeight+.5,
        insideToolbar:versionRect.left>=toolbarRect.left-.5&&versionRect.right<=toolbarRect.right+.5&&versionRect.top>=toolbarRect.top-.5&&versionRect.bottom<=toolbarRect.bottom+.5,
        overlapsOther:otherButtons.some(item=>overlap(versionRect,item.rect)),
        overlapsTitle:overlap(versionRect,titleRect),
        centerReachable:Boolean(centerElement&&version.contains(centerElement)),
      };
    })()`);
    const failed=[];for(const key of ['textClipped','overlapsOther','overlapsTitle'])if(layout[key])failed.push(key);for(const key of ['insideSticker','insideViewport','insideToolbar','centerReachable'])if(!layout[key])failed.push(key);
    assert.deepEqual(failed,[],`mobile version controls remain readable at ${width}px (${current?'current':'not-current'}): ${JSON.stringify(layout)}`);
    await screenshot(shotName);
  };
  await window.loadURL(process.env.ZENIX_TEST_UI_URL);
  assert.equal(await evaluate('matchMedia("(prefers-reduced-motion: reduce)").matches'),false,'animation fixture must run with motion enabled');
  await wait('window.fixture&&document.querySelector(".mobile-mini")&&!document.querySelector(".mobile-boot")',600);
  await wait('!!document.querySelector(".mobile-home-hero .home-resume .home-play")');
  assert.equal(await evaluate('document.querySelectorAll(".mobile-nav>button").length'),4,'mobile dock exposes home, space, sources and settings');
  assert.equal(await evaluate('!!document.querySelector(".mobile-home-hero .zx-blog-turntable")'),false,'mobile home keeps only the interactive dock companion');
  assert.equal(await evaluate('["primary","secondary","ghost","icon"].every(variant=>document.querySelector(`[data-mobile-button="${variant}"]`))'),true,'home renders the semantic mobile button variants');
  assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth+1'),true,'mobile home has no horizontal overflow');
  assert.equal(await evaluate('(()=>{const dock=document.querySelector(".mobile-nav").getBoundingClientRect(),mini=document.querySelector(".mobile-mini").getBoundingClientRect();return mini.bottom<=dock.top+1;})()'),true,'mini player does not overlap the bottom dock');
  await wait('document.querySelector(".assistant-corner-character canvas")?.dataset.renderer==="rig"');
  const companionOnPlayback=async selector=>evaluate(`(async()=>{await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));const character=document.querySelector('.assistant-corner-character'),canvas=character.querySelector('canvas'),feet=character.getBoundingClientRect(),media=canvas.getBoundingClientRect(),ground=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(),pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;let foot=-1;for(let y=canvas.height-1;y>=0&&foot<0;y--)for(let x=0;x<canvas.width;x++)if(pixels[(y*canvas.width+x)*4+3]>24){foot=y+1;break;}return{selector:${JSON.stringify(selector)},containerGap:ground.top-feet.bottom,footGap:foot<0?null:ground.top-(media.top+foot/canvas.height*media.height),viewportWidth:innerWidth,viewportHeight:innerHeight,left:feet.left,right:feet.right};})()`);
  const playbackCompanion=await companionOnPlayback('.mobile-mini');
  assert(Math.abs(playbackCompanion.containerGap)<=1,'mobile companion container stands on the mini player: '+JSON.stringify(playbackCompanion));
  assert(playbackCompanion.footGap!==null&&playbackCompanion.footGap>=-1&&playbackCompanion.footGap<=6,'mobile companion visible feet meet the mini player: '+JSON.stringify(playbackCompanion));
  await evaluate(`(()=>{const mini=document.querySelector('.mobile-mini');mini.dataset.testDisplay=mini.style.display;mini.style.display='none';window.dispatchEvent(new Event('resize'));return true;})()`);
  const navigationCompanion=await companionOnPlayback('.mobile-nav');
  assert(Math.abs(navigationCompanion.containerGap)<=1,'mobile companion falls back to navigation when playback is hidden: '+JSON.stringify(navigationCompanion));
  await evaluate(`(()=>{const mini=document.querySelector('.mobile-mini');mini.style.display=mini.dataset.testDisplay||'';delete mini.dataset.testDisplay;window.dispatchEvent(new Event('resize'));return true;})()`);
  await wait('Math.abs(document.querySelector(".assistant-corner-character").getBoundingClientRect().bottom-document.querySelector(".mobile-mini").getBoundingClientRect().top)<=1');
  // A catalog started from settings must not inherit the playlist the user visited earlier.
  await click('.home-collections button:nth-child(4)');
  await wait('!!document.querySelector(".mobile-sheet .list-row button:first-child")');
  await click('.mobile-sheet .list-row button:first-child');
  await wait('document.querySelector(".mobile-content")?.dataset.page==="space"&&document.querySelector(".mobile-route-transition")?.dataset.phase==="idle"');
  await doubleClick('.mini-info');
  await wait('!!document.querySelector(".mobile-full-player")');
  await click('.mobile-full-player .full-song .listening-row button:first-child');
  await wait('!!document.querySelector(".mobile-sheet [data-mobile-setting=catalog], .mobile-sheet .listening-panel .listening-collection button")');
  await click('.mobile-sheet .listening-panel .listening-collection button');
  await wait('!!([...document.querySelectorAll(".mobile-sheet .listening-panel button")].find(button=>button.textContent.includes("播放全部")))');
  await evaluate('[...document.querySelectorAll(".mobile-sheet .listening-panel button")].find(button=>button.textContent.includes("播放全部")).click()');
  await wait('window.fixture.calls.some(call=>call.action==="play")');
  assert.equal(await evaluate('window.fixture.calls.filter(call=>call.action==="play").at(-1).payload.tracks.every(track=>track.playlistId===undefined)'),true,'full-player catalog playback cannot inherit its previous playlist');
  await click('.sheet-close');
  await wait('!document.querySelector(".mobile-sheet")');
  await click('.mobile-full-player>header>button:first-child');
  await wait('!document.querySelector(".mobile-full-player")');
  await evaluate('window.fixture.calls.length=0');
  await click('.mobile-header [aria-label="设置"]');
  await wait('document.querySelector(".mobile-content")?.dataset.page==="settings"&&document.querySelector(".mobile-route-transition")?.dataset.phase==="idle"');
  await wait('document.querySelectorAll(".listening-settings-tabs>button").length===6');
  await evaluate('document.querySelectorAll(".listening-settings-tabs>button")[5].click()');
  await wait('document.querySelectorAll(".listening-settings-tabs>button")[5]?.getAttribute("aria-pressed")==="true"');
  await wait('!!document.querySelector("[data-mobile-setting=catalog] summary")');
  await click('[data-mobile-setting="catalog"] summary');
  await wait('!!document.querySelector("[data-mobile-setting=catalog] .listening-collection button")');
  await click('[data-mobile-setting="catalog"] .listening-collection button');
  await wait('!!([...document.querySelectorAll("[data-mobile-setting=catalog] button")].find(button=>button.textContent.includes("播放全部")))');
  await evaluate('[...document.querySelectorAll("[data-mobile-setting=catalog] button")].find(button=>button.textContent.includes("播放全部")).click()');
  await wait('window.fixture.calls.some(call=>call.action==="play")');
  assert.equal(await evaluate('window.fixture.calls.filter(call=>call.action==="play").at(-1).payload.tracks.every(track=>track.playlistId===undefined)'),true,'settings catalog playback cannot inherit a previously visited playlist');
  await evaluate('document.querySelectorAll(".listening-settings-tabs>button")[0].click()');
  await click('.brand');
  await wait('document.querySelector(".mobile-content")?.dataset.page==="home"&&document.querySelector(".mobile-route-transition")?.dataset.phase==="idle"');
  await evaluate('window.fixture.calls.length=0');
  await evaluate(`(()=>{const opener=document.querySelector('.mobile-header [aria-label="搜索歌曲"]');opener.focus();opener.click();})()`);
  await wait('!!document.querySelector(".mobile-search[role=dialog]")');
  assert.equal(await evaluate('[...document.querySelectorAll(".mobile-header,.mobile-page-host,.mobile-nav,.mobile-mini")].every(element=>element.inert)'),true,'an open mobile dialog inerts every background interaction surface');
  assert.equal(await evaluate('document.querySelector(".mobile-search").contains(document.activeElement)'),true,'opening a mobile dialog moves focus inside it');
  await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))`);
  await wait('!document.querySelector(".mobile-search")');
  await sleep(250);
  const focusAfterDialog=await evaluate(`(()=>{const opener=document.querySelector('.mobile-header [aria-label="搜索歌曲"]');return{active:document.activeElement?.getAttribute("aria-label"),connected:opener.isConnected,inert:Boolean(opener.closest('[inert]')),headerInert:document.querySelector('.mobile-header').hasAttribute('inert')};})()`);
  assert.deepEqual(focusAfterDialog,{active:'搜索歌曲',connected:true,inert:false,headerInert:false},'closing a mobile dialog restores its trigger focus');
  await evaluate(`window.fixture.setProgress({trackId:'fixture-0',position:12,duration:120,playing:true,playWhenReady:true,buffering:false,queueIndex:0,quality:'high',cacheStatus:'partial'})`);
  await wait('document.querySelector(".mobile-mini .cache-playback-badge")?.textContent.includes("部分缓存")');
  await evaluate(`window.fixture.setProgress({trackId:'fixture-0',position:24,duration:120,playing:true,playWhenReady:true,buffering:false,queueIndex:0,quality:'high',cacheStatus:'complete'})`);
  await wait('document.querySelector(".mobile-mini .cache-playback-badge")?.textContent.includes("完整缓存")');
  await evaluate(`window.fixture.setSnapshot({playback:{...window.fixture.state.playback,track:{...window.fixture.state.playback.queue[2]},queueIndex:2,selectionRevision:3,position:0,duration:120,playing:true,playWhenReady:true,cacheStatus:'stream'}},false)`);
  await sleep(100);
  const switchedTrack=await evaluate(`({fixture:window.fixture.state.playback.track?.id,text:document.querySelector('.mobile-mini strong')?.textContent,hidden:document.hidden})`);
  assert.equal(switchedTrack.fixture,'fixture-2',JSON.stringify(switchedTrack));
  assert.equal(switchedTrack.text,'Fixture 2',JSON.stringify(switchedTrack));
  await evaluate(`window.fixture.setProgress({trackId:'fixture-0',selectionRevision:2,position:99,duration:999,playing:true,playWhenReady:true,buffering:false,queueIndex:0,quality:'high',cacheStatus:'complete'})`);
  await sleep(150);
  assert.equal(await evaluate('document.querySelector(".mobile-mini .mobile-seek span")?.textContent'),'0:00','late progress from the previous track cannot replace the authoritative track clock');
  await evaluate(`window.fixture.setProgress({trackId:'fixture-2',selectionRevision:2,position:88,duration:888,playing:true,playWhenReady:true,buffering:false,queueIndex:2,quality:'high',cacheStatus:'complete'})`);
  await sleep(150);
  assert.equal(await evaluate('document.querySelector(".mobile-mini .mobile-seek span")?.textContent'),'0:00','late progress from an older selection revision cannot replace the current clock');
  await evaluate(`window.fixture.setSnapshot({playback:{...window.fixture.state.playback,track:{...window.fixture.state.playback.queue[0]},queueIndex:0,position:24,duration:120,cacheStatus:'complete',playing:true,playWhenReady:true}},false)`);
  await wait('document.querySelector(".mobile-mini strong")?.textContent==="Fixture 0"');
  await evaluate(`window.fixture.setSnapshot({playback:{...window.fixture.state.playback,selectionRevision:9}},false)`);
  await wait('document.querySelector(".mobile-mini .mobile-seek input")?.dataset.selectionRevision==="9"&&document.querySelector(".mobile-mini .mobile-seek input")?.dataset.trackId==="fixture-0"');
  const seekPoint=await bounds('.mobile-mini .mobile-seek input');
  window.webContents.sendInputEvent({type:'mouseMove',...seekPoint});
  window.webContents.sendInputEvent({type:'mouseDown',...seekPoint,button:'left',clickCount:1});
  window.webContents.sendInputEvent({type:'mouseMove',x:seekPoint.x+28,y:seekPoint.y,modifiers:['leftButtonDown']});
  await wait('document.querySelector(".mobile-mini .mobile-seek input")?.dataset.dragging==="true"');
  await evaluate(`window.fixture.setSnapshot({playback:{...window.fixture.state.playback,track:{...window.fixture.state.playback.queue[1]},queueIndex:1,selectionRevision:10,position:0,duration:120}},false)`);
  await wait('document.querySelector(".mobile-mini strong")?.textContent===window.fixture.state.playback.track.title');
  window.webContents.sendInputEvent({type:'mouseUp',x:seekPoint.x+28,y:seekPoint.y,button:'left',clickCount:1});
  await wait('window.fixture.seekRejections.length===1');
  const lateSeek=await evaluate(`({position:window.fixture.state.playback.position,expected:window.fixture.seekRejections[0].expected})`);
  assert.deepEqual(lateSeek,{position:0,expected:{id:'fixture-0',selectionRevision:9,recordingIdentity:'local\u0000\u0000fixture-0'}},'a drag that began on the previous track cannot seek the new track');
  await evaluate(`window.fixture.setSnapshot({playback:{...window.fixture.state.playback,track:{...window.fixture.state.playback.queue[0]},queueIndex:0,selectionRevision:11,position:24,duration:120}},false)`);
  await wait('document.querySelector(".mobile-mini strong")?.textContent==="Fixture 0"');
  for(const width of [320,360,390,430]){
    window.setContentSize(width,820);await sleep(120);
    assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth+1'),true,'mobile home fits width '+width);
    const entryButtons=await evaluate(`[...document.querySelectorAll('.home-entry-actions>button')].map(button=>{const rect=button.getBoundingClientRect();return{left:rect.left,right:rect.right,width:rect.width,height:rect.height,scrollWidth:button.scrollWidth,clientWidth:button.clientWidth,scrollHeight:button.scrollHeight,clientHeight:button.clientHeight,whiteSpace:getComputedStyle(button).whiteSpace};})`);
    assert.equal(entryButtons.length,2,'mobile home exposes both primary entries');
    assert(entryButtons.every(button=>button.left>=0&&button.right<=width+1&&button.scrollWidth<=button.clientWidth+1&&button.scrollHeight<=button.clientHeight+1),'home entry labels stay on one readable line at '+width+': '+JSON.stringify(entryButtons));
    assert(entryButtons.every(button=>button.whiteSpace==='nowrap'&&button.height<=52),'mobile home entries use single-line full-width buttons: '+JSON.stringify(entryButtons));
    await screenshot('mobile-neon-home-'+width+'.png');
  }
  window.setContentSize(390,820);await sleep(120);
  // The destination remains on home until the pixel cover can own the viewport.
  await click('.home-collections button:first-child');
  assert.equal(await evaluate('document.querySelector(".mobile-route-transition")?.dataset.phase'),'cover');
  assert.equal(await evaluate('document.querySelector(".mobile-content")?.dataset.page'),'home');
  await wait('document.querySelector(".mobile-content")?.dataset.page==="space"');
  await wait('document.querySelector(".mobile-route-transition")?.dataset.phase==="idle"');
  await click('.brand');
  await wait('document.querySelector(".mobile-content")?.dataset.page==="home"&&document.querySelector(".mobile-route-transition")?.dataset.phase==="idle"');
  await evaluate(`(()=>{const nav=document.querySelectorAll('.mobile-nav>button');nav[2].click();nav[3].click();nav[2].click();})()`);
  await wait('document.querySelector(".mobile-content")?.dataset.page==="sources"&&document.querySelector(".mobile-route-transition")?.dataset.phase==="idle"');
  assert.equal(await evaluate('document.querySelector(".mobile-content").dataset.page'),'sources','rapid navigation back to the pending target clears the stale queued page');
  await click('.brand');
  await wait('document.querySelector(".mobile-content")?.dataset.page==="home"&&document.querySelector(".mobile-route-transition")?.dataset.phase==="idle"');
  const initialPlayback=await evaluate('window.fixture.state.playback');
  await evaluate(`window.dispatchEvent(new CustomEvent('zenix-assistant-control',{detail:{action:'pure-lyrics',args:{},accept(){}}}))`);
  await wait('!!document.querySelector(".mobile-full-player.is-pure-lyrics")');
  assert.equal(await evaluate('window.fixture.calls.filter(c=>["play","toggle","next","previous"].includes(c.action)).length'),0);
  await click('[aria-label="收起"]');await wait('!document.querySelector(".mobile-full-player")');

  await evaluate(`window.dispatchEvent(new CustomEvent('zenix-assistant-navigate',{detail:{page:'home',accept(){}}}))`);await wait('!!document.querySelector(".home-collections")');
  await evaluate('window.fixture.failAction="next"');
  await click('.mobile-mini [aria-label="下一首"]');await wait('!!document.querySelector("[aria-label=关闭提示]")');
  await click('[aria-label="关闭提示"]');await wait('!document.querySelector(".mobile-toast")');
  await evaluate('delete window.fixture.failAction');
  await evaluate(`window.fixture.setSnapshot({playback:{...window.fixture.state.playback,sourceActivity:{phase:'resolving',startedAt:Date.now()-5000,message:'正在获取标准品质音频 · Source B（2/7）'}}})`);
  await wait('document.querySelector(".source-status-copy small")?.textContent.includes("等待当前阶段完成")');
  await wait('document.querySelector(".playback-details textarea")?.value.includes("等待：5 秒")');
  window.setContentSize(320,741);await sleep(120);
  const statusGeometry=await evaluate(`(()=>{const element=document.querySelector('.mobile-source-status'),companion=document.querySelector('.assistant-corner-character'),rect=element.getBoundingClientRect(),feet=companion.getBoundingClientRect(),overlap=!(rect.right<=feet.left||feet.right<=rect.left||rect.bottom<=feet.top||feet.bottom<=rect.top);return{position:getComputedStyle(element).position,top:rect.top,bottom:rect.bottom,left:rect.left,right:rect.right,width:innerWidth,height:innerHeight,companion:{top:feet.top,bottom:feet.bottom,left:feet.left,right:feet.right},overlapsCompanion:overlap};})()`);
  assert.equal(statusGeometry.position,'fixed','source processing status remains in the viewport layer');
  assert(statusGeometry.top>=0&&statusGeometry.bottom<=statusGeometry.height+1&&statusGeometry.left>=0&&statusGeometry.right<=statusGeometry.width+1,'source processing status stays fully visible at 320px: '+JSON.stringify(statusGeometry));
  assert.equal(statusGeometry.overlapsCompanion,false,'source processing status stays clear of the visible companion: '+JSON.stringify(statusGeometry));
  await screenshot('mobile-source-status-above-companion.png');
  await click('.mobile-header [aria-label="搜索歌曲"]');await wait('!!document.querySelector(".mobile-search")');
  assert.equal(await evaluate('!!document.querySelector(".mobile-source-status")'),false,'an open search dialog owns the only interactive status surface');
  await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))`);await wait('!document.querySelector(".mobile-search")&&!!document.querySelector(".mobile-source-status")');
  await doubleClick('.mini-info');await wait('!!document.querySelector(".mobile-full-player")');
  const containedStatus=await evaluate(`(()=>{const element=document.querySelector('.mobile-full-player .mobile-source-status'),rect=element?.getBoundingClientRect();return{found:Boolean(element),position:element?getComputedStyle(element).position:null,top:rect?.top,bottom:rect?.bottom,height:innerHeight};})()`);
  assert.equal(containedStatus.found,true,'full player keeps processing status inside its modal');
  assert.equal(containedStatus.position,'relative','processing status leaves the fixed viewport layer inside full player');
  assert(containedStatus.top>=0&&containedStatus.bottom<=containedStatus.height+1,'contained processing status remains visible: '+JSON.stringify(containedStatus));
  await click('[aria-label="收起"]');await wait('!document.querySelector(".mobile-full-player")');
  window.setContentSize(390,820);await sleep(120);
  const beforeStop=await evaluate('window.fixture.calls.filter(c=>c.action==="toggle").length');
  await click('.mobile-source-status .source-status-actions>button');
  assert.equal(await evaluate('window.fixture.calls.filter(c=>c.action==="toggle").length'),beforeStop+1,'stop cancels loading through the playback command');
  assert.equal(await evaluate('window.fixture.state.playback.playWhenReady'),false);
  await evaluate(`window.fixture.setSnapshot({playback:{...window.fixture.state.playback,sourceActivity:{phase:'failed',startedAt:Date.now(),message:'资源暂不可用',detail:'Source B: HTTP not permitted https://fixture.invalid/audio?token=synthetic-secret'}}})`);
  await wait('!!document.querySelector(".mobile-source-status details")');await click('.mobile-source-status summary');
  assert.match(await evaluate('document.querySelector(".mobile-source-status details").textContent'),/HTTP not permitted/);
  assert.equal(await evaluate('document.querySelector(".mobile-source-status details").textContent.includes("synthetic-secret")'),false,'resource URLs are not displayed in diagnostics');
  const beforeDismiss=await evaluate('window.fixture.calls.filter(c=>c.action==="toggle"||c.action==="play").length');
  await click('[aria-label="关闭播放错误"]');await wait('!document.querySelector(".mobile-source-status")');
  await evaluate('window.fixture.setSnapshot({playback:{...window.fixture.state.playback,position:1}})');await sleep(100);
  assert.equal(await evaluate('!!document.querySelector(".mobile-source-status")'),false,'progress snapshots cannot resurrect a dismissed error');
  assert.equal(await evaluate('window.fixture.calls.filter(c=>c.action==="toggle"||c.action==="play").length'),beforeDismiss,'dismiss never pauses or retries audio');
  await evaluate(`window.fixture.setSnapshot({playback:{...window.fixture.state.playback,sourceActivity:{phase:'failed',startedAt:Date.now(),message:'新的失败'}}})`);
  await wait('!!document.querySelector("[aria-label=关闭播放错误]")');
  await click('[aria-label="关闭播放错误"]');
  await evaluate(`window.fixture.setSnapshot({playback:${JSON.stringify(initialPlayback)}});window.fixture.calls.length=0`);
  assert.equal(await evaluate('!!document.querySelector(".mobile-mini [aria-label=暂停]")'),true,'loading intent must show pause, not play');
  assert.match(await evaluate('document.querySelector(".cache-playback-badge").textContent'),/完整缓存/);await evaluate('window.fixture.events=[];["pointerdown","pointermove","pointerup","pointercancel"].forEach(type=>document.addEventListener(type,e=>{window.fixture.events.push({type,x:e.clientX,y:e.clientY,button:e.button,buttons:e.buttons,target:e.target.className});},true));');
  await wait('document.querySelector(".mobile-route-transition")?.dataset.phase==="idle"');
  await pointer('.mini-info',0,0,550);await wait('!!document.querySelector(".song-quick-actions")');
  assert.equal(await evaluate('window.fixture.calls.filter(value=>value.action==="toggle"||value.action==="play").length'),0,'long press did not toggle loading playback');
  await screenshot('mobile-quick-save.png');
  await click('.song-quick-actions .pill');await wait('!!document.querySelector(".song-save-feedback")');await screenshot('mobile-save-animation.png');
  const savedCollections=await evaluate('({liked:window.fixture.state.personal.liked.length,favorites:window.fixture.state.personal.favorites.length,calls:window.fixture.calls.slice(-8)})');
  assert.equal(savedCollections.liked,1,JSON.stringify(savedCollections));assert.equal(savedCollections.favorites,1,JSON.stringify(savedCollections));
  await sleep(1100);await pointer('.mini-info',0,0,550);await wait('!!document.querySelector(".song-quick-actions")');await click('.song-quick-actions .pill');
  assert.equal(await evaluate('window.fixture.state.personal.liked.length'),1,'repeat quick-save must not toggle off');
  await wait('!document.querySelector(".song-save-feedback")');await doubleClick('.mini-info');await wait('!!document.querySelector(".mobile-full-player")');await sleep(300);await pointer('.full-song',0,0,550);await wait('!!document.querySelector(".song-quick-actions")');await click('.sheet-close');await click('[aria-label="收起"]');await sleep(400);await click('[aria-label="当前播放列表"]');await wait('document.querySelectorAll(".swipe-track-row").length===5');
  for(const width of [320,360,390,430]){window.setContentSize(width,820);await sleep(100);assert.equal(await evaluate('[...document.querySelectorAll(".mobile-sheet,.swipe-track-row")].every(el=>el.scrollWidth<=el.clientWidth+2)'),true,'playlist geometry '+width);}
  window.setContentSize(390,820);await sleep(100);await screenshot('mobile-swipe-playlist.png');
  // Non-current rows: swiping queue must not touch the saved playlist or pause current resolution.
  await pointer('[data-swipe-track-id="fixture-1"] .swipe-track-row>button:first-child',-100);await wait('window.fixture.state.playback.queue.length===4');
  await sleep(300);await pointer('[data-swipe-track-id="fixture-2"] .swipe-track-row>button:first-child',100);await wait('window.fixture.state.playback.queue.length===3');
  assert.equal(await evaluate('window.fixture.state.personal.playlists[0].tracks.length'),5);
  assert.equal(await evaluate('window.fixture.calls.filter(value=>value.action==="toggle"||value.action==="play").length'),0,'swipe must not trigger row play');
  // Cancelled horizontal gesture and a vertical scroll never remove a row.
  await evaluate(`(()=>{const e=document.querySelector('.swipe-track-row');const fire=(type,x,y)=>e.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerId:77,isPrimary:true,button:0,clientX:x,clientY:y}));fire('pointerdown',100,100);fire('pointermove',100,140);fire('pointercancel',100,140);})()`);await sleep(500);
  assert.equal(await evaluate('window.fixture.state.playback.queue.length'),3);
  await click('.sheet-close');await click('.home-collections button:nth-child(4)');await wait('!!document.querySelector(".mobile-sheet")');await evaluate('[...document.querySelectorAll(".mobile-sheet .list-row button")].find(el=>el.textContent.includes("测试歌单")).click()');
  await wait('!!document.querySelector("[aria-label=管理歌单歌曲]")&&document.querySelector(".mobile-route-transition")?.dataset.phase==="idle"');await click('[aria-label="管理歌单歌曲"]');await wait('document.querySelectorAll(".swipe-track-row").length===5');
  await pointer('[data-swipe-track-id="fixture-1"] .swipe-track-row>button:first-child',-100);await wait('window.fixture.state.personal.playlists[0].tracks.length===4');
  assert.equal(await evaluate('window.fixture.state.playback.queue.length'),3,'saved playlist removal must not alter active queue');
  await wait('document.querySelectorAll(".swipe-track-row").length===4');await click('[aria-label="播放 Fixture 2"]');await sleep(400);assert.equal(await evaluate('!!document.querySelector(".zenix-mobile")&&!!document.querySelector(".space-viewport")'),true,'partial native play response must preserve sources and personal state');assert.equal(await evaluate('window.fixture.state.playback.track.id'),'fixture-2');
  await click('[aria-label="设置"]');await wait('!!document.querySelector(".settings-card")');
  await evaluate(`window.fixture.setSnapshot({playback:{...window.fixture.state.playback,quality:'lossless'}})`);
  await wait(`document.querySelector('[aria-label="播放品质"]')?.textContent.includes('无损')`);
  if(await evaluate('!!document.querySelector("[aria-label=关闭提示]")'))await click('[aria-label="关闭提示"]');
  const settingsTabs=await evaluate(`(()=>{const nav=document.querySelector('.listening-settings-tabs'),buttons=[...nav.querySelectorAll('button')],rects=buttons.map(button=>{const rect=button.getBoundingClientRect();return{left:rect.left,right:rect.right,top:rect.top,width:rect.width,height:rect.height};});return{count:buttons.length,display:getComputedStyle(nav).display,columns:getComputedStyle(nav).gridTemplateColumns.split(' ').filter(Boolean).length,rows:new Set(rects.map(rect=>Math.round(rect.top))).size,allVisible:rects.every(rect=>rect.left>=0&&rect.right<=innerWidth+1&&rect.width>=44&&rect.height>=44)};})()`);
  assert.deepEqual(settingsTabs,{count:6,display:'grid',columns:3,rows:2,allVisible:true},'all setting categories remain visible as three-column touch targets');
  await screenshot('mobile-settings-playback.png');
  await evaluate(`[...document.querySelectorAll('[aria-label="设置分类"] button')].find(button=>button.textContent==='设备与下载').click()`);
  await wait('!!document.querySelector("[aria-label=电脑遥控地址]")');
  for(const width of [320,390,430]){window.setContentSize(width,820);await sleep(60);assert.equal(await evaluate('document.querySelector(".mobile-content").scrollWidth<=document.querySelector(".mobile-content").clientWidth+1'),true,'categorized settings fit mobile width '+width);}
  window.setContentSize(390,820);await screenshot('mobile-settings-devices.png');
  const localBeforeRemote=await evaluate('JSON.stringify(window.fixture.state.playback)');
  await evaluate(`(()=>{for(const [label,value]of [['电脑遥控地址','192.168.1.20:12345'],['电脑配对码','123456']]){const input=document.querySelector('[aria-label="'+label+'"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));}})()`);
  await evaluate('document.querySelector(".mobile-remote form").requestSubmit()');await wait('document.querySelector(".mobile-remote-status")?.textContent.includes("等待电脑")');
  assert.equal(await evaluate('window.fixture.calls.some(call=>call.action==="openRemote")'),false,'mobile remote stays inside the application');
  await evaluate('window.fixture.remoteApproved=true');await wait('!!document.querySelector("[aria-label=遥控播放]")');
  await click('[aria-label="遥控播放"]');await wait('!!document.querySelector("[aria-label=遥控暂停]")');await click('[aria-label="遥控下一首"]');await wait('document.querySelector(".mobile-remote-player")?.textContent.includes("电脑下一首")');
  assert.equal(await evaluate('JSON.stringify(window.fixture.state.playback)'),localBeforeRemote,'remote controls do not replace local playback');await screenshot('mobile-remote-connected.png');
  await evaluate('[...document.querySelectorAll(".mobile-remote button")].find(button=>button.textContent==="断开连接").click()');await wait('!!document.querySelector(".mobile-remote form")');
  await evaluate(`(()=>{const input=document.querySelector('[aria-label="搜索设置"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'主题');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(`document.querySelector(".yz-settings-result-list")?.textContent.includes("歌词主题")`);
  await evaluate(`[...document.querySelectorAll(".yz-settings-result-list>button")].find(button=>button.textContent.includes("歌词主题")).click()`);
  await wait('document.querySelectorAll(".zenix-theme-card").length===4&&document.querySelector("[data-mobile-setting=themes]")?.classList.contains("is-search-target")');
  for(const width of [320,390,430]){window.setContentSize(width,820);await sleep(60);assert.equal(await evaluate('document.querySelector(".zenix-theme-settings").scrollWidth<=document.querySelector(".zenix-theme-settings").clientWidth+1'),true,'theme settings fit mobile width '+width);}
  await evaluate('document.querySelector(".zenix-theme-card[data-theme-preview=cinema-curtain] .zenix-theme-card-select").click()');
  await wait('localStorage.getItem("zenix.theme.active.v1")==="cinema-curtain"&&document.querySelector(".zenix-theme-card.is-selected")?.dataset.themePreview==="cinema-curtain"');
  window.setContentSize(390,820);
  await evaluate('document.querySelector(".zenix-ui-sounds").scrollIntoView({block:"center"})');
  await click('.zenix-ui-sounds input[role=switch]');
  assert.equal(await evaluate('JSON.parse(localStorage.getItem("zenix.ui-sounds.v1")).enabled'),false,'mobile exposes a persisted UI sound switch');
  await click('.zenix-ui-sounds input[role=switch]');
  await wait('!!document.querySelector(".zenix-ui-sounds input[type=range]")');
  await screenshot('mobile-ui-sounds.png');
  await evaluate(`(()=>{const input=document.querySelector('[aria-label="搜索设置"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'歌词校正');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait('!!document.querySelector(".yz-settings-result-list")');await screenshot('mobile-settings-search.png');
  await evaluate('document.querySelector(".yz-settings-result-list>button").click()');await wait('document.querySelector("[data-mobile-setting=lyric-display]")?.classList.contains("is-search-target")');
  await wait('!!document.querySelector(".mobile-settings input[aria-label=搜索设置]")');
  await evaluate(`(()=>{const input=document.querySelector('.mobile-settings input[aria-label="搜索设置"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'全局快捷键');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait('!!document.querySelector(".yz-settings-empty")');await click('[aria-label="清空设置搜索"]');
  await evaluate(`[...document.querySelectorAll('[aria-label="设置分类"] button')].find(button=>button.textContent==='资料与更新').click()`);await wait('!!document.querySelector("[data-mobile-setting=updates]")');
  assert.equal(await evaluate('!!document.querySelector(".mobile-settings-tools .zenix-tools-launch")'),false,'legacy tools moved out of mobile settings into home widgets');
  // Open playlist-share through the unified Home Widget Plugin System and verify live snapshot updates reach it.
  await click('.mobile-nav>button:first-child');await wait('!!document.querySelector(".hw-toolbar [aria-label=插件配置]")');
  const settingsPersonal=await evaluate('window.fixture.state.personal');
  await click('.hw-toolbar [aria-label="插件配置"]');await wait('!!document.querySelector(".hw-config[open]")');
  await click('.hw-config [data-cfg-widget="playlist-share"] input');
  await click('.hw-config [aria-label="关闭配置"]');await wait('!!document.querySelector("[data-widget=playlist-share]")');
  await evaluate(`window.fixture.setSnapshot({personal:{...window.fixture.state.personal,playlists:[...window.fixture.state.personal.playlists,{id:'fresh-settings-list',name:'新收到的歌单',tracks:[]}]}})`);
  await click('[data-widget="playlist-share"]');
  await wait('document.querySelector(".tool-playlists")?.textContent.includes("新收到的歌单")');
  await evaluate(`[...document.querySelectorAll('.playlist-link-import button')].find(el=>el.textContent==='粘贴文本清单').click()`);
    await evaluate(`(()=>{const input=document.querySelector('.playlist-link-import textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'1. 如果的事 - 范玮琪、张韶涵\\nNewJeans《Ditto》');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await evaluate(`[...document.querySelectorAll('.playlist-link-import button')].find(el=>el.textContent==='解析歌单').click()`);
    await wait(`document.querySelector('.playlist-link-preview')?.textContent.includes('2 首可导入')`);
    assert.equal(await evaluate('document.querySelector(".playlist-link-preview li").textContent.includes("如果的事")'),true);
    assert.equal(await evaluate('document.querySelector(".playlist-link-preview .playlist-partial input").checked'),true,'metadata import defaults to automatic search playback');
    assert.equal(await evaluate('window.fixture.calls.filter(c=>c.payload.operation==="playlistPreview").length'),0,'parsing cannot save a playlist');
    assert.equal(await evaluate("(()=>{const input=document.querySelector('.playlist-link-import textarea');return input.getBoundingClientRect().width>=input.parentElement.getBoundingClientRect().width-1;})()"),true,'text field uses the whole card width');
    await screenshot('mobile-playlist-links-preview.png');
    for(const width of [320,390,430,1000]){window.setContentSize(width,820);await sleep(50);assert.equal(await evaluate('document.querySelector(".zenix-tools-body").scrollWidth<=document.querySelector(".zenix-tools-body").clientWidth+1'),true,'text import fits viewport '+width);}
    window.setContentSize(390,820);await evaluate(`[...document.querySelectorAll('.playlist-link-import button')].find(el=>el.textContent==='导入为新歌单').click()`);
    await wait('window.fixture.state.personal.playlists.some(list=>list.name==="文本导入歌单"&&list.autoReplacement&&list.tracks.length===2)');
  await screenshot('mobile-playlist-links.png');
  await click('[aria-label="关闭音乐工具"]');
  await evaluate(`window.fixture.setSnapshot({personal:${JSON.stringify(settingsPersonal)}})`);
  await click('.mobile-nav>button:nth-child(4)');await wait('!!document.querySelector("[aria-label=设置分类]")');
  await evaluate(`[...document.querySelectorAll('[aria-label="设置分类"] button')].find(button=>button.textContent==='播放').click()`);await wait('!!document.querySelector(".settings-card button")');
  await evaluate('[...document.querySelectorAll(".settings-card button")].find(el=>el.textContent.includes("管理音乐源")).click()');await wait('!!document.querySelector(".source-priority")');
  await click('[aria-label="上移 Source B"]');assert.equal(await evaluate('window.fixture.state.sources[0].id'),'Source B');
  await click('.zenix-bundle-export button');await wait('document.querySelector(".zenix-bundle-export [role=status]")?.textContent.includes("2 份")');
  assert.equal(await evaluate('window.fixture.calls.filter(c=>c.action==="exportSourceBundle").length'),1);
  await evaluate('window.fixture.exportResult={saved:false,count:0}');await click('.zenix-bundle-export button');
  assert.equal(await evaluate('!!document.querySelector(".zenix-bundle-export [role=status]")'),false,'cancelled save does not claim success');
  // Primary confirmation alone grants HTTP for a new mobile compatibility source.
  const originalSources=await evaluate('window.fixture.state.sources');
  await evaluate(`window.fixture.importPreview={...window.fixture.state.sources[0],kind:'lx',token:'http-import',manifest:{...window.fixture.state.sources[0].manifest,id:'new-http',name:'HTTP fixture'}}`);
  const importSource=async()=>{await evaluate(`(()=>{const input=document.querySelector('[aria-label="音乐源地址"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'http://fixture.invalid/source.js');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait('!document.querySelector(".source-import button").disabled');await click('.source-import button');await wait('!!document.querySelector(".mobile-sheet details")');};
  await importSource();
  assert.equal(await evaluate('document.querySelector(".mobile-sheet input[type=checkbox]").checked'),true);
  assert.equal(await evaluate('document.querySelector(".mobile-sheet details").open'),false,'network options require no extra interaction');
  await click('.mobile-sheet .pill');await wait('!document.querySelector(".mobile-sheet")');
  assert.deepEqual(await evaluate('window.fixture.calls.filter(c=>c.action==="install").at(-1).payload.networkPolicy'),{allowHttp:true,hosts:null});
  // Reimport does not silently broaden a user's existing HTTPS-only/domain policy.
  await evaluate(`window.fixture.setSnapshot({sources:window.fixture.state.sources.map(s=>s.id==='new-http'?{...s,networkPolicy:{allowHttp:false,hosts:['api.example.test']}}:s)});window.fixture.importPreview.token='restricted-import'`);
  await importSource();await click('.mobile-sheet .pill');await wait('!document.querySelector(".mobile-sheet")');
  assert.deepEqual(await evaluate('window.fixture.calls.filter(c=>c.action==="install").at(-1).payload.networkPolicy'),{allowHttp:false,hosts:['api.example.test']});
  // Batch import uses the same default under its existing primary confirmation.
  await evaluate(`window.fixture.importPreview={...window.fixture.importPreview,token:'batch-import',manifest:{...window.fixture.importPreview.manifest,id:'batch-http'}};window.fixture.sourceBundleFile={name:'fixture.zenixsources',base64:btoa(JSON.stringify({format:'zenix-source-bundle',schemaVersion:1,name:'HTTP batch',sources:[{name:'HTTP fixture',url:'http://fixture.invalid/source.js'}]}))}`);
  await click('[aria-label="音乐源分享包"]>.zenix-bundle-pick');await wait('!!document.querySelector(".zenix-bundle-preview footer")');
  await click('.zenix-bundle-preview footer button:last-child');await wait('document.querySelector(".zenix-bundle-preview [role=status]")?.textContent.includes("已成功 1 个")');
  assert.deepEqual(await evaluate('window.fixture.calls.filter(c=>c.action==="install").at(-1).payload.networkPolicy'),{allowHttp:true,hosts:null});
  await click('.zenix-bundle-preview footer button:first-child');
  await evaluate(`window.fixture.setSnapshot({sources:${JSON.stringify(originalSources)}})`);
  // Destructive actions use the glass top-layer dialog; cancel and Android Back are inert.
  await click('.source-delete');await wait('!!document.querySelector(".zenix-glass-dialog[open]")');
  assert.equal(await evaluate('window.fixture.calls.filter(c=>c.action==="sourceRemove").length'),0);
  assert.equal(await evaluate('document.activeElement.hasAttribute("data-cancel")'),true);
  await screenshot('mobile-glass-confirm.png');await evaluate('document.dispatchEvent(new Event("zenix-back"))');await wait('!document.querySelector(".zenix-glass-dialog")');
  assert.equal(await evaluate('window.fixture.calls.filter(c=>c.action==="sourceRemove").length'),0);
  await click('.source-delete');await wait('!!document.querySelector(".zenix-glass-dialog[open]")');await click('.zenix-glass-dialog .is-danger');
  assert.equal(await evaluate('window.fixture.calls.filter(c=>c.action==="sourceRemove").length'),1);
  // PC-style focus expands inside the mosaic; audio and full-screen stay separate.
  await pointer('.mini-info');await sleep(400);await wait('!!document.querySelector(".space-sticker")');await sleep(1000);
  const dimensions=await evaluate('Object.fromEntries([...document.querySelectorAll(".space-sticker")].map(e=>[e.dataset.songId,{w:e.style.width,h:e.style.height}]))');
  const controlsBefore=await evaluate('window.fixture.calls.filter(c=>["play","toggle","roamingPlay"].includes(c.action)).length');
  // Dispatch real Chromium multi-touch input so pointer capture and generated
  // click/long-press events are exercised, rather than synthesizing React calls.
  const pinch=await evaluate(`(()=>{const p=document.querySelector('.is-focused .space-poster').getBoundingClientRect(),v=document.querySelector('.space-viewport').getBoundingClientRect(),m=new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.space-plane')).transform);return{x:p.x+p.width/2,y:Math.max(v.top+28,p.y+Math.min(60,p.height/4)),left:v.left,top:v.top,focus:document.querySelector('.is-focused').dataset.songId,camera:{x:m.m41,y:m.m42,scale:m.m11}};})()`);
  await window.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:2});
  const touch=(type,points)=>window.webContents.debugger.sendCommand('Input.dispatchTouchEvent',{type,touchPoints:points.map(([id,x,y])=>({id,x,y,radiusX:3,radiusY:3,force:1}))});
  await evaluate(`window.singleDragEvents=[];for(const type of ['gotpointercapture','lostpointercapture','pointercancel'])document.querySelector('.space-viewport').addEventListener(type,e=>window.singleDragEvents.push({type,target:e.target.className,pointer:e.pointerId}),true);`);
  await touch('touchStart',[[1,pinch.x,pinch.y]]);await sleep(25);
  const singleFrames=[];
  for(let step=1;step<=10;step++){
    await touch('touchMove',[[1,pinch.x-step*6,pinch.y-step*4]]);await sleep(20);
    singleFrames.push(await evaluate(`(()=>{const m=new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.space-plane')).transform);return{x:m.m41,y:m.m42,panning:document.querySelector('.mobile-space').classList.contains('is-panning')};})()`));
  }
  console.log('SINGLE_DRAG',JSON.stringify({frames:singleFrames,events:await evaluate('window.singleDragEvents')}));
  assert(singleFrames.slice(2).every(frame=>frame.panning),'one finger must retain camera ownership after capture transfers from the poster');
  assert(Math.abs(singleFrames.at(-1).x-pinch.camera.x+60)<2&&Math.abs(singleFrames.at(-1).y-pinch.camera.y+40)<2,'single-finger movement follows the complete drag, not only its first step');
  await touch('touchEnd',[]);await sleep(50);
  assert.equal(await evaluate('document.querySelector(".is-focused").dataset.songId'),pinch.focus,'drag release does not refocus a sticker');
  assert.equal(await evaluate('!!document.querySelector(".space-caption")'),false);
  await click('.space-sticker.is-focused .space-poster');await sleep(700);
  await touch('touchStart',[[1,pinch.x-25,pinch.y]]);await touch('touchStart',[[1,pinch.x-25,pinch.y],[2,pinch.x+25,pinch.y]]);await sleep(520);
  assert.equal(await evaluate('!!document.querySelector(".song-quick-actions")'),false,'second finger cancels the poster long-press');
  for(let step=1;step<=4;step++){const half=25+step*4;await touch('touchMove',[[1,pinch.x-half,pinch.y],[2,pinch.x+half,pinch.y]]);await sleep(25);}
  await sleep(100);
  const zoomed=await evaluate(`(()=>{const m=new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.space-plane')).transform);return{x:m.m41,y:m.m42,scale:m.m11};})()`);
  assert(zoomed.scale>1.5&&zoomed.scale<1.8,'spread fingers enlarges the sticker plane');
  const worldBefore=(pinch.x-pinch.left-pinch.camera.x)/pinch.camera.scale,worldAfter=(pinch.x-pinch.left-zoomed.x)/zoomed.scale;
  assert(Math.abs(worldBefore-worldAfter)<2,'pinch midpoint keeps the same world point');
  await touch('touchEnd',[[1,pinch.x-41,pinch.y]]);await touch('touchMove',[[1,pinch.x-31,pinch.y+5]]);await sleep(70);
  const afterLift=await evaluate(`(()=>{const m=new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.space-plane')).transform);return{x:m.m41,y:m.m42,scale:m.m11};})()`);
  assert(Math.abs(afterLift.scale-zoomed.scale)<.01&&Math.hypot(afterLift.x-zoomed.x,afterLift.y-zoomed.y)<20,'one-finger continuation keeps zoom without jumping');
  await touch('touchEnd',[]);await sleep(80);
  assert.equal(await evaluate('document.querySelector(".is-focused").dataset.songId'),pinch.focus,'pinch does not focus a different song');
  assert.equal(await evaluate('!!document.querySelector(".mobile-full-player,.song-quick-actions")'),false,'pinch cannot open the player or a song menu');
  assert.equal(await evaluate('window.fixture.calls.filter(c=>["play","toggle","roamingPlay"].includes(c.action)).length'),controlsBefore,'pinch never changes playback');
  await touch('touchStart',[[1,pinch.x-25,pinch.y]]);await touch('touchStart',[[1,pinch.x-25,pinch.y],[2,pinch.x+25,pinch.y]]);
  await touch('touchMove',[[1,pinch.x-25/afterLift.scale,pinch.y],[2,pinch.x+25/afterLift.scale,pinch.y]]);await touch('touchEnd',[]);await sleep(120);
  assert(Math.abs(await evaluate('new DOMMatrixReadOnly(getComputedStyle(document.querySelector(".space-plane")).transform).m11')-1)<.03,'pinching fingers together shrinks the plane');
  await window.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled',{enabled:false});
  await evaluate('[...document.querySelectorAll(".space-sticker")].find(e=>!e.classList.contains("is-current")).querySelector(".space-poster").click()');await sleep(500);
  assert.equal(await evaluate('window.fixture.calls.filter(c=>["play","toggle","roamingPlay"].includes(c.action)).length'),controlsBefore);
  const afterDimensions=await evaluate('Object.fromEntries([...document.querySelectorAll(".space-sticker")].map(e=>[e.dataset.songId,{w:e.style.width,h:e.style.height}]))');
  assert.ok(Object.keys(dimensions).some(id=>afterDimensions[id]&&afterDimensions[id].w!==dimensions[id].w),'poster focus rearranges the mosaic');
  const interrupted=await evaluate(`new Promise(resolve=>{
    document.querySelector('.space-sticker:not(.is-focused) .space-poster').click();
    setTimeout(()=>{
      const old=document.querySelector('.space-sticker.is-focused'),before=old.getBoundingClientRect();
      const active=old.getAnimations().some(animation=>animation.playState==='running');
      document.querySelector('.space-sticker:not(.is-focused) .space-poster').click();
      queueMicrotask(()=>{const after=old.getBoundingClientRect();resolve({active,retained:old.isConnected,delta:Math.max(...['x','y','width','height'].map(key=>Math.abs(after[key]-before[key]))),expanded:document.querySelectorAll('.space-sticker.is-expanded').length});});
    },120);
  })`);
  assert.equal(interrupted.active,true,'rapid switch actually interrupts a running poster projection');
  assert.equal(interrupted.retained,true,'outgoing poster stays mounted through its flight');
  assert.ok(interrupted.delta<3,'retarget starts at the visible interrupted geometry: '+interrupted.delta);
  assert.equal(interrupted.expanded,1);
  await sleep(700);
  assert.equal(await evaluate('window.fixture.calls.filter(c=>["play","toggle","roamingPlay"].includes(c.action)).length'),controlsBefore,'rapid focus switching never changes playback');
  await pointer('.is-focused .space-poster');await pointer('.is-focused .space-poster');await sleep(350);
  assert.equal(await evaluate('!!document.querySelector(".mobile-full-player")'),false,'double tap does not open full-screen');
  await pointer('.is-focused .space-poster',0,0,550);await wait('!!document.querySelector(".song-quick-actions")');await click('.sheet-close');await sleep(300);
  assert.equal(await evaluate('window.fixture.calls.filter(c=>["play","toggle","roamingPlay"].includes(c.action)).length'),controlsBefore);
  assert.equal(await evaluate('document.querySelectorAll(".space-sticker.is-expanded").length'),1);
  await screenshot('mobile-sticker-focus-expand.png');await click('.is-focused [aria-label^="播放 "]');await sleep(300);
  assert.equal(await evaluate('window.fixture.calls.filter(c=>["play","toggle","roamingPlay"].includes(c.action)).length'),controlsBefore+1,'only explicit play switches');
  // Measure the real panel geometry under playback ticks and a full lyric document.
  // Opening/closing never restarts playback or loses the sticker focus/camera.
  const detailControls=await evaluate('window.fixture.calls.filter(c=>["play","toggle","roamingPlay"].includes(c.action)).length');
  const detailCamera=await evaluate('document.querySelector(".space-plane").style.transform');
  const detailFocus=await evaluate('document.querySelector(".space-sticker.is-focused").dataset.songId');
  const detailHeight=await evaluate('document.querySelector(".space-viewport").clientHeight');
  await evaluate(`window.fixture.setSnapshot({playback:{...window.fixture.state.playback,track:{...window.fixture.state.playback.track,source:'custom',providerId:'Source A',remoteId:'art-fixture'}}})`);await sleep(100);
  await evaluate('window.fixture.artReads=[]');
  await evaluate(`window.fixture.lyrics={text:Array.from({length:240},(_,i)=>'['+Math.floor(i/60).toString().padStart(2,'0')+':'+(i%60).toString().padStart(2,'0')+']Stress lyric '+i).join(String.fromCharCode(10)),format:'lrc',source:'custom'};window.fixture.lyricReads=[];window.fixture.setSnapshot({playback:{...window.fixture.state.playback,position:120}});window.fixture.playbackTicks=setInterval(()=>window.fixture.setSnapshot({playback:{...window.fixture.state.playback,position:window.fixture.state.playback.position+.04}}),40)`);
  const opening=await evaluate(`new Promise((resolve,reject)=>{const start=performance.now(),samples=[];document.querySelector('.is-focused [aria-label="打开完整播放器"]').click();const frame=()=>{const el=document.querySelector('.mobile-full-player'),top=el?.getBoundingClientRect().top;samples.push({ms:performance.now()-start,top});if(el&&top<=1&&el.querySelector('.full-player-art .mobile-art'))return resolve({ms:performance.now()-start,samples});if(performance.now()-start>1000)return reject(Error('Player entrance did not settle'));requestAnimationFrame(frame);};requestAnimationFrame(frame);})`);
  assert.ok(opening.ms<400,'player entrance settles promptly: '+opening.ms);
  assert.ok(opening.samples.some(s=>s.top>20&&s.top<700),'entrance still slides upwards');
  assert(await evaluate('!!document.querySelector(".mobile-full-player[data-layout=inline] .mobile-lyrics")'));
  await click('.mobile-full-player [aria-label="歌词设置与校正"]');
  await click('.listening-lyric-controls [data-layout=swipe]');
  await click('.lyric-close');
  assert.equal(await evaluate('!!document.querySelector(".mobile-full-player .mobile-lyrics")'),false);
  await click('.mobile-full-player [aria-label="歌词设置与校正"]');
  await click('.listening-lyric-controls [data-layout=inline]');
  await click('.lyric-close');
  await wait('document.querySelectorAll(".mobile-full-player [data-line]").length===240');
  const lyricReads=await evaluate('window.fixture.lyricReads');
  assert.ok(lyricReads.length>0&&lyricReads.every(row=>row.panelTop<=1),'full lyrics are fetched after the slide, not during it: '+JSON.stringify(lyricReads));
  const coverReads=await evaluate('window.fixture.artReads.filter(row=>row.panelTop!==undefined)');
  assert.ok(coverReads.length>0&&coverReads.every(row=>row.panelTop<=1),'native cover reads wait for entrance completion');
  assert.equal(await evaluate('document.querySelector(".space-viewport").clientHeight'),detailHeight,'opening never resizes/reflows the sticker viewport');
  assert.equal(await evaluate('document.querySelector(".mobile-space").classList.contains("is-suspended")'),true);
  await click('.mobile-full-player [aria-label="歌词纯净模式"]');await wait('document.querySelector(".mobile-full-player").classList.contains("is-pure-lyrics")');await sleep(250);
  assert.equal(await evaluate('getComputedStyle(document.querySelector(".mobile-full-player .full-song")).maxHeight'),'0px');
  assert.equal(await evaluate('getComputedStyle(document.querySelector(".mobile-full-player .full-controls")).display'),'none');
  assert(await evaluate('document.querySelector(".mobile-lyrics").clientHeight>innerHeight*.65'),'pure mobile dedicates space to lyrics');
  assert.equal(await evaluate('document.querySelectorAll(".mobile-lyrics button").length'),240,'pure mobile renders all lyric lines for vertical scrolling');
  assert.ok(await evaluate('(()=>{const el=document.querySelector(".mobile-lyrics");return el.scrollHeight>el.clientHeight+100;})()'),'pure mobile lyrics container scrolls vertically');
  assert.deepEqual(await evaluate('(()=>{const buttons=[...document.querySelectorAll(".mobile-lyrics button")];const at=buttons.findIndex(b=>b.dataset.distance==="0");return at>=2?buttons.slice(at-2,at+3).map(b=>Number(b.dataset.distance)):[];})()'),[2,1,0,1,2]);
  await wait(`(()=>{const area=document.querySelector(".mobile-lyrics").getBoundingClientRect(),line=document.querySelector('.mobile-lyrics button[data-distance="0"]').getBoundingClientRect();return Math.abs((area.top+area.height/2)-(line.top+line.height/2))<12;})()`);
  assert(await evaluate(`(()=>{const current=getComputedStyle(document.querySelector('.mobile-lyrics button[data-distance="0"]')),near=getComputedStyle(document.querySelector('.mobile-lyrics button[data-distance="1"]')),far=getComputedStyle(document.querySelector('.mobile-lyrics button[data-distance="2"]'));return Number(current.opacity)>Number(near.opacity)&&Number(near.opacity)>Number(far.opacity);})()`),'distance tiers lower opacity');
  assert.equal(await evaluate('document.querySelector(".mobile-full-player").dataset.lyricTheme'),'cinema-curtain','selected lyric theme reaches the mobile player');
  await click('.pure-side-handle');await wait('!!document.querySelector(".pure-side-dock.is-open")');
  await click('.mobile-full-player [aria-label="退出歌词纯净模式"]');await wait('!document.querySelector(".mobile-full-player").classList.contains("is-pure-lyrics")');
  const closing=await evaluate(`new Promise((resolve,reject)=>{const start=performance.now(),samples=[];document.querySelector('.mobile-full-player [aria-label="收起"]').click();const frame=()=>{const el=document.querySelector('.mobile-full-player');if(!el)return resolve({ms:performance.now()-start,samples});samples.push({ms:performance.now()-start,top:el.getBoundingClientRect().top,suspended:document.querySelector('.mobile-space').classList.contains('is-suspended')});if(performance.now()-start>1000)return reject(Error('Player exit did not finish'));requestAnimationFrame(frame);};requestAnimationFrame(frame);})`);
  assert.ok(closing.ms<350,'player exit settles promptly: '+closing.ms);
  assert.ok(closing.samples.some(s=>s.top>20&&s.top<700),'exit still slides downwards');
  assert.ok(closing.samples.every(s=>s.suspended),'background stays paused until the last exit frame');
  await wait('!document.querySelector(".mobile-space.is-suspended")');
  assert.equal(await evaluate('document.querySelector(".space-plane").style.transform'),detailCamera,'return preserves the browsing camera');
  assert.equal(await evaluate('document.querySelector(".space-sticker.is-focused").dataset.songId'),detailFocus,'return preserves sticker focus');
  // Reverse an exit before it completes: the old completion must not resume the
  // background underneath the reopened panel or leave a duplicate/blocking layer.
  await click('.is-focused [aria-label="打开完整播放器"]');await sleep(180);
  await evaluate(`document.querySelector('.mobile-full-player [aria-label="收起"]').click()`);await sleep(60);
  await evaluate(`document.querySelector('.is-focused [aria-label="打开完整播放器"]').click()`);await sleep(350);
  assert.equal(await evaluate('document.querySelectorAll(".mobile-full-player").length'),1);
  assert.equal(await evaluate('document.querySelector(".mobile-space").classList.contains("is-suspended")'),true);
  assert.ok(await evaluate('document.querySelector(".mobile-full-player").getBoundingClientRect().top<=1'));
  await click('[aria-label="收起"]');await wait('!document.querySelector(".mobile-full-player")&&!document.querySelector(".mobile-space.is-suspended")');
  await evaluate('clearInterval(window.fixture.playbackTicks);window.fixture.lyrics=null');
  assert.equal(await evaluate('window.fixture.calls.filter(c=>["play","toggle","roamingPlay"].includes(c.action)).length'),detailControls);
  await evaluate(`window.fixture.artReads=[];window.fixture.setSnapshot({playback:{...window.fixture.state.playback,track:{...window.fixture.state.playback.track,coverUrl:'/scripts/fixtures/local-cover.svg'}}})`);
  await click('.is-focused [aria-label="打开完整播放器"]');await sleep(350);
  await wait('document.querySelector(".full-song img.mobile-art")?.naturalWidth===64');
  assert.equal(await evaluate('window.fixture.artReads.filter(row=>row.panelTop!==undefined).length'),0,'valid native local cover survives remount without a bridge read');
  await evaluate(`document.querySelector('.full-song img.mobile-art').dispatchEvent(new Event('error'))`);await sleep(200);
  assert.equal(await evaluate('window.fixture.artReads.filter(row=>row.panelTop!==undefined).length'),1,'failed local image retries native once');
  await click('[aria-label="收起"]');await wait('!document.querySelector(".mobile-full-player")');
  // A second cover identity must own a separate bridge request. Reusing the
  // first in-flight promise would apply the old cover to the new song source.
  await evaluate(`(()=>{
    const track={...window.fixture.state.playback.track,id:'artwork-race',source:'custom',providerId:'Source A',remoteId:'artwork-race',coverUrl:undefined,coverHint:'https://fixture.invalid/cover-a.jpg'};
    window.fixture.artRequests=[];
    window.fixture.artwork=request=>new Promise(resolve=>window.fixture.artRequests.push({hint:request.coverHint,resolve}));
    window.fixture.setSnapshot({playback:{...window.fixture.state.playback,track,queue:[track],queueIndex:0}});
  })()`);
  await wait(`window.fixture.artRequests.some(request=>request.hint.endsWith('/cover-a.jpg'))`);
  await click('.is-focused [aria-label="打开完整播放器"]');
  await wait('!!document.querySelector(".mobile-full-player")');
  await sleep(350);
  await evaluate(`window.fixture.setSnapshot({playback:{...window.fixture.state.playback,track:{...window.fixture.state.playback.track,coverHint:'https://fixture.invalid/cover-b.jpg'}}})`);
  await wait(`window.fixture.artRequests.some(request=>request.hint.endsWith('/cover-b.jpg'))`);
  await evaluate(`(()=>{const request=window.fixture.artRequests.find(row=>row.hint.endsWith('/cover-b.jpg'));request.resolve({url:'/scripts/fixtures/local-cover.svg'});})()`);
  await wait(`document.querySelector('.mobile-full-player .full-song img.mobile-art')?.naturalWidth===64`);
  assert.equal(await evaluate(`document.querySelector('.mobile-full-player .full-song img.mobile-art')?.getAttribute('src').includes('local-cover.svg')`),true,'the newest cover source owns the resolved artwork');
  await evaluate(`(()=>{const request=window.fixture.artRequests.find(row=>row.hint.endsWith('/cover-a.jpg'));request.resolve({url:'/scripts/fixtures/missing-old-cover.svg'});})()`);
  await sleep(100);
  assert.equal(await evaluate(`document.querySelector('.mobile-full-player .full-song img.mobile-art')?.getAttribute('src').includes('local-cover.svg')`),true,'a late cover from the previous identity cannot replace the current artwork');
  await click('[aria-label="收起"]');await wait('!document.querySelector(".mobile-full-player")');
  await evaluate('delete window.fixture.artwork;window.fixture.artRequests=[]');
  process.stdout.write('DETAIL_TRANSITION '+JSON.stringify({openMs:opening.ms,closeMs:closing.ms,lyricLines:240,playbackTickMs:40})+'\n');
  // Search stays in the poster space; lists belong to queue/playlist management.
  await click('[aria-label="搜索歌曲"]');await wait('!!document.querySelector(".mobile-search")');
  await evaluate('(()=>{const el=document.querySelector(".mobile-search input");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,"很长的歌曲标题测试");el.dispatchEvent(new Event("input",{bubbles:true}));})()');
  for(const width of [320,360,390,430]){window.setContentSize(width,820);await sleep(90);assert.equal(await evaluate('(()=>{const el=document.querySelector(".mobile-search");return el.scrollWidth<=el.clientWidth+1&&[...el.querySelectorAll("form>*")].every(e=>e.getBoundingClientRect().right<=innerWidth-10);})()'),true,'search form width '+width);}
  window.setContentSize(320,820);await evaluate('document.querySelector(".mobile-search input").focus();window.dispatchEvent(new CustomEvent("zenix-keyboard",{detail:{open:true,height:300}}))');await sleep(120);
  assert.equal(await evaluate('document.querySelector(".mobile-search").getBoundingClientRect().bottom<=300'),true,'search stays above IME');
  await screenshot('mobile-search-keyboard.png');await click('.mobile-search button[type="submit"]');await wait('document.querySelectorAll(".space-sticker").length===5');
  await evaluate('window.dispatchEvent(new CustomEvent("zenix-keyboard",{detail:{open:false,height:820}}))');await sleep(350);
  for(const width of [320,360,390,430]){window.setContentSize(width,820);await sleep(90);assert.equal(await evaluate('(()=>{const v=document.querySelector(".space-viewport"),r=v.getBoundingClientRect();return getComputedStyle(v).touchAction==="none"&&r.width>0&&r.left>=0&&r.right<=innerWidth&&document.documentElement.scrollWidth<=innerWidth+1&&!document.querySelector(".mobile-search-results");})()'),true,'search retains the pannable sticker viewport '+width);}
  window.setContentSize(390,820);await screenshot('mobile-search-results.png');
  const beforeSearchPlay=await evaluate('window.fixture.calls.filter(c=>["play","toggle"].includes(c.action)).length');await click('.space-sticker[data-song-id="fixture-3"] .space-poster');await sleep(600);assert.equal(await evaluate('document.querySelector(".space-sticker.is-focused.is-expanded").dataset.songId'),'fixture-3');assert.equal(await evaluate('window.fixture.calls.filter(c=>["play","toggle"].includes(c.action)).length'),beforeSearchPlay,'search poster focus never controls audio');assert.equal(await evaluate('!!document.querySelector(".mobile-full-player")'),false,'poster click does not open full-screen');await click('.space-sticker.is-focused .sticker-play-fab[aria-label="播放 Fixture 3"]');assert.equal(await evaluate('window.fixture.state.playback.track.id'),'fixture-3');
  await click('[aria-label="设置"]');await sleep(400);await click('[aria-label="搜索歌曲"]');await wait('!!document.querySelector(".mobile-search")');await click('[aria-label="关闭搜索"]');await click('.brand');await sleep(400);
  assert.equal(await evaluate('window.fixture.state.playback.track.id'),'fixture-3','navigation does not restart or clear native playback');
  // The first result must be usable while another provider is pending; paginate the
  // submitted query even if the user edits and dismisses the search form later.
  await evaluate(`(()=>{const source=window.fixture.state.sources[0];const sources=[{...source,id:'fast'},{...source,id:'slow'},{...source,id:'lyrics',manifest:{...source.manifest,capabilities:['lyrics']}}];window.fixture.pending=[];window.fixture.search=payload=>new Promise((resolve,reject)=>window.fixture.pending.push({payload,resolve,reject}));window.fixture.setSnapshot({sources,localTracks:[{...window.fixture.state.playback.track,id:'local-match',title:'First query local'}]});})()`);
  const submit=async word=>{await click('[aria-label="搜索歌曲"]');await evaluate(`(()=>{const el=document.querySelector('.mobile-search input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(word)});el.dispatchEvent(new Event('input',{bubbles:true}));})()`);await sleep(50);await click('.mobile-search button[type="submit"]');};
  await submit('First query');await wait('window.fixture.pending.length===2');
  // Navigation swaps only after the pixel-grid cover frame, while the local
  // catalogue result is already committed in React state.
  await wait('document.querySelectorAll(".space-sticker").length===1');
  assert.equal(await evaluate('document.querySelectorAll(".space-sticker").length'),1,'local results appear before native providers finish');
  await sleep(1000);const progressiveCamera=await evaluate('document.querySelector(".space-plane").style.transform');
  await evaluate(`window.fixture.pending[0].resolve({items:[{...window.fixture.state.playback.track,id:'fast-result',title:'Fast result'}],nextCursor:'page-2'})`);
  await wait('document.querySelectorAll(".space-sticker").length===2');
  assert.equal(await evaluate('document.querySelector(".space-sticker.is-expanded").dataset.songId'),'local-match','source replies preserve focused poster');assert.equal(await evaluate('document.querySelector(".space-plane").style.transform'),progressiveCamera,'source replies preserve browsing camera');
  assert.equal(await evaluate('!!document.querySelector(".space-more")'),false,'pagination waits for pending source cursors');
  await evaluate(`window.fixture.pending[1].resolve({items:[],nextCursor:'slow-2'})`);await wait('!!document.querySelector(".space-more")');
  await click('[aria-label="搜索歌曲"]');await evaluate(`(()=>{const el=document.querySelector('.mobile-search input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'Edited but not submitted');el.dispatchEvent(new Event('input',{bubbles:true}));})()`);await click('[aria-label="关闭搜索"]');
  assert(await evaluate(`(() => {
    const more = document.querySelector('.space-plane .space-more');
    if (!more || getComputedStyle(more).position !== 'absolute') return false;
    const top = more.getBoundingClientRect().top;
    return [...document.querySelectorAll('.space-sticker,.space-sticker.is-expanded :is(.sticker-play-fab,.track-versions-trigger)')]
      .every(el => el.getBoundingClientRect().bottom < top);
  })()`), 'pagination stays below posters and focused controls');
  // Two activations in one event turn are coalesced while the first request is active.
  assert.equal(await evaluate(`(()=>{const button=document.querySelector('.space-more');if(!button)return false;button.click();button.click();return true;})()`),true);
  await wait('window.fixture.pending.length===4');
  assert.deepEqual(await evaluate('window.fixture.pending.slice(2).map(item=>item.payload.keyword)'),['First query','First query']);
  assert.deepEqual(await evaluate('window.fixture.pending.slice(2).map(item=>item.payload.cursor)'),['page-2','slow-2']);
  await evaluate(`window.fixture.pending[2].resolve({items:[],nextCursor:''});window.fixture.pending[3].reject(Error('Synthetic temporary failure'))`);await wait('!!document.querySelector(".space-more")');
  await click('.space-more');await wait('window.fixture.pending.length===5');
  assert.equal(await evaluate('window.fixture.pending[4].payload.id'),'slow','failed cursor is retained for retry');
  await submit('Second query');await wait('window.fixture.pending.length===7');
  await evaluate(`window.fixture.pending[5].resolve({items:[{...window.fixture.state.playback.track,id:'fresh-result'}],nextCursor:''});window.fixture.pending[6].resolve({items:[],nextCursor:''});window.fixture.pending[4].resolve({items:[{...window.fixture.state.playback.track,id:'stale-result'}],nextCursor:''})`);
  await wait('document.querySelectorAll(".space-sticker").length===1');
  assert.equal(await evaluate('document.querySelector(".space-sticker").dataset.songId'),'fresh-result');
  assert.equal(await evaluate('window.fixture.calls.filter(item=>item.action==="search"&&item.payload.id==="lyrics").length'),0,'non-search providers are not queried');
  // A provider that fails before returning its first cursor must still remain
  // addressable by "load more"; retries cannot depend on a truthy cursor.
  await evaluate(`(()=>{const source=window.fixture.state.sources[0];window.fixture.pending=[];window.fixture.search=payload=>new Promise((resolve,reject)=>window.fixture.pending.push({payload,resolve,reject}));window.fixture.setSnapshot({sources:[{...source,id:'initial-fail'},{...source,id:'initial-ok'}],localTracks:[]});})()`);
  await submit('Initial retry');await wait('window.fixture.pending.length===2');
  await evaluate(`(()=>{const pending=window.fixture.pending,ok=pending.find(item=>item.payload.id==='initial-ok'),failed=pending.find(item=>item.payload.id==='initial-fail');ok.resolve({items:[],nextCursor:''});failed.reject(Error('Synthetic initial failure'));})()`);
  await wait('!!document.querySelector(".space-more")');
  const setPresentation = mode => evaluate(`(() => {
    const key='zenix.space.presentation.v2';
    localStorage.setItem(key, JSON.stringify({schema:2,mode:${JSON.stringify(mode)},cardScale:1}));
    window.dispatchEvent(new StorageEvent('storage',{key}));
  })()`);
  await wait(`(() => {
    const button=document.querySelector('.space-plane .space-more'),r=button?.getBoundingClientRect();
    return r && button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
  })()`);
  await setPresentation('list');
  await wait('!!document.querySelector(".mobile-space-presentation-stage .space-more")');
  assert.equal(await evaluate('getComputedStyle(document.querySelector(".space-more")).position'),'static');
  await click('.space-more');await wait('window.fixture.pending.length===3');
  await setPresentation('sticker');
  const failedInitialRetry=await evaluate(`(()=>{const item=window.fixture.pending[2];return{id:item.payload.id,cursor:item.payload.cursor};})()`);
  assert.deepEqual(failedInitialRetry,{id:'initial-fail',cursor:''},'an initial provider failure is retried with an empty cursor owner');
  await evaluate(`window.fixture.pending[2].resolve({items:[],nextCursor:''})`);
  await wait('!document.querySelector(".space-more")');
  // Sample actual animated geometry, not just the presence of a CSS class.
  await evaluate(`void(window.fixture.search=async()=>({items:Array.from({length:24},(_,index)=>({...window.fixture.state.playback.track,id:'poster-'+index,title:'Poster '+index})),nextCursor:''}))`);
  await submit('Poster animation');await wait('document.querySelector(".space-sticker[data-song-id=poster-0]")');await sleep(1000);
  const posterGeometry=()=>evaluate('(()=>{const plane=document.querySelector(".space-plane").getBoundingClientRect();return Object.fromEntries([...document.querySelectorAll(".space-sticker")].map(e=>{const r=e.getBoundingClientRect();return[e.dataset.songId,{x:r.left-plane.left,y:r.top-plane.top,w:r.width,h:r.height}];}));})()');
  const originalPosters=await posterGeometry(), originalCamera=await evaluate('document.querySelector(".space-plane").style.transform');
  const beforeAnimationPlay=await evaluate('window.fixture.calls.filter(c=>["play","toggle","roamingPlay"].includes(c.action)).length');
  await screenshot('mobile-sticker-restored-style.png');
  await evaluate('document.querySelector(".space-sticker[data-song-id=poster-1] .space-poster").click()');await sleep(70);
  const duringExpansion=await posterGeometry();await sleep(1000);const enlargedPosters=await posterGeometry();
  assert.ok(enlargedPosters['poster-1'].w>originalPosters['poster-1'].w+100,'clicking a poster expands it inside the mosaic, as on PC');
  assert.ok(duringExpansion['poster-1'].w>originalPosters['poster-1'].w&&duringExpansion['poster-1'].w<enlargedPosters['poster-1'].w,'poster width interpolates through the PC easing transition');
  assert.ok(enlargedPosters['poster-0'].w<originalPosters['poster-0'].w,'previous focus contracts while the next poster expands');
  assert.notEqual(await evaluate('document.querySelector(".space-plane").style.transform'),originalCamera,'camera follows the growing poster');
  const movedNeighbor=Object.keys(originalPosters).find(id=>id!=='poster-0'&&enlargedPosters[id]&&['x','y','w','h'].some(key=>Math.abs(originalPosters[id][key]-enlargedPosters[id][key])>1));
  assert.ok(movedNeighbor,'surrounding posters move to make room');await screenshot('mobile-sticker-restored-expanded.png');
  await evaluate('document.querySelector(".space-sticker[data-song-id=poster-0] .space-poster").click()');await sleep(1000);const restoredPosters=await posterGeometry();
  for(const id of ['poster-0',movedNeighbor])for(const key of ['x','y','w','h'])assert.ok(Math.abs(restoredPosters[id][key]-originalPosters[id][key])<.5,'shrinking restores mosaic geometry '+id+' '+key);
  const focusCamera=await evaluate('document.querySelector(".space-plane").style.transform');
  await evaluate('document.querySelector(".space-sticker[data-song-id=poster-1] .space-poster").click()');await sleep(70);const duringFocus=await evaluate('document.querySelector(".space-plane").style.transform');await sleep(1000);const settledFocus=await evaluate('document.querySelector(".space-plane").style.transform');
  assert.notEqual(duringFocus,focusCamera,'poster click starts camera motion');assert.notEqual(duringFocus,settledFocus,'focus settles smoothly instead of jumping');
  assert.equal(await evaluate('document.querySelector(".space-sticker.is-expanded").dataset.songId'),'poster-1','selected poster remains expanded in the mosaic');
  assert.equal(await evaluate('!!document.querySelector(".mobile-full-player")'),false,'mosaic focus never opens the full-screen player');
  assert.equal(await evaluate('(()=>{const e=document.querySelector(".space-sticker.is-focused"),title=e.querySelector(".space-song").getBoundingClientRect(),index=e.querySelector(".sticker-index").getBoundingClientRect(),toolbar=e.querySelector(".sticker-toolbar").getBoundingClientRect();return title.top>=index.bottom&&title.bottom<=toolbar.top;})()'),true,'compact poster title fits between its index and controls');
  assert.equal(await evaluate('window.fixture.calls.filter(c=>["play","toggle","roamingPlay"].includes(c.action)).length'),beforeAnimationPlay,'focus and enlargement never control audio');
  await screenshot('mobile-sticker-restored-focus.png');
  // Consolidation keeps the poster identity/camera while a second provider arrives.
  await evaluate(`(()=>{const base=window.fixture.state.sources[0],providers=['variantA','variantB','variantC','variantD'];window.fixture.setSnapshot({sources:[{...base,id:'variantA'},{...base,id:'variantB'}]});window.fixture.search=async()=>({items:providers.flatMap(provider=>[{id:'variant-'+provider,title:'银河 · 这是一首用于验证四个版本与来源的长标题',artist:'测试歌手',album:'专辑',duration:120,source:'custom',providerId:provider,remoteId:'fixture-remote',audioUrl:'',path:''},{id:'live-'+provider,title:'银河 (Live) · 超长版本说明',artist:'测试歌手',duration:122,source:'custom',providerId:provider,remoteId:'live-remote',audioUrl:'',path:''}]),nextCursor:''});})()`);
  await submit('Variant contract');await wait(`document.querySelector('.space-sticker[data-song-id=variant-variantA] .sticker-toolbar [aria-label="版本与来源"]')`);await sleep(700);
  for(const width of [320,360])await assertVersionToolbar(width,false,`mobile-version-controls-${width}-not-current.png`);
  const playbackBeforeVariant=await evaluate('window.fixture.calls.filter(c=>c.action==="play"||c.action==="toggle").length');
  assert.equal(await evaluate('document.querySelectorAll(".space-sticker").length'),2,'original and live keep separate posters');
  assert.equal(await evaluate('document.querySelector(".space-sticker.is-expanded .track-versions-trigger").textContent'),'版本与来源 (4)','the expanded group exposes all four providers');
  const focusBeforeVariant=await evaluate('document.querySelector(".space-plane").style.transform');
  await click('.sticker-toolbar [aria-label="版本与来源"]');await wait('document.querySelectorAll(".version-options button").length===4');
  await click('.version-options button:nth-child(2)');assert.equal(await evaluate('window.fixture.calls.filter(c=>c.action==="play"||c.action==="toggle").length'),playbackBeforeVariant,'choosing source never changes playback');
  await click('[aria-label="关闭版本与来源"]');assert.equal(await evaluate('document.querySelector(".space-plane").style.transform'),focusBeforeVariant,'source chooser preserves collage camera');
  // Pan the focused non-current poster off-center, then click its play FAB directly.
  const panStart=await evaluate(`(()=>{const p=document.querySelector('.space-sticker.is-focused .space-poster').getBoundingClientRect();return{x:Math.round(p.left+p.width/2),y:Math.round(p.top+40)};})()`);
  window.webContents.sendInputEvent({type:'mouseDown',x:panStart.x,y:panStart.y,button:'left',clickCount:1});await sleep(20);
  window.webContents.sendInputEvent({type:'mouseMove',x:panStart.x-36,y:panStart.y-24,modifiers:['leftButtonDown']});await sleep(25);
  window.webContents.sendInputEvent({type:'mouseMove',x:panStart.x-54,y:panStart.y-36,modifiers:['leftButtonDown']});await sleep(25);
  window.webContents.sendInputEvent({type:'mouseUp',x:panStart.x-54,y:panStart.y-36,button:'left',clickCount:1});await sleep(80);
  await click('.space-sticker.is-focused .sticker-play-fab[aria-label^="播放 银河"]');
  assert.equal(await evaluate('window.fixture.state.playback.track.providerId'),'variantB');assert.equal(await evaluate('window.fixture.state.playback.track.preferredPlaybackProviderId'),'variantB');assert.equal(await evaluate('window.fixture.state.playback.queue.length'),2,'selected source replaces the corresponding queue entry only');
  for(const width of [320,360])await assertVersionToolbar(width,true,`mobile-version-controls-${width}-current.png`);
  // Reduced-motion preferences still allow immediate opening and closing.
  if(!window.webContents.debugger.isAttached())window.webContents.debugger.attach('1.3');
  await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await wait('matchMedia("(prefers-reduced-motion: reduce)").matches');await sleep(100);
  await doubleClick('.mini-info');await wait('!!document.querySelector(".mobile-full-player")');
  assert.ok(await evaluate('document.querySelector(".mobile-full-player").getBoundingClientRect().top<=1'));
  await click('[aria-label="收起"]');await wait('!document.querySelector(".mobile-full-player")&&!document.querySelector(".mobile-space.is-suspended")');
  await evaluate(`(()=>{const list=window.fixture.state.personal.playlists.find(l=>l.tracks.length);if(!list)throw Error('playlist fixture required');const queue=list.tracks.map(song=>({...song,playlistId:list.id}));window.fixture.setSnapshot({playback:{...window.fixture.state.playback,queue,queueIndex:0,track:queue[0],sourceActivity:undefined,error:undefined}});})()`);
  await click('[aria-label="当前播放列表"]');await wait('!!document.querySelector(".mobile-sheet .replacement-policy input")');
  assert.equal(await evaluate('!!document.querySelector(".mobile-sheet .replacement-manual")'),false,'playing playlist exposes automatic switch without scan or manual choices');
  await click('.sheet-close');
  window.webContents.debugger.detach();
  process.stdout.write('MOBILE_PLAYBACK_UI_PASS\n');app.exit(0);
}).catch(error=>{console.error(error);app.exit(1);});
