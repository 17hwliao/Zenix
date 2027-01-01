const {app,BrowserWindow}=require('electron');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const pause=require('node:timers/promises').setTimeout;
const capture=require('./captureOffscreen.cjs');
app.setPath('userData',process.env.ZENBOT_PROFILE);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('force-prefers-no-reduced-motion');

app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,skipTaskbar:true,frame:false,width:1024,height:768,useContentSize:true,
    webPreferences:{offscreen:true,backgroundThrottling:false,sandbox:true,contextIsolation:true,nodeIntegration:false}});
  const page=win.webContents;
  page.on('console-message',details=>{if(details.level==='error')console.error(details.message);});
  const run=code=>page.executeJavaScript(code,true);
  const wait=async (code,timeout=10000)=>{
    const deadline=Date.now()+timeout;
    while(Date.now()<deadline){if(await run(code))return;await pause(40);}
    throw Error('Timed out: '+code+' viewport '+await run('[innerWidth,innerHeight]'));
  };
  const shot=async name=>{
    const bytes=await capture(page);
    await fs.writeFile(path.join(process.env.ZENBOT_SHOTS||process.env.ZENBOT_PROFILE,name+'.png'),bytes);
  };
  const send=detail=>run(`dispatchEvent(new CustomEvent('zenix-companion-control',{detail:${JSON.stringify(detail)}}))`);
  await win.loadURL(process.env.ZENBOT_URL);
  await wait("document.querySelector('.assistant-corner-character canvas')?.dataset.renderer==='rig'&&!!document.querySelector('.sticker-toolbar')",45000);
  await run(`Object.assign(window,{
    q:s=>document.querySelector(s), hit:document.querySelector('.assistant-corner-hitbox'),
    bot:document.querySelector('.assistant-corner-character'), face:document.querySelector('.assistant-corner-character canvas'),
    menu:()=>document.querySelector('.zenbot-menu'),
    touch:(name,x=10,y=10)=>hit.dispatchEvent(new PointerEvent(name,{pointerType:'touch',pointerId:42,isPrimary:true,bubbles:true,clientX:x,clientY:y,buttons:1})),
    right:()=>hit.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,button:2,cancelable:true})),
    tab:text=>[...menu().querySelectorAll('button')].find(el=>el.textContent===text).click()
  }); right()`);
  await wait('menu()&&document.activeElement===menu()');
  assert.equal(await run("menu().querySelectorAll('[data-action]').length"),17);
  await shot('desktop');
  await run("q('[data-action=dance]').click()");
  await wait("face.dataset.motion==='dance'");
  await run("tab('表情')");
  await wait("menu().querySelectorAll('[data-expression]').length===19");
  await run("q('[data-expression=love]').click()");
  await wait("face.dataset.expression==='love'&&face.dataset.motion==='dance'");
  assert.equal(await run("upgradeFixture.calls.filter(c=>c.action!=='state').length"),0);
  await run("tab('配色')");
  await wait("menu().querySelectorAll('[data-skin]').length===7");
  await run("q('[data-skin=qwen]').click()");
  await wait("face.dataset.scheme==='qwen'");
  await run(`q('[aria-label="放大 10%"]').click()`);
  await wait("bot.offsetWidth===128");
  await run(`tab('重置 70%')`);
  await wait('bot.offsetWidth===112');
  await run("tab('底部漫步')");
  await wait("localStorage.getItem('zenix.assistant.zenbot-roaming.v2')==='true'");
  await run("tab('左边缘')");
  await wait("face.dataset.motion==='peek'&&bot.getBoundingClientRect().left<0&&hit.getBoundingClientRect().right>10");
  await run("tab('右边缘')");
  await wait("bot.getBoundingClientRect().right>innerWidth&&hit.getBoundingClientRect().left<innerWidth-10");
  await run("tab('回到桌面')");
  await wait("!bot.dataset.peek&&bot.getBoundingClientRect().right<=innerWidth");
  await run("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
  await wait('!menu()&&document.activeElement===hit');
  await send({action:'dance',expression:'excited',scale:2,roaming:false,skin:'aurora',duration:5000});
  await wait("face.dataset.motion==='dance'&&face.dataset.expression==='excited'&&bot.offsetWidth===224&&face.dataset.scheme==='aurora'");
  assert.equal(await run("upgradeFixture.calls.at(-1).scale"),1.4);
  assert.equal(await run("upgradeFixture.calls.at(-1).wandering"),false);
  await send({scaleDelta:-3,hidden:true});
  await wait("q('.assistant-corner-layer').hidden");
  await send({hidden:false,peek:'left'});
  await wait("bot.offsetWidth===64&&bot.querySelector('canvas')?.dataset.motion==='peek'");
  await send({peek:'exit',scale:.7});
  await run("q('.assistant-conversation').classList.add('is-mobile');document.documentElement.dataset.theme='light'");
  await run("touch('pointerdown');touch('pointermove',65,90)");
  await pause(550);
  assert.equal(await run("!!menu()"),false);
  await run("touch('pointerup',65,90)");
  await wait("bot.dataset.movement==='idle'");
  page.debugger.attach();
  // Keep the sample sticker inside the available space above the playback dock.
  await run("q('.space-sticker').style.height='min(420px,calc(100dvh - 290px))'");
  const samples=[];
  for(const [w,h] of [[430,900],[390,844],[360,740],[346,700],[320,680],[320,568],[390,620]]){
    await page.debugger.sendCommand('Emulation.setDeviceMetricsOverride',{width:w,height:h,deviceScaleFactor:1,mobile:false});
    await wait('innerWidth==='+w+'&&innerHeight==='+h);
    await pause(110);
    const layout=await run(`(()=>{
      const toolbar=q('.sticker-toolbar'),rect=toolbar.getBoundingClientRect();
      const items=[...toolbar.querySelectorAll('button')].map(el=>{
        const {left,top,right,bottom,width,height}=el.getBoundingClientRect();
        return {left,top,right,bottom,width,height,inside:left>=rect.left&&right<=rect.right&&bottom<=rect.bottom&&top>=rect.top,
          hit:el.contains(document.elementFromPoint(left+width/2,top+height/2)),clip:el.scrollWidth>el.clientWidth+1||el.scrollHeight>el.clientHeight+1};
      });
      return {w:innerWidth,h:innerHeight,items};
    })()`);
    const info=JSON.stringify(layout),items=layout.items;
    assert.equal(items.length,5,info);
    const gaps=[];
    for(const [i,b] of items.entries()){
      assert(b.inside&&b.hit&&!b.clip&&b.width>=35.9,info);
      for(const a of items.slice(0,i))assert(a.right<=b.left||a.bottom<=b.top,info);
      if(i&&w>345&&h>620){assert.equal(b.top,items[0].top,info);gaps.push(b.left-items[i-1].right);}
    }
    if(gaps.length)assert(Math.max(...gaps)-Math.min(...gaps)<=4,info);
    else assert(items[3].top>=items[0].bottom,info);
    samples.push([w,h,gaps]);
    if(w===360||h===568)await shot('toolbar-'+w);
    await run("touch('pointerdown')");
    await wait("!!menu()");
    await run("touch('pointerup')");
    assert.equal(await run("upgradeFixture.opens"),0);
    assert(await run(`(()=>{const e=menu(),r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&r.top>=0&&e.scrollWidth<=e.clientWidth+1&&[...e.querySelectorAll('button')].every(b=>b.scrollWidth<=b.clientWidth+1)})()`),info);
    if(w===320&&h===568)await shot('mobile');
    await run("document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))");
    await wait('!menu()');
  }
  await send({scale:.4});
  await wait('bot.offsetWidth===64');
  await send({scale:1.4});
  await wait('bot.offsetWidth>140');
  await run("localStorage.setItem('zenix.assistant.ui.v1',JSON.stringify({reduced:true}));dispatchEvent(new Event('zenix-assistant-ui'))");
  await send({action:'dance',expression:'happy',duration:4000});
  await pause(120);
  assert(await run(`(async()=>{const c=bot.querySelector('canvas'),frame=c.toDataURL();await new Promise(r=>setTimeout(r,150));return frame===c.toDataURL()})()`));
  await run("right()");
  await wait("!!menu()");
  await run("tab('唤醒对话')");
  await wait("upgradeFixture.opens===1&&!menu()");
  assert.deepEqual(await run("upgradeFixture.errors"),[]);
  console.log('ZENBOT_UPGRADES_PASS',JSON.stringify(samples));
  win.destroy();
  app.quit();
}).catch(error=>{console.error(error);app.exit(1);});
