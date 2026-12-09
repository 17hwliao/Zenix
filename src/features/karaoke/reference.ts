import type {KaraokeLyricLine, KaraokeTrackDescriptor, PitchFrame} from './contracts';
import type {Track} from '../../core/types';
import {deepFreezeClone} from './immutable';
import {LYRIC_MODEL,type ScoreProfileId} from './lyrics-score';

export const REFERENCE_VERSION = 'zenix-reference-v2';
export const SCORE_VERSION = 'pitch-coverage-v2';
export type ReferenceFrame = readonly [atMs:number, midi:number, confidence:number];
/** Public, immutable scoring material. Never contains a path, URL or source credential. */
export interface ReferencePackage {
  schema:2;
  id:string;
  recordingKey:string;
  contentSha256?:string;
  durationMs:number;
  modelVersion:string;
  lines:readonly KaraokeLyricLine[];
  frames:readonly ReferenceFrame[];
  source:'imported'|'generated';
  profile:ScoreProfileId;
  lyricModelVersion?:string;
}
const hex = /^[a-f0-9]{64}$/;
export async function referenceDigest(value:unknown):Promise<string> {
  const bytes=new TextEncoder().encode(JSON.stringify(value));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
}
/** Provider recording identity is deliberately stronger than title/artist matching. */
export async function recordingKey(track:Track):Promise<string> {
  const selected=track.playbackRecording ?? track;
  return referenceDigest([selected.source,selected.providerId??'',selected.remoteId??selected.id,
    Math.round(selected.duration*1000),selected===track?track.size??0:0,selected===track?track.modifiedAt??0:0]);
}
function unsigned(reference:ReferencePackage) {
  return {schema:2 as const,recordingKey:reference.recordingKey,
    ...(reference.contentSha256?{contentSha256:reference.contentSha256}:{}),durationMs:reference.durationMs,
    modelVersion:reference.modelVersion,profile:reference.profile,...(reference.lyricModelVersion?{lyricModelVersion:reference.lyricModelVersion}:{}),lines:reference.lines.map(line=>({index:line.index,startMs:line.startMs,endMs:line.endMs,text:line.text,
      ...(line.translation?{translation:line.translation}:{}),notes:line.notes.map(note=>({startMs:note.startMs,endMs:note.endMs,midi:note.midi,...(note.lyric?{lyric:note.lyric}:{})}))})),frames:reference.frames,source:reference.source};
}
export async function validateReference(input:unknown):Promise<ReferencePackage> {
  if(!input||typeof input!=='object')throw Error('音高参考包无效');
  const r=input as ReferencePackage;
  if(r.schema!==2||!hex.test(r.id)||!hex.test(r.recordingKey)||
    (r.contentSha256!==undefined&&!hex.test(r.contentSha256))||
    !Number.isFinite(r.durationMs)||r.durationMs<=0||r.durationMs>1200000||
    !['imported','generated'].includes(r.source)||!['pitch-coverage-v2','lyrics-v2'].includes(r.profile)||
    (r.profile==='lyrics-v2'&&r.lyricModelVersion!==LYRIC_MODEL)||typeof r.modelVersion!=='string'||r.modelVersion.length>150||
    !Array.isArray(r.lines)||!r.lines.length||r.lines.length>4000||
    !Array.isArray(r.frames)||r.frames.length>60001)throw Error('音高参考格式或时长不受支持');
  let end=0,noteCount=0;const ids=new Set<number>();
  for(const line of r.lines){
    if(!Number.isSafeInteger(line.index)||line.index<0||ids.has(line.index)||!Number.isFinite(line.startMs)||
      !Number.isFinite(line.endMs)||line.startMs<end||line.endMs<=line.startMs||line.endMs>r.durationMs+50||
      typeof line.text!=='string'||line.text.length>2000||!Array.isArray(line.notes)||line.notes.length>10000)throw Error('歌词时间轴无效');
    ids.add(line.index);end=line.endMs;noteCount+=line.notes.length;if(noteCount>45000)throw Error('音高参考音符过多');
    for(const note of line.notes)if(!Number.isFinite(note.midi)||note.midi<0||note.midi>127||
      !Number.isFinite(note.startMs)||!Number.isFinite(note.endMs)||note.startMs<line.startMs||
      note.endMs>line.endMs+50||note.endMs<=note.startMs)throw Error('音符超出对应句时间轴');
  }
  let previous=-1;
  for(const frame of r.frames){
    if(!Array.isArray(frame)||frame.length!==3||!frame.every(Number.isFinite)||frame[0]<=previous||
      frame[0]<0||frame[0]>=r.durationMs||frame[1]<0||frame[1]>127||frame[2]<.5||frame[2]>1)throw Error('音高参考采样无效');
    previous=frame[0];
  }
  if(!r.frames.length||await referenceDigest(unsigned(r))!==r.id)throw Error('音高参考校验失败');
  // Copy only declared fields; arbitrary input must never be reflected into a room.
  return deepFreezeClone({...unsigned(r),id:r.id});
}
export async function createReference(track:Track,descriptor:KaraokeTrackDescriptor,options:{
  frames?:readonly ReferenceFrame[];modelVersion?:string;contentSha256?:string;source?:'imported'|'generated';
}={}):Promise<ReferencePackage> {
  const originalLines=descriptor.pitchTrack?.lines.filter(line=>line.notes.length)??[];
  const split=originalLines.some(line=>line.endMs-line.startMs>20000);
  const lines=split?originalLines.flatMap(line=>Array.from({length:Math.ceil((line.endMs-line.startMs)/20000)},(_,part)=>{
    const startMs=line.startMs+part*20000,endMs=Math.min(line.endMs,startMs+20000);
    return {...line,startMs,endMs,notes:line.notes.filter(note=>note.endMs>startMs&&note.startMs<endMs)
      .map(note=>({...note,startMs:Math.max(startMs,note.startMs),endMs:Math.min(endMs,note.endMs)}))};
  })).filter(line=>line.notes.length).map((line,index)=>({...line,index})):originalLines;
  const frames:ReferenceFrame[]=[];
  if(options.frames)frames.push(...options.frames);
  else for(const line of lines)for(const note of line.notes){
    for(let at=Math.ceil(note.startMs/20)*20;at<Math.min(note.endMs,descriptor.durationMs);at+=20)
      if(at>(frames.at(-1)?.[0]??-1))frames.push([at,note.midi,1]);
  }
  let cursor=0;
  const usable=frames.filter(f=>{while(cursor<lines.length&&f[0]>=lines[cursor].endMs)cursor++;
    return cursor<lines.length&&f[0]>=lines[cursor].startMs;});
  const body={schema:2 as const,recordingKey:await recordingKey(track),
    ...(options.contentSha256?{contentSha256:options.contentSha256}:{}),durationMs:descriptor.durationMs,
    modelVersion:options.modelVersion??'imported-notes-v2',profile:'pitch-coverage-v2' as const,lines,frames:usable,source:options.source??'imported'};
  const canonical=unsigned({...body,id:''});
  return validateReference({...canonical,id:await referenceDigest(canonical)});
}
export async function withScoreProfile(reference:ReferencePackage,profile:ScoreProfileId):Promise<ReferencePackage>{
  const body=unsigned({...reference,profile,lyricModelVersion:profile==='lyrics-v2'?LYRIC_MODEL:undefined});
  if(profile==='lyrics-v2'&&reference.lines.some(line=>/^音高段 \d+$/u.test(line.text)))throw Error('这首歌缺少对应时间歌词，当前可使用音准评分');
  return validateReference({...body,id:await referenceDigest(body)});
}
export function referencePitchTrack(reference:ReferencePackage) {
  return {schema:1 as const,source:'manual' as const,lines:reference.lines};
}
export function evidenceFrames(frames:readonly PitchFrame[],line:KaraokeLyricLine):PitchFrame[] {
  return frames.filter(frame=>frame.atMs>=line.startMs-80&&frame.atMs<=line.endMs+80);
}
