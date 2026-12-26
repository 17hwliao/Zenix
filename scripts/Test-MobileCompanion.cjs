const test = require('node:test');
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

async function runElectronMobileFixture(t, electronFixture) {
  const folder = await fsp.mkdtemp(path.join(os.tmpdir(), 'zenix-mobile-companion-'));
  const { createServer } = await import('vite');
  const vite = await createServer({
    root: path.resolve(__dirname, '..'),
    cacheDir: path.join(folder, 'vite-cache'),
    optimizeDeps: { entries: ['scripts/fixtures/mobile-companion.html'] },
    plugins: [{
      name: 'mobile-companion-native-fixture',
      enforce: 'pre',
      resolveId(source, importer) {
        const normalizedImporter = String(importer || '').replaceAll('\\', '/');
        if (normalizedImporter.includes('/src/') && (source === './native' || source === '../mobile/native')) {
          return path.resolve(__dirname, 'fixtures/MobileNative.ts');
        }
      },
    }],
    server: { middlewareMode: true, hmr: false, ws: false },
    logLevel: 'error',
  });
  const http = require('node:http').createServer(vite.middlewares);
  await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    http.closeAllConnections();
    await vite.close();
    await new Promise(resolve => http.close(resolve));
    await fsp.rm(folder, { recursive: true, force: true });
  });

  const env = {
    ...process.env,
    ZENIX_TEST_USER_DATA: folder,
    ZENIX_TEST_UI_URL: `http://127.0.0.1:${http.address().port}/scripts/fixtures/mobile-companion.html`,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  return promisify(execFile)(
    require('electron'),
    [path.join(__dirname, 'fixtures', electronFixture)],
    { env, windowsHide: true, timeout: 90000 },
  ).catch(error => {
    throw Error(`${error.message}\n${error.stdout || ''}\n${error.stderr || ''}`);
  });
}

test('mobile companion is visible by default and retargets from playback to navigation', {
  skip: process.platform !== 'win32' ? 'Electron DOM fixture runs on Windows' : false,
}, async t => {
  const { stdout, stderr } = await runElectronMobileFixture(t, 'ElectronMobileCompanion.cjs');
  assert.match(stdout, /MOBILE_COMPANION_PASS/, stderr);
});

test('mobile cold-start entries open karaoke PK and both music assistant paths', {
  skip: process.platform !== 'win32' ? 'Electron DOM fixture runs on Windows' : false,
}, async t => {
  const { stdout, stderr } = await runElectronMobileFixture(t, 'ElectronMobileEntryPoints.cjs');
  assert.match(stdout, /MOBILE_ENTRY_POINTS_PASS/, stderr);
});
