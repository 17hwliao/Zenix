const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),vm=require('node:vm'),ts=require('typescript');
const {KaraokeRecordings}=require('../electron/runtime/karaoke-recordings.cjs');
require('./Test-KaraokeRoomReferencesV2.cjs');
test('real Chromium decodes the verified recording copy after the original file is replaced',{skip:process.platform!=='win32'},async()=>{
  const {execFile}=require('node:child_process'),{promisify}=require('node:util'),env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
  env.ZENIX_SNAPSHOT_REPORT=path.join(__dirname,'../release/karaoke-v2-snapshot-decoder.json');await fs.rm(env.ZENIX_SNAPSHOT_REPORT,{force:true});
  await promisify(execFile)(require('electron'),[path.join(__dirname,'fixtures/ElectronKaraokeSnapshot.cjs')],{env,windowsHide:true,timeout:15000});
  const result=JSON.parse(await fs.readFile(env.ZENIX_SNAPSHOT_REPORT,'utf8'));assert.equal(result.passed,true);assert(result.position>.15);assert(Math.abs(result.duration-1)<.02);
});
test('verified session snapshot survives source replacement, is owner scoped, and rejects changed bytes',async t=>{
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'zenix-recording-test-'));
  t.after(()=>{assert.equal(path.dirname(folder),os.tmpdir());return fs.rm(folder,{recursive:true,force:true});});
  const input=path.join(folder,'song.bin'),original=Buffer.from('selected recording bytes');await fs.writeFile(input,original);
  const hash=crypto.createHash('sha256').update(original).digest('hex'),store=new KaraokeRecordings(),signal=new AbortController().signal;
  const asset=await store.prepare(1,input,hash,signal);t.after(()=>store.releaseOwner(1));
  assert.match(asset.url,/^yzqxy:\/\/karaoke-recording\/[a-f0-9-]{36}$/);
  await fs.writeFile(input,'different recording, same filename');
  assert.deepEqual(await fs.readFile(store.fileFor(asset.token)),original,'playback points to immutable bytes');
  await store.release(2,asset.token);assert(store.fileFor(asset.token),'another renderer cannot release this session');
  await assert.rejects(()=>store.prepare(1,input,hash,signal),/内容已变化/);assert.equal(store.entries.size,1,'failed copies do not retain capacity');
  await store.release(1,asset.token);assert.equal(store.fileFor(asset.token),undefined);
  const aborted=new AbortController();aborted.abort();await assert.rejects(()=>store.prepare(1,input,hash,aborted.signal));assert.equal(store.entries.size,0);
});

test('PC and mobile bindings carry only verified capabilities and release exactly once',async()=>{
  const source=await fs.readFile(path.join(__dirname,'../src/features/karaoke/playback-recording.ts'),'utf8'),calls=[];
  const token='12345678-1234-1234-1234-123456789abc',url='yzqxy://karaoke-recording/'+token;
  const api={prepareRecording:async(...args)=>{calls.push(['pc-prepare',...args]);return {token,url};},releaseRecording:async value=>calls.push(['pc-release',value]),cancel:async()=>{}};
  const exports={},context={exports,crypto,window:{yzqxy:{karaokeSeparation:api}},require:name=>{assert.equal(name,'../../mobile/native');return {command:async(action,args)=>{calls.push([action,args]);return {token};}};}};
  vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,context);
  const track={id:'source-version',source:'custom',audioUrl:'https://mutable.invalid/audio',path:''},reference={contentSha256:'a'.repeat(64)},signal=new AbortController().signal;
  const pc=await exports.bindReferenceRecording(track,false,reference,signal);assert.equal(pc.track.source,'local');assert.equal(pc.track.audioUrl,url);pc.release();pc.release();
  assert.equal(calls.filter(row=>row[0]==='pc-release').length,1);
  const mobile=await exports.bindReferenceRecording(track,true,reference,signal);assert.equal(mobile.track.karaokeRecordingToken,token);mobile.release();mobile.release();
  const prepares=calls.filter(row=>row[0]==='karaokeReference'&&row[1].operation==='recording');assert.equal(prepares.length,1);assert.equal(prepares[0][1].contentSha256,reference.contentSha256);
  assert.equal(calls.filter(row=>row[0]==='karaokeReference'&&row[1].operation==='release-recording').length,1);
});
