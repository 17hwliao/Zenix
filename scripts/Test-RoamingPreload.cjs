const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript'),crypto=require('node:crypto');
const engine=require('../electron/roaming-engine.cjs');
require.extensions['.ts']=(module,file)=>module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file);
const {RoamingHistory}=require('../src/core/roamingHistory.ts');
const root=path.resolve(__dirname,'..');
const compile=file=>ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const song=id=>({id,source:'custom',providerId:'fixture',remoteId:id,title:'Song '+id,artist:'歌手',duration:180,audioUrl:'',path:''});
async function flush(){for(let i=0;i<10;i++)await new Promise(resolve=>setImmediate(resolve));}
function setup(){
  let now=0,nextTimer=0,navigation,life,update,progressListener;const timers=new Map(),requests=[],cancelled=[],played=[],seeks=[];
  const player={snapshot:{repeat:'all',playing:false,position:0,duration:180,queue:[],queueIndex:0},
    subscribeLifecycle(fn){life=fn;return()=>{};},subscribe(fn){update=fn;return()=>{};},setNavigationHandler(fn){navigation=fn;},setResumeHandler(){},setRepeat(v){this.snapshot.repeat=v;},retainCurrentTrack(){},syncRoamingQueue(){},
    pause(internal){this.snapshot.playing=false;life?.({type:internal?'pause':'pause-request',track:this.snapshot.track});life?.({type:'pause',track:this.snapshot.track});update?.(this.snapshot);},
    seek(value){seeks.push(value);this.snapshot.position=value;},async play(){this.snapshot.playing=true;life?.({type:'audible',track:this.snapshot.track});update?.(this.snapshot);},
    async playTrack(track,queue){played.push(track.id);this.snapshot={...this.snapshot,track,queue,playing:true,error:undefined};life?.({type:'audible',track});update?.(this.snapshot);},toggle(){},
  };
  const sources={list:async()=>[{id:'fixture',enabled:true,manifest:{capabilities:['search']}}],search:async()=>({items:Array.from({length:12},(_,i)=>song('candidate-'+i)),nextCursor:null}),
    prepareRoaming:(track,id)=>new Promise(resolve=>requests.push({track,id,resolve:()=>resolve({...track,audioUrl:'yzqxy://cached-audio/'+track.id}),report:value=>progressListener?.({requestId:id,...value})})),
    onRoamingProgress:listener=>{progressListener=listener;return()=>{progressListener=undefined;};},cancelRequest:async id=>cancelled.push(id)};
  const env={window:{yzqxy:{sources}},AbortController,DOMException,crypto,performance:{now:()=>now},console,
    setTimeout(fn,ms){const id=++nextTimer;timers.set(id,{fn,at:now+ms});return id;},clearTimeout(id){timers.delete(id);}};
  const deadline={exports:{}};vm.runInNewContext(compile('src/core/sourceDeadline.ts'),{...env,exports:deadline.exports});
  class Ledger{state=engine.createState();async load(){return this.state;}async save(value){this.state=value;}async unseen(tracks){return tracks;}}
  const module={exports:{}};
  vm.runInNewContext(compile('src/core/roaming.ts'),{...env,exports:module.exports,module,require:name=>{
    if(name==='./player')return {player};if(name==='./roamingHistory')return {RoamingHistory};if(name==='./roamingStore')return {RoamingStore:Ledger};if(name==='./roamingEngine')return engine;if(name==='./sourceDeadline')return deadline.exports;
    if(name==='../features/space/state'){const rules=require('../src/features/space/model.cjs');return {rules,readSpace:()=>rules.clean()};}throw Error(name);
  }});
  const roaming=module.exports.roaming;roaming.connect();roaming.setPersonal({liked:[song('seed')],favorites:[],history:[],playlists:[]});
  return {roaming,player,sources,requests,cancelled,played,seeks,async start(){await roaming.start();await flush();assert.equal(requests.length,1,'next preparation starts as soon as first song plays');},async next(){await navigation('next');await flush();},async previous(){await navigation('previous');await flush();},async end(){player.snapshot.playing=false;await navigation('ended');await flush();},async advance(ms){now+=ms;for(const [id,timer]of [...timers])if(timer.at<=now){timers.delete(id);timer.fn();}await flush();}};
}

