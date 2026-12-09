const path=require('node:path');
const {fork}=require('node:child_process');
async function recognizeKaraokeLyrics({folder,requestId,pcmBase64,language,signal,prepare=false}){
  signal.throwIfAborted();
  if(!/^[a-f0-9-]{36}$/i.test(requestId)||!['zh','ja','en'].includes(language)||!prepare&&(typeof pcmBase64!=='string'||
    pcmBase64.length>900000||!/^[A-Za-z0-9+/]+={0,2}$/.test(pcmBase64)))throw Error('唱词识别请求无效');
  if(!prepare){
    const bytes=Buffer.from(pcmBase64,'base64');if(bytes.length<3200||bytes.length>640000||bytes.length%2)throw Error('唱词录音长度无效');
    let energy=0;for(let i=0;i<bytes.length;i+=2)energy+=(bytes.readInt16LE(i)/32768)**2;
    if(Math.sqrt(energy/(bytes.length/2))<.008)return {text:''};
  }
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const worker=fork(path.join(__dirname,'karaoke-lyrics-worker.cjs'),[],{windowsHide:true,execArgv:[],env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},stdio:['ignore','ignore','ignore','ipc'],serialization:'advanced'});
    const abort=()=>{worker.kill();reject(signal.reason);};
    const timeout=setTimeout(()=>{worker.kill();reject(Error('唱词识别超时，本句未评估'));},30000);
    const cleanup=()=>{clearTimeout(timeout);signal.removeEventListener('abort',abort);};
    worker.on('message',message=>{cleanup();worker.kill();if(message.result&&typeof message.result.text==='string'&&message.result.text.length<=2000)resolve(message.result);else reject(Error(message.error||'唱词识别没有返回结果'));});
    worker.on('error',error=>{cleanup();reject(error);});
    worker.on('exit',code=>{cleanup();if(code!==0&&!signal.aborted)reject(Error('唱词识别进程已停止'));});
    signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();
    else worker.send({folder,pcmBase64,language,prepare});
  });
}
module.exports={recognizeKaraokeLyrics};
