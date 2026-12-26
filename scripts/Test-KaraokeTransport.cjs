const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { promisify } = require('node:util');
const execFile = promisify(require('node:child_process').execFile);
const { setTimeout: delay } = require('node:timers/promises');
const test = require('node:test');
const ts = require('typescript');

for (const extension of ['.ts', '.tsx']) {
  require.extensions[extension] = (module, file) => module._compile(
    ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    file,
  );
}

const { KaraokeRoomTransport } = require('../src/features/karaoke/lan/transport.ts');
const {
  createKaraokeHandshakeKey, KaraokeSecureChannel, makeKaraokeChallenge, parseKaraokeAddress,
} = require('../src/features/karaoke/lan/secure-channel.ts');

async function until(condition, what) {
  for (let i = 0; i < 350; i++) {
    if (condition()) return;
    await delay(10);
  }
  assert.fail(what);
}

test('Android websocket rejects oversized frames before reading payload and exchanges UTF-8 with a real server', async t => {
  const folder = await fsp.mkdtemp(path.join(os.tmpdir(), 'zenix-karaoke-ws-'));
  t.after(() => fsp.rm(folder, {recursive: true, force: true}));
  const javaHome = process.env.JAVA_HOME || (process.platform === 'win32' ? 'C:/Program Files/Android/Android Studio/jbr' : '');
  const bin = name => javaHome ? path.join(javaHome, 'bin', process.platform === 'win32' ? name + '.exe' : name) : name;
  const fixture = path.join(__dirname, 'fixtures/KaraokeWebSocketCheck.java');
  const production = path.join(__dirname, '../android/app/src/main/java/com/zenix/musicplayer/KaraokeWebSocket.java');
  await execFile(bin('javac'), ['-encoding', 'UTF-8', '-d', folder, production, fixture], {timeout: 30000, windowsHide: true});
  const {WebSocketServer} = require('ws');
  const server = new WebSocketServer({host: '127.0.0.1', port: 0, path: '/zenix/karaoke', perMessageDeflate: false});
  t.after(async () => {
    for (const client of server.clients) client.terminate();
    await new Promise(resolve => server.close(resolve));
  });
  await once(server, 'listening');
  let sentText;
  server.on('connection', socket => socket.once('message', data => {
    sentText = data.toString();
    const text = Buffer.from('蓝方已准备');
    socket.send(text.subarray(0, 2), {fin: false, binary: false});
    socket.ping('clock');
    socket.send(text.subarray(2), {fin: true, binary: false});
  }));
  const result = await execFile(bin('java'), ['-cp', folder, 'com.zenix.musicplayer.KaraokeWebSocketCheck', String(server.address().port)], {timeout: 15000, windowsHide: true});
  assert.match(result.stdout, /KARAOKE_WEBSOCKET_PASS/);
  assert.equal(sentText, 'Zenix 入场');
});

function networkPair() {
  const endpoint = '192.168.100.20:44001';
  const frames = [];
  const handlers = { host: undefined, guest: undefined };
  let connection, next = 0, dropGuestWrites = false;
  const emit = (owner, event) => setImmediate(() => handlers[owner]?.({ address: endpoint, ...event }));
  const disconnect = () => {
    if (!connection) return;
    const { host, guest } = connection;
    connection = undefined;
    emit('host', { type: 'closed', id: host });
    emit('guest', { type: 'closed', id: guest });
  };
  const port = owner => ({
    observe: async callback => {
      handlers[owner] = callback;
      return () => { if (handlers[owner] === callback) handlers[owner] = undefined; };
    },
    invoke: async args => {
      switch (args.action) {
        case 'listen': return [endpoint];
        case 'connect':
          assert.equal(args.address, endpoint);
          assert.equal(connection, undefined, 'single active guest connection');
          connection = { host: 'peer-' + ++next, guest: args.id };
          emit('host', { type: 'open', id: connection.host });
          emit('guest', { type: 'open', id: connection.guest });
          return true;
        case 'send': {
          if (!connection || connection[owner] !== args.id) throw Error('connection closed');
          frames.push({ owner, value: args.data });
          if (owner === 'guest' && dropGuestWrites) {
            dropGuestWrites = false;
            disconnect();
            throw Error('connection dropped');
          }
          const other = owner === 'host' ? 'guest' : 'host';
          emit(other, { type: 'message', id: connection[other], data: args.data });
          return true;
        }
        case 'close':
          if (connection?.[owner] === args.id) disconnect();
          return true;
        case 'stop': disconnect(); return true;
        default: assert.fail('unexpected native call ' + args.action);
      }
    },
  });
  return { frames, port, dropNextGuestWrite() { dropGuestWrites = true; }, disconnect };
}

