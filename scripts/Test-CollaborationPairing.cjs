const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { RemoteControl } = require('../electron/runtime/remote-control.cjs');
const { DesktopRemoteClient, normalizeAddress } = require('../electron/runtime/remote-client.cjs');

async function loadPairingModule(file = 'pairingInfo') {
  const fs = require('node:fs');
  const path = require('node:path');
  const ts = require('typescript');
  const src = fs.readFileSync(path.join(__dirname, '../src/features/connections/' + file + '.ts'), 'utf8');
  const compiled = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', compiled);
  fn(require, mod, mod.exports);
  return mod.exports;
}

test('pairingInfo formats, ranks LAN addresses and parses URI, JSON and freeform text', async () => {
  const { formatPairingInfo, parsePairingInfo, rankLanAddresses } = await loadPairingModule();

  assert.deepEqual(
    rankLanAddresses(['192.168.56.1:5000', '172.20.0.1:5000', '10.0.0.8:5000', '192.168.1.24:5000', '8.8.8.8:5000', '192.168.1.24:5000']),
    ['192.168.1.24:5000', '10.0.0.8:5000', '172.20.0.1:5000', '192.168.56.1:5000'],
  );

  const formatted = formatPairingInfo({
    addresses: ['192.168.56.1:54321', '192.168.1.88:54321'],
    code: '482916',
    kind: 'collaboration',
  });
  assert.match(formatted, /地址: 192\.168\.1\.88:54321/);
  assert.match(formatted, /配对码: 482916/);
  assert.match(formatted, /zenix:\/\/pair\?/);

  const parsedUri = parsePairingInfo(formatted, 'collaboration');
  assert.deepEqual(parsedUri, {
    address: '192.168.1.88:54321',
    addresses: ['192.168.1.88:54321', '192.168.56.1:54321'],
    code: '482916',
  });

  const parsedJson = parsePairingInfo('{"address":"10.12.0.5:9001","code":"123456"}', 'collaboration');
  assert.equal(parsedJson.address, '10.12.0.5:9001');
  assert.equal(parsedJson.code, '123456');

  const parsedPlain = parsePairingInfo('电脑地址 http://192.168.31.19:41234 配对码 654321', 'collaboration');
  assert.equal(parsedPlain.address, '192.168.31.19:41234');
  assert.equal(parsedPlain.code, '654321');

  const playlistText = formatPairingInfo({
    addresses: ['192.168.1.12:49152'],
    code: '0123456789abcdef',
    kind: 'playlist',
  });
  const parsedPlaylist = parsePairingInfo(playlistText, 'playlist');
  assert.deepEqual(parsedPlaylist, {
    address: '192.168.1.12:49152',
    addresses: ['192.168.1.12:49152'],
    code: '0123456789abcdef',
  });

  // Public IP or invalid code must be rejected.
  assert.equal(parsePairingInfo('zenix://pair?addr=8.8.8.8:8080&code=123456', 'collaboration'), null);
  assert.equal(parsePairingInfo('192.168.1.10:5000 12345', 'collaboration'), null);
});

