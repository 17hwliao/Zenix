import type {KaraokeLineScore,KaraokeLyricLine} from './contracts';

export type ScoreProfileId='pitch-coverage-v2'|'lyrics-v2';
export type LyricLanguage='zh'|'ja'|'en';
export const LYRIC_MODEL='sherpa-whisper-tiny-int8-2.0.3';
export interface LyricEvidence {
  modelVersion:typeof LYRIC_MODEL;
  language:LyricLanguage;
  text:string;
  /** Derived from a complete microphone clip, independently of expected lyric content. */
  independent:true;
  startMs:number;
  endMs:number;
}
export function lyricLanguage(text:string):LyricLanguage {
  return /[\u3040-\u30ff]/u.test(text)?'ja':/[\u3400-\u9fff]/u.test(text)?'zh':'en';
}
function units(text:string,language:LyricLanguage):string[]{
  const normalized=text.normalize('NFKC').toLocaleLowerCase().replace(/[\p{P}\p{S}]/gu,' ');
  // This profile measures recognized lyric text, not a professional pronunciation score.
  return language==='en'?normalized.trim().split(/\s+/).filter(Boolean):Array.from(normalized.replace(/\s/g,''));
}
export function lyricMatch(expected:string,evidence:LyricEvidence):number {
  if(evidence.independent!==true||evidence.modelVersion!==LYRIC_MODEL||!['zh','ja','en'].includes(evidence.language)||
    typeof evidence.text!=='string'||evidence.text.length>2000)throw Error('唱词识别证据无效');
  const a=units(expected,evidence.language),b=units(evidence.text,evidence.language);
  if(!a.length)throw Error('本句没有可评分唱词');
  let previous=Array.from({length:b.length+1},(_,i)=>i);
  for(let i=1;i<=a.length;i++){
    const row=[i];for(let j=1;j<=b.length;j++)row[j]=Math.min(row[j-1]+1,previous[j]+1,previous[j-1]+(a[i-1]===b[j-1]?0:1));previous=row;
  }
  return Math.round(Math.max(0,1-previous[b.length]/a.length)*10000)/100;
}
export function applyLyricEvidence(pitch:KaraokeLineScore,line:KaraokeLyricLine,evidence:LyricEvidence):KaraokeLineScore {
  if(!Number.isFinite(evidence.startMs)||!Number.isFinite(evidence.endMs)||Math.abs(evidence.startMs-line.startMs)>100||Math.abs(evidence.endMs-line.endMs)>100)
    throw Error('唱词录音不属于本句时间轴');
  if(evidence.language!==lyricLanguage(line.text))throw Error('唱词识别语种与本句不一致');
  const lyrics=pitch.completeness===0?0:lyricMatch(line.text,evidence);
  return {...pitch,lyrics,total:Math.round(((pitch.pitch??0)*.7+pitch.completeness*.15+lyrics*.15)*100)/100,
    feedback:[...pitch.feedback,lyrics>=85?'唱词匹配稳定':'留意漏词、错词和重复演唱']};
}
