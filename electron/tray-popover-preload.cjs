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

window.addEventListener('DOMContentLoaded', () => {
  const get = id => document.getElementById(id);
  const panel = document.querySelector('main');
  const seek = get('seek'), volume = get('volume'), art = get('art'), ambient = get('ambient');
  let trackId, source, previousVolume = .75, audio, lastSound = 0;
  const dragging = new Set();
  const time = seconds => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
  const send = (type, value) => action(value == null ? { type } : { type, value }).catch(() => {});
  function label(button, title) {
    button.setAttribute('aria-label', title);
    button.title = title;
  }
  function paint(input) {
    const value = input.valueAsNumber;
    input.style.setProperty('--fill', 100 * value / (+input.max || 1) + '%');
    if (input === seek) {
      get('elapsed').textContent = time(value);
      seek.setAttribute('aria-valuetext', time(value));
    } else {
      if (value > 0) previousVolume = value;
      volume.setAttribute('aria-valuetext', Math.round(value * 100) + '%');
      label(get('mute'), value ? '静音' : '取消静音');
      get('waves').setAttribute('d', value ? 'M16 9q3 3 0 6m3-9q6 6 0 12' : 'M16 9l6 6m-6 0 6-6');
    }
  }
  for (const input of [seek, volume]) {
    input.addEventListener('pointerdown', event => {
      dragging.add(input);
      input.setPointerCapture(event.pointerId);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) {
      input.addEventListener(type, () => dragging.delete(input));
    }
    input.addEventListener('input', () => paint(input));
    input.addEventListener('change', () => {
      paint(input);
      send(input.id, input.valueAsNumber);
    });
  }
  art.onload = () => {
    if (!source) return;
    ambient.src = source;
    ambient.hidden = art.hidden = false;
  };
  art.onerror = () => { ambient.hidden = art.hidden = true; };
  function render(_, state) {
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
    panel.classList.toggle('playing', state.playing);
    get('status').setAttribute('aria-label', state.playing ? '正在播放' : '已暂停');
    label(get('play'), state.playing ? '暂停' : '播放');
    get('playIcon').setAttribute('d', state.playing ? 'M5 3h5v18H5zm9 0h5v18h-5z' : 'M6 2 22 12 6 22Z');
    get('like').disabled = !trackId;
    get('like').setAttribute('aria-pressed', String(state.liked));
    label(get('like'), state.liked ? '取消喜欢' : '喜欢');
    get('lyrics').setAttribute('aria-pressed', String(state.desktopLyricsVisible));
    label(get('lyrics'), state.desktopLyricsVisible ? '关闭悬浮歌词' : '悬浮歌词');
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
    if (event.pointerType === 'touch' || event.target.disabled || document.hidden ||
        !document.hasFocus() || !navigator.userActivation.hasBeenActive || !volume.valueAsNumber ||
        performance.now() - lastSound < 100) return;
    lastSound = performance.now();
    audio ??= new AudioContext();
    const osc = audio.createOscillator(), gain = audio.createGain(), now = audio.currentTime;
    osc.frequency.setValueAtTime(720, now);
    osc.frequency.exponentialRampToValueAtTime(510, now + .035);
    gain.gain.setValueAtTime(.016 * volume.valueAsNumber, now);
    gain.gain.exponentialRampToValueAtTime(.0001, now + .04);
    osc.connect(gain).connect(audio.destination);
    osc.start(); osc.stop(now + .04);
  }
  for (const button of document.querySelectorAll('button')) {
    button.title = button.getAttribute('aria-label');
    button.addEventListener('pointerenter', CARD_HOVER);
    button.addEventListener('focus', event => { if (button.matches(':focus-visible')) CARD_HOVER(event); });
    button.addEventListener('click', () => {
      if (button.id === 'mute') send('volume', volume.valueAsNumber ? 0 : previousVolume);
      else send(button.dataset.action);
    });
  }
  window.addEventListener('keydown', event => { if (event.key === 'Escape') send('hide'); });
  function visibility() {
    panel.classList.toggle('appear', !document.hidden);
    if (document.hidden) { dragging.clear(); audio?.close(); audio = null; }
  }
  document.addEventListener('visibilitychange', visibility);
  visibility();
  ipcRenderer.on('tray-popover:state', render);
  window.addEventListener('pagehide', () => {
    ipcRenderer.removeListener('tray-popover:state', render);
    audio?.close();
  }, { once: true });
});
