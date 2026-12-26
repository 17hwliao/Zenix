const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const adapter=require('../../src/features/karaoke/adapter.ts');
const score=require('../../src/features/karaoke/solo-score.ts');
const contracts=require('../../src/features/karaoke/contracts.ts');

const original={id:'original',source:'custom',providerId:'fixture',remoteId:'original',title:'Fixture',artist:'Singer',duration:2,path:'',audioUrl:''};
const backing={...original,id:'backing',remoteId:'backing'};
const descriptor={recordingId:'original',durationMs:2000,pitchTrack:{schema:1,source:'manual',lines:[{index:0,text:'one line',startMs:0,endMs:1000,notes:[{startMs:0,endMs:1000,midi:69}]}]}};

// Exercise the production hook with controlled React state, playback clock and
// a synthetic A4 microphone. DSP and scoring are the production implementations.
function session({accompaniment,microphone=true,otherAudioPlaying=false,naturalEnd=false}={}){
  const cells=[],effects=[],timers=new Map(),played=[],exact=[],bindings=[],released=[];let cursor=0,clock=0,playing=false,samples=0,ended=false,audioEvents;
  const changed=(a,b)=>!a||!b||a.length!==b.length||a.some((value,index)=>value!==b[index]);
  const react={
    useState(initial){const index=cursor++;cells[index]??={value:typeof initial==='function'?initial():initial};return[cells[index].value,next=>{cells[index].value=typeof next==='function'?next(cells[index].value):next;}];},
    useRef(initial){const index=cursor++;return cells[index]??=( {current:initial} );},
    useCallback(callback,deps){const index=cursor++;if(changed(cells[index]?.deps,deps))cells[index]={deps,value:callback};return cells[index].value;},
    useEffect(effect,deps){const index=cursor++;if(changed(cells[index]?.deps,deps))effects.push(()=>{cells[index]?.cleanup?.();cells[index]={deps,cleanup:effect()};});},
  };
  const track=Object.assign(new EventTarget(),{stop(){}});
  const stream={getTracks:()=>[track],getAudioTracks:()=>[track]};
  class Context{
    sampleRate=48000;state='running';
    createMediaStreamSource(){return {connect(){},disconnect(){}};}
    createAnalyser(){return {fftSize:4096,connect(){},disconnect(){},getFloatTimeDomainData(array){samples++;for(let i=0;i<array.length;i++)array[i]=.3*Math.sin(2*Math.PI*440*i/48000);}};}
    async resume(){} async close(){this.state='closed';}
  }
  const mocks={
    react,
    './contracts':contracts,
    './solo-score':score,
    './capture-analysis':require('../../src/features/karaoke/capture-analysis.ts'),
    './lyric-capture':{openLyricCapture:async()=>{throw Error('Pitch-only session must not start lyric capture');},prepareLyrics:async()=>{throw Error('Pitch-only session must not start ASR');}},
    './lyrics-score':require('../../src/features/karaoke/lyrics-score.ts'),
    './capture-preflight':{checkCaptureLoop:async()=>true},
    './playback-recording':{bindReferenceRecording:async(track,_mobile,reference)=>{bindings.push({track,reference});let closed=false;return {track,release(){if(!closed){closed=true;released.push(track.id);}}};}},
    './adapter':{...adapter,resolveKaraokeTrack:async()=>({ok:false,error:{message:'No embedded reference'}})},
    './solo-history':{practiceRecord:(_song,result)=>({result}),savePractice:async()=>{}},
    './microphone-permission':{requestKaraokeMicrophonePermission:async()=>{if(!microphone)throw new DOMException('denied','NotAllowedError');}},
    './voice-lock':{setKaraokeVoiceLock(){}},
    './solo-audio':{prepareSoloAudio:async(selected,_mobile,_signal,events,_position,strict)=>{audioEvents=events;exact.push(strict);return{async play(){played.push(selected.id);playing=true;},async pause(){playing=false;},position:()=>({ms:naturalEnd?Math.min(clock,1000):clock,playing}),dispose(){playing=false;}};}},
  };
  const exports={};let nextTimer=0;
  const context={exports,require:name=>{assert(name in mocks,'Unexpected hook dependency: '+name);return mocks[name];},
    window:new EventTarget(),document:Object.assign(new EventTarget(),{hidden:false}),navigator:{mediaDevices:{getUserMedia:async()=>stream}},
    AudioContext:Context,AbortController,DOMException,Float32Array,performance:{now:()=>clock},console,
    setInterval:callback=>{timers.set(++nextTimer,callback);return nextTimer;},clearInterval:id=>timers.delete(id),setTimeout,clearTimeout,
  };
  const source=fs.readFileSync(path.join(__dirname,'../../src/features/karaoke/useKaraokeSession.ts'),'utf8');
  vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,context);
  const render=()=>{cursor=0;const value=exports.useKaraokeSession({track:original,accompaniment,mobile:false,readLyrics:async()=>null,otherAudioPlaying});while(effects.length)effects.shift()();return value;};
  render();
  return {render,played,exact,bindings,released,get samples(){return samples;},tick(to){for(;clock<=to;clock+=50){if(naturalEnd&&clock>=1000&&!ended){ended=true;playing=false;audioEvents.ended(1000);}for(const callback of [...timers.values()])callback();}},close(){for(const cell of cells)cell?.cleanup?.();}};
}

