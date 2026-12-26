import {
  DIFFICULTY_META,
  type RhythmChart,
  type RhythmCounts,
  type RhythmDifficulty,
  type RhythmJudgement,
  type RhythmNote,
  type RhythmAudioAnalysis,
  type RhythmSection,
} from './types';

export const JUDGEMENT_WINDOWS = {perfect: 45, great: 90, good: 135};
export function judgeHitOffset(ms: number): RhythmJudgement {
  const delta = Math.abs(ms);
  return delta <= 45 ? 'perfect' : delta <= 90 ? 'great' : delta <= 135 ? 'good' : 'miss';
}
export function computeRhythmScore(c: RhythmCounts) {
  const n = Math.max(1, c.totalNotes);
  const points = c.perfect + c.great * 0.7 + c.good * 0.4;
  const judged = c.perfect + c.great + c.good + c.miss;
  const score = Math.min(1_000_000, Math.round((900_000 * points) / n + 100_000 * (c.maxCombo / n)));
  return {
    score,
    scoreRatio: score / 1_000_000,
    accuracy: points / Math.max(1, judged),
    fullCombo: c.maxCombo === n && !c.miss,
  };
}

type SpeedPoint = {timeMs: number; multiplier: number; distance: number};

// Store the exact integral at the two ends of each linear speed ramp.
export function buildSpeedTimeline(sections: readonly RhythmSection[] = [], durationMs: number) {
  const timeline: SpeedPoint[] = [];
  function push(timeMs: number, multiplier: number) {
    const prev=timeline.at(-1);
    if (prev && timeMs<=prev.timeMs) return;
    const distance=prev ? prev.distance+(timeMs-prev.timeMs)*(prev.multiplier+multiplier)/2 : 0;
    timeline.push({timeMs,multiplier,distance});
  }
  push(0,sections[0]?.speedMultiplier ?? 1);
  for (let i=1; i<sections.length; i++) {
    const a=sections[i-1], b=sections[i];
    if (a.speedMultiplier===b.speedMultiplier || b.startMs>=durationMs) continue;
    const half=Math.min(600,(a.endMs-a.startMs)/2,(b.endMs-b.startMs)/2,(durationMs-b.startMs)/2);
    push(b.startMs-half,a.speedMultiplier);
    push(b.startMs+half,b.speedMultiplier);
  }
  push(durationMs,timeline.at(-1)!.multiplier);
  return timeline;
}

export function visualDistanceAt(timeline: readonly SpeedPoint[], ms: number) {
  if (!timeline.length) return ms;
  let lo=0,hi=timeline.length;
  while (lo+1<hi) {
    const mid=(lo+hi)>>1;
    if (timeline[mid].timeMs<=ms) lo=mid;
    else hi=mid;
  }
  const a=timeline[lo], b=timeline[lo+1], dt=ms-a.timeMs;
  const slope=b && dt>0 ? (b.multiplier-a.multiplier)/(b.timeMs-a.timeMs) : 0;
  return a.distance+dt*(a.multiplier+dt*slope/2);
}

function curve(sections: RhythmSection[], end: number) {
  return buildSpeedTimeline(sections,end).map(({timeMs,multiplier})=>({timeMs,multiplier}));
}

function lanePicker(seed: string, lanes: number) {
  let state = 71, last=0, direction=1, index=0;
  for (const char of seed) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  return () => {
    if (index++%4===0) {
      state=(Math.imul(state,1664525)+1013904223)>>>0;
      direction=state%2 ? 1 : -1;
      last=(last+1+Math.floor(state/4294967296*(lanes-1)))%lanes;
    } else last=(last+direction+lanes)%lanes;
    return last;
  };
}

