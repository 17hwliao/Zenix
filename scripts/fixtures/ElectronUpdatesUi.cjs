const captureOffscreen = require('./captureOffscreen.cjs');
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
if (!process.env.ZENIX_TEST_USER_DATA || !process.env.ZENIX_TEST_UI_URL) throw Error('Isolated UI fixture is required');
app.commandLine.appendSwitch('force-device-scale-factor','1');
app.setPath('userData', process.env.ZENIX_TEST_USER_DATA);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, width: 390, height: 780, useContentSize: true, webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  const evaluate = script => window.webContents.executeJavaScript(script, true);
  const wait = async script => { for (let i = 0; i < 100; i++) { if (await evaluate(script)) return; await sleep(50); } throw Error('UI assertion timeout: ' + script); };
  await window.loadURL(process.env.ZENIX_TEST_UI_URL); await wait('!!document.querySelector("dialog[open]")');
  assert.match(await evaluate('document.querySelector(".zenix-update-notes").textContent'), /搜索交互改进/);
  await evaluate('document.querySelector("[aria-label=关闭更新提醒]").click()'); await wait('!document.querySelector("dialog")');
  assert.equal(await evaluate('!!document.querySelector(".zenix-update-notice")'), false);
  for (const status of ['downloading', 'ready', 'available']) { await evaluate(`window.updateFixture.set({status:${JSON.stringify(status)},build:21});window.updateFixture.remount()`); await sleep(180); assert.equal(await evaluate('!!document.querySelector("dialog")'), false); }
  await evaluate('window.updateFixture.set({version:"1.2.0",status:"available",notes:"Fixture 1.2 新版本亮点"})'); await wait('!!document.querySelector("dialog[open]")');
  assert.match(await evaluate('document.querySelector("#zenix-update-title").textContent'), /1.2.0/);
  await evaluate('[...document.querySelectorAll(".zenix-update-dialog button")].find(e=>e.textContent==="下载更新").click()');
  await wait('[...document.querySelectorAll(".zenix-update-dialog button")].some(e=>e.textContent==="取消下载")');
  assert.equal(await evaluate('[...document.querySelectorAll(".zenix-update-dialog button")].find(e=>e.textContent==="取消下载").disabled'),false,'an unresolved download must remain cancellable');
  const button = label => `[...document.querySelectorAll(".zenix-update-dialog button")].find(e=>e.textContent===${JSON.stringify(label)})`;
  const press = async label => {
    const point=await evaluate(`(()=>{const el=${button(label)},r=el.getBoundingClientRect();
      const x=Math.round(r.x+r.width/2),y=Math.round(r.y+r.height/2);
      return {x,y,hit:el.contains(document.elementFromPoint(x,y))&&!el.disabled};})()`);
    assert.ok(point.hit,label);
    for(const type of ['mouseDown','mouseUp'])window.webContents.sendInputEvent({type,x:point.x,y:point.y,button:'left',clickCount:1});
  };
  await wait('!!document.querySelector(".zenix-update-dialog progress")');
  for(const width of [1024,430,390,360,320]) {
    window.setContentSize(width,780);await sleep(180);
    const layout=await evaluate(`(()=>{
      const panel=document.querySelector('.zenix-update-dialog section');
      const controls=[...panel.querySelectorAll('button,progress,.zenix-update-progress-meta span')];
      const measured=controls.map(el=>{
        const {left,top,right,bottom,width,height}=el.getBoundingClientRect();
        return {left,top,right,bottom,width,height,button:el.tagName==='BUTTON',
          hit:el.contains(document.elementFromPoint((left+right)/2,(top+bottom)/2))};
      });
      return {measured,width:innerWidth,overflow:panel.scrollWidth-panel.clientWidth,
        text:panel.querySelector('.zenix-update-progress-meta').textContent};
    })()`);
    assert.equal(layout.width,width);
    assert.ok(layout.overflow<=1);
    assert.match(layout.text,/8.0 MB \/ 24.0 MB.*第 2\/3 片/);
    for(const [i,r] of layout.measured.entries()){
      assert.ok(r.width>0&&r.left>=0&&r.right<=width&&r.top>=0&&r.bottom<=780,JSON.stringify(r));
      if(r.button)assert.ok(r.hit&&r.height>=44&&r.width>=44,JSON.stringify(r));
      for(const other of layout.measured.slice(0,i))assert.ok(r.right<=other.left||other.right<=r.left||
        r.bottom<=other.top||other.bottom<=r.top,'overlap '+width+JSON.stringify([r,other]));
    }
    if(width===320 && process.env.ZENIX_UPDATE_CAPTURE)
      await fs.writeFile(process.env.ZENIX_UPDATE_CAPTURE,await captureOffscreen(window.webContents));
  }
  await press('暂停下载');
  await wait(button('继续下载')+'?.disabled===false');
  await wait('document.querySelector(".zenix-update-dialog .zenix-update-chip")?.textContent.includes("已暂停")');
  await press('继续下载');
  await wait(button('取消下载')+'?.disabled===false');
  await evaluate('[...document.querySelectorAll(".zenix-update-dialog button")].find(e=>e.textContent==="取消下载").click()');await wait('window.cancelled===1');await wait('document.querySelector(".zenix-update-dialog [role=status]")?.textContent.includes("下载已取消")');
  await evaluate('document.querySelector("dialog").dispatchEvent(new Event("cancel",{cancelable:true}))'); await wait('!document.querySelector("dialog")');
  await evaluate('window.updateFixture.set({version:"1.3.0",status:"ready",notes:"安装确认验证"})');await wait('!!document.querySelector(".zenix-update-dialog[open]")');
  await evaluate('[...document.querySelectorAll(".zenix-update-dialog button")].find(e=>e.textContent==="安装并重启").click()');await wait('!!document.querySelector(".zenix-glass-dialog[open]")');
  assert.equal(await evaluate('window.installed||0'),0);await evaluate('document.querySelector(".zenix-glass-dialog [data-cancel]").click()');await wait('!document.querySelector(".zenix-glass-dialog")');assert.equal(await evaluate('window.installed||0'),0);
  await evaluate('[...document.querySelectorAll(".zenix-update-dialog button")].find(e=>e.textContent==="安装并重启").click()');await wait('!!document.querySelector(".zenix-glass-dialog[open]")');await evaluate('document.querySelector(".zenix-glass-dialog .is-primary").click()');await wait('window.installed===1');await evaluate('document.querySelector("[aria-label=关闭更新提醒]").click()');await wait('!document.querySelector("dialog")');
  for (const width of [320, 360, 390, 430]) {
    window.setContentSize(width, 780); await sleep(90);
    const rects = await evaluate('(()=>{const form=document.querySelector(".mobile-search form");return [...form.children].map(e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width}})})()');
    assert.equal(rects.length, 4); for (let i = 1; i < rects.length; i++) assert(rects[i - 1].right + 5 <= rects[i].left, `Search overlap at width ${width}`);
    assert(rects[1].width > 80); assert(rects[0].left >= 0); assert(rects[3].right <= width);
  }
  window.setContentSize(390,780); await sleep(400);
  await fs.writeFile(path.join(app.getPath('userData'),'mobile-search.png'), await captureOffscreen(window.webContents));
  window.hide(); process.stdout.write('UPDATES_SEARCH_UI_PASS\n'); app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