async function settleCapture(run){
  for(let i=0;i<12&&!run.render().microphoneGranted;i++)await Promise.resolve();
  assert.equal(run.render().microphoneGranted,true,'asynchronous desktop microphone is connected before advancing the test clock');
}

test('natural song end drains the microphone analysis window before finalizing the last phrase',async()=>{
  const run=session({naturalEnd:true});
  try{run.render().applyPitchReference(descriptor,'confirmed');await run.render().start(true);run.tick(1500);
    assert.equal(run.render().status,'complete');assert(run.render().result?.full);assert(run.render().result.pitch>=95);
  }finally{run.close();}
});

test('generated reference digest is bound before original playback and released on finish',async()=>{
  const run=session();
  try{
    const reference=await require('../../src/features/karaoke/reference.ts').createReference(original,descriptor,{contentSha256:'a'.repeat(64)});
    run.render().applyPitchReference({...descriptor,reference},'generated');await run.render().start(true);
    assert.equal(run.bindings.length,1);assert.equal(run.bindings[0].reference.contentSha256,reference.contentSha256);
    run.tick(1300);run.render().finish();assert(run.render().result?.full);assert.deepEqual(run.released,['original']);
  }finally{run.close();}
});

for(const mode of ['original-only','original-with-backing','instrumental']){
  test(`production solo session scores ${mode} with the same A4 reference`,async()=>{
    const run=session({accompaniment:mode==='original-only'?undefined:backing});
    try{
      assert.equal(run.render().applyPitchReference(descriptor,'confirmed'),true);
      if(mode==='original-with-backing')await run.render().changeVocalMode('original');
      await run.render().start(true);assert.equal(run.render().status,'singing');
      await settleCapture(run);
      run.tick(1300);const before=run.render();before.finish();const ended=run.render(),result=ended.result;
      assert(result&&result.full,'A complete scored line is produced: '+JSON.stringify({samples:run.samples,status:ended.status,error:ended.error,latestLine:before.latestLine,frames:before.pitchTrail.length,reference:before.descriptor?.pitchTrack?.lines.length}));assert(result.pitch>=95,'Synthetic A4 matches the A4 reference');
      assert(run.samples>0);assert.equal(run.played[0],mode==='instrumental'?'backing':'original');
      assert.deepEqual(run.exact,[true],'scored original playback cannot substitute a different recording');
    }finally{run.close();}
  });
}

test('switching from original to accompaniment preserves the active scoring timeline',async()=>{
  const run=session({accompaniment:backing});
  try{
    run.render().applyPitchReference(descriptor,'confirmed');await run.render().changeVocalMode('original');
    await run.render().start(true);await settleCapture(run);run.tick(400);await run.render().changeVocalMode('instrumental');run.tick(1300);
    run.render().finish();assert(run.render().result?.full);assert.deepEqual(run.played,['original','backing']);
  }finally{run.close();}
});

for(const missing of ['reference','microphone','isolated-playback']){
  test(`original playback does not fabricate a score without ${missing}`,async()=>{
    const run=session({microphone:missing!=='microphone',otherAudioPlaying:missing==='isolated-playback'});
    try{
      if(missing!=='reference')run.render().applyPitchReference(descriptor,'confirmed');
      await run.render().start(true);assert.equal(run.render().status,'singing');
      run.tick(1300);run.render().finish();assert.equal(run.render().result,null);assert.equal(run.samples,0);
    }finally{run.close();}
  });
}
