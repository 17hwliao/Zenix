const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const manifest = require('../public/assistant/zenbot/spin/manifest.json');

function fixture() {
  let now = 0, nextTimer = 0, observer, image, reduced = false, ready = 0;
  const timers = new Map();
  const document = Object.assign(new EventTarget(), { hidden: false });
  const window = new EventTarget();
  const media = Object.assign(new EventTarget(), { matches: false });
  const source = fs.readFileSync(path.resolve('src/ui/blog-turntable.ts'), 'utf8');
  const exports = {};
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText, {
    exports, require: () => manifest, document, window, matchMedia: () => media,
    performance: { now: () => now },
    Image: class { constructor() { image = this; } decode() { return Promise.resolve(); } },
    IntersectionObserver: class { constructor(callback) { observer = this; this.callback = callback; } observe() {} disconnect() { this.disconnected = true; } },
    setTimeout(callback, delay) { const id = ++nextTimer; timers.set(id, { callback, due: now + delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
  });
  const area = Object.assign(new EventTarget(), {
    dataset: {}, matches: () => false, hasPointerCapture: () => false,
    getBoundingClientRect: () => ({ left: 0, right: 300, top: 0, bottom: 300 }),
  });
  const sprite = { style: {}, dataset: {} };
  const dispose = exports.mountBlogTurntable(area, sprite, 'atlas.webp', { reduced: () => reduced, ready: () => ready++, failed: () => assert.fail('image failed') });
  const event = (type, values = {}) => area.dispatchEvent(Object.assign(new Event(type), { pointerType: 'mouse', pointerId: 1, button: 0, isPrimary: true, clientX: 0, clientY: 0, ...values }));
  return {
    api: exports, area, sprite, document, window, media, timers, event, dispose,
    load: () => image.onload(), ready: () => ready,
    visible: value => observer.callback([{ isIntersecting: value }]),
    reduced(value) { reduced = value; window.dispatchEvent(new Event('zenix-space-settings')); },
    advance(milliseconds) {
      const end = now + milliseconds;
      while (timers.size) {
        const [id, timer] = [...timers].sort((left, right) => left[1].due - right[1].due)[0];
        if (timer.due > end) break;
        now = timer.due; timers.delete(id); timer.callback();
      }
      now = end;
    },
  };
}

test('the approved blog atlas keeps its corrected rotation order', () => {
  const { api, dispose } = fixture();
  try {
    assert.equal(api.turntableFrame(-1), 23);
    assert.equal(api.turntableFrame(24), 0);
    assert.equal(api.turntablePosition(0), '0% 0%');
    assert.equal(api.turntablePosition(1), '100% 100%');
    assert.equal(api.turntablePosition(5), '20% 100%');
    assert.equal(api.turntablePosition(6), '0% 100%');
    assert.equal(api.turntablePosition(23), '20% 0%');
    assert.equal(manifest.sequence, 'front, viewer-right profile, back, viewer-left profile, front (matches reference avatar-spin.webp)');
    assert.equal(new Set(manifest.frameOrder).size, 24);
    for (const [name, hash] of [
      ['turntable.webp', '056567e165b53a828089bbd978d98e7b73cf3c150eabb574572ccbc53b7f6743'],
      ['front.webp', '2576478d451962da3ffd4a35d7bbfed915c5107c6fbdae2f3624f2c21c31792a'],
    ]) {
      const bytes = fs.readFileSync(path.resolve('public/assistant/zenbot/spin', name));
      assert.equal(require('node:crypto').createHash('sha256').update(bytes).digest('hex'), hash);
    }
  } finally { dispose(); }
});

test('turntable uses frame deadlines, preserves input direction, and sleeps offscreen or reduced', async () => {
  const state = fixture();
  try {
    await state.load();
    assert.equal(state.ready(), 1);
    assert.equal(state.timers.size, 0, 'loading offscreen never starts a loop');
    state.visible(true);
    assert.equal(state.timers.size, 1);
    state.advance(600);
    assert.equal(state.sprite.dataset.frame, '6');
    state.event('pointerenter', { clientX: 50 });
    assert.equal(state.timers.size, 0);
    state.event('pointermove', { clientX: 64 });
    assert.equal(state.sprite.dataset.frame, '7');
    state.event('pointermove', { clientX: 36 });
    assert.equal(state.sprite.dataset.frame, '5');
    state.event('keydown', { key: 'Home' });
    assert.equal(state.sprite.dataset.frame, '0');
    state.event('keydown', { key: 'ArrowRight' });
    assert.equal(state.sprite.dataset.frame, '1');
    state.event('keydown', { key: 'ArrowLeft' });
    assert.equal(state.sprite.dataset.frame, '0');
    state.event('pointerleave');
    state.event('blur');
    state.reduced(true);
    assert.equal(state.timers.size, 0);
    state.event('pointerdown', { pointerType: 'touch', clientX: 0 });
    state.event('pointermove', { pointerType: 'touch', clientX: 28 });
    assert.equal(state.sprite.dataset.frame, '2', 'manual input remains immediate while reduced');
    state.event('pointercancel', { pointerType: 'touch' });
    state.reduced(false);
    assert.equal(state.timers.size, 1);
    state.document.hidden = true;
    state.document.dispatchEvent(new Event('visibilitychange'));
    assert.equal(state.timers.size, 0);
    state.document.hidden = false;
    state.document.dispatchEvent(new Event('visibilitychange'));
    assert.equal(state.timers.size, 1);
    state.visible(false);
    assert.equal(state.timers.size, 0);
    state.visible(true);
    assert.equal(state.timers.size, 1);
  } finally { state.dispose(); }
  assert.equal(state.timers.size, 0);
  const frame = state.sprite.dataset.frame;
  state.event('keydown', { key: 'ArrowRight' });
  state.advance(1000);
  assert.equal(state.sprite.dataset.frame, frame);
});
