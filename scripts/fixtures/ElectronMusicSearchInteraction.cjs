const {app,BrowserWindow}=require('electron');
const assert=require('node:assert/strict'),fs=require('node:fs/promises');
if(!process.env.ZENIX_TEST_USER_DATA||!process.env.ZENIX_TEST_UI_URL)throw Error('Isolated fixture required');
app.setPath('userData',process.env.ZENIX_TEST_USER_DATA);
app.disableHardwareAcceleration();
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,width:960,height:640,webPreferences:{offscreen:true,sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
  const errors=[];
  win.webContents.on('console-message',event=>{if(event.level==='error')errors.push(event.message);});
  const js=script=>win.webContents.executeJavaScript(script,true);
  const wait=async(script,limit=180)=>{for(let index=0;index<limit;index++){if(await js(script))return;await sleep(50);}throw Error(`Timeout: ${script}`);};
  const call=index=>js(`(()=>{const c=window.musicSearchFixture.calls[${index}];return c&&{keyword:c.keyword,requestId:c.requestId};})()`);
  await win.loadURL(process.env.ZENIX_TEST_UI_URL);
  await wait('!!window.musicSearchFixture');

  await js(`window.musicSearchFixture.set({query:'alpha',active:true})`);
  await wait('window.musicSearchFixture.calls.length===1');
  const alpha=await call(0);
  assert.equal(alpha.keyword,'alpha');

  await js('window.musicSearchFixture.startPlayback()');
  await wait('window.musicSearchFixture.playbackCalls.length===1');
  const playbackId=await js('window.musicSearchFixture.playbackCalls[0].requestId');
  assert.equal(await js(`window.musicSearchFixture.cancelled.includes(${JSON.stringify(playbackId)})`),false);

  await js(`window.musicSearchFixture.set({active:false})`);
  await wait(`window.musicSearchFixture.cancelled.includes(${JSON.stringify(alpha.requestId)})`);
  assert.equal(await js(`window.musicSearchFixture.cancelled.includes(${JSON.stringify(playbackId)})`),false,'leaving search must not cancel the pending playback request');
  assert.equal(await js('window.musicSearchFixture.finishPlayback()'),'yzqxy://stream/fixture');
  assert.equal(await js(`window.musicSearchFixture.cancelled.includes(${JSON.stringify(playbackId)})`),false,'winner cleanup must preserve the completed native playback request');
  await js(`window.musicSearchFixture.resolve(0,'stale-alpha')`);

  await js(`window.musicSearchFixture.set({query:'beta',active:true})`);
  await wait('window.musicSearchFixture.calls.length===2');
  const betaFirst=await call(1);
  assert.equal(betaFirst.keyword,'beta');

  await js(`window.musicSearchFixture.set({active:false})`);
  await wait(`window.musicSearchFixture.cancelled.includes(${JSON.stringify(betaFirst.requestId)})`);
  await js(`window.musicSearchFixture.set({active:true})`);
  await wait('window.musicSearchFixture.calls.length===3');
  const betaSecond=await call(2);
  assert.equal(betaSecond.keyword,'beta');

  await js('window.musicSearchFixture.submit()');
  await wait('window.musicSearchFixture.calls.length===4');
  const betaLatest=await call(3);
  assert.equal(betaLatest.keyword,'beta');
  await wait(`window.musicSearchFixture.cancelled.includes(${JSON.stringify(betaSecond.requestId)})`);

  await js(`window.musicSearchFixture.resolve(1,'stale-beta-first')`);
  await js(`window.musicSearchFixture.resolve(2,'stale-beta-second')`);
  await sleep(100);
  assert.deepEqual(await js('window.musicSearchFixture.state().tracks'),[]);

  await js(`window.musicSearchFixture.resolve(3,'fresh-beta')`);
  await wait('document.querySelectorAll("[data-track]").length===1');
  assert.deepEqual(await js('window.musicSearchFixture.state().tracks'),['fresh-beta']);
  assert.equal(await js('document.querySelector("[data-track]").textContent'),'fresh-beta');
  assert.equal(await js('window.musicSearchFixture.cancelled.length>=3'),true);
  assert.deepEqual(errors,[],'search switching and stale results must not log renderer errors');
  const receipt={requestIds:{alpha:alpha.requestId,betaFirst:betaFirst.requestId,betaSecond:betaSecond.requestId,betaLatest:betaLatest.requestId},playbackId,playbackSurvivedSearchLeave:true,cancelled:await js('window.musicSearchFixture.cancelled'),visible:await js('window.musicSearchFixture.state().tracks')};
  await fs.writeFile(process.env.ZENIX_TEST_RECEIPT||'search-interaction.json',JSON.stringify(receipt,null,2));
  console.log('MUSIC_SEARCH_INTERACTION_PASS');
  win.destroy();
  app.quit();
}).catch(error=>{console.error(error);app.exit(1);});
