import {createElement,useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {useApplicationExperience} from '../../src/ui/useApplicationExperience';
import KaraokePanel from '../../src/features/karaoke/KaraokePanel';
import {analyzeReference} from '../../src/features/karaoke/reference-analysis';
import {readReference} from '../../src/features/karaoke/reference-store';
import {referencePitchTrack,type ReferencePackage} from '../../src/features/karaoke/reference';
import type {RawLyrics,Track} from '../../src/core/types';

const model='spleeter-fp16/swift-f0-0.1.1/v2';
type BatchSong={track:Track;cachedExact:boolean;cachedAlias:boolean};
type SourceRecord={id:string;kind:string;enabled:boolean;manifest?:{capabilities?:string[];lxPlatforms?:Record<string,{qualitys?:string[]}>}};
type Bridge={
  karaokeSeparation:{analyzeReference(track:Track,id:string,lyrics:readonly unknown[]):Promise<any>};
  sources:{
    cachedBest(track:Track,qualities:string[]):Promise<any>;
    diagnostics():Promise<any>;
    list():Promise<SourceRecord[]>;
    lyrics(track:Track):Promise<RawLyrics|null>;
    resolve(track:Track,quality:string,cacheAsId:string,skipCache:boolean,requestId?:string,replacement?:boolean,preserveCache?:boolean):Promise<any>;
  };
};
const bridge=()=>(window as any).yzqxy as Bridge;
const pause=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));

async function run(song:BatchSong,index:number){
  const track=song.track,progress:string[]=[],controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(new Error('单首音高表分析超过 8 分钟')),480_000);
  const started=performance.now();
  try{
    const cachedBefore=await bridge().sources.cachedBest(track,['lossless24','lossless','high','standard']).catch(()=>null);
    const reference:ReferencePackage=await analyzeReference(
      track,false,source=>bridge().sources.lyrics(source),controller.signal,message=>progress.push(message),true,
    );
    controller.signal.throwIfAborted();
    const restored=await readReference(track,controller.signal,model);
    if(!restored||restored.id!==reference.id)throw Error('IndexedDB 回读与刚保存的音高表不一致');
    const pitch=referencePitchTrack(restored);
    const notes=pitch.lines.reduce((sum,line)=>sum+line.notes.length,0);
    const pseudoLines=pitch.lines.filter(line=>/^音高段\s*\d+$/u.test(line.text)).length;
    const timedLines=pitch.lines.length-pseudoLines;
    return {
      index,title:track.title,artist:track.artist,ok:true,durationMs:reference.durationMs,
      elapsedMs:Math.round(performance.now()-started),modelVersion:reference.modelVersion,
      contentSha256:reference.contentSha256,referenceId:reference.id,recordingKey:reference.recordingKey,
      frameCount:reference.frames.length,lineCount:pitch.lines.length,noteCount:notes,
      timedLineCount:timedLines,pitchOnlySegmentCount:pseudoLines,
      cachedBefore:Boolean(cachedBefore),corpusCachedAlias:song.cachedAlias,
      corpusCachedExact:song.cachedExact,progress:[...new Set(progress)],
      savedAndRead:true,pitchTrackAvailable:pitch.lines.length>0&&notes>0,
    };
  }catch(error){
    const diagnostics=await bridge().sources.diagnostics().catch(()=>null);
    return {
      index,title:track.title,artist:track.artist,ok:false,
      elapsedMs:Math.round(performance.now()-started),
      error:error instanceof Error?error.message:String(error),
      lastProgress:progress.at(-1)||'',
      diagnostics,
      corpusCachedAlias:song.cachedAlias,corpusCachedExact:song.cachedExact,
    };
  }finally{
    clearTimeout(timer);
  }
}

