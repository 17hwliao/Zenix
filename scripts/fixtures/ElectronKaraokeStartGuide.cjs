const {app,BrowserWindow}=require('electron'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
app.setPath('userData',path.join(process.env.ZENIX_GUIDE_ROOT,'profile'));app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,width:1100,height:900,webPreferences:{offscreen:true,contextIsolation:true,sandbox:true,nodeIntegration:false,backgroundThrottling:false}});win.webContents.setAudioMuted(true);
  win.webContents.on('console-message',event=>{if(event.level==='error')console.error(event.message);});
  const run=code=>win.webContents.executeJavaScript(code,true),pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const wait=async code=>{for(let i=0;i<100;i++){if(await run(code))return;await pause(40);}throw Error('Guide wait '+code+' '+await run('document.body.innerText.slice(0,1400)'));};
  const click=text=>run(`(()=>{const button=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)});if(!button||button.disabled)throw Error('Guide button unavailable');button.click();})()`);
  const output=process.env.ZENIX_GUIDE_OUTPUT;await fs.mkdir(output,{recursive:true});const geometry=[];
  for(const mobile of [false,true]){
    await win.loadFile(path.join(process.env.ZENIX_GUIDE_ROOT,'app.html'),{query:mobile?{mobile:'true'}:{}});await wait('!!document.querySelector(".solo-start-guide")');
    assert.equal(await run('document.querySelectorAll(".solo-start-steps li").length'),3);
    await click('开始原声跟唱');await wait('!!document.querySelector(".solo-reference-message[role=alert]")');
    assert.equal(await run('window.fixture.calls'),1);assert.equal(await run('window.fixture.mic'),0,'no silent unscored playback or premature microphone');
    assert.match(await run('document.querySelector(".solo-reference-message").textContent'),/音源暂时无法连接/);
    assert.equal(await run('/ENOTFOUND|api\\.ikunshare|Error invoking/.test(document.body.innerText)'),false);
    await run('window.fixture.fail=false');await click('重试生成音高表');await wait('!!window.fixture.resolve');
    assert.equal(await run('document.querySelector("[aria-label=开始原声跟唱]").disabled'),true);
    await click('取消分析');assert.equal(await run('window.fixture.cancels'),1);await run('window.fixture.resolve()');await pause(120);
    assert.equal(await run('document.querySelector(".solo-start-guide").dataset.state'),'waiting','late cancellation result cannot make the guide ready');
    await click('开始原声跟唱');await wait('window.fixture.calls===3');await run('window.fixture.resolve()');await wait('document.querySelector(".solo-start-guide").dataset.state==="ready"');
    assert.match(await run('document.querySelector(".solo-prep-status").textContent'),/音高表已就绪/);
    assert.equal(await run('window.fixture.mic'),0,'ready asks for an explicit gesture before opening the microphone');
    await click('查看音高表');assert.equal(await run('document.querySelector(".solo-pitch-table").open'),true);assert.equal(await run('document.querySelectorAll(".solo-pitch-table tbody tr").length'),1);
    for(const width of mobile?[430,390,360,320]:[1100]){
      win.setContentSize(width,900);await pause(100);await run('window.scrollTo(0,0)');
      const measure=await run(`(()=>{const guide=document.querySelector('.solo-start-guide'),rect=guide.getBoundingClientRect();return{width:innerWidth,scroll:document.documentElement.scrollWidth,guide:rect.toJSON(),buttons:[...guide.querySelectorAll('button')].map(b=>{const r=b.getBoundingClientRect();return{label:b.textContent,left:r.left,right:r.right,height:r.height};})};})()`);
      assert(measure.scroll<=width+1,JSON.stringify(measure));assert(measure.buttons.every(b=>b.left>=0&&b.right<=width+1&&b.height>=43),JSON.stringify(measure));geometry.push({mobile,...measure});
      if(width===1100||width===390)await fs.writeFile(path.join(output,mobile?'mobile.png':'pc.png'),(await win.webContents.capturePage()).toPNG());
    }
    win.webContents.debugger.attach('1.3');await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    await run('document.querySelector("[aria-label=开始原声跟唱]").focus()');assert.equal(await run('document.activeElement.getAttribute("aria-label")'),'开始原声跟唱');
    await click('重新分析音高表');await wait('!!document.querySelector(".solo-guide-spinner")');
    assert.equal(await run('getComputedStyle(document.querySelector(".solo-guide-spinner")).animationName'),'none');await click('取消分析');
    // The generated reference is still intact after cancelling a refresh.
    assert.equal(await run('document.querySelector(".solo-start-guide").dataset.state'),'ready');win.webContents.debugger.detach();
  }
  await fs.writeFile(path.join(output,'geometry.json'),JSON.stringify(geometry,null,2));console.log('KARAOKE_START_GUIDE_PASS');win.destroy();app.quit();
}).catch(error=>{console.error(error);app.exit(1);});
