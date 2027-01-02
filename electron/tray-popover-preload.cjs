const { contextBridge, ipcRenderer } = require('electron');
const action = request => ipcRenderer.invoke('tray-popover:action', request);
contextBridge.exposeInMainWorld('zenixTrayPopover', { action });

function safeCover(value) {
  if (typeof value !== 'string' || /[\x00-\x1f\\]/.test(value)) return '';
  if (/^data:image\/(?:png|jpeg|webp|gif|avif);base64,[a-z0-9+/]+=*$/i.test(value)) return value;
  if (/^(?:\.\/)?(?:[\w-]+\/)*[\w-]+\.(?:png|jpe?g|webp|gif|avif)$/i.test(value)) return value;
  try {
    const url = new URL(value);
    if (url.username || url.password) return '';
    if (['http:', 'https:', 'app-asset:'].includes(url.protocol) ||
        (url.protocol === 'file:' && !url.host && !url.pathname.startsWith('//'))) return url.href;
  } catch {}
  return '';
}

function safeTrayMediaUrl(value, kind) {
  if (typeof value !== 'string' || /[\x00-\x1f\\]/.test(value)) return '';
  if (kind !== 'video' && /^data:image\/(?:png|jpeg|webp|gif|avif);base64,[a-z0-9+/]+=*$/i.test(value)) return value;
  // Reject traversal before URL parsing collapses literal and encoded dot segments.
  if (/^yzqxy:\/\/tray-background\/[a-z0-9_-][a-z0-9._-]*\.(?:png|jpe?g|webp|gif|avif|mp4|m4v|webm|ogv)(?:\?v=\d+)?$/i.test(value)) return value;
  if (!/^file:\/\/\/[^/]/i.test(value) || /%(?:2f|5c|00)/i.test(value)) return '';
  try {
    const raw = decodeURIComponent(value.split(/[?#]/, 1)[0]);
    if (raw.split('/').some(segment => segment === '..' || segment === '.')) return '';
    const url = new URL(value);
    if (!url.host && /\.(?:png|jpe?g|webp|gif|avif|mp4|m4v|webm|ogv)$/i.test(url.pathname)) return url.href;
  } catch {}
  return '';
}

window.addEventListener('DOMContentLoaded', () => {
  const get = id => document.getElementById(id);
  const panel = document.querySelector('main');
  const seek = get('seek'), volume = get('volume'), art = get('art'), ambient = get('ambient');
  const bgLayer = get('bgLayer'), bgImage = get('bgImage'), bgVideo = get('bgVideo');
  const bgPanel = get('bgPanel'), bgBtn = get('bgBtn'), bgName = get('bgName');
  const bgReset = get('bgReset'), bgClear = get('bgClear');
  const bgZoom = get('bgZoom'), bgOpacity = get('bgOpacity'), bgPosX = get('bgPosX'), bgPosY = get('bgPosY');
  const bgFitButtons = [...document.querySelectorAll('.bg-fit-btn')];
  const bgSliders = [bgZoom, bgOpacity, bgPosX, bgPosY];

  let trackId, source, previousVolume = .75, audio, lastSound = 0;
  let currentBg = null, currentBgUrl = '', currentBgKind = '', bgPanelOpen = false;
  const dragging = new Set();
  const time = seconds => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
  const send = (type, value) => action(value == null ? { type } : { type, value }).catch(() => {});
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let hiddenByHost = false, pendingConfig = 0, lastBackground;
  const upload = get('bgUpload');

  async function changeBackground(type, value) {
    const updating = type === 'update-bg-config';
    if (updating) pendingConfig++;
    if (type === 'choose-bg') {
      upload.disabled = true;
      upload.setAttribute('aria-busy', 'true');
    }
    try {
      await action(value ? { type, value } : { type });
    } catch {
      lastBackground = undefined;
      renderTrayBackground(currentBg);
      bgName.textContent = bgName.title = type === 'choose-bg' ? '导入失败，请重选' : '保存失败，请重试';
    } finally {
      if (updating) pendingConfig--;
      if (type === 'choose-bg') {
        upload.disabled = false;
        upload.removeAttribute('aria-busy');
        if (bgPanelOpen && !hiddenByHost) upload.focus();
      }
    }
  }

  function label(button, title) {
    button.setAttribute('aria-label', title);
    button.title = title;
  }

  function paintRange(input) {
    const min = Number(input.min) || 0;
    const max = Number(input.max) || 1;
    const value = input.valueAsNumber;
    const pct = max > min ? (100 * (value - min)) / (max - min) : 0;
    input.style.setProperty('--fill', Math.max(0, Math.min(100, pct)) + '%');
  }

  function paint(input) {
    paintRange(input);
    const value = input.valueAsNumber;
    if (input === seek) {
      get('elapsed').textContent = time(value);
      seek.setAttribute('aria-valuetext', time(value));
    } else if (input === volume) {
      if (value > 0) previousVolume = value;
      volume.setAttribute('aria-valuetext', Math.round(value * 100) + '%');
      label(get('mute'), value ? '静音' : '取消静音');
      get('waves').setAttribute('d', value ? 'M16 9q3 3 0 6m3-9q6 6 0 12' : 'M16 9l6 6m-6 0 6-6');
    } else if (input === bgZoom) {
      const pct = Math.round(value * 100) + '%';
      get('bgZoomVal').textContent = pct;
      bgZoom.setAttribute('aria-valuetext', pct);
    } else if (input === bgOpacity) {
      const pct = Math.round(value * 100) + '%';
      get('bgOpacityVal').textContent = pct;
      bgOpacity.setAttribute('aria-valuetext', pct);
    } else if (input === bgPosX) {
      const pct = Math.round(value) + '%';
      get('bgPosXVal').textContent = pct;
      bgPosX.setAttribute('aria-valuetext', pct);
    } else if (input === bgPosY) {
      const pct = Math.round(value) + '%';
      get('bgPosYVal').textContent = pct;
      bgPosY.setAttribute('aria-valuetext', pct);
    }
  }

  function applyBgCss(cfg) {
    if (!cfg) return;
    bgLayer.style.setProperty('--bg-fit', cfg.fit || 'cover');
    bgLayer.style.setProperty('--bg-zoom', String(cfg.zoom ?? 1));
    bgLayer.style.setProperty('--bg-x', (cfg.x ?? 50) + '%');
    bgLayer.style.setProperty('--bg-y', (cfg.y ?? 50) + '%');
    bgLayer.style.setProperty('--bg-opacity', String(cfg.opacity ?? 0.78));
  }

  function releaseVideo() {
    bgVideo.pause();
    bgVideo.hidden = true;
    if (bgVideo.hasAttribute('src')) {
      bgVideo.removeAttribute('src');
      bgVideo.load();
    }
  }

  function syncBgVideoPlayback() {
    if (currentBgKind !== 'video' || bgVideo.hidden) return;
    if (hiddenByHost || document.hidden || motion.matches) {
      bgVideo.pause();
    } else {
      const p = bgVideo.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    }
  }

  function renderTrayBackground(bg) {
    // Progress ticks and older save acknowledgements must not reset an active preview.
    const signature = JSON.stringify(bg);
    if (signature === lastBackground) return;
    if (bg && bg.url === currentBgUrl && (pendingConfig > 1 || bgSliders.some(input => dragging.has(input)))) return;
    lastBackground = signature;
    const validUrl = bg ? safeTrayMediaUrl(bg.url, bg.kind) : '';
    const hasBg = Boolean(bg && validUrl);
    currentBg = hasBg ? { ...bg, url: validUrl } : null;
    panel.classList.toggle('has-bg', hasBg);
    bgLayer.hidden = !hasBg;
    bgName.textContent = bgName.title = hasBg ? (currentBg.name || '自定义背景') : '未设置背景';
    bgReset.disabled = !hasBg;
    bgClear.disabled = !hasBg;
    for (const btn of bgFitButtons) {
      btn.disabled = !hasBg;
      btn.setAttribute('aria-pressed', String(hasBg && btn.dataset.bgFit === (currentBg.fit || 'cover')));
    }
    for (const slider of bgSliders) slider.disabled = !hasBg;

    if (!hasBg) {
      if (currentBgKind) {
        currentBgUrl = '';
        currentBgKind = '';
        bgImage.hidden = true;
        bgImage.removeAttribute('src');
        releaseVideo();
      }
      bgZoom.value = '1';
      bgOpacity.value = '0.78';
      bgPosX.value = '50';
      bgPosY.value = '50';
      for (const slider of bgSliders) paint(slider);
      return;
    }

    applyBgCss(currentBg);
    if (!dragging.has(bgZoom)) { bgZoom.value = String(currentBg.zoom ?? 1); paint(bgZoom); }
    if (!dragging.has(bgOpacity)) { bgOpacity.value = String(currentBg.opacity ?? 0.78); paint(bgOpacity); }
    if (!dragging.has(bgPosX)) { bgPosX.value = String(currentBg.x ?? 50); paint(bgPosX); }
    if (!dragging.has(bgPosY)) { bgPosY.value = String(currentBg.y ?? 50); paint(bgPosY); }

    if (currentBgUrl !== validUrl || currentBgKind !== currentBg.kind) {
      currentBgUrl = validUrl;
      currentBgKind = currentBg.kind;
      if (currentBg.kind === 'video') {
        bgImage.hidden = true;
        bgImage.removeAttribute('src');
        bgVideo.src = validUrl;
        bgVideo.hidden = false;
        syncBgVideoPlayback();
      } else {
        releaseVideo();
        bgImage.src = validUrl;
        bgImage.hidden = false;
      }
    }
  }

  function currentBgDraft() {
    const activeFit = bgFitButtons.find(b => b.getAttribute('aria-pressed') === 'true')?.dataset.bgFit || currentBg?.fit || 'cover';
    return {
      fit: activeFit,
      zoom: bgZoom.valueAsNumber,
      x: bgPosX.valueAsNumber,
      y: bgPosY.valueAsNumber,
      opacity: bgOpacity.valueAsNumber,
    };
  }

  for (const input of [seek, volume, ...bgSliders]) {
    input.addEventListener('pointerdown', event => {
      dragging.add(input);
      try { input.setPointerCapture(event.pointerId); } catch {}
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) {
      input.addEventListener(type, () => dragging.delete(input));
    }
    input.addEventListener('input', () => {
      paint(input);
      if (bgSliders.includes(input) && currentBg) applyBgCss(currentBgDraft());
    });
    input.addEventListener('change', () => {
      paint(input);
      if (input === seek || input === volume) {
        send(input.id, input.valueAsNumber);
      } else if (currentBg) {
        const draft = currentBgDraft();
        applyBgCss(draft);
        void changeBackground('update-bg-config', draft);
      }
    });
  }

  art.onload = () => {
    if (!source) return;
    ambient.src = source;
    ambient.hidden = art.hidden = false;
  };
  art.onerror = () => { ambient.hidden = art.hidden = true; };
  function mediaFailed(event) {
    if (!currentBgUrl || event.target.getAttribute('src') !== currentBgUrl) return;
    event.target.hidden = true;
    currentBgUrl = '';
    if (event.target === bgVideo) releaseVideo();
    bgLayer.hidden = true;
    panel.classList.remove('has-bg');
    bgName.textContent = '加载失败，请重选';
  }
  bgImage.onerror = bgVideo.onerror = mediaFailed;

  const modes = {
    all: ['列表循环', 'M3 10V9Q3 6 6 6H20M17 3l3 3-3 3M21 14v1q0 3-3 3H4m3-3-3 3 3 3'],
    one: ['单曲循环', 'M3 10V9Q3 6 6 6H20M17 3l3 3-3 3M21 14v1q0 3-3 3H4m3-3-3 3 3 3M10.5 10l2-1v6'],
    shuffle: ['随机播放', 'M3 6h2c6 0 7 12 13 12h3m-3-3 3 3-3 3M3 18h2q3 0 5-3M14 9q2-3 4-3h3m-3-3 3 3-3 3'],
    off: ['顺序播放', 'M3 6h11M3 12h9M3 18h17m-3-3 3 3-3 3'],
  };
  const phases = { searching:'探索中', paused:'已暂停', failed:'漫游失败', exhausted:'漫游结束' };

  function render(_, state) {
    const reopening = hiddenByHost;
    hiddenByHost = false;
    if (trackId !== state.trackId) dragging.delete(seek);
    trackId = state.trackId;
    get('title').textContent = get('title').title = state.title || '还没有播放歌曲';
    get('artist').textContent = get('artist').title = state.artist || 'Zenix';
    if ('coverUrl' in state && source !== state.coverUrl) {
      source = safeCover(state.coverUrl);
      ambient.hidden = art.hidden = true;
      if (source) art.src = source;
      else { art.removeAttribute('src'); ambient.removeAttribute('src'); }
    }
    if ('bgPanelOpen' in state) {
      bgPanelOpen = Boolean(state.bgPanelOpen);
      if (!bgPanelOpen && bgPanel.contains(document.activeElement)) bgBtn.focus();
      bgPanel.hidden = !bgPanelOpen;
      panel.classList.toggle('bg-open', bgPanelOpen);
      bgBtn.setAttribute('aria-expanded', String(bgPanelOpen));
      bgBtn.setAttribute('aria-pressed', String(bgPanelOpen));
      label(bgBtn, bgPanelOpen ? '收起背景设置' : '背景设置');
    }
    if ('trayBackground' in state) {
      renderTrayBackground(state.trayBackground);
    }
    if (reopening) syncBgVideoPlayback();
    panel.classList.toggle('playing', state.playing);
    get('status').setAttribute('aria-label', state.playing ? '正在播放' : '已暂停');
    label(get('play'), state.playing ? '暂停' : '播放');
    get('playIcon').setAttribute('d', state.playing ? 'M5 3h5v18H5zm9 0h5v18h-5z' : 'M6 2 22 12 6 22Z');
    get('like').disabled = !trackId;
    get('like').setAttribute('aria-pressed', String(state.liked));
    label(get('like'), state.liked ? '取消喜欢' : '喜欢');
    get('lyrics').setAttribute('aria-pressed', String(state.desktopLyricsVisible));
    label(get('lyrics'), state.desktopLyricsVisible ? '关闭桌面歌词' : '开启桌面歌词');
    const [mode, icon] = modes[state.shuffle ? 'shuffle' : state.repeat] || modes.all;
    get('modeIcon').setAttribute('d', icon);
    label(get('mode'), '切换播放模式，当前' + mode);
    panel.classList.toggle('roaming', !!state.roamingActive);
    get('roam').setAttribute('aria-pressed', String(!!state.roamingActive));
    label(get('roam'), state.roamingActive ? '退出音乐漫游' : '开启音乐漫游');
    const phase = phases[state.roamingPhase] || '漫游中';
    get('badge').textContent = (state.roamingActive ? phase + ' · ' : '') + mode;
    if (!dragging.has(seek)) {
      get('duration').textContent = time(state.duration);
      seek.disabled = !(state.duration > 0);
      seek.max = state.duration;
      seek.value = state.position;
      paint(seek);
    }
    if (!dragging.has(volume)) { volume.value = state.volume; paint(volume); }
  }

  // CARD_HOVER is only audible after activation, while visible and unmuted.
  function CARD_HOVER(event) {
    if ((event.type === 'pointerenter' && event.pointerType === 'touch') || event.currentTarget.disabled || document.hidden ||
        !document.hasFocus() || !navigator.userActivation.hasBeenActive || !volume.valueAsNumber ||
        performance.now() - lastSound < 90) return;
    lastSound = performance.now();
    audio ??= new AudioContext();
    const osc = audio.createOscillator(), gain = audio.createGain(), now = audio.currentTime;
    osc.frequency.setValueAtTime(1100, now);
    osc.frequency.exponentialRampToValueAtTime(500, now + .018);
    gain.gain.setValueAtTime(.12 * volume.valueAsNumber, now);
    gain.gain.exponentialRampToValueAtTime(.001, now + .018);
    osc.connect(gain).connect(audio.destination);
    osc.start(); osc.stop(now + .023);
  }

  for (const button of document.querySelectorAll('button')) {
    button.title = button.getAttribute('aria-label');
    button.addEventListener('pointerenter', CARD_HOVER);
    button.addEventListener('click', CARD_HOVER);
    button.addEventListener('click', () => {
      if (button.id === 'mute') {
        send('volume', volume.valueAsNumber ? 0 : previousVolume);
      } else if (button.dataset.bgFit) {
        if (!currentBg) return;
        for (const b of bgFitButtons) b.setAttribute('aria-pressed', String(b === button));
        const draft = { ...currentBgDraft(), fit: button.dataset.bgFit };
        applyBgCss(draft);
        void changeBackground('update-bg-config', draft);
      } else if (button.id === 'bgReset') {
        if (!currentBg) return;
        const resetCfg = { fit: 'cover', zoom: 1, x: 50, y: 50, opacity: 0.78 };
        for (const b of bgFitButtons) b.setAttribute('aria-pressed', String(b.dataset.bgFit === 'cover'));
        bgZoom.value = '1'; bgOpacity.value = '0.78'; bgPosX.value = '50'; bgPosY.value = '50';
        for (const slider of bgSliders) paint(slider);
        applyBgCss(resetCfg);
        void changeBackground('update-bg-config', resetCfg);
      } else if (button === upload || button === bgClear) {
        void changeBackground(button.dataset.action);
      } else if (button.dataset.action) {
        send(button.dataset.action);
      }
    });
  }

  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (bgPanelOpen) send('toggle-bg-panel', false);
    else send('hide');
  });

  function visibility() {
    panel.classList.toggle('appear', !document.hidden);
    if (document.hidden) { dragging.clear(); audio?.close(); audio = null; }
    syncBgVideoPlayback();
  }
  function hidden() {
    hiddenByHost = true;
    dragging.clear();
    lastBackground = undefined;
    bgVideo.pause();
  }
  ipcRenderer.on('tray-popover:hidden', hidden);
  motion.addEventListener('change', syncBgVideoPlayback);
  document.addEventListener('visibilitychange', visibility);
  visibility();
  ipcRenderer.on('tray-popover:state', render);
  window.addEventListener('pagehide', () => {
    ipcRenderer.removeListener('tray-popover:state', render);
    ipcRenderer.removeListener('tray-popover:hidden', hidden);
    motion.removeEventListener('change', syncBgVideoPlayback);
    releaseVideo();
    audio?.close();
  }, { once: true });
});