test('Android native host exchanges fragmented masked UTF-8 with a PC WebSocket client and rejects browser Origin',async t=>{
  const folder=await fsp.mkdtemp(path.join(os.tmpdir(),'zenix-karaoke-host-'));
  t.after(()=>fsp.rm(folder,{recursive:true,force:true}));
  const javaHome=process.env.JAVA_HOME||'C:/Program Files/Android/Android Studio/jbr';
  const bin=name=>path.join(javaHome,'bin',name+(process.platform==='win32'?'.exe':''));
  await execFile(bin('javac'),['-encoding','UTF-8','-d',folder,
    path.join(__dirname,'../android/app/src/main/java/com/zenix/musicplayer/KaraokeWebSocket.java'),
    path.join(__dirname,'fixtures/KaraokeHostCheck.java')],{timeout:30000,windowsHide:true});
  const child=require('node:child_process').spawn(bin('java'),['-cp',folder,'com.zenix.musicplayer.KaraokeHostCheck'],{windowsHide:true,stdio:['ignore','pipe','pipe']});
  t.after(()=>child.kill());let output='',errors='';child.stdout.on('data',data=>output+=data);child.stderr.on('data',data=>errors+=data);
  await until(()=>/PORT (\d+)/.test(output),'native host port');
  const port=/PORT (\d+)/.exec(output)[1],{WebSocket}=require('ws');
  const forbidden=new WebSocket(`ws://127.0.0.1:${port}/zenix/karaoke`,{origin:'https://untrusted.example',perMessageDeflate:false});
  await new Promise(resolve=>{forbidden.on('error',()=>resolve());forbidden.on('open',()=>assert.fail('browser origin accepted'));});
  const socket=new WebSocket(`ws://127.0.0.1:${port}/zenix/karaoke`,{perMessageDeflate:false});
  t.after(()=>socket.terminate());await once(socket,'open');
  const response=once(socket,'message'),text='对战参照已准备 '.repeat(2000),bytes=Buffer.from(text);
  socket.send(bytes.subarray(0,19),{binary:false,fin:false});socket.send(bytes.subarray(19),{binary:false,fin:true});
  assert.equal((await response)[0].toString(),text);
  socket.close();await once(socket,'close');await until(()=>output.includes('KARAOKE_ANDROID_HOST_PASS'),'native host done '+errors);
});

test('room channel pins the host key, separates directions and rejects replay', async () => {
  const hostKey = await createKaraokeHandshakeKey();
  const guestKey = await createKaraokeHandshakeKey();
  const wrongKey = await createKaraokeHandshakeKey();
  const challenge = makeKaraokeChallenge();
  const host = await KaraokeSecureChannel.create('host', hostKey, guestKey.publicKey, challenge);
  const guest = await KaraokeSecureChannel.create('guest', guestKey, hostKey.publicKey, challenge);
  const impersonator = await KaraokeSecureChannel.create('host', wrongKey, guestKey.publicKey, challenge);
  const value = { password: 'test-phrase' };
  const request = await guest.seal(value);
  assert.equal(request.includes(value.password), false);
  await assert.rejects(() => impersonator.open(request));
  assert.deepEqual(await host.open(request), value);
  await assert.rejects(() => host.open(request));
  const response = await host.seal({ approved: true });
  assert.deepEqual(await guest.open(response), { approved: true });
  assert.throws(() => parseKaraokeAddress('8.8.8.8:1234#' + hostKey.publicKey));
  assert.throws(() => parseKaraokeAddress('192.168.1.8:1234'));
});

