import type {RawLyrics,Track} from '../../core/types';
import type {KaraokeLyricLine} from './contracts';
import * as mobileNative from '../../mobile/native';
import {createReference,type ReferenceFrame,type ReferencePackage} from './reference';
import {karaokeAccompaniment,importKaraokePitchReference} from './adapter';
import {timedLyricsFromRaw} from './local-generation';
import {readReference,saveReference} from './reference-store';
import {readAndroidKaraokeSettings} from './mobile-settings';

export interface NativeAnalysis {contentSha256:string;durationMs:number;modelVersion:string;lines:KaraokeLyricLine[];frames:ReferenceFrame[];}
export type ReferenceAnalysisProgress = (message:string,percent?:number|null)=>void;

function formatMobileProgress(event:mobileNative.KaraokeReferenceProgress):string{
  if(event.stage==='downloading')return '正在读取当前录音音频';
  if(event.stage==='decoding')return '正在解码歌曲音轨';
  if(event.stage==='loading')return '正在加载本机分析组件';
  if(event.stage==='finalizing')return '正在整理歌词与音高表';
  if(event.completedChunks&&event.totalChunks){
    return `正在本机分离人声并提取音高（${event.completedChunks}/${event.totalChunks} 段）`;
  }
  return '正在本机分离人声并提取音高';
}

export async function analyzeReference(track:Track,mobile:boolean,readLyrics:(track:Track)=>Promise<RawLyrics|null>,
  signal:AbortSignal,progress:ReferenceAnalysisProgress,force=false):Promise<ReferencePackage>{
  signal.throwIfAborted();
  const existing=force?undefined:await readReference(track,signal,'spleeter-fp16/swift-f0-0.1.1/v2').catch(()=>undefined);signal.throwIfAborted();
  if(existing)return existing;
  progress('正在读取当前录音和歌词',3);
  const raw=await readLyrics(track).catch(()=>null);signal.throwIfAborted();
  let lyrics=timedLyricsFromRaw(raw,track.duration);
  // Untimed lyrics are never fabricated into timed words. Pitch-only segments carry no lyric claim.
  if(!lyrics.length)lyrics=Array.from({length:Math.ceil(track.duration/8)},(_,index)=>({
    startMs:index*8000,endMs:Math.min(track.duration*1000,(index+1)*8000),text:`音高段 ${index+1}`}));
  const requestId=crypto.randomUUID();
  const cancel=()=>{
    if(mobile)void mobileNative.command('karaokeReference',{operation:'cancel',requestId}).catch(()=>{});
    else void window.yzqxy?.karaokeSeparation?.cancel(requestId).catch(()=>{});
  };
  signal.addEventListener('abort',cancel,{once:true});
  let stopProgress:(()=>void)|undefined;
  let progressClosed=false;
  try{
    let reference:ReferencePackage;
    if(mobile){
      const mode=readAndroidKaraokeSettings().analysisMode;
      progress('正在准备本机人声与音高分析',5);
      if(typeof mobileNative.observeKaraokeReferenceProgress==='function'){
        const handle=await mobileNative.observeKaraokeReferenceProgress(event=>{
          if(progressClosed||signal.aborted||event.requestId!==requestId)return;
          const pct=Number.isFinite(event.progress)?Math.max(0,Math.min(100,Math.round(event.progress))):null;
          progress(formatMobileProgress(event),pct);
        }).catch(()=>undefined);
        if(handle){
          if(progressClosed||signal.aborted)void handle.remove().catch(()=>{});
          else stopProgress=()=>{void handle.remove().catch(()=>{});};
        }
        signal.throwIfAborted();
      }
      const analysis=await mobileNative.command<NativeAnalysis>('karaokeReference',{operation:'analyze',requestId,track,lyrics,mode});
      signal.throwIfAborted();
      reference=await createReference(track,{schema:1,recordingId:track.id,title:track.title,artist:track.artist,
        durationMs:analysis.durationMs,accompaniment:karaokeAccompaniment(track),
        pitchTrack:{schema:1,source:'manual',lines:analysis.lines}},
        {frames:analysis.frames,contentSha256:analysis.contentSha256,modelVersion:analysis.modelVersion,source:'generated'});
    }else{
      const api=window.yzqxy?.karaokeSeparation;
      if(api?.analyzeReference){
        progress('正在本机分离人声并提取音高',null);
        const analysis=await api.analyzeReference(track,requestId,lyrics);signal.throwIfAborted();
        reference=await createReference(track,{schema:1,recordingId:track.id,title:track.title,artist:track.artist,
          durationMs:analysis.durationMs,accompaniment:karaokeAccompaniment(track),pitchTrack:{schema:1,source:'manual',lines:analysis.lines}},
          {frames:analysis.frames,contentSha256:analysis.contentSha256,modelVersion:analysis.modelVersion,source:'generated'});
      }else{
      if(!api?.generateWithChart)throw Error('当前桌面客户端不支持本机音高分析');
      progress('正在本机分析人声并生成音高表',null);
      const result=await api.generateWithChart(track,requestId,lyrics,{schemaVersion:1});signal.throwIfAborted();
      if(result.status==='cancelled')throw Error('已取消音高分析');
      if(result.status==='unavailable')throw Error(result.message);
      if(result.status==='partial')throw Error(result.chartFailure);
      const parsed=await importKaraokePitchReference({name:result.chart.name,data:result.chart.data},track);
      if(!parsed.ok)throw Error(parsed.error.message);
      reference=await createReference(track,parsed.value,{frames:result.chart.referenceFrames,
        contentSha256:result.chart.contentSha256,modelVersion:result.chart.models.pitch,source:'generated'});
      }
    }
    signal.throwIfAborted();progress('正在校验并缓存音高表',99);
    await saveReference(reference,signal);return reference;
  }finally{
    progressClosed=true;
    stopProgress?.();
    signal.removeEventListener('abort',cancel);
  }
}
