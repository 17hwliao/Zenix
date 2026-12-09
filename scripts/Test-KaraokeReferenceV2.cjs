const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),ts=require('typescript');
require.extensions['.ts']=(module,file)=>module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file);
const {createReference,validateReference}=require('../src/features/karaoke/reference.ts');
const {withScoreProfile}=require('../src/features/karaoke/reference.ts');
const {LYRIC_MODEL}=require('../src/features/karaoke/lyrics-score.ts');
const {evaluatePhrase,aggregatePerformance}=require('../src/features/karaoke/performance-engine.ts');
const {createKaraokeLanHost}=require('../src/features/karaoke/lan/host.ts');
const track={id:'recording-1',source:'custom',providerId:'test.provider',remoteId:'001',title:'Test',artist:'Singer',duration:4,path:'',audioUrl:''};
const lines=[0,1].map(index=>({index,startMs:index*2000,endMs:(index+1)*2000,text:'Phrase '+index,notes:[{startMs:index*2000,endMs:(index+1)*2000,midi:69}]}));
const descriptor={schema:1,recordingId:'001',title:'Test',artist:'Singer',durationMs:4000,accompaniment:{kind:'source-official',label:'original',uri:'',rehearsalOnly:false},pitchTrack:{schema:1,source:'manual',lines}};
const frames=(start=0,end=2000,midi=69)=>Array.from({length:Math.ceil((end-start)/50)},(_,i)=>({atMs:start+i*50,midi,confidence:midi===null?0:1,energy:midi===null?0:.2}));
const ok=result=>{assert.equal(result.ok,true,result.error?.message);return result.value;};
test('reference binds actual recording, model, continuous pitch and exact package bytes',async()=>{
  const reference=await createReference(track,descriptor);
  assert.equal((await validateReference(reference)).id,reference.id);
  assert.notEqual((await createReference({...track,remoteId:'002'},descriptor)).id,reference.id);
  assert.notEqual((await createReference(track,descriptor,{modelVersion:'next-model'})).id,reference.id);
  await assert.rejects(()=>validateReference({...reference,frames:reference.frames.map((f,i)=>i?[...f]:[f[0],70,1])}));
  await assert.rejects(()=>validateReference({...reference,durationMs:Infinity}));
});

