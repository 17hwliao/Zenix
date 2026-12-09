// Run with the packaged executable and ELECTRON_RUN_AS_NODE=1. No window or sound is created.
const fs=require('node:fs'),path=require('node:path');
async function main(){
  const [folder,input,output]=process.argv.slice(2),resources=path.join(folder,'resources'),archive=path.join(resources,'app.asar');
  const {analyzeKaraokeReference}=require(path.join(archive,'electron/runtime/karaoke-reference.cjs'));
  const {recognizeKaraokeLyrics}=require(path.join(archive,'electron/runtime/karaoke-lyrics.cjs'));
  const start=Date.now(),controller=new AbortController();
  const lyrics=Array.from({length:33},(_,i)=>({startMs:i*8000,endMs:Math.min(258000,(i+1)*8000),text:'Pitch section '+(i+1)}));
  const reference=await analyzeKaraokeReference({input,lyrics,modelsFolder:path.join(resources,'karaoke-models'),signal:controller.signal});
  if(reference.frames.length<20||reference.durationMs<257000||reference.durationMs>259000)throw Error('Packaged reference runtime failed');
  const analysisMs=Date.now()-start;
  await recognizeKaraokeLyrics({folder:path.join(resources,'karaoke-asr'),requestId:crypto.randomUUID(),language:'ja',prepare:true,signal:controller.signal});
  const report={passed:true,analysisMs,asrPrepared:true,durationMs:reference.durationMs,referenceFrames:reference.frames.length,segments:reference.lines.length,
    source:'existing local Butter-Fly 258s original recording',packagedDependencies:true,physicalMicrophoneTested:false};
  fs.writeFileSync(output,JSON.stringify(report,null,2));console.log('KARAOKE_PACKAGED_RUNTIME_PASS',JSON.stringify(report));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
