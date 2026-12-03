const test = require('node:test');
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

test('mobile companion is visible by default and retargets from playback to navigation', {
  skip: process.platform !== 'win32' ? 'Electron DOM fixture runs on Windows' : false,
}, async t => {
  const folder = await fsp.mkdtemp(path.join(os.tmpdir(), 'zenix-mobile-companion-'));
  const { createServer } = await import('vite');
  const vite = await createServer({
    cacheDir: path.join(folder, 'vite-cache'),
    optimizeDeps: { entries: ['scripts/fixtures/mobile-companion.html'] },
    plugins: [{
      name: 'mobile-companion-native-fixture',
      enforce: 'pre',
      resolveId(source, importer) {
        if (importer?.includes('/src/') && (source === './native' || source === '../mobile/native')) {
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
  const { stdout, stderr } = await promisify(execFile)(
    require('electron'),
    [path.join(__dirname, 'fixtures/ElectronMobileCompanion.cjs')],
    { env, windowsHide: true, timeout: 90000 },
  ).catch(error => {
    throw Error(`${error.message}\n${error.stdout || ''}\n${error.stderr || ''}`);
  });
  assert.match(stdout, /MOBILE_COMPANION_PASS/, stderr);
});
