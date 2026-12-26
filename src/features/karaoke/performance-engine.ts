import {karaokeGradeForScore,type KaraokeLineScore,type KaraokeLyricLine,type PitchFrame} from './contracts';
import type {ReferencePackage} from './reference';

export type PhraseEvaluation={status:'scored'|'unassessed';score:KaraokeLineScore|null;captured:number;expected:number;meanCents:number|null};
export interface PerformanceOptions {latencyMs?:number;transpose?:-12|0|12;}
const clamp=(n:number)=>Math.max(0,Math.min(1,n));
const round=(n:number)=>Math.round(n*100)/100;
/** Same fixed denominator on the singer and room authority. Silence is observed evidence, not missing data. */
export function evaluatePhrase(reference:Pick<ReferencePackage,'frames'>,line:KaraokeLyricLine,
  frames:readonly PitchFrame[],options:PerformanceOptions={}):PhraseEvaluation {
  const latency=options.latencyMs??0,transpose=options.transpose??0;
  if(!Number.isFinite(latency)||Math.abs(latency)>1000||![-12,0,12].includes(transpose))throw Error('收音校准无效');
  if(frames.length>30000)throw Error('单句采样过多');
  let last=-Infinity;
  for(const f of frames){
    if(!Number.isFinite(f.atMs)||f.atMs<=last||!Number.isFinite(f.confidence)||f.confidence<0||f.confidence>1||
      !Number.isFinite(f.energy)||f.energy<0||f.energy>1||f.midi!==null&&(!Number.isFinite(f.midi)||f.midi<0||f.midi>127))throw Error('演唱证据采样无效');
    last=f.atMs;
  }
  const target=reference.frames.filter(f=>f[0]>=line.startMs&&f[0]<line.endMs);
  let captured=0,voiced=0,pitch=0,cents=0,weight=0,cursor=0;
  for(const [at,midi,confidence] of target){
    weight+=confidence;
    while(cursor+1<frames.length&&frames[cursor+1].atMs-latency<=at)cursor++;
    let f=frames[cursor];const next=frames[cursor+1];
    if(next&&(!f||Math.abs(next.atMs-latency-at)<Math.abs(f.atMs-latency-at)))f=next;
    // Existing capture emits every 50 ms. A bounded nearest window tolerates this cadence,
    // while missing packets and late entry still leave their reference cells unobserved.
    if(!f||Math.abs(f.atMs-latency-at)>35)continue;
    captured++;
    if(f.midi===null||f.confidence<.58||f.energy<.012)continue;
    voiced+=confidence;
    const error=Math.abs(f.midi-(midi+transpose))*100;cents+=error;
    pitch+=confidence*(error<=35?1:clamp((200-error)/165));
  }
  const captureRatio=target.length?captured/target.length:0;
  if(!weight||captureRatio<.95)return {status:'unassessed',score:null,captured,expected:target.length,meanCents:null};
  const p=pitch/weight,c=voiced/weight,total=round(100*(.8*p+.2*c));
  return {status:'scored',captured,expected:target.length,meanCents:voiced?round(cents/Math.max(1,target.length)):null,
    score:{lineIndex:line.index,startMs:line.startMs,endMs:line.endMs,pitch:round(100*p),rhythm:null,
      lyrics:0,breath:0,completeness:round(100*c),total,
      feedback:[total>=85?'音准和演唱覆盖稳定':c<.8?'留意漏唱和尾音':'留意与目标音高的偏差']}};
}
export function noteReference(line:KaraokeLyricLine):Pick<ReferencePackage,'frames'> {
  const frames:[number,number,number][]=[];
  for(const note of line.notes)for(let at=Math.ceil(note.startMs/20)*20;at<note.endMs;at+=20)
    if(at>(frames.at(-1)?.[0]??-1))frames.push([at,note.midi,1]);
  return {frames};
}
export function phraseWeight(line:KaraokeLyricLine):number {return noteReference(line).frames.length;}
export function aggregatePerformance(lines:readonly KaraokeLyricLine[],scores:readonly KaraokeLineScore[],reference?:ReferencePackage) {
  const available=new Map(scores.map(row=>[row.lineIndex,row]));
  let total=0,pitch=0,coverage=0,weight=0,assessed=0;
  for(const line of lines){const w=reference?reference.frames.filter(f=>f[0]>=line.startMs&&f[0]<line.endMs).length:phraseWeight(line);weight+=w;const score=available.get(line.index);if(!score)continue;
    assessed+=w;total+=w*score.total;pitch+=w*(score.pitch??0);coverage+=w*score.completeness;}
  return {total:weight?round(total/weight):0,pitch:weight?round(pitch/weight):0,coverage:weight?round(coverage/weight):0,
    full:weight>0&&assessed===weight,grade:karaokeGradeForScore(weight?total/weight:0),assessed,weight};
}
