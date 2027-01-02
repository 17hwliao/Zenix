const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { EventEmitter } = require('node:events');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');

if (process.versions.electron) {
  const { app, BrowserWindow, ipcMain, protocol } = require('electron');
  protocol.registerSchemesAsPrivileged([{scheme:'yzqxy',privileges:{
    standard:true,secure:true,supportFetchAPI:true,stream:true,corsEnabled:true,
  }}]);
  const fail = error => { console.error(error.stack || error); app.exit(1); };
  process.on('uncaughtException', fail);
  process.on('unhandledRejection', fail);
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('mute-audio');
  app.commandLine.appendSwitch('force-device-scale-factor','1');
  app.commandLine.appendSwitch('disable-background-networking');
  app.setPath('userData', process.env.ZENIX_POPOVER_PROFILE);
  app.whenReady().then(async () => {
    const errors = [], received = [];
    const { AppearanceStore } = require('../electron/appearance.cjs');
    const store = new AppearanceStore(app.getPath('userData'));
    require('../electron/runtime/media-protocol.cjs').registerMediaProtocol({protocol,appearance:store});
    const win = new BrowserWindow({
      width:376, height:204, frame:false, show:false, skipTaskbar:true, transparent:true,
      webPreferences: {
        offscreen:true, sandbox:true, nodeIntegration:false, contextIsolation:true,
        preload:path.join(root,'electron/tray-popover-preload.cjs'),
      },
    });
    const wc = win.webContents;
    win.on('show', () => fail(Error('offscreen window became visible')));
    wc.on('console-message', (_, details) => {
      const info=typeof details==='object'?details:_;
      if (details===3 || info.level===3 || info.level==='error' || /Content Security Policy|Refused to/i.test(info.message)) errors.push(info.message || String(details));
    });
    wc.on('preload-error', (_, file, error) => errors.push(error.message));
    ipcMain.handle('tray-popover:action', (event, request) => {
      assert.equal(event.sender, wc);
      assert.equal(event.senderFrame, wc.mainFrame);
      received.push(request);
      return true;
    });
    await win.loadFile(path.join(root,'electron/tray-popover.html'));
    assert.ok(!win.isVisible() && wc.isOffscreen());
    const run = fn => wc.executeJavaScript('(' + fn.toString() + ')()');
    const state = { trackId:'1', title:'夜航 · ' + '无尽的银河'.repeat(10), artist:'演奏者'.repeat(15),
      playing:true, repeat:"all", shuffle:false, roamingActive:true, roamingPhase:"playing", volume:.7, position:42, duration:210, liked:true, desktopLyricsVisible:true,
      coverUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' };
    const send = async patch => {
      wc.send('tray-popover:state', { ...state, ...patch });
      await run(() => new Promise(resolve => requestAnimationFrame(() => resolve(true))));
    };
    const capture = async (width,height) => {
      for (let i=0;i<12;i++) {
        await run(()=>new Promise(resolve=>requestAnimationFrame(()=>resolve(true))));
        try {
          const shot=await wc.capturePage();
          if (!shot.isEmpty() && shot.getSize().width===width && shot.getSize().height===height) return shot;
        } catch (error) {
          if (!error.message.includes('UnknownVizError')) throw error;
        }
      }
      throw Error('no frame at '+width+'x'+height);
    };
    const geometry = () => run(() => {
      const result = { viewport:[innerWidth,innerHeight], scroll:[document.body.scrollWidth,document.body.scrollHeight],
        title:document.querySelector('#title').textContent, artist:document.querySelector('#artist').textContent,
        time:document.querySelector('#elapsed').textContent, elements:{} };
      for (const node of document.querySelectorAll('button,input,#title,#artist,#badge,.cover,#elapsed,#duration,#bgName,.bg-field b,.bg-field span,.bg-fits>span')) {
        if (node.closest("[hidden]")) continue;
        const { x, y, width:w, height:h } = node.getBoundingClientRect();
        const cx = x + w/2, cy = y + h/2;
        const key=node.dataset.bgFit ? node.dataset.bgFit+'-fit' : node.dataset.action || node.id ||
          (node.matches('.cover')?'cover':node.textContent);
        if (key in result.elements) throw Error('duplicate '+key);
        result.elements[key] = { disabled:!!node.disabled,
          x,y,w,h, hit:node.contains(document.elementFromPoint(cx,cy)),
        };
      }
      return result;
    });
    wc.debugger.attach('1.3');
    const cdp = (name, args) => wc.debugger.sendCommand(name, args);
    await cdp('Emulation.setEmulatedMedia', {features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    await send({});
    assert.deepEqual(await run(() => {
      const main = document.querySelector('main');
      main.classList.add('appear');
      document.querySelector('#play').focus();
      return [getComputedStyle(main).animationName, document.activeElement.id,
        document.querySelector('#like').ariaPressed,document.querySelector('#lyrics').ariaPressed,
        document.querySelector('#art').naturalWidth,typeof window.require];
    }), ['none','play','true','true',1,'undefined']);
    const checkGeometry=(g,width,height)=>{
      assert.deepEqual(g.viewport,[width,height]);
      assert.deepEqual(g.scroll,g.viewport);
      assert.equal(g.title,state.title);
      assert.equal(g.artist,state.artist);
      assert.equal(g.time,'0:42');
      const rects = g.elements;
      const checked = [];
      for (const [key,r] of Object.entries(rects)) {
        assert.ok(r.hit && r.w>0 && r.h>0 && r.x>=0 && r.y>=0 && r.x+r.w<=width && r.y+r.h<=height,
          key+' '+JSON.stringify(r));
        for (const other of checked) assert.ok(r.x+r.w<=other.x || other.x+other.w<=r.x ||
          r.y+r.h<=other.y || other.y+other.h<=r.y, 'overlap '+key+' at '+width);
        checked.push(r);
      }
      return rects;
    };
    let rects;
    const press = async (key, fraction=.5) => {
      const {x,y,w,h} = rects[key];
      const at = {x:x+w*fraction, y:y+h/2, button:'left', clickCount:1};
      await cdp('Input.dispatchMouseEvent',{...at,type:'mousePressed',buttons:1});
      return async () => {
        await cdp('Input.dispatchMouseEvent',{...at,type:'mouseReleased',buttons:0});
        await run(() => new Promise(resolve => setTimeout(resolve, 15)));
      };
    };
    for (const width of [430,390,360,320,376]) {
      win.setSize(width,204);
      await send({bgPanelOpen:false,trayBackground:null});
      const g = await geometry();
      rects = checkGeometry(g,width,204);
      assert.equal(rects.cover.w,54);
      assert.equal(rects.cover.h,54);
      assert.deepEqual(await run(() => ['badge','roam','mode','lyrics'].map(id => {
        const el=document.getElementById(id);
        return el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight;
      })),[true,true,true,true]);
      for(const type of ['cycle-play-mode','toggle-roaming']){
        await (await press(type))();
        assert.deepEqual(received.pop(), {type});
      }
      await (await press('play-pause'))();
      assert.deepEqual(received.pop(),{type:'play-pause'});
      const shot = await capture(width,204);
      assert.ok(!shot.isEmpty());
      console.log('geometry', width, JSON.stringify(rects['play-pause']), 'rects', Object.keys(rects).length);
      if (width===376 && process.env.ZENIX_TRAY_CAPTURE) console.log('PNG='+shot.toPNG().toString('base64'));
    }
    const media = await run(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 240;
      canvas.height = 120;
      const ctx = canvas.getContext('2d');
      const gradient = ctx.createLinearGradient(0,0,240,120);
      gradient.addColorStop(0,'#0369b0');
      gradient.addColorStop(.5,'#ad51ac');
      gradient.addColorStop(1,'#ffc07f');
      ctx.fillStyle=gradient;
      ctx.fillRect(0,0,240,120);
      const image=canvas.toDataURL().split(',')[1];
      const stream=canvas.captureStream(20);
      const recorder=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8'});
      const chunks=[];
      recorder.ondataavailable=e=>chunks.push(e.data);
      const stopped=new Promise(resolve=>{recorder.onstop=resolve;});
      recorder.start();
      for(let i=0;i<12;i++) {
        ctx.fillStyle='#24c3a2';
        ctx.fillRect(0,0,10+i*12,120);
        await new Promise(resolve=>setTimeout(resolve,55));
      }
      recorder.stop();
      await stopped;
      stream.getTracks().forEach(track=>track.stop());
      return {image,video:btoa(String.fromCharCode(...new Uint8Array(await new Blob(chunks).arrayBuffer())))};
    });
    const motion = value => cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value}]});
    const waitFor = async fn => {
      for (let i=0;i<80;i++) {
        if (await run(fn)) return;
        await new Promise(resolve=>setTimeout(resolve,40));
      }
      throw Error(String(fn)+' '+JSON.stringify([errors,await run(()=>[document.hidden,bgVideo.paused,bgVideo.readyState,bgVideo.error?.message,bgName.textContent])]));
    };
    const escape = async () => {
      for (const type of ['keyDown','keyUp']) await cdp('Input.dispatchKeyEvent',{type,key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
      await run(()=>new Promise(resolve=>setTimeout(resolve,20)));
    };
    await (await press('toggle-bg-panel'))();
    assert.deepEqual(received.pop(),{type:'toggle-bg-panel'});
    win.setSize(376,356);
    await send({bgPanelOpen:true,trayBackground:null});
    rects=(await geometry()).elements;
    assert.deepEqual(await run(()=>[bgReset.disabled,bgClear.disabled,bgZoom.disabled,bgUpload.disabled]),[true,true,true,false]);
    await (await press('choose-bg'))();
    assert.deepEqual(received.pop(),{type:'choose-bg'});
    for (const kind of ['image','video']) {
      const file=path.join(app.getPath('userData'),kind==='image'?'sky.png':'sea.webm');
      fs.writeFileSync(file,Buffer.from(media[kind],'base64'));
      let bg=await store.importTrayMedia(file,{name:'很长的背景文件名'.repeat(8)+path.extname(file)});
      const expanded=()=>send({bgPanelOpen:true,trayBackground:bg});
      await motion('no-preference');
      await expanded();
      if (kind==='image') {
        await waitFor(()=>bgImage.naturalWidth===240 && !bgImage.hidden && bgVideo.hidden);
      } else {
        await waitFor(()=>bgVideo.videoWidth===240 && !bgVideo.hidden && bgImage.hidden && !bgVideo.paused && bgVideo.currentTime>0);
        const loaded=await run(()=>bgVideo.currentSrc);
        await send({trackId:'next-song',bgPanelOpen:true,trayBackground:bg});
        assert.deepEqual(await run(()=>[bgVideo.currentSrc,bgVideo.paused,bgVideo.readyState>=2]),[loaded,false,true]);
        assert.deepEqual(await run(()=>[bgVideo.muted,bgVideo.loop,bgVideo.playsInline]),[true,true,true]);
        await motion('reduce');
        await waitFor(()=>matchMedia('(prefers-reduced-motion: reduce)').matches && bgVideo.paused);
        await motion('no-preference');
        await waitFor(()=>!bgVideo.paused);
        wc.send('tray-popover:hidden');
        await waitFor(()=>bgVideo.paused);
        await expanded();
        await waitFor(()=>!bgVideo.paused);
        console.log('video: decoded VP8, reduced motion and hidden pause/resume OK');
      }
      for (const width of [430,390,360,320,376]) {
        win.setSize(width,356);
        await expanded();
        const g=await geometry();
        rects=checkGeometry(g,width,356);
        for (const key of ['choose-bg','bgReset','clear-bg','cover-fit','contain-fit','fill-fit','bgZoom','bgOpacity','bgPosX','bgPosY']) {
          assert.ok(rects[key]?.hit && !rects[key].disabled,key);
        }
        assert.deepEqual(await run(()=>{
          const el=bgVideo.hidden?bgImage:bgVideo;
          const rect=el.getBoundingClientRect();
          return [bgName.textContent,bgPanel.hidden,bgLayer.hidden,getComputedStyle(el).objectFit,
            rect.width,rect.height,bgScrim.offsetWidth,bgScrim.offsetHeight];
        }),[bg.name,false,false,'cover',width-2,354,width-2,354]);
        const shot=await capture(width,356);
        assert.ok(!shot.isEmpty());
        console.log('expanded',kind,width,'rects',Object.keys(rects).length,'zoom',JSON.stringify(rects.bgZoom));
        if (width===(kind==='image'?320:376) && process.env.ZENIX_TRAY_CAPTURE) console.log('PNG='+shot.toPNG().toString('base64'));
      }
      const config=async (key,value)=>{
        const request=received.pop();
        assert.equal(request?.type,'update-bg-config');
        assert.equal(request.value[key],value);
        bg=await store.updateTrayBackgroundConfig(request.value);
        await expanded();
      };
      for (const fit of ['contain','fill']) {
        await (await press(fit+'-fit'))();
        assert.deepEqual(await run(()=>[bgLayer.style.getPropertyValue('--bg-fit'),getComputedStyle(bgVideo.hidden?bgImage:bgVideo).objectFit]),[fit,fit]);
        await config('fit',fit);
      }
      for (const [id,key,scale] of [['bgZoom','zoom',1],['bgPosX','x',100],['bgPosY','y',100],['bgOpacity','opacity',1]]) {
        const start=received.length;
        const release=await press(id,.29);
        const {x,y,w,h}=rects[id];
        await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,x:x+w*.67,y:y+h/2});
        await expanded();
        const [actual,css,text]=await wc.executeJavaScript('['+id+'.valueAsNumber,bgLayer.style.getPropertyValue("--bg-'+key+'"),'+id+'Val.textContent]');
        assert.notEqual(actual,bg[key]);
        assert.equal(css,String(actual)+(scale===100?'%':''));
        assert.equal(text,Math.round(actual*100/scale)+'%');
        assert.equal(received.length,start);
        await release();
        await config(key,actual);
      }
      await (await press('bgReset'))();
      assert.deepEqual(received.at(-1)?.value,{fit:'cover',zoom:1,x:50,y:50,opacity:.78});
      await config('fit','cover');
    }
    await (await press('clear-bg'))();
    assert.deepEqual(received.pop(),{type:'clear-bg'});
    await send({bgPanelOpen:true,trayBackground:null});
    assert.deepEqual(await run(()=>[bgLayer.hidden,bgVideo.paused,bgVideo.hasAttribute('src')]),[true,true,false]);
    // Chromium retains the last currentSrc string even after the resource is emptied.
    const released=await run(()=>[bgVideo.networkState,bgVideo.readyState,bgVideo.buffered.length,bgVideo.videoWidth,bgVideo.currentSrc]);
    console.log('video release',JSON.stringify(released));
    assert.deepEqual(released.slice(0,4),[0,0,0,0]);
    const broken={kind:'image',name:'损坏的图片',url:'data:image/png;base64,QQ=='};
    for (let i=0;i<2;i++) {
      await send({bgPanelOpen:true,trayBackground:broken});
      await waitFor(()=>bgLayer.hidden && !document.querySelector('main').classList.contains('has-bg') && bgName.textContent.includes('失败'));
      wc.send('tray-popover:hidden');
    }
    await send({bgPanelOpen:true,trayBackground:null});
    await run(()=>bgUpload.focus());
    await escape();
    assert.deepEqual(received.pop(),{type:'toggle-bg-panel',value:false});
    win.setSize(376,204);
    await send({bgPanelOpen:false,trayBackground:null});
    rects=checkGeometry(await geometry(),376,204);
    assert.equal(await run(()=>document.activeElement.id),'bgBtn');
    await escape();
    assert.deepEqual(received.pop(),{type:'hide'});
    assert.deepEqual(received,[]);
    await motion('reduce');
    await waitFor(()=>matchMedia('(prefers-reduced-motion: reduce)').matches);
    const icons=new Set();
    for (const [repeat,shuffle,mode] of [['all',false,'列表循环'],['one',false,'单曲循环'],['all',true,'随机播放'],['off',false,'顺序播放']]) {
      await send({repeat,shuffle});
      const ui=await run(()=>[document.querySelector('#mode').ariaLabel,document.querySelector('#modeIcon').getAttribute('d'),
        document.querySelector('#badge').textContent,document.querySelector('#roam').ariaPressed,
        getComputedStyle(document.querySelector('#roam')).animationName]);
      assert.equal(ui[0],'切换播放模式，当前'+mode);
      icons.add(ui[1]);
      assert.deepEqual(ui.slice(2),['漫游中 · '+mode,'true','none']);
    }
    assert.equal(icons.size,4);
    await send({roamingActive:false,desktopLyricsVisible:false});
    assert.deepEqual(await run(()=>[document.querySelector('#badge').textContent,document.querySelector('#roam').ariaPressed,
      document.querySelector('#lyrics').ariaPressed]),['列表循环','false','false']);
    await run(()=>document.querySelector('#roam').focus());
    for(const type of ['keyDown','keyUp'])await cdp('Input.dispatchKeyEvent',{type,key:' ',code:'Space',windowsVirtualKeyCode:32});
    await run(()=>new Promise(resolve=>setTimeout(resolve,20)));
    assert.deepEqual(received.pop(),{type:'toggle-roaming'});
    for (const key of ['previous','next','toggle-like','lyrics','mute','open-app','hide']) {
      await (await press(key))();
      assert.deepEqual(received.pop(),key==='mute'?{type:'volume',value:0}:{type:key});
    }
    for (const key of ['seek','volume']) {
      const release = await press(key, .45);
      const values = () => run(() => [document.querySelector('#seek').value, document.querySelector('#volume').value]);
      const before = await values();
      await send({position:1,volume:.01});
      assert.equal((await values())[key==='seek'?0:1],before[key==='seek'?0:1]);
      await release();
      const event = received.pop();
      assert.equal(event?.type,key);
      assert.ok(Math.abs(event.value/(key==='seek'?state.duration:1)-.45)<.06);
    }
    const {coverUrl, ...progress} = state;
    wc.send('tray-popover:state', progress);
    await run(() => new Promise(resolve => requestAnimationFrame(() => resolve(true))));
    assert.equal(await run(() => document.querySelector('#art').hidden),false);
    await send({trackId:'',title:'',artist:'',coverUrl:'javascript:alert(1)',duration:0,liked:false,playing:false});
    assert.deepEqual(await run(() => [document.querySelector('#art').hidden,document.querySelector('#like').disabled,
      document.querySelector('#seek').disabled,document.querySelector('#play').ariaLabel]), [true,true,true,'播放']);
    await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
    await run(() => new Promise(resolve => setTimeout(resolve,20)));
    assert.deepEqual(received,[{type:'hide'}]);
    assert.deepEqual(errors,[]);
    console.log('consoleErrors', JSON.stringify(errors));
    assert.equal(win.isVisible(),false);
    wc.debugger.detach();
    win.destroy();
    console.log('offscreen-ok');
    app.exit(0);
  }).catch(fail);
} else {
  const test = require('node:test');
  const { TrayPopover, computePopoverBounds: bounds, isCursorInHoverZone, safeCover } = require('../electron/tray-popover.cjs');
  const { DesktopTray } = require('../electron/runtime/desktop-tray.cjs');
  test('electron-builder.yml packages electron/tray-popover.html and file exists', () => {
    const builderYml = fs.readFileSync(path.join(root, 'electron-builder.yml'), 'utf8');
    assert.match(builderYml, /^\s*-\s*electron\/tray-popover\.html\s*$/m);
    const html = fs.readFileSync(path.join(root,'electron/tray-popover.html'),'utf8').replace(/\r\n/g,'\n');
    const style = html.match(/<style>([\s\S]*?)<\/style>/)[1];
    const hash = require('node:crypto').createHash('sha256').update(style,'utf8').digest('base64');
    assert.ok(html.includes("script-src 'none'; style-src 'self' 'sha256-"+hash+"'"));
    assert.ok(!html.includes('unsafe-inline'));
  });
  test('tray bounds use DIP, work area edges, negative origins and corner clamping', () => {
    const area = {x:-1600,y:40,width:1600,height:900};
    const at = (x,y) => bounds({x,y,width:24,height:24},area);
    const check = (actual,x,y) => assert.deepEqual(actual,{x,y,width:376,height:204});
    check(at(-900,952),-1076,726);
    check(at(-900,10),-1076,50);
    check(at(-1630,400),-1590,310);
    check(at(5,400),-386,310);
    check(at(-24,940),-384,726);
    check(at(-1600,10),-1592,50);
    check(at(6,905),-386,728);
    check(at(-900,913),-1076,699);
  });
  test('hover zone covers padded endpoints and only the connecting gap on each taskbar edge', () => {
    const bar = {x:-400,y:600,width:356,height:164};
    const icon = {x:-80,y:810,width:24,height:24};
    const hit = (x,y,pad) => isCursorInHoverZone({x,y},icon,bar,pad);
    assert.ok(hit(-80,820) && hit(-92,846) && hit(-400,600) && hit(-412,588));
    assert.ok(hit(-390,790,0) && hit(-32,790));
    assert.ok(!hit(-31,790) && !hit(-413,790) && !hit(-390,830) && !hit(-80,847));
    assert.ok(isCursorInHoverZone({x:-150,y:580},{...icon,y:540},bar,0));
    for (const [x,mid] of [[-470,-423],[0,-20]]) {
      assert.ok(isCursorInHoverZone({x:mid,y:620},{...icon,x,y:720},bar,0));
      assert.ok(!isCursorInHoverZone({x:mid,y:599},{...icon,x,y:720},bar,0));
    }
    assert.equal(isCursorInHoverZone(null,icon,bar),false);
    assert.equal(isCursorInHoverZone({x:-390,y:790},null,bar),false);
  });
  function trayFixture(t) {
    const clock = t.mock.timers;
    clock.enable({apis:['Date','setTimeout','setInterval'],now:1000});
    const app = new EventEmitter(), calls = [];
    const workArea = {x:0,y:0,width:1280,height:900};
    const screen = {
      cursor:{x:762,y:912}, reads:0,
      getCursorScreenPoint() { this.reads++; return this.cursor; },
      getDisplayMatching:()=>({workArea}), getDisplayNearestPoint:()=>({workArea}),
    };
    class Tray extends EventEmitter {
      rect = {x:750,y:900,width:24,height:24};
      tips = [];
      setToolTip(value) { this.tips.push(value); }
      setContextMenu(menu) { this.menu = menu; }
      getBounds() { return this.rect; }
      destroy() { this.destroyed = true; }
    }
    class FakeWindow extends EventEmitter {
      constructor(opts) {
        super();
        assert.equal(opts.show,false);
        assert.ok(opts.skipTaskbar && opts.webPreferences.sandbox && opts.webPreferences.contextIsolation && !opts.webPreferences.nodeIntegration);
        this.focusCalls = 0;
        this.presentations = [];
        this.boundsCalls = 0;
        this.alwaysOnTopArgs = [];
        this.workspaceArgs = [];
        this.destroyed = false;
        this.webContents = Object.assign(new EventEmitter(),{
          mainFrame:{}, setWindowOpenHandler:fn=>{this.policy=fn;}, send:(channel,value)=>{this.last=value;},
        });
      }
      async loadFile() {}
      setBounds(rect) { this.boundsCalls++; this.rect=rect; }
      setAlwaysOnTop(...args) { this.alwaysOnTopArgs.push(args); }
      setVisibleOnAllWorkspaces(...args) { this.workspaceArgs.push(args); }
      focus() { this.focusCalls++; }
      isDestroyed() { return this.destroyed; }
      show() { this.presentations.push('show'); this.visible=true; }
      showInactive() { this.presentations.push('inactive'); this.visible=true; }
      hide() { this.visible=false; }
      destroy() { this.destroyed=true; this.emit('closed'); }
    }
    const Menu = {buildFromTemplate:items=>Object.assign(new EventEmitter(),{find:fn=>items.find(fn)})};
    const desktop = new DesktopTray({app,Tray,Menu,BrowserWindow:FakeWindow,screen,
      show:()=>calls.push('open'),broadcast:(...args)=>calls.push(args),command:value=>calls.push(value)});
    const {tray,trayPopover:p} = desktop;
    t.after(()=>{ if (!tray.destroyed) app.emit('will-quit'); });
    const move = (point=screen.cursor) => tray.emit('mouse-move',{},point);
    const load = () => p.window.webContents.emit('did-finish-load');
    return {app,calls,desktop,tray,p,clock,screen,move,load};
  }
  test('tray imports persist independently, serialize mixed edits and serve only current media ranges', async t => {
    const { AppearanceStore } = require('../electron/appearance.cjs');
    const { registerMediaProtocol } = require('../electron/runtime/media-protocol.cjs');
    const dir = fs.mkdtempSync(path.join(root, '.tray-test-'));
    t.after(() => fs.rmSync(dir, {recursive:true,force:true,maxRetries:5}));
    const image = path.join(dir, '图.png'), video = path.join(dir, '景.webm');
    fs.writeFileSync(image, 'picture');
    fs.writeFileSync(video, '0123456789');
    const store = new AppearanceStore(dir);
    assert.equal(await store.updateTrayBackgroundConfig({x:5}),null);
    const main = await store.importMedia(image,{name:'壁纸',extension:'.png'});
    const picture = await store.importTrayMedia(image);
    assert.match(picture.url,/^yzqxy:\/\/tray-background\/tray-background-[\da-f-]{36}\.png\?v=\d+$/);
    assert.equal(picture.kind,'image');
    const old = store.trayBackgroundPath(store.settings.trayBackground.fileName);
    assert.equal(fs.readFileSync(old,'utf8'),'picture');
    assert.equal(store.backgroundPath(store.settings.trayBackground.fileName),null);
    assert.equal(store.trayBackgroundPath(store.settings.background.fileName),null);
    const config = ({fit,zoom,x,y,opacity}) => [fit,zoom,x,y,opacity];
    assert.deepEqual(config(picture),['cover',1,50,50,.78]);
    assert.deepEqual(config(await store.updateTrayBackgroundConfig({fit:'fill',zoom:9,x:-1,y:222,opacity:-1})),['fill',2.5,0,100,.2]);
    assert.deepEqual(config(await store.updateTrayBackgroundConfig({fit:'bad',zoom:-1,x:123,y:-4,opacity:4})),['fill',.5,100,0,1]);
    await Promise.all([store.updateTrayBackgroundConfig({fit:'contain',x:7}),store.complete(),store.updateTrayBackgroundConfig({zoom:1.35})]);
    const movie = await store.importTrayMedia(video);
    assert.equal(movie.kind,'video');
    assert.deepEqual(config(movie),['contain',1.35,7,0,1]);
    assert.equal(fs.existsSync(old),false);
    assert.deepEqual(await store.snapshot(),main);
    const restored = new AppearanceStore(dir);
    assert.deepEqual(await restored.load(),main);
    assert.deepEqual(await restored.traySnapshot(),movie);
    let serve;
    registerMediaProtocol({protocol:{handle:(scheme,fn)=>{assert.equal(scheme,'yzqxy');serve=fn;}},appearance:restored});
    const range = (url,range='bytes=2-5') => serve(new Request(url,{headers:{range}}));
    const res = await range(movie.url);
    assert.equal(res.status,206);
    assert.equal(res.headers.get('content-type'),'video/webm');
    assert.equal(res.headers.get('cache-control'),'no-store');
    assert.equal((await range(movie.url,'bytes=-')).status,416);
    const tail=await range(movie.url,'bytes=-3');
    assert.equal(tail.status,206);
    assert.equal(await tail.text(),'789');
    assert.equal(res.headers.get('content-range'),'bytes 2-5/10');
    assert.equal(await res.text(),'2345');
    assert.equal((await range(movie.url,'bytes=10-')).status,416);
    assert.equal((await range(picture.url)).status,404);
    assert.equal((await range(movie.url.replace(/\/tray-background-[^?]+/,'/%ZZ'))).status,404);
    await restored.clear();
    assert.deepEqual(await restored.traySnapshot(),movie);
    const newMain = await restored.importMedia(image,{name:'另一张',extension:'.png'});
    assert.deepEqual(await restored.traySnapshot(),movie);
    await restored.save({completed:true,background:restored.settings.background},true);
    assert.deepEqual(await restored.traySnapshot(),movie);
    const moviePath = restored.trayBackgroundPath(restored.settings.trayBackground.fileName);
    await restored.clearTrayBackground();
    assert.equal(fs.existsSync(moviePath),false);
    assert.equal((await range(movie.url)).status,404);
    assert.deepEqual(await store.load(),newMain);
    assert.equal(await store.traySnapshot(),null);
    fs.writeFileSync(store.settingsPath,JSON.stringify({...store.settings,trayBackground:store.settings.background}));
    await store.load();
    assert.equal(await store.traySnapshot(),null);
    await store.clearTrayBackground();
    assert.deepEqual(await store.snapshot(),newMain);
    await assert.rejects(store.importTrayMedia(store.settingsPath),/请选择/);
    fs.writeFileSync(video,'');
    await assert.rejects(store.importTrayMedia(video),/无法读取/);
  });
  test('tray media rejects remote, traversal and active content before URL normalization', () => {
    const { safeTrayMediaUrl,normalizeTrayBackground } = require('../electron/tray-popover.cjs');
    for (const bad of ['javascript:alert(1)','https://example.org/a.png','data:text/html,test','data:image/svg+xml;base64,AA==',
      'file://remote/a.png','file:////remote/a.png','file:///C:/a/../b.jpg','file:///C:/a/%2e%2E/b.jpg',
      'file:///C:/a%5c..%5cb.png','yzqxy://tray-background/..','yzqxy://tray-background/../a.jpg',
      'yzqxy://background/a.jpg','yzqxy://tray-background/%2e%2e/a.png','yzqxy://tray-background/a.png?v=no']) {
      assert.equal(safeTrayMediaUrl(bad),'',bad);
      assert.equal(normalizeTrayBackground({kind:'image',url:bad}),null);
    }
    for (const url of ['file:///C:/a.mp4','yzqxy://tray-background/abc.webm?v=4','data:image/png;base64,AA==']) {
      assert.equal(safeTrayMediaUrl(url),url);
    }
    assert.equal(safeTrayMediaUrl('data:image/png;base64,AA==','video'),'');
    assert.deepEqual(normalizeTrayBackground({kind:'video',url:'file:///C:/a.mp4',zoom:9,x:-5,y:120,opacity:0,fit:'bad'}),
      {kind:'video',url:'file:///C:/a.mp4',name:'托盘背景',fit:'cover',zoom:2.5,x:0,y:100,opacity:.2});
  });
  test('panel anchors, picker blur lock, cancellation and playback ticks preserve the latest tray selection', async t => {
    const {p,desktop,tray,clock,load,screen} = trayFixture(t);
    const image = {kind:'image',url:'yzqxy://tray-background/a.png'};
    let finish, cleared = 0;
    p.appearance = {
      chooseTrayBackground: owner => { assert.equal(owner,p.window); return new Promise(resolve => { finish=resolve; }); },
      updateTrayBackgroundConfig: async value => ({...image,...value}),
      clearTrayBackground: async () => {cleared++;},
    };
    p.setTrayBackground({kind:'video',url:'file:///C:/original.mp4'});
    tray.emit('click');
    load();
    const win=p.window, sender=win.webContents;
    const act=(type,value)=>p.action({sender,senderFrame:sender.mainFrame},{type,value});
    assert.equal(win.rect.height,204);
    act('toggle-bg-panel');
    assert.deepEqual(win.rect,{x:574,y:534,width:376,height:356});
    assert.equal(win.last.bgPanelOpen,true);
    act('toggle-bg-panel',false);
    assert.equal(win.rect.height,204);
    p.hide();
    tray.menu.find(item=>item.label==='自定义托盘背景…').click();
    assert.ok(win.visible && win.last.bgPanelOpen);
    const pick=act('choose-bg');
    await Promise.resolve();
    clock.tick(500);
    win.emit('blur');
    assert.ok(p.pickingFile && win.visible);
    assert.equal(act('choose-bg'),false);
    finish(image);
    assert.equal(await pick,true);
    assert.ok(!p.pickingFile && win.visible);
    await act('update-bg-config',{zoom:1.5});
    desktop.update({position:2});
    assert.equal(win.last.trayBackground.url,image.url);
    assert.equal(win.last.trayBackground.zoom,1.5);
    p.appearance.chooseTrayBackground = async () => null;
    assert.equal(await act('choose-bg'),false);
    assert.equal(win.last.trayBackground.zoom,1.5);
    p.appearance.chooseTrayBackground = async () => {throw Error('picker failed');};
    await assert.rejects(act('choose-bg'),/picker failed/);
    assert.ok(!p.pickingFile && win.visible);
    await act('clear-bg');
    desktop.update({position:3});
    assert.equal(cleared,1);
    assert.equal(win.last.trayBackground,null);
    screen.getDisplayMatching=()=>({workArea:{x:-336,y:10,width:336,height:340}});
    p.openBackgroundSettings({x:-24,y:350,width:24,height:24});
    assert.deepEqual(win.rect,{x:-328,y:18,width:320,height:324});
    clock.tick(350);
    win.emit('blur');
    assert.ok(!win.visible && !p.bgPanelOpen);
  });
  test('stale picker cannot pin a fresh hover or unlock another picker', async t => {
    const {p,clock,move,load,tray}=trayFixture(t);
    const pending=[];
    p.appearance={chooseTrayBackground:()=>new Promise(resolve=>pending.push(resolve))};
    const act=type=>p.action({sender:p.window.webContents,senderFrame:p.window.webContents.mainFrame},{type});
    move();load();clock.tick(500);
    act('toggle-bg-panel');
    p.window.emit('blur');
    assert.ok(p.open && p.bgPanelOpen && !p.hoverWatchTimer);
    const first=act('choose-bg');
    await Promise.resolve();
    p.hide();move();clock.tick(65);
    assert.equal(p.openMode,'hover');
    pending.shift()(null);
    assert.equal(await first,false);
    assert.equal(p.openMode,'hover');
    assert.equal(p.bgPanelOpen,false);
    act('toggle-bg-panel');
    const second=act('choose-bg');
    await Promise.resolve();
    p.window.destroy();
    p.openBackgroundSettings(tray.rect);load();
    const third=act('choose-bg');
    await Promise.resolve();
    pending.shift()({kind:'image',url:'file:///C:/old.png'});
    assert.equal(await second,false);
    assert.ok(p.pickingFile && p.bgPanelOpen && !p.trayBackground);
    pending.shift()(null);
    await third;
    assert.ok(!p.pickingFile && p.open);
  });
  test('mouse-move prewarms once, ignores flybys and shows inactive at 65ms despite repeated events', t => {
    const {tray,p,clock,screen,move,load} = trayFixture(t);
    move();
    const win = p.window;
    load();
    clock.tick(64);
    assert.deepEqual(win.presentations,[]);
    screen.cursor = {x:729,y:912};
    clock.tick(1);
    assert.deepEqual(win.presentations,[]);
    assert.equal(p.hoverWatchTimer,null);
    screen.cursor = {x:762,y:912};
    move();
    clock.tick(64);
    move();
    assert.equal(p.open,false);
    clock.tick(1);
    assert.equal(p.openMode,'hover');
    assert.equal(p.hoverTimer,null);
    assert.deepEqual(win.presentations,['inactive']);
    assert.deepEqual(win.alwaysOnTopArgs.at(-1),[true,'pop-up-menu']);
    assert.equal(win.focusCalls,0);
    assert.ok(p.hoverWatchTimer);
    tray.rect.x += 16;
    move();
    assert.equal(p.trayRect.x,766);
    assert.equal(win.boundsCalls,1);
    tray.rect.x++;
    move();
    assert.equal(win.boundsCalls,2);
    assert.equal(win.rect.x,591);
    assert.deepEqual(win.presentations,['inactive']);
  });
  test('crossing the 10px gap, operating controls and re-entering reset the hover leave delay', t => {
    const {p,clock,screen,move,load} = trayFixture(t);
    move();
    load();
    clock.tick(65);
    const win = p.window;
    const outside = {x:20,y:20};
    for (const point of [{x:600,y:895},{x:650,y:800}]) {
      screen.cursor = point;
      clock.tick(480);
      win.emit('blur');
      assert.ok(win.visible);
      assert.equal(p.outsideSince,null);
      assert.equal(win.focusCalls,0);
    }
    screen.cursor = outside;
    clock.tick(80);
    assert.equal(p.outsideSince,Date.now());
    clock.tick(240);
    assert.ok(win.visible);
    screen.cursor = {x:660,y:800};
    clock.tick(80);
    assert.equal(p.outsideSince,null);
    screen.cursor = outside;
    clock.tick(80);
    clock.tick(259);
    assert.ok(win.visible);
    clock.tick(61); // first 80ms poll at or beyond 260ms
    assert.equal(win.visible,false);
    assert.equal(p.hoverWatchTimer,null);
    assert.equal(p.outsideSince,null);
    const reads = screen.reads;
    clock.tick(800);
    assert.equal(screen.reads,reads);
  });
  test('click pins a hover, second click closes, menu and double-click cancel hover', t => {
    const {p,clock,screen,move,load,tray,calls} = trayFixture(t);
    move();
    load();
    clock.tick(65);
    const win = p.window;
    tray.emit('click');
    assert.equal(p.openMode,'click');
    assert.deepEqual(win.presentations,['inactive','show']);
    assert.equal(win.focusCalls,1);
    assert.equal(p.hoverWatchTimer,null);
    screen.cursor = {x:30,y:30};
    clock.tick(800);
    assert.ok(win.visible);
    tray.emit('click');
    assert.equal(win.visible,false);
    screen.cursor = {x:762,y:912};
    for (const action of ['right-click','menu-will-show','double-click']) {
      move();
      clock.tick(65);
      assert.equal(p.openMode,'hover');
      if (action === 'menu-will-show') {
        tray.menu.emit(action);
        move();
        clock.tick(100);
        assert.equal(p.hoverTimer,null);
        tray.menu.emit('menu-will-close');
      } else tray.emit(action);
      assert.equal(win.visible,false);
      assert.equal(p.hoverWatchTimer,null);
    }
    assert.deepEqual(calls,['open']);
    move();
    tray.emit('right-click');
    clock.tick(100);
    assert.equal(win.visible,false);
  });
  test('overflow prefers event position, opens above the icon and closes immediately on outside blur', t => {
    const {p,clock,screen,move,load,tray} = trayFixture(t);
    tray.rect = {x:0,y:0,width:0,height:0};
    const point = {x:1220,y:780};
    move(point);
    load();
    assert.deepEqual(p.trayRect,{x:1204,y:764,width:32,height:32});
    screen.cursor = point;
    clock.tick(65);
    assert.deepEqual(p.window.rect,{x:896,y:550,width:376,height:204});
    screen.cursor = {x:0,y:0};
    p.window.emit('blur');
    assert.equal(p.open,false);
    assert.equal(p.window.focusCalls,0);
    assert.equal(p.hoverWatchTimer,null);
  });
  test('late load and disposal cannot resurrect stale hover requests', t => {
    const {p,clock,screen,move,load,tray,app} = trayFixture(t);
    tray.emit('mouse-enter',{},screen.cursor);
    clock.tick(65);
    const win = p.window;
    assert.equal(p.openMode,'hover');
    screen.cursor = {x:0,y:0};
    load();
    assert.deepEqual(win.presentations,[]);
    assert.equal(p.hoverWatchTimer,null);
    screen.cursor = {x:762,y:912};
    move();
    clock.tick(65);
    assert.ok(win.visible);
    win.destroy();
    assert.equal(p.hoverWatchTimer,null);
    move();
    app.emit('will-quit');
    clock.tick(100);
    assert.equal(p.hoverTimer,null);
    assert.equal(p.window,null);
  });
  test('native tooltips remain empty with a popover and retain track info without BrowserWindow', t => {
    const {desktop,tray} = trayFixture(t);
    desktop.update({title:'one',artist:'two',playing:true});
    assert.ok(tray.tips.length && tray.tips.every(tip=>tip===''));
    const minimal = new DesktopTray({app:new EventEmitter(),Tray:tray.constructor,Menu:desktop.Menu});
    minimal.update({title:'one',artist:'two'});
    assert.equal(minimal.tray.tips.at(-1),'one · two');
    minimal.app.emit('will-quit');
  });
  test('tray click, blur, double-click, commands, menu and disposal', t => {
    const {app,calls,desktop,tray,p} = trayFixture(t);
    desktop.update({trackId:'x',title:'one',position:1,duration:100,playing:true,volume:0});
    tray.emit('click');
    const win = p.window, sender = win.webContents, event = {sender,senderFrame:sender.mainFrame};
    sender.emit('did-finish-load');
    assert.equal(win.visible,true);
    assert.deepEqual(win.alwaysOnTopArgs.at(-1),[true,'pop-up-menu']);
    assert.deepEqual(win.workspaceArgs.at(-1),[true,{visibleOnFullScreen:true}]);
    assert.equal(win.focusCalls,1);
    assert.equal(win.last.volume,0);
    assert.equal(win.rect.x,574);
    assert.deepEqual(win.policy(),{action:'deny'});
    let denied=false;
    sender.emit('will-navigate',{preventDefault:()=>{denied=true;}});
    assert.ok(denied);
    desktop.update({position:25,liked:true,desktopLyricsVisible:true});
    desktop.update({shuffle:true,repeat:'all',roamingActive:true,roamingPhase:'searching'});
    assert.deepEqual([win.last.shuffle,win.last.repeat,win.last.roamingActive,win.last.roamingPhase],[true,'all',true,'searching']);
    for (const [label,action] of [['切换播放模式 · 随机播放','cycle-play-mode'],['停止音乐漫游','toggle-roaming']]) {
      tray.menu.find(item=>item.label===label).click();
      assert.deepEqual(calls.pop(),['desktop:command',{action}]);
      assert.equal(p.action(event,{type:action}),true);
      assert.deepEqual(calls.pop(),['desktop:command',{action}]);
    }
    desktop.update({roamingActive:false});
    assert.ok(tray.menu.find(item=>item.label==='开启音乐漫游'));
    assert.ok(win.last.liked && win.last.desktopLyricsVisible && win.last.position===25);
    tray.emit('click');
    assert.equal(win.visible,false);
    tray.emit('click');
    assert.equal(win.visible,true);
    const focusBeforeGraceBlur = win.focusCalls;
    t.mock.timers.tick(319);
    win.emit('blur');
    assert.equal(win.visible,true);
    assert.equal(p.open,true);
    assert.equal(win.focusCalls,focusBeforeGraceBlur+1);
    t.mock.timers.tick(1);
    win.emit('blur');
    assert.equal(win.visible,false);
    assert.equal(p.open,false);
    t.mock.timers.tick(219);
    tray.emit('click');
    assert.equal(win.visible,false);
    t.mock.timers.tick(1);
    tray.emit('click');
    assert.equal(win.visible,true);
    t.mock.timers.tick(320);
    win.emit('blur');
    assert.equal(win.visible,false);
    tray.menu.find(item=>item.label.includes('托盘歌曲条')).click();
    assert.equal(win.visible,true);
    assert.equal(p.action({sender:{}},{type:'next'}),false);
    assert.equal(p.action({sender,senderFrame:{}},{type:'next'}),false);
    for (const request of [{type:'seek',value:NaN},{type:'volume',value:'0'},{type:'exit'}]) assert.equal(p.action(event,request),false);
    for (const type of ['play-pause','previous','next','lyrics','toggle-like','seek','volume','open-app']) p.action(event,{type,value:150});
    assert.deepEqual(calls,[['media:command','play-pause'],['media:command','previous'],['media:command','next'],
      ['desktop:command',{action:'lyrics'}],['desktop:command',{action:'toggle-like'}],
      ['desktop:command',{action:'seek',value:100}],['desktop:command',{action:'volume',value:1}],'open']);
    assert.equal(win.visible,false);
    tray.menu.find(item=>item.label.includes('托盘歌曲条')).click();
    tray.emit('double-click');
    assert.equal(win.visible,false);
    assert.equal(calls.at(-1),'open');
    tray.menu.find(item=>item.label==='下一首').click();
    assert.equal(calls.at(-1),'next');
    tray.menu.find(item=>item.label==='打开 Zenix').click();
    assert.equal(calls.at(-1),'open');
    app.emit('will-quit');
    assert.ok(tray.destroyed && !p.window);
  });
  test('empty tray bounds anchor near cursor and clamp strictly within workArea', t => {
    t.mock.timers.enable({apis:['Date'],now:2000});
    class FakeWindow extends EventEmitter {
      constructor() {
        super();
        this.destroyed = false;
        this.webContents = Object.assign(new EventEmitter(),{
          mainFrame:{}, setWindowOpenHandler:()=>{}, send:()=>{},
        });
      }
      async loadFile() {}
      setBounds(rect) { this.rect = rect; }
      setAlwaysOnTop() {}
      setVisibleOnAllWorkspaces() {}
      focus() {}
      isDestroyed() { return this.destroyed; }
      show() { this.visible = true; }
      hide() { this.visible = false; }
      destroy() { this.destroyed = true; this.emit('closed'); }
    }
    const workArea = { x: 0, y: 0, width: 1920, height: 1040 };
    let cursor = { x: 1720, y: 980 };
    const screen = {
      getCursorScreenPoint: () => cursor,
      getDisplayNearestPoint: pt => {
        assert.deepEqual(pt, cursor);
        return { workArea };
      },
      getDisplayMatching: () => { throw Error('should use display nearest cursor when bounds are empty'); },
    };
    const p = new TrayPopover({ BrowserWindow: FakeWindow, screen, show:()=>{}, broadcast:()=>{} });
    p.toggle({ x: 0, y: 0, width: 0, height: 0 }, true);
    const win = p.window;
    win.webContents.emit('did-finish-load');
    assert.equal(win.visible, true);
    assert.deepEqual(win.rect, { x: 1532, y: 750, width: 376, height: 204 });
    assert.ok(win.rect.x >= workArea.x + 8 && win.rect.x + win.rect.width <= workArea.x + workArea.width - 8);
    assert.ok(win.rect.y >= workArea.y + 8 && win.rect.y + win.rect.height <= workArea.y + workArea.height - 8);
    p.hide();
    cursor = { x: 1918, y: 1065 };
    p.toggle({ x: 0, y: 0, width: 0, height: 0 }, true);
    assert.deepEqual(win.rect, { x: 1536, y: 826, width: 376, height: 204 });
    assert.ok(win.rect.x >= workArea.x + 8 && win.rect.x + win.rect.width <= workArea.x + workArea.width - 8);
    assert.ok(win.rect.y >= workArea.y + 8 && win.rect.y + win.rect.height <= workArea.y + workArea.height - 8);
    p.destroy();
  });
  test('a late cover never replaces the new track or repeats on progress ticks', async () => {
    const pending = new Map(), messages = [];
    const p = new TrayPopover({readCover:url=>new Promise(resolve=>pending.set(url,resolve))});
    p.window = {webContents:{send:(_,value)=>messages.push(value)}};
    p.ready = p.open = true;
    const a='yzqxy://source-cover/test/a', b='yzqxy://source-cover/test/b';
    p.update({trackId:'a',coverUrl:a});
    p.update({trackId:'b',coverUrl:b});
    pending.get(b)('data:image/png;base64,AA==');
    await Promise.resolve();
    pending.get(a)('data:image/png;base64,AQ==');
    await Promise.resolve();
    assert.equal(messages.at(-1).coverUrl,'data:image/png;base64,AA==');
    p.update({trackId:'b',coverUrl:b,position:2});
    assert.equal(messages.at(-1).coverUrl,undefined);
  });
  test('cover allowlist rejects dangerous protocols and remote file shares', () => {
    for (const bad of ['javascript:alert(1)','data:text/html,test','//host/a','file://remote/a','../a.png','yzqxy://audio/1']) assert.equal(safeCover(bad),'');
    for (const good of ['https://example.org/a.jpg','file:///C:/art.png','img/art.webp']) assert.equal(safeCover(good),good);
  });
  test('desktop app sends mode changes at a fixed timestamp and handles both tray commands', () => {
    const ts = require('typescript');
    const src = fs.readFileSync(path.join(root,'src/App.tsx'),'utf8');
    const file = ts.createSourceFile('App.tsx',src,ts.ScriptTarget.Latest,true);
    const effects = file.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'App')
      .body.statements.filter(node => ts.isExpressionStatement(node) && ts.isCallExpression(node.expression)
        && node.expression.expression.getText(file)==='useEffect');
    const effect = token => effects.find(node=>node.getText(file).includes(token)).expression.arguments[0].getText(file);
    const snapshot = {shuffle:false,repeat:'all',position:1,volume:0.5};
    const sent = [];
    let command, publish, started=0, stopped=0;
    const source = fs.readFileSync(path.join(root,'src/core/player.ts'),'utf8');
    const method = source.slice(source.indexOf('  setPlaybackMode('),source.indexOf('  setShuffle('));
    const compiled = ts.transpileModule('class Controller {'+method+'}',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
    const preferences = new Map();
    const Controller = new Function('savePreference',compiled+';return Controller;')((k,v)=>preferences.set(k,v));
    const player = Object.assign(new Controller(),{snapshot,state:snapshot,history:[1],shufflePool:new Set([3]),
      subscribe(fn){publish=fn;fn(snapshot);return ()=>{};},
      update(patch){Object.assign(snapshot,patch);publish(snapshot);}});
    const roaming = {snapshot:{active:false,phase:'idle'},stop(){stopped++;}};
    const bridge = {desktop:{onCommand(fn){command=fn;}},companion:{async invoke(args){sent.push(args);}}};
    const run = (token) => {
      const code = ts.transpileModule('('+effect(token)+')()', {compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
      new Function('window','player','roaming','startRoaming','roamingStatus','likedIds','desktopLyricsVisible',code)(
        {yzqxy:bridge},player,roaming,()=>{started++;},roaming.snapshot,new Set(),false);
    };
    run('widgetUpdate');
    run('desktop?.onCommand');
    for(const [repeat,shuffle] of [['one',false],['all',true],['off',false],['all',false]]){
      const count=sent.length;
      command({action:'cycle-play-mode'});
      assert.equal(sent.length,count+1,'exactly one snapshot per mode change');
      assert.deepEqual([sent.at(-1).repeat,sent.at(-1).shuffle],[repeat,shuffle]);
    }
    assert.deepEqual(player.history,[]);
    assert.equal(player.shufflePool.size,0);
    assert.equal(preferences.get('yzqxy.shuffle'),false);
    assert.equal(preferences.get('yzqxy.repeat'),'all');
    command({action:'toggle-roaming'});
    roaming.snapshot={active:true,phase:'searching'};
    run('widgetUpdate');
    assert.deepEqual([sent.at(-1).roamingActive,sent.at(-1).roamingPhase],[true,'searching']);
    command({action:'toggle-roaming'});
    assert.deepEqual([started,stopped],[1,1]);
  });
  test('Android shade commands, metadata, artwork limits and like revisions', () => {
    const read = file => fs.readFileSync(path.join(root,'android/app/src/main',file),'utf8');
    for (const state of ['on','off']) assert.match(read('res/drawable/ic_media_like_'+state+'.xml'),/<vector[\s\S]*24dp[\s\S]*pathData/);
    const java = read('java/com/zenix/musicplayer/PlaybackService.java');
    for (const icon of ['mode_all','mode_one','mode_shuffle','mode_off','roaming_off','roaming_on']) {
      const xml=read('res/drawable/ic_media_'+icon+'.xml');
      assert.match(xml,/android:width="24dp" android:height="24dp"[\s\S]*android:pathData="M/);
      assert.ok(java.includes('R.drawable.ic_media_'+icon));
    }
    for (const [command,method,action] of [['CYCLE_PLAY_MODE','cyclePlayModeFromShade','notification-cycle-mode'],
        ['TOGGLE_ROAMING','toggleRoamingFromShade','notification-toggle-roaming']]) {
      for(const token of ['com.zenix.musicplayer.'+command,'.add('+command+')','.setSessionCommand('+command+')',
          'return runtime.'+method+'();','notificationAction("'+action+'"']) assert.ok(java.includes(token),token);
      const start=java.slice(java.indexOf('@Override public int onStartCommand'));
      assert.ok(start.slice(0,start.indexOf('!notificationNonce.equals')).includes('"'+action+'"'));
      assert.ok(start.includes('if ("'+action+'".equals(action)) {runtime.'+method+'();'));
    }
    assert.match(java,/getRepeatMode\(\)[\s\S]*getShuffleModeEnabled\(\)[\s\S]*onRepeatModeChanged[\s\S]*onShuffleModeEnabledChanged/);
    assert.match(java,/setDescription\(playbackLabel\(\)\)/);
    assert.match(java,/if \(track == null\) modeButton.setSlots\(CommandButton.SLOT_BACK_SECONDARY, CommandButton.SLOT_OVERFLOW\)/);
    for (const token of ['TOGGLE_LIKE','TOGGLE_LYRIC_OVERLAY','SLOT_BACK_SECONDARY','SLOT_FORWARD_SECONDARY',
      'setArtworkData','setArtworkUri','setLargeIcon','onMediaMetadataChanged','COMMAND_GET_METADATA',
      'COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM','COMMAND_SEEK_TO_NEXT_MEDIA_ITEM','COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM',
      'COMMAND_GET_CURRENT_MEDIA_ITEM','COMMAND_PLAY_PAUSE','COMMAND_SEEK_TO_NEXT','COMMAND_SEEK_TO_PREVIOUS']) assert.ok(java.includes(token),token);
    assert.doesNotMatch(java,/replaceMediaItem\(/);
    assert.match(java,/runtime\.sourceWork\.submit[\s\S]*JPEG, 86[\s\S]*token != generation[\s\S]*queuePlayer\.publishMetadata/);
    assert.match(java,/notification-toggle-like[\s\S]*setShowActionsInCompactView\(1,2,3\)[\s\S]*notification-toggle-like[\s\S]*notificationNonce\.equals[\s\S]*runtime.toggleLikeFromShade/);
    const runtime = read('java/com/zenix/musicplayer/ZenixRuntime.java');
    assert.match(runtime,/ListenableFuture<SessionResult> cyclePlayModeFromShade\(\)[\s\S]*ERROR_INVALID_STATE[\s\S]*player\.cyclePlayMode\(\)/);
    assert.match(runtime,/ListenableFuture<SessionResult> toggleRoamingFromShade\(\)[\s\S]*ERROR_INVALID_STATE[\s\S]*roamingCommand[\s\S]*checkRoamingChange\(\)[\s\S]*ERROR_UNKNOWN/);
    assert.match(runtime,/status\.optBoolean\("active"\)[\s\S]*refreshOverlayAction\(\)[\s\S]*finishRoamingChange\(SessionResult.RESULT_SUCCESS/);
    assert.match(java,/return runtime\.toggleLikeFromShade\(\);[\s\S]*return runtime\.toggleOverlayFromShade\(\);/);
    const controller=read('java/com/zenix/musicplayer/RoamingController.java');
    assert.match(runtime,/roamingTimeout = \(\) -> \{[^}]*checkRoamingChange\(\);\s*if \(roamingChange == null\) return;\s*roamingOwner.cancelPendingRoamingStart\(\);\s*finishRoamingChange/);
    assert.match(controller,/void cancelPendingStart\(\) \{[^}]*startRequested = false;[^}]*phase = "idle"/);
    assert.match(controller,/void normalQueue\(\)\{cancelPendingStart\(\)/);
    assert.match(controller,/void stop\(\)\{cancelPendingStart\(\)/);
    assert.match(runtime,/"failed".equals\(status.optString\("phase"\)\)[^}]*ERROR_UNKNOWN[^}]*\} else if \(status.optBoolean\("active"\)\)/);
    assert.match(java,/controller.getUid\(\)==getApplicationInfo\(\).uid\|\|controller.isTrusted\(\)/);
    assert.match(runtime,/finishOverlayChange\(SessionError\.ERROR_PERMISSION_DENIED\)[\s\S]*overlayTimeout, 5000/);
    assert.match(runtime,/toggleLikeFromShade\(\)[\s\S]*ERROR_INVALID_STATE[\s\S]*store\.personal\("toggle"[\s\S]*result\.set\(new SessionResult\(SessionResult.RESULT_SUCCESS\)\)[\s\S]*SessionError.ERROR_IO/);
    assert.match(runtime,/requestedOverlay == \(overlay != null\)[\s\S]*finishOverlayChange\(SessionResult.RESULT_SUCCESS\)/);
    assert.match(runtime,/isTrackLiked[\s\S]*presentationRevision[\s\S]*toggleLikeFromShade[\s\S]*currentTrackCopy[\s\S]*store\.personal\("toggle"[\s\S]*syncMediaShadeControls[\s\S]*refreshOverlayAction/);
  });
  test('isolated offscreen Electron renders and dispatches real pointer and keyboard actions', () => {
    const profile=fs.mkdtempSync(path.join(root,'.tray-test-'));
    try {
      const env = {...process.env,ZENIX_POPOVER_PROFILE:profile,ELECTRON_NO_ATTACH_CONSOLE:'1'};
      delete env.ELECTRON_RUN_AS_NODE;
      delete env.NODE_TEST_CONTEXT;
      const child=spawnSync(require('electron'),[__filename],{cwd:root,env,windowsHide:true,encoding:'utf8',timeout:35000});
      if (child.error) throw child.error;
      assert.equal(child.status,0,child.stderr+child.stdout);
      assert.match(child.stdout,/offscreen-ok/);
      console.log(child.stdout.trim());
    } finally {
      fs.rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
    }
  });
}