for(const action of ['poster','next'])test('PC '+action+' preempts a foreground roaming resolution and ignores late A completion',async t=>{
  const run=setup();t.after(()=>run.roaming.stop());const original=run.player.playTrack.bind(run.player);let releaseA,firstId;
  run.player.playTrack=async(song,queue)=>{if(!firstId){firstId=song.id;run.player.snapshot={...run.player.snapshot,track:song,playing:false};await new Promise(resolve=>{releaseA=resolve;});}else await original(song,queue);};
  const starting=run.roaming.start();await flush();assert.equal(run.roaming.advancing,true);
  const candidate=run.roaming.pending.find(song=>song.id!==firstId);assert(candidate);
  const generation=run.roaming.generation;
  if(action==='poster')await run.roaming.playCandidate(candidate);else await run.next();
  assert(run.roaming.generation>generation);assert.equal(run.played.length,1);assert.notEqual(run.player.snapshot.track.id,firstId);assert(run.player.snapshot.playing);
  if(action==='poster')assert.equal(run.player.snapshot.track.id,candidate.id);
  const selected=run.player.snapshot.track.id;releaseA();await starting;await flush();
  assert.equal(run.player.snapshot.track.id,selected);assert.equal(run.roaming.advancing,false);assert.notEqual(run.roaming.snapshot.phase,'failed');
});

test('manual next cancels unfinished preparation and immediately streams that candidate without waiting for download',async t=>{
  const run=setup();t.after(()=>run.roaming.stop());await run.start();const old=run.requests[0];
  await run.next();assert.equal(run.player.snapshot.track.id,old.track.id);assert.equal(run.player.snapshot.track.audioUrl,'');
  assert(run.cancelled.includes(old.id));assert.equal(run.played.length,2);assert.equal(run.requests.length,2,'audible new song prepares its successor');
  const newRequest=run.roaming.activePrepareRequestId;
  old.resolve();await flush();assert.equal(run.player.snapshot.track.audioUrl,'','late cancelled cache cannot replace the streaming selection');
  assert.equal(run.roaming.activePrepareRequestId,newRequest,'old request cleanup cannot clear new progress ownership');
});

