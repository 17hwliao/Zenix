// Isolated UI state driver. Real session, generation and scoring contracts run separately.
import {useSyncExternalStore} from 'react';
export const lyrics=[{index:0,startMs:0,endMs:5000,text:'让每一句歌词都被认真听见',notes:[{startMs:0,endMs:2500,midi:60},{startMs:2500,endMs:5000,midi:64}]}];
export const descriptor={schema:1,recordingId:'solo-ui',title:'舞台测试',artist:'测试歌手',durationMs:5000,pitchTrack:{lines:lyrics}};
const verifiedChart={descriptor,name:'已确认曲谱'};
export const result={total:88,pitch:92,rhythm:85,coverage:84,grade:'excellent',full:true,totalLines:1,lines:[{lineIndex:0,total:88,pitch:92,completeness:84,feedback:['音准稳定，下一句保持呼吸']}],sections:[{label:'主歌',total:88,scored:1,lines:1}]};
let revision=0;const listeners=new Set<()=>void>();
const noop=()=>{};
const state={mode:'waiting',ready:false,descriptor:undefined as any,generation:'idle',draft:false,resolve:undefined as any};
const emit=()=>{revision++;listeners.forEach(listener=>listener());};
function useStateDriver(){useSyncExternalStore(listener=>{listeners.add(listener);return()=>{listeners.delete(listener);};},()=>revision);}
const applyPitchReference=(value:any)=>{state.descriptor=value;emit();return true;};
const api={
  set(mode:string){state.mode=mode;state.ready=['ready','singing','complete'].includes(mode);state.descriptor=state.ready?descriptor:undefined;state.generation='idle';state.draft=false;emit();},
  generate(){state.generation='running';emit();},
  draft(){state.generation='ready';state.draft=true;emit();},
  failGeneration(){state.generation='error';emit();},
  resolve(){state.resolve?.({schema:2,recordingKey:'solo-ui',contentSha256:'a'.repeat(64),durationMs:5000,frames:[[0,60,1]],lines:lyrics});},
};
Object.assign(window,{soloFixture:api});
export async function analyzeReference(_track:any,_mobile:any,_lyrics:any,signal:AbortSignal,progress:(message:string)=>void){progress('正在提取人声音高');return new Promise(resolve=>{state.resolve=resolve;signal.addEventListener('abort',()=>{}, {once:true});});}
export function useKaraokePreparation(){useStateDriver();return {
  pair:undefined,verifiedChart:state.ready?verifiedChart:undefined,
  backing:{status:'empty'},chart:{status:'empty'},working:state.generation==='running',canGenerate:true,
  split:{status:'available',chartAvailable:true},generation:state.generation==='running'?{status:'running',stage:'pitching'}:state.generation==='ready'?{status:'ready',lineCount:1,noteCount:2,message:'伴奏与曲谱草稿已生成'}:state.generation==='error'?{status:'error',message:'本机 Demucs、torchcrepe、spleeter-fp16 组件尚未准备好，请导入曲谱。'}:{status:'idle'},
  draft:state.draft?{source:'generated',chart:{name:'待核对的曲谱草稿',descriptor}}:undefined,
  unlockRound:noop,lockForRound:noop,clearNotice:noop,generate:api.generate,cancelGeneration:()=>{state.generation='cancelled';emit();},
  cancelAction:noop,cancelSearch:noop,retryBacking:noop,retryChart:noop,listen:noop,confirmPair:noop,stopPreview:noop,removePair:noop,stageChart:noop,stageOpenChart:noop,confirmChart:()=>{state.ready=true;state.draft=false;emit();},discardDraft:()=>{state.draft=false;emit();},
};}
export function useKaraokeSession(){useStateDriver();return {
  status:state.mode==='singing'?'singing':state.mode==='complete'?'complete':'idle',descriptor:state.descriptor,
  microphoneGranted:state.mode==='singing',microphonePending:false,elapsedMs:state.mode==='singing'?1800:0,
  pitchTrail:state.mode==='singing'?[{atMs:1400,midi:60.2,confidence:.9,energy:.2},{atMs:1550,midi:59.8,confidence:.9,energy:.2},{atMs:1700,midi:60.1,confidence:.9,energy:.2}]:[],
  result:state.mode==='complete'?result:undefined,saveState:'saved',sourceLabel:'已确认曲谱',
  applyPitchReference,clearPitchReference:noop,resetVocalMode:noop,dismissError:noop,changeVocalMode:noop,
  start:()=>api.set('singing'),pause:noop,resume:noop,finish:()=>api.set('complete'),retrySave:noop,
};}