test('lyrics PK uses fixed full-song weights, pauses on lost capture and rejects stale or duplicate evidence',async()=>{
  const engine=ok(createKaraokeLanHost({hostId:'words-host',hostDisplayName:'Host',nowMs:1000}));engine.enforceReferenceScoring();
  const host=ok(engine.start(1000)).authorization;
  const pending=ok(engine.requestJoin({roomCode:engine.code,displayName:'Singer',clientNonce:'word-pk'},1001));
  const guest=ok(engine.approveJoin(host,pending.pendingId,1002,'singer','red')).authorization;
  ok(engine.handleClientEvent(guest,{type:'member.ready',ready:true},1003));
  ok(engine.handleClientEvent(guest,{type:'queue.add',recordingId:'word-song',mode:'solo'},1004));
  const itemId=engine.state.queue[0].id,reference=await withScoreProfile(await createReference(track,descriptor),'lyrics-v2');
  ok(await engine.prepareReference(host,itemId,reference,1005));
  ok(engine.handleClientEvent(guest,{type:'reference.ready',itemId,referenceId:reference.id,recordingKey:reference.recordingKey},1006));
  ok(engine.startQueueItem(host,itemId,1010));
  const event={type:'score.line',itemId,lineIndex:0,revision:engine.state.battle.revision,clientSentAtMs:3100,
    lineScore:{...evaluatePhrase(reference,lines[0],frames()).score,total:1},
    evidence:{referenceId:reference.id,profile:'lyrics-v2',frames:frames(),lyrics:{text:lines[0].text,language:'en',modelVersion:LYRIC_MODEL,independent:true,startMs:0,endMs:2000}}};
  assert.equal(engine.handleClientEvent(guest,{...event,evidence:{...event.evidence,profile:'pitch-coverage-v2'}},3100).ok,false);
  ok(engine.handleClientEvent(guest,event,3110));assert.equal(engine.state.battle.redScore,50,'host recomputes exact matching pitch and words against entire song');
  ok(engine.handleClientEvent(guest,event,3120));assert.equal(engine.state.battle.redScore,50);
  ok(engine.handleClientEvent(guest,{type:'member.ready',ready:false},3130));assert.equal(engine.state.status,'paused');
  assert.equal(engine.resume(host,3140).ok,false,'lost microphone cannot resume by room control alone');
  ok(engine.handleClientEvent(guest,{type:'member.ready',ready:true},3150));ok(engine.resume(host,3160));
  assert.equal(engine.handleClientEvent(guest,{...event,revision:event.revision-1},3200).ok,false);
});
test('fixed target denominator distinguishes silence, absent capture, missed notes, cents and octave',async()=>{
  const r=await createReference(track,descriptor),line=lines[0];
  assert.equal(evaluatePhrase(r,line,frames()).score.total,100);
  assert.equal(evaluatePhrase(r,line,frames(0,2000,null)).score.total,0);
  assert.equal(evaluatePhrase(r,line,[]).status,'unassessed');
  assert.equal(evaluatePhrase(r,line,frames(1000,2000)).status,'unassessed');
  const half=frames().map((f,i)=>i<20?f:{...f,midi:null,confidence:0,energy:0});
  assert.ok(Math.abs(evaluatePhrase(r,line,half).score.total-50)<2);
  assert.ok(evaluatePhrase(r,line,frames(0,2000,69.5)).score.total<100);
  assert.equal(evaluatePhrase(r,line,frames(0,2000,81)).score.total,20);
  assert.equal(evaluatePhrase(r,line,frames(0,2000,81),{transpose:12}).score.total,100);
  assert.throws(()=>evaluatePhrase(r,line,[{...frames()[0],confidence:NaN}]));
});
test('known latency has correct direction and partial singing cannot become a full-song 100',async()=>{
  const r=await createReference(track,descriptor),line=lines[0];
  const shifted=frames().map(f=>({...f,atMs:f.atMs+250}));
  assert.equal(evaluatePhrase(r,line,shifted,{latencyMs:250}).score.total,100);
  assert.equal(evaluatePhrase(r,line,shifted).status,'unassessed');
  const row=evaluatePhrase(r,line,frames()).score;
  const partial=aggregatePerformance(lines,[row],r);assert.equal(partial.total,50);assert.equal(partial.full,false);
});
test('room freezes reference ACKs and recomputes evidence instead of trusting client totals',async()=>{
  const engine=ok(createKaraokeLanHost({hostId:'host-v2',hostDisplayName:'Host',nowMs:1000}));
  engine.enforceReferenceScoring();const host=ok(engine.start(1000)).authorization;
  const pending=ok(engine.requestJoin({roomCode:engine.code,displayName:'Guest',clientNonce:'guest-v2-nonce'},1001));
  const guest=ok(engine.approveJoin(host,pending.pendingId,1002,'singer','red')).authorization;
  ok(engine.handleClientEvent(guest,{type:'member.ready',ready:true},1003));
  ok(engine.handleClientEvent(guest,{type:'queue.add',recordingId:'test-recording',mode:'solo'},1004));
  const itemId=engine.state.queue[0].id,r=await createReference(track,descriptor);
  assert.equal(engine.startQueueItem(host,itemId,1010).ok,false);
  ok(await engine.prepareReference(host,itemId,r,1011));
  assert.equal(engine.startQueueItem(host,itemId,1012).ok,false);
  ok(engine.handleClientEvent(guest,{type:'reference.ready',itemId,referenceId:r.id,recordingKey:r.recordingKey},1013));
  ok(engine.handleClientEvent(guest,{type:'reference.ready',itemId,referenceId:r.id,recordingKey:r.recordingKey,ready:false},1013));
  assert.equal(engine.startQueueItem(host,itemId,1013).ok,false,'released recording snapshot revokes preparation');
  ok(engine.handleClientEvent(guest,{type:'reference.ready',itemId,referenceId:r.id,recordingKey:r.recordingKey},1013));
  ok(engine.startQueueItem(host,itemId,1014));
  const event={type:'score.line',itemId,lineIndex:0,revision:engine.state.battle.revision,clientSentAtMs:3200,
    lineScore:{...evaluatePhrase(r,lines[0],frames()).score,total:100},
    evidence:{referenceId:r.id,profile:'pitch-coverage-v2',frames:frames(0,2000,72)}};
  assert.equal(engine.handleClientEvent(guest,event,1100).ok,false,'future notes cannot be submitted');
  ok(engine.handleClientEvent(guest,event,3200));
  assert.equal(engine.state.battle.redScore,10,'out of tune earns coverage only: 20 points, weighted half of song');
  ok(engine.handleClientEvent(guest,event,3210));assert.equal(engine.state.battle.redScore,10,'duplicate evidence cannot add points');
  assert.equal(engine.handleClientEvent(guest,{...event,lineIndex:1,lineScore:{...event.lineScore,lineIndex:1,startMs:2000,endMs:4000},evidence:{...event.evidence,referenceId:'0'.repeat(64)}},5300).ok,false);
});
