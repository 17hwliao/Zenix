const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
require.extensions['.ts']=(module,file)=>module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file);
test('PC round preparation requires the selected recording and cannot fall back to another song version',async()=>{
  const effects=[],calls=[];
  const track={id:'version-1',source:'custom',providerId:'fixture',remoteId:'1',audioUrl:'',path:'',duration:1};
  const react={useRef:current=>({current}),useState:value=>[value,()=>{}],useCallback:callback=>callback,useEffect:effect=>effects.push(effect)};
  const mocks={react,'./contracts':require('../src/features/karaoke/contracts.ts'),
    '../../mobile/native':{},'./adapter':{resolveKaraokeTrack:async()=>({ok:false}),releaseKaraokeCapture(){}},
    './round-track':{findKaraokeTrack:async()=>track},'./solo-score':{},'./reference':{},'./capture-analysis':{},'./lyric-capture':{},'./lyrics-score':{},'./capture-preflight':{},
    './microphone-permission':{},'../../core/sourcePlayback':{resolveOriginalTrack:async(...args)=>{calls.push(args);return {...track,audioUrl:'yzqxy://cached-audio/fixture'};}},
  };
  const exports={},context={exports,require:name=>{assert(name in mocks,name);return mocks[name];},document:Object.assign(new EventTarget(),{hidden:false}),navigator:{mediaDevices:new EventTarget()},
    AbortController,Date,performance,setInterval:()=>0,clearInterval(){},console};
  const file=path.join(__dirname,'../src/features/karaoke/useKaraokeRound.ts');
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,context);
  exports.useKaraokeRound({mobile:false,viewerMemberId:'singer',tracks:[track],sources:[],readLyrics:async()=>null,submit(){},clockOffsetMs:0,closed:false,
    room:{roomId:'test',currentItemId:'song',status:'singing',members:[{id:'singer',role:'singer',side:'blue'}],queue:[{id:'song',singerIds:['singer']}],battle:{revision:1,startedAtMs:Date.now(),pausedTotalMs:0}}});
  for(const effect of effects)effect();
  for(let i=0;i<20&&!calls.length;i++)await Promise.resolve();
  assert.equal(calls.length,1);assert.equal(calls[0][5],true,'exactRecording cannot be omitted on PC PK');
});
