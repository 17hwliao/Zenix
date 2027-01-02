const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const sleep = require('node:timers/promises').setTimeout;

if (!process.versions.electron) {
  require('node:test')('offscreen pointer paths through both layouts, playback, story and tray', {timeout:240000}, async t=>{
    const dir = await fs.mkdtemp(path.join(process.cwd(),'.full-click-'));
    t.after(()=>fs.rm(dir,{recursive:true,force:true,maxRetries:8}));
    const env = await require('./fixtures/homeReviewServer.cjs')(t,dir);
    const exec = require('node:util').promisify(require('node:child_process').execFile);
    const {stdout} = await exec(require('electron'),[__filename],{env,windowsHide:true,timeout:210000,maxBuffer:5e6})
      .catch(e=>{throw Error(e.stdout+'\n'+e.stderr);});
    t.diagnostic(stdout);
    assert.match(stdout,/FULL_CLICK_PASS/);
  });
} else {
  const {app,BrowserWindow,ipcMain} = require('electron');
  if(!process.env.HOME_TEST_DIR || !process.env.HOME_TEST_URL) throw Error('isolated fixture required');
  app.disableHardwareAcceleration();
  app.setPath('userData',process.env.HOME_TEST_DIR);
  app.commandLine.appendSwitch('force-device-scale-factor','1');
  app.commandLine.appendSwitch('mute-audio');
  app.on('window-all-closed',()=>{});
  const errors=[];
  async function review(width,height,mode){
    console.log(width,height,mode);
    const mobile=width<600, tray=mode==='tray', island=mode==='island';
    const win=new BrowserWindow({width,height,frame:false,show:false,skipTaskbar:true,useContentSize:true,
      webPreferences:{offscreen:true,sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false,
        preload:tray?path.resolve(__dirname,'../electron/tray-popover-preload.cjs'):undefined}});
    const web=win.webContents;
    web.setWindowOpenHandler(()=>({action:'deny'}));
    web.setAudioMuted(true);
    win.on('show',()=>errors.push('visible window'));
    web.on('console-message',e=>{if(e.level==='error')errors.push(e.message);});
    const command=(name,args)=>web.debugger.sendCommand(name,args);
    const attachDebugger=async()=>{
      web.debugger.attach('1.3');
      web.debugger.on('message',(_,method,p)=>{
        if(method==='Runtime.exceptionThrown')errors.push(p.exceptionDetails.exception?.description||p.exceptionDetails.text);
      });
      await command('Runtime.enable');
      await command('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:width===1280?'no-preference':'reduce'}]});
      const [aw,ah]=win.getContentSize();
      if(aw!==width||ah!==height){
        await command('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile});
      }
    };
    const js=s=>web.executeJavaScript(s,true);
    const q=s=>'document.querySelector('+JSON.stringify(s)+')';
    const wait=async code=>{
      for(let i=0;i<120;i++){if(await js('Boolean('+code+')'))return;await sleep(60);}
      throw Error(code+' '+await js('document.body.innerText.slice(0,300)'));
    };
    const see=s=>wait(q(s)), gone=s=>wait('!'+q(s));
    const key=async keyCode=>{
      for(const type of ['keyDown','keyUp']) web.sendInputEvent({type,keyCode});
      await sleep(90);
    };
    async function box(selector,scroll=false,hit=true){
      await see(selector);
      if(scroll){
        await js(q(selector)+'.scrollIntoView({block:"center",inline:"nearest",behavior:"instant"})');
        await sleep(90);
      }
      const r=await js(`(()=>{
        const el=${q(selector)}, {x,y,width:w,height:h}=el.getBoundingClientRect();
        const cx=Math.round(x+w/2),cy=Math.round(y+h/2),target=document.elementFromPoint(cx,cy);
        return {x,y,w,h,cx,cy,visible:el.checkVisibility({opacityProperty:true,visibilityProperty:true}),
          hit:el.contains(target),blocked:target?.outerHTML.slice(0,95),
          overflow:document.documentElement.scrollWidth-innerWidth};
      })()`);
      assert.ok(r.visible&&r.w>0&&r.h>0&&r.x>=-1&&r.y>=-1&&r.x+r.w<=width+1&&r.y+r.h<=height+1&&r.overflow<=1&&(!hit||r.hit),selector+' '+JSON.stringify(r));
      return r;
    }
    async function click(s,count=1){
      const {cx:x,cy:y}=await box(s,true);
      assert.ok(!await js(q(s)+'.matches(":disabled")'),s);
      for(let clickCount=1;clickCount<=count;clickCount++)
        for(const type of ['mouseDown','mouseUp'])web.sendInputEvent({type,x,y,button:'left',clickCount});
      await sleep(120);
    }
    async function choose(s,value){
      // Use keyboard input to keep the system select menu closed.
      await see(s);
      await js(q(s)+'.focus()');
      await box(s);
      await key('Down');
      await wait(q(s)+'.value==='+JSON.stringify(value));
    }
    const disjoint=rects=>rects.forEach((a,i)=>rects.slice(i+1).forEach(b=>
      assert.ok(a.x+a.w<=b.x+1||b.x+b.w<=a.x+1||a.y+a.h<=b.y+1||b.y+b.h<=a.y+1,JSON.stringify([a,b]))));
    try{
      if(tray){
        const actions=[];
        ipcMain.handle('tray-popover:action',(_,a)=>{actions.push(a.type);return true;});
        await win.loadFile(path.resolve(__dirname,'../electron/tray-popover.html'));
        await attachDebugger();
        web.send('tray-popover:state',{trackId:'one',title:'长歌名'.repeat(55),artist:'Zenix',position:65,duration:120,volume:.5});
        await sleep(400);
        if(process.env.FULL_CLICK_SHOTS)await fs.writeFile(path.join(process.cwd(),'.qa-view-tray.png'),(await web.capturePage()).toPNG());
        const expected=['toggle-like','previous','play-pause','next','lyrics','open-app','hide'];
        for(const action of expected)await click('[data-action='+action+']');
        assert.deepEqual(actions,expected);
        ipcMain.removeHandler('tray-popover:action');
        return;
      }
      await win.loadURL(process.env.HOME_TEST_URL+(mobile?'mobile':'desktop')+mode);
      await attachDebugger();
      await wait('document.querySelectorAll(".hw-grid>[data-widget]").length===4');
      await sleep(750);
      assert.deepEqual(await js('[innerWidth,innerHeight]'),[width,height]);
      const widgets=await js('[...document.querySelectorAll(".hw-grid>[data-widget]")].map(e=>e.dataset.widget)');
      const cards=[];
      for(const id of widgets){
        const s='[data-widget="'+id+'"]';
        const r=await box(s,!island);
        assert.ok(Math.abs(r.w-r.h)<4&&r.w>100,s);
        cards.push(r);
      }
      if(island){
        if(!mobile){web.sendInputEvent({type:'mouseMove',x:width/2,y:32});await sleep(500);}
        const group=mobile?['.m-island','.m-island-ambient','.fx-shelf']:['.zenix-dynamic-island','.zenix-island-ambient','.assistant-corner-hitbox'];
        for(const s of group)cards.push(await box(s,false,s!=='.fx-shelf'));
        disjoint(cards);
      }
      console.log(cards.map(({x,y,w,h})=>[x,y,w,h].map(Math.round).join(',')).join(' '));
      if(process.env.FULL_CLICK_SHOTS)await fs.writeFile(path.join(process.cwd(),'.qa-view-'+width+mode+'.png'),(await web.capturePage()).resize({width:Math.min(width,770)}).toPNG());
      await click('.hw-toolbar [aria-label="插件配置"]');
      await see('.hw-config[open]');
      await click('.hw-config [data-action=open-workshop]');
      await see('.pw-dialog[open]');
      await box('.pw-display .pc-card');
      await click('[data-action=flip-card]');
      await see('.pw-display [data-flipped=true]');
      await click('.pw-panel [data-choice="pearl"]');
      await click('.pw-panel [data-choice="star_glint"]');
      await click('[data-action=apply-card]');
      await gone('.pw-dialog');
      await see('.hw-grid [data-widget=holo-card][data-finish=pearl]');
      await click('.hw-config [data-cfg-widget="top-track"] input');
      await choose('.hw-config [data-cfg-field="goal"]','90');
      await choose('.hw-config [data-cfg-field="theme"]','nebula');
      await click('.hw-config [aria-label="关闭配置"]');
      await gone('.hw-config');
      await wait('document.activeElement.matches(".hw-toolbar button") && !document.querySelector("[data-widget=top-track]") && document.querySelector("[data-widget=habits]").innerText.includes("90") && document.querySelector(".hw-host").dataset.themeId==="nebula"');
      await click('[data-widget=wrapped]');
      const ready=async i=>{
        await see('.hw-story[open][data-step="'+i+'"]');
        await gone('.hw-mask');
        await sleep(350);
        await box('.hw-stage '+['.hw-portal','h2','.hw-clock','.hw-vinyl','.hw-ranks','.hw-holo'][i],false,false);
        assert.ok(await js('(()=>{const e=document.querySelector(".hw-stage");return e.scrollHeight<=e.clientHeight+1&&e.scrollWidth<=e.clientWidth+1})()'),'stage clipping '+i);
      };
      for(let i=0;i<6;i++){
        await ready(i);
        if(i===0)assert.equal(await js('getComputedStyle(document.querySelector(".hw-story footer .hw-main")).color'),'rgb(9, 20, 38)');
        if(process.env.FULL_CLICK_SHOTS&&width===1280&&island&&(i===2||i===5))await fs.writeFile(path.join(process.cwd(),'.qa-view-story-'+i+'.png'),(await web.capturePage()).resize({width:770}).toPNG());
        if(i===3&&!mobile){
          await click('.hw-stage .hw-main');
          await wait('window.navigationFixture.plays[0]==="local-0"');
        }
        if(i<5)await click('.hw-story footer button');
      }
      await choose('.hw-finish select','obsidian');
      await click('.hw-finish button');
      await see('.hw-host[data-theme-id=obsidian]');
      if(!mobile){
        await click('.hw-finish + button');
        await wait('window.saved');
        const png=Buffer.from(await js('window.saved'),'base64');
        assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[1080,1920]);
      }
      await click('.hw-tabs button');await ready(4);
      await click('.hw-segments button:nth-child(2)');await ready(1);
      for(const [i,text] of [[3,'年度'],[2,'月音乐报告']]){
        await click('.hw-tabs button:nth-child('+i+')');await ready(0);
        assert.ok(await js(q('.hw-story h1')+'.innerText.includes("'+text+'")'));
      }
      await click('.hw-tabs button:last-child');
      await gone('.hw-story');
      await wait('document.activeElement.matches("[data-widget=wrapped]")');
      if(island){
        await click('[data-action=edit-layout]');
        const canvas=await box('.hw-canvas',false,false);
        assert.equal(canvas.w,width-(mobile?16:24));
        const tile='[data-free-widget=habits]';
        for(const x of [1,width-1]){
          const start=await box(tile);
          web.sendInputEvent({type:'mouseDown',x:start.cx,y:start.cy,button:'left',clickCount:1});
          await sleep(50);
          web.sendInputEvent({type:'mouseMove',x,y:start.cy,modifiers:['leftButtonDown']});
          await sleep(60);
          web.sendInputEvent({type:'mouseUp',x,y:start.cy,button:'left',clickCount:1});
          await sleep(110);
          const end=await box(tile);
          assert.ok(x===1?end.x<40:end.x+end.w>=width-18,JSON.stringify(end));
          if(width===1280&&x>1)assert.ok(end.x>1050);
        }
        await click('[data-action=grid-layout]');
        await see('.hw-grid');
      }
      if(!mobile){
        await click(island?'.assistant-corner-hitbox':'.zx-home-character button');
        await see('.assistant-conversation[data-open=true]');
        for(const type of ['mouseDown','mouseUp'])web.sendInputEvent({type,x:width-12,y:90,button:'left',clickCount:1});
        await see('.assistant-conversation[data-open=false]');
        if(island){
          const reveal=async()=>{web.sendInputEvent({type:'mouseMove',x:width/2,y:40});await sleep(550);};
          await reveal();await click('.zenix-dynamic-island [aria-label="搜索音乐"]');
          await see('.yz-search-layer');await sleep(300);await box('.yz-search-layer input');
          await key('Escape');await gone('.yz-search-layer');
          await reveal();await click('.island-title');await sleep(520);
          await click('.island-actions [aria-label="系统设置"]');
        }else{
          await box('.zenix-desktop-nav');await box('.zenix-desktop-dock');
          await click('.zx-home-hero .is-primary');
          await wait('window.navigationFixture.toggles===1');
          await click('.zenix-desktop-recent button');
          await wait('window.navigationFixture.plays.length===2');
          await click('[data-destination=settings]');
        }
        await see('#settings-tab-data');await sleep(400);
        await click('#settings-tab-data');await sleep(350);
        assert.equal(await js('!!document.querySelector("[data-setting=music-tools]")'),false,'legacy music-tools removed from settings');
        await key('Escape');await gone('.yz-settings-layer');
        await click('.hw-toolbar [aria-label="插件配置"]');
        await see('.hw-config[open]');await sleep(250);
        await click('.hw-config [data-action="open-stats"]');
        await see('.zenix-tools .tool-focused');await sleep(250);
        await click('.zenix-tools [aria-label="关闭音乐工具"]');await gone('.zenix-tools');
      }else if(!island){
        await box('.mobile-home-hero',true);
        await box('.home-collections button',true);
        const nav=[];
        for(const i of [1,2,3,4]){
          const s='.mobile-nav>button:nth-child('+i+')';
          const r=await box(s);
          assert.ok(r.w>=44&&r.h>=44);
          nav.push(r);
          if(i>1){await click(s);await see(s+'.selected');await sleep(500);}
        }
        disjoint(nav);
        await click('.mobile-header [aria-label="搜索歌曲"]');
        await see('.mobile-search input');await sleep(300);await box('.mobile-search input');
        await key('Escape');await gone('.mobile-search');
        await click('.mini-info',2);
        await see('.mobile-full-player');await sleep(700);
        for(let i=1;i<=5;i++)await box('.full-controls .transport button:nth-child('+i+')');
        await click('.full-controls .transport button:nth-child(3)');
        await click('.mobile-full-player>header>button:first-child');await gone('.mobile-full-player');
        await click('.mobile-mini [aria-label="当前播放列表"]');
        await see('.mobile-sheet');await sleep(400);
        await click('.sheet-close');await gone('.mobile-sheet');
      }
    }finally{
      assert.ok(!win.isVisible());
      win.destroy();
    }
  }
  app.whenReady().then(async()=>{
    require('electron').session.defaultSession.on('will-download',event=>event.preventDefault());
    const cases=[[356,164,'tray'],[980,700,'island'],[1280,800,'island'],[1280,800,'classic'],
      ...[ [320,660],[360,780],[390,844],[430,932] ].flatMap(size=>['island','classic'].map(mode=>[...size,mode]))];
    for(const spec of cases){
      if(process.env.QA_TARGET&&!spec.join('-').match(process.env.QA_TARGET))continue;
      try{await review(...spec);}catch(e){errors.push(spec+' '+e.stack);}
    }
    assert.deepEqual(errors,[]);
    console.log('FULL_CLICK_PASS');
    app.exit(0);
  }).catch(e=>{console.error(errors,e.stack);app.exit(1);});
}
