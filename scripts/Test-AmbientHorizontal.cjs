const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {setTimeout: sleep} = require('node:timers/promises');

if (process.versions.electron) {
  const {app, BrowserWindow} = require('electron');
  app.disableHardwareAcceleration();
  app.setPath('userData', process.env.AMBIENT_PROFILE);
  app.commandLine.appendSwitch('force-device-scale-factor', '1');
  app.whenReady().then(() => check(new BrowserWindow({
    width:1280, height:800, frame:false, useContentSize:true, show:false, skipTaskbar:true,
    webPreferences:{offscreen:true, sandbox:true, contextIsolation:true, nodeIntegration:false, backgroundThrottling:false},
  }))).then(() => app.exit(0), error => {
    console.error(error);
    app.exit(1);
  });
} else {
  require('node:test')('ambient cover, horizontal reveal, Zenbot clearance and controls', async t => {
    const dir = await fs.mkdtemp(path.resolve('node_modules/.ambient-'));
    const http = require('node:http').createServer();
    const entry = 'scripts/fixtures/dynamic-island.html';
    const {createServer} = await import('vite');
    let vite;
    t.after(async () => {
      await vite?.close();
      http.closeAllConnections();
      http.close();
      await fs.rm(dir, {force:true, recursive:true, maxRetries:5});
    });
    vite = await createServer({
      cacheDir:path.join(dir,'vite'), logLevel:'error', optimizeDeps:{entries:[entry]},
      server:{middlewareMode:true, hmr:{server:http}, watch:null},
      // Supply stateful callbacks in place of the navigation fixture's no-ops.
      plugins:[{name:'ambient-playback-fixture', enforce:'pre', transform(code,id) {
        if (!id.endsWith('/DesktopNavigationUi.tsx')) return;
        assert.match(code,/onToggleSaved:\s*noop/);
        return `localStorage.setItem('zenix.islandTour.v1','done');
          localStorage.setItem('zenix.ui-sounds.v1','{"enabled":false}');\n` + code
          .replace(/onPrevious=\{noop\}\s+onNext=\{noop\}/, `onPrevious={()=>setSelectedTrack(songs[0])}
            onNext={()=>setSelectedTrack(songs[1])}
            lyrics={[{time:10,text:'第一句'},{time:20,text:'一行很长的歌词'.repeat(10)}]}`)
          .replace(/onToggleSaved:\s*noop/, `onToggleSaved:(kind,track)=>setPersonal(p=>({...p,
            [kind]:p[kind].some(item=>item.id===track.id)?p[kind].filter(item=>item.id!==track.id):[...p[kind],track]}))`);
      }}],
    });
    http.on('request',(req,res) => {
      res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self' ws://127.0.0.1:* data: blob:; worker-src 'self' blob:");
      vite.middlewares(req,res);
    });
    await new Promise(resolve => http.listen(0,'127.0.0.1',resolve));
    const env = {...process.env, AMBIENT_PROFILE:dir, AMBIENT_URL:'http://127.0.0.1:'+http.address().port+'/'+entry};
    delete env.ELECTRON_RUN_AS_NODE;
    const {stdout,stderr} = await require('node:util').promisify(require('node:child_process').execFile)(
      require('electron'), [__filename], {env, windowsHide:true, timeout:90000}
    ).catch(error => {throw Error([error.message,error.stdout,error.stderr].join('\n'));});
    assert.match(stdout,/AMBIENT_PASS/,stderr);
    t.diagnostic(stdout.trim());
  });
}

