import {analyzePitchSamples} from './adapter';
import type {PitchFrame} from './contracts';

export function captureAnalyzer(receive:(frame:PitchFrame)=>void,inputLatencyMs=0){
  let worker:Worker|undefined,busy=false,closed=false;
  if(typeof Worker!=='undefined'&&typeof document!=='undefined')try{
    worker=new Worker(new URL('./karaoke-pitch-worker.js',document.baseURI));
    worker.onmessage=event=>{busy=false;if(!closed)receive(event.data as PitchFrame);};
    worker.onerror=()=>{worker?.terminate();worker=undefined;busy=false;};
  }catch{/* Hosts without workers retain a functional bounded fallback. */}
  return {
    push(samples:Float32Array<ArrayBuffer>,sampleRate:number,mediaPositionMs:number){
      if(closed||busy)return;
      // getFloatTimeDomainData ends at "now"; its pitch belongs to the window center.
      const atMs=Math.max(0,mediaPositionMs-samples.length/sampleRate*500-inputLatencyMs);
      if(worker){
        const rate=Math.min(sampleRate,16000),ratio=sampleRate/rate,copy=new Float32Array(Math.floor(samples.length/ratio));
        for(let i=0;i<copy.length;i++){const from=Math.floor(i*ratio),to=Math.min(samples.length,Math.max(from+1,Math.floor((i+1)*ratio)));let sum=0;
          for(let j=from;j<to;j++)sum+=samples[j];copy[i]=sum/(to-from);}
        busy=true;worker.postMessage({samples:copy,sampleRate:rate,atMs},[copy.buffer]);
      }
      else receive(analyzePitchSamples(samples,sampleRate,atMs));
    },
    close(){closed=true;worker?.terminate();worker=undefined;},
  };
}
