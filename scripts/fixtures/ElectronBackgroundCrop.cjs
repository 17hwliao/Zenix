const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {app, BrowserWindow} = require('electron');

const profile = process.env.CROP_PROFILE;
if (profile) app.setPath('userData', path.join(profile, 'userdata'));
app.commandLine.appendSwitch('force-device-scale-factor','1');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const shotDir = process.env.ZENIX_CROP_EVIDENCE || process.env.CROP_SHOT_DIR || '';
if (shotDir) fs.mkdirSync(shotDir, {recursive: true});

async function shot(win, name) {
  if (!shotDir) return;
  await win.webContents.executeJavaScript('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
  await new Promise(r => setTimeout(r, 80));
  const img = await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
  fs.writeFileSync(path.join(shotDir, name), img.toPNG());
}

async function waitFor(win, fnSource, timeoutMs = 15000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const val = await win.webContents.executeJavaScript(`(${fnSource})()`);
    if (val) return val;
    await new Promise(r => setTimeout(r, 80));
  }
  throw new Error('Timed out waiting for: ' + label);
}

async function drag(win, x1, y1, x2, y2, steps = 10) {
  win.webContents.sendInputEvent({type: 'mouseMove', x: Math.round(x1), y: Math.round(y1)});
  win.webContents.sendInputEvent({type: 'mouseDown', x: Math.round(x1), y: Math.round(y1), button: 'left', clickCount: 1});
  for (let i = 1; i <= steps; i++) {
    const x = Math.round(x1 + ((x2 - x1) * i) / steps);
    const y = Math.round(y1 + ((y2 - y1) * i) / steps);
    win.webContents.sendInputEvent({type: 'mouseMove', x, y, button: 'left', modifiers: ['leftButtonDown']});
    await new Promise(r => setTimeout(r, 16));
  }
  win.webContents.sendInputEvent({type: 'mouseUp', x: Math.round(x2), y: Math.round(y2), button: 'left', clickCount: 1});
  await new Promise(r => setTimeout(r, 80));
}

async function clickAt(win, x, y) {
  const rx = Math.round(x), ry = Math.round(y);
  win.webContents.sendInputEvent({type: 'mouseMove', x: rx, y: ry});
  win.webContents.sendInputEvent({type: 'mouseDown', x: rx, y: ry, button: 'left', clickCount: 1});
  await new Promise(r => setTimeout(r, 30));
  win.webContents.sendInputEvent({type: 'mouseUp', x: rx, y: ry, button: 'left', clickCount: 1});
  await new Promise(r => setTimeout(r, 80));
}

const geometry = {};
async function checkCrop(win,name) {
  const data = await win.webContents.executeJavaScript(`(() => {
    const modal=document.querySelector('.bg-crop-modal');
    const rect=s=>modal.querySelector(s).getBoundingClientRect().toJSON();
    const box=rect('.bg-crop-box'),surface=rect('.bg-crop-surface');
    const masks=['top','bottom','left','right'].map(m=>rect('.bg-crop-mask--'+m));
    const buttons=[...modal.querySelectorAll('button,input')].map(b=>{
      const r=b.getBoundingClientRect();
      return {name:b.ariaLabel||b.textContent||b.tagName,rect:r.toJSON(),hit:b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),overflow:b.scrollWidth-b.clientWidth};
    });
    return {box,surface,masks,buttons,width:innerWidth,height:innerHeight,focused:modal.contains(document.activeElement)};
  })()`);
  geometry[name]=data;
  const {box,surface,masks,buttons,width,height}=data;
  assert.ok(data.focused);
  assert.ok(Math.abs(box.width-box.height*width/height)<.1,JSON.stringify(data));
  assert.ok(box.x>=surface.x-.1 && box.y>=surface.y-.1 && box.right<=surface.right+.1 && box.bottom<=surface.bottom+.1);
  const area=masks.reduce((a,r)=>a+r.width*r.height,box.width*box.height);
  assert.ok(Math.abs(area-surface.width*surface.height)<.1*(surface.width+surface.height));
  for (const [index,b] of buttons.entries()) {
    const r=b.rect;
    assert.ok(b.hit && b.overflow<=1 && r.x>=0 && r.y>=0 && r.right<=width && r.bottom<=height && r.height>=44 && r.width>=44,JSON.stringify(b));
    assert.ok(!buttons.slice(0,index).some(({rect:o})=>o.left<r.right && r.left<o.right && o.top<r.bottom && r.top<o.bottom));
  }
}

