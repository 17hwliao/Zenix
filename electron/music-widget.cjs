const SOUND_KEY = 'zenix.ui-sounds.v1';
let audioCtx = null;
let lastHoverTick = 0;

function readSoundEnabled() {
  try {
    const saved = JSON.parse(localStorage.getItem(SOUND_KEY) || '{}');
    if (saved.enabled === false) return { enabled: false, volume: 0 };
    const vol = Number.isFinite(Number(saved.volume)) ? Math.max(0, Math.min(1, Number(saved.volume))) : 0.45;
    return { enabled: vol > 0, volume: vol };
  } catch {
    return { enabled: true, volume: 0.45 };
  }
}

function playCardHoverTick() {
  if (document.hidden) return;
  const cfg = readSoundEnabled();
  if (!cfg.enabled) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') void audioCtx.resume();
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1180, now);
    osc.frequency.exponentialRampToValueAtTime(640, now + 0.032);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.004, cfg.volume * 0.055), now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.036);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.04);
  } catch { /* Audio cue is strictly optional. */ }
}

function formatClock(seconds) {
  const safe = Math.max(0, Math.floor(Number(seconds) || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

const buttons = document.querySelectorAll('[data-action]');
buttons.forEach(button => {
  button.addEventListener('pointerenter', event => {
    if (event.pointerType === 'touch' || button.disabled) return;
    const now = Date.now();
    if (now - lastHoverTick < 90) return;
    lastHoverTick = now;
    playCardHoverTick();
  });
  button.addEventListener('click', () => {
    playCardHoverTick();
    void window.zenixWidget.action(button.dataset.action);
  });
});

document.addEventListener('visibilitychange', () => {
  document.body.dataset.hidden = document.hidden ? 'true' : 'false';
});

const disc = document.querySelector('.disc');
const cover = document.querySelector('.cover');
const titleEl = document.querySelector('.title');
const artistEl = document.querySelector('.artist');
const timeEl = document.querySelector('.time');
const fillEl = document.querySelector('.progress-fill');
const pinBtn = document.querySelector('[data-action="pin"]');
const playIcon = document.querySelector('.icon-play');
const pauseIcon = document.querySelector('.icon-pause');
let currentCover = '';

if (cover) {
  cover.addEventListener('load', () => { if (currentCover) disc?.classList.add('has-cover'); });
  cover.addEventListener('error', () => { disc?.classList.remove('has-cover'); });
}

window.zenixWidget.observe(state => {
  const playing = state.playing === true;
  document.body.dataset.playing = playing ? 'true' : 'false';
  pinBtn?.setAttribute('aria-pressed', String(state.pinned === true));
  if (titleEl) titleEl.textContent = state.title || '还没有播放歌曲';
  if (artistEl) artistEl.textContent = state.artist || '你的音乐，自成宇宙。';
  if (playIcon) playIcon.hidden = playing;
  if (pauseIcon) pauseIcon.hidden = !playing;

  const nextCover = typeof state.coverUrl === 'string' ? state.coverUrl : '';
  if (cover && nextCover !== currentCover) {
    currentCover = nextCover;
    if (nextCover) {
      cover.src = nextCover;
    } else {
      cover.removeAttribute('src');
      disc?.classList.remove('has-cover');
    }
  }

  const duration = Number(state.duration) || 0;
  const position = Math.min(duration, Math.max(0, Number(state.position) || 0));
  if (timeEl) timeEl.textContent = duration > 0 ? `${formatClock(position)} / ${formatClock(duration)}` : '';
  if (fillEl) fillEl.style.width = duration > 0 ? `${Math.round((position / duration) * 1000) / 10}%` : '0%';
});
