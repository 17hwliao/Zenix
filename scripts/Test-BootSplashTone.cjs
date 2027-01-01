const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildSync } = require('esbuild');

const root = path.resolve(__dirname, '..');

function loadBackgroundTone() {
  const code = buildSync({
    entryPoints: [path.join(root, 'src/features/themes/backgroundTone.ts')],
    platform: 'node',
    bundle: true,
    packages: 'external',
    write: false,
  }).outputFiles[0].text;
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, require);
  return mod.exports;
}

const memory = new Map();
global.window = new EventTarget();
global.localStorage = {
  getItem: key => (memory.has(key) ? memory.get(key) : null),
  setItem: (key, value) => memory.set(key, String(value)),
  removeItem: key => memory.delete(key),
};

const tone = loadBackgroundTone();

test('boot splash defaults to neon-noir red when no background or custom color is set', () => {
  const palette = tone.resolveBootConsolePalette({ mode: 'auto', customColor: '#60a5fa', clarity: 'clear' }, null);
  assert.equal(palette.source, 'default');
  assert.equal(palette.hex, '#e63946');
  assert.equal(palette.brightHex, '#ff6b77');
  assert.equal(palette.vars['--boot-accent'], '#e63946');
});

test('boot splash adapts automatically to extracted background color in auto mode', () => {
  const palette = tone.resolveBootConsolePalette({ mode: 'auto', customColor: '#60a5fa', clarity: 'clear' }, '#1e88e5');
  assert.equal(palette.source, 'auto');
  assert.notEqual(palette.hex, '#e63946');
  assert.match(palette.hex, /^#[0-9a-f]{6}$/);
  assert.equal(palette.vars['--boot-accent'], palette.hex);
  assert.match(palette.vars['--boot-screen-tint'], /radial-gradient/);
});

test('boot splash adapts to user custom colors and lifts overly dark picks for legibility', () => {
  const bright = tone.resolveBootConsolePalette({ mode: 'custom', customColor: '#34d399', clarity: 'clear' }, null);
  assert.equal(bright.source, 'custom');
  assert.notEqual(bright.hex, '#e63946');

  const veryDark = tone.resolveBootConsolePalette({ mode: 'custom', customColor: '#120824', clarity: 'clear' }, null);
  assert.equal(veryDark.source, 'custom');
  const r = parseInt(veryDark.hex.slice(1, 3), 16);
  const g = parseInt(veryDark.hex.slice(3, 5), 16);
  const b = parseInt(veryDark.hex.slice(5, 7), 16);
  assert.ok(Math.max(r, g, b) > 150, `expected lifted dark custom accent, got ${veryDark.hex}`);
});

test('boot splash adapts to monochrome mode and writes root CSS variables', () => {
  const props = new Map();
  const fakeRoot = {
    dataset: { theme: 'dark' },
    style: {
      setProperty: (k, v) => props.set(k, v),
      removeProperty: k => props.delete(k),
    },
  };

  tone.applyBackgroundToneToRoot(fakeRoot, { mode: 'mono', customColor: '#60a5fa', clarity: 'clear' }, '#34d399', true);
  assert.equal(props.get('--boot-accent'), '#e8eaf0');
  assert.equal(props.get('--boot-accent-bright'), '#ffffff');

  tone.applyBackgroundToneToRoot(fakeRoot, { mode: 'auto', customColor: '#60a5fa', clarity: 'clear' }, '#34d399', true);
  assert.notEqual(props.get('--boot-accent'), '#e63946');
  assert.notEqual(props.get('--boot-accent'), '#e8eaf0');

  tone.applyBackgroundToneToRoot(fakeRoot, { mode: 'auto', customColor: '#60a5fa', clarity: 'clear' }, null, false);
  assert.equal(props.get('--boot-accent'), '#e63946');
});

test('ZenixIntro binds adaptive boot CSS variables with default red fallback', () => {
  const css = fs.readFileSync(path.join(root, 'src/ui/ZenixIntro.css'), 'utf8');
  const tsx = fs.readFileSync(path.join(root, 'src/ui/ZenixIntro.tsx'), 'utf8');
  assert.match(css, /var\(--boot-accent,\s*#e63946\)/);
  assert.match(css, /var\(--boot-accent-bright,\s*#ff6b77\)/);
  assert.match(css, /var\(--boot-accent-border,/);
  assert.doesNotMatch(css, /:\s*#e63946\s*;/);
  assert.match(tsx, /resolveBootConsolePalette/);
  assert.match(tsx, /data-boot-tone=\{bootPalette\.source\}/);
});
