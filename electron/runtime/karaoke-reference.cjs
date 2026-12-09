const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {Worker}=require('node:worker_threads');
const {childCommand}=require('./karaoke-separation.cjs');
/** Main process owns source paths and cancellation. Renderer supplies only an existing library/source identity. */
async function analyzeKaraokeReference({input,lyrics,modelsFolder,signal,ffmpeg}){
  signal.throwIfAborted();
  const stat=await fs.stat(input);if(!stat.isFile()||stat.size>200*1024*1024)throw Error('音高分析需要 200 MiB 以内的完整录音');
  const stage=await fs.mkdtemp(path.join(os.tmpdir(),'zenix-pitch-v2-'));
  try{
    const staged=path.join(stage,'recording.bin');await fs.copyFile(input,staged);signal.throwIfAborted();
    const digest=crypto.createHash('sha256');
    const file=await fs.open(staged);try{for await(const chunk of file.createReadStream()){signal.throwIfAborted();digest.update(chunk);}}finally{await file.close();}
    const contentSha256=digest.digest('hex');
    const pcm=path.join(stage,'audio.pcm');
    const binary=ffmpeg??require('ffmpeg-static').replace(/app\.asar([\\/])/,'app.asar.unpacked$1');
    const result=await childCommand(binary,['-nostdin','-v','error','-threads','2','-i',staged,'-t','1201','-f','s16le','-ac','2','-ar','44100','-y',pcm],
      {cwd:stage,signal,timeoutMs:180000,killTree:true});
    signal.throwIfAborted();if(result.code!==0)throw Error('无法解码当前录音，请检查音频格式');
    const decoded=await fs.stat(pcm);if(decoded.size<44100*4/2||decoded.size>1200*44100*4)throw Error('音高分析支持 20 分钟以内的完整录音');
    return await new Promise((resolve,reject)=>{
      const worker=new Worker(path.join(__dirname,'karaoke-reference-worker.cjs'),{workerData:{pcm,modelsFolder,lyrics,contentSha256}});
      const abort=()=>{void worker.terminate().then(()=>reject(signal.reason));};
      signal.addEventListener('abort',abort,{once:true});
      const cleanup=()=>signal.removeEventListener('abort',abort);
      worker.on('message',message=>{if(message.result){cleanup();resolve(message.result);}else if(message.error){cleanup();reject(Error(message.error));}});
      worker.on('error',error=>{cleanup();reject(error);});
      worker.on('exit',code=>{cleanup();if(code!==0&&!signal.aborted)reject(Error('音高分析工作进程已停止'));});
      if(signal.aborted)abort();
    });
  }finally{
    if(path.dirname(path.resolve(stage))!==path.resolve(os.tmpdir())||!path.basename(stage).startsWith('zenix-pitch-v2-'))throw Error('音高分析临时目录越界');
    await fs.rm(stage,{recursive:true,force:true});
  }
}
module.exports={analyzeKaraokeReference};
