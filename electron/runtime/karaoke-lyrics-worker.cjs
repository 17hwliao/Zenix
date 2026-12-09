const {parentPort,workerData}=require('node:worker_threads');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const sherpa=require('sherpa-onnx-node');
function recognize({folder,pcmBase64,language,prepare=false}){
  const manifest=Object.fromEntries(fs.readFileSync(path.join(folder,'sha256.properties'),'utf8').trim().split(/\r?\n/).filter(line=>!line.startsWith('#')).map(line=>line.split('=')));
  for(const name of ['tiny-encoder.int8.onnx','tiny-decoder.int8.onnx','tiny-tokens.txt']){
    const bytes=fs.readFileSync(path.join(folder,name));
    if(crypto.createHash('sha256').update(bytes).digest('hex')!==manifest[name])throw Error('唱词识别模型校验失败');}
  const recognizer=new sherpa.OfflineRecognizer({featConfig:{sampleRate:16000,featureDim:80},modelConfig:{
    whisper:{encoder:path.join(folder,'tiny-encoder.int8.onnx'),decoder:path.join(folder,'tiny-decoder.int8.onnx'),language,task:'transcribe'},
    tokens:path.join(folder,'tiny-tokens.txt'),numThreads:2,provider:'cpu',debug:0}});
  if(prepare)return {text:'',available:true};
  const bytes=Buffer.from(pcmBase64,'base64'),samples=new Float32Array(bytes.length/2);
  for(let i=0;i<samples.length;i++)samples[i]=bytes.readInt16LE(i*2)/32768;
  const stream=recognizer.createStream();stream.acceptWaveform({samples,sampleRate:16000});recognizer.decode(stream);
  const result=recognizer.getResult(stream);return {text:result.text};
}
if(parentPort){try{parentPort.postMessage({result:recognize(workerData)});}catch(error){parentPort.postMessage({error:error.message});}}
if(process.send)process.once('message',data=>{try{process.send({result:recognize(data)});}catch(error){process.send({error:error.message});}});
module.exports={recognize};
