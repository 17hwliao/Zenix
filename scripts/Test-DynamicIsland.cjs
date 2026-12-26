const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const {promisify} = require('node:util');
const {execFile} = require('node:child_process');

test('default island, onboarding, full-bleed wallpaper, playback, workspaces and classic round trip', async t => {
  const dir = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'zenix-island-'));
  t.after(() => fs.rm(dir, {recursive:true, force:true, maxRetries:5}));
  const {createServer} = await import('vite');
  const entry = 'scripts/fixtures/dynamic-island.html';
  const http = require('node:http').createServer();
  const vite = await createServer({
    cacheDir:path.join(dir,'vite'), optimizeDeps:{entries:[entry]}, logLevel:'error',
    server:{middlewareMode:true, watch:null, hmr:{server:http}},
  });
  http.on('request',(req,res) => {
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self' ws://127.0.0.1:* data: blob:; worker-src 'self' blob:");
    vite.middlewares(req,res);
  });
  await new Promise(resolve => http.listen(0,'127.0.0.1',resolve));
  t.after(async () => {
    await vite.close();
    await new Promise(resolve => http.close(resolve));
  });
  const env = {...process.env, ZENIX_TEST_USER_DATA:dir,
    ZENIX_TEST_UI_URL:'http://127.0.0.1:'+http.address().port+'/'+entry};
  delete env.ELECTRON_RUN_AS_NODE;
  const {stdout, stderr} = await promisify(execFile)(require('electron'),
    [path.join(__dirname,'fixtures/ElectronDynamicIsland.cjs')], {env, windowsHide:true, timeout:120000})
    .catch(error => {throw Error([error.message,error.stdout,error.stderr].join('\n'));});
  assert.match(stdout,/ISLAND_PASS/,stderr);
  t.diagnostic(stdout.trim());
});