// Seconds at the playback boundary, integer milliseconds throughout the chart.
export function generateMusicChart(seed: string, analysis: RhythmAudioAnalysis,
  lines: readonly {time:number}[], duration: number, difficulty: RhythmDifficulty): RhythmChart {
  const {bpm,sections,onsets,durationMs}=analysis;
  const end=Math.min(duration*1000 || durationMs,durationMs);
  const {lanes}=DIFFICULTY_META[difficulty], nextLane=lanePicker(seed,lanes);
  const notes: RhythmNote[]=[];
  const factor={easy:1.55,normal:1,hard:.68}[difficulty];
  let section=0, previous=-Infinity, strong=0;
  for (let i=0; i<onsets.length; i++) {
    const o=onsets[i], {timeMs,strength}=o;
    if (timeMs<Math.min(500,end*.1) || timeMs>end-80) continue;
    while (section+1<sections.length && sections[section+1].startMs<=timeMs) section++;
    const part=sections[section];
    if (!part) break;
    const {chorus,energy}=part;
    const quiet=!chorus && energy<.38;
    const gap=Math.max(105,60000/bpm*factor*(chorus?.39:quiet?1.36:.78));
    if (timeMs-previous<gap || strength<(chorus?.07:quiet?.34:.18)*factor) continue;
    // Never let a weak upbeat consume the slot for the kick immediately after it.
    const next=onsets[i+1];
    if (next && next.timeMs-timeMs<gap && next.strength>strength*1.65) continue;
    const accent=!!o.accent || (chorus && (strength>.62 || (o.band==='low' && strength>.4)));
    const lane=nextLane();
    notes.push({timeMs,lane,accent,energy});
    if (chorus && accent && difficulty!=='easy' && strong++%(difficulty==='hard'?2:4)===0)
      notes.push({timeMs,lane:(lane+lanes/2)%lanes,accent,energy});
    previous=timeMs;
  }
  if (!notes.length) return generateAutoChart(seed,lines,end/1000,difficulty);
  return {lanes,notes,bpm,source:'audio',sections,speedCurve:curve(sections,end)};
}

export function generateAutoChart(seed: string, lines: readonly {time:number}[], duration: number,
  difficulty: RhythmDifficulty): RhythmChart {
  const {lanes,density}=DIFFICULTY_META[difficulty];
  const end=Math.min(14_400_000,Math.floor(duration*1000));
  const notes: RhythmNote[]=[], sections: RhythmSection[]=[];
  const nextLane=lanePicker(seed,lanes);
  // Estimate local lyric density over eight seconds. Sparse or missing lyrics
  // retain a playable instrumental pulse between anchors.
  let left=0,right=0;
  for (let startMs=0; startMs<end; startMs+=4000) {
    while (left<lines.length && lines[left].time*1000<startMs-2000) left++;
    while (right<lines.length && lines[right].time*1000<startMs+6000) right++;
    const count=right-left;
    const energy=count?Math.min(.96,.34+.115*count):.28;
    const chorus=energy>=.68;
    sections.push({startMs,endMs:Math.min(end,startMs+4000),energy,chorus,
      speedMultiplier:chorus?1.3:count?1.02:.89});
  }
  let lyric=0,section=0,grid=Math.min(1200,end*.25);
  for (let i=0; grid<end-Math.min(400,end*.2); i++) {
    while (sections[section+1]?.startMs<=grid) section++;
    const {energy,chorus}=sections[section];
    const step=1000/density/(chorus?1.35:energy<.38?.91:1);
    while (lyric<lines.length && lines[lyric].time*1000<grid-step*.29) lyric++;
    const anchor=lines[lyric]?.time*1000;
    const timeMs=Math.round(anchor<=grid+step*.29?anchor:grid);
    if (timeMs>end) break;
    const lane=nextLane(), accent=chorus && i%4===0;
    notes.push({lane,timeMs,energy,accent});
    if (difficulty==='hard' && i%8===7) notes.push({timeMs,lane:(lane+3)%lanes,energy,accent});
    grid+=step;
  }
  return {notes,lanes,source:'lyric',sections,speedCurve:curve(sections,end)};
}

