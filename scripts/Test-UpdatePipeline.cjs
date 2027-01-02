const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), fsp = require('node:fs/promises'), path = require('node:path'), os = require('node:os'), vm = require('node:vm');
const { createRequire } = require('node:module'), { generateKeyPairSync, sign, createHash } = require('node:crypto');
const ts = require('typescript');
require('./Test-WindowsInstaller.cjs');
const { updateUrl, fetchUpdate, createUpdateTransport } = require('../electron/runtime/update-network.cjs');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const apkUrl = 'https://github.com/17hwliao/Zenix/releases/download/v1.0.0/fixture.exe';

test('Chromium fetch follows allowed redirects with a private session that blocks unsafe hops and loops before connecting', async () => {
  const listeners = {}, contacts = [];
  const session = { webRequest: Object.fromEntries(['onBeforeRequest', 'onBeforeRedirect', 'onCompleted', 'onErrorOccurred'].map(name => [name, (filter, listener) => { assert.deepEqual(filter.urls, ['<all_urls>']); listeners[name] = listener; }])),
    async fetch(url, options) {
      assert.equal(options.redirect, 'follow'); assert.equal(options.credentials, 'omit');
      for (const [id, target] of [[1, url], [1, 'https://release-assets.githubusercontent.com/file']]) {
        if (contacts.length) listeners.onBeforeRedirect({ id });
        let decision; listeners.onBeforeRequest({ id, url: target }, value => { decision = value; });
        assert.equal(decision.cancel, false); contacts.push(target);
      }
      listeners.onCompleted({ id: 1 }); return new Response('streamed');
    } };
  assert.equal(await (await fetchUpdate(apkUrl, {}, createUpdateTransport(session))).text(), 'streamed'); assert.equal(contacts.length, 2);
  for (const url of ['https://127.0.0.1/file', 'http://github.com/file', 'https://evil.test/file']) {
    let decision; listeners.onBeforeRequest({ id: 3, url }, value => { decision = value; }); assert.equal(decision.cancel, true);
  }
  for (let i = 0; i < 6; i++) listeners.onBeforeRedirect({ id: 4 });
  let decision; listeners.onBeforeRequest({ id: 4, url: apkUrl }, value => { decision = value; }); assert.equal(decision.cancel, true);
  listeners.onErrorOccurred({ id: 4 }); listeners.onBeforeRequest({ id: 4, url: apkUrl }, value => { decision = value; }); assert.equal(decision.cancel, false);
});

test('official update transport validates every redirect and uses the Electron system network without source DNS classification', async () => {
  for (const bad of ['http://github.com/file', 'https://github.com:444/file', 'https://user@github.com/file', 'https://github.com/file#fragment', 'https://github.com.evil.test/file', 'https://127.0.0.1/file']) assert.throws(() => updateUrl(bad));
  let calls = 0;
  const result = await fetchUpdate(apkUrl, {}, async (url, opts) => {
    calls++; assert.equal(opts.redirect, 'manual'); assert.equal(opts.credentials, 'omit'); assert.equal(opts.bypassCustomProtocolHandlers, true);
    return calls === 1 ? new Response(null, { status: 302, headers: { location: 'https://release-assets.githubusercontent.com/file' } }) : new Response('payload');
  });
  assert.equal(await result.text(), 'payload'); assert.equal(calls, 2);
  for (const location of ['http://github.com/file', 'https://127.0.0.1/file', 'https://evil.test/file']) {
    let attempted = 0; await assert.rejects(fetchUpdate(apkUrl, {}, async () => { attempted++; return new Response(null, { status: 302, headers: { location } }); })); assert.equal(attempted, 1);
  }
  let hops = 0; await assert.rejects(fetchUpdate(apkUrl, {}, async () => { hops++; return new Response(null, { status: 302, headers: { location: '/again' } }); }), /重定向/); assert.equal(hops, 6);
  const abort = new AbortController(); abort.abort(); await assert.rejects(fetchUpdate(apkUrl, { signal: abort.signal }, async () => { throw Error('must not connect'); }), { name: 'AbortError' });
});

