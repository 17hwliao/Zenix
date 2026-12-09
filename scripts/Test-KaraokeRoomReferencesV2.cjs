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
