const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),compile=file=>ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
async function flush(){for(let n=0;n<8;n++)await new Promise(resolve=>setImmediate(resolve));}
function clock(){let now=0,id=0;const timers=new Map();return{timers,setTimeout(fn,ms){timers.set(++id,{at:now+ms,fn});return id;},clearTimeout(id){timers.delete(id);},async tick(ms){const target=now+ms;for(;;){const next=[...timers].filter(([,t])=>t.at<=target).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;now=next[1].at;timers.delete(next[0]);next[1].fn();await flush();}now=target;await flush();}};}
const track={id:'slow-song',title:'歌曲',artist:'歌手',source:'custom',providerId:'first',remoteId:Buffer.from(JSON.stringify({source:'kw'})).toString('base64'),duration:200,path:'',audioUrl:''};
function resolver(count=2,options={}){
  const time=clock(),requests=[],searches=[],searchSnapshots=[],cancelled=[],progress=[];
  const sources={cachedBest:async()=>null,list:async()=>Array.from({length:count},(_,i)=>({id:i?'backup-'+i:'first',enabled:true,kind:'lx',manifest:{name:'音源'+i,capabilities:options.search?['resolvePlayback','search']:['resolvePlayback'],qualities:['high'],lxPlatforms:Object.fromEntries(['kw','wy','tx','kg'].map(key=>[key,{qualitys:['320k','128k']}]))}})),diagnostics:async()=>null,cancelRequest:async id=>cancelled.push(id),resolve:(song,tier,original,force,id)=>new Promise((resolve,reject)=>requests.push({id,song,tier,resolve,reject})),search:async(id,keyword)=>{searches.push(id);searchSnapshots.push(new Set(requests.map(r=>r.song.providerId)).size);return options.search(id,keyword);}};
  const env={...time,AbortController,DOMException,crypto,console,atob:value=>Buffer.from(value,'base64').toString(),window:{yzqxy:{sources}},localStorage:{getItem:()=> 'high'}};
  const deadline={};vm.runInNewContext(compile('src/core/sourceDeadline.ts'),{...env,exports:deadline});const exports={};
  const playlist={};vm.runInNewContext(compile('src/core/playlistLinks.ts'),{...env,exports:playlist});
  vm.runInNewContext(compile('src/core/sourcePlayback.ts'),{...env,exports,require:name=>name==='./sourceDeadline'?deadline:name==='./desktopReplacement'?{resolveReplacement:(a,b,c,d,run)=>run()}:name==='./searchGroups'?require('../src/core/searchGroups.cjs'):playlist});
  return{time,requests,searches,searchSnapshots,cancelled,progress,run:(signal,accept)=>exports.resolveOriginalTrack(options.track||track,options.failed||[],value=>progress.push(value),signal,accept,!!options.exactRecording)};
}
test('a stalled source is raced after 1.75 seconds and a playable fallback wins; late URLs are ignored',async()=>{
  const s=resolver(),control=new AbortController();let result;const task=s.run(control.signal).then(value=>{result=value;});await flush();assert.equal(s.requests.length,1);
  await s.time.tick(1749);assert.equal(s.requests.length,1);await s.time.tick(1);assert.equal(s.requests.length,2);assert.equal(s.requests[1].song.providerId,'backup-1');
  s.requests[1].resolve({audioUrl:'yzqxy://valid',playbackProviderId:'backup-1'});await task;assert.equal(result.audioUrl,'yzqxy://valid');
  assert.equal(s.cancelled[0],s.requests[0].id);s.requests[0].resolve({audioUrl:'yzqxy://late'});await flush();assert.equal(result.audioUrl,'yzqxy://valid');assert.equal(s.time.timers.size,0);
});
test('exhausting decoded short-audio providers explains the rejection instead of replaying their qualities',async()=>{
  const s=resolver(2,{failed:['short-audio','first:high','first:standard','backup-1:high','backup-1:standard']});
  const error=await s.run(new AbortController().signal).catch(error=>error);
  assert.match(error.message,/未找到完整音频.*试听或错误提示音频.*更换歌曲或音源/);assert.equal(s.requests.length,0);assert.equal(s.time.timers.size,0);
});

test('normal playback covers all twelve direct sources within its bounded total deadline',async()=>{
  const s=resolver(12),control=new AbortController();let error;const task=s.run(control.signal).catch(value=>{error=value;});await flush();await s.time.tick(100000);await task;
  assert.match(error.message,/12\/12 个音乐源/);assert.equal(s.requests.length,12);assert.equal(s.cancelled.length,s.requests.length);assert.equal(s.time.timers.size,0);
});

test('six enabled sources are all tried when the first five fail and the sixth can play',async()=>{
  const s=resolver(6),control=new AbortController(),task=s.run(control.signal);
  await flush();
  for(let index=0;index<20;index++){
    const request=s.requests[index];assert(request,'scheduler must keep making progress');
    if(request.song.providerId==='backup-5'){request.resolve({audioUrl:'yzqxy://sixth',playbackProviderId:'backup-5'});break;}
    request.reject(Error('param error'));await flush();
  }
  assert.equal((await task).playbackProviderId,'backup-5');
  assert.equal(new Set(s.requests.map(r=>r.song.providerId)).size,6);
  assert(s.progress.some(p=>p.message.includes('6/6 个音乐源')));
  assert.equal(s.time.timers.size,0);
});

