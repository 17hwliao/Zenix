const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

const profile = process.env.PQ_PROFILE;
if (profile) app.setPath('userData', path.join(profile, 'userdata'));

const shotDir = process.env.PQ_SHOT_DIR || '';
if (shotDir) fs.mkdirSync(shotDir, { recursive: true });

async function shot(win, name) {
  if (!shotDir) return;
  await win.webContents.executeJavaScript('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
  await new Promise(r => setTimeout(r, 120));
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(shotDir, name), img.toPNG());
}

async function waitFor(win, fnSource, timeoutMs = 15000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const val = await win.webContents.executeJavaScript(`(${fnSource})()`);
    if (val) return val;
    await new Promise(r => setTimeout(r, 70));
  }
  throw new Error('Timed out waiting for: ' + label);
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 390,
    height: 844,
    useContentSize: true,
    show: false,
    paintWhenInitiallyHidden: true,
    backgroundColor: '#11141d',
    webPreferences: {
      contextIsolation: false,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  const errors = [];
  win.webContents.on('console-message', event => {
    const msg = event?.message || String(event || '');
    if ((event?.level === 'error' || event?.level >= 3) && !msg.includes('ws://127.0.0.1:') && !msg.includes('WebSocket') && !msg.includes('[vite]')) {
      errors.push(msg);
    }
  });

  await win.loadURL(process.env.PQ_URL);
  await waitFor(win, () => Boolean(document.querySelector('.sticker-toolbar .playback-quick-trigger') && document.querySelector('.sticker-toolbar .track-versions-trigger')), 15000, 'mobile toolbar ready');

  // 1. Mobile toolbar layout: compact "版本与来源", playback config button directly to its left, zero overlap
  const mobileBar = await win.webContents.executeJavaScript(`(() => {
    const toolbar = document.querySelector('.sticker-toolbar');
    const trigger = toolbar.querySelector('.playback-quick-trigger');
    const version = toolbar.querySelector('.track-versions-trigger');
    const tr = toolbar.getBoundingClientRect();
    const pr = trigger.getBoundingClientRect();
    const vr = version.getBoundingClientRect();
    return {
      toolbarW: tr.width,
      trigger: { left: pr.left, right: pr.right, top: pr.top, bottom: pr.bottom, width: pr.width },
      version: { left: vr.left, right: vr.right, top: vr.top, bottom: vr.bottom, width: vr.width },
      versionClipped: version.scrollWidth > version.clientWidth + 1,
      overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
    };
  })()`);
  assert.equal(mobileBar.versionClipped, false, 'Version pill must not clip text');
  assert.equal(mobileBar.overflowX, false, 'Mobile page must not overflow horizontally');
  assert.ok(mobileBar.version.width < mobileBar.toolbarW * 0.48, `Version pill should be compact: ${JSON.stringify(mobileBar)}`);
  assert.ok(mobileBar.trigger.right <= mobileBar.version.left + 0.5, `Playback config button must sit to the left of version pill: ${JSON.stringify(mobileBar)}`);
  assert.ok(Math.abs(mobileBar.trigger.top - mobileBar.version.top) <= 4, 'Trigger and version pill should sit on same horizontal row');
  await shot(win, '01-mobile-toolbar.png');

  // 2. Open playback quick panel & exercise Queue, Mode, Volume, Speed, A-B loop
  await win.webContents.executeJavaScript(`document.querySelector('.playback-quick-trigger').click()`);
  await waitFor(win, () => Boolean(document.querySelector('.playback-quick-modal[open]')), 5000, 'playback modal open');

  // Toggle shuffle + switch repeat to one
  await win.webContents.executeJavaScript(`(() => {
    const buttons = [...document.querySelectorAll('.playback-quick-card button')];
    buttons.find(b => b.textContent.includes('随机播放')).click();
    buttons.find(b => b.textContent.trim() === '单曲循环').click();
    buttons.find(b => b.textContent.trim() === '1.25×').click();
  })()`);
  await waitFor(win, () => window.state.shuffle === true && window.state.repeat === 'one' && window.state.practice.rate === 1.25, 5000, 'mode & speed updated');

  // Adjust volume slider
  await win.webContents.executeJavaScript(`(() => {
    const slider = document.querySelector('input[aria-label="播放音量"]');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(slider, '0.45');
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    slider.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor(win, () => Math.abs(window.state.volume - 0.45) < 0.02, 5000, 'volume updated');

  // Set A to current (42.5s), advance position to 78.0s, set B to current, start A-B loop
  await win.webContents.executeJavaScript(`(() => {
    const setBtns = [...document.querySelectorAll('.playback-quick-ab-btns button')].filter(b => b.textContent.trim() === '设为当前');
    setBtns[0].click();
  })()`);
  await waitFor(win, () => document.querySelector('output[data-ab="start"]')?.textContent?.trim() === '0:42.5', 5000, 'A set to current');

  await win.webContents.executeJavaScript(`window.setPosition(78)`);
  await new Promise(r => setTimeout(r, 80));
  await win.webContents.executeJavaScript(`(() => {
    const setBtns = [...document.querySelectorAll('.playback-quick-ab-btns button')].filter(b => b.textContent.trim() === '设为当前');
    setBtns[1].click();
  })()`);
  await waitFor(win, () => document.querySelector('output[data-ab="end"]')?.textContent?.trim() === '1:18', 5000, 'B set to current');

  await win.webContents.executeJavaScript(`document.querySelector('.playback-quick-primary').click()`);
  await waitFor(win, () => window.state.practice.loop && window.state.practice.loop.start === 42.5 && window.state.practice.loop.end === 78, 5000, 'A-B loop started');
  await shot(win, '02-mobile-dialog-ab.png');

  // Stop A-B loop
  await win.webContents.executeJavaScript(`document.querySelector('.playback-quick-danger').click()`);
  await waitFor(win, () => window.state.practice.loop === null, 5000, 'A-B loop stopped');

  await win.webContents.executeJavaScript('window.switchVersion()');
  await waitFor(win, () => document.querySelector('output[data-ab="start"]')?.textContent?.trim() === '0:00' &&
    document.querySelector('output[data-ab="end"]')?.textContent?.trim() === '0:12', 5000, 'new version resets and clamps A-B');
  // Click open queue button -> closes modal & calls onOpenQueue
  await win.webContents.executeJavaScript(`document.querySelector('.playback-quick-queue-btn').click()`);
  await waitFor(win, () => !document.querySelector('.playback-quick-modal[open]') && window.state.queueOpened === 1, 5000, 'queue opened');

  // 3. Desktop mode check (1280x720)
  win.setContentSize(1280, 720);
  await win.webContents.executeJavaScript(`window.setMobile(false)`);
  await waitFor(win, () => Boolean(document.querySelector('.yz-sticker-focus-bar .playback-quick-trigger') && document.querySelector('.yz-sticker-focus-bar .track-versions-trigger')), 5000, 'desktop toolbar ready');

  const desktopBar = await win.webContents.executeJavaScript(`(() => {
    const trigger = document.querySelector('.yz-sticker-focus-bar .playback-quick-trigger').getBoundingClientRect();
    const version = document.querySelector('.yz-sticker-focus-bar .track-versions-trigger').getBoundingClientRect();
    return { triggerRight: trigger.right, versionLeft: version.left, versionW: version.width };
  })()`);
  assert.ok(desktopBar.triggerRight <= desktopBar.versionLeft + 0.5, 'Desktop playback button must sit left of version pill');
  await win.webContents.executeJavaScript(`document.querySelector('.playback-quick-trigger').click()`);
  await waitFor(win, () => Boolean(document.querySelector('.playback-quick-modal[open]')), 5000, 'desktop playback modal open');
  await shot(win, '03-desktop-dialog.png');

  assert.equal(errors.length, 0, 'Zero console errors expected: ' + errors.join(' | '));
  console.log('PLAYBACK_QUICK_PASS');
  win.destroy();
  app.exit(0);
}).catch(err => {
  console.error(err);
  app.exit(1);
});
