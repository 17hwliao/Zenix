const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');

test('real Electron version and source controls stay readable and non-overlapping on desktop and mobile', {skip: process.platform !== 'win32'}, async t => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'zenix-version-layout-'));
  const {createServer} = await import('vite');
  const server = await createServer({
    cacheDir: path.join(folder, 'vite-cache'),
    optimizeDeps: {entries: ['scripts/fixtures/version-layout.html']},
    plugins: [{
      name: 'version-layout-native-fixture',
      enforce: 'pre',
      resolveId(source, importer) {
        if (importer?.includes('/src/mobile/') && source === './native') return path.resolve(__dirname, 'fixtures/MobileNative.ts');
      },
    }],
    server: {middlewareMode: true, hmr: false, ws: false},
    logLevel: 'error',
  });
  const http = require('node:http').createServer(server.middlewares);
  await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await server.close();
    await new Promise(resolve => http.close(resolve));
    await fs.rm(folder, {recursive: true, force: true});
  });
  for (const mode of ['desktop', 'mobile']) {
    const env = {
      ...process.env,
      ZENIX_TEST_USER_DATA: path.join(folder, mode),
      ZENIX_TEST_UI_URL: `http://127.0.0.1:${http.address().port}/scripts/fixtures/version-layout.html?mode=${mode}`,
      ZENIX_VERSION_LAYOUT_MODE: mode,
    };
    delete env.ELECTRON_RUN_AS_NODE;
    const {stdout, stderr} = await promisify(execFile)(
      require('electron'),
      [path.join(__dirname, 'fixtures/ElectronVersionLayout.cjs')],
      {env, timeout: 90000, windowsHide: true},
    ).catch(error => {
      throw Error(`${error.message}\n${error.stdout || ''}\n${error.stderr || ''}`);
    });
    assert.match(stdout, new RegExp(`VERSION_LAYOUT_${mode.toUpperCase()}_PASS`), stderr);
  }
});