test('all WY direct paths failing leads to matching TX/KW search rather than exhausting direct slots',async()=>{
  const original={...track,remoteId:Buffer.from(JSON.stringify({source:'wy',songmid:'original'})).toString('base64')};
  const candidate=(source,id,title=track.title)=>({...original,id,providerId:'first',title,remoteId:Buffer.from(JSON.stringify({source,songmid:id})).toString('base64')});
  const s=resolver(6,{track:original,search:async()=>({items:[candidate('wy','wy-alternative'),candidate('kg','kg-alternative'),candidate('tx','wrong-song','歌曲 (Live)'),candidate('tx','qq-same-recording'),candidate('kw','kw-same-recording')],nextCursor:null})});
  const task=s.run(new AbortController().signal);await flush();let success;
  for(let index=0;index<30;index++){
    const request=s.requests[index];assert(request,'scheduler must enter search after the direct phase');
    const platform=JSON.parse(Buffer.from(request.song.remoteId,'base64')).source;
    if(platform==='tx'||platform==='kw'){success=request;request.resolve({audioUrl:'yzqxy://official',playbackProviderId:request.song.providerId});break;}
    request.reject(Error('param error'));await flush();
  }
  const result=await task;
  assert.equal(result.audioUrl,'yzqxy://official');
  assert.equal(new Set(s.requests.filter(r=>r.song.remoteId===original.remoteId).map(r=>r.song.providerId)).size,6);
  assert.equal(s.searches.length,1);
  assert.equal(s.searchSnapshots[0],6,'all sources must get direct work before cross-platform discovery');
  assert.equal(result.playbackRecording.remoteId,success.song.remoteId);
  assert.equal(s.time.timers.size,0);
});

test('exact recording retries cover every source but never search for another platform',async()=>{
  const s=resolver(6,{exactRecording:true,search:async()=>assert.fail('exact recording cannot search')});
  const task=s.run(new AbortController().signal).catch(error=>error);await flush();
  for(let index=0;index<6;index++){assert(s.requests[index]);s.requests[index].reject(Error('param error'));await flush();}
  assert.equal(s.requests.length,6,'param error skips remaining quality tiers on the same source');
  assert.match((await task).message,/6\/6 个音乐源/);
  assert.equal(s.searches.length,0);assert.equal(s.time.timers.size,0);
});

test('cancellation cancels pending cross-platform discovery and ignores late results',async()=>{
  let releaseSearch;
  const s=resolver(1,{search:()=>new Promise(resolve=>{releaseSearch=resolve;})}),control=new AbortController();
  const task=s.run(control.signal).catch(error=>error);await flush();
  s.requests[0].reject(Error('param error'));await flush();
  assert.equal(s.searches.length,1);control.abort(Error('user stopped'));
  assert.match((await task).message,/user stopped/);
  releaseSearch({items:[{...track,remoteId:'late'}]});await flush();
  assert.equal(s.requests.length,1);assert.equal(s.time.timers.size,0);
});

test('failed cross-platform candidates remain bounded without truncating any direct source',async()=>{
  const s=resolver(6,{search:async id=>({items:[{...track,providerId:id,remoteId:Buffer.from(JSON.stringify({source:'tx',songmid:id})).toString('base64')}],nextCursor:null})});
  let done=false;const task=s.run(new AbortController().signal).catch(error=>{done=true;return error;});await flush();
  for(let index=0;!done&&index<30;index++){assert(s.requests[index]);s.requests[index].reject(Error('param error'));await flush();}
  assert.match((await task).message,/6\/6 个音乐源（10 个录音候选）/);
  assert.equal(s.searches.length,4);assert.equal(s.time.timers.size,0);
});
test('manual pause or song change cancels pending source work without starting another source',async()=>{
  const s=resolver(),control=new AbortController();const task=s.run(control.signal).catch(error=>error);await flush();control.abort();await task;await s.time.tick(180000);
  assert.equal(s.requests.length,1);assert.equal(s.cancelled.length,1);assert.equal(s.time.timers.size,0);
});

