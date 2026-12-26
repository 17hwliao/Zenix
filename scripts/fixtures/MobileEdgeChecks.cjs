const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

module.exports = async function mobileEdgeChecks({win,url,js,wait,visible,gone,rect,click,sleep,shot,output}) {
  const records = [];
  const back = async () => {
    await js("document.dispatchEvent(new Event('zenix-back'))");
    await sleep(550);
  };
  const exits = () => js("fixture.calls.filter(call=>call.action==='exit').length");
  async function launch(layout,mode) {
    await win.loadURL(new URL('/setup',url).href);
    await js(`localStorage.clear();
      localStorage.setItem('zenix.mobileLayout.v1','${layout}');
      localStorage.setItem('zenix.mobileIslandTour.v2','done');
      localStorage.setItem('zenix.space.presentation.v2',JSON.stringify({schema:2,mode:'${mode}',cardScale:1}));
      sessionStorage.setItem('zenix.coldBoot.completed','1');`);
    win.setContentSize(360,792);
    await win.loadURL(url+'mobile-playback-ui.html');
    await visible('.zenix-mobile.page-home');
    await js(`document.documentElement.style.setProperty('--zenix-safe-top','40px');
      document.documentElement.style.setProperty('--zenix-safe-bottom','24px');
      window.dispatchEvent(new CustomEvent('zenix-safe-area'))`);
    await sleep(650);
  }
  async function measure(page,width,selectors,fullBleed) {
    win.setContentSize(width,792);
    await wait('innerWidth==='+width);
    await sleep(420);
    const items={};
    for (const selector of selectors) items[selector]=await rect(selector);
    const name = 'edge-'+page+'-'+width;
    records.push({name,items});
    await shot(name);
    await fs.writeFile(path.join(output,'edge-geometry.json'),JSON.stringify(records,null,2));
    for (const selector of fullBleed) {
      const box = items[selector];
      assert.deepEqual([box.x,box.y,box.width,box.height],[0,0,width,792],name+' '+selector);
    }
    if (items['.m-island-anchor']) {
      const island=items['.m-island-anchor'];
      assert.equal(island.y,48,name);
      assert.ok(island.hit && island.x>=0 && island.x+island.width<=width,name);
      assert.equal(await js("getComputedStyle(document.querySelector('.m-island-anchor')).position"),'fixed');
    }
    assert.ok(await js("document.documentElement.scrollWidth<=innerWidth"),name+' horizontal overflow');
    return items;
  }
  await launch('island','sticker');
  const home=['.mobile-backdrop','.mobile-system-contrast','.m-island-anchor','.m-island-ambient'];
  const stage=['.mobile-space','.space-viewport','.mobile-backdrop'];
  for(const width of [430,390,360,320]) {
    const m=await measure('home',width,home,['.mobile-backdrop']);
    assert.equal(m['.mobile-system-contrast'].height,48);
    assert.ok(m['.m-island-ambient'].hit);
    assert.ok(m['.m-island-ambient'].y+m['.m-island-ambient'].height<=768);
  }
  await click('.m-island-trigger'); await back(); await gone('.m-island-expanded');
  await click('.m-island-ambient'); await visible('.space-viewport'); await sleep(600);
  for(const width of [430,390,360,320]) {
    const m=await measure('space',width,[...stage,'.m-island-anchor','.mobile-roaming','.space-caption'],stage);
    const caption=m['.space-caption'];
    assert.ok(caption && caption.x>=12 && caption.x+caption.width<=width-12 && caption.y>=92);
    const roam=m['.mobile-roaming'];
    assert.ok(roam && roam.hit && Math.abs(792-roam.y-roam.height-40)<1);
  }
  await back(); await visible('.zenix-mobile.page-home');
  await click('.m-island-pill [aria-label="搜索音乐"]'); await visible('.mobile-search');
  assert.ok((await rect('.mobile-search')).y>=40);
  assert.equal(await js("Boolean(document.querySelector('.m-island-anchor'))"),false,'floating island yields to open search overlay');
  assert.equal(await js("(()=>{const input=document.querySelector('.mobile-search input');if(!input)return false;const r=input.getBoundingClientRect();const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return Boolean(hit&&(hit===input||input.contains(hit)));})()"),true,'search input must be directly hittable without island overlap');
  await back(); await gone('.mobile-search');
  await visible('.m-island-anchor');
  for (const [label,page] of [['音乐源管理','sources'],['系统设置','settings']]) {
    await click('.m-island-trigger'); await visible('#m-island-tab-2'); await click('#m-island-tab-2');
    await visible('.m-island-tools-grid');
    await js(`[...document.querySelectorAll('.m-island-tools-grid button')].find(b=>b.textContent==='${label}').click()`);
    await visible('.zenix-mobile.page-'+page); await sleep(500);
    await measure(page,320,['.mobile-backdrop','.m-island-anchor','.mobile-content'],['.mobile-backdrop']);
    await back(); await visible('.zenix-mobile.page-home');
  }
  await js("window.dispatchEvent(new Event('zenix-open-assistant-stats'))");
  await visible('.zenix-tools'); await back(); await gone('.zenix-tools');
  await js("window.dispatchEvent(new CustomEvent('zenix-open-workbench',{detail:{tab:'tasks'}}))");
  await visible('.zenix-feature-workbench'); await back(); await gone('.zenix-feature-workbench');
  await js("window.dispatchEvent(new Event('zenix-assistant-conversation'))");
  await visible('.assistant-chat'); await back(); await gone('.assistant-chat');
  assert.equal(await exits(),0);
  await back(); assert.equal(await exits(),1,'one system back backgrounds the home screen');

  await launch('island','list');
  await click('.m-island-ambient'); await visible('.mobile-space-presentation-stage'); await sleep(550);
  const list=await measure('list',360,[...stage,'.m-island-anchor','.mobile-space-presentation-shell','.mobile-roaming'],stage);
  const shell=list['.mobile-space-presentation-shell'];
  assert.equal(shell.y,106);
  assert.ok(shell.y+shell.height<=list['.mobile-roaming'].y+1);
  await back(); await visible('.zenix-mobile.page-home');
  await back(); assert.equal(await exits(),1);

  await launch('classic','sticker');
  const classic=await measure('classic',360,['.mobile-backdrop','.mobile-header .brand','.mobile-nav','.mobile-mini'],['.mobile-backdrop']);
  assert.ok(classic['.mobile-header .brand'].y>=40);
  assert.ok(classic['.mobile-nav'].y+classic['.mobile-nav'].height<=768);
  await click('.mini-info',true); await visible('.mobile-full-player'); await sleep(550);
  const player=await measure('full',360,['.mobile-full-player','.mobile-full-player header'],['.mobile-full-player']);
  assert.ok(player['.mobile-full-player header'].y>=40);
  await back(); await gone('.mobile-full-player');
  assert.equal(await exits(),0);
  await back(); assert.equal(await exits(),1);
  console.log('MOBILE_EDGE_PASS',records.length);
};
