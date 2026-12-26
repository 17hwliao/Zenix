const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

test('lattice playback clock subscriptions stay inside progress and lyric leaves', () => {
  const root = path.resolve(__dirname, '..');
  const source = fs.readFileSync(path.join(root, 'src/ui/LatticePlayer.tsx'), 'utf8');
  const componentStart = source.indexOf('export default function LatticePlayer');
  assert(componentStart > 0, 'LatticePlayer component must be present');
  const leafSource = source.slice(0, componentStart);
  const componentSource = source.slice(componentStart);
  assert.match(leafSource, /useActiveLyricIndex\(lyrics,fallbackPosition,display\.offset\)/);
  assert.equal((leafSource.match(/usePlaybackPosition\(fallbackPosition\)/g) || []).length, 2);
  assert.doesNotMatch(componentSource, /\busePlaybackPosition\s*\(/);
  assert.doesNotMatch(componentSource, /\buseActiveLyricIndex\s*\(/);
  const clock = fs.readFileSync(path.join(root, 'src/core/usePlaybackClock.ts'), 'utf8');
  assert.match(clock, /useSyncExternalStore\(\s*player\.subscribeClock,\s*readIndex,/);
  assert.match(clock, /activeLyricIndex\(lines,/);
});

test('real Electron React UI: transport, home double click, queue collections and remount', { skip: process.platform !== 'win32' ? 'Electron DOM fixture runs on Windows CI' : false }, async t => {
  const { createServer } = await import('vite');
  const folder = await fsp.mkdtemp(path.join(os.tmpdir(), 'zenix-ui-regression-'));
  const http=require('node:http').createServer();
  const server = await createServer({ cacheDir:path.join(folder,'vite-cache'), optimizeDeps: { entries: ['scripts/fixtures/player-ui.html'] }, server: { middlewareMode:true, hmr:false,watch:{ignored:['**/release/**','**/android/**','**/dist/**']} }, logLevel: 'error' }); http.on('request',server.middlewares);await new Promise(resolve=>http.listen(0,'127.0.0.1',resolve)); t.after(async () => {await server.close();await new Promise(resolve=>http.close(resolve));await fsp.rm(folder, { recursive: true, force: true });});
  const env = { ...process.env, ZENIX_TEST_USER_DATA: folder, ZENIX_TEST_UI_URL: `http://127.0.0.1:${http.address().port}/scripts/fixtures/player-ui.html` }; delete env.ELECTRON_RUN_AS_NODE;
  const { stdout, stderr } = await promisify(execFile)(require('electron'), [path.join(__dirname, 'fixtures/ElectronPlayerUi.cjs')], { env, timeout: 90000, windowsHide: true }).catch(error => { throw Error(`${error.message}\n${error.stdout || ''}\n${error.stderr || ''}`); });
  assert.match(stdout, /PLAYER_UI_INTEGRATION_PASS/, stderr);
  // Keep only the synthetic screenshot for review, never the disposable profile.
  const output = path.resolve(__dirname, '../release/regression'); await fsp.mkdir(output, { recursive: true });for(const name of ['expanded-song.png','home-maximized.png','home-layout.json','desktop-settings.png',...[526,760,320].flatMap(width=>[`version-controls-${width}x${width===526?330:620}-not-current.png`,`version-controls-${width}x${width===526?330:620}-current.png`])])await fsp.copyFile(path.join(folder,name),path.join(output,name));
});
test('real Electron React UI: persistent update dismissal, next release and mobile search geometry', { skip: process.platform !== 'win32' ? 'Electron DOM fixture runs on Windows CI' : false }, async t => {
  const { createServer } = await import('vite');
  const folder = await fsp.mkdtemp(path.join(os.tmpdir(), 'zenix-update-regression-'));
  const server = await createServer({ cacheDir:path.join(folder,'vite-cache'), optimizeDeps: { entries: ['scripts/fixtures/updates-ui.html'] }, server: { middlewareMode:true, hmr:false }, logLevel: 'error' }); const http=require('node:http').createServer(server.middlewares);await new Promise(resolve=>http.listen(0,'127.0.0.1',resolve)); t.after(async () => {await server.close();await new Promise(resolve=>http.close(resolve));await fsp.rm(folder, { recursive: true, force: true });});
  const env = { ...process.env, ZENIX_TEST_USER_DATA: folder, ZENIX_TEST_UI_URL: `http://127.0.0.1:${http.address().port}/scripts/fixtures/updates-ui.html` }; delete env.ELECTRON_RUN_AS_NODE;
  const { stdout, stderr } = await promisify(execFile)(require('electron'), [path.join(__dirname, 'fixtures/ElectronUpdatesUi.cjs')], { env, timeout: 45000, windowsHide: true });
  assert.match(stdout, /UPDATES_SEARCH_UI_PASS/, stderr);
  const output = path.resolve(__dirname, '../release/regression'); await fsp.mkdir(output, { recursive: true }); await fsp.copyFile(path.join(folder, 'mobile-search.png'), path.join(output, 'mobile-search.png'));
});