test('manual next uses the prepared cache immediately and replay-next keeps its existing path',async t=>{
  const run=setup();t.after(()=>run.roaming.stop());await run.start();const first=run.player.snapshot.track.id,next=run.requests[0].track.id;
  run.requests[0].resolve();await flush();await run.next();
  assert.equal(run.player.snapshot.track.id,next);assert.match(run.player.snapshot.track.audioUrl,/cached-audio/);
  await run.previous();assert.equal(run.player.snapshot.track.id,first);
  await run.next();assert.equal(run.player.snapshot.track.id,next);assert.match(run.player.snapshot.track.audioUrl,/cached-audio/);
});
test('PC preloads immediately but holds ready next song until the first full playback ends',async t=>{
  const run=setup();t.after(()=>run.roaming.stop());await run.start();const first=run.player.snapshot.track.id,next=run.requests[0].track.id;
  run.requests[0].resolve();await flush();assert.equal(run.player.snapshot.track.id,first);assert.equal(run.played.length,1);
  await run.end();assert.equal(run.player.snapshot.track.id,next);assert.match(run.player.snapshot.track.audioUrl,/cached-audio/);assert.equal(run.requests.length,2,'new current song immediately preloads its successor');
});
test('PC replays a completed song while waiting and cuts the replay immediately when next is ready',async t=>{
  const run=setup();t.after(()=>run.roaming.stop());await run.start();const first=run.player.snapshot.track.id;
  await run.end();assert.equal(run.player.snapshot.track.id,first);assert(run.player.snapshot.playing);assert.equal(run.seeks.at(-1),0);
  run.requests[0].resolve();await flush();assert.equal(run.player.snapshot.track.id,run.requests[0].track.id);assert.equal(run.played.length,2,'no second replay completion is required');
});
test('PC enforces one 90-second prefetch budget and ignores a timed-out late success',async t=>{
  const run=setup();t.after(()=>run.roaming.stop());await run.start();const first=run.player.snapshot.track.id,old=run.requests[0];
  await run.end();await run.advance(59999);assert.equal(run.requests.length,1);await run.advance(1);assert.equal(run.requests.length,2);assert(run.cancelled.includes(old.id));
  old.resolve();await flush();assert.equal(run.player.snapshot.track.id,first);
  const second=run.requests[1];await run.advance(29999);assert.equal(run.requests.length,2);await run.advance(1);
  assert(run.cancelled.includes(second.id));assert.match(run.roaming.snapshot.message,/限定时间/);assert.equal(run.player.snapshot.track.id,first);
  second.resolve();await flush();assert.equal(run.player.snapshot.track.id,first);
});
test('PC reports cache, search, resolve, download and verify phases while preparing',async t=>{
  const run=setup();t.after(()=>run.roaming.stop());await run.start();const request=run.requests[0];
  request.report({phase:'cache'});await flush();assert.match(run.roaming.snapshot.message,/检查.*缓存/);
  request.report({phase:'search'});await flush();assert.match(run.roaming.snapshot.message,/查找.*同一录音/);
  request.report({phase:'resolve'});await flush();assert.match(run.roaming.snapshot.message,/解析.*音频/);
  request.report({phase:'download',received:5,total:10});await flush();assert.match(run.roaming.snapshot.message,/50%/);
  request.report({phase:'verify'});await flush();assert.match(run.roaming.snapshot.message,/校验.*缓存/);
});
test('PC keeps a completed next song held during user pause or single-repeat and cancels on stop',async t=>{
  const run=setup();t.after(()=>run.roaming.stop());await run.start();await run.end();run.player.pause(false);run.requests[0].resolve();await flush();const old=run.player.snapshot.track.id;
  assert.equal(run.player.snapshot.track.id,old);run.player.snapshot.repeat='one';await run.player.play();await flush();assert.equal(run.player.snapshot.track.id,old);
  run.player.snapshot.repeat='all';await run.player.play();await flush();assert.notEqual(run.player.snapshot.track.id,old);
  const pending=run.requests.at(-1);run.roaming.stop();await flush();assert(run.cancelled.includes(pending.id));pending.resolve();await flush();assert.equal(run.roaming.snapshot.active,false);
});

test('PC player gives single-repeat priority over roaming navigation on natural end',()=>{
  const source=fs.readFileSync(path.join(root,'src/core/player.ts'),'utf8'),file=ts.createSourceFile('player.ts',source,ts.ScriptTarget.Latest,true);
  let method;const visit=node=>{if(ts.isMethodDeclaration(node)&&node.name?.getText(file)==='next')method=node.getText(file);ts.forEachChild(node,visit);};visit(file);assert(method);
  const exports={};vm.runInNewContext(ts.transpileModule(`export class Subject{state={repeat:'one',queue:[1]};navigations=0;plays=0;position=4;navigation=async()=>{this.navigations++;};seek(value){this.position=value;}async play(){this.plays++;}${method}}`,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports});
  return (async()=>{const player=new exports.Subject();await player.next(true);assert.equal(player.navigations,0);assert.equal(player.plays,1);assert.equal(player.position,0);player.state.repeat='all';await player.next(true);assert.equal(player.navigations,1);})();
});

test('global preload restrictions preserve candidates instead of burning the recommendation pool',async t=>{
  const run=setup();t.after(()=>run.roaming.stop());let calls=0,selected;
  run.sources.prepareRoaming=async track=>{calls++;selected=track;throw Error('ROAMING_PRELOAD_BLOCKED:disabled');};
  await run.roaming.start();await flush();assert.equal(calls,1);assert.equal(run.roaming.learning.seen[engine.identity(selected)],undefined);
  await run.advance(14999);assert.equal(calls,1);await run.advance(1);assert.equal(calls,2);
  assert.match(run.roaming.snapshot.message,/网络权限/);
});

