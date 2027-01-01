const captureOffscreen = require('./captureOffscreen.cjs');
const {app, BrowserWindow} = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

if (!process.env.ZENIX_TEST_USER_DATA || !process.env.ZENIX_TEST_UI_URL) throw Error('Isolated version layout fixture is required');
const mode = process.env.ZENIX_VERSION_LAYOUT_MODE || 'desktop';
const userData = process.env.ZENIX_TEST_USER_DATA;
app.setPath('userData', userData);
app.disableHardwareAcceleration();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

app.whenReady().then(async () => {
  const window = new BrowserWindow({
    show: false,
    useContentSize: true,
    width: mode === 'mobile' ? 390 : 760,
    height: mode === 'mobile' ? 820 : 620,
    webPreferences: {
      offscreen: true,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  const evaluate = code => window.webContents.executeJavaScript(code, true);
  const wait = async code => {
    for (let index = 0; index < 160; index += 1) {
      if (await evaluate(code)) return;
      await sleep(50);
    }
    throw Error('Version layout timeout: ' + code);
  };
  const resize = async (width, height) => {
    window.setContentSize(width, height);
    const actual = window.getContentSize();
    await wait(`Math.abs(innerWidth-${actual[0]})<=1&&Math.abs(innerHeight-${actual[1]})<=1`);
  };
  const measure = () => evaluate(`(()=>{
    const sticker=document.querySelector(${JSON.stringify(mode === 'mobile' ? '.space-sticker.is-expanded' : '.yz-sticker.is-expanded')});
    const version=sticker?.querySelector('.track-versions-trigger');
    const title=sticker?.querySelector(${JSON.stringify(mode === 'mobile' ? '.space-song' : '.yz-sticker-focus-meta')});
    const container=sticker?.querySelector(${JSON.stringify(mode === 'mobile' ? '.sticker-toolbar' : '.yz-sticker-focus-controls')});
    if(!sticker||!version||!title||!container)return{missing:true};
    const rect=element=>{const value=element.getBoundingClientRect();return{left:value.left,top:value.top,right:value.right,bottom:value.bottom,width:value.width,height:value.height};};
    const overlap=(first,second)=>!(first.right<=second.left||second.right<=first.left||first.bottom<=second.top||second.bottom<=first.top);
    const versionRect=rect(version),stickerRect=rect(sticker),containerRect=rect(container),titleRect=rect(title);
    const others=[...container.querySelectorAll('button:not(.track-versions-trigger),input')].map(element=>({label:element.getAttribute('aria-label')||element.tagName,rect:rect(element)})).filter(item=>item.rect.width>1&&item.rect.height>1);
    const center=document.elementFromPoint(versionRect.left+versionRect.width/2,versionRect.top+versionRect.height/2);
    return {
      viewport:{width:innerWidth,height:innerHeight},sticker:stickerRect,container:containerRect,version:versionRect,title:titleRect,others,
      textClipped:version.scrollWidth>version.clientWidth+1||version.scrollHeight>version.clientHeight+1,
      insideSticker:versionRect.left>=stickerRect.left-.5&&versionRect.right<=stickerRect.right+.5&&versionRect.top>=stickerRect.top-.5&&versionRect.bottom<=stickerRect.bottom+.5,
      insideViewport:versionRect.left>=-.5&&versionRect.right<=innerWidth+.5&&versionRect.top>=-.5&&versionRect.bottom<=innerHeight+.5,
      insideContainer:versionRect.left>=containerRect.left-.5&&versionRect.right<=containerRect.right+.5&&versionRect.top>=containerRect.top-.5&&versionRect.bottom<=containerRect.bottom+.5,
      overlapsOther:others.some(item=>overlap(versionRect,item.rect)),
      overlapsTitle:overlap(versionRect,titleRect),
      centerReachable:Boolean(center&&version.contains(center)),
      text:version.textContent,
    };
  })()`);
  const checkCase = async (width, height, current) => {
    await resize(width, height);
    if (mode === 'mobile') {
      await evaluate('window.versionLayoutFixture.setCurrent(' + current + ')');
    } else {
      await evaluate(`(()=>{window.versionLayoutFixture.setCurrent(${current});return true})()`);
    }
    await sleep(850);
    await wait(`!!document.querySelector(${JSON.stringify(mode === 'mobile' ? '.space-sticker.is-expanded .track-versions-trigger' : '.yz-sticker.is-expanded .track-versions-trigger')})`);
    const layout = await measure();
    if (mode === 'desktop') await require('./checkStickerControls.cjs')(evaluate, current);
    const failed = [];
    for (const key of ['textClipped','overlapsOther','overlapsTitle']) if (layout[key]) failed.push(key);
    for (const key of ['insideSticker','insideViewport','insideContainer','centerReachable']) if (!layout[key]) failed.push(key);
    assert.deepEqual(failed, [], `${mode} version controls at ${width}x${height} (${current ? 'current' : 'not-current'}): ${JSON.stringify(layout)}`);
    assert.equal(layout.text, '版本与来源 (4)');
    const shot = path.join(userData, `${mode}-version-controls-${width}x${height}-${current ? 'current' : 'not-current'}.png`);
    await fs.writeFile(shot, await captureOffscreen(window.webContents));
  };

  await window.loadURL(process.env.ZENIX_TEST_UI_URL);
  await wait('!!window.versionLayoutFixture&&!!document.querySelector(".track-versions-trigger")');
  if (mode === 'mobile') {
    await wait('!!document.querySelector(".space-sticker.is-expanded .track-versions-trigger")');
    for (const width of [320, 360]) {
      await checkCase(width, 820, false);
      await checkCase(width, 820, true);
    }
  } else {
    await wait('!!document.querySelector(".yz-sticker.is-expanded .track-versions-trigger")');
    for (const [width, height] of [[526, 330], [760, 620], [320, 620], [360, 720], [390, 800], [430, 860], [1200, 800]]) {
      await checkCase(width, height, false);
      await checkCase(width, height, true);
    }
  }
  console.log(`VERSION_LAYOUT_${mode.toUpperCase()}_PASS`);
  app.exit(0);
}).catch(error => {
  console.error(error);
  app.exit(1);
});