async function updater(t, mutate = value => value, packaged = false, currentBuild = 19, currentVersion = '1.0.0') {
  const directory = await fsp.mkdtemp(path.join(os.tmpdir(), 'zenix-update-pipeline-')); t.after(() => fsp.rm(directory, { recursive: true, force: true }));
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const bytes = Buffer.from('synthetic-installer-fixture');
  const item = mutate({ version: '1.0.0', build: 20, url: apkUrl, size: bytes.length, sha256: digest(bytes) });
  const payload = Buffer.from(JSON.stringify({ schemaVersion: 1, channel: 'stable', notes: 'fixture', artifacts: { windows: item } }));
  const envelope = { format: 'zenix-signed-release', payload: payload.toString('base64'), signature: sign('RSA-SHA256', payload, privateKey).toString('base64') };
  const source = path.resolve(__dirname, '../electron/runtime/updates.cjs'), realRequire = createRequire(source), module = { exports: {} };
  let corrupt = false, contacts = 0;
  const launches=[];let quits=0;
  const spawn=(file,args,options)=>{const child=new (require('node:events').EventEmitter)();child.unref=()=>{child.unreferenced=true;};launches.push({file,args,options,child});queueMicrotask(()=>child.emit('spawn'));return child;};
  const official = async url => { contacts++; return new Response(url.includes('feed.json') ? JSON.stringify(envelope) : corrupt ? Buffer.alloc(bytes.length, 88) : bytes); };
  vm.runInNewContext(fs.readFileSync(source, 'utf8'), { module, exports: module.exports, Buffer, URL, AbortController, AbortSignal, setTimeout, clearTimeout, process: {platform:'win32'},
    require(id) { if (id === '../../package.json') return { zenixBuild: currentBuild }; if (id === '../../config/distribution.json') return { feeds: { stable: 'https://raw.githubusercontent.com/feed.json' }, publicKeySpki: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), windowsUpdateTrust: 'signed-manifest' };
      if (id === 'node:child_process') return {spawn,execFile:require('node:child_process').execFile};
      if (id === './update-network.cjs') return { updateUrl, fetchUpdate: (url, opts) => fetchUpdate(url, opts, official) }; return realRequire(id); },
  }, { filename: source });
  const app = { getVersion: () => currentVersion, getPath: () => directory, isPackaged: packaged,quit:()=>quits++ };
  return { update: new module.exports.Updates(app), bytes, item, corrupt: () => { corrupt = true; }, contacts: () => contacts, envelope, launches,quits:()=>quits };
}

test('verified Windows updates launch a visible interactive installer and quit only after spawn; tampered files cannot start it', async t => {
  const fixture=await updater(t,x=>x,true),u=fixture.update;await u.check('stable');await u.download();
  await fsp.writeFile(u.file,'changed');await assert.rejects(u.install(),/发生变化/);assert.equal(fixture.launches.length,0);assert.equal(fixture.quits(),0);
  await fsp.writeFile(u.file,fixture.bytes);assert.equal((await u.install()).status,'installing');assert.equal(fixture.launches.length,1);
  const launch=fixture.launches[0];assert.equal(launch.file,u.file);assert.equal(launch.args.join(' '),'--updated');assert.equal(launch.options.windowsHide,false);assert.equal(launch.options.detached,true);assert.equal(launch.child.unreferenced,true);assert.equal(fixture.quits(),1);
});
test('production Windows updater: signed same-version build upgrade, streamed hash verification, cache reuse and tamper rejection', async t => {
  const fixture = await updater(t), u = fixture.update;
  assert.equal((await u.check('stable')).status, 'available'); assert.equal(u.state.build, 20);
  assert.equal((await u.download()).status, 'ready'); assert.equal(digest(await fsp.readFile(u.file)), fixture.item.sha256);
  const contacts = fixture.contacts(); assert.equal((await u.download()).status, 'ready'); assert.equal(fixture.contacts(), contacts);
  await fsp.writeFile(u.file, 'changed'); await assert.rejects(u.install(), /开发模式/);
  fixture.corrupt(); assert.equal((await u.download()).status, 'error'); assert.match(u.state.message, /校验/);
  assert.equal(fs.existsSync(path.join(u.directory, fixture.item.sha256 + '.exe.part')), false);
});
test('production Windows updater rejects signed rollback and corrupted manifest signature before contacting installer', async t => {
  const rollback = await updater(t, a => ({ ...a, version: '2.0.0', build: 18 })); assert.equal((await rollback.update.check('stable')).status, 'current'); assert.equal(rollback.contacts(), 1);
  const tamper = await updater(t); tamper.envelope.payload = Buffer.from('{}').toString('base64'); assert.equal((await tamper.update.check('stable')).status, 'error'); assert.match(tamper.update.state.message, /签名/); assert.equal(tamper.contacts(), 1);
});
test('current Windows r28 updater accepts a direct r35 jump and the same contract accepts subsequent r36', async t => {
  for (const [installed, offered] of [[28,35],[35,36]]) {
    const fixture=await updater(t,item=>({...item,build:offered}),false,installed);
    const state=await fixture.update.check('stable');assert.equal(state.status,'available');assert.equal(state.currentBuild,installed);assert.equal(state.build,offered);
    assert.equal((await fixture.update.download()).status,'ready');assert.equal(digest(await fsp.readFile(fixture.update.file)),fixture.item.sha256);
  }
});

