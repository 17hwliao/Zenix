const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path'), os = require('node:os');
const { AudioCache } = require('../electron/audio-cache.cjs'), { SourceManager } = require('../electron/sources.cjs');

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'zenix-official-fallback-')), cache = new AudioCache(dir);
  await cache.load();
  t.after(async () => { clearTimeout(cache.touchTimer); await cache.pendingSave; await fs.rm(dir, { recursive: true, force: true }); });
  const manager = Object.create(SourceManager.prototype);
  manager.audioCache = cache;
  manager.sessions = new Map();
  manager.records = [{ id: 'lx.a', kind: 'lx', enabled: true, manifest: { qualities: ['high', 'standard'], lxPlatforms: { kw: { qualitys: ['320k', '128k'] }, tx: { qualitys: ['320k', '128k'] }, wy: { qualitys: ['320k', '128k'] } }, network: { mediaHosts: [] } } }];
  manager.diagnostics = { record: () => 'attempt-1' };
  manager.makeCoverUrl = () => '';
  manager.networkPreferences = { require() {} };
  return { cache, manager };
}
const remoteId = info => Buffer.from(JSON.stringify(info)).toString('base64');
const kwSong = { id: 'song-kw', title: '歌', artist: '手', source: 'custom', providerId: 'lx.a', remoteId: remoteId({ source: 'kw', songmid: '123456', musicInfo: {} }), duration: 180, path: '', audioUrl: '' };
const txSong = { ...kwSong, id: 'song-tx', remoteId: remoteId({ source: 'tx', songmid: '003aAYrm3GE0Ac', strMediaMid: '003aAYrm3GE0Ac' }) };
const wuSong = { ...kwSong, id: 'song-wu', remoteId: remoteId({ source: 'wy', songmid: 'abc' }) };

async function run(manager, song, opts) {
  manager.call = async () => { throw Error('param error'); };
  manager.officialPlayback = async () => opts.official;
  return manager.resolve(song, 'high', '', false, undefined, false, false);
}

test('a dead LX script still plays a QQ song through the same-songmid official fallback and caches it as 128k', async t => {
  const { cache, manager } = await fixture(t);
  const result = await run(manager, txSong, { official: { url: 'https://ws.stream.qq.com/official.m4a', actualQuality: '128k', headers: { Referer: 'https://y.qq.com/' }, official: true, officialHosts: ['qq.com'] } });
  assert.match(result.audioUrl, /^yzqxy:\/\/stream\/[a-f0-9-]{36}$/);
  assert.equal(result.playbackQuality, undefined, 'playbackQuality is the renderer field; main process reports actualQuality');
  assert.equal(result.actualQuality, '128k');
  const session = [...manager.sessions.values()][0];
  assert.equal(session.quality, 'standard', 'official 128k bytes must never be stored under the requested high tier');
  assert.equal(session.officialHosts?.[0], 'qq.com');
  assert.deepEqual(session.headers, { Referer: 'https://y.qq.com/' });
});

test('when no official fallback matches the platform, the original LX error propagates unchanged', async t => {
  const { manager } = await fixture(t);
  manager.call = async () => { throw Error('param error'); };
  manager.officialPlayback = async () => null;
  await assert.rejects(manager.resolve(wuSong, 'high', '', false, undefined, false, false), /param error/);
  assert.equal(manager.sessions.size, 0);
});

test('official fallback is attempted only after every LX quality tier fails', async t => {
  const { manager } = await fixture(t);
  const calls = [];
  manager.call = async (_id, _op, args) => { calls.push(args.info.type); throw Error('param error'); };
  manager.officialPlayback = async musicInfo => { calls.push(`official:${musicInfo.source}`); return null; };
  await assert.rejects(manager.resolve(kwSong, 'high', '', false, undefined, false, false), /param error/);
  assert.deepEqual(calls, ['320k', 'official:kw'], 'the requested LX tier is tried first, official fallback last');
});

