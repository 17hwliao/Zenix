import {karaokeGradeForScore, type KaraokeGrade, type KaraokeLineScore, type KaraokeLyricLine, type PitchFrame} from './contracts';
import {aggregatePerformance,evaluatePhrase,noteReference} from './performance-engine';
import type {ReferencePackage} from './reference';

export const soloGrades: Record<KaraokeGrade, string> = {
  perfect: '精准', excellent: '优秀', veryGood: '稳定', good: '良好', nice: '有进步', pass: '基本跟上', retry: '继续练习',
};

export interface SoloResult {
  total: number;
  full: boolean;
  totalLines: number;
  lines: readonly KaraokeLineScore[];
  pitch: number;
  rhythm: number;
  coverage: number;
  grade: KaraokeGrade;
  sections?: readonly {label: string; total: number; scored: number; lines: number}[];
}

function firstAt(frames: readonly PitchFrame[], at: number): number {
  let first = 0, last = frames.length;
  while (first < last) {
    const mid = (first + last) >>> 1;
    if (frames[mid].atMs < at) first = mid + 1;
    else last = mid;
  }
  return first;
}

/** Timed microphone frames are scored against the reference, independently of the playback mix. */
export function scoreSoloLine(line: KaraokeLyricLine, frames: readonly PitchFrame[],reference?:ReferencePackage): KaraokeLineScore | null {
  if (!line.notes.length) return null;
  const start = line.notes[0].startMs;
  const end = line.notes.reduce((last,note) => Math.max(last,note.endMs),start);
  const window = frames.slice(firstAt(frames, start - 180), firstAt(frames, end + 180));
  return evaluatePhrase(reference??noteReference(line),line,window).score;
}

export function summarizeSolo(lines: readonly KaraokeLyricLine[], scores: readonly KaraokeLineScore[],reference?:ReferencePackage): SoloResult | null {
  if (!scores.length || !lines.length) return null;
  const mean = (read: (row: KaraokeLineScore) => number) => Math.round(scores.reduce((sum,row) => sum + read(row), 0) / scores.length);
  const aggregate=aggregatePerformance(lines,scores,reference);
  const total = aggregate.total;
  const byLine = new Map(scores.map(row => [row.lineIndex,row.total]));
  const labels = lines.length >= 3 ? ['前段','中段','后段'] : ['全段'];
  const sections = labels.flatMap((label,index) => {
    const part = lines.slice(Math.floor(index*lines.length/labels.length), Math.floor((index+1)*lines.length/labels.length));
    const rated = part.flatMap(line => byLine.has(line.index) ? [byLine.get(line.index)!] : []);
    return rated.length ? [{label,total:Math.round(rated.reduce((sum,value) => sum+value,0)/rated.length),scored:rated.length,lines:part.length}] : [];
  });
  return {total,full:aggregate.full,totalLines:lines.length,lines:scores,
    pitch:aggregate.pitch,rhythm:mean(row => row.rhythm ?? 0),coverage:aggregate.coverage,grade:karaokeGradeForScore(total),sections};
}