async function checkApplied(win,name) {
  const {surface:s,box:b,width,height}=geometry[name];
  const r=await win.webContents.executeJavaScript("document.querySelector('.zenix-personal-media').getBoundingClientRect().toJSON()");
  const errors=[Math.abs(r.x+(b.x-s.x)*width/b.width), Math.abs(r.y+(b.y-s.y)*height/b.height),
    Math.abs(r.width-s.width*width/b.width), Math.abs(r.height-s.height*height/b.height)];
  geometry[name].applied={rect:r,errors};
  assert.ok(errors.every(e=>e<1), JSON.stringify(errors));
  assert.ok(r.left<=0 && r.top<=0 && r.right>=width-.02 && r.bottom>=height-.02);
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    frame:false,
    width: 1280,
    height: 720,
    useContentSize: true,
    show: false,
    paintWhenInitiallyHidden: true,
    backgroundColor: '#090b10',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  const errors = [];
  win.webContents.on('console-message', event => {
    const msg = event?.message || String(event || '');
    if ((event?.level === 'error' || event?.level >= 3) && !msg.includes('ws://127.0.0.1:')) {
      errors.push(msg);
    }
  });
  win.webContents.on('page-title-updated', e => e.preventDefault());

  const setViewport = async (w, h) => {
    win.setContentSize(w, h);
    const [aw, ah] = win.getContentSize();
    if (aw !== w || ah !== h) {
      if (!win.webContents.debugger.isAttached()) win.webContents.debugger.attach('1.3');
      await win.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
        width: w, height: h, deviceScaleFactor: 1, mobile: w < 600,
      });
    } else if (win.webContents.debugger.isAttached()) {
      await win.webContents.debugger.sendCommand('Emulation.clearDeviceMetricsOverride').catch(() => {});
    }
  };

  await win.loadURL('about:blank');
  await setViewport(1280, 720);
  await win.loadURL(process.env.CROP_URL);
  await waitFor(win, () => typeof window.show === 'function' && typeof window.chat === 'function', 15000, 'fixture ready');

  // 1. Empty SearchAssist should render nothing (no empty hint box)
  const emptyCheck = await win.webContents.executeJavaScript(`(() => {
    const host = document.getElementById('empty');
    return {
      cards: host ? host.querySelectorAll('.listening-search-assist').length : -1,
      text: host ? host.textContent.trim() : 'MISSING',
    };
  })()`);
  assert.equal(emptyCheck.cards, 0, 'Empty SearchAssist should not render card');
  assert.equal(emptyCheck.text, '', 'Empty SearchAssist should have no hint text');

  // 2. Image Background in BackgroundCropModal (portrait 900x1400 on 1280x720 desktop)
  await win.webContents.executeJavaScript(`(() => {
    const c = document.createElement('canvas');
    c.width = 900; c.height = 1400;
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 0, 1400);
    g.addColorStop(0, '#1e3a5f');
    g.addColorStop(0.5, '#d97706');
    g.addColorStop(1, '#14532d');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 900, 1400);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 54px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('TOP SUBJECT', 450, 180);
    ctx.fillText('CENTER FOCUS', 450, 720);
    ctx.fillText('BOTTOM SUBJECT', 450, 1260);
    ctx.strokeStyle = '#fde68a';
    ctx.lineWidth = 10;
    ctx.strokeRect(120, 480, 660, 440);
    window.__imgUrl = c.toDataURL('image/png');
    window.show({kind: 'image', url: window.__imgUrl, name: 'portrait.png'});
  })()`);

  const initialBox = await waitFor(win, () => {
    const modal = document.querySelector('.bg-crop-modal[open]');
    const box = document.querySelector('.bg-crop-box');
    const se = document.querySelector('[data-crop-handle="se"]');
    if (!modal || !box || !se) return null;
    const rect = box.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 20) return null;
    const handles = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map(h => {
      const el = document.querySelector(`[data-crop-handle="${h}"]`);
      const r = el?.getBoundingClientRect();
      return {h, ok: Boolean(r && r.width >= 28 && r.height >= 28)};
    });
    const masks = ['top', 'bottom', 'left', 'right'].map(m => {
      const el = document.querySelector(`.bg-crop-mask--${m}`);
      const cs = el ? getComputedStyle(el) : null;
      const r = el ? el.getBoundingClientRect() : null;
      return {m, bg: cs?.backgroundColor || '', w: r?.width || 0, h: r?.height || 0};
    });
    const seRect = se.getBoundingClientRect();
    return {
      rect: {left: rect.left, top: rect.top, width: rect.width, height: rect.height},
      se: {x: seRect.left + seRect.width / 2, y: seRect.top + seRect.height / 2},
      handles,
      masks,
      zoomText: document.querySelector('.bg-crop-modal output')?.textContent?.trim() || '',
    };
  }, 15000, 'image crop modal ready');

  assert.ok(initialBox.handles.every(h => h.ok), 'All 8 crop handles must be visible');
  assert.ok(initialBox.masks.every(m => m.bg.includes('rgba(0, 0, 0, 0.88)')), 'Outer masks must be solid dark black');
  assert.ok(initialBox.masks.find(m => m.m === 'top').h > 20, 'Portrait image should have visible top black mask');
  assert.ok(initialBox.masks.find(m => m.m === 'bottom').h > 20, 'Portrait image should have visible bottom black mask');
  assert.equal(initialBox.zoomText, '1.00×');
  await shot(win, '01-crop-image-initial.png');

  // Drag SE handle inward to zoom in & verify proportional resize
  await drag(win, initialBox.se.x, initialBox.se.y, initialBox.se.x - 100, initialBox.se.y - 60);
  const resized = await win.webContents.executeJavaScript(`(() => {
    const box = document.querySelector('.bg-crop-box');
    const r = box.getBoundingClientRect();
    return {
      left: r.left, top: r.top, width: r.width, height: r.height,
      x: Number(box.dataset.x), y: Number(box.dataset.y),
      zoom: document.querySelector('.bg-crop-modal output')?.textContent?.trim() || '',
    };
  })()`);
  assert.ok(resized.width < initialBox.rect.width - 15, 'Dragging SE handle inward should shrink crop box width');
  assert.ok(Math.abs(resized.width / resized.height - 1280 / 720) < 0.04, 'Crop box must maintain viewport aspect ratio');
  assert.ok(parseFloat(resized.zoom) > 1.05, 'Zoom output should increase after shrinking crop box');

  // Drag inside crop box to pan upward/right
  const cx = resized.left + resized.width / 2;
  const cy = resized.top + resized.height / 2;
  await drag(win, cx, cy, cx + 40, cy - 80);
  const panned = await win.webContents.executeJavaScript(`(() => {
    const box = document.querySelector('.bg-crop-box');
    return {x: Number(box.dataset.x), y: Number(box.dataset.y)};
  })()`);
  assert.ok(Math.abs(panned.y - resized.y) > 0.03 || Math.abs(panned.x - resized.x) > 0.03, 'Dragging inside box should pan framing');
  await checkCrop(win,'image');
  await shot(win, '02-crop-image-adjusted.png');

  // Apply crop & verify live backdrop + localStorage persistence
  await win.webContents.executeJavaScript(`document.querySelector('.bg-crop-apply').click()`);
  const applied = await waitFor(win, () => {
    if (document.querySelector('.bg-crop-modal[open]')) return null;
    const media = document.querySelector('.zenix-personal-media');
    if (!media || media.dataset.customFramed !== 'true') return null;
    const stored = JSON.parse(localStorage.getItem('zenix.background-framing.v1') || 'null');
    return {
      stored,
      left: media.style.left,
      top: media.style.top,
      width: media.style.width,
      height: media.style.height,
      objectFit: media.style.objectFit,
    };
  }, 10000, 'applied custom framing');
  assert.ok(applied.stored && applied.stored.zoom > 1.05, 'Custom zoom must persist to localStorage');
  assert.equal(applied.objectFit, 'fill');
  await checkApplied(win,'image');
  await shot(win, '03-backdrop-applied.png');

  // Reopen, verify restored zoom, reset to center, apply, verify default uncropped restored
  await win.webContents.executeJavaScript(`window.edit()`);
  const reopenedZoom = await waitFor(win, () => {
    const out = document.querySelector('.bg-crop-modal[open] output');
    return out ? out.textContent.trim() : null;
  }, 5000, 'reopened modal');
  assert.ok(parseFloat(reopenedZoom) > 1.05, 'Reopened modal must restore saved zoom');
  await win.webContents.executeJavaScript(`(() => {
    const reset = [...document.querySelectorAll('.bg-crop-modal button')].find(b => b.textContent.includes('重置居中'));
    reset.click();
  })()`);
  const resetZoom = await waitFor(win, () => {
    const out = document.querySelector('.bg-crop-modal[open] output')?.textContent?.trim();
    return out === '1.00×' ? out : null;
  }, 5000, 'reset zoom');
  assert.equal(resetZoom, '1.00×');
  await win.webContents.executeJavaScript(`document.querySelector('.bg-crop-apply').click()`);
  await waitFor(win, () => {
    if (document.querySelector('.bg-crop-modal[open]')) return false;
    const media = document.querySelector('.zenix-personal-media');
    return media && !media.dataset.customFramed;
  }, 5000, 'default framing restored');

  // 3. Video Background in BackgroundCropModal
  const videoCreated = await win.webContents.executeJavaScript(`(async () => {
    const blob = await (await fetch('/motion.webm')).blob();
    window.__videoUrl = URL.createObjectURL(blob);
    window.show({kind: 'video', url: window.__videoUrl, name: 'motion.webm'});
    return {size:blob.size};
  })()`);
  assert.ok(videoCreated.size > 0, 'Synthetic WebM must have content');

  try {
    await waitFor(win, () => {
      const v = document.querySelector('.bg-crop-modal[open] video');
      const box = document.querySelector('.bg-crop-box');
      return v && v.videoWidth > 0 && box && box.getBoundingClientRect().width > 20;
    }, 15000, 'video crop modal ready');
  } catch (err) {
    const diag = await win.webContents.executeJavaScript(`(() => {
      const v = document.querySelector('.bg-crop-modal video');
      return v ? {src: v.src, readyState: v.readyState, networkState: v.networkState, videoWidth: v.videoWidth, videoHeight: v.videoHeight, error: v.error && {code: v.error.code, message: v.error.message}} : null;
    })()`);
    throw new Error(err.message + ' | videoCreated=' + JSON.stringify(videoCreated) + ' | diag=' + JSON.stringify(diag));
  }

  // Toggle video play/pause button
  const videoToggle = await win.webContents.executeJavaScript(`(async () => {
    const btn = () => [...document.querySelectorAll('.bg-crop-modal button')].find(b => b.textContent.includes('预览'));
    const before = btn()?.textContent?.trim() || '';
    btn().click();
    await new Promise(r => setTimeout(r, 120));
    const afterPause = btn()?.textContent?.trim() || '';
    const v = document.querySelector('.bg-crop-modal video');
    const pausedState = v.paused;
    btn().click();
    await new Promise(r => setTimeout(r, 120));
    return {before, afterPause, pausedState, afterResume: btn()?.textContent?.trim() || ''};
  })()`);
  assert.ok(videoToggle.before.includes('暂停预览') || videoToggle.afterPause.includes('播放预览'), 'Video toggle button should work');
  assert.notEqual(videoToggle.before, videoToggle.afterPause, 'Video play/pause label must toggle');

  assert.ok(videoToggle.pausedState && videoToggle.afterResume.includes('暂停预览'));
  // Zoom video via slider and apply
  await win.webContents.executeJavaScript(`(() => {
    const input = document.querySelector('.bg-crop-modal input[type="range"]');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, '1.8');
    input.dispatchEvent(new Event('input', {bubbles: true}));
    input.dispatchEvent(new Event('change', {bubbles: true}));
  })()`);
  await waitFor(win, () => {
    const out = document.querySelector('.bg-crop-modal output')?.textContent?.trim();
    return out && parseFloat(out) >= 1.75;
  }, 5000, 'video zoom updated');
  await checkCrop(win,'video');
  await shot(win,'video-preview.png');
  await win.webContents.executeJavaScript(`document.querySelector('.bg-crop-apply').click()`);
  await waitFor(win, () => {
    if (document.querySelector('.bg-crop-modal[open]')) return false;
    const v = document.querySelector('video.zenix-personal-media');
    return v && v.dataset.customFramed === 'true';
  }, 10000, 'video backdrop custom framed');

  await checkApplied(win,'video');
  await shot(win,'video-applied.png');
  // 4. Mobile viewport pinch gesture + overflow check + Esc close
  await setViewport(390, 844);
  await new Promise(r => setTimeout(r, 150));
  await win.webContents.executeJavaScript(`window.show({kind: 'image', url: window.__imgUrl, name: 'portrait.png'})`);
  await waitFor(win, () => {
    const dlg = document.querySelector('.bg-crop-modal[open][data-mobile="true"]');
    const box = document.querySelector('.bg-crop-box');
    return dlg && box && box.getBoundingClientRect().width > 20;
  }, 10000, 'mobile crop modal ready');

  const mobileLayout = await win.webContents.executeJavaScript(`(() => {
    const panel = document.querySelector('.bg-crop-panel');
    return {
      overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
      panelOverflowX: panel.scrollWidth > panel.clientWidth + 1,
    };
  })()`);
  assert.equal(mobileLayout.overflowX, false, 'Mobile crop modal must not overflow horizontally');
  assert.equal(mobileLayout.panelOverflowX, false, 'Mobile crop panel must not overflow horizontally');

  // Simulate two-finger pinch-out (expand distance => zoom in) on .bg-crop-surface
  if (!win.webContents.debugger.isAttached()) win.webContents.debugger.attach('1.3');
  const touch = async (type,points) => {
    await win.webContents.debugger.sendCommand('Input.dispatchTouchEvent',{
      type,touchPoints:points.map(([x,y],id)=>({x,y,id:id+1}))
    });
    await new Promise(resolve=>setTimeout(resolve,60));
  };
  const center = await win.webContents.executeJavaScript("document.querySelector('.bg-crop-box').getBoundingClientRect().toJSON()");
  const x=center.x+center.width/2,y=center.y+center.height/2;
  await touch('touchStart',[[x-30,y],[x+30,y]]);
  await touch('touchMove',[[x-50,y],[x+50,y]]);
  await touch('touchMove',[[x-75,y],[x+75,y]]);
  await touch('touchEnd',[]);
  const pinchZoom = await win.webContents.executeJavaScript("document.querySelector('.bg-crop-modal output').textContent");
  await touch('touchStart',[[x,y]]);
  await touch('touchMove',[[x+24,y+27]]);
  await touch('touchEnd',[]);
  const moved = await win.webContents.executeJavaScript("document.querySelector('.bg-crop-box').getBoundingClientRect().toJSON()");
  assert.ok(moved.x+moved.width/2>x+10 && moved.y+moved.height/2>y+10,'single-touch pan');
  assert.ok(parseFloat(pinchZoom) > 1.2, 'Two-finger pinch should increase zoom on mobile: ' + pinchZoom);
  await shot(win, '04-crop-mobile.png');
  await checkCrop(win,'mobile-390');
  await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  for(const [width,height] of [[430,900],[360,760],[320,640]]) {
    await setViewport(width,height);
    await new Promise(resolve=>setTimeout(resolve,220));
    await checkCrop(win,'mobile-'+width);
    assert.equal(geometry['mobile-'+width].width,width);
    await shot(win,'mobile-'+width+'.png');
  }

  // Press Escape to close crop modal
  win.webContents.sendInputEvent({type: 'keyDown', keyCode: 'Escape'});
  win.webContents.sendInputEvent({type: 'keyUp', keyCode: 'Escape'});
  await waitFor(win, () => !document.querySelector('.bg-crop-modal[open]'), 5000, 'crop modal closed via Escape');

  // 5. Zenbot UX: dynamic suggestions, glass confirm (0 window.confirm), click-outside auto-close
  await setViewport(1280, 720);
  await new Promise(r => setTimeout(r, 150));
  await win.webContents.executeJavaScript(`window.chat()`);

  let botState;
  try {
    botState = await waitFor(win, () => {
      const aside = document.querySelector('.assistant-conversation[data-open="true"]');
      const chips = [...document.querySelectorAll('.zenix-chat-suggestions button')].map(b => b.textContent.trim());
      const ta = document.querySelector('.zenix-chat-input textarea');
      if (!aside || chips.length !== 4 || !ta) return null;
      if (!chips.some(c => c.includes('小川') || c.includes('沿河散步') || c.includes('雨后散步'))) return null;
      return {chips, placeholder: ta.placeholder};
    }, 6000, 'zenbot dynamic suggestions');
  } catch (err) {
    const diag = await win.webContents.executeJavaScript(`(() => ({
      aside: document.querySelector('.assistant-conversation')?.outerHTML?.slice(0, 400) || null,
      chips: [...document.querySelectorAll('.zenix-chat-suggestions button')].map(b => b.textContent.trim()),
      placeholder: document.querySelector('.zenix-chat-input textarea')?.placeholder || null,
      errors: document.querySelector('.zenix-chat-error')?.textContent || null,
    }))()`);
    throw new Error(err.message + ' | diag=' + JSON.stringify(diag) + ' | consoleErrors=' + JSON.stringify(errors));
  }

  assert.ok(botState.chips.includes('当前怎么让你变得智能'), 'Unconfigured AI should show setup chip');
  assert.doesNotMatch(botState.chips.join(' ') + ' ' + botState.placeholder, /Butter-Fly|和田光司/i, 'No hardcoded Butter-Fly');

  await shot(win,'zenbot-suggestions.png');
  await win.webContents.executeJavaScript("window.key=true;window.dispatchEvent(new Event('zenix-assistant-model-changed'))");
  await waitFor(win,()=>document.querySelector('.zenix-chat-suggestions')?.textContent.includes('推荐'),5000,'configured suggestions');
  // Open conversation history drawer and trigger delete -> verify glass confirm (not window.confirm)
  await win.webContents.executeJavaScript(`document.querySelector('button[aria-label="会话历史"]').click()`);
  await waitFor(win, () => Boolean(document.querySelector('button[aria-label^="删除会话"]')), 5000, 'delete conversation button');
  await win.webContents.executeJavaScript(`document.querySelector('button[aria-label^="删除会话"]').click()`);
  const confirmCheck = await waitFor(win, () => {
    const card = document.querySelector('.zenix-glass-dialog-card');
    if (!card) return null;
    return {
      text: card.textContent.trim(),
      nativeDialogs: window.nativeDialogs,
    };
  }, 5000, 'glass confirm dialog');
  assert.equal(confirmCheck.nativeDialogs, 0, 'Must never call native window.confirm');
  assert.match(confirmCheck.text, /删除会话/);
  await shot(win, '05-zenbot-glass-confirm.png');

  // Clicking within the portal must leave the conversation open.
  const card = await win.webContents.executeJavaScript("document.querySelector('.zenix-glass-dialog-card p').getBoundingClientRect().toJSON()");
  await clickAt(win,card.x+20,card.y+8);
  assert.ok(await win.webContents.executeJavaScript("!!document.querySelector('.zenix-glass-dialog-card')"));
  // Click cancel inside glass confirm -> Zenbot must remain open
  await win.webContents.executeJavaScript(`(() => {
    const cancel = [...document.querySelectorAll('.zenix-glass-dialog-card button')].find(b => b.textContent.includes('取消'));
    cancel.click();
  })()`);
  await waitFor(win, () => !document.querySelector('.zenix-glass-dialog-card'), 5000, 'glass confirm closed');
  const stillOpen = await win.webContents.executeJavaScript(`document.querySelector('.assistant-conversation')?.dataset.open`);
  assert.equal(stillOpen, 'true', 'Cancelling glass confirm must keep Zenbot open');

  // Click blank space outside .assistant-conversation -> Zenbot must auto-close
  await clickAt(win, 24, 24);
  const closedAfterOutside = await waitFor(win, () => {
    const el = document.querySelector('.assistant-conversation');
    return el && el.dataset.open === 'false';
  }, 5000, 'zenbot auto-close on outside click');
  assert.ok(closedAfterOutside, 'Clicking outside blank space must close Zenbot dialog');

  await shot(win,'zenbot-closed.png');
  assert.equal(errors.length, 0, 'Zero console errors expected, got: ' + errors.join(' | '));
  if (shotDir) fs.writeFileSync(path.join(shotDir,'geometry.json'),JSON.stringify(geometry,null,2));
  console.log('CROP_PASS');
  win.destroy();
  app.exit(0);
}).catch(async err => {
  const win=BrowserWindow.getAllWindows()[0];
  if (win && shotDir) await shot(win,'failure.png').catch(()=>{});
  console.error(err);
  app.exit(1);
});