// Exercise the real official implementation without relying on external APIs.
function officialManager(reply) {
  const vm = require('node:vm'), { createRequire } = require('node:module');
  const file = path.resolve(__dirname, '../electron/sources.cjs'), local = createRequire(file), module = { exports: {} }, checks = [], requests = [];
  const network = local('./runtime/source-network.cjs');
  vm.runInNewContext(require('node:fs').readFileSync(file, 'utf8'), {
    module, __dirname: path.dirname(file), Buffer, URL, Headers, Response, AbortController, AbortSignal, setTimeout, clearTimeout, console,
    require: id => id === './runtime/source-network.cjs' ? {
      ...network,
      fetchAllowed: async (url, hosts, options) => { options.signal?.throwIfAborted(); requests.push({ url, hosts, options }); return reply(url, options); },
      checkLxUrl: async (url, policy) => { checks.push({ url, policy }); if (!policy.allowedHosts?.length) throw Error('missing official host policy'); },
    } : local(id),
  }, { filename: file });
  const manager = Object.create(module.exports.SourceManager.prototype);
  manager.records = [{ id: 'lx.a', enabled: true, kind: 'lx', manifest: { capabilities:['search','resolvePlayback'], qualities: ['high', 'standard'], lxPlatforms: { tx: { qualitys: ['320k', '128k'] }, kw: { qualitys: ['320k', '128k'] } }, network: { mediaHosts: [] } } }];
  manager.call = async () => { throw Error('param error'); };
  return { manager, checks, requests };
}
const qqInfo = { source: 'tx', songmid: '003aAYrm3GE0Ac', strMediaMid: '003aAYrm3GE0Ac' };
function officialReply(url) {
  if (url.includes('u.y.qq.com')) return new Response(JSON.stringify({ code: 0, req_0: { code: 0, data: { sip: ['http://ws.stream.qq.com/'], midurlinfo: [{ songmid: qqInfo.songmid, mid: qqInfo.strMediaMid, filename: 'C400003aAYrm3GE0Ac.m4a', purl: 'C400003aAYrm3GE0Ac.m4a?vkey=test' }] } } }));
  return new Response('https://other-web-rh01-sycdn.kuwo.cn/audio.mp3');
}

for (const info of [qqInfo, { source: 'kw', songmid: '123456' }]) {
  test(`${info.source} official success and failure allow an omitted signal; supplied abort still propagates`, async () => {
    const { manager, requests, checks } = officialManager(officialReply);
    const result = await manager.officialPlayback(info);
    assert.equal(result.official, true);
    assert.equal(result.actualQuality, '128k');
    assert.equal(requests[0].options.signal, undefined);
    assert.equal(checks.length, 1);
    assert.deepEqual([...checks[0].policy.allowedHosts], [...result.officialHosts]);
    const failing = officialManager(() => new Response('', { status: 503 })).manager;
    assert.equal(await failing.officialPlayback(info), null, 'unavailable official service must not throw TypeError');
    const control = new AbortController(), reason = Error('song changed');
    control.abort(reason);
    await assert.rejects(manager.officialPlayback(info, control.signal), error => error === reason);
  });
}

test('refresh runs the real no-signal LX fallback and adopts official hosts and standard quality', async () => {
  const { manager, requests, checks } = officialManager(officialReply);
  const session = { id: 'lx.a', remoteId: txSong.remoteId, quality: 'high', url: 'https://old.invalid/a', headers: {}, refreshes: 0, expiresAt: 1 };
  await manager.refresh(session);
  assert.equal(session.quality, 'standard');
  assert.match(session.url, /^https:\/\/ws\.stream\.qq\.com\/C400/);
  assert(session.officialHosts.some(host => host.endsWith('qq.com')));
  assert.equal(session.headers.Referer, 'https://y.qq.com/');
  assert.equal(session.expiresAt, 0);
  assert.equal(checks.length, 1, 'official URL is validated once, with its official policy');
  await manager.refresh(session);
  assert.equal(requests.length, 1, 'session refresh budget remains bounded');
});

test('refresh rejects missing URLs without corrupting the current session', async () => {
  for (const result of [null, {}, { url: undefined }, { url: '' }, { url: ' ' }]) {
    const { manager } = officialManager(officialReply);
    manager.lxPlayback = async () => result;
    const session = { id: 'lx.a', quality: 'high', url: 'https://old.invalid/a', headers: {}, officialHosts: ['qq.com'], refreshes: 0 };
    await assert.rejects(manager.refresh(session), /音乐源没有返回播放地址/);
    assert.equal(session.url, 'https://old.invalid/a');
    assert.deepEqual(session.officialHosts, ['qq.com']);
    assert.equal(session.quality, 'high');
  }
});

