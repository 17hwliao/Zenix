const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),ts=require('typescript');
const {fork}=require('node:child_process');const {setTimeout:delay}=require('node:timers/promises');
require.extensions['.ts']=(module,file)=>module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file);
const {createReference}=require('../src/features/karaoke/reference.ts');
async function until(check,message){for(let i=0;i<500;i++){if(check())return;await delay(20);}assert.fail(message);}
function client(t,mobile){
  const pending=new Map();let next=0;
  const child=fork(path.join(__dirname,'fixtures/KaraokeLanClient.cjs'),mobile?['--mobile']:[],{windowsHide:true,stdio:['ignore','ignore','pipe','ipc']});
  const actor={state:undefined,errors:'',call(action,...args){return new Promise((resolve,reject)=>{const id=++next;pending.set(id,{resolve,reject});child.send({id,action,args});});}};
  child.stderr.on('data',chunk=>actor.errors+=chunk);
  child.on('message',message=>{if(message.state)actor.state=message.state;else if(message.id){const task=pending.get(message.id);pending.delete(message.id);message.error?task.reject(Error(message.error)):task.resolve(message.result);}});
  child.on('exit',()=>{for(const task of pending.values())task.reject(Error('client exited: '+actor.errors));pending.clear();});
  t.after(()=>child.kill());return actor;
}
test('independent mobile-host and PC-client processes complete encrypted PK over real LAN sockets',async t=>{
  const host=client(t,true),guest=client(t,false);
  await host.call('create',{displayName:'Mobile host'});
  assert.equal(host.state.phase,'connected',host.state.error?.message||host.errors);
  const {addresses:[address],roomCode}=host.state.invitation;
  await guest.call('join',{address,roomCode,displayName:'PC singer'});
  await until(()=>host.state.requests.length===1,'join request reaches real host socket');
  await host.call('approve',host.state.requests[0].id,'singer','red');
  await until(()=>guest.state?.phase==='connected','encrypted approval snapshot');
  assert.equal(host.state.room.members.find(m=>m.role==='host').side,'blue');
  assert.equal(host.state.room.members.find(m=>m.role==='host').ready,false,'host must pass capture preparation');
  await host.call('send',{type:'member.ready',ready:true});await guest.call('send',{type:'member.ready',ready:true});
  await guest.call('send',{type:'queue.add',recordingId:'real-socket-song',mode:'chorus'});
  await until(()=>host.state.room.queue.length===1,'queued song reaches host');
  const line={index:0,startMs:0,endMs:400,text:'test phrase',notes:[{startMs:0,endMs:400,midi:69}]};
  const reference=await createReference({id:'lan-fixture',source:'local',duration:1,size:100,modifiedAt:1},{durationMs:1000,pitchTrack:{schema:1,source:'manual',lines:[line]}});
  const itemId=host.state.room.queue[0].id;
  await host.call('publishReference',itemId,reference);
  await until(()=>guest.state.references?.[itemId]?.id===reference.id,'real encrypted reference chunks received and verified');
  await host.call('setScoreProfile','lyrics-v2');
  assert.notEqual(host.state.scoreProfile,'lyrics-v2','failed recognizer preflight cannot advertise a different score profile');
  assert.equal(host.state.references[itemId].profile,'pitch-coverage-v2');await host.call('dismissError');
  await guest.call('send',{type:'reference.ready',itemId,referenceId:reference.id,recordingKey:reference.recordingKey});await delay(100);
  await host.call('send',{type:'reference.ready',itemId,referenceId:reference.id,recordingKey:reference.recordingKey});
  await host.call('start',itemId);await until(()=>guest.state.room.status==='singing','both clients count down');await delay(500);
  const revision=host.state.room.battle.revision;
  const event=midi=>({type:'score.line',itemId,revision,lineIndex:0,clientSentAtMs:Date.now(),
    lineScore:{lineIndex:0,startMs:0,endMs:400,pitch:100,rhythm:null,lyrics:0,completeness:100,breath:0,total:100,feedback:[]},
    evidence:{referenceId:reference.id,profile:'pitch-coverage-v2',frames:Array.from({length:8},(_,i)=>({atMs:i*50,midi,confidence:1,energy:.2}))}});
  await host.call('send',event(69));await guest.call('send',event(72));
  await until(()=>guest.state.room.battle.blueScore===100&&guest.state.room.battle.redScore===20,'authority recomputes both client evidence');
  await guest.call('send',event(72));await delay(100);assert.equal(host.state.room.battle.redScore,20,'duplicate packet cannot increase score');
  await host.call('finish');await until(()=>guest.state.room.status==='results','round result reaches peer');
  await host.call('closeRoom');await until(()=>guest.state.phase==='closed','room shutdown reaches peer');
});