const schedulerFile = path.resolve(__dirname, '../src/core/updateScheduler.ts'), schedulerModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync(schedulerFile, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { module: schedulerModule, exports: schedulerModule.exports, Map, Number, Math });
const { automaticUpdateScheduler } = schedulerModule.exports;
const flush = async () => { for (let i = 0; i < 15; i++) await Promise.resolve(); };
function clockFixture(extra = {}) {
  let time = 100000, id = 0, allowed = true, checks = 0, downloads = 0;
  const timers = new Map(), checked = new Map(), prefs = { automatic: true, autoDownload: false, channel: 'stable' };
  const scheduler = automaticUpdateScheduler({ now: () => time, allowed: () => allowed, busy: () => false, preferences: () => prefs, lastCheck: c => checked.get(c) || 0,
    check: async c => { checks++; checked.set(c, time); return { status: 'available', channel: c }; }, state: async () => ({ status: 'available', channel: 'stable' }), download: async () => { downloads++; }, canDownload: () => true,
    setTimer: (cb, delay) => { timers.set(++id, { cb, at: time + delay }); return id; }, clearTimer: key => timers.delete(key), ...extra });
  return { scheduler, prefs, checked, timers, checks: () => checks, downloads: () => downloads, allowed: value => { allowed = value; }, async advance(ms) { time += ms; for (const [key, value] of [...timers]) if (value.at <= time) { timers.delete(key); value.cb(); } await flush(); } };
}
test('automatic updater rechecks after twelve hours without foreground events; disabling and resuming leaves one timer', async () => {
  const f = clockFixture(); await f.advance(15000); assert.equal(f.checks(), 1); assert.equal(f.timers.size, 1);
  await f.advance(12 * 60 * 60 * 1000); assert.equal(f.checks(), 2); assert.equal(f.timers.size, 1);
  f.allowed(false); f.scheduler.wake(); await flush(); assert.equal(f.timers.size, 0);
  await f.advance(12 * 60 * 60 * 1000); assert.equal(f.checks(), 2); f.allowed(true); f.scheduler.wake(); await flush(); assert.equal(f.checks(), 3);
  f.prefs.automatic = false; f.scheduler.preferencesChanged(); await flush(); assert.equal(f.timers.size, 0);
  f.scheduler.stop(); assert.equal(f.timers.size, 0);
});
test('automatic updater applies auto-download to an already available update, separates channels and rejects future timestamps', async () => {
  const f = clockFixture(); await f.advance(15000); f.prefs.autoDownload = true; f.scheduler.preferencesChanged(); await flush(); assert.equal(f.downloads(), 1);
  f.prefs.channel = 'preview'; f.scheduler.preferencesChanged(); await flush(); assert.equal(f.checks(), 2); assert.equal(f.downloads(), 2);
  f.scheduler.stop(); const future = clockFixture(); future.checked.set('stable', Number.MAX_SAFE_INTEGER); await future.advance(15000); assert.equal(future.checks(), 1); future.scheduler.stop();
});
test('automatic updater bounds failure retries and stops timers on disposal', async () => {
  let calls = 0; const f = clockFixture({ check: async () => { calls++; throw Error('offline'); } });
  await f.advance(15000); assert.equal(calls, 1); f.scheduler.wake(); await flush(); assert.equal(calls, 1);
  await f.advance(15 * 60 * 1000); assert.equal(calls, 2); f.scheduler.stop(); await f.advance(24 * 60 * 60 * 1000); assert.equal(calls, 2);
});
test('production Windows updater: check() reuses verified cache, surfaces resumable partial bytes and prunes stale versions', async t => {
  const fixture = await updater(t), u = fixture.update;
  await fsp.mkdir(u.directory, { recursive: true });
  const staleExe = path.join(u.directory, 'a'.repeat(64) + '.exe');
  const stalePart = path.join(u.directory, 'b'.repeat(64) + '.exe.part');
  const currentPart = path.join(u.directory, fixture.item.sha256 + '.exe.part');
  await fsp.writeFile(staleExe, 'old-release');
  await fsp.writeFile(stalePart, 'old-partial');
  await fsp.writeFile(currentPart, fixture.bytes.subarray(0, 10));
  assert.equal((await u.invoke({ operation: 'state' })).hasPendingPartial, true);
  const partialState = await u.check('stable');
  assert.equal(partialState.status, 'available');
  assert.equal(partialState.resumable, true);
  assert.equal(partialState.downloadedBytes, 10);
  assert.equal(partialState.totalBytes, fixture.bytes.length);
  assert.equal(fs.existsSync(staleExe), false, 'stale version cache pruned');
  assert.equal(fs.existsSync(stalePart), false, 'stale partial pruned');
  assert.equal(fs.existsSync(currentPart), true, 'active version partial preserved');
  await fsp.writeFile(path.join(u.directory, fixture.item.sha256 + '.exe'), fixture.bytes);
  const contactsBefore = fixture.contacts();
  const readyState = await u.check('stable');
  assert.equal(readyState.status, 'ready');
  assert.equal(readyState.cached, true);
  assert.equal(readyState.progress, 100);
  assert.equal(fixture.contacts(), contactsBefore + 1, 'only manifest fetched; zero installer bytes downloaded');
});
test('automatic updater hydrates pending partial cache on startup and auto-resumes interrupted downloads on online wake without disturbing paused state', async () => {
  let nativeState = { status: 'idle', hasPendingPartial: true };
  const f = clockFixture({ state: async () => nativeState });
  f.prefs.autoDownload = true;
  f.checked.set('stable', 100000);
  await f.advance(15000);
  assert.equal(f.checks(), 1, 'pending partial cache triggers immediate check once within 12h window');
  assert.equal(f.downloads(), 1, 'auto-download resumes immediately after hydration');
  nativeState = { status: 'error', channel: 'stable', resumable: true };
  f.scheduler.wake(true); await flush();
  assert.equal(f.downloads(), 2, 'online wake immediately resumes interrupted partial download');
  nativeState = { status: 'paused', channel: 'stable', resumable: true };
  f.scheduler.wake(true); await flush();
  assert.equal(f.downloads(), 2, 'explicitly paused download is never overridden by background wake');
  f.scheduler.stop();
});