test('a pending play request survives discovery; winner cleanup cancels only its unresolved competitor',async()=>{
  const s=resolver(),control=new AbortController();
  const task=s.run(control.signal);
  await flush();
  assert.equal(s.requests.length,1);
  assert.equal(s.cancelled.length,0,'starting playback must not immediately cancel its native request');
  await s.time.tick(1750);
  assert.equal(s.requests.length,2);
  assert.equal(s.cancelled.length,0,'discovering a backup must preserve the pending primary');
  s.requests[0].resolve({audioUrl:'yzqxy://primary',playbackProviderId:'first'});
  assert.equal((await task).audioUrl,'yzqxy://primary');
  assert.deepEqual(s.cancelled,[s.requests[1].id],'the winner abort stack belongs to the losing request only');
  assert.equal(control.signal.aborted,false);
  assert.equal(s.time.timers.size,0);
});
test('parallel URL discovery still permits only one playback acceptance at a time',async()=>{
  const s=resolver(),control=new AbortController();let releaseFirst,result,active=0,maxActive=0,accepts=0;
  const task=s.run(control.signal,async candidate=>{
    accepts++;active++;maxActive=Math.max(maxActive,active);
    try{
      if(accepts===1)await new Promise((_,reject)=>{releaseFirst=()=>reject(Error('first stream stalled'));});
      return true;
    }finally{active--;}
  }).then(value=>{result=value;});
  await flush();s.requests[0].resolve({audioUrl:'yzqxy://first',playbackProviderId:'first'});
  await s.time.tick(1750);assert.equal(s.requests.length,2);s.requests[1].resolve({audioUrl:'yzqxy://second',playbackProviderId:'backup-1'});
  await flush();assert.equal(accepts,1,'second candidate must wait for the first playback attempt to settle');
  releaseFirst();await task;
  assert.equal(accepts,2);assert.equal(maxActive,1);assert.equal(result.audioUrl,'yzqxy://second');
});
test('production media watchdog skips a stalled URL once and ignores pause and stale selection',async()=>{
  const source=fs.readFileSync(path.join(root,'src/core/player.ts'),'utf8'),ast=ts.createSourceFile('player.ts',source,ts.ScriptTarget.Latest,true);const methods=[];
  function visit(node){if(ts.isMethodDeclaration(node)&&['armMediaWait','clearMediaWait'].includes(node.name.getText(ast)))methods.push(node.getText(ast));ts.forEachChild(node,visit);}visit(ast);assert.equal(methods.length,2);
  const time=clock(),exports={};vm.runInNewContext(ts.transpileModule(`export class Subject{playbackToken=1;playbackRequested=true;state={track:{source:'custom'}};retries=0;failures=0;audio={pause(){},buffered:{length:1,end:()=>0},readyState:0};retryMediaSource(){this.retries++;return true;}failSource(){this.failures++;}${methods.join('\n')}}`,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{...time,exports});
  const value=new exports.Subject();value.armMediaWait(1);await time.tick(17000);value.armMediaWait(1);await time.tick(1000);assert.equal(value.retries,1,'repeated waiting must not reset the timeout');
  value.armMediaWait(1);value.playbackRequested=false;await time.tick(18000);assert.equal(value.retries,1);
  value.playbackRequested=true;value.armMediaWait(1);value.playbackToken=2;await time.tick(18000);assert.equal(value.retries,1);
  value.armMediaWait(2);value.clearMediaWait();await time.tick(18000);assert.equal(value.retries,1,'playing/selection cleanup releases the timer');
  value.playbackToken=3;value.armMediaWait(3);await time.tick(17000);value.audio.buffered={length:1,end:()=>4096};await time.tick(1000);assert.equal(value.retries,1,'a stream that delivered bytes during the window is slow, not stalled');
  await time.tick(17999);assert.equal(value.retries,1,'re-armed window is still pending');
  await time.tick(2);assert.equal(value.retries,2,'but a window with zero further progress still skips');
});
test('a candidate that already resolved its URL is progress: the fallback timer must not cancel a healthy connecting stream',async()=>{
  const s=resolver(),control=new AbortController();let result,accepts=0,firstStillPending;
  const task=s.run(control.signal,async candidate=>{
    accepts++;
    if(accepts===1) return await new Promise(resolve=>{firstStillPending=()=>resolve(true);});
    return false;
  }).then(value=>{result=value;});
  await flush();
  s.requests[0].resolve({audioUrl:'yzqxy://slow-but-healthy',playbackProviderId:'first'});
  await flush();
  assert.equal(accepts,1,'first candidate is being connected');
  await s.time.tick(1750);
  assert.equal(accepts,1,'a connecting candidate is real progress and must not be raced away');
  assert.equal(s.cancelled.length,0,'the healthy connecting request must stay alive');
  firstStillPending();await task;
  assert.equal(result.audioUrl,'yzqxy://slow-but-healthy');
  assert.equal(accepts,1,'no backup should have been accepted over the healthy stream');
  assert.equal(s.time.timers.size,0);
});
test('first-load waiting arms the media watchdog even before the playing flag is set',async()=>{
  const source=fs.readFileSync(path.join(root,'src/core/player.ts'),'utf8'),ast=ts.createSourceFile('player.ts',source,ts.ScriptTarget.Latest,true);const handlers=[];
  function visit(node){
    if(ts.isCallExpression(node)&&ts.isPropertyAccessExpression(node.expression)&&node.expression.name.getText(ast)==='addEventListener'&&node.arguments[0]?.getText(ast)==="'waiting'")handlers.push(node.arguments[1].getText(ast));
    ts.forEachChild(node,visit);
  }
  visit(ast);assert.equal(handlers.length,1);
  const waiting=handlers[0];
  assert.doesNotMatch(waiting,/state\.playing\s*&&/,'the first-load waiting event fires before playing=true and must still be able to arm the watchdog');
  assert.match(waiting,/armMediaWait/);
});
