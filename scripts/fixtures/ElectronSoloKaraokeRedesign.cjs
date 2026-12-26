const {app,BrowserWindow}=require('electron'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
app.setPath('userData',path.join(process.env.ZENIX_SOLO_ROOT,'profile'));app.disableHardwareAcceleration();
app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{
  let win=new BrowserWindow({show:false,width:1280,height:860,webPreferences:{offscreen:true,contextIsolation:true,sandbox:true,nodeIntegration:false,backgroundThrottling:false}});win.webContents.setAudioMuted(true);
  const errors=[],geometry=[],output=process.env.ZENIX_SOLO_OUTPUT;await fs.mkdir(output,{recursive:true});
  for(const name of await fs.readdir(output))if(/^\d+-.*\.png$/.test(name))await fs.unlink(path.join(output,name));
  win.webContents.debugger.attach('1.3');
  win.webContents.on('console-message',event=>{if(event.level==='error')errors.push(event.message);});win.webContents.on('render-process-gone',(_event,details)=>errors.push(JSON.stringify(details)));
  const run=code=>win.webContents.executeJavaScript(code,true).catch(error=>{throw Error(error.message+'\nScript: '+code+'\nConsole: '+errors.join('\n'));}),pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const wait=async code=>{for(let i=0;i<100;i++){if(await run(code))return;await pause(35);}throw Error('Wait failed '+code+' '+await run('document.body.innerText.slice(0,1800)'));};
  const click=text=>run(`(()=>{const button=[...document.querySelectorAll('button,summary')].find(b=>b.textContent.trim()===${JSON.stringify(text)}||b.textContent.trim().startsWith(${JSON.stringify(text)}));if(!button||button.disabled)throw Error('Button unavailable: '+${JSON.stringify(text)});button.click();})()`);
  const load=async()=>{await win.loadFile(path.join(process.env.ZENIX_SOLO_ROOT,'app.html'));await wait('!!document.querySelector(".solo-start-guide")');};
  const measure=async(state,screenshot=true)=>{
    await pause(70);await run('window.scrollTo(0,0)');
    const entry=await run(`(()=>{const r=s=>document.querySelector(s)?.getBoundingClientRect().toJSON();return{state:${JSON.stringify(state)},width:innerWidth,height:innerHeight,scroll:document.documentElement.scrollWidth,stage:r('.solo-stage'),guide:r('.solo-start-guide'),generation:r('.solo-generation'),title:r('.solo-header'),buttons:[...document.querySelectorAll('.solo-workbench button')].filter(b=>b.getClientRects().length&&!b.closest('details:not([open])')).map(b=>{const r=b.getBoundingClientRect();return{label:b.textContent.trim(),left:r.left,right:r.right,top:r.top,bottom:r.bottom,height:r.height};})};})()`);
    assert(entry.scroll<=entry.width,JSON.stringify(entry));assert(entry.buttons.every(b=>b.left>=0&&b.right<=entry.width&&b.height>=43),JSON.stringify(entry));
    if(entry.width>=980)assert(entry.stage.right<=entry.guide.left,JSON.stringify(entry));else assert(entry.guide.bottom<=entry.stage.top,JSON.stringify(entry));
    const misses=await run(`(()=>{const buttons=[...document.querySelectorAll('.solo-workbench button')].filter(b=>b.getClientRects().length&&!b.disabled&&!b.closest('details:not([open])'));return buttons.flatMap(b=>{b.scrollIntoView({block:'center',behavior:'instant'});const r=b.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return hit===b||b.contains(hit)?[]:[{label:b.textContent,rect:r.toJSON(),hit:hit?.outerHTML.slice(0,300)}];});})()`);assert.deepEqual(misses,[],'every enabled button center is hittable: '+JSON.stringify(misses));
    await run('window.scrollTo(0,0)');geometry.push(entry);
    if(screenshot)await fs.writeFile(path.join(output,`${entry.width}-${state}.png`),(await win.webContents.capturePage()).toPNG());
  };
  // Actual Panel reference state, rather than the chart-only readiness substitute.
  await load();await click('开始原声跟唱');await wait('document.querySelector(".solo-start-guide").dataset.state==="working"');await pause(1100);
  assert.match(await run('document.querySelector(".solo-reference-progress").textContent'),/已耗时 1s/);
  await run('window.soloFixture.resolve()');await wait('document.querySelector(".solo-start-guide").dataset.state==="ready"');
  assert.equal(await run('document.querySelectorAll(".solo-prep-status>span")[1].dataset.state'),'ready');
  for(const [width,height]of [[1280,860],[1100,900],[430,900],[390,900],[360,900],[320,900]]){
    win.setContentSize(width,height);await win.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});await load();assert.equal(await run('innerWidth'),width);
    assert.equal(await run('document.querySelectorAll(".solo-start-guide .solo-generation").length'),1);assert.equal(await run('document.querySelectorAll(".solo-preparation .solo-generation").length'),0);
    await measure('waiting');await click('开始原声跟唱');await wait('!!document.querySelector(".solo-guide-spinner")');
    const refBar=await run('(()=>{const t=document.querySelector(".solo-reference-progress .solo-progress-track")?.getBoundingClientRect(),f=document.querySelector(".solo-reference-progress .solo-progress-fill")?.getBoundingClientRect();return t&&f?{tw:t.width,th:t.height,fw:f.width,fh:f.height}:null;})()');
    assert(refBar&&refBar.tw>=80&&refBar.th>=6&&refBar.fw>0&&refBar.fh>=6,'reference progress bar must be visibly rendered: '+JSON.stringify(refBar));
    await measure('analysis');await click('取消分析');
    await run('window.soloFixture.set("ready")');await wait('document.querySelector(".solo-start-guide").dataset.state==="ready"');await measure('ready');
    await run('window.soloFixture.set("singing")');await wait('document.querySelector(".solo-workbench").dataset.singing==="true"');assert.equal(await run('document.querySelectorAll(".solo-start-steps,.solo-start-guide .solo-generation").length'),0);assert.equal(await run('document.querySelector(".solo-pitch-guide").dataset.pitchState'),'hit');await measure('singing');
    await run('window.soloFixture.set("complete")');await wait('!!document.querySelector(".solo-results")');assert.equal(await run('document.querySelector(".solo-results").open'),true);await measure('complete');
    await run('document.querySelector(".solo-results").scrollIntoView({block:"center",behavior:"instant"})');await fs.writeFile(path.join(output,`${width}-settlement.png`),(await win.webContents.capturePage()).toPNG());
    await run('window.soloFixture.set("waiting");window.soloFixture.generate()');
    const genBar=await run('(()=>{const t=document.querySelector(".solo-generation-progress .solo-progress-track")?.getBoundingClientRect(),f=document.querySelector(".solo-generation-progress .solo-progress-fill")?.getBoundingClientRect();return t&&f?{tw:t.width,th:t.height,fw:f.width,fh:f.height}:null;})()');
    assert(genBar&&genBar.tw>=80&&genBar.th>=6&&genBar.fw>0&&genBar.fh>=6,'generation progress bar must be visibly rendered: '+JSON.stringify(genBar));
    await measure('generation',true);await click('取消生成');await run('window.soloFixture.failGeneration()');assert.doesNotMatch(await run('document.querySelector(".solo-start-guide").textContent'),/Demucs|torchcrepe|spleeter-fp16/);await run('window.soloFixture.draft()');await click('立即核对曲谱');assert.equal(await run('document.querySelector(".solo-preparation").open'),true);await measure('draft',false);
  }
  // IndexedDB roundtrip, actual history selection and old-record fallback.
  await load();await run('window.seedHistory()');await click('练唱记录');await wait('document.querySelectorAll(".solo-history button").length===2');
  await run('document.querySelector(".solo-history button").click()');assert.match(await run('document.querySelector(".solo-history-panel .solo-score-lines").textContent'),/让每一句歌词都被认真听见/);
  await run('document.querySelectorAll(".solo-history button")[1].click()');assert.match(await run('document.querySelector(".solo-history-panel .solo-score-lines").textContent'),/第 1 句/);
  // Theme and preset states use the actual application stylesheet and decorator.
  for(const theme of ['dark','light'])for(const preset of ['blog','solid','outline','pixel']){
    await run(`document.documentElement.dataset.theme=${JSON.stringify(theme)};document.documentElement.dataset.buttonStyle=${JSON.stringify(preset)};window.soloFixture.set('ready')`);
    await measure(`${theme}-${preset}`,preset==='solid');
    assert.notEqual(await run('getComputedStyle(document.querySelector(".solo-start-guide .is-primary")).color'),await run('getComputedStyle(document.querySelector(".solo-start-guide .is-primary")).backgroundColor'));
  }
  // Reduced-motion, focus, sound mute/disabled/keyboard/touch and lifecycle guards.
  await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await load();await click('开始原声跟唱');await wait('!!document.querySelector(".solo-guide-spinner")');assert.equal(await run('getComputedStyle(document.querySelector(".solo-guide-spinner")).animationName'),'none');await click('取消分析');await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[]});
  for(const attr of ['uiMotion','appearanceMotion']){
    await run(`document.documentElement.dataset.${attr}='reduced'`);await click('开始原声跟唱');await wait('!!document.querySelector(".solo-guide-spinner")');assert.equal(await run('getComputedStyle(document.querySelector(".solo-guide-spinner")).animationName'),'none');await click('取消分析');await run(`delete document.documentElement.dataset.${attr}`);
  }
  // Native keyboard activation uses a normal focused window; offscreen windows
  // are reserved for deterministic geometry and screenshot capture above.
  win.webContents.debugger.detach();win.destroy();
  win=new BrowserWindow({show:true,width:430,height:900,webPreferences:{contextIsolation:true,sandbox:true,nodeIntegration:false,backgroundThrottling:false}});win.webContents.setAudioMuted(true);win.webContents.on('console-message',event=>{if(event.level==='error')errors.push(event.message);});
  await load();win.focus();win.webContents.focus();await pause(150);win.webContents.debugger.attach('1.3');
  await run(`window.soundStarts=0;const original=AudioContext.prototype.createOscillator;AudioContext.prototype.createOscillator=function(){const oscillator=original.call(this),start=oscillator.start;oscillator.start=function(...args){window.soundStarts++;return start.apply(this,args)};return oscillator};localStorage.setItem('zenix.ui-sounds.v1',JSON.stringify({enabled:true,volume:.5}));document.querySelector('.solo-start-unscored').focus()`);
  await run("document.querySelector('.solo-start-unscored').focus()");
  assert.equal(await run('document.activeElement.className'),'solo-start-unscored');
  assert.notEqual(await run('getComputedStyle(document.activeElement).outlineStyle'),'none');
  await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',text:'\r',unmodifiedText:'\r',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});await pause(70);
  assert.equal(await run('window.soundStarts'),1,JSON.stringify(await run("({hidden:document.hidden,focus:document.hasFocus(),active:document.activeElement.outerHTML,visible:document.activeElement.checkVisibility({checkVisibilityCSS:true,checkOpacity:true}),singing:document.querySelector('.solo-workbench').dataset.singing})")));await run("window.soloFixture.set('waiting')");
  await run("localStorage.setItem('zenix.ui-sounds.v1',JSON.stringify({enabled:false}));document.querySelector('.solo-start-unscored').click()");assert.equal(await run('window.soundStarts'),1);
  await run("window.soloFixture.set('waiting');localStorage.setItem('zenix.ui-sounds.v1',JSON.stringify({enabled:true,volume:.5}))");
  await run("document.querySelector('[aria-label=结束演唱]').click()");assert.equal(await run('window.soundStarts'),1);
  await run("document.querySelector('.solo-start-unscored').style.visibility='hidden';document.querySelector('.solo-start-unscored').click()");assert.equal(await run('window.soundStarts'),1);await run("window.soloFixture.set('waiting')");await wait("!!document.querySelector('.solo-start-unscored')");
  const point=await run("(()=>{const b=document.querySelector('.solo-start-unscored');b.scrollIntoView({block:'center',behavior:'instant'});const r=b.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};})()");
  await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled',{enabled:true});await win.webContents.debugger.sendCommand('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});await win.webContents.debugger.sendCommand('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await pause(100);assert.equal(await run('window.soundStarts'),2,'one touch activation has one sound');
  await fs.writeFile(path.join(output,'geometry.json'),JSON.stringify(geometry,null,2));await fs.writeFile(path.join(output,'console-errors.json'),JSON.stringify(errors,null,2));assert.deepEqual(errors,[]);
  console.log('SOLO_REDESIGN_PASS '+geometry.length+' geometry states');win.webContents.debugger.detach();win.destroy();app.quit();
}).catch(error=>{console.error(error);app.exit(1);});