test('an expired LX stream retries through official policy with the new headers', async () => {
  const { manager, requests } = officialManager(url => {
    if (url.includes('old.invalid')) return new Response('', { status: 403 });
    if (url.includes('u.y.qq.com')) return officialReply(url);
    return new Response(Buffer.from('ID3audio'), { headers: { 'Content-Type': 'audio/mpeg' } });
  });
  const session = { id:'lx.a', remoteId:txSong.remoteId, trackId:'song', quality:'high', url:'https://old.invalid/song', headers:{ Referer:'old' }, refreshes:0, expiresAt:0 };
  manager.sessions = new Map([['current', session]]);
  const response = await manager.stream(new Request('https://stream.invalid/current', { headers:{Range:'bytes=0-6'} }), 'current');
  assert.equal(await response.text(), 'ID3audio');
  assert.equal(session.quality, 'standard');
  const retry = requests.at(-1);
  assert.equal(retry.options.allowHttp, false);
  assert.deepEqual([...retry.options.allowedHosts], [...session.officialHosts]);
  assert.equal(retry.options.headers.Referer, 'https://y.qq.com/');
  assert.equal(retry.options.headers.Range, 'bytes=0-6');
});

test('refresh back to a regular provider validates its policy and clears the official host override', async () => {
  const { manager } = officialManager(officialReply);
  manager.records = [{ id: 'provider', enabled: true, manifest: { network: { mediaHosts: ['media.example.com'] } } }];
  manager.call = async () => ({ url: 'https://media.example.com/song.mp3', headers: { Referer: 'https://example.com/' }, expiresAt: 12345 });
  const session = { id: 'provider', quality: 'standard', url: 'https://old.invalid/a', officialHosts: ['qq.com'], refreshes: 0 };
  await manager.refresh(session);
  assert.equal(session.officialHosts, undefined);
  assert.equal(session.url, 'https://media.example.com/song.mp3');
  assert.equal(session.expiresAt, 12345);
});

test('offline official fallback downloads with official hosts and commits only a standard-quality cache',async t=>{
  const {cache}=await fixture(t),wav=require('./fixtures/DurationWave.cjs');
  const {manager,requests}=officialManager(url=>url.includes('u.y.qq.com')?officialReply(url):new Response(wav(120),{headers:{'Content-Type':'audio/wav'}}));
  Object.assign(manager,{audioCache:cache,sessions:new Map(),makeCoverUrl:()=>'',diagnostics:{record:()=>''}});
  const result=await manager.prepareOffline(txSong,'high',new AbortController().signal);
  assert.equal(result.quality,'standard');assert.equal(result.recording.actualQuality,'128k');
  assert(await cache.find(txSong.id,'standard'));assert.equal(await cache.find(txSong.id,'high'),null);
  const download=requests.at(-1);assert.equal(download.options.allowHttp,false);assert(download.options.allowedHosts.some(h=>h.endsWith('qq.com')));
  assert.equal(download.options.headers.Referer,'https://y.qq.com/');
});

test('an 11.28-second official preview is discarded and the next complete recording wins',async t=>{
  const {cache}=await fixture(t),wav=require('./fixtures/DurationWave.cjs');
  const {manager}=officialManager(url=>{
    if(url.includes('u.y.qq.com'))return officialReply(url);
    if(url.includes('antiserver.kuwo.cn'))return officialReply(url);
    return new Response(wav(url.includes('qq.com')?11.28:120),{headers:{'Content-Type':'audio/wav'}});
  });
  Object.assign(manager,{audioCache:cache,sessions:new Map(),makeCoverUrl:()=>'',diagnostics:{record:()=>''}});
  manager.search=async()=>({items:[kwSong],nextCursor:null});
  const result=await manager.prepareOffline(txSong,'high',new AbortController().signal);
  assert.equal(result.quality,'standard');assert.equal(result.recording.remoteId,kwSong.remoteId);
  assert.equal((await cache.find(txSong.id,'standard')).recording.remoteId,kwSong.remoteId);
  assert.equal(cache.entries.size,1,'rejected preview scratch bytes must be removed');
  assert.equal(await cache.find(txSong.id,'high'),null);
});