test('encrypted LAN lifecycle covers admission, synced scores, reconnect, and room shutdown', async t => {
  const network = networkPair();
  const host = new KaraokeRoomTransport(false, network.port('host'));
  const guest = new KaraokeRoomTransport(true, network.port('guest'));
  t.after(() => Promise.all([host.close(), guest.close()]));
  await host.create({ displayName: 'Host', password: 'test-room-pass' });
  assert.equal(host.state.phase, 'connected');
  const { addresses: [address], roomCode } = host.state.invitation;

  await guest.join({ address, roomCode, displayName: 'Guest', password: 'wrong-pass' });
  await until(() => guest.state.error?.code === 'WRONG_PASSWORD', 'bad password error');

  await guest.join({ address, roomCode, displayName: 'Guest', password: 'test-room-pass' });
  await until(() => guest.state.phase === 'waiting' && host.state.requests.length === 1, 'join pending');
  host.reject(host.state.requests[0].id);
  await until(() => guest.state.phase === 'rejected', 'host rejection');

  await guest.join({ address, roomCode, displayName: 'Guest', password: 'test-room-pass' });
  await until(() => guest.state.phase === 'waiting' && host.state.requests.length === 1, 'new pending join');
  host.approve(host.state.requests[0].id, 'singer', 'red');
  await until(() => guest.state.phase === 'connected', 'approved snapshot');
  const memberId = guest.state.memberId;
  assert.equal(guest.state.room.members.find(member => member.id === memberId)?.side, 'red');
  assert.ok(Math.abs(guest.state.clockOffsetMs) < 500);
  assert.ok(network.frames.every(({ value }) => !/test-room-pass|wrong-pass|Guest/.test(value)), 'wire text never has join credentials');

  guest.send({ type: 'member.ready', ready: true });
  guest.send({ type: 'queue.add', recordingId: 'test-song', mode: 'solo' });
  await until(() => host.state.room.members.find(member => member.id === memberId)?.ready && host.state.room.queue.length, 'host queue and ready');
  const referenceLines=[0,1,2].map(index=>({index,startMs:index*100,endMs:(index+1)*100,text:'Phrase '+index,notes:[{startMs:index*100,endMs:(index+1)*100,midi:69}]}));
  const reference=await require('../src/features/karaoke/reference.ts').createReference(
    {id:'fixture',source:'custom',providerId:'fixture',remoteId:'001',duration:1},
    {durationMs:1000,pitchTrack:{schema:1,source:'manual',lines:referenceLines}});
  const queuedId=host.state.room.queue[0].id;
  await host.publishReference(queuedId,reference);
  await until(()=>guest.state.references?.[queuedId]?.id===reference.id,'encrypted reference chunks verified');
  guest.send({type:'reference.ready',itemId:queuedId,referenceId:reference.id,recordingKey:reference.recordingKey});
  await delay(100);
  host.start(host.state.room.queue[0].id);
  await until(() => guest.state.room.status === 'singing', 'synchronized countdown');
  await delay(350);
  const itemId = guest.state.room.currentItemId;
  const revision = guest.state.room.battle.revision;
  const score = (lineIndex, total) => ({
    type: 'score.line', itemId, revision, lineIndex, clientSentAtMs: Date.now(),
    lineScore: { lineIndex, startMs: lineIndex * 100, endMs: (lineIndex + 1) * 100, pitch: 90, rhythm: null, lyrics: 0, completeness: 100, breath: 0, total:100, feedback: [] },
    evidence:{referenceId:reference.id,profile:'pitch-coverage-v2',frames:[0,50].map(offset=>({atMs:lineIndex*100+offset,midi:69+(35+165*(1-(total-20)/80))/100,confidence:1,energy:.2}))},
  });
  guest.send(score(0, 80));
  await until(() => host.state.room.battle.redScore > 0 && guest.state.room.battle.redScore === host.state.room.battle.redScore, 'red score synchronized');
  const confirmed = guest.state.room.battle.redScore;
  network.dropNextGuestWrite();
  guest.send(score(1, 85));
  await until(() => guest.state.phase === 'connected' && guest.state.room.battle.redScore > confirmed, 'reconnected and delivered pending score');
  assert.equal(guest.state.memberId, memberId);
  assert.equal(host.state.room.battle.redScore, 55);

  network.dropNextGuestWrite();
  guest.send(score(2, 90));
  await until(() => host.state.room.members.some(member => member.id === memberId && !member.connected), 'host observes disconnect');
  host.finish();
  assert.equal(host.state.room.status, 'results');
  assert.equal(host.state.room.battle.redScore, 55);
  assert.ok(host.state.room.battle.settlingUntilMs);
  await until(() => guest.state.phase === 'connected' && guest.state.room.battle.redScore === 85, 'finishing round accepts pending score after reconnect');
  assert.equal(guest.state.unsubmittedScoreCount, 0);

  await host.closeRoom();
  await until(() => guest.state.phase === 'closed', 'room shutdown broadcast');
});
