const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

function unit(file) {
  const code = require('esbuild').buildSync({
    entryPoints: [file],
    platform: 'node',
    format: 'cjs',
    bundle: false,
    write: false,
  }).outputFiles[0].text;
  const mod = { exports: {} };
  const fakeRequire = id => (id.endsWith('.css') || id.startsWith('./') ? {} : require(id));
  new Function('require', 'module', 'exports', code)(fakeRequire, mod, mod.exports);
  return mod.exports;
}

test('formatLoopTime and clampAbPoints handle edge timestamps', () => {
  const { formatLoopTime, clampAbPoints } = unit('src/ui/PlaybackQuickPanel.tsx');
  assert.equal(formatLoopTime(0), '0:00');
  assert.equal(formatLoopTime(42.5), '0:42.5');
  assert.equal(formatLoopTime(125), '2:05');
  assert.equal(formatLoopTime(-5), '0:00');
  assert.deepEqual(clampAbPoints(-2, 0.1, 180), { start: 0, end: 0.5 });
  assert.deepEqual(clampAbPoints(179.9, 250, 180), { start: 179.5, end: 180 });
  assert.deepEqual(clampAbPoints(30.24, 65.76, 180), { start: 30.2, end: 65.8 });
});

test('Electron mobile & desktop compact version pill + playback quick config dialog', async t => {
  const dir = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'zenix-pq-'));
  const http = require('node:http').createServer();
  const { createServer } = await import('vite');
  const entry = 'scripts/fixtures/PlaybackQuickPanelFixture.tsx';
  const vite = await createServer({
    cacheDir: path.join(dir, 'vite'),
    logLevel: 'error',
    optimizeDeps: { entries: [entry] },
    server: { middlewareMode: true, watch: null, hmr: false },
  });
  t.after(async () => {
    await vite.close();
    await new Promise(resolve => http.close(resolve));
    await fs.rm(dir, { force: true, recursive: true, maxRetries: 5 });
  });
  http.on('request', async (req, res) => {
    if (req.url !== '/') return vite.middlewares(req, res);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(await vite.transformIndexHtml(
      '/',
      '<!doctype html><html lang="zh"><body><div id="root"></div><script type="module" src="/' + entry + '"></script></body></html>',
    ));
  });
  await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
  const env = { ...process.env, PQ_PROFILE: dir, PQ_URL: 'http://127.0.0.1:' + http.address().port + '/' };
  delete env.ELECTRON_RUN_AS_NODE;
  const { stdout } = await promisify(execFile)(
    require('electron'),
    [path.join(__dirname, 'fixtures/ElectronPlaybackQuickPanel.cjs')],
    { env, windowsHide: true, timeout: 120000 },
  ).catch(e => { throw Error([e.message, e.stdout, e.stderr].join('\n')); });
  assert.match(stdout, /PLAYBACK_QUICK_PASS/);
});
