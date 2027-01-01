const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { EventEmitter } = require('node:events');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');

if (process.versions.electron) {
  const { app, BrowserWindow, ipcMain } = require('electron');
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
    const win = new BrowserWindow({
      width:356, height:164, frame:false, show:false, skipTaskbar:true, transparent:true,
      webPreferences: {
        offscreen:true, sandbox:true, nodeIntegration:false, contextIsolation:true,
        preload:path.join(root,'electron/tray-popover-preload.cjs'),
      },
    });
    const wc = win.webContents;
    win.on('show', () => fail(Error('offscreen window became visible')));
    wc.on('console-message', (_, details) => {
      if (details.level === 'error') errors.push(details.message);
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
      playing:true, volume:.7, position:42, duration:210, liked:true, desktopLyricsVisible:true,
      coverUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' };
    const send = async patch => {
      wc.send('tray-popover:state', { ...state, ...patch });
      await run(() => new Promise(resolve => requestAnimationFrame(() => resolve(true))));
    };
    const geometry = () => run(() => {
      const result = { viewport:[innerWidth,innerHeight], scroll:[document.body.scrollWidth,document.body.scrollHeight],
        title:document.querySelector('#title').textContent, artist:document.querySelector('#artist').textContent,
        time:document.querySelector('#elapsed').textContent, elements:{} };
      for (const node of document.querySelectorAll('button,input,#title,#artist,.cover,#elapsed,#duration')) {
        const { x, y, width:w, height:h } = node.getBoundingClientRect();
        const cx = x + w/2, cy = y + h/2;
        result.elements[node.dataset.action || node.id || 'cover'] = {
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
    for (const width of [430,390,360,320,356]) {
      win.setSize(width,164);
      await send({});
      const g = await geometry();
      assert.deepEqual(g.viewport,[width,164]);
      assert.deepEqual(g.scroll,g.viewport);
      assert.equal(g.title,state.title);
      assert.equal(g.artist,state.artist);
      assert.equal(g.time,'0:42');
      rects = g.elements;
      const checked = [];
      for (const [key,r] of Object.entries(rects)) {
        assert.ok(r.hit && r.w>0 && r.h>0 && r.x>=0 && r.y>=0 && r.x+r.w<=width && r.y+r.h<=164,
          key+' '+JSON.stringify(r));
        for (const other of checked) assert.ok(r.x+r.w<=other.x || other.x+other.w<=r.x ||
          r.y+r.h<=other.y || other.y+other.h<=r.y, 'overlap '+key+' at '+width);
        checked.push(r);
      }
      await (await press('play-pause'))();
      assert.deepEqual(received.pop(),{type:'play-pause'});
      const shot = await wc.capturePage();
      assert.ok(!shot.isEmpty());
      console.log('geometry', width, JSON.stringify(rects['play-pause']), 'controls', checked.length);
      if (width===356 && process.env.ZENIX_TRAY_CAPTURE) console.log('PNG='+shot.toPNG().toString('base64'));
    }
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
    assert.ok(fs.existsSync(path.join(root, 'electron/tray-popover.html')));
  });
  test('tray bounds use DIP, work area edges, negative origins and corner clamping', () => {
    const area = {x:-1600,y:40,width:1600,height:900};
    const at = (x,y) => bounds({x,y,width:24,height:24},area);
    const check = (actual,x,y) => assert.deepEqual(actual,{x,y,width:356,height:164});
    check(at(-900,952),-1066,766);
    check(at(-900,10),-1066,50);
    check(at(-1630,400),-1590,330);
    check(at(5,400),-366,330);
    check(at(-24,940),-364,766);
    check(at(-1600,10),-1592,50);
    check(at(6,905),-366,768);
    check(at(-900,913),-1066,739);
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
    assert.equal(win.rect.x,601);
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
    assert.deepEqual(p.window.rect,{x:916,y:590,width:356,height:164});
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
    assert.equal(win.rect.x,584);
    assert.deepEqual(win.policy(),{action:'deny'});
    let denied=false;
    sender.emit('will-navigate',{preventDefault:()=>{denied=true;}});
    assert.ok(denied);
    desktop.update({position:25,liked:true,desktopLyricsVisible:true});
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
    assert.deepEqual(win.rect, { x: 1542, y: 790, width: 356, height: 164 });
    assert.ok(win.rect.x >= workArea.x + 8 && win.rect.x + win.rect.width <= workArea.x + workArea.width - 8);
    assert.ok(win.rect.y >= workArea.y + 8 && win.rect.y + win.rect.height <= workArea.y + workArea.height - 8);
    p.hide();
    cursor = { x: 1918, y: 1065 };
    p.toggle({ x: 0, y: 0, width: 0, height: 0 }, true);
    assert.deepEqual(win.rect, { x: 1556, y: 866, width: 356, height: 164 });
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
  test('Android shade commands, metadata, artwork limits and like revisions', () => {
    const read = file => fs.readFileSync(path.join(root,'android/app/src/main',file),'utf8');
    for (const state of ['on','off']) assert.match(read('res/drawable/ic_media_like_'+state+'.xml'),/<vector[\s\S]*24dp[\s\S]*pathData/);
    const java = read('java/com/zenix/musicplayer/PlaybackService.java');
    for (const token of ['TOGGLE_LIKE','TOGGLE_LYRIC_OVERLAY','SLOT_BACK_SECONDARY','SLOT_FORWARD_SECONDARY',
      'setArtworkData','setArtworkUri','setLargeIcon','onMediaMetadataChanged','COMMAND_GET_METADATA',
      'COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM','COMMAND_SEEK_TO_NEXT_MEDIA_ITEM','COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM',
      'COMMAND_GET_CURRENT_MEDIA_ITEM','COMMAND_PLAY_PAUSE','COMMAND_SEEK_TO_NEXT','COMMAND_SEEK_TO_PREVIOUS']) assert.ok(java.includes(token),token);
    assert.doesNotMatch(java,/replaceMediaItem\(/);
    assert.match(java,/runtime\.sourceWork\.submit[\s\S]*JPEG, 86[\s\S]*token != generation[\s\S]*queuePlayer\.publishMetadata/);
    assert.match(java,/notification-toggle-like[\s\S]*setShowActionsInCompactView\(1,2,3\)[\s\S]*notification-toggle-like[\s\S]*notificationNonce\.equals[\s\S]*runtime.toggleLikeFromShade/);
    const runtime = read('java/com/zenix/musicplayer/ZenixRuntime.java');
    assert.match(java,/return runtime\.toggleLikeFromShade\(\);[\s\S]*return runtime\.toggleOverlayFromShade\(\);/);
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