async function renderUi(song:BatchSong){
  const track=song.track;
  const oldRoot=(window as any).__zenixBatchRoot;
  oldRoot?.unmount?.();
  const host=document.getElementById('root') as HTMLElement;
  if(!host)throw Error('缺少生产界面根节点');
  host.replaceChildren();
  const root=createRoot(host);
  function App(){
    useApplicationExperience(false);
    const [sources,setSources]=useState<any[]>([]);
    useEffect(()=>{let current=true;void bridge().sources.list().then(value=>{if(current)setSources(value);},()=>{});return()=>{current=false;};},[]);
    return createElement(KaraokePanel,{
      mobile:false,track,tracks:[track],sources,
      readLyrics:value=>bridge().sources.lyrics(value),
    });
  }
  root.render(createElement(App));
  (window as any).__zenixBatchRoot=root;
  for(let attempt=0;attempt<80;attempt++){
    await pause(50);
    const button=Array.from(document.querySelectorAll('button')).find(item=>
      /开唱|准备音高表|开始跟唱/u.test(item.textContent||'')&&!item.hasAttribute('disabled'));
    if(button){
      (button as HTMLButtonElement).click();
      break;
    }
  }
  let text='';
  for(let attempt=0;attempt<100;attempt++){
    await pause(50);
    text=document.body.innerText;
    if(text.includes('音高表已缓存')||text.includes('生成失败')||text.includes('音高表生成失败'))break;
  }
  const view=Array.from(document.querySelectorAll('button')).find(item=>/查看音高表/u.test(item.textContent||''));
  (view as HTMLButtonElement|undefined)?.click();
  await pause(100);
  const table=document.querySelector('.solo-detail-table,[aria-label*="音高"],details[open]');
  const lineRows=Array.from(document.querySelectorAll('.solo-pitch-table tbody tr,details[open] tbody tr')).length;
  return {
    ok:/音高表已(?:就绪|缓存)/u.test(document.body.innerText)&&Boolean(table)&&lineRows>0,
    message:(document.body.innerText.match(/音高表已(?:就绪|缓存)[^\n]*/u)||[''])[0],
    tableVisible:Boolean(table),
    lineRows,
    bodyText:document.body.innerText.slice(0,3000),
  };
}

async function diagnose(song:BatchSong,index:number){
  const track=song.track;
  const base64=track.remoteId.replace(/-/g,'+').replace(/_/g,'/');
  const info=JSON.parse(atob(base64.padEnd(Math.ceil(base64.length/4)*4,'='))) as {source?:string};
  const platform=info.source||'';
  const qualityTypes:{[quality:string]:string}={lossless24:'flac24bit',lossless:'flac',high:'320k',standard:'128k'};
  const sources=await bridge().sources.list();
  const candidates=sources.filter(source=>source.enabled&&source.kind==='lx'
    &&source.manifest?.capabilities?.includes('resolvePlayback')
    &&source.manifest?.lxPlatforms?.[platform]).map(source=>{
      const supported=source.manifest?.lxPlatforms?.[platform]?.qualitys||[];
      return {
        source,
        track:{...track,id:`source:${encodeURIComponent(source.id)}:${encodeURIComponent(track.remoteId)}`,providerId:source.id},
        qualities:Object.keys(qualityTypes).filter(quality=>supported.includes(qualityTypes[quality])),
      };
    });
  const ordered=candidates.sort((left,right)=>Number(right.source.id===track.providerId)-Number(left.source.id===track.providerId));
  const attempts=[];
  for(const candidate of ordered){
    for(const quality of candidate.qualities.length?candidate.qualities:['high']){
      let response:Response|undefined,reader:ReadableStreamDefaultReader<Uint8Array>|undefined;
      try{
        const resolved=await bridge().sources.resolve(candidate.track,quality,'',false,undefined,false,true);
        response=await fetch(resolved.audioUrl,{signal:AbortSignal.timeout(15000)});
        reader=response.body?.getReader();
        const first=reader?await reader.read():{done:true,value:undefined};
        const bytes=first.value?Array.from(first.value.subarray(0,16)):[],
          text=String.fromCharCode(...bytes),
          magic=text.startsWith('ID3')||text.startsWith('fLaC')||text.startsWith('OggS')||text.startsWith('#EXTM3U')
            ||text.startsWith('RIFF')&&text.slice(8,12)==='WAVE'||text.slice(4,8)==='ftyp'
            ||bytes[0]===255&&(bytes[1]&224)===224;
        attempts.push({
          providerId:candidate.source.id,quality,ok:true,status:response.status,
          contentType:(response.headers.get('content-type')||'').split(';')[0].toLowerCase(),
          contentLength:Number(response.headers.get('content-length'))||0,
          contentRange:response.headers.has('content-range'),
          firstChunkBytes:first.value?.byteLength||0,audioMagic:Boolean(magic),
        });
      }catch(error){
        attempts.push({
          providerId:candidate.source.id,quality,ok:false,status:response?.status||0,
          contentType:response?((response.headers.get('content-type')||'').split(';')[0].toLowerCase()):'',
          error:error instanceof Error?error.message:String(error),
        });
      }finally{
        await reader?.cancel().catch(()=>{});
      }
    }
  }
  return {index,title:track.title,artist:track.artist,platform,attempts};
}

(window as any).__zenixPitchBatch={run,renderUi,diagnose};
