const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');

if (!process.env.ZENIX_TEST_USER_DATA) throw Error('Isolated user data is required');
app.setPath('userData', process.env.ZENIX_TEST_USER_DATA);
app.disableHardwareAcceleration();
BrowserWindow.prototype.show = function () {};
BrowserWindow.prototype.focus = function () {};
const { AssistantModel } = require('../../electron/runtime/assistant-model.cjs');
const loadModel = AssistantModel.prototype.load;
let releaseModel;
let modelStarted = false;
const heldModel = new Promise(resolve => { releaseModel = resolve; });
AssistantModel.prototype.load = async function () {
  modelStarted = true;
  await heldModel;
  return loadModel.call(this);
};
const { OfflineTasks } = require('../../electron/runtime/offline-tasks.cjs');
const loadTasks = OfflineTasks.prototype.load;
let releasePolicy;
const heldPolicy = new Promise(resolve => { releasePolicy = resolve; });
OfflineTasks.prototype.load = async function () {
  await heldPolicy;
  return loadTasks.call(this);
};
require('../../electron/main.cjs');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

app.whenReady().then(async () => {
  const deadline = Date.now() + 20000;
  let host;
  while (Date.now() < deadline) {
    host = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().endsWith('/dist/index.html'));
    if (host && !host.webContents.isLoading() && modelStarted) break;
    await pause(25);
  }
  assert(host && modelStarted, 'production initialization started');
  const run = code => host.webContents.executeJavaScript(code);
  await run(`window.readinessModelDone = false;
    window.readinessModelRequest = window.yzqxy.assistantModel.invoke({action:'read'}).then(() => {window.readinessModelDone = true;});
    window.readinessCoreDone = false;
    window.readinessCoreRequest = Promise.all([window.yzqxy.library.load(), window.yzqxy.appearance.load(), window.yzqxy.sources.list()]).then(() => {window.readinessCoreDone = true;});
    window.readinessAudioResult = '';
    window.readinessAudioRequest = window.yzqxy.sources.resolve({id:'source:fixture:1',providerId:'fixture',remoteId:'1'},'high','',true,crypto.randomUUID()).then(() => {window.readinessAudioResult='unexpected success';}, error => {window.readinessAudioResult=String(error);});
    undefined;`);
  await pause(100);
  assert.equal(await run('window.readinessCoreDone'), false, 'core operations wait for saved network preferences');
  assert.equal(await run('window.readinessAudioResult'), '');
  await run('window.yzqxy.updates.invoke({operation:"state"})');
  releasePolicy();
  const core = await Promise.race([
    run(`Promise.all([window.yzqxy.library.load(), window.yzqxy.appearance.load(), window.yzqxy.sources.list(), window.yzqxy.updates.invoke({operation:'state'})]).then(() => true)`),
    pause(3000).then(() => false),
  ]);
  assert(core, 'core reads and updater work while model initialization is blocked');
  await run('window.readinessAudioRequest');
  assert.match(await run('window.readinessAudioResult'), /网络偏好限制/);
  assert.equal(await run('window.readinessModelDone'), false);
  releaseModel();
  await run('window.readinessModelRequest');
  assert.equal(await run('window.readinessModelDone'), true);
  const metrics = await run(`(async () => {
    const snapshot = await window.yzqxy.library.load();
    const changes = [];
    const stop = window.yzqxy.library.onChanged(change => changes.push(change));
    const started = performance.now();
    const created = await window.yzqxy.library.mutatePlaylists({action:'create',name:'IPC fixture'});
    const mutationRoundTripMs = performance.now()-started;
    await new Promise(resolve => setTimeout(resolve, 30));
    stop();
    const bytes = value => new TextEncoder().encode(JSON.stringify(value)).length;
    return {records:snapshot.tracks.length, fullBytes:bytes(snapshot),
      deltaBytes:bytes(created), eventCount:changes.length,
      sameRevision:changes[0]?.revision===created.revision, kind:created.kind,
      hasTracks:'tracks' in created, mutationRoundTripMs};
  })()`);
  assert.equal(metrics.records, 20000);
  assert.equal(metrics.kind, 'playlists');
  assert.equal(metrics.hasTracks, false);
  assert.equal(metrics.sameRevision, true);
  assert.equal(metrics.eventCount, 1);
  assert(metrics.deltaBytes < metrics.fullBytes / 100);
  process.stdout.write(`STARTUP_IPC_METRICS ${JSON.stringify(metrics)}\n`);
  assert.equal(BrowserWindow.getAllWindows().filter(window => window.isVisible()).length, 0);
  process.stdout.write('STARTUP_READINESS_PASS\n');
  app.quit();
}).catch(error => {
  console.error(error);
  app.exit(1);
});
setTimeout(() => app.exit(2), 30000).unref();
