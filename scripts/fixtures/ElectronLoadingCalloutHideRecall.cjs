const {app, BrowserWindow} = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {ZENIX_TEST_USER_DATA:dir, ZENIX_TEST_UI_URL:url, ZENIX_RECALL_EVIDENCE:output = dir} = process.env;
if (!dir || !url) throw Error('An isolated profile and fixture URL are required');
app.setPath('userData', dir);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('force-device-scale-factor','1');
const sleep = ms => new Promise(resolve => setTimeout(resolve,ms));
const hide = '[aria-label="隐藏加载进度"]';
const recall = '[aria-label="召回加载进度并回归当前歌曲"]';

function inspect(selector) {
  const node = document.querySelector(selector);
  if (!node) return null;
  const {x,y,width,height} = node.getBoundingClientRect();
  const hit = document.elementFromPoint(x+width/2,y+height/2);
  return {x,y,width,height,hit:node.contains(hit),blockedBy:node.contains(hit)?undefined:hit?.className,
    overflow:node.scrollWidth-node.clientWidth, viewport:[innerWidth,innerHeight]};
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({show:false,frame:false,width:1100,height:850,useContentSize:true,
    webPreferences:{offscreen:true,sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
  const wc = win.webContents;
  wc.setAudioMuted(true);
  const errors=[], measurements={};
  wc.on('console-message',({level,message})=>{
    if (level==='error'||/violates the following Content Security Policy/i.test(message)) errors.push(message);
  });
  const js = code => wc.executeJavaScript(code,true);
  const query = selector => 'document.querySelector('+JSON.stringify(selector)+')';
  const wait = async code => {
    for (let i=0;i<180;i++) {
      if (await js(code)) return;
      await sleep(40);
    }
    throw Error('Timeout: '+code+' '+await js('document.body.innerText.slice(0,350)')+' '+errors.slice(0,2));
  };
  const visible = s => wait('!!'+query(s));
  const gone = s => wait('!'+query(s));
  const rect = selector => js('('+inspect+')('+JSON.stringify(selector)+')');
  const check = async (selector,min=1) => {
    const r = await rect(selector);
    assert.ok(r && r.hit && r.width>=min && r.height>=min && r.x>=-1 && r.y>=-1 &&
      r.x+r.width<=r.viewport[0]+1 && r.y+r.height<=r.viewport[1]+1,selector+' '+JSON.stringify(r));
    return r;
  };
  const click = async (selector,twice=false) => {
    await visible(selector); await check(selector);
    await js(query(selector)+'.click()');
    if (twice) await js(query(selector)+'.click()');
    await sleep(105);
  };
  const shot = async name => {
    const image = await wc.capturePage(undefined,{stayHidden:true,stayAwake:true});
    await fs.writeFile(path.join(output,name+'.png'),image.toPNG());
  };
  async function run(mobile,island) {
    const prefix = (mobile?'mobile':'desktop')+(island?'-island':'-classic');
    const bar = mobile?'.mini-info':'.yz-playerbar-track';
    const ambient = mobile?'.m-island-ambient':'.zenix-island-ambient';
    const status = mobile?'.mobile-source-status':'.zenix-source-callout';
    const sticker = mobile?'.space-sticker':'.yz-sticker';
    const viewport = mobile?'.space-viewport':'.yz-sticker-viewport';
    const current = sticker+'.is-expanded.is-current';
    const mode = island?'island':'classic';
    const interruption = () => js(mobile
      ? 'fixture.calls.filter(c=>["toggle","stop","play"].includes(c.action)).length'
      : 'navigationFixture.cancellations+navigationFixture.toggles+navigationFixture.plays.length');
    await win.loadURL(new URL('/setup',url).href);
    await js(`localStorage.clear();
      localStorage.setItem('zenix.desktopLayout.v1','${mode}');
      localStorage.setItem('zenix.mobileLayout.v1','${mode}');
      localStorage.setItem('zenix.islandTour.v1','done');
      localStorage.setItem('zenix.mobileIslandTour.v1','done');
      localStorage.setItem('zenix.mobileIslandTour.v2','done');
      localStorage.setItem('zenix.space.presentation.v2',JSON.stringify({schema:2,mode:'sticker',cardScale:1}));
      sessionStorage.setItem('zenix.coldBoot.completed','1');`);
    win.setContentSize(mobile?390:1100,820);
    await win.loadURL(url+(mobile?'mobile-playback-ui.html':'dynamic-island.html'));
    await visible(island?ambient:bar);
    await sleep(800);
    const start = Date.now();
    const publish = async (phase,offset=0) => {
      const value = phase ? JSON.stringify({phase,message:phase==='failed'?'播放失败':'正在加载音乐 · 正在连接备用音源',startedAt:start+offset}) : 'undefined';
      await js(mobile ? 'fixture.setSnapshot({playback:{...fixture.state.playback,sourceActivity:'+value+'}})'
        : 'navigationFixture.setSourceActivity('+value+')');
      await sleep(300);
    };
    const before = await interruption();
    const verifyCenter = async name => {
      await visible(status); await visible(current); await sleep(980);
      const view = await rect(viewport), song = await rect(current);
      const dx = song.x+song.width/2-view.x-view.width/2, dy = song.y+song.height/2-view.y-view.height/2;
      const panel = await rect(status);
      measurements[name] = {view,song,dx,dy,panel};
      if (mobile && island) {
        assert.equal(panel.viewport[1] - panel.y - panel.height, 20, 'island feedback floats above the gesture area');
        assert.ok(panel.y >= song.y+song.height, 'feedback clears the entire centered sticker');
      } else {
        assert.ok(panel.y+panel.height<song.y+song.height/2,'status clear of current sticker center');
      }
      await shot(name);
      assert.ok(Math.abs(dx)<=6 && Math.abs(dy)<=6, name+' '+JSON.stringify(measurements[name]));
      assert.equal(await interruption(),before);
      await check(hide,mobile?44:1);
    };
    await publish('resolving');
    await visible(hide);
    const sizes = island ? (mobile?[430,390,360,320]:[1100]) : (mobile?[430,390,360,320]:[1000,860,390,320]);
    for (const width of sizes) {
      win.setContentSize(width,820);
      await wait('innerWidth==='+width); await sleep(330);
      const name = prefix+'-'+width;
      await shot(name);
      const panel = await rect(status);
      assert.ok(panel.x>=-1 && panel.x+panel.width<=width+1 && panel.overflow<=1,JSON.stringify(panel));
      measurements[name] = {panel,hide:await check(hide,mobile?44:1),
        stop:await check(mobile?'.source-status-actions > button:first-child':'[aria-label="取消本次加载"]',mobile?44:1)};
    }
    if (!mobile) {win.setContentSize(1100,820); await sleep(350);}
    await js(`${query(hide)}.focus();document.documentElement.dataset.uiMotion='reduced'`);
    assert.equal(await js('document.activeElement.matches('+JSON.stringify(hide)+')'),true);
    await click(hide); await gone(status);
    await publish('buffering'); await gone(status);
    assert.equal(await interruption(),before);
    await visible(island?recall:bar+' [data-loading-hidden=true]');
    const spinner = island?recall+' svg':bar+' [data-loading-hidden=true]';
    await wait("getComputedStyle("+query(spinner)+").animationName==='none'");
    await js("document.documentElement.dataset.uiMotion='full'");
    await shot(prefix+'-hidden');
    if (island) {
      const trigger=mobile?'.m-island-trigger':'.island-title';
      await check(recall,mobile?44:1);
      await click(trigger); await sleep(520);
      await check(recall,mobile?44:1);
      await shot(prefix+'-expanded');
      await click(recall); await verifyCenter(prefix+'-expanded-return');
      await click(mobile?'[aria-label="返回纯净画布"]':'.yz-lattice-back'); await visible(ambient); await sleep(600);
      await click(hide); await click(ambient);
      await verifyCenter(prefix+'-ambient-return');
      await click(mobile?'[aria-label="返回纯净画布"]':'.yz-lattice-back'); await visible(ambient); await sleep(600);
      await click(hide); await click(recall);
      await verifyCenter(prefix+'-compact-return');
    } else {
      await click(bar); await verifyCenter(prefix+'-return');
      if (!mobile) {
        win.setContentSize(320,820); await sleep(500);
        const panel = await rect(status);
        const back = await check('.yz-lattice-back');
        const nav = await rect('.zenix-desktop-nav');
        assert.ok(panel.x>=nav.x+nav.width && panel.y>=back.y+back.height);
        await check(hide,44);
        assert.equal(await js(query(status)+'.textContent.includes("NaN")'),false);
        await shot('desktop-player-320');
      }
      await click(hide);
      const mini = mobile?bar:'.yz-lattice-mini-focus';
      await visible(mini+' [data-loading-hidden=true]');
      if (!mobile) {
        await check(mini);
        await shot('desktop-mini-320');
        win.setContentSize(1100,820); await sleep(500);
      }
      await js(query(sticker+':not(.is-current)'+(mobile?' .space-poster':''))+'.click()');
      await gone(current); await sleep(800); await shot(prefix+'-away');
      await click(mini); await verifyCenter(prefix+'-recenter');
      await click(hide);
      await click(mini,true);
      await visible(mobile?'.mobile-full-player .mobile-source-status':'.yz-lattice.is-immersive');
      await visible(status); await sleep(600);
      await shot(prefix+'-full');
      if (mobile) {
        await click(hide); await gone(status); await click('[aria-label="收起"]'); await gone('.mobile-full-player');
        await gone(status); await sleep(400); await click(bar); await visible(status);
      } else {
        await click(mini); await gone('.yz-lattice.is-immersive');
      }
    }
    await click(hide); await publish('resolving',1); await visible(status);
    await click(hide); await publish('failed',1); await visible(status);
    await gone(hide); await click('[aria-label="关闭播放错误"]'); await gone(status);
    await publish('resolving',2); await visible(hide); await click(hide);
    await publish(null); await gone(status); await gone('[data-loading-hidden=true]');
    await publish('connecting',2); await visible(hide);
    assert.equal(await interruption(),before);
    await click(mobile?'.source-status-actions > button:first-child':'[aria-label="取消本次加载"]');
    assert.equal(await interruption(),before+1);
  }
  await fs.mkdir(output,{recursive:true});
  try {
    for (const mobile of [false,true]) for (const island of [false,true]) await run(mobile,island);
    await require('./MobileEdgeChecks.cjs')({win,url,js,wait,visible,gone,rect,click,sleep,shot,output});
    assert.deepEqual(errors,[]);
    console.log('RECALL_PASS '+Object.keys(measurements).length);
  } catch (error) {
    await shot('failure'); throw error;
  } finally {
    await fs.writeFile(path.join(output,'geometry.json'),JSON.stringify({measurements,errors},null,2)); win.destroy();
  }
}).then(()=>app.exit(0),error=>{console.error(error);app.exit(1);});