async function check(win) {
  const wc = win.webContents;
  const errors = [];
  wc.on('console-message', details => { if (details.level === 'error') errors.push(details.message); });
  wc.setAudioMuted(true);
  wc.debugger.attach();
  const command = (method, params) => wc.debugger.sendCommand(method, params);
  const js = code => wc.executeJavaScript(code);
  const wait = async expression => {
    for (let i=0; i<100; i++) {
      if (await js(expression)) return;
      await sleep(50);
    }
    throw Error(expression + ' timed out ' + errors.join('\n') + await js("JSON.stringify([window.navigationFixture?.position,window.pill?.dataset,document.activeElement?.ariaLabel])"));
  };
  const root = "document.querySelector('.zenix-island-ambient')";
  const expanded = value => wait(root + '?.dataset.expanded === "' + value + '"');
  const load = async suffix => {
    await win.loadURL(process.env.AMBIENT_URL + suffix);
    await wait(root + " && document.querySelector('.assistant-corner-hitbox')?.offsetWidth > 0");
    await js(`window.pill = ${root};
      window.findPart = selector => pill.querySelector(selector);
      window.box = el => el.getBoundingClientRect().toJSON(); void 0`);
    await sleep(420);
  };
  const mouse = (type,x,y,buttons=0) => command('Input.dispatchMouseEvent',{
    type, x:Math.round(x), y:Math.round(y), buttons,
    button:type==='mouseMoved' && !buttons?'none':'left', clickCount:type==='mouseMoved'?0:1,
  });
  const move = (x,y) => mouse('mouseMoved',x,y);
  const click = async selector => {
    const [x,y,hit] = await js(`(() => {
      const el=findPart(${JSON.stringify(selector)}), r=box(el);
      const x=Math.round(r.x+r.width/2), y=Math.round(r.y+r.height/2);
      return [x,y,el.contains(document.elementFromPoint(x,y))];
    })()`);
    assert.ok(hit, selector + ' not hittable');
    await move(x,y);
    await mouse('mousePressed',x,y,1);
    await mouse('mouseReleased',x,y);
  };
  const action = name => click('button[aria-label="'+name+'"]');
  const key = async (key,windowsVirtualKeyCode) => {
    for (const type of ['keyDown','keyUp']) await command('Input.dispatchKeyEvent',{type,key,windowsVirtualKeyCode});
  };
  const resize = async (width,height) => {
    win.setContentSize(width,height);
    await wait(`innerWidth===${width} && innerHeight===${height}`);
    await sleep(430);
  };
  const measure = async () => {
    const [r,b] = await js("[box(pill),box(document.querySelector('.assistant-corner-hitbox'))]");
    assert.ok(b.width && b.height && (r.right <= b.left || r.bottom <= b.top), JSON.stringify({r,b}));
    return r;
  };
  const reveal = async cold => {
    await expanded(false);
    const before = await measure();
    assert.ok(before.height>=60 && before.height<=64);
    const cover = await js(`(() => {
      const el=findPart('${cold?'.ambient-note':'.yz-cover'}'), r=box(el);
      return [r.width,r.height,el.checkVisibility({opacityProperty:true,visibilityProperty:true}),
        el.parentElement.contains(document.elementFromPoint(r.x+18,r.y+18))];
    })()`);
    assert.deepEqual(cover,[42,42,true,true]);
    await move(before.left+34,before.top+32);
    await expanded(true);
    await sleep(420);
    const after = await measure();
    console.log(JSON.stringify({viewport:await js('[innerWidth,innerHeight]'),cold,before,after}));
    assert.ok(after.width-before.width>=180 && Math.abs(after.height-before.height)<=14);
    assert.equal(before.left,after.left);
    assert.equal(before.top,after.top);
    const shot = await wc.capturePage({x:Math.floor(after.x),y:Math.floor(after.y),width:after.width,height:after.height},
      {stayHidden:true,stayAwake:true});
    assert.ok(!shot.isEmpty() && !win.isVisible());

    if (cold) return;
    assert.equal(after.width,680);
    const track = await js("box(findPart('.ambient-progress-track'))");
    assert.ok(track.width>=140 && track.width<=190);
    assert.ok(await js(`[...pill.querySelectorAll('button,input')].every(el=>{
      const r=box(el), p=box(pill);
      return r.left>=p.left && r.right<=p.right && r.top>=p.top && r.bottom<=p.bottom &&
        el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    })`));
    await action('暂停');
    await wait("pill.dataset.playing==='false'");
    await action('播放');
    await wait("pill.dataset.playing==='true'");
    await action('下一首');
    await wait("findPart('strong').textContent==='雨后散步 1'");
    await action('上一首');
    await wait("findPart('strong').textContent.includes('First Light')");
    await action('取消喜欢');
    await wait("findPart('[aria-label=喜欢]')?.ariaPressed==='false'");
    await action('喜欢');
    await wait("findPart('[aria-label=取消喜欢]')?.ariaPressed==='true'");
    await click('input');
    await wait("Math.abs(navigationFixture.position-93)<2");
    await mouse('mousePressed',track.x+track.width/2,track.y+2,1);
    await mouse('mouseMoved',track.right-15,track.y+2,1);
    await wait("navigationFixture.position>150");
    await mouse('mouseMoved',track.right-15,after.top-55,1);
    await sleep(310);
    assert.equal(await js("pill.dataset.expanded"),'true');
    await mouse('mouseReleased',track.right-15,after.top-55);
    await expanded(false);
    await sleep(400);
  };

  await load('');
  assert.ok(await js("findPart('.ambient-meta-btn span').textContent.startsWith('一行很长的歌词')"));
  await reveal(false);
  await resize(980,700);
  await js("document.documentElement.dataset.theme='light'");
  await reveal(false);
  await command('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await js("findPart('.ambient-cover-slot').focus()");
  await key('Tab',9);
  await expanded(true);
  assert.equal(await js("pill.getAnimations({subtree:true}).length"),0);
  await key('Escape',27);
  await expanded(false);
  await load('?cold');
  await reveal(true);
  await click('.ambient-pill-btn');
  await wait("document.querySelector('.island-expanded')");
  await move(100,200);
  await load('');
  for (const width of [430,390,360,320]) {
    await resize(width,740);
    const r = await measure();
    await move(r.left+24,r.top+24);
    await expanded(true);
    const open = await measure();
    assert.ok(open.right<=width && open.height===r.height);
    await js("findPart('.ambient-ctrl-btn--primary').scrollIntoView({inline:'center'})");
    const playing = await js('pill.dataset.playing');
    await click('.ambient-ctrl-btn--primary');
    await wait("pill.dataset.playing !== '" + playing + "'");
    await move(100,200);
    await expanded(false);
  }
  assert.deepEqual(errors,[]);
  console.log('AMBIENT_PASS');
}