test('DesktopRemoteClient enforces LAN-only addresses and pairs end-to-end with RemoteControl', {timeout:20000}, async () => {
  const fs = require('node:fs/promises');
  const os = require('node:os');
  const path = require('node:path');
  const { AppearanceStore } = require('../electron/appearance.cjs');

  assert.throws(() => normalizeAddress('8.8.8.8:1234'), /局域网/);
  assert.throws(() => normalizeAddress('127.0.0.1:1234'), /局域网/);
  assert.equal(normalizeAddress('http://192.168.1.5:4321/').address, '192.168.1.5:4321');

  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'zenix-collab-test-'));
  const hostAppearance = new AppearanceStore(path.join(tmpRoot, 'host-data'));
  const clientAppearance = new AppearanceStore(path.join(tmpRoot, 'client-data'));
  let hostChanged = null;
  let clientChanged = null;

  const sampleImagePath = path.join(tmpRoot, 'sample.png');
  const sampleImageBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6, 7, 8]);
  await fs.writeFile(sampleImagePath, sampleImageBytes);
  await hostAppearance.importMedia(sampleImagePath, { name: '日落.png', extension: '.png' });

  const sampleVideoPath = path.join(tmpRoot, 'sample.mp4');
  const sampleVideoBytes = Buffer.concat([Buffer.from([0, 0, 0, 20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]), Buffer.alloc(64 * 1024, 0x5a)]);
  await fs.writeFile(sampleVideoPath, sampleVideoBytes);

  const host = new RemoteControl(() => {}, {
    appearance: hostAppearance,
    onAppearanceChanged: state => { hostChanged = state; },
  });
  const client = new DesktopRemoteClient({
    appearance: clientAppearance,
    onAppearanceChanged: state => { clientChanged = state; },
  });
  host.mediaDir = path.join(tmpRoot, 'media');
  const status = await host.start();
  const requests = [];
  host.server.prependListener('request', req => {
    if (req.url !== '/api') return;
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => requests.push(JSON.parse(Buffer.concat(chunks).toString())));
  });
  try {
    assert.equal(status.listening, true);
    assert.match(status.code, /^\d{6}$/);
    const lanAddress = status.addresses[0];
    assert.ok(lanAddress, 'real LAN interface is required for this transport test');

    const paired = await client.invoke('clientConnect', { address: lanAddress, code: status.code });
    assert.equal(paired.phase, 'waiting');
    assert.equal(paired.address, lanAddress);

    const hostStatus = host.status();
    assert.equal(hostStatus.clients.length, 1);
    const clientId = hostStatus.clients[0].id;
    host.approve(clientId, true);
    host.collaborate({ action: 'permissions', id: clientId, permissions: { submission: true, handoff: true, sync: true } });

    const clientState = await client.invoke('clientState');
    assert.deepEqual(clientState.permissions, { submission: true, handoff: true, sync: true });
    assert.ok(Array.isArray(clientState.tickets));

    assert.equal(clientState.connectionId, paired.connectionId);
    await assert.rejects(client.invoke('clientClaim', {id:'wrong',connectionId:'previous'}), /连接已变化/);
    const {syncPayload, claimedPayload} = await loadPairingModule('syncPayload');
    const song = {id:'s',title:'S',artist:'A',duration:22,source:'custom',path:'private-path',audioUrl:'private-url',coverUrl:'private-photo'};
    const personal = {liked:[song],favorites:[{...song,title:'private-favorite'}],playlists:[{name:'private-list',tracks:[song]}]};
    const prefs = {version:{},roaming:{},secret:'private-pref'};
    const restricted = await client.invoke('clientSend', {payload:syncPayload(['liked'],personal,prefs)});
    const wire = requests.at(-1).request.payload;
    assert.deepEqual(wire,{kind:'sync',sections:['liked'],personal:{liked:[{id:'s',title:'S',artist:'A',duration:22,source:'custom'}]}});
    assert.ok(!JSON.stringify(wire).includes('private'));
    const receipt = await host.collaborate({action:'claim',id:restricted.id});
    assert.deepEqual(claimedPayload(restricted.id,receipt),receipt.payload);
    for (const wrong of [{phase:'idle'},restricted,{...receipt,id:'wrong'}])
      assert.throws(()=>claimedPayload(restricted.id,wrong),/未能领取/);
    await host.collaborate({action:'ack',id:restricted.id,accepted:true});
    const handoff = await client.invoke('clientSend',{payload:{kind:'handoff',track:song,queue:[song],playing:true}});
    await host.collaborate({action:'claim',id:handoff.id});
    await host.collaborate({action:'ack',id:handoff.id,accepted:true});
    const {followHandoff} = await loadPairingModule('handoffCoordinator');
    const paused = Promise.withResolvers();
    const expected = {id:song.id,selection:3};
    const original = global.window;
    try {
      global.window = new EventTarget();
      const notified = new Promise(resolve=>window.addEventListener('zenix-handoff-status',resolve,{once:true}));
      followHandoff(args=>client.invoke(args.action,args),handoff.id,expected,paused.resolve,'clientState',paired.connectionId);
      await notified;
      assert.deepEqual(await paused.promise,expected);
    } finally { if (original) global.window=original; else delete global.window; }

    // Host -> Client image wallpaper sync
    const stagedImage = await host.collaborate({ action: 'stageWallpaper' });
    assert.equal(stagedImage.kind, 'image');
    assert.equal(stagedImage.extension, '.png');
    assert.equal(stagedImage.size, sampleImageBytes.length);

    const hostTicket = await host.collaborate({
      action: 'send',
      id: clientId,
      payload: { kind: 'sync', sections: ['wallpaper'], personal: {}, wallpaper: stagedImage },
    });
    assert.equal(hostTicket.payload.wallpaper.mediaId, stagedImage.mediaId);

    await hostAppearance.importMedia(sampleVideoPath, {name:'new.mp4',extension:'.mp4'});
    await client.invoke('clientClaim',{id:hostTicket.id});
    await client.invoke('clientDownloadWallpaper', hostTicket.payload.wallpaper);
    assert.equal(clientChanged?.background?.kind, 'image');
    assert.equal(clientChanged?.background?.name, '日落.png');
    const receivedImg = await clientAppearance.currentMedia();
    assert.deepEqual(await fs.readFile(receivedImg.filePath), sampleImageBytes);

    await client.invoke('clientAck',{id:hostTicket.id,accepted:true});
    assert.ok(!host.media.has(stagedImage.mediaId));
    const cancelled = await host.collaborate({action:'stageWallpaper'});
    const pending = await host.collaborate({action:'send',id:clientId,payload:syncPayload(['wallpaper'],personal,prefs,cancelled)});
    await host.collaborate({action:'cancel',id:pending.id});
    assert.ok(!host.media.has(cancelled.mediaId));
    const expired = await host.collaborate({action:'stageWallpaper'});
    host.media.get(expired.mediaId).createdAt -= 31*60000;
    host.pruneMedia();
    assert.ok(!host.media.has(expired.mediaId));

    // Client -> Host video wallpaper sync
    await clientAppearance.importMedia(sampleVideoPath, { name: '星空.mp4', extension: '.mp4' });
    const uploadedVideo = await client.invoke('clientUploadWallpaper');
    assert.equal(uploadedVideo.kind, 'video');
    assert.equal(uploadedVideo.extension, '.mp4');
    assert.equal(uploadedVideo.size, sampleVideoBytes.length);

    const clientTicket = await client.invoke('clientSend', {
      payload: syncPayload(['wallpaper'],personal,prefs,uploadedVideo),
    });
    assert.deepEqual(requests.at(-1).request.payload,{kind:'sync',sections:['wallpaper'],wallpaper:uploadedVideo});
    assert.equal(clientTicket.payload.wallpaper.kind, 'video');

    await host.collaborate({ action: 'applyWallpaper', mediaId: clientTicket.payload.wallpaper.mediaId });
    assert.equal(hostChanged?.background?.kind, 'video');
    assert.equal(hostChanged?.background?.name, '星空.mp4');
    const receivedVid = await hostAppearance.currentMedia();
    assert.deepEqual(await fs.readFile(receivedVid.filePath), sampleVideoBytes);

    const disconnected = await client.invoke('clientDisconnect');
    assert.equal(disconnected.phase, 'idle');
  } finally {
    await client.disconnect().catch(() => {});
    host.stop();
    await fs.rm(tmpRoot, { recursive: true, force: true, maxRetries:5 });
  }
});

