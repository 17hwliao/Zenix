const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
function preparation(){
  const effects=[],sent=[];let bind,resolveAsset,releases=0,observer;
  const track={id:'selected',source:'custom'},reference={id:'reference-hash',recordingKey:'recording-key',contentSha256:'a'.repeat(64),profile:'pitch-coverage-v2',lines:[]};
  const state={phase:'connected',memberId:'guest',clockOffsetMs:0,references:{item:reference},room:{roomId:'room',status:'lobby',battle:{},members:[{id:'guest',role:'singer'}],queue:[{id:'item',state:'queued'}]}};
  const transport={state,subscribe(callback){observer=callback;callback(state);return()=>{observer=undefined;};},send(event){sent.push(event);}};
  const mocks={react:{useRef:current=>({current}),useState:value=>[value,()=>{}],useEffect:effect=>effects.push(effect)},
    './round-track':{findKaraokeTrack:async()=>track},'./reference-analysis':{analyzeReference:async()=>reference},'./reference':{recordingKey:async()=>reference.recordingKey},
    './reference-compatibility':{compatibleReference:()=>true},'./lyric-capture':{},'./lyrics-score':{},
    './playback-recording':{bindReferenceRecording:async()=>{bind=true;return new Promise(resolve=>{resolveAsset=()=>resolve({track:{...track,karaokeRecordingToken:'verified-token'},release(){releases++;}});});}},
  };
  const exports={},context={exports,require:name=>{assert(name in mocks,name);return mocks[name];},AbortController,Date,Map,Set};
  const file=path.join(__dirname,'../src/features/karaoke/useRoomReferences.ts');vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,context);
  exports.useRoomReferences(transport,false,[track],[],async()=>null);const cleanup=effects[0]();
  return {sent,cleanup,get binding(){return bind;},get releases(){return releases;},resolve(){resolveAsset();},repeat(){observer?.(state);}};
}
async function settle(condition){for(let i=0;i<30&&!condition();i++)await Promise.resolve();assert(condition());}
test('room does not ACK before local immutable recording is prepared and duplicate snapshots do not restart it',async()=>{
  const run=preparation();await settle(()=>run.binding);run.repeat();
  assert(run.sent.some(event=>event.ready===false));assert(!run.sent.some(event=>event.ready!==false));
  run.resolve();await settle(()=>run.sent.some(event=>event.ready===undefined));
  run.cleanup();assert.equal(run.releases,1);assert.equal(run.sent.at(-1).ready,false,'cleanup revokes the old reference ACK');
});
test('cancelled room preparation releases late assets and cannot ACK a departed room',async()=>{
  const run=preparation();await settle(()=>run.binding);run.cleanup();run.resolve();await settle(()=>run.releases===1);
  assert(!run.sent.some(event=>event.ready===undefined));
});
test('host retry consumes force once and does not force re-analysis after publishing its own reference',async()=>{
  const effects=[],analyzeCalls=[];let observer,published,retryFn;
  const track={id:'host-track',source:'custom'};
  const reference={id:'ref-host-1',recordingKey:'rec-host-1',contentSha256:'b'.repeat(64),profile:'pitch-coverage-v2',lines:[]};
  let state={phase:'connected',memberId:'host',clockOffsetMs:0,references:{},room:{roomId:'room-h',status:'lobby',battle:{},members:[{id:'host',role:'host'}],queue:[{id:'item-1',state:'queued',song:{title:'测试曲'}}]}};
  const transport={
    get state(){return state;},
    subscribe(callback){observer=callback;callback(state);return()=>{observer=undefined;};},
    send(){},
    async publishReference(itemId,ref){
      published=ref;
      state={...state,references:{...state.references,[itemId]:ref}};
      observer?.(state);
    },
  };
  const stateSlots=[];let slotIndex=0;
  const refSlots=[];let refIndex=0;
  const mocks={
    react:{
      useRef:current=>{const idx=refIndex++;if(!(idx in refSlots))refSlots[idx]={current};return refSlots[idx];},
      useState:value=>{
        const idx=slotIndex++;
        if(!(idx in stateSlots))stateSlots[idx]=value;
        return [stateSlots[idx],next=>{stateSlots[idx]=typeof next==='function'?next(stateSlots[idx]):next;}];
      },
      useEffect:effect=>effects.push(effect),
    },
    './round-track':{findKaraokeTrack:async()=>track},
    './reference-analysis':{analyzeReference:async(_track,_mobile,_readLyrics,_signal,progress,force)=>{
      analyzeCalls.push(Boolean(force));
      progress?.('正在本机分离人声并提取音高（2/4 段）',58);
      return reference;
    }},
    './reference':{recordingKey:async()=>reference.recordingKey},
    './reference-compatibility':{compatibleReference:()=>true},
    './lyric-capture':{},'./lyrics-score':{},
    './playback-recording':{bindReferenceRecording:async()=>({track:{...track,karaokeRecordingToken:'tok-1'},release(){}})},
  };
  const exports={},context={exports,require:name=>{assert(name in mocks,name);return mocks[name];},AbortController,Date,Map,Set};
  const file=path.join(__dirname,'../src/features/karaoke/useRoomReferences.ts');
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,context);
  const render=()=>{slotIndex=0;refIndex=0;effects.length=0;return exports.useRoomReferences(transport,true,[track],[],async()=>null);};
  // Initial mount in room-h (force = false)
  let hook=render();
  let cleanup=effects[0]();
  await settle(()=>Boolean(published)&&analyzeCalls.length>=2);
  assert.deepEqual(analyzeCalls,[false,false]);
  // Retry inside the same room-h: re-runs effect, must preserve force=true once and reuse cache on self-published bind.
  analyzeCalls.length=0;
  published=undefined;
  state={...state,references:{}};
  hook.retry();
  cleanup();
  hook=render();
  cleanup=effects[0]();
  await settle(()=>Boolean(published)&&analyzeCalls.length>=2);
  assert.deepEqual(analyzeCalls,[true,false],'host consumes retry force once and reuses cache when binding its own published reference');
  // Switching to a new room after a pending retry must clear forceRetry so the new room starts from cache.
  hook.retry();
  published=undefined;
  state={phase:'connected',memberId:'host',clockOffsetMs:0,references:{},room:{roomId:'room-h-2',status:'lobby',battle:{},members:[{id:'host',role:'host'}],queue:[{id:'item-2',state:'queued',song:{title:'新房歌曲'}}]}};
  observer?.(state);
  await settle(()=>Boolean(published)&&analyzeCalls.length>=4);
  assert.deepEqual(analyzeCalls,[true,false,false,false],'room switch clears pending retry force flag');
  cleanup();
});
test('android karaoke settings normalize and persist analysis modes cleanly',async()=>{
  const store=new Map(),events=[];
  const exports={},context={
    exports,
    require:name=>{assert.equal(name,'react');return {useEffect(){},useState:fn=>[typeof fn==='function'?fn():fn,()=>{}]};},
    localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,String(v))},
    window:{dispatchEvent:e=>events.push(e),addEventListener(){},removeEventListener(){}},
    CustomEvent:class{constructor(type,init){this.type=type;this.detail=init?.detail;}},
  };
  const file=path.join(__dirname,'../src/features/karaoke/mobile-settings.ts');
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,context);
  assert.equal(exports.readAndroidKaraokeSettings().analysisMode,'fast');
  assert.equal(exports.writeAndroidKaraokeSettings({analysisMode:'powersave'}).analysisMode,'powersave');
  assert.equal(exports.readAndroidKaraokeSettings().analysisMode,'powersave');
  assert.equal(exports.normalizeAndroidKaraokeMode('invalid-mode'),'fast');
  assert.equal(events.length,1);
});
