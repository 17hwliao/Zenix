const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = relative => fs.readFileSync(path.resolve(__dirname, '..', relative), 'utf8');

test('long-press triple-like hook defines charge, complete, move-cancel, and click suppression', () => {
  const hook = read('src/ui/useTripleLike.ts');
  assert.match(hook, /TRIPLE_HOLD_START_MS\s*=\s*120/);
  assert.match(hook, /TRIPLE_HOLD_COMPLETE_MS\s*=\s*620/);
  assert.match(hook, /MOVE_CANCEL_PX\s*=\s*12/);
  assert.match(hook, /consumeSuppressClick/);
  assert.match(hook, /onPointerDown/);
  assert.match(hook, /onPointerMove/);
  assert.match(hook, /onPointerUp/);
  assert.match(hook, /onPointerCancel/);
});

test('desktop TrackQuickActions wires long-press charge ring and triple-save celebration portal', () => {
  const tsx = read('src/ui/TrackQuickActions.tsx');
  const css = read('src/ui/TrackQuickActions.css');
  assert.match(tsx, /useTripleLike\(triggerTripleSave\)/);
  assert.match(tsx, /if \(!liked\) onToggleSaved\?\.\('liked', track\)/);
  assert.match(tsx, /if \(!favorite\) onToggleSaved\?\.\('favorites', track\)/);
  assert.match(tsx, /triple\.consumeSuppressClick\(\)/);
  assert.match(tsx, /yz-triple-ring/);
  assert.match(tsx, /yz-triple-feedback/);
  assert.match(css, /@keyframes yz-triple-charge/);
  assert.match(css, /@keyframes yz-triple-halo/);
  assert.match(css, /@keyframes yz-triple-particle/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
});

test('mobile track actions wire long-press charge ring into SaveFeedback triple celebration', () => {
  const mobile = read('src/mobile/MobileApp.tsx');
  const feedback = read('src/mobile/SaveFeedback.tsx');
  const css = read('src/mobile/mobile.css');
  assert.match(mobile, /MobileTrackActions/);
  assert.match(mobile, /quickSave\(song, \['liked', 'favorites'\]\)/);
  assert.match(mobile, /useTripleLike\(onTriple\)/);
  assert.match(mobile, /triple\.consumeSuppressClick\(\)/);
  assert.match(mobile, /mobile-triple-ring/);
  assert.match(feedback, /一键三连 · 已加入喜欢和收藏/);
  assert.match(feedback, /is-triple/);
  assert.match(css, /@keyframes mobile-triple-charge/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
});
