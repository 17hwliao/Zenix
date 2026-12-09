const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
const presetSource = fs.readFileSync(path.join(root, 'src/ui/lxPresets.ts'), 'utf8');
const compiled = ts.transpileModule(presetSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const presetModule = { exports: {} };
vm.runInNewContext(compiled, { exports: presetModule.exports });
const { LX_PRESETS, getPresetUrls, presetMatchesOrigin } = presetModule.exports;
const plain = value => JSON.parse(JSON.stringify(value));

test('golden presets lead the list with exact versioned URLs and legacy presets remain', () => {
  const expected = [
    ['yuningxi', '玉宁熙 V1.2.2', 'lx-%E7%8E%89%E5%AE%81%E7%86%99V1.2.2.js'],
    ['nianxin', '念心音源 v1.0.2', '%E5%BF%B5%E5%BF%83%E9%9F%B3%E6%BA%90%20v1.0.2.js'],
    ['stellarwave', 'StellarWave v3.2.0', 'stellarwave-v3.2.0.js'],
    ['xigua', '西瓜聚合', '%E8%A5%BF%E7%93%9C%E8%81%9A%E5%90%88.js'],
  ];
  assert.deepEqual(plain(LX_PRESETS.slice(0, 4).map(({ key, name, url }) => [key, name, url])), expected.map(([key, name, file]) => [key, name, `https://cdn.jsdelivr.net/gh/guoyue2010/lxmusic-@main/V260907/${file}`]));
  assert.deepEqual(plain(LX_PRESETS.slice(4).map(preset => preset.key)), ['xinghai', 'changqing', 'sixyin', 'huibq', 'flower', 'lx', 'ikun', 'grass']);
  assert.equal(new Set(LX_PRESETS.map(preset => preset.key)).size, 12);
});

test('download candidates preserve encoded paths, Git refs and existing pdone proxy', () => {
  for (const preset of LX_PRESETS.slice(0, 4)) {
    const raw = preset.url.replace('https://cdn.jsdelivr.net/gh/', 'https://raw.githubusercontent.com/').replace('@main/', '/main/');
    assert.deepEqual(plain(getPresetUrls(preset)), [preset.url, raw]);
  }
  const tagged = { key: 'tag', url: 'https://cdn.jsdelivr.net/gh/owner/repo@v1.2/folder/source%20one.js' };
  assert.equal(getPresetUrls(tagged)[1], 'https://raw.githubusercontent.com/owner/repo/v1.2/folder/source%20one.js');
  const legacy = LX_PRESETS.find(preset => preset.key === 'changqing');
  assert.deepEqual(plain(getPresetUrls(legacy)), [legacy.url, 'https://ghproxy.net/raw.githubusercontent.com/pdone/lx-music-source/main/changqing/latest.js']);
  for (const url of ['http://cdn.jsdelivr.net/gh/a/b@main/c.js', 'https://cdn.jsdelivr.net.evil/gh/a/b@main/c.js', 'https://cdn.jsdelivr.net/npm/package']) assert.deepEqual(plain(getPresetUrls({ key: 'other', url })), [url]);
  assert.deepEqual(plain(getPresetUrls({ key: 'missing' })), []);
});

test('installed lookup recognizes both mirrors and legacy proxies without matching other presets', () => {
  for (const preset of LX_PRESETS) {
    for (const address of getPresetUrls(preset)) assert.equal(presetMatchesOrigin(preset, address), true);
    assert.equal(presetMatchesOrigin(preset, 'https://example.test/unrelated.js'), false);
  }
  assert.equal(presetMatchesOrigin(LX_PRESETS[0], getPresetUrls(LX_PRESETS[1])[1]), false);
});

function progressHarness(state) {
  const effects = [], intervals = new Map(); let slot = 0, timerId = 0, now = 0;
  const hooks = {
    useRef: current => ({ current }),
    useState: initial => {
      const key = slot++ === 0 ? 'progress' : 'elapsed'; state[key] = initial;
      return [initial, value => { state[key] = value; if (key === 'progress' && value) state.stages.push(value); }];
    },
    useEffect: effect => effects.push(effect()),
  };
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(path.join(root, 'src/ui/useSourceImportProgress.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, {
    exports: module.exports, require: name => { assert.equal(name, 'react'); return hooks; },
    document: { activeElement: null }, HTMLElement: class {}, Date: { now: () => now },
    setInterval: callback => { intervals.set(++timerId, callback); return timerId; }, clearInterval: id => intervals.delete(id),
    requestAnimationFrame: () => 1, cancelAnimationFrame() {},
  });
  return { ...module.exports.useSourceImportProgress(value => { state.busy = value; }),
    tick: ms => { now += ms; for (const callback of intervals.values()) callback(); },
    dispose: () => effects.forEach(cleanup => cleanup?.()), timers: intervals,
  };
}

function installerHarness({ sources = [], preview = null, importUrl, confirmImport = async () => [] }) {
  const source = fs.readFileSync(path.join(root, 'src/ui/SourceSettings.tsx'), 'utf8');
  const body = source.slice(source.indexOf('  const importUrl ='), source.indexOf('  const openSettings ='));
  const code = ts.transpileModule(body, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const state = { busy: false, error: '', preview, permission: null, calls: [], cancelled: [], stages: [] };
  const progress = progressHarness(state);
  const context = {
    sources, getPresetUrls, presetMatchesOrigin, Error, URL, ...progress,
    window: { yzqxy: { sources: {
      importUrl: async address => { state.calls.push(address); return importUrl(address); },
      cancelImport: async token => { state.cancelled.push(token); },
      confirmImport,
    } } },
    discardPreview: async token => { state.cancelled.push(token); },
    setBusy: value => { state.busy = value; }, setError: value => { state.error = value; },
    setPreview: value => { state.preview = value; }, setPermission: value => { state.permission = value; },
    setSources: value => { state.sources = value; }, setUrl: value => { state.url = value; },
  };
  for (const [name, key] of [['busy', 'busy'], ['preview', 'preview'], ['permission', 'permission'], ['importProgress', 'progress'], ['url', 'url']]) Object.defineProperty(context, name, { get: () => state[key] });
  vm.createContext(context);
  vm.runInContext(`${code}\nglobalThis.install = installPreset; globalThis.installed = presetInstalled; globalThis.cancel = cancelImport; globalThis.load = loadPreview; globalThis.confirm = installPreview;`, context);
  return { state, install: context.install, installed: context.installed, cancel: context.cancel, load: context.load, confirm: context.confirm, ...progress };
}

const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };

test('real import stages expose both lines and elapsed time, without a made-up percentage', async () => {
  const first = deferred(), second = deferred();
  const harness = installerHarness({ importUrl: address => address.startsWith('https://cdn.') ? first.promise : second.promise });
  const pending = harness.install(LX_PRESETS[0]);
  assert.equal(harness.state.busy, true);
  assert.match(harness.state.progress.message, /线路 1\/2 · cdn.jsdelivr.net/);
  assert.equal(harness.state.progress.presetKey, 'yuningxi');
  harness.tick(2200); assert.equal(harness.state.elapsed, 2);
  first.reject(Error('offline')); await new Promise(setImmediate);
  assert.match(harness.state.progress.message, /切换备用线路（2\/2 · raw.githubusercontent.com）/);
  second.resolve({ token: 'fresh', kind: 'lx' }); await pending;
  assert.equal(harness.state.preview.token, 'fresh'); assert.equal(harness.state.progress, null);
  assert.equal(harness.timers.size, 0);
});

test('cancel immediately unlocks, stops fallback, cleans late tokens and cannot alter a newer import', async () => {
  const old = deferred(), fresh = deferred(); let count = 0;
  const harness = installerHarness({ importUrl: () => ++count === 1 ? old.promise : fresh.promise });
  const pendingOld = harness.install(LX_PRESETS[0]); harness.cancel();
  assert.equal(harness.state.busy, false); assert.equal(harness.state.progress, null); assert.equal(harness.timers.size, 0);
  const pendingFresh = harness.install(LX_PRESETS[1]);
  old.resolve({ token: 'stale', kind: 'lx' }); await pendingOld;
  assert.deepEqual(harness.state.cancelled, ['stale']); assert.equal(harness.state.preview, null); assert.equal(harness.state.error, '');
  assert.equal(harness.state.busy, true); assert.equal(harness.state.progress.presetKey, 'nianxin'); assert.equal(harness.state.calls.length, 2);
  fresh.resolve({ token: 'new', kind: 'lx' }); await pendingFresh;
  assert.equal(harness.state.preview.token, 'new');
});

test('cancelled failures and unmounted requests neither retry nor publish stale errors', async () => {
  for (const unmount of [false, true]) {
    const late = deferred(), harness = installerHarness({ importUrl: () => late.promise });
    const pending = harness.install(LX_PRESETS[0]);
    if (unmount) harness.dispose(); else harness.cancel();
    late.reject(Error('stale failure')); await pending;
    assert.equal(harness.state.calls.length, 1); assert.equal(harness.state.error, ''); assert.equal(harness.state.preview, null); assert.equal(harness.timers.size, 0);
  }
});

test('file previews and installation also use cancellable stages; late confirmation cannot clear a new preview', async () => {
  const late = deferred(), confirmation = deferred();
  const harness = installerHarness({ importUrl: async () => ({}), confirmImport: () => confirmation.promise });
  const file = harness.load(() => late.promise, '本地文件');
  assert.equal(harness.state.progress.target, '本地文件'); harness.cancel();
  late.resolve({ token: 'file-late', manifest: { id: 'file' } }); await file;
  assert.deepEqual(harness.state.cancelled, ['file-late']);
  harness.state.preview = { token: 'install', manifest: { name: '源' } };
  const installing = harness.confirm(); assert.equal(harness.state.progress.installing, true);
  harness.cancel(); harness.state.preview = { token: 'new-preview' };
  confirmation.resolve([]); await installing;
  assert.equal(harness.state.preview.token, 'new-preview'); assert.equal(harness.state.busy, false);
  assert.ok(harness.state.cancelled.includes('install'));
});

test('installer falls back after CDN failure and preserves existing permissions from raw origin', async () => {
  const preset = LX_PRESETS[0], [cdn, raw] = getPresetUrls(preset);
  const policy = { allowHttp: false, hosts: ['trusted.test'] };
  const installed = { origin: { label: raw }, networkPolicy: policy };
  // Fresh install uses CDN first.
  const fresh = installerHarness({ importUrl: async address => {
    if (address === cdn) throw Error('CDN unavailable');
    assert.equal(address, raw); return { token: 'raw-preview', kind: 'lx' };
  } });
  await fresh.install(preset);
  assert.deepEqual(fresh.state.calls, [cdn, raw]);
  assert.equal(fresh.state.preview.token, 'raw-preview');
  assert.equal(fresh.state.busy, false); assert.equal(fresh.state.error, '');
  assert.equal(fresh.state.permission.allowHttp, true);
  // Reacquiring a fallback-installed preset tries its successful origin first.
  const update = installerHarness({ sources: [installed], preview: { token: 'old-preview' }, importUrl: async () => ({ token: 'update', kind: 'lx' }) });
  assert.equal(update.installed(preset), installed);
  await update.install(preset);
  assert.deepEqual(update.state.calls, [raw]);
  assert.equal(update.state.permission, policy);
  assert.deepEqual(update.state.cancelled, ['old-preview']);
});

test('installer stops on primary success and deduplicates retries of installed mirrors', async () => {
  const preset = LX_PRESETS[2], [cdn, raw] = getPresetUrls(preset);
  const primary = installerHarness({ importUrl: async () => ({ token: 'cdn', kind: 'lx' }) });
  await primary.install(preset); assert.deepEqual(primary.state.calls, [cdn]);
  const fallback = installerHarness({ sources: [{ origin: { label: raw } }], importUrl: async address => {
    if (address === raw) throw Error('raw unavailable');
    return { token: 'cdn', kind: 'lx' };
  } });
  await fallback.install(preset); assert.deepEqual(fallback.state.calls, [raw, cdn]);
});

test('all mirror failures leave a visible error and release busy state; pdone proxy still works', async () => {
  const preset = LX_PRESETS[1];
  const failed = installerHarness({ importUrl: async () => { throw Error('offline'); } });
  await failed.install(preset);
  assert.deepEqual(failed.state.calls, plain(getPresetUrls(preset)));
  assert.equal(failed.state.error, `${preset.name}添加失败：offline`);
  assert.equal(failed.state.busy, false); assert.equal(failed.state.preview, null);
  const legacy = LX_PRESETS.find(preset => preset.key === 'huibq');
  const proxy = installerHarness({ importUrl: async address => {
    if (address === legacy.url) throw Error('raw unavailable');
    return { token: 'proxy', kind: 'lx' };
  } });
  await proxy.install(legacy);
  assert.deepEqual(proxy.state.calls, plain(getPresetUrls(legacy)));
  assert.equal(proxy.state.preview.token, 'proxy');
});

test('source packer handles all 12 presets and CDN fallback offline without writing artifacts', async () => {
  const writes = new Map(), requests = [];
  const file = path.join(root, 'scripts/Pack-Sources.mjs');
  const code = fs.readFileSync(file, 'utf8').replace(/^import .+;\r?$/gm, '').replaceAll('import.meta.url', 'fileUrl');
  const virtualFs = {
    mkdir: async () => {}, writeFile: async (name, data) => writes.set(name, data),
    readFile: async name => name === path.join(root, 'src/ui/lxPresets.ts') ? presetSource : writes.get(name),
    readdir: async directory => [...writes.keys()].filter(name => path.dirname(name) === directory).map(name => path.basename(name)),
  };
  const mockFetch = async url => {
    requests.push(url);
    if (url.startsWith('https://cdn.jsdelivr.net/')) throw Error('mock CDN failure');
    assert.ok(url.startsWith('https://raw.githubusercontent.com/'));
    return { ok: true, url, body: { getReader() {
      let sent = false;
      return { read: async () => sent ? { done: true } : (sent = true, { done: false, value: Buffer.from('// @name offline fixture') }), cancel: async () => {}, releaseLock() {} };
    } } };
  };
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  await new AsyncFunction('fs', 'path', 'fileURLToPath', 'fileUrl', 'createHash', 'zipSync', 'fetch', 'console', code)(virtualFs, path, require('node:url').fileURLToPath, require('node:url').pathToFileURL(file).href, require('node:crypto').createHash, () => Buffer.from('mock zip'), mockFetch, { log() {} });
  const bundle = [...writes].find(([name]) => name.endsWith('.zenixsources') && !name.includes('-Links.'));
  const sources = JSON.parse(bundle[1]).sources;
  assert.equal(sources.length, 12); assert.ok(sources.every(source => source.script && source.sha256));
  assert.deepEqual(sources.map(source => source.url), plain(LX_PRESETS.map(preset => preset.url)));
  for (const preset of LX_PRESETS.slice(0, 4)) assert.ok(requests.includes(getPresetUrls(preset)[1]));
});