test('production Windows updater recognizes v1.0.1 from v1.0.0 and the subsequent public version', async t => {
  for (const installed of [27, 28, 32, 33]) {
    const fixture = await updater(t, item => ({ ...item, version: '1.0.1', build: 35, url: 'https://github.com/17hwliao/Zenix/releases/download/v1.0.1/fixture-r35.exe' }), false, installed);
    const state = await fixture.update.check('stable');
    assert.equal(state.status, 'available'); assert.equal(state.version, '1.0.1'); assert.equal(state.build, 35);
    assert.equal((await fixture.update.download()).status, 'ready');
  }
  const next = await updater(t, item => ({ ...item, version: '1.0.2', build: 36 }), false, 35, '1.0.1');
  assert.equal((await next.update.check('stable')).status, 'available');
  assert.equal((await next.update.download()).status, 'ready');
});

test('foreground and online wake bypass only interrupted-transfer cooldown, preserve holds across restart and remove listeners',async()=>{
  const disk=new Map(), timers=new Map(), window=new EventTarget(), document=new EventTarget();
  const navigator={onLine:true};
  let downloaded=0, checks=0, timerId=0;
  let state={status:'error',channel:'stable',build:86,resumable:true};
  const plugin={async invoke({payload}){
    if(payload.operation==='download')downloaded++;
    if(payload.operation==='check')checks++;
    return {value:{...state}};
  }};
  window.setTimeout=(callback,delay)=>{timers.set(++timerId,{callback,delay});return timerId;};
  window.clearTimeout=id=>timers.delete(id);
  const diskKey='zenix.updates.lastCheck.stable';
  disk.set(diskKey,String(Date.now()));
  const code=ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src/core/updates.ts'),'utf8'),
    {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  function load(){
    const mod={exports:{}};
    vm.runInNewContext(code,{module:mod,exports:mod.exports,window,document,navigator,Event,
      localStorage:{getItem:k=>disk.get(k),setItem:(k,v)=>disk.set(k,v),removeItem:k=>disk.delete(k)},
      require:id=>id==='./updateScheduler'?schedulerModule.exports:
        {Capacitor:{isNativePlatform:()=>true,getPlatform:()=>'android'},registerPlugin:()=>plugin}});
    return mod.exports;
  }
  const api=load();
  let stop=api.startAutomaticUpdates();
  const show=async hidden=>{document.hidden=hidden;document.dispatchEvent(new Event('visibilitychange'));await flush();};
  await show(true);assert.equal(timers.size,0);
  await show(false);assert.equal(downloaded,1);
  assert.equal([...timers.values()][0].delay,15*60*1000);
  await show(true);await show(false);assert.equal(downloaded,2);
  window.dispatchEvent(new Event('online'));await flush();assert.equal(downloaded,3);
  state.status='paused';await api.invokeUpdate({operation:'pause'});
  await show(false);assert.equal(downloaded,3);
  stop();assert.equal(timers.size,0);
  state.status='available';
  const fresh=load();stop=fresh.startAutomaticUpdates();
  assert.equal((await fresh.invokeUpdate({operation:'state'})).status,'paused');
  window.dispatchEvent(new Event('zenix-update-preferences'));await flush();
  assert.equal(downloaded,3);
  state.build++;
  assert.equal((await fresh.invokeUpdate({operation:'state'})).status,'available');
  stop();await show(false);window.dispatchEvent(new Event('online'));await flush();
  assert.equal(timers.size,0);assert.equal(downloaded,3);assert.equal(checks,0);
});

test('automatic retry observes channel, eligibility and a manual pause even when the manifest check is due',async()=>{
  let state={status:'paused',channel:'stable',resumable:true,build:32};
  const f=clockFixture({state:async()=>state});
  f.prefs.autoDownload=true;
  f.scheduler.wake(true);await flush();
  assert.equal(f.checks(),0);assert.equal(f.downloads(),0);
  f.checked.set('stable',100000);
  for(const pair of [['error',false],['available',true],['downloading',true],['ready',false]]){
    [state.status,state.resumable]=pair;
    f.scheduler.wake(true);await flush();
  }
  state={status:'error',channel:'preview',resumable:true,build:33};
  f.scheduler.wake(true);await flush();
  assert.equal(f.downloads(),0);
  state.channel='stable';f.scheduler.wake(true);await flush();
  assert.equal(f.downloads(),1);
  await f.advance(900000);assert.equal(f.downloads(),2);
  f.scheduler.stop();
});

test('Windows installer verification reserves the ready package before yielding',async t=>{
  const fixture=await updater(t,x=>x,true),u=fixture.update;
  await u.check('stable');await u.download();
  const installing=u.install();
  await assert.rejects(u.install(),/尚未就绪/);
  assert.equal((await u.check('stable')).status,'installing');
  assert.equal((await u.download()).status,'installing');
  await installing;
  assert.equal(fixture.launches.length,1);
});

test('recovery while a partial stream is closing wakes once and cannot revive a paused transfer',async()=>{
  for(const finalStatus of ['error','paused']){
    let finish,downloads=0;
    let snapshot={status:'error',channel:'stable',resumable:true,build:86};
    const f=clockFixture({state:async()=>snapshot,download:async()=>{
      downloads++;
      if(downloads===1)return new Promise(resolve=>{finish=resolve;});
      return {status:'ready'};
    }});
    f.checked.set('stable',100000);
    f.prefs.autoDownload=true;
    f.scheduler.wake(true);await flush();
    f.scheduler.wake(true);f.scheduler.wake(true);
    assert.equal(downloads,1);
    snapshot={...snapshot,status:finalStatus};
    finish(snapshot);await flush();
    assert.equal(downloads,finalStatus==='error'?2:1);
    assert.equal(f.timers.size,1);
    f.scheduler.stop();
  }
});