test('only structured network failures may fall through to a second address',async()=>{
  const {pairCandidates}=await loadPairingModule();
  const candidates=['a','b'];
  assert.equal((await pairCandidates(candidates,async address=>address==='a'
    ?{failure:'network',message:'请确认网络'}:{phase:'waiting'})).address,'b');
  let calls=0;
  await assert.rejects(pairCandidates(candidates,async()=>{calls++;throw Error('denied');}),/denied/);
  assert.equal(calls,1);
});

test('upload rejects disk failure, size limit, disconnect and revoked permission without retaining files',async t=>{
  const fs=require('node:fs/promises'),path=require('node:path'),{PassThrough}=require('node:stream');
  const host=new RemoteControl(()=>{});
  const dir=await fs.mkdtemp(path.join(require('node:os').tmpdir(),'zenix-abort-'));
  t.after(async()=>{host.stop();await fs.rm(dir,{recursive:true,force:true,maxRetries:5});});
  host.mediaDir=dir;
  for(const reason of ['disk','limit','disconnect','revoke','changed']){
    const client={approved:true,permissions:{sync:true}};
    host.clients.set('k',client);
    const req=new PassThrough();
    req.headers={'x-zenix-token':'k','x-zenix-kind':'image','x-zenix-ext':'.jpg'};
    const res={writeHead(status){this.status=status;},end(){}};
    if(reason==='limit')req.headers['content-length']=201*1024*1024;
    if(reason==='disk'){
      const native=require('node:fs'),original=native.createWriteStream;
      t.mock.method(native,'createWriteStream',()=>original(dir));
    }
    const done=host.handleMediaUpload(req,res);
    req.write(Buffer.alloc(1024));
    if(reason==='disconnect'||reason==='revoke'||reason==='changed'){
      for(let i=0;i<100&&!req.listenerCount('data');i++)await new Promise(r=>setTimeout(r,5));
      assert.ok(req.listenerCount('data'));
      if(reason==='disconnect')req.destroy();
      if(reason==='revoke')host.approve('k',false);
      if(reason==='changed')client.permissions.sync=false;
    }
    req.end();
    await done;
    t.mock.restoreAll();
    assert.equal(res.status,reason==='limit'?413:400);
    assert.equal(host.uploads.size,0);
    assert.equal(host.media.size,0);
    assert.deepEqual(await fs.readdir(dir),[]);
  }
});
