const test=require('node:test'),assert=require('node:assert/strict');
const {RemoteControl}=require('../electron/runtime/remote-control.cjs');
const {Collaboration,payload}=require('../electron/runtime/collaboration.cjs');
const song={id:'one',title:'像风一样',artist:'歌手',duration:200,source:'custom',providerId:'source',remoteId:'one',audioUrl:'https://private.test?token=secret',path:'C:/private/music',headers:{Authorization:'secret'}};
test('collaboration uses separate grants, real HTTP inbox, explicit receipts and revocation',async t=>{
  const commands=[],remote=new RemoteControl((...args)=>commands.push(args));t.after(()=>remote.stop());await remote.start();
  const post=body=>new Promise((resolve,reject)=>{const request=require('node:http').request({host:'127.0.0.1',port:remote.port,path:'/api',method:'POST',headers:{'Content-Type':'application/json'}},response=>{let text='';response.on('data',chunk=>text+=chunk);response.on('end',()=>resolve({status:response.statusCode,text,value:()=>JSON.parse(text)}));});request.on('error',reject);request.end(JSON.stringify(body));});
  const pair=(await post({action:'pair',code:remote.status().code})).value(),token=pair.token;remote.approve(token,true);
  const request=extra=>post({action:'collaboration',token,request:extra});
  assert.equal((await request({action:'send',payload:{kind:'submission',track:song}})).status,400);
  await remote.collaborate({action:'permissions',id:token,permissions:{submission:true}});
  const submitted=(await request({action:'send',payload:{kind:'submission',track:song}})).value();assert.equal(submitted.status,'pending');assert.equal(commands.length,0,'submission cannot trigger media commands');
  const state=await remote.collaborate({action:'state'});assert.equal(state.tickets[0].payload.track.audioUrl,'');assert(!JSON.stringify(state).includes('secret'));assert(!JSON.stringify(state).includes('C:/private'));
  assert.equal((await request({action:'ack',id:submitted.id,accepted:true})).status,400,'sender cannot self-approve');
  await remote.collaborate({action:'ack',id:submitted.id,accepted:true});assert.equal((await request({action:'state'})).value().tickets[0].status,'accepted');
  await assert.rejects(()=>remote.collaborate({action:'ack',id:submitted.id,accepted:true}),/已处理/);
  assert.equal((await request({action:'send',payload:{kind:'handoff',track:song,queue:[song],playing:true,position:42}})).status,400,'submission grant does not grant handoff');
  await remote.collaborate({action:'permissions',id:token,permissions:{handoff:true,sync:true}});
  const transfer=await remote.collaborate({action:'send',id:token,payload:{kind:'handoff',track:song,queue:[song],playing:true,position:42}});assert.equal(transfer.status,'pending');
  await remote.collaborate({action:'permissions',id:token,permissions:{handoff:false,sync:true}});assert.equal((await request({action:'ack',id:transfer.id,accepted:true})).status,400,'revoked grant prevents acceptance');
  assert.equal(commands.length,0,'only receiver playback adapter may start/stop audio');
  await post({action:'disconnect',token});assert.equal((await request({action:'state'})).status,400);
  assert.equal((await remote.collaborate({action:'state'})).tickets.length,0,'disconnect releases unconsumed private payloads');
});
test('sync carries selected portable metadata only and rejects unsafe local paths',()=>{
  const value=payload({kind:'sync',sections:['liked','preferences'],personal:{liked:[song],favorites:[song],playlists:[{name:'do not send',tracks:[song]}]},preferences:{version:{mode:'live',headers:{Authorization:'secret'}},roaming:{scope:'saved',password:'secret'}},headers:{Authorization:'secret'}});
  assert.deepEqual(Object.keys(value.personal),['liked']);assert.equal(value.preferences.version.mode,'live');assert.equal(value.preferences.roaming.scope,'saved');assert(!JSON.stringify(value).includes('secret'));assert(!JSON.stringify(value).includes('do not send'));
  assert.throws(()=>payload({kind:'submission',track:{...song,source:'local'}}),/本地文件/);
  assert.throws(()=>payload({kind:'handoff',track:song,queue:Array(501).fill(song)}),/500/);
});
test('collaboration limits pending requests and isolates clients',()=>{
  const clients=new Map([['one',{approved:true,label:'one',permissions:{submission:true}}],['two',{approved:true,label:'two',permissions:{submission:true}}]]),server=new Collaboration(clients);
  for(let n=0;n<8;n++)server.remote('one',{action:'send',payload:{kind:'submission',track:{...song,id:String(n)}}});assert.throws(()=>server.remote('one',{action:'send',payload:{kind:'submission',track:song}}),/过多/);
  const second=server.remote('two',{action:'send',payload:{kind:'submission',track:song}});assert.equal(server.state('two').tickets.length,1);assert.throws(()=>server.remote('one',{action:'cancel',id:second.id}),/已处理/);
  server.local({action:'claim',id:second.id});assert.throws(()=>server.remote('two',{action:'cancel',id:second.id}),/已经开始/);assert.throws(()=>server.local({action:'claim',id:second.id}),/已处理/);server.local({action:'ack',id:second.id,accepted:true});assert.equal(server.state('two').tickets[0].status,'accepted');
});
test('long structured LX references survive real HTTP submission, sync and handoff unchanged',async t=>{
  const remote=new RemoteControl(()=>{});t.after(()=>remote.stop());await remote.start();const post=body=>new Promise((resolve,reject)=>{const request=require('node:http').request({host:'127.0.0.1',port:remote.port,path:'/api',method:'POST',headers:{'Content-Type':'application/json'}},response=>{let text='';response.on('data',chunk=>text+=chunk);response.on('end',()=>resolve({status:response.statusCode,value:()=>JSON.parse(text)}));});request.on('error',reject);request.end(JSON.stringify(body));});
  const pair=(await post({action:'pair',code:remote.status().code})).value();remote.approve(pair.token,true);remote.collaborate({action:'permissions',id:pair.token,permissions:{submission:true,sync:true,handoff:true}});
  const info=JSON.stringify({source:'tx',songmid:'real-song-mid',name:'如果的事',singer:'范玮琪、张韶涵',albumName:'元资料'.repeat(700)}),long={...song,id:'lx:'+('x'.repeat(700)),remoteId:info};
  for(const item of [{kind:'submission',track:long},{kind:'handoff',track:long,queue:[long],position:42,playing:true},{kind:'sync',sections:['playlists'],personal:{playlists:[{name:'296首歌单',tracks:[long]}]}}]){const result=await post({action:'collaboration',token:pair.token,request:{action:'send',payload:item}});assert.equal(result.status,200);const received=result.value().payload,row=received.kind==='sync'?received.personal.playlists[0].tracks[0]:received.track;assert.equal(row.remoteId,info);assert.equal(row.id,long.id);assert.equal(JSON.parse(row.remoteId).songmid,'real-song-mid');}
  assert.throws(()=>payload({kind:'submission',track:{...song,remoteId:'x'.repeat(20001)}}),/过长/);
});
test('handoff receipt polling outlives the panel and pauses only after an accepted receipt',async()=>{
  const fs=require('node:fs/promises'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript'),exports={},scheduled=[],events=[],paused=[];let requests=0,status='pending';
  const source=ts.transpileModule(await fs.readFile(path.resolve(__dirname,'../src/features/connections/handoffCoordinator.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  vm.runInNewContext(source,{exports,setTimeout:callback=>{scheduled.push(callback);return callback;},clearTimeout:callback=>{const index=scheduled.indexOf(callback);if(index>=0)scheduled.splice(index,1);},window:{dispatchEvent:event=>events.push(event)},CustomEvent:class{constructor(type,args){Object.assign(this,{type,...args});}}});
  const invoke=async()=>{requests++;return {tickets:[{id:'receipt',status}]};},expected={id:'song',selection:7};exports.followHandoff(invoke,'receipt',expected,async value=>paused.push(value));exports.followHandoff(invoke,'receipt',expected,async value=>paused.push(value));await new Promise(setImmediate);assert.equal(requests,1);assert.equal(paused.length,0);status='processing';scheduled.shift()();await new Promise(setImmediate);assert.equal(paused.length,0);status='accepted';scheduled.shift()();await new Promise(setImmediate);assert.equal(paused.length,1);assert.equal(paused[0].selection,7);assert.equal(scheduled.length,0);assert.equal(events.length,1);
});
