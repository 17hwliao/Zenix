const {parentPort,workerData}=require('node:worker_threads');
const fs=require('node:fs'),crypto=require('node:crypto');
const ort=require('onnxruntime-node');
const FFT=4096,HOP=1024,CHUNK=512*HOP,RATE=44100;
const models={
  'vocals.fp16.onnx':'24cef84aedcd1fe87c0b743ef3370ad34dc1fabf6c9014d6128a75a538c7b668',
  'accompaniment.fp16.onnx':'d14cea55793cc531a5875f5f4da08207d1c5ab9292e8e0099a104eecb014fcc0',
  'swift-f0-v0.1.1.onnx':'fa91bb45512b90339cf4b00a599ba8fe3a253c46419fcfe6b46df77a8a8336a5',
};
function fft(re,im,inverse=false){
  const n=re.length;
  for(let i=1,j=0;i<n;i++){let bit=n>>1;for(;j&bit;bit>>=1)j^=bit;j^=bit;
    if(i<j){[re[i],re[j]]=[re[j],re[i]];[im[i],im[j]]=[im[j],im[i]];}}
  for(let length=2;length<=n;length<<=1){const angle=(inverse?2:-2)*Math.PI/length,wr=Math.cos(angle),wi=Math.sin(angle);
    for(let start=0;start<n;start+=length){let ar=1,ai=0;
      for(let j=0;j<length/2;j++){const a=start+j,b=a+length/2,br=re[b]*ar-im[b]*ai,bi=re[b]*ai+im[b]*ar;
        re[b]=re[a]-br;im[b]=im[a]-bi;re[a]+=br;im[a]+=bi;const next=ar*wr-ai*wi;ai=ar*wi+ai*wr;ar=next;}}}
  if(inverse)for(let i=0;i<n;i++){re[i]/=n;im[i]/=n;}
}
function pitch(audio,center,rate=8000){
  const half=256,min=Math.max(2,Math.floor(rate/1100)),max=Math.min(half-1,Math.floor(rate/65));
  if(center<half||center+half+max>=audio.length)return;
  let energy=0;for(let j=center-half;j<center+half;j++)energy+=audio[j]**2;energy=Math.sqrt(energy/(half*2));
  if(energy<.006)return;
  const d=new Float64Array(max+1);let running=0,best=-1;
  for(let lag=1;lag<=max;lag++){let sum=0;for(let j=center-half;j<center+half;j++)sum+=(audio[j]-audio[j+lag])**2;
    running+=sum;d[lag]=running>0?sum*lag/running:1;}
  for(let lag=min;lag<max;lag++)if(d[lag]<.15){while(lag+1<max&&d[lag+1]<d[lag])lag++;best=lag;break;}
  if(best<0)return;
  const before=d[Math.max(1,best-1)],at=d[best],after=d[Math.min(max,best+1)],denominator=before-2*at+after;
  const offset=Math.abs(denominator)>1e-12?.5*(before-after)/denominator:0;
  const hz=rate/(best+Math.max(-.5,Math.min(.5,offset)));
  return [69+12*Math.log2(hz/440),Math.max(0,Math.min(1,1-at))];
}
async function separate(audio,count,vocals,backing){
  const bins=FFT/2+1,real=[],imag=[],magnitude=new Float32Array(2*512*1024);
  const re=new Float32Array(FFT),im=new Float32Array(FFT),window=Float32Array.from({length:FFT},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/FFT));
  for(let ch=0;ch<2;ch++)for(let f=0;f<512;f++){
    im.fill(0);for(let i=0;i<FFT;i++)re[i]=audio[ch][f*HOP+i]*window[i];fft(re,im);
    const row=ch*512+f;real.push(re.slice(0,bins));imag.push(im.slice(0,bins));
    for(let b=0;b<1024;b++)magnitude[row*1024+b]=Math.hypot(re[b],im[b]);}
  const input=new ort.Tensor('float32',magnitude,[2,1,512,1024]);
  const vr=await vocals.run({[vocals.inputNames[0]]:input});
  const ar=await backing.run({[backing.inputNames[0]]:input});
  const voice=vr[vocals.outputNames[0]].data,accompaniment=ar[backing.outputNames[0]].data;
  const mono=new Float32Array(count+FFT),norm=new Float32Array(count+FFT);
  for(let ch=0;ch<2;ch++)for(let f=0;f<512;f++){
    const row=ch*512+f;re.fill(0);im.fill(0);
    for(let b=0;b<1024;b++){const at=row*1024+b,v=voice[at],a=accompaniment[at],mask=(v*v+1e-10/2)/(v*v+a*a+1e-10);
      re[b]=real[row][b]*mask;im[b]=imag[row][b]*mask;if(b>0){re[FFT-b]=re[b];im[FFT-b]=-im[b];}}
    fft(re,im,true);
    for(let i=0;i<FFT;i++){const at=f*HOP+i;if(at>=mono.length)break;mono[at]+=re[i]*window[i]*.5;norm[at]+=window[i]**2*.5;}}
  return Float32Array.from({length:count},(_,i)=>norm[i+FFT/2]>1e-6?mono[i+FFT/2]/norm[i+FFT/2]:0);
}
function makeLines(lyrics,frames,durationMs){
  return lyrics.flatMap((line,index)=>{
    const notes=[];let note;
    for(const [time,midi] of frames){if(time<line.startMs)continue;if(time>=line.endMs)break;
      if(note&&time-note.endMs<=40&&Math.abs(midi-note.midi)<.7)note.endMs=Math.min(durationMs,line.endMs,time+20);
      else{note={startMs:time,endMs:Math.min(durationMs,line.endMs,time+20),midi:Math.round(midi)};notes.push(note);}}
    return notes.length?[{index,startMs:line.startMs,endMs:Math.min(durationMs,line.endMs),text:line.text,notes}]:[];});
}
async function run({pcm,modelsFolder,lyrics,contentSha256}){
  const path=require('node:path');
  for(const [name,hash] of Object.entries(models)){
    const model=fs.readFileSync(path.join(modelsFolder,name));
    if(crypto.createHash('sha256').update(model).digest('hex')!==hash)throw Error('音高分析模型校验失败');}
  const options={intraOpNumThreads:2,executionProviders:['cpu']};
  const vocals=await ort.InferenceSession.create(path.join(modelsFolder,'vocals.fp16.onnx'),options);
  const backing=await ort.InferenceSession.create(path.join(modelsFolder,'accompaniment.fp16.onnx'),options);
  const pitchModel=await ort.InferenceSession.create(path.join(modelsFolder,'swift-f0-v0.1.1.onnx'),options);
  const total=Math.floor(fs.statSync(pcm).size/4),durationMs=Math.round(total*1000/RATE),frames=[];
  const file=fs.openSync(pcm,'r');
  try{
    for(let offset=0;offset<total;offset+=CHUNK){
      const count=Math.min(CHUNK,total-offset),first=Math.max(0,offset-FFT/2),last=Math.min(total,offset+CHUNK+FFT/2);
      const bytes=Buffer.alloc((last-first)*4);fs.readSync(file,bytes,0,bytes.length,first*4);
      const audio=[new Float32Array(CHUNK+FFT),new Float32Array(CHUNK+FFT)];
      for(let i=0;i<CHUNK+FFT;i++){const sample=Math.max(first,Math.min(last-1,offset+i-FFT/2))-first;
        for(let ch=0;ch<2;ch++)audio[ch][i]=bytes.readInt16LE(sample*4+ch*2)/32768;}
      const mono=await separate(audio,count,vocals,backing),outCount=Math.max(256,Math.ceil(count*16000/RATE)),down=new Float32Array(outCount);
      for(let i=0;i<outCount;i++){const at=i*RATE/16000,first=Math.floor(at),fraction=at-first;
        down[i]=mono[Math.min(first,count-1)]*(1-fraction)+mono[Math.min(first+1,count-1)]*fraction;}
      const result=await pitchModel.run({input_audio:new ort.Tensor('float32',down,[1,outCount])});
      const hz=result.pitch_hz.data,confidence=result.confidence.data;
      for(let i=0;i<outCount;i+=320){const at=Math.round(offset*1000/RATE+i/16),f=Math.max(0,Math.min(hz.length-1,Math.round((i-127.5)/256)));
        let energy=0;const begin=Math.max(0,i-256),end=Math.min(outCount,i+256);for(let n=begin;n<end;n++)energy+=down[n]**2;energy=Math.sqrt(energy/Math.max(1,end-begin));
        if(at<durationMs&&hz[f]>=46.875&&hz[f]<=2093.75&&confidence[f]>=.9&&energy>=.006)
          frames.push([at,Math.round((69+12*Math.log2(hz[f]/440))*10000)/10000,Math.round(confidence[f]*10000)/10000]);}
      parentPort?.postMessage({progress:Math.min(1,(offset+count)/total)});
    }
  }finally{fs.closeSync(file);await vocals.release();await backing.release();await pitchModel.release();}
  if(frames.length<20)throw Error('这版录音没有足够可信的主唱音高，可导入音高表或换用原唱版本');
  const lines=makeLines(lyrics,frames,durationMs);if(!lines.length)throw Error('音高与歌词时间轴没有交集');
  return {contentSha256,durationMs,modelVersion:'spleeter-fp16/swift-f0-0.1.1/v2',lines,frames};
}
if(parentPort)run(workerData).then(result=>parentPort.postMessage({result}),error=>parentPort.postMessage({error:error.message}));
module.exports={fft,pitch,makeLines,run};