function normalize(notes: RhythmNote[], lanes: number, duration = 14400): RhythmChart {
  const ordered = notes
    .filter((n) => Number.isFinite(n.timeMs) && n.timeMs >= 0 && n.timeMs <= duration * 1000)
    .sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane);
  const clean = ordered.filter((n, i) => !i || n.timeMs !== ordered[i - 1].timeMs || n.lane !== ordered[i - 1].lane);
  if (!clean.length || clean.length > 50000) throw Error('谱面无有效音符或超过 5 万个音符');
  return {lanes, notes: clean};
}

export function parseOsuManiaChart(text: string, lanes: number, duration?: number): RhythmChart {
  if (!/^Mode\s*:\s*3\s*$/im.test(text)) throw Error('请选择 osu!mania 模式谱面');
  const section = text.split(/^\[HitObjects\]\s*$/im)[1]?.split(/^\[/m)[0] || '';
  const notes: RhythmNote[] = [];
  for (const line of section.split(/\r?\n/)) {
    const [x, , timeMs, type] = line.split(',', 4).map(Number);
    if (x >= 0 && x <= 512 && type & 129)
      notes.push({timeMs: Math.round(timeMs), lane: Math.min(lanes - 1, Math.floor((x * lanes) / 512))});
  }
  return normalize(notes, lanes, duration);
}

// Import tap and hold/roll heads. Integrate BPM changes and stops in beat order.
export function parseStepManiaChart(raw: string, lanes: number, duration?: number): RhythmChart {
  const text = raw.replace(/\/\/[^\n]*/g, '');
  const field = (key: string) => new RegExp('#' + key + '\\s*:\\s*([^;]+);', 'i').exec(text)?.[1] || '';
  const pairs = (key: string) =>
    field(key)
      .split(',')
      .map((x) => x.split('=').map(Number))
      .filter(([beat, v]) => Number.isFinite(beat) && Number.isFinite(v) && v > 0)
      .sort((a, b) => a[0] - b[0]);
  const bpms = pairs('BPMS'),
    stops = pairs('STOPS');
  const charts = Array.from(text.matchAll(/#NOTES\s*:([^;]+);/gi), (m) =>
    m[1].split(':').slice(5).join(':').trim()
  ).filter(Boolean);
  const rows = charts.find((chart) => chart.split(/[\s,]/, 1)[0].length === lanes) || charts[0];
  if (!bpms.length || !rows) throw Error('缺少 StepMania 节拍或音符');
  let bpm = bpms[0][1],
    cursor = 0,
    seconds = -Number(field('OFFSET')),
    b = 0,
    s = 0;
  const notes: RhythmNote[] = [];
  rows.split(',').forEach((measure, m) => {
    const lines = measure.trim().split(/\s+/);
    lines.forEach((row, i) => {
      const beat = 4 * (m + i / lines.length);
      while (b < bpms.length && bpms[b][0] <= beat) {
        const [next, value] = bpms[b++];
        seconds += ((next - cursor) * 60) / bpm;
        cursor = next;
        bpm = value;
      }
      while (s < stops.length && stops[s][0] < beat) seconds += stops[s++][1];
      const timeMs = Math.round(1000 * (seconds + ((beat - cursor) * 60) / bpm));
      for (let x = 0; x < row.length; x++)
        if (/[124]/.test(row[x])) notes.push({timeMs, lane: Math.floor(((x + 0.5) * lanes) / row.length)});
    });
  });
  return normalize(notes, lanes, duration);
}

export function parseImportedChart(name: string, text: string, difficulty: RhythmDifficulty, duration?: number) {
  if (text.length > 1_000_000) throw Error('谱面不能超过 1 MB');
  const lanes = DIFFICULTY_META[difficulty].lanes;
  if (/\.osu$/i.test(name)) return parseOsuManiaChart(text, lanes, duration);
  if (/\.sm$/i.test(name)) return parseStepManiaChart(text, lanes, duration);
  throw Error('仅支持 .osu 或 .sm 文件');
}
