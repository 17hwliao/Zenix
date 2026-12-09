import {command} from '../../mobile/native';
import type {LyricEvidence,LyricLanguage} from './lyrics-score';
import {LYRIC_MODEL} from './lyrics-score';
import {captureWorklet} from './pcm-worklet';

type PcmBlock={startMs:number;samples:Float32Array<ArrayBuffer>;rate:number};
export interface LyricCapture {
  position(ms:number,playing:boolean):void;
  recognize(startMs:number,endMs:number,language:LyricLanguage,signal:AbortSignal):Promise<LyricEvidence>;
  close():void;
}
export async function prepareLyrics(mobile:boolean,language:LyricLanguage,signal:AbortSignal):Promise<void>{
  signal.throwIfAborted();const requestId=crypto.randomUUID(),api=window.yzqxy?.karaokeLyrics;
  const cancel=()=>{if(mobile)void command('karaokeLyrics',{operation:'cancel',requestId}).catch(()=>{});else void api?.cancel(requestId).catch(()=>{});};
  signal.addEventListener('abort',cancel,{once:true});
  try{
    if(mobile)await command('karaokeLyrics',{operation:'prepare',requestId,language});
    else{if(!api)throw Error('当前客户端不支持本地唱词识别');await api.prepare(requestId,language);}
    signal.throwIfAborted();
  }finally{signal.removeEventListener('abort',cancel);}
}
export async function openLyricCapture(context:AudioContext,source:MediaStreamAudioSourceNode,mobile:boolean):Promise<LyricCapture>{
  if(!context.audioWorklet||typeof AudioWorkletNode==='undefined')throw Error('当前环境不支持独立唱词采样');
  await captureWorklet(context);
  const node=new AudioWorkletNode(context,'zenix-karaoke-pcm'),silence=context.createGain();silence.gain.value=0;
  source.connect(node);node.connect(silence).connect(context.destination);
  let closed=false,anchor={offset:0,playing:false};const blocks:PcmBlock[]=[];
  const inputLatencyMs=Math.max(0,Math.min(500,Number((source.mediaStream?.getAudioTracks()[0]?.getSettings?.() as MediaTrackSettings&{latency?:number})?.latency??0)*1000));
  node.port.onmessage=event=>{
    if(closed||!anchor.playing)return;
    const data=event.data as {samples:Float32Array<ArrayBuffer>;start:number;rate:number};
    const startMs=anchor.offset+data.start*1000;
    blocks.push({startMs,samples:data.samples,rate:data.rate});
    while(blocks.length&&blocks[0].startMs<startMs-25000)blocks.shift();
  };
  return {
    position(ms,playing){
      const observed=ms-context.currentTime*1000-inputLatencyMs;
      if(!playing){anchor.playing=false;return;}
      if(!anchor.playing)anchor={offset:observed,playing:true};
      else if(Math.abs(observed-anchor.offset)>150){blocks.length=0;anchor.offset=observed;}
      else anchor.offset+=(observed-anchor.offset)*.01;
    },
    async recognize(startMs,endMs,language,signal){
      signal.throwIfAborted();const length=Math.ceil((endMs-startMs)*16);
      if(length<=0||length>320000)throw Error('唱词片段超过 20 秒');
      const samples=new Float32Array(length),mask=new Uint8Array(length);
      for(const block of blocks){
        const end=block.startMs+block.samples.length/block.rate*1000;if(end<startMs||block.startMs>endMs)continue;
        const first=Math.max(0,Math.ceil((block.startMs-startMs)*16)),last=Math.min(length,Math.floor((end-startMs)*16));
        for(let i=first;i<last;i++){
          const at=(startMs+i/16-block.startMs)*block.rate/1000,base=Math.floor(at),fraction=at-base;
          samples[i]=(block.samples[base]??0)*(1-fraction)+(block.samples[base+1]??0)*fraction;mask[i]=1;
        }
      }
      if(mask.reduce((sum,n)=>sum+n,0)/length<.95)throw Error('本句唱词采样不完整');
      const bytes=new Uint8Array(length*2),view=new DataView(bytes.buffer);
      for(let i=0;i<length;i++)view.setInt16(i*2,Math.round(Math.max(-1,Math.min(1,samples[i]))*32767),true);
      let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
      const requestId=crypto.randomUUID(),pcmBase64=btoa(binary);
      const api=window.yzqxy?.karaokeLyrics;
      const cancel=()=>{if(mobile)void command('karaokeLyrics',{operation:'cancel',requestId}).catch(()=>{});else void api?.cancel(requestId).catch(()=>{});};
      signal.addEventListener('abort',cancel,{once:true});
      try{
        const result=mobile?await command<{text:string}>('karaokeLyrics',{operation:'recognize',requestId,pcmBase64,language})
          :await api?.recognize(requestId,pcmBase64,language);
        signal.throwIfAborted();if(!result||typeof result.text!=='string')throw Error('唱词识别未返回结果');
        return {text:result.text,language,modelVersion:LYRIC_MODEL,independent:true,startMs,endMs};
      }finally{signal.removeEventListener('abort',cancel);}
    },
    close(){closed=true;node.port.onmessage=null;try{source.disconnect(node);}catch{}node.disconnect();silence.disconnect();},
  };
}
