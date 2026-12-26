const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {SourceManager,SOURCE_PREPARE_STAGES}=require('../electron/sources.cjs');
const {runWithDeadline}=require('../electron/runtime/operation-deadline.cjs');
const {SourceHealthLedger,ROAMING_RACE_POLICY}=require('../electron/runtime/roaming-race.cjs');

const track={id:'source:first:track',source:'custom',providerId:'first',remoteId:'recording-1',title:'Same Song',artist:'Same Artist',album:'',duration:180,path:'',audioUrl:''};
const fallback={...track,id:'source:fallback:track',providerId:'fallback',remoteId:'recording-1'};

function record(id,capabilities){return {
  id,kind:'zenix',enabled:true,manifest:{name:id,capabilities,qualities:['high'],network:{apiHosts:['example.com'],mediaHosts:['media.example.com'],artworkHosts:[]}},
};}

test('a stalled source resolve yields to the fallback source while phases remain observable',async()=>{
  const manager=Object.create(SourceManager.prototype);
  Object.assign(manager,{
    records:[record('first',['resolvePlayback']),record('fallback',['search','resolvePlayback'])],
    sessions:new Map(),
    sourceHealth:new SourceHealthLedger(ROAMING_RACE_POLICY),
    networkPreferences:{require(){}},
    record(id){const value=this.records.find(item=>item.id===id);if(!value)throw Error('missing source');return value;},
    async search(id){return {items:[fallback],nextCursor:null};},
    async resolve(candidate,_quality,_cacheAsId,_skipCache,signal){
      if(candidate.providerId==='first')return new Promise((_,reject)=>{
        signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
      });
      this.sessions.set('fallback-token',{id:'fallback',url:'https://media.example.com/audio',headers:{}});
      const playbackRecording={id:candidate.id,source:'custom',providerId:candidate.providerId,remoteId:candidate.remoteId,title:candidate.title,artist:candidate.artist,album:candidate.album,duration:candidate.duration};
      this.sessions.get('fallback-token').recording=playbackRecording;
      return {audioUrl:'yzqxy://stream/fallback-token',playbackRecording};
    },
  });
  const cached=new Map(),aliases=new Map();
  manager.audioCache={
    readOnly:false,
    async find(id){const key=aliases.get(id)||id,item=cached.get(key);return item?{...item,recording:item.recording}:null;},
    async prepare(id,_quality,_fetch,_signal,_progress,recording){
      cached.set(id,{key:id,recording,path:`memory:${id}`,contentType:'audio/mpeg'});
    },
    async byKey(key){return key.startsWith('roaming-race:')?{path:`memory:${key}`,contentType:'audio/mpeg'}:null;},
    async link(id,_quality,key){aliases.set(id,key);},
    async discard(id){cached.delete(id);},
  };
  manager.audioCache.findRecording=async()=>null;
  const phases=[];
  const original={...SOURCE_PREPARE_STAGES};
  Object.assign(SOURCE_PREPARE_STAGES,{search:30,resolve:25});
  try{
    const value=await manager.prepareOffline(track,'high',new AbortController().signal,undefined,(phase,detail)=>phases.push({phase,...detail}));
    assert.match(aliases.get(track.id)||'',/^roaming-race:/);
    assert.deepEqual(phases.map(item=>item.phase),['resolve','search','resolve','download','verify']);
    assert.equal(phases[3].source,'fallback');
    assert(value);
  }finally{Object.assign(SOURCE_PREPARE_STAGES,original);}
});

test('operation deadlines reject with redacted stage labels and preserve parent cancellation',async()=>{
  await assert.rejects(runWithDeadline(new AbortController().signal,15,'音频解析',()=>new Promise(()=>{})),/音频解析超时/);
  const parent=new AbortController(),pending=runWithDeadline(parent.signal,1000,'音频下载',()=>new Promise(()=>{}));
  parent.abort(new Error('用户取消'));
  await assert.rejects(pending,/用户取消/);
});

test('a foreground source request immediately yields the running background preload',async()=>{
  const manager=Object.create(SourceManager.prototype);
  manager.requests=new Map();
  let backgroundAbort;
  const background=manager.request('renderer',randomUUID(),signal=>new Promise((_,reject)=>{
    backgroundAbort=signal;
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
  }),true,{priority:'background'});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(backgroundAbort.zenixPriority,'background');
  const value=await manager.request('renderer',randomUUID(),async()=> 'foreground ready',true);
  assert.equal(value,'foreground ready');
  await assert.rejects(background,/BACKGROUND_YIELD:/);
  assert.equal(manager.requests.size,0);
});

test('production roaming IPC uses returned quality and rejects legacy short cache before retrying preparation',async t=>{
  const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),ts=require('typescript'),vm=require('node:vm');
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'zenix-roaming-ipc-'));t.after(()=>fs.rm(folder,{recursive:true,force:true}));
  const short=path.join(folder,'preview.wav');await fs.writeFile(short,require('./fixtures/DurationWave.cjs')(11.28));
  const code=await fs.readFile(path.resolve(__dirname,'../electron/main.cjs'),'utf8'),ast=ts.createSourceFile('main.cjs',code,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);let handler;
  function visit(node){if(ts.isCallExpression(node)&&node.arguments[0]?.text==='sources:roaming-prepare')handler=node.arguments[1].getText(ast);ts.forEachChild(node,visit);}visit(ast);assert(handler);
  for(const legacyPreview of [false,true]){
    const calls=[],discarded=[],signal=new AbortController().signal;
    const sourceManager={
      request:(_sender,_id,run)=>run(signal),networkPreferences:{require(){}},
      cachedBest:async()=>legacyPreview?{audioUrl:'yzqxy://cached-audio/'+'a'.repeat(64),playbackQuality:'high'}:null,
      prepareOffline:async(_track,quality)=>{calls.push(['prepare',quality]);return {quality:'standard'};},
      cached:async(_track,quality)=>{calls.push(['cached',quality]);assert.equal(quality,'standard');return {audioUrl:'yzqxy://cached-audio/'+'b'.repeat(64)};},
    };
    const audioCache={enabled:true,clearing:false,readOnly:false,byKey:async()=>({path:short}),discard:async(id,quality)=>discarded.push([id,quality])};
    const run=vm.runInNewContext('('+handler+')',{sourceManager,audioCache,require:()=>require('../electron/runtime/audio-probe.cjs')});
    const result=await run({sender:{id:1,isDestroyed:()=>false,send(){}}},{id:'song',duration:180},'request');
    assert.equal(result.playbackQuality,'standard');assert.deepEqual(calls,[['prepare','high'],['cached','standard']]);
    assert.deepEqual(discarded,legacyPreview?[['song','high']]:[]);
  }
});
