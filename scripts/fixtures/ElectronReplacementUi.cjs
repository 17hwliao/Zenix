const {app,BrowserWindow}=require('electron'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
if(!process.env.ZENIX_TEST_USER_DATA||!process.env.ZENIX_TEST_UI_URL)throw Error('isolated fixture required');app.setPath('userData',process.env.ZENIX_TEST_USER_DATA);app.disableHardwareAcceleration();
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
app.whenReady().then(async()=>{
 const window=new BrowserWindow({show:false,width:1000,height:800,webPreferences:{offscreen:true,contextIsolation:true,sandbox:true,nodeIntegration:false,backgroundThrottling:false}});
 const evaluate=code=>window.webContents.executeJavaScript(code,true).catch(error=>{throw Error(code+'\n'+error.message);}),wait=async code=>{for(let n=0;n<100;n++){if(await evaluate(code))return;await sleep(40);}throw Error('UI timeout '+code);},click=async selector=>{await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);await sleep(80);};
 await window.loadURL(process.env.ZENIX_TEST_UI_URL);await wait('!!document.querySelector(".platform-replacement")');await evaluate(`document.querySelector('.platform-replacement').open=true;document.querySelector('.replacement-manual').open=true`);
 await click('.replacement-policy input');await wait('window.replacementFixture.state.playlists[0].autoReplacement===true');
 await click('.replacement-buttons button');await wait('document.querySelector(".replacement-row em")?.textContent.includes("需要选择")');assert.equal(await evaluate('window.replacementFixture.state.playlists[0].tracks[0].replacement.attempts'),0);
 await evaluate('[...document.querySelectorAll("button")].find(button=>button.textContent.includes("查看／选择版本")).click()');await wait('!!document.querySelector(".replacement-candidate button")');await click('.replacement-candidate button');await wait('document.querySelector(".replacement-row em")?.textContent.includes("待播放验证")');assert.equal(await evaluate('window.replacementFixture.state.playlists[0].tracks[0].id'),'original');
 for(const width of [1000,430,390,320]){window.setContentSize(width,800);await sleep(80);assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth+1'),true,'panel width '+width);}
 await fs.writeFile(path.join(app.getPath('userData'),'replacement-mobile.png'),(await window.webContents.capturePage()).toPNG());
 await evaluate('[...document.querySelectorAll("button")].find(button=>button.textContent==="恢复原曲").click()');await wait('!window.replacementFixture.state.playlists[0].tracks[0].replacement');
 await evaluate('window.replacementFixture.hold=true');await click('.replacement-buttons button');await wait('!!window.replacementFixture.complete');await evaluate('[...document.querySelectorAll("button")].find(button=>button.textContent==="取消任务").click()');await wait('window.replacementFixture.cancelled');await evaluate('window.replacementFixture.complete()');await sleep(80);assert.equal(await evaluate('!!window.replacementFixture.state.playlists[0].tracks[0].replacement'),false,'late cancelled inspector never changes saved binding');
 await evaluate('delete window.replacementFixture.complete;window.replacementFixture.hold=true;window.replacementFixture.cancelled=false');await click('.replacement-buttons button');await wait('!!window.replacementFixture.complete');await evaluate('window.replacementFixture.hold=false');await evaluate('[...document.querySelectorAll("button")].find(button=>button.textContent==="跳过当前候选").click()');await wait('document.querySelector(".replacement-row em")?.textContent.includes("需要选择")');assert.equal(await evaluate('window.replacementFixture.state.playlists[0].tracks[0].replacement.attempts'),0,'skipping original lookup enters replacement matching without resetting a used budget');
 const count=await evaluate('window.replacementFixture.inspections'),binding=await evaluate('JSON.stringify(window.replacementFixture.state)');
 await evaluate('window.replacementFixture.holdReset=true;[...document.querySelectorAll("button")].find(b=>b.textContent==="重新匹配").click()');await wait('!!window.replacementFixture.releaseReset');
 await evaluate('[...document.querySelectorAll("button")].find(b=>b.textContent==="取消任务").click();window.replacementFixture.releaseReset()');await wait('document.querySelector("[role=status]").textContent.includes("已取消")');assert.equal(await evaluate('window.replacementFixture.inspections'),count,'cancel during reset cannot start a new inspector');
 assert.equal(await evaluate('JSON.stringify(window.replacementFixture.state)'),binding,'cancel during reset preserves existing mapping');
 await evaluate('delete window.replacementFixture.releaseReset;[...document.querySelectorAll("button")].find(b=>b.textContent==="重新匹配").click()');await wait('!!window.replacementFixture.releaseReset');
 await evaluate('[...document.querySelectorAll("button")].find(b=>b.textContent==="离开歌单").click();window.replacementFixture.releaseReset()');await sleep(80);assert.equal(await evaluate('window.replacementFixture.inspections'),count,'leaving during reset cannot start a new inspector');
 await evaluate('window.replacementFixture.showShell()');await wait('!!document.querySelector(".zenix-source-callout")');await click('.zenix-source-callout summary');
 for(const width of [1000,390,320]){window.setContentSize(width,800);await wait(`Math.abs(innerWidth-${width})<=1`);await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  const geometry=await evaluate(`(()=>{const panel=document.querySelector('.zenix-source-callout'),close=panel.querySelector('[aria-label="关闭播放错误"]'),r=panel.getBoundingClientRect(),b=close.getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,scroll:panel.scrollWidth,width:panel.clientWidth,hit:document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)?.closest('button')===close};})()`);
  assert(geometry.left>=0&&geometry.right<=width+1&&geometry.top>=0&&geometry.bottom<=800,'long diagnostics stay inside viewport '+JSON.stringify(geometry));assert(geometry.scroll<=geometry.width+1,'copy cannot overflow error panel');assert(geometry.hit,'close button is actually hittable');
 }
 await click('[aria-label="关闭播放错误"]');await wait('!document.querySelector(".zenix-source-callout")');await evaluate('window.replacementFixture.showShell()');await sleep(80);assert.equal(await evaluate('!!document.querySelector(".zenix-source-callout")'),false,'same failure stays dismissed');
 await evaluate('window.replacementFixture.showShell(8)');await wait('!!document.querySelector(".zenix-source-callout")');await click('[aria-label="关闭播放错误"]');window.setContentSize(1000,800);
 await wait('Math.abs(innerWidth-1000)<=1');await sleep(300);
 assert(await evaluate(`(()=>{
  const drag=document.querySelector('.yz-titlebar-drag').getBoundingClientRect();
  const heading=document.querySelector('.zx-home-heading').getBoundingClientRect();
  return !document.querySelector('.yz-home-search-dock') && drag.height===32 && heading.top>=drag.bottom &&
    ['.zx-home-heading .zx-style-trigger','[data-destination=search]'].every(selector=>{
      const control=document.querySelector(selector),r=control.getBoundingClientRect();
      return r.top>=drag.bottom && control.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    });
 })()`),'home heading, appearance and sidebar search clear the drag strip');
 await click('[data-destination=search]');await wait('!!document.querySelector(".yz-search-overlay")');
 await click('.yz-search-close');await wait('!document.querySelector(".yz-search-overlay")');
 await click('[data-destination=playlists]');await wait('!!document.querySelector(".zenix-manager")');
 assert.equal(await evaluate(`document.elementFromPoint(20,12)?.className`),'yz-titlebar-drag','playlist manager cannot cover global drag strip');
 assert.equal(await evaluate(`getComputedStyle(document.querySelector('.yz-titlebar-drag')).getPropertyValue('-webkit-app-region')`),'drag');
 assert.equal(await evaluate(`getComputedStyle(document.querySelector('.yz-window-controls-zone')).getPropertyValue('-webkit-app-region')`),'no-drag');
 await evaluate(`[...document.querySelectorAll('.zenix-manager-playlist-card')].find(b=>b.textContent.includes('QQ 导入')).click()`);await wait('!!document.querySelector(".platform-replacement")');assert.equal(await evaluate('document.elementFromPoint(20,12)?.className'),'yz-titlebar-drag','playlist detail preserves drag strip');
 await click('[data-destination=home]');await click('[aria-label="播放队列"]');await wait('!!document.querySelector(".zenix-queue .replacement-policy input")');
 assert.equal(await evaluate('!!document.querySelector(".zenix-queue .replacement-manual")'),false,'playing playlist exposes automatic switch without manual maintenance');
 assert.equal(await evaluate('document.elementFromPoint(20,12)?.className'),'yz-titlebar-drag','queue keeps top drag strip');
 process.stdout.write('REPLACEMENT_UI_PASS\n');app.exit(0);
}).catch(error=>{console.error(error);app.exit(1);});
