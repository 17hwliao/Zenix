import type {RawLyrics,Track} from '../../core/types';
import type {KaraokeLyricLine} from './contracts';
import {command} from '../../mobile/native';
import {createReference,type ReferenceFrame,type ReferencePackage} from './reference';
import {karaokeAccompaniment,importKaraokePitchReference} from './adapter';
import {timedLyricsFromRaw} from './local-generation';
import {readReference,saveReference} from './reference-store';

export interface NativeAnalysis {contentSha256:string;durationMs:number;modelVersion:string;lines:KaraokeLyricLine[];frames:ReferenceFrame[];}
export async function analyzeReference(track:Track,mobile:boolean,readLyrics:(track:Track)=>Promise<RawLyrics|null>,
  signal:AbortSignal,progress:(message:string)=>void,force=false):Promise<ReferencePackage>{
  signal.throwIfAborted();
  const existing=force?undefined:await readReference(track,signal,'spleeter-fp16/swift-f0-0.1.1/v2').catch(()=>undefined);signal.throwIfAborted();
  if(existing)return existing;
  progress('正在读取当前录音和歌词');
  const raw=await readLyrics(track).catch(()=>null);signal.throwIfAborted();
  let lyrics=timedLyricsFromRaw(raw,track.duration);
  // Untimed lyrics are never fabricated into timed words. Pitch-only segments carry no lyric claim.
  if(!lyrics.length)lyrics=Array.from({length:Math.ceil(track.duration/8)},(_,index)=>({
    startMs:index*8000,endMs:Math.min(track.duration*1000,(index+1)*8000),text:`音高段 ${index+1}`}));
  const requestId=crypto.randomUUID();
  const cancel=()=>{
    if(mobile)void command('karaokeReference',{operation:'cancel',requestId}).catch(()=>{});
    else void window.yzqxy?.karaokeSeparation?.cancel(requestId).catch(()=>{});
  };
  signal.addEventListener('abort',cancel,{once:true});
  try{
    let reference:ReferencePackage;
    if(mobile){
      progress('正在本机分离人声并提取音高');
      const analysis=await command<NativeAnalysis>('karaokeReference',{operation:'analyze',requestId,track,lyrics});
      signal.throwIfAborted();
      reference=await createReference(track,{schema:1,recordingId:track.id,title:track.title,artist:track.artist,
        durationMs:analysis.durationMs,accompaniment:karaokeAccompaniment(track),
        pitchTrack:{schema:1,source:'manual',lines:analysis.lines}},
        {frames:analysis.frames,contentSha256:analysis.contentSha256,modelVersion:analysis.modelVersion,source:'generated'});
    }else{
      const api=window.yzqxy?.karaokeSeparation;
      if(api?.analyzeReference){
        progress('正在本机分离人声并提取音高');
        const analysis=await api.analyzeReference(track,requestId,lyrics);signal.throwIfAborted();
        reference=await createReference(track,{schema:1,recordingId:track.id,title:track.title,artist:track.artist,
          durationMs:analysis.durationMs,accompaniment:karaokeAccompaniment(track),pitchTrack:{schema:1,source:'manual',lines:analysis.lines}},
          {frames:analysis.frames,contentSha256:analysis.contentSha256,modelVersion:analysis.modelVersion,source:'generated'});
      }else{
      if(!api?.generateWithChart)throw Error('当前桌面客户端不支持本机音高分析');
      progress('正在本机分析人声并生成音高表');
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
    signal.throwIfAborted();progress('正在校验并缓存音高表');
    await saveReference(reference,signal);return reference;
  }finally{signal.removeEventListener('abort',cancel);}
}
