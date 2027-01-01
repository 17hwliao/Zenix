const {app, BrowserWindow} = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {ZENIX_TEST_USER_DATA:dir, ZENIX_TEST_UI_URL:url, ZENIX_ISLAND_EVIDENCE:output = dir} = process.env;
if (!dir || !url) throw Error('An isolated profile and fixture URL are required');
app.setPath('userData', dir);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('force-device-scale-factor', '1');
const sleep = ms => new Promise(resolve => setTimeout(resolve,ms));

// A local high-contrast scene keeps image/video measurements deterministic.
async function wallpaper(video) {
  const canvas = document.createElement('canvas');
  canvas.width=1600; canvas.height=1000;
  const ctx = canvas.getContext('2d');
  const sky = ctx.createLinearGradient(0,0,0,1000);
  ['#182348','#67528a','#ee928b','#ffa77a','#714571','#2a345a'].forEach((color,i)=>sky.addColorStop(i/5,color));
  ctx.fillStyle=sky; ctx.fillRect(0,0,1600,1000);
  ctx.fillStyle='#fff7dd';
  ctx.beginPath(); ctx.arc(1080,445,78,0,2*Math.PI); ctx.fill();
  for (let i=0;i<130;i++) ctx.fillRect((i*1277)%1600,(i*i*13)%320,2,2);
  for (const [n,color] of ['#92527a','#593d68','#382e58','#1d2547'].entries()) {
    ctx.fillStyle=color; ctx.beginPath(); ctx.moveTo(0,1000);
    for (let x=0;x<=1600;x+=4) {
      const y=480+n*95+Math.sin(x*.005+n)*86+Math.cos(x*.021-n)*15+Math.sin(x*.11)*4;
      ctx.lineTo(x,y);
    }
    ctx.lineTo(1600,1000); ctx.fill();
  }
  if (!video) return navigationFixture.setBackground({kind:'image', name:'山暮', url:canvas.toDataURL()});
  const stream = canvas.captureStream(12);
  const recorder = new MediaRecorder(stream,{mimeType:'video/webm'});
  const chunks=[];
  recorder.ondataavailable = e => chunks.push(e.data);
  const stopped = new Promise(resolve => recorder.onstop=resolve);
  recorder.start();
  for(let i=0;i<8;i++) {
    ctx.fillRect(i*10,990,10,10);
    await new Promise(resolve=>setTimeout(resolve,90));
  }
  recorder.stop(); await stopped;
  stream.getTracks().forEach(track=>track.stop());
  navigationFixture.setBackground({kind:'video', name:'动态山暮', url:URL.createObjectURL(new Blob(chunks,{type:'video/webm'}))});
}

