import {captureWorklet} from './pcm-worklet';

export function captureProbe():Float32Array<ArrayBuffer>{
  let state=511;const signs:number[]=[];
  for(let i=0;i<32;i++){const bit=((state>>8)^(state>>4))&1;state=((state<<1)|bit)&511;signs.push(state&1?1:-1);}
  return Float32Array.from({length:2048},(_,i)=>.08*signs[Math.floor(i/64)]*Math.sin(2*Math.PI*1000*i/16000)*Math.min(1,i/80,(2047-i)/80));
}
export function detectProbeEcho(probe:Float32Array,recording:Float32Array){
  let power=0;for(let i=0;i<probe.length;i+=4)power+=probe[i]**2;
  let similarity=0,delaySamples=0;
  if(!power)return {similarity,delayMs:0};
  for(let lag=0;lag+probe.length<=recording.length;lag+=8){
    let cross=0,energy=0;for(let i=0;i<probe.length;i+=4){const sample=recording[lag+i];cross+=probe[i]*sample;energy+=sample**2;}
    const correlation=energy>1e-7?Math.abs(cross)/Math.sqrt(power*energy):0;
    if(correlation>similarity){similarity=correlation;delaySamples=lag;}
  }
  return {similarity,delayMs:delaySamples/16};
}
/** Detects a strong playback-to-microphone loop; it does not claim general echo cancellation. */
export async function checkCaptureLoop(context:AudioContext,source:MediaStreamAudioSourceNode,signal:AbortSignal):Promise<boolean>{
  signal.throwIfAborted();
  if(!context.audioWorklet||typeof AudioWorkletNode==='undefined')return false;
  await captureWorklet(context);signal.throwIfAborted();
  const capture=new AudioWorkletNode(context,'zenix-karaoke-pcm'),silence=context.createGain();silence.gain.value=0;
  const probe=captureProbe(),buffer=context.createBuffer(1,probe.length,16000);buffer.copyToChannel(probe,0);
  const sound=context.createBufferSource();sound.buffer=buffer;
  const recording=new Float32Array(16000),received=new Uint8Array(16000),epoch=context.currentTime;
  capture.port.onmessage=event=>{
    const {start,rate,samples}=event.data as {start:number;rate:number;samples:Float32Array};
    const first=Math.max(0,Math.ceil((start-epoch)*16000)),end=Math.min(recording.length,Math.floor((start-epoch)*16000+samples.length*16000/rate));
    for(let i=first;i<end;i++){const at=(epoch+i/16000-start)*rate,base=Math.floor(at),fraction=at-base;
      recording[i]=(samples[base]??0)*(1-fraction)+(samples[base+1]??0)*fraction;received[i]=1;}
  };
  source.connect(capture);capture.connect(silence).connect(context.destination);sound.connect(context.destination);
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{
    await new Promise<void>((resolve,reject)=>{
      const abort=()=>{clearTimeout(timer);signal.removeEventListener('abort',abort);reject(signal.reason);};
      signal.addEventListener('abort',abort,{once:true});
      timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},950);
      sound.start(epoch+.08);if(signal.aborted)abort();
    });
    signal.throwIfAborted();
    // A silent connected microphone is valid; an unstarted/missing worklet stream is not.
    return received.reduce((sum,value)=>sum+value,0)>=12800&&detectProbeEcho(probe,recording).similarity<.55;
  }finally{clearTimeout(timer);capture.port.onmessage=null;try{sound.stop();}catch{}sound.disconnect();
    try{source.disconnect(capture);}catch{}capture.disconnect();silence.disconnect();}
}
