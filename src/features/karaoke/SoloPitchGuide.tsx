import {useId, useMemo} from 'react';
import type {KaraokeLyricLine, PitchFrame} from './contracts';

const width = 620, height = 160, guide = 158, inset = 48, pixelsPerMs = .077;
const names = ['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'];
const noteName = (midi: number) => `${names[midi % 12]}${Math.floor(midi / 12) - 1}`;

export default function SoloPitchGuide({lyrics,elapsed,frames,active=false}:{lyrics:readonly KaraokeLyricLine[];elapsed:number;frames:readonly PitchFrame[];active?:boolean}) {
  const gradient = useId();
  const chart = useMemo(() => {
    const notes = lyrics.flatMap(line => line.notes);
    let low = 127, high = 0;
    for (const note of notes) {low = Math.min(low,note.midi);high = Math.max(high,note.midi);}
    return {notes,low:Math.max(0,low-3),high:Math.min(127,Math.max(low+6,high+3))};
  }, [lyrics]);
  if (!chart.notes.length) return <section className="solo-pitch-empty"><h4>音高轨 · 准备你的舞台</h4><p>点击“开始演唱”自动分析音高表，或导入/生成曲谱。</p></section>;
  const x = (time: number) => guide + (time-elapsed)*pixelsPerMs;
  const y = (midi: number) => 12 + (chart.high - Math.max(chart.low,Math.min(chart.high,midi))) / Math.max(1,chart.high-chart.low) * (height-24);
  const visible = chart.notes.filter(note => x(note.endMs) >= inset && x(note.startMs) <= width);
  const valid = frames.filter(frame => frame.midi !== null && Number.isFinite(frame.midi) && frame.confidence >= .55 && x(frame.atMs) >= inset && x(frame.atMs) <= width && frame.atMs <= elapsed);
  const latestFrame = valid[valid.length-1];
  const activeNote = chart.notes.find(note=>elapsed >= note.startMs && elapsed < note.endMs);
  const delta = active && latestFrame && activeNote && elapsed-latestFrame.atMs<=350 ? latestFrame.midi!-activeNote.midi : undefined;
  const state = delta === undefined ? 'waiting' : Math.abs(delta)<=1.5 ? 'hit' : delta>0 ? 'high' : 'low';
  const segments: PitchFrame[][] = [];
  for (const frame of valid) {
    const previous = segments[segments.length-1];
    if (!previous || frame.atMs-previous[previous.length-1].atMs>260) segments.push([frame]);
    else previous.push(frame);
  }
  const pathFor = (segment: PitchFrame[]) => {
    let path = `M${x(segment[0].atMs)},${y(segment[0].midi!)}`;
    for (let i=1;i<segment.length;i++) {
      const previous=segment[i-1],current=segment[i],middle=(x(previous.atMs)+x(current.atMs))/2;
      path+=` C${middle},${y(previous.midi!)} ${middle},${y(current.midi!)} ${x(current.atMs)},${y(current.midi!)}`;
    }
    return path;
  };
  const step = Math.max(2,Math.ceil((chart.high-chart.low)/5));
  const levels: number[] = [];
  for (let midi = chart.low; midi <= chart.high; midi+=step) levels.push(midi);
  return <figure className="solo-pitch-guide" data-pitch-state={state}>
    <figcaption><strong>音高轨</strong><span className="solo-pitch-feedback" data-state={state}>{state==='hit'?'音准命中':state==='high'?'略高 ↑':state==='low'?'略低 ↓':active?'等待你的声音':'跟随音符开唱'}</span></figcaption>
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="横向为时间，纵向为音高，音符通过竖线时开唱" preserveAspectRatio="none">
      <defs><linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--solo-accent)"/><stop offset="1" stopColor="var(--solo-accent)" stopOpacity=".15"/></linearGradient></defs>
      {levels.map(midi => <g key={midi}><text x={4} y={y(midi)+4}>{noteName(midi)}</text><line x1={inset} x2={width} y1={y(midi)} y2={y(midi)}/></g>)}
      {visible.map((note,index) => <rect key={`${note.startMs}:${note.midi}:${index}`} className={note===activeNote ? `is-current ${state==='hit'?'is-hit':''}` : undefined} x={Math.max(inset,x(note.startMs))} y={y(note.midi)-4} width={Math.max(1,Math.min(width,x(note.endMs))-Math.max(inset,x(note.startMs)))} height={8} rx={3}/>)}
      {segments.map((segment,index)=><path key={index} className="solo-pitch-trail" d={pathFor(segment)}/>)}
      {latestFrame && elapsed-latestFrame.atMs<=350 && <circle className="solo-pitch-head" cx={x(latestFrame.atMs)} cy={y(latestFrame.midi!)} r={4.5}/>}
      <line className="solo-playhead" stroke={`url(#${gradient})`} x1={guide} x2={guide} y1={5} y2={height}/>
      <path className="solo-playhead-marker" d={`M${guide-5},1 L${guide+5},1 L${guide},8 Z`}/>
    </svg>
    <small>音符经过竖线时开唱 · 声线越贴近音符，音准越稳</small>
  </figure>;
}