function geometry() {
  const rect = node => {
    const {x,y,width,height}=node.getBoundingClientRect();
    return {x,y,width,height};
  };
  const hub = document.querySelector('.zenix-dynamic-island');
  const pill = rect(hub);
  const controls = rect(document.querySelector('.yz-window-controls-zone'));
  const drag = document.querySelector('.yz-titlebar-drag');
  const media = document.querySelector('.zenix-personal-media');
  const active = document.querySelector('.island-expanded');
  const missed = [...hub.querySelectorAll('button,input')].filter(button=>{
    const r = rect(button);
    return !button.contains(document.elementFromPoint(r.x+r.width/2, r.y+r.height/2)) ||
      !r.height || r.x<pill.x-1 || r.x+r.width>pill.x+pill.width+1;
  }).map(b=>b.ariaLabel || b.textContent);
  const figure = document.querySelector('.assistant-corner-hitbox');
  return {width:innerWidth, height:innerHeight, island:pill, coverage:100*pill.width*pill.height/innerWidth/innerHeight,
    controls, drag:rect(drag), dragFree:document.elementFromPoint(18,14)===drag && getComputedStyle(drag).webkitAppRegion==='drag',
    noDrag:getComputedStyle(hub.parentElement).webkitAppRegion==='no-drag',
    controlsFree:[...document.querySelectorAll('.yz-window-controls button')].every(button=>{
      const r=rect(button);
      return button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    }),
    centerFree:!!document.elementFromPoint(innerWidth/2,innerHeight/2)?.closest('.yz-shell--island'),
    missed, overflow:Math.max(0, document.documentElement.scrollWidth-innerWidth,hub.scrollWidth-hub.clientWidth,
      active ? active.scrollWidth-active.clientWidth : 0),
    clipped:active ? active.scrollHeight-active.clientHeight : 0,
    figure:figure && getComputedStyle(figure).visibility==='visible' ? rect(figure) : null,
    ambient:document.querySelector('.zenix-island-ambient') && rect(document.querySelector('.zenix-island-ambient')),
    media:media && {...rect(media),filter:getComputedStyle(media).filter, fit:getComputedStyle(media).objectFit,
      opacity:getComputedStyle(media).opacity, shade:getComputedStyle(media.parentNode).getPropertyValue('--personal-shade').trim()},
  };
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({show:false,skipTaskbar:true,frame:false,width:1440,height:900,useContentSize:true,
    webPreferences:{offscreen:true,sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
  const wc = win.webContents;
  wc.setAudioMuted(true);
  const errors=[], measurements={};
  wc.on('console-message',({level,message})=>{
    if (level==='error' || /violates the following Content Security Policy/i.test(message)) {
      errors.push(message); console.error(message);
    }
  });
  const js = code => wc.executeJavaScript(code,true);
  const wait = async code => {
    for (let i=0;i<160;i++) {
      if (await js(code)) return;
      await sleep(40);
    }
    throw Error('Timed out waiting for '+code+'\n'+await js('document.body.innerText.slice(0,450)'));
  };
  const exists = selector => 'document.querySelector('+JSON.stringify(selector)+')';
  const visible = selector => wait('!!'+exists(selector));
  const gone = selector => wait('!'+exists(selector));
  const click = async (selector,label) => {
    const code = '[...document.querySelectorAll('+JSON.stringify(selector)+')].find(b=>!b.disabled && '+
      (label ? '(b.textContent.trim()==='+JSON.stringify(label)+' || b.ariaLabel==='+JSON.stringify(label)+')' : 'true')+')';
    await wait('!!'+code);
    const result = await js(`(()=>{
      const b=${code}; b.scrollIntoView({block:'nearest',behavior:'instant'});
      const r=b.getBoundingClientRect(), hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
      if (!b.contains(hit)) return hit?.outerHTML.slice(0,165)||'offscreen';
      b.focus(); b.click(); return 'ok';
    })()`);
    assert.equal(result,'ok',selector+' '+(label||'')+' center hit '+result);
    await sleep(80);
  };
  const key = async (key,ctrl=false) => {
    await js(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'${key}',ctrlKey:${ctrl},bubbles:true,cancelable:true}))`);
    await sleep(130);
  };
  const shot = async name => {
    const image = await wc.capturePage(undefined,{stayHidden:true, stayAwake:true});
    await fs.writeFile(path.join(output,name+'.png'),image.toPNG());
  };
  const measure = async name => {
    await sleep(520);
    await shot(name);
    const m = measurements[name] = await js('('+geometry+')()');
    assert.equal(m.overflow,0,JSON.stringify(m));
    assert.equal(m.clipped,0,JSON.stringify(m));
    assert.ok(m.dragFree && m.noDrag && m.controlsFree, JSON.stringify(m));
    assert.ok(m.island.y>=m.controls.height || m.island.x+m.island.width<m.controls.x, JSON.stringify(m));
    assert.deepEqual(m.missed,[],JSON.stringify(m));
    return m;
  };
  const open = async () => {await click('.island-title');await visible('.island-expanded');await sleep(475);};
  const tab = name => click('.island-toolbar [role=tab]',name);
  const action = name => click('#island-hub button', name);
  const move = (y,buttons=0,x='Math.min(innerWidth/2,innerWidth-184)') =>
    js("window.dispatchEvent(new PointerEvent('pointermove',{clientX:"+x+",clientY:"+y+",buttons:"+buttons+"}))");
  const hiddenPill = async () => {
    await visible('#island-hub[data-proximity=true][data-revealed=false][inert][aria-hidden=true]');
    await visible('.zenix-island-proximity-hint[aria-hidden=true]');
    await gone('.zenix-desktop-nav,.yz-lattice-search-zone,.island-expanded');
    await wait("getComputedStyle(document.querySelector('.zenix-dynamic-island-anchor')).opacity==='0'");
    assert.ok(await js("getComputedStyle(document.querySelector('.zenix-dynamic-island-anchor')).pointerEvents==='none'"));
    assert.ok(await js("!document.elementFromPoint(innerWidth/2,60).closest('#island-hub,.zenix-dynamic-island-anchor')"));
  };
  const reveal = async () => {
    await move(72);
    await visible('#island-hub[data-revealed=true]:not([inert]) .island-pill--proximity');
    await wait("getComputedStyle(document.querySelector('.zenix-dynamic-island-anchor')).opacity==='1'");
    await gone('.zenix-island-proximity-hint');
  };
  const jump = async () => {
    await reveal(); await click('.island-jump-trigger');
    await visible('.island-expanded #island-tab-1[aria-selected=true]');
  };
  const checkActions = async (selector,avoid) => {
    const inspect = (selector,avoid) => {
      const overlaps = (a,b) => a.left<b.right && b.left<a.right && a.top<b.bottom && b.top<a.bottom;
      const area = document.querySelector(selector);
      const rect = area.getBoundingClientRect();
      const blocked = [...document.querySelectorAll(avoid)].filter(node => overlaps(rect,node.getBoundingClientRect()));
      const buttons = [...area.querySelectorAll('button')];
      const missed = buttons.filter((button,index) => {
        const r = button.getBoundingClientRect();
        return r.left<0 || r.right>innerWidth || !button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)) ||
          button.scrollWidth>button.clientWidth || [...button.querySelectorAll('span,kbd')].some(n=>n.scrollWidth>n.clientWidth) ||
          buttons.slice(0,index).some(other => overlaps(r,other.getBoundingClientRect()));
      });
      return {width:innerWidth,rect:rect.toJSON(),blocked:blocked.map(n=>n.className),missed:missed.map(n=>n.ariaLabel)};
    };
    const m = await js('('+inspect+')('+JSON.stringify(selector)+','+JSON.stringify(avoid)+')');
    measurements[selector+'-'+m.width]=m;
    assert.deepEqual(m.blocked,[],JSON.stringify(m));
    assert.deepEqual(m.missed,[],JSON.stringify(m));
  };
  const tour = name => click('.zenix-island-tour button',name);
  const workspace = async (id,method) => {
    await visible('[data-workspace="'+id+'"]'); await sleep(450);
    const r=await measure(id.replace(':','-'));
    assert.ok(r.coverage<3);
    assert.equal(r.figure,null,'Idle companion must not cover workspace rows');
    assert.equal(await js("document.querySelector('.yz-workspace-page').getBoundingClientRect().top"),64);
    if (method==='key') await key('Escape');
    else if (method==='crumb') await click('.zenix-workspace-breadcrumb button');
    else await action('返回画布');
    await gone('.yz-workspace-page'); await sleep(350);
  };
  await fs.mkdir(output,{recursive:true});
  try {
    await win.loadURL(url);
    await visible('.zenix-island-tour');
    assert.deepEqual(await js('navigationFixture.initialKeys'),[]);
    await visible('.zenix-dynamic-island');
    await gone('.zenix-desktop-nav,.zenix-desktop-home,.zenix-desktop-dock,.zx-home-character');
    await js('('+wallpaper+')(false)');
    await visible('img.zenix-personal-media');
    await sleep(900);
    assert.equal(await js("document.activeElement.matches('.zenix-island-tour')"),true);
    for (const [i,title] of ['纯净壁纸舞台','顶部灵动岛中枢','极速搜歌与上手','随心切换与星音陪伴'].entries()) {
      assert.equal(await js("document.querySelector('#island-tour-title').textContent"),title);
      await shot('tour-'+(i+1));
      await tour(i<3?'下一步':'完成体验');
    }
    await gone('.zenix-island-tour');
    assert.equal(await js("localStorage.getItem('zenix.islandTour.v1')"),'done');
    assert.equal(await js("document.querySelectorAll('.assistant-corner-hitbox').length"),1);
    await click('.assistant-corner-hitbox');
    await visible('.assistant-corner-hitbox[aria-expanded=true]');
    await click('.assistant-corner-hitbox');
    await action('暂停');
    await gone('.island-expanded'); await action('播放');
    assert.equal(await js('navigationFixture.toggles'),2);
    for(const [width,height] of [[1440,900],[1000,720],[820,680]]) {
      win.setContentSize(width,height);
      await wait('innerWidth==='+width+' && innerHeight==='+height);
      const m = await measure(width+'-home');
      assert.ok(m.centerFree && m.coverage<3 && m.island.height===42 && m.island.y===10,JSON.stringify(m));
      assert.ok(m.figure && m.ambient.x+m.ambient.width<m.figure.x,JSON.stringify(m));
      assert.deepEqual(m.media,{x:0,y:0,width,height,opacity:'1',filter:'none',fit:'cover',shade:'.04'});
      await open();
      for(const [i,name] of ['播放','曲库','工具','画布'].entries()) {
        await tab(name);
        await visible('#island-tab-'+i+'[aria-selected=true]');
        const panel=await measure(width+'-tab-'+i);
        assert.equal(panel.island.width,700);
        if (!i) {
          await js(`var slider=document.querySelector('.island-progress input');
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(slider,'75');
            slider.dispatchEvent(new Event('input',{bubbles:true}));`);
          assert.equal(await js('navigationFixture.position'),75);
        }
      }
      await action('自选色彩'); await action('鼠尾草绿'); await action('极净');
      await visible('html[data-bg-clarity=pure]');
      if (width===820) await shot('820-color');
      await key('Escape'); await gone('.island-expanded'); await sleep(500);
      assert.ok(await js("document.activeElement.matches('.island-title')"));
    }
    await open(); await tab('曲库'); await action('音乐空间');
    await visible('.yz-player'); await gone('.zenix-desktop-nav');
    assert.equal(await js("getComputedStyle(document.querySelector('.yz-shell')).getPropertyValue('--desktop-nav-width').trim()"),'0px');
    // First use of the existing music space has its own display chooser.
    await visible('.space-display-onboarding-dialog'); await gone('#island-hub');
    await key('Escape'); await gone('.space-display-onboarding-dialog');
    await visible('.yz-player .yz-lattice-back'); await sleep(550); await hiddenPill(); await shot('space');
    await move(72,1); await move(24); await move(72,0,'innerWidth-80'); await sleep(100); await hiddenPill();
    // Dispatch from the actual tile under the cursor, not just the window.
    await js("document.elementFromPoint(innerWidth/2,72).dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:innerWidth/2,clientY:72}))");
    await visible('#island-hub[data-revealed=true] .island-search-trigger');
    for (const [width,height] of [[1440,900],[1000,720],[620,680],[430,680],[390,680],[360,680],[320,680],[820,680]]) {
      win.setContentSize(width,height);
      await wait('innerWidth==='+width); await reveal();
      const pill = await measure(width===820?'space-proximity-pill':'space-pill-'+width);
      assert.equal(pill.island.height,42);
      await checkActions('.island-pill--proximity','.yz-window-controls-zone,.yz-lattice-back');
      assert.equal(await js("document.querySelector('.island-search-trigger kbd').offsetWidth>0"),width>620);
    }
    await move(320); await sleep(80); await visible('[data-revealed=true] .island-jump-trigger');
    await hiddenPill(); await reveal();
    await click('.island-search-trigger'); await visible('.yz-search-layer'); await gone('#island-hub');
    await key('Escape'); await gone('.yz-search-layer'); await visible('.yz-player'); await hiddenPill();
    await jump(); await move(450);
    await measure('space-hub-expanded');
    assert.equal(await js("document.querySelector('.island-grid [data-current=true]')?.textContent"),'音乐空间');
    await key('Escape'); await hiddenPill(); await visible('.yz-player');
    await jump(); await action('音乐漫游'); await hiddenPill(); await reveal();
    assert.equal(await js("document.querySelector('.island-jump-trigger > span:last-of-type').textContent"),'音乐漫游');
    await jump();
    assert.equal(await js("document.querySelector('.island-grid [data-current=true]')?.textContent"),'音乐漫游');
    await js("document.querySelector('.zenix-island-backdrop').click()"); await hiddenPill();
    await jump(); await action('音乐空间'); await hiddenPill();
    await jump(); await action('本地曲库');
    await visible('[data-workspace="library:library"]'); await gone('.island-expanded'); await sleep(500);
    await open(); await tab('曲库');
    assert.equal(await js("document.querySelector('.island-grid [data-current=true]')?.textContent"),'本地曲库');
    await action('音乐空间'); await visible('.yz-player'); await hiddenPill();
    await sleep(480);
    await js("document.querySelector('.yz-lattice-mini-focus').click()");
    await sleep(70); await js("document.querySelector('.yz-lattice-mini-focus').click()");
    await visible('.yz-lattice.is-immersive .yz-immersive-top-actions'); await sleep(480);
    await gone('#island-hub,.zenix-island-proximity-hint');
    await checkActions('.yz-immersive-top-actions','.yz-pure-pages,.yz-window-controls-zone');
    await shot('cover-actions');
    await click('.yz-immersive-top-actions button','切换模式与歌单');
    await visible('.island-expanded #island-tab-1[aria-selected=true]');
    await key('Escape'); await gone('#island-hub'); await visible('.yz-lattice.is-immersive');
    await click('.yz-pure-pages button','纯净歌词'); await visible('.is-pure-lyrics'); await gone('.yz-page-grid-mask');
    await gone('.yz-immersive-top-actions,#island-hub,.zenix-island-proximity-hint');
    await click('.pure-side-handle'); await sleep(450); await shot('pure-actions');
    await click('.pure-side-actions button','切换模式与歌单'); await visible('.island-expanded');
    await key('Escape'); await gone('#island-hub'); await visible('.is-pure-lyrics');
    await click('.pure-side-handle'); await sleep(400); await click('.pure-side-actions button','切换模式与歌单');
    await action('音乐空间'); await gone('.is-immersive,.island-expanded'); await hiddenPill();
    await key('Escape'); await gone('.yz-player'); await visible('.island-title'); await sleep(500);
    await open(); await tab('曲库'); await action('本地曲库'); await workspace('library:library','key');
    await open(); await tab('曲库'); await action('我的歌单'); await workspace('collection:playlists','crumb');
    await open(); await tab('曲库'); await action('慢慢听'); await workspace('collection:personal-list','home');
    await open(); await tab('工具'); await action('缓存与任务'); await workspace('tool:tasks','key');
    await open(); await tab('工具');
    assert.equal(await js("document.querySelector('.island-tools button').textContent"),'缓存与任务');
    await action('搜索 (Ctrl K)'); await visible('.yz-search-layer input'); await key('Escape');
    await gone('.yz-search-layer'); await gone('.island-expanded');
    await key('k',true); await visible('.yz-search-layer input'); await key('Escape'); await gone('.yz-search-layer');
    await open();
    assert.equal(await js("getComputedStyle(document.querySelector('.zenix-island-backdrop')).backgroundColor"),'rgba(0, 0, 0, 0)');
    await js("document.elementFromPoint(100,innerHeight-60).click()");
    await gone('.island-expanded'); await sleep(480);
    await open(); await action('播放队列'); await visible('.yz-scrim');
    await sleep(420); await key('Escape'); await gone('.yz-scrim');
    await open(); await action('新手教程'); await tour('下一步'); await tour('上一步'); await tour('跳过引导');
    await gone('.zenix-island-tour');
    await open(); await tab('画布'); await action('经典侧边栏');
    await visible('.zenix-desktop-nav'); await visible('.zenix-desktop-dock'); await gone('#island-hub');
    assert.equal(await js("localStorage.getItem('zenix.desktopLayout.v1')"),'classic');
    await sleep(500); await shot('classic');
    await click('[data-destination=settings]'); await visible('#settings-tab-space'); await sleep(450);
    await click('#settings-tab-space'); await sleep(350); await shot('layout');
    await click('.island-layout-choice button','灵动岛画布');
    await gone('.zenix-desktop-nav'); await gone('.zenix-island-tour');
    await click('#settings-tab-data'); await sleep(350);
    await click('[aria-label="重看灵动岛新手引导"]');
    await visible('.zenix-island-tour'); await gone('.yz-settings-layer');
    await key('Escape'); await gone('.zenix-island-tour');
    await js('('+wallpaper+')(true)');
    await wait("document.querySelector('video.zenix-personal-media')?.currentTime>0");
    const video = await measure('820-video');
    assert.equal(video.media.filter,'none');
    assert.equal(video.media.width,820); assert.equal(video.media.height,680);
    await js("document.documentElement.dataset.theme='light'");
    await open(); await measure('820-light'); await key('Escape'); await sleep(500);
    await wc.debugger.attach('1.3');
    await wc.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    await wait("getComputedStyle(document.querySelector('.island-meter i')).animationName==='none'");
    await open(); await key('Escape'); await gone('.island-expanded');
    await open(); await tab('曲库'); await action('音乐空间'); await hiddenPill();
    assert.equal(await js("getComputedStyle(document.querySelector('.zenix-dynamic-island-anchor')).transitionDuration"),'0s');
    win.setContentSize(320,680); await wait('innerWidth===320'); await jump();
    await measure('space-expanded-320');
    await key('Escape'); await hiddenPill();
    win.setContentSize(820,680); await wait('innerWidth===820');
    wc.debugger.detach();
    await win.loadURL(url+'?cold');
    await visible('.island-title'); await gone('.zenix-island-tour');
    await open(); await visible('.island-cold'); await shot('cold');
    await action('导入本地音乐');
    assert.ok(await js("navigationFixture.calls.some(c=>c.operation==='importFolder')"));
    await action('添加音乐源'); await visible('#settings-tab-sources[aria-selected=true]');
    assert.deepEqual(errors,[]);
    console.log('ISLAND_PASS',JSON.stringify([1440,1000,820].map(width=>measurements[width+'-home'].coverage)));
  } catch (error) {
    await shot('failure'); throw error;
  } finally {
    await fs.writeFile(path.join(output,'geometry.json'),JSON.stringify({measurements,errors},null,2));
    win.destroy();
  }
}).then(()=>app.exit(0),error=>{console.error(error);app.exit(1);});