test('foreground search/playback temporarily yields background preload without losing the candidate',async t=>{
  const run=setup();t.after(()=>run.roaming.stop());let calls=0,selected;
  run.sources.prepareRoaming=async track=>{
    calls++;selected=track;
    if(calls===1)throw Error('BACKGROUND_YIELD:用户正在前台搜索或播放');
    return {...track,audioUrl:'yzqxy://cached-audio/yielded'};
  };
  await run.roaming.start();await flush();assert.equal(calls,1);
  assert.equal(run.roaming.learning.seen[engine.identity(selected)],undefined,'yield is not a recording failure');
  assert.match(run.roaming.snapshot.message,/前台.*优先|稍后继续/);
  await run.advance(2999);assert.equal(calls,1);await run.advance(1);assert.equal(calls,2);
  assert.equal(run.roaming.preparedNext?.id,selected.id,'later preload completion is still usable');
});

test('Android production handoff methods satisfy the same timing, pause, repeat and stale-result scenarios',async t=>{
  const fsp=require('node:fs/promises'),os=require('node:os'),{execFile}=require('node:child_process'),{promisify}=require('node:util');
  const folder=await fsp.mkdtemp(path.join(os.tmpdir(),'zenix-roaming-preload-'));t.after(()=>{assert.equal(path.dirname(folder),os.tmpdir());return fsp.rm(folder,{recursive:true,force:true});});
  let jar;const cached=path.join(os.homedir(),'.gradle/caches/modules-2/files-2.1/org.json/json/20250517');
  if(fs.existsSync(cached))for(const item of fs.readdirSync(cached)){const candidate=path.join(cached,item,'json-20250517.jar');if(fs.existsSync(candidate))jar=candidate;}
  if(!jar){jar=path.join(folder,'json.jar');const reply=await fetch('https://repo.maven.apache.org/maven2/org/json/json/20250517/json-20250517.jar');assert(reply.ok);await fsp.writeFile(jar,Buffer.from(await reply.arrayBuffer()));}
  const native=path.join(root,'android/app/src/main/java/com/zenix/musicplayer'),production=fs.readFileSync(path.join(native,'RoamingController.java'),'utf8');
  function method(signature){const begin=production.indexOf(signature);assert(begin>=0,signature);const brace=production.indexOf('{',begin);let depth=1,end=brace+1;for(;depth;end++){if(production[end]==='{')depth++;else if(production[end]==='}')depth--;assert(end<production.length);}return production.slice(begin,end);}
  let fixture=fs.readFileSync(path.join(root,'scripts/fixtures/RoamingPreloadCheck.java'),'utf8');
  for(const [marker,signature]of [['CLEAR_PRELOAD','private void clearPreload()'],['PROMOTE_PREPARED','private boolean promotePrepared(boolean boundary)'],['ENSURE_NEXT','private void ensureNext()'],['NEXT','void next(boolean ended)'],['PLAY','void play(String id)']])fixture=fixture.replace('/* '+marker+' */',method(signature));
  const target=path.join(folder,'RoamingPreloadCheck.java');await fsp.writeFile(target,fixture);
  const javaHome=process.env.JAVA_HOME||'C:/Program Files/Android/Android Studio/jbr',bin=name=>path.join(javaHome,'bin',name+(process.platform==='win32'?'.exe':''));
  await promisify(execFile)(bin('javac'),['-encoding','UTF-8','-cp',jar,'-d',folder,path.join(native,'Json.java'),target],{windowsHide:true,timeout:30000});
  const result=await promisify(execFile)(bin('java'),['-cp',folder+path.delimiter+jar,'com.zenix.musicplayer.RoamingPreloadCheck'],{windowsHide:true,timeout:15000});assert.match(result.stdout,/ROAMING_PRELOAD_ANDROID_PASS/);
});
