const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const {promisify} = require('node:util');
const {execFile} = require('node:child_process');

test('Android edge-to-edge insets and background exit keep the native WebView alive', async () => {
  const root = path.resolve(__dirname,'../android/app/src/main');
  const read = file => fs.readFile(path.join(root,file),'utf8');
  const activity = await read('java/com/zenix/musicplayer/MainActivity.java');
  for (const fragment of [
    'WindowCompat.setDecorFitsSystemWindows(getWindow(), false)', 'content.setPadding(0, 0, 0, overlap)',
    'LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS', 'LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES',
    'setNavigationBarContrastEnforced(false)', 'setStatusBarContrastEnforced(false)',
    'setAppearanceLightStatusBars(false)', 'setAppearanceLightNavigationBars(false)',
    'if (ready) pushSafeAreaInsets()', 'zenix-safe-area', 'Locale.US',
  ]) assert.ok(activity.includes(fragment),fragment);
  assert.doesNotMatch(activity,/setPadding\(safeBars/);
  const plugin = await read('java/com/zenix/musicplayer/ZenixNativePlugin.java');
  assert.match(plugin,/action\.equals\("exit"\)[^}]+runOnUiThread[^}]+moveTaskToBack\(true\)/);
  const styles = await read('res/values/styles.xml');
  for (const bar of ['navigationBarColor','statusBarColor']) assert.ok(styles.includes(bar+'">@android:color/transparent'));
  for (const entry of ['index.html','index.android.html']) {
    assert.match(await fs.readFile(path.resolve(__dirname,'..',entry),'utf8'), /viewport-fit=cover/);
  }
});

test('desktop and mobile loading status hides without stopping, recalls and recenters the playing sticker', async t => {
  const dir = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'zenix-recall-'));
  t.after(() => fs.rm(dir, {recursive:true, force:true, maxRetries:5}));
  const {createServer} = await import('vite');
  const entry = 'scripts/fixtures/';
  const http = require('node:http').createServer();
  const vite = await createServer({
    cacheDir:path.join(dir,'vite'), optimizeDeps:{entries:[entry+'dynamic-island.html',entry+'mobile-playback-ui.html']}, logLevel:'error',
    plugins:[{
      name:'recall-native-fixture', enforce:'pre',
      resolveId(source, importer) {
        if (importer?.includes('/src/') && (source==='./native'||source==='../mobile/native')) {
          return path.resolve(__dirname,'fixtures/MobileNative.ts');
        }
        if (source.endsWith('/ZenixIntro')) return path.resolve(__dirname,'fixtures/MobileIntro.tsx');
      },
    }],
    server:{middlewareMode:true, watch:null, hmr:{server:http}},
  });
  http.on('request',(req,res) => {
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self' ws://127.0.0.1:* data: blob:; worker-src 'self' blob:");
    if (req.url==='/setup') { res.setHeader('Content-Type','text/html'); res.end('<!doctype html><title>Setup</title>'); }
    else vite.middlewares(req,res);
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
    [path.join(__dirname,'fixtures/ElectronLoadingCalloutHideRecall.cjs')], {env, windowsHide:true, timeout:120000})
    .catch(error => {throw Error([error.message,error.stdout,error.stderr].join('\n'));});
  assert.match(stdout,/RECALL_PASS/,stderr);
  t.diagnostic(stdout.trim());
});
