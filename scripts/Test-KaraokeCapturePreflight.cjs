const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
require.extensions['.ts']=(module,file)=>module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file);
const {captureProbe,detectProbeEcho}=require('../src/features/karaoke/capture-preflight.ts');
const {checkCaptureLoop}=require('../src/features/karaoke/capture-preflight.ts');
test('strong playback leakage at known 100/250 ms is identified with the correct delay direction',()=>{
  const probe=captureProbe();
  for(const delay of [100,250]){
    const recorded=new Float32Array(16000),offset=delay*16;for(let i=0;i<probe.length;i++)recorded[offset+i]=probe[i]*.5;
    const result=detectProbeEcho(probe,recorded);assert(result.similarity>.9);assert(Math.abs(result.delayMs-delay)<1);
  }
});

test('preflight requires actual PCM delivery and cleans graph after a missing capture',async()=>{
  const previousNode=globalThis.AudioWorkletNode,previousDocument=globalThis.document;
  globalThis.document={baseURI:'http://localhost/'};
  let node,delivered=false,disconnected=0;
  globalThis.AudioWorkletNode=class{port={onmessage:null};constructor(){node=this;}connect(){return this;}disconnect(){disconnected++;}};
  const context=()=>({currentTime:0,destination:{},audioWorklet:{addModule:async()=>{}},createGain:()=>({gain:{value:0},connect(){return this;},disconnect(){}}),
    createBuffer:()=>({copyToChannel(){}}),createBufferSource:()=>({connect(){},disconnect(){},stop(){},start(){if(delivered)for(let i=0;i<16;i++)node.port.onmessage({data:{start:i*.064,rate:16000,samples:new Float32Array(1024)}});}})});
  const source={connect(){},disconnect(){disconnected++;}};
  try{
    assert.equal(await checkCaptureLoop(context(),source,new AbortController().signal),false,'no worklet messages cannot pass as silence');
    delivered=true;assert.equal(await checkCaptureLoop(context(),source,new AbortController().signal),true,'captured silence can pass isolation preflight');
    assert.equal(disconnected,4,'both worklet and source disconnected after each attempt');
  }finally{globalThis.AudioWorkletNode=previousNode;globalThis.document=previousDocument;}
});
test('silence and an independent singing tone do not count as playback leakage',()=>{
  const probe=captureProbe();assert.equal(detectProbeEcho(probe,new Float32Array(16000)).similarity,0);
  const tone=Float32Array.from({length:16000},(_,i)=>.3*Math.sin(2*Math.PI*440*i/16000));
  assert(detectProbeEcho(probe,tone).similarity<.55);
});
