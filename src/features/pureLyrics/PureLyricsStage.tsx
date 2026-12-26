import {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import type {TrackView, LyricLineView} from '../../ui/types';
import {flushSync} from 'react-dom';
import {drawPlaylistGrid} from '../../ui/playlistTransition';
import {activeLyricIndex} from '../../core/lyrics';
import {analyzeTrack, type AnalysisStage} from './audioAnalysis';
import {recordingFor, recordingIdentity} from '../recording';
import {
  type RhythmLiveState,
  type RhythmAudioAnalysis,
  type RhythmChart,
  type PureLyricsPrefs,
  type RhythmDifficulty,
  type RhythmJudgement,
  type PureLyricsFxId,
} from './types';
import {
  bindKey,
  readAudioAnalysisCache,
  saveAudioAnalysisCache,
  DEFAULT_KEY_BINDINGS,
  DIFFICULTY_META,
  keyCodeLabel,
  MEDAL_META,
  medalForScore,
  PURE_LYRICS_FX_LIST,
  clearCustomChart,
  readCustomChart,
  saveCustomChart,
  recordId,
  savePrefs,
  saveRhythmRecordIfQualified,
  toggleMedalPinned,
  useRhythmRecords,
} from './storage';
import {
  computeRhythmScore,
  generateMusicChart,
  buildSpeedTimeline,
  visualDistanceAt,
  generateAutoChart,
  judgeHitOffset,
  parseImportedChart,
  JUDGEMENT_WINDOWS,
} from './rhythmEngine';
import {FxButton, MedalBadge} from './MedalBadge';
import {Breakdown} from './RhythmMedalsShelf';
import './PureLyricsStage.css';

export function PureLyricsFxBar({
  mode,
  reduced,
  layout = 'strip',
  onSelect,
}: {
  mode: PureLyricsFxId;
  reduced: boolean;
  layout?: 'strip' | 'rail';
  onSelect?: (fxMode: PureLyricsFxId) => void;
}) {
  const [error, setError] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const cancel = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    if (layout === 'rail') return;
    const strip = ref.current!;
    const align = () => {
      const button = strip.querySelector<HTMLElement>('[aria-pressed=true]');
      if (button) strip.scrollLeft = button.offsetLeft - (strip.clientWidth - button.offsetWidth) / 2;
    };
    const observer = new ResizeObserver(align);
    observer.observe(strip);
    align();
    return () => observer.disconnect();
  }, [mode, layout]);
  useLayoutEffect(() => () => cancel.current?.(), []);
  function choose(fxMode: PureLyricsFxId) {
    if (mode === fxMode) {
      onSelect?.(fxMode);
      return;
    }
    if (cancel.current) return;
    const swap = () => {
      try {
        savePrefs({fxMode});
        setError('');
      } catch (err) {
        setError(String(err));
      }
    };
    const strip = ref.current!,
      host = strip.closest<HTMLElement>('.mobile-full-player') || strip.parentElement!;
    const scene = () => host.querySelector<HTMLElement>('.fx-stage,.is-theme-window');
    const previous = scene();
    const grid = document.createElement('canvas'),
      ctx = grid.getContext('2d');
    if (
      !previous ||
      !ctx ||
      reduced ||
      document.hidden ||
      document.documentElement.dataset.uiMotion === 'reduced' ||
      matchMedia('(prefers-reduced-motion:reduce)').matches
    ) {
      swap();
      onSelect?.(fxMode);
      return;
    }
    // Cover only the player content. Transport, exit and focus stay available.
    grid.className = 'fx-cover';
    grid.setAttribute('aria-hidden', 'true');
    const bounds = host.getBoundingClientRect(),
      top = layout === 'rail' ? 0 : strip.getBoundingClientRect().bottom - bounds.top;
    grid.width = host.clientWidth;
    grid.height = Math.max(1, host.clientHeight - top - (host.classList.contains('mobile-full-player') ? 0 : 90));
    grid.style.top = top + 'px';
    host.appendChild(grid);
    onSelect?.(fxMode);
    previous.inert = true;
    let frame = 0,
      committed = false;
    const finish = () => {
      cancelAnimationFrame(frame);
      grid.remove();
      previous.inert = false;
      const current = scene();
      if (current) current.inert = false;
      cancel.current = null;
      document.removeEventListener('visibilitychange', finish);
    };
    cancel.current = finish;
    document.addEventListener('visibilitychange', finish);
    const start = performance.now();
    function tick(now: number) {
      const ms = now - start;
      drawPlaylistGrid(ctx!, grid.width, grid.height, committed ? (ms - 180) / 210 : ms / 180, !committed);
      if (ms >= 180 && !committed) {
        committed = true;
        try {
          flushSync(swap);
          const next = scene();
          if (next) next.inert = true;
        } catch (err) {
          finish();
          throw err;
        }
      }
      if (ms >= 390) finish();
      else frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
  }
  return (
    <div ref={ref} className={`fx-strip${layout === 'rail' ? ' is-rail' : ''}`} role="group" aria-label="歌词特效">
      {error && <span role="alert">{error}</span>}
      {PURE_LYRICS_FX_LIST.map(([fxMode, label]) => (
        <FxButton
          key={fxMode}
          variant="ghost"
          data-fx={fxMode}
          aria-pressed={mode === fxMode}
          onClick={(e) => {
            choose(fxMode);
            if (e.detail) e.currentTarget.blur();
          }}
        >
          {label}
        </FxButton>
      ))}
    </div>
  );
}
type StageProps = {
  platform: 'desktop' | 'mobile';
  prefs: PureLyricsPrefs;
  track: TrackView;
  duration: number;
  position: number;
  playing: boolean;
  lines: LyricLineView[];
  reduced: boolean;
  lyricOffset?: number;
  translation?: boolean;
};
export function PureLyricsStage(props: StageProps) {
  const {
    platform,
    track,
    lines,
    prefs: {fxMode},
    position,
    lyricOffset,
    reduced,
    playing,
  } = props;
  const index = activeLyricIndex(lines, position, lyricOffset);
  const id = recordingIdentity(track as Parameters<typeof recordingIdentity>[0]);
  const line = lines[index];
  const caption = line?.text || track.title;
  const [system, setSystem] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const query = matchMedia('(prefers-reduced-motion: reduce)'),
      update = () => setSystem(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return (
    <div className={'fx-stage ' + platform} data-effect={fxMode} data-reduced={system || reduced}>
      {fxMode === 'rhythm' ? (
        <RhythmGame key={id + recordingIdentity(recordingFor(track as Parameters<typeof recordingFor>[0]))} {...props} id={id} caption={caption} reduced={system || reduced} />
      ) : (
        <Visual
          mode={fxMode}
          caption={caption}
          translation={props.translation !== false ? line?.translation : undefined}
          index={index}
          reduced={system || reduced}
          playing={playing}
        />
      )}
    </div>
  );
}

type Point = [number, number];
function bolt(a: Point, b: Point, depth: number): Point[] {
  if (!depth) return [a, b];
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    noise = (Math.random() - 0.5) * 0.64;
  const mid: Point = [a[0] + dx * 0.5 + noise * dy, a[1] + dy * 0.5 - noise * dx];
  return [...bolt(a, mid, depth - 1), ...bolt(mid, b, depth - 1).slice(1)];
}

function Visual({
  mode,
  caption,
  translation,
  index,
  reduced,
  playing,
}: {
  mode: PureLyricsFxId;
  caption: string;
  translation?: string;
  index: number;
  reduced: boolean;
  playing: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const previous = useRef<Point[]>([]);
  const active = useRef(playing);
  const resume = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    active.current = playing;
    if (playing && !reduced) resume.current?.();
  }, [playing, reduced]);
  useEffect(() => {
    const canvas = ref.current!,
      c = canvas.getContext('2d');
    if (!c) return;
    let frame = 0;
    const resize = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      const w = canvas.clientWidth,
        h = canvas.clientHeight,
        x = w / 2,
        y = h / 2;
      if (!w || !h) return;
      const scale = Math.min(2, devicePixelRatio, 1800 / Math.max(w, h));
      canvas.width = w * scale;
      canvas.height = h * scale;
      c.scale(scale, scale);
      const length = Math.hypot(w, h),
        r = Math.min(w, h),
        turn = Math.PI * 2;
      const rand = Math.random;
      const seeds = Array.from({length: 160}, () => [rand(), rand(), rand(), rand()]);
      const strike = bolt([w * (0.2 + rand() * 0.6), 0], [x, h], 7);
      const branches = strike
        .filter((_, i) => i % 15 === 4)
        .map((p) => bolt(p, [p[0] + (rand() - 0.5) * w * 0.72, p[1] + h * 0.29], 5));
      const path = (points: Point[], color: string, width = 1, fill = false) => {
        c.beginPath();
        for (const p of points) c.lineTo(...p);
        if (fill) {
          c.fillStyle = color;
          c.fill();
        } else {
          c.strokeStyle = color;
          c.lineWidth = width;
          c.stroke();
        }
      };
      const ring = (radius: number, color: string, width: number, angle = 0, arc = turn) => {
        c.beginPath();
        c.arc(x, y, radius, angle, angle + arc);
        c.strokeStyle = color;
        c.lineWidth = width;
        c.stroke();
      };
      const dots: Point[] = [];
      const old = previous.current;
      if (mode === 'particle') {
        const mask = document.createElement('canvas');
        mask.width = w;
        mask.height = h;
        const ctx = mask.getContext('2d')!;
        const font = Math.min(r * 0.21, 88, (w * 1.4) / Math.max(1, Array.from(caption).length));
        ctx.font = '900 ' + font + 'px system-ui';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(caption, x, y, w * 0.89);
        const data = ctx.getImageData(0, 0, w, h).data,
          step = Math.max(2, Math.round(font / 22));
        for (let j = 0; j < h; j += step)
          for (let i = 0; i < w; i += step) if (data[(j * w + i) * 4 + 3] > 70) dots.push([i, j]);
        previous.current = dots;
      }
      const start = performance.now();
      let elapsed = 0,
        last = start;
      function draw(now: number) {
        if (!c) return;
        if (active.current || elapsed < 1150) elapsed += Math.max(0, Math.min(80, now - last));
        last = now;
        const t = reduced ? 1.3 : elapsed / 1000,
          p = Math.min(t * 1.3, 1),
          burst = (1 - p) ** 2;
        c.clearRect(0, 0, w, h);
        c.save();
        if (mode === 'particle') {
          const k = p * p * (3 - 2 * p);
          c.globalCompositeOperation = 'lighter';
          c.globalAlpha = Math.min(1, Math.max(0, (1.03 - t) * 4));
          for (let i = 0; i < dots.length; i++) {
            const [a, b] = old[i % old.length] || dots[i],
              [u, v] = dots[i],
              [s, d] = seeds[i % 160];
            const angle = Math.atan2(b - y, a - x) + s * 3 - 1.5;
            const spread = Math.sin(p * Math.PI) * r * (0.18 + d * 0.6);
            c.fillStyle = i % 3 ? '#79dcff' : '#ffe6b8';
            c.fillRect(a + (u - a) * k + Math.cos(angle) * spread, b + (v - b) * k + Math.sin(angle) * spread, 2, 2);
          }
          c.globalAlpha = burst;
          ring(p * length * 0.55, '#b5edff', 2 + 9 * burst);
        } else if (mode === 'slash') {
          const move = Math.max(index, 0) % 5;
          c.translate(x, y);
          c.rotate(-0.18);
          c.font = 'italic 1000 ' + r * 0.91 + 'px serif';
          c.textAlign = 'center';
          c.fillStyle = '#ffceb619';
          c.fillText(['斩', '破', '闪', '裂', '逆'][move], 0, r * 0.32);
          c.rotate(0.18);
          const angles = [[0.52], [Math.PI - 0.52], [0], [0.57, -0.57], [-0.95]][move];
          angles.forEach((angle) => {
            c.save();
            c.rotate(angle);
            const tip = length * (Math.min(1, t * 6) - 0.5);
            c.shadowBlur = 20;
            c.shadowColor = '#ff4934';
            c.globalAlpha = 0.18 + 0.82 * burst;
            path(
              [
                [tip - length, -2],
                [tip, -8 - burst * 22],
                [tip - length * 0.4, 6],
              ],
              '#ff482e',
              1,
              true
            );
            path(
              [
                [tip - length, 0],
                [tip, 0],
              ],
              '#fff4d5',
              2 + burst * 6
            );
            c.shadowBlur = 0;
            c.globalAlpha = 0.14 + burst * 0.86;
            for (const [a, b, d] of seeds) {
              const u = (a - 0.5) * w + Math.min(t, 1) * w * 0.28,
                v = (b - 0.5) * r * (0.15 + p);
              path(
                [
                  [u, v],
                  [u - 24 * d, v - (b - 0.5) * 12],
                ],
                '#ffc37b',
                1 + d * 2
              );
            }
            c.restore();
          });
        } else if (mode === 'glitch') {
          c.shadowColor = '#1cfaff';
          c.shadowBlur = 9;
          for (let side of [-1, 1])
            for (let i = 0; i < 19; i++) {
              const v = (((i + t * 4) % 19) / 19) ** 3;
              path(
                [
                  [x, y],
                  [w * (i / 7 - 0.78), y + side * h * 0.64],
                ],
                '#31ccff4a'
              );
              path(
                [
                  [0, y + side * y * v],
                  [w, y + side * y * v],
                ],
                '#37d7ff9a',
                1 + v
              );
            }
          for (let i = 0; i < 8; i++) {
            const a = seeds[(i + Math.floor(t * 12)) % 160],
              v = a[1] * h;
            c.fillStyle = i % 2 ? '#ff117d77' : '#14faff66';
            c.fillRect(a[0] * w, v, w * 0.4, a[2] * (3 + burst * 22));
            path(bolt([a[0] * w, v], [a[0] * w + w * 0.18, v], 4), '#cefaff88');
          }
        } else if (mode === 'mirai') {
          c.globalCompositeOperation = 'lighter';
          for (let i = 0; i < 6; i++) {
            const u = (w * (i + 0.5)) / 6,
              v = u + Math.cos(i * 2 + t) * w * 0.6;
            const beam = c.createLinearGradient(u, 0, v, h);
            beam.addColorStop(0, i % 2 ? '#37ffde91' : '#ef5edd7a');
            beam.addColorStop(1, '#45aaff00');
            c.fillStyle = beam;
            c.beginPath();
            c.moveTo(u, 0);
            c.lineTo(v - r * 0.2, h);
            c.lineTo(v + r * 0.2, h);
            c.fill();
          }
          for (let i = 0; i < 6; i++) {
            const a = t * 0.45 + (i * turn) / 6;
            ring(r * 0.38, '#48ffe4', 3, a, 0.83);
            ring(r * 0.41, '#ff95ee', 2, -a, 0.46);
            path(
              [0, 1, 2, 0].map(
                (k) =>
                  [x + r * 0.36 * Math.cos(a + (k * turn) / 3), y + r * 0.36 * Math.sin(a + (k * turn) / 3)] as Point
              ),
              '#61ffe734'
            );
          }
          for (const [a, b, d] of seeds) {
            c.save();
            c.translate(a * w, ((b + 1 - ((t * 0.08) % 1)) * h) % h);
            c.rotate(t + d * 6);
            c.fillStyle = d > 0.5 ? '#59ffdfa8' : '#ff75e5a6';
            c.fillRect(0, 0, d * 8, 4);
            c.restore();
          }
        } else if (mode === 'thunder') {
          const flash = burst * (0.5 + 0.5 * Math.cos(t * 24));
          c.fillStyle = 'rgba(202,220,255,' + flash * 0.36 + ')';
          c.fillRect(0, 0, w, h);
          c.shadowColor = '#508cff';
          c.shadowBlur = 18;
          c.globalAlpha = 0.35 + flash * 0.65;
          for (const branch of branches) path(branch, '#89b7ff', 1.6);
          path(strike, '#396dee', 6 + flash * 14);
          path(strike, 'white', 2 + flash * 5);
        } else if (mode === 'ink') {
          c.translate(x, y);
          c.rotate(-0.32);
          const wash = 1 - (1 - p) ** 4;
          for (const [a, b, d, e] of seeds) {
            c.beginPath();
            c.fillStyle = d > 0.92 ? '#b13121a8' : '#211e1b45';
            c.ellipse(
              (a - 0.5) * w * wash,
              (b - 0.5) * h * 0.87 * wash,
              r * (0.002 + 0.04 * e ** 6),
              r * 0.014 * d,
              0,
              0,
              turn
            );
            c.fill();
            c.fillStyle = '#31282209';
            c.fillRect(-x * a, (b - 0.5) * r * 0.25, w * 0.8 * wash, d * 4);
          }
          c.rotate(0.42);
          c.globalAlpha = wash;
          c.fillStyle = '#b53526';
          c.fillRect(w * 0.27, r * 0.21, 36, 38);
          c.fillStyle = '#fff2d7';
          c.font = 'bold 24px serif';
          c.fillText('音', w * 0.27 + 6, r * 0.21 + 27);
        } else if (mode === 'shatter') {
          c.translate(x, y);
          for (const [a, b, d, e] of seeds) {
            const angle = a * turn,
              dist = r * (0.1 + b) * Math.min(1.5, t * 1.6);
            c.save();
            c.rotate(angle);
            c.translate(dist, 0);
            c.transform(Math.cos(t * 4 + d * 6), Math.sin(t + e), 0.35, Math.sin(t * 3 + b * 6), 0, 0);
            const size = r * (0.03 + d * 0.16);
            const points: Point[] = [
              [0, 0],
              [size, -size * 0.45],
              [size * 0.7, size * 0.3],
              [0, 0],
            ];
            const gradient = c.createLinearGradient(0, 0, size, size * 0.3);
            gradient.addColorStop(0, '#eeffffcc');
            gradient.addColorStop(0.48, '#78beff23');
            gradient.addColorStop(1, '#e9abff91');
            c.fillStyle = gradient;
            c.beginPath();
            for (const point of points) c.lineTo(...point);
            c.fill();
            path(points, '#bff3ffaa');
            c.restore();
          }
        } else if (mode === 'manga') {
          c.translate(x, y);
          c.rotate(t * 0.12);
          for (const [a, b, d] of seeds) {
            c.rotate(a * turn);
            path(
              [
                [length, 0],
                [r * (0.14 + b * 0.35), 0],
                [length, 4 + d * 36],
              ],
              b > 0.83 ? '#fff' : '#090810',
              1,
              true
            );
          }
          c.rotate(-t * 0.12 - 0.14);
          c.translate((index % 2 ? 1 : -1) * w * burst, 0);
          for (const side of [-1, 1])
            path(
              [
                [-w, side * r * 0.21],
                [w, side * r * 0.25],
                [w, side * r * 0.36],
                [-w, side * r * 0.31],
              ],
              '#fff',
              1,
              true
            );
          c.fillStyle = '#090810';
          c.fillRect(-w, -r * 0.18, w * 2, r * 0.36);
        }
        c.restore();
        if (!reduced && (active.current || elapsed < 1150)) frame = requestAnimationFrame(draw);
      }
      draw(start);
      resume.current = () => {
        cancelAnimationFrame(frame);
        last = performance.now();
        frame = requestAnimationFrame(draw);
      };
    });
    resize.observe(canvas);
    return () => {
      resize.disconnect();
      cancelAnimationFrame(frame);
      resume.current = null;
    };
  }, [caption, index, mode, reduced]);
  return (
    <>
      <canvas ref={ref} aria-hidden="true" />
      <div className="fx-caption" key={mode + index} data-copy={caption}>
        {mode === 'mirai' && caption.length < 100
          ? Array.from(caption).map((ch, i) => (
              <span key={i} style={{animationDelay: i * 35 + 'ms'}}>
                {ch}
              </span>
            ))
          : caption}
        {translation && <small>{translation}</small>}
      </div>
    </>
  );
}

function initial(totalNotes: number): RhythmLiveState {
  return {
    totalNotes,
    perfect: 0,
    great: 0,
    good: 0,
    miss: 0,
    maxCombo: 0,
    combo: 0,
    score: 0,
    scoreRatio: 0,
    accuracy: 0,
    fullCombo: false,
  };
}
type GameProps = StageProps & {id: string; caption: string};
const stages = {
  caching: '读取音频缓存', decoding: '解码音轨波形', analyzing: '识别鼓点与高潮段落', ready: '已缓存专属谱面',
};
type DesktopPlayer = typeof import('../../core/player').player;

function useAnalysis({track,platform}: GameProps, imported: boolean) {
  const recording=recordingFor(track as Parameters<typeof recordingFor>[0]);
  const key=recordingIdentity(recording);
  const desktop=useRef<DesktopPlayer | null>(null);
  const [data,setData]=useState<RhythmAudioAnalysis|null>(()=>readAudioAnalysisCache(key));
  const [cached,setCached]=useState(!!data);
  const [skipped,skip]=useState(false);
  const [progress,report]=useState<{stage:AnalysisStage;percent:number}|null>(
    imported || data ? null : {stage:'caching',percent:0});
  const [retry,request]=useState(0);
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    let alive=true;
    if (platform==='desktop') void import('../../core/player').then(({player})=>{
      if (alive) desktop.current=player;
    }).catch(()=>{});
    return ()=>{alive=false;};
  },[platform]);
  useEffect(()=>{
    if (imported || (data && !retry)) {report(null);return;}
    const controller=new AbortController(), {signal}=controller;
    const fail=()=>{setFailed(true);report(null);};
    const timeout=setTimeout(()=>{controller.abort();fail();},60000);
    let finish=0;
    async function run() {
      setFailed(false);
      report({stage:'caching',percent:0});
      try {
        let url=track.audioUrl || '';
        if (platform==='desktop') {
          const {player}=await import('../../core/player');
          if (player.snapshot.track?.id===track.id) url=player.activeAudioUrl || url;
        }
        signal.throwIfAborted();
        const result=await analyzeTrack(recording,platform==='mobile',url,!!retry,signal,
          (stage,percent)=>{if (!signal.aborted && stage!=='ready') report({stage,percent});});
        signal.throwIfAborted();
        if (result.version!==1 || result.onsets.length<2 || !result.sections.length) throw Error();
        const stored=saveAudioAnalysisCache(key,result);
        setCached(stored);
        setData(result);
        report({stage:'ready',percent:100});
        finish=window.setTimeout(()=>report(null),300);
      } catch {
        if (!signal.aborted) fail();
      } finally {clearTimeout(timeout);}
    }
    void run();
    return ()=>{controller.abort();clearTimeout(timeout);clearTimeout(finish);};
    // Identity changes remount RhythmGame. Difficulty and playback ticks must not restart decoding.
  },[key,platform,imported,retry]);
  return {data,cached,desktop,skipped,skip,progress,failed,reanalyze:()=>{skip(false);request(n=>n+1);}};
}

function RhythmGame(props: GameProps) {
  const {
    id,
    lines,
    duration,
    prefs: {difficulty},
    track,
  } = props;
  const [custom, setCustom] = useState(() => readCustomChart(id));
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const analysis=useAnalysis(props,!!custom);
  const music=analysis.skipped?null:analysis.data;
  const length = duration || track.duration || 0;
  const source = useMemo(() => {
    if (custom) {
      try {
        return {chart: parseImportedChart(custom.name, custom.text, difficulty, length || undefined)};
      } catch (e) {
        return {error: String(e)};
      }
    }
    if (music) return {chart: generateMusicChart(id,music,lines,length,difficulty)};
    return {chart: generateAutoChart(id, lines, length || Math.max(180, (lines.at(-1)?.time || 0) + 4), difficulty)};
  }, [custom, id, difficulty, length, lines,music]);
  const request = useRef(0);
  const [version, bump] = useState(0);
  useLayoutEffect(
    () => () => {
      request.current++;
    },
    [difficulty, length]
  );
  const [busy, setBusy] = useState(false);
  async function load(file?: File) {
    const token = ++request.current;
    try {
      setBusy(true);
      if (!file) {
        clearCustomChart(id);
        setCustom(null);
      } else {
        if (file.size > 1_000_000) throw Error('谱面不能超过 1 MB');
        const text = await file.text();
        if (token !== request.current) return;
        parseImportedChart(file.name, text, difficulty, length || undefined);
        saveCustomChart(id, file.name, text);
        setCustom({name: file.name, text});
      }
      bump((n) => n + 1);
      setError('');
    } catch (e) {
      if (token === request.current) setError(String(e));
    } finally {
      if (token === request.current) setBusy(false);
    }
  }
  useEffect(() => setBusy(false), [difficulty, length]);
  if (!custom && analysis.progress && !analysis.skipped) {
    const {stage,percent}=analysis.progress;
    return <div className="fx-game fx-preparation">
      <div className="fx-precache">
        <div className="fx-wave" aria-hidden="true">{Array.from({length:11},(_,i)=>
          <i key={i} style={{height:12+Math.sin(i*2.1)**2*27,animationDelay:-i*.13+'s'}} />)}</div>
        <strong role="status">{stage==='ready' && !analysis.cached?'专属谱面已就绪':stages[stage]}</strong>
        <div><progress max="100" value={percent} aria-label="音频分析进度"/><b>{percent}%</b></div>
        <FxButton variant="ghost" onClick={()=>analysis.skip(true)}>先直接试玩</FxButton>
      </div>
    </div>;
  }
  return (
    <Highway
      analysis={analysis}
      {...props}
      chart={source.chart ?? {lanes: DIFFICULTY_META[difficulty].lanes, notes: []}}
      key={difficulty + '-' + (custom?.name ?? source.chart?.source) + '-' + version}
      open={open}
      toggle={() => setOpen((value) => !value)}
      issue={error || source.error}
      custom={custom?.name}
      load={load}
      busy={busy}
    />
  );
}

function Highway({
  analysis,
  prefs,
  platform,
  id,
  track,
  position,
  playing,
  caption,
  reduced,
  chart,
  open,
  toggle,
  issue,
  custom,
  load,
  busy,
}: GameProps & {
  analysis: ReturnType<typeof useAnalysis>;
  chart: RhythmChart;
  open: boolean;
  toggle: () => void;
  issue?: string;
  custom?: string;
  load: (file?: File) => void;
  busy: boolean;
}) {
  const {difficulty, keys, offsetMs, speed} = prefs;
  const canvas = useRef<HTMLCanvasElement>(null),
    root = useRef<HTMLDivElement>(null);
  const hud = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState(() => initial(chart.notes.length));
  const [status, setStatus] = useState('');
  const [capture, setCapture] = useState<number | null>(null);
  const [message, setMessage] = useState('');
  const [feedback, feedbackText] = useState('');
  const game = useRef({chart, state: initial(chart.notes.length), cursor: 0, used: new Set<number>(), feedbackAt: 0});
  const clock = useRef({position, playing, at: performance.now(), correction:0});
  const bursts=useRef<{lane:number;at:number;color:string}[]>([]);
  const [chorus,setChorus]=useState(false);
  const input = useRef(new Map<string, number>());
  const settings = useRef({offsetMs, speed, reduced});
  const notes = game.current;
  const store = (patch: Partial<PureLyricsPrefs>) => {
    try {
      savePrefs(patch);
      setMessage('');
    } catch (e) {
      setMessage(String(e));
    }
  };
  function reset() {
    notes.state = initial(chart.notes.length);
    notes.chart = chart;
    notes.cursor = 0;
    notes.used.clear();
    setLive(notes.state);
    setStatus('');
    feedbackText('');
  }
  useLayoutEffect(() => {
    if (position < clock.current.position - 0.25) reset();
    const old=clock.current, at=performance.now();
    const drift=old.position*1000+Math.min(1200,at-old.at)+old.correction-position*1000;
    const correction=playing && old.playing && Math.abs(drift)<=70 ? drift : 0;
    clock.current = {position, playing, at, correction};
  }, [position, playing]);
  useLayoutEffect(() => {
    settings.current = {offsetMs, speed, reduced};
    if (!notes.cursor && !notes.used.size && chart !== notes.chart) {
      notes.chart = chart;
      if (notes.state.totalNotes !== chart.notes.length) reset();
    }
  }, [chart, offsetMs, speed, reduced]);
  function time(frame=false) {
    const player=analysis.desktop.current;
    if (player && player.snapshot.track?.id===track.id && Number.isFinite(player.currentTimeMs))
      return player.currentTimeMs-settings.current.offsetMs;
    const sample = clock.current;
    if (frame && Math.abs(sample.correction)>12) sample.correction*=.82;
    return (
      sample.position * 1000 + sample.correction +
      (sample.playing ? Math.min(1200, performance.now() - sample.at) : 0) -
      settings.current.offsetMs
    );
  }
  function publish(judgement: RhythmJudgement, count = 1) {
    const s = notes.state;
    s[judgement] += count;
    s.combo = judgement === 'miss' ? 0 : s.combo + 1;
    s.maxCombo = Math.max(s.combo, s.maxCombo);
    Object.assign(s, computeRhythmScore(s));
    setLive({...s});
    notes.feedbackAt = performance.now();
    feedbackText(judgement.toUpperCase());
    if (s.score >= 500000) {
      try {
        if (
          saveRhythmRecordIfQualified({...s, trackIdentity: id, title: track.title, artist: track.artist, difficulty})
        )
          setStatus('已保存');
      } catch {
        setStatus('保存失败');
      }
    }
  }
  function expire(ms: number) {
    let misses = 0;
    const list = notes.chart.notes;
    while (notes.cursor < list.length) {
      if (!notes.used.delete(notes.cursor)) {
        if (ms - list[notes.cursor].timeMs <= JUDGEMENT_WINDOWS.good) break;
        misses++;
      }
      notes.cursor++;
    }
    if (misses) publish('miss', misses);
  }
  function light(token: string, lane?: number) {
    const pads = root.current?.querySelectorAll('.fx-pad');
    if (lane === undefined) input.current.delete(token);
    else input.current.set(token, lane);
    const held = new Set(input.current.values());
    pads?.forEach((button, i) => button.classList.toggle('held', held.has(i)));
  }
  function hit(lane: number, token: string) {
    if (!clock.current.playing || input.current.has(token) || document.hidden || root.current?.closest('[inert]'))
      return;
    light(token, lane);
    const ms = time(),
      list = notes.chart.notes;
    expire(ms);
    let nearest = -1,
      delta = Infinity;
    for (let i = notes.cursor; i < list.length && list[i].timeMs <= ms + 135; i++) {
      const d = Math.abs(list[i].timeMs - ms);
      if (list[i].lane === lane && !notes.used.has(i) && d < delta) {
        delta = d;
        nearest = i;
      }
    }
    if (nearest >= 0) {
      notes.used.add(nearest);
      if (!settings.current.reduced) bursts.current.push({lane,at:performance.now(),
        color:list[nearest].accent?'#ffe5a2':lane%2?'#ff98d9':'#7cfbff'});
      publish(judgeHitOffset(delta));
    }
  }
  useEffect(() => {
    const clear = () => {
      input.current.clear();
      light('');
      setCapture(null);
    };
    const down = (e: KeyboardEvent) => {
      if (
        root.current?.closest('[inert]') ||
        e.defaultPrevented ||
        e.isComposing ||
        e.ctrlKey ||
        e.altKey ||
        e.metaKey ||
        document.hidden
      )
        return;
      const target = e.target instanceof Element ? e.target : null;
      if (
        target?.closest('input,textarea,select,[contenteditable=true],dialog,[role=dialog]') ||
        document.querySelector('.listening-lyric-controls[open]') ||
        document.querySelector('dialog[open],[role=dialog]:not([aria-hidden=true])')
      )
        return;
      if (e.key === 'Escape' && open) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (capture !== null) setCapture(null);
        else toggle();
        return;
      }
      if (platform !== 'desktop') return;
      if (capture !== null) {
        if (e.key === 'Tab') {
          setCapture(null);
          return;
        }
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.repeat) return;
        try {
          const next = bindKey(keys[difficulty], capture, e.code);
          store({keys: {...keys, [difficulty]: next}});
          setCapture(null);
        } catch (err) {
          setMessage(String(err));
        }
        return;
      }
      if (target?.closest('button:focus-visible') && e.code === 'Space') return;
      const lane = keys[difficulty].indexOf(e.code);
      if (lane < 0) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) hit(lane, e.code);
    };
    const up = (e: KeyboardEvent) => {
      if (input.current.has(e.code)) light(e.code);
    };
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', clear);
    document.addEventListener('visibilitychange', clear);
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('blur', clear);
      document.removeEventListener('visibilitychange', clear);
    };
  }, [capture, open, keys, difficulty, platform]);
  useEffect(() => {
    if (!open) {
      setCapture(null);
      setMessage('');
    }
  }, [open]);
  useEffect(() => {
    const el = canvas.current!,
      ctx = el.getContext('2d')!;
    let w = 0,
      h = 0,
      frame = 0;
    const resize = new ResizeObserver(() => {
      w = el.clientWidth;
      h = el.clientHeight;
      const dpr = Math.min(devicePixelRatio, 2);
      el.width = w * dpr;
      el.height = h * dpr;
      ctx.scale(dpr, dpr);
    });
    resize.observe(el);
    let previous: RhythmChart | null=null, section=0, peak=false;
    let timeline: ReturnType<typeof buildSpeedTimeline>=[];
    const capsule=(x:number,y:number,width:number,height:number,fill:string|CanvasGradient)=>{
      ctx.beginPath();
      ctx.roundRect(x,y,width,height,height/2);
      ctx.fillStyle=fill;
      ctx.fill();
    };
    let alive = true;
    const draw = () => {
      if (!alive || !root.current) return;
      const ms = time(true);
      if (clock.current.playing) expire(ms);
      const {notes:list,lanes,sections=[],bpm=120}=notes.chart;
      if (previous!==notes.chart) {
        previous=notes.chart;
        timeline=buildSpeedTimeline(sections,sections.at(-1)?.endMs || 0);
        section=0;
      }
      while (section>0 && sections[section].startMs>ms) section--;
      while (sections[section+1]?.startMs<=ms) section++;
      const current=sections[section];
      if (peak!==!!current?.chorus) {peak=!!current?.chorus;setChorus(peak);}
      const energy=String(current?.energy??.35);
      if (root.current.style.getPropertyValue('--energy')!==energy)
        root.current.style.setProperty('--energy',energy);
      const travel = DIFFICULTY_META[difficulty].travel / settings.current.speed;
      const edge=h-19, unit=w/lanes, reduced=settings.current.reduced;
      const distance=visualDistanceAt(timeline,ms);
      const beat=reduced ? .5 : (.5+.5*Math.cos(ms*bpm*Math.PI/30000))**4;
      ctx.clearRect(0,0,w,h);
      const divider=ctx.createLinearGradient(0,0,0,h);
      divider.addColorStop(0,'#b6dfff00');
      divider.addColorStop(1,'#bbeaff55');
      ctx.fillStyle=divider;
      for (let i=1;i<lanes;i++) ctx.fillRect(unit*i,0,1,edge);
      const held=new Set(input.current.values());
      for (let i=0;i<lanes;i++) {
        const x=i*unit, tint=i%2?'#ff95ce':'#71ebff';
        if (held.has(i)) {
          const beam=ctx.createLinearGradient(0,edge*.12,0,edge);
          beam.addColorStop(0,tint+'00');
          beam.addColorStop(1,tint+(reduced?'44':'a0'));
          ctx.fillStyle=beam;
          ctx.fillRect(x,0,unit,edge);
        }
        ctx.shadowColor=tint;
        ctx.shadowBlur=reduced?0:6+beat*9;
        capsule(x+4,edge-9,unit-8,18,tint+'35');
        capsule(x+7,edge-2,unit-14,4,held.has(i)?'#fff':tint);
        ctx.shadowBlur=0;
      }
      for (let i=notes.cursor;i<list.length;i++) {
        const {lane,timeMs,accent}=list[i];
        const delta=visualDistanceAt(timeline,timeMs)-distance;
        if (delta>travel*1.12) break;
        if (notes.used.has(i)) continue;
        const y=edge*(1-delta/travel), x=unit*lane+5, width=unit-10;
        const height=Math.min(20,Math.max(13,unit*.17));
        const tint=accent?'#ffbf54':lane%2?'#ff68bf':'#3bcaff';
        if (accent && !reduced) {
          const tail=ctx.createLinearGradient(0,y-46,0,y);
          tail.addColorStop(0,'#ffca6300');
          tail.addColorStop(1,'#ffdc8266');
          ctx.fillStyle=tail;
          ctx.fillRect(x+6,y-46,width-12,46);
        }
        const glass=ctx.createLinearGradient(0,y-height/2,0,y+height/2);
        glass.addColorStop(0,accent?'#fff9db':lane%2?'#ffd2ff':'#c3ffff');
        glass.addColorStop(.58,tint);
        glass.addColorStop(1,accent?'#ff8b51':lane%2?'#bd68ff':'#5075ff');
        ctx.shadowColor=tint;
        ctx.shadowBlur=reduced?0:accent?18:10;
        capsule(x,y-height/2,width,height,glass);
        ctx.shadowBlur=0;
        capsule(x+6,y-height/2+2,width-12,2,'#ffffffbe');
        if (accent) {
          ctx.fillStyle='#fff';
          ctx.font='bold 23px system-ui';
          ctx.textAlign='center';
          ctx.fillText('✦',x+width/2,y+8);
        }
      }
      const now=performance.now();
      bursts.current=bursts.current.filter(b=>!reduced && now-b.at<420);
      for (const burst of bursts.current) {
        const t=(now-burst.at)/420, x=unit*(burst.lane+.5);
        ctx.globalAlpha=1-t;
        ctx.strokeStyle=burst.color;
        ctx.lineWidth=3-2*t;
        ctx.beginPath();
        ctx.ellipse(x,edge,10+t*unit*.66,6+t*36,0,0,Math.PI*2);
        ctx.stroke();
        for (let i=0;i<12;i++) {
          const angle=(i+.5)*Math.PI/12, r=(50+i%4*20)*Math.sqrt(t);
          capsule(x+Math.cos(angle)*r,edge-Math.sin(angle)*r+t*t*27,3,3,i%2?'white':burst.color);
        }
      }
      ctx.globalAlpha=1;
      if (notes.feedbackAt && performance.now() - notes.feedbackAt > 500) {
        feedbackText('');
        notes.feedbackAt = 0;
      }
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => {
      alive = false;
      resize.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);
  const tier = medalForScore(live.score, live.fullCombo);
  return (
    <div className="fx-game" data-chorus={chorus} ref={root}>
      <div ref={hud} className="fx-head">
        <FxButton
          className="fx-hud"
          aria-label="得分、记录与设置"
          aria-expanded={open}
          onClick={(e) => {
            toggle();
            if (e.detail) e.currentTarget.blur();
          }}
        >
          <b>{live.score.toLocaleString()}</b>
          <span>{(live.accuracy * 100).toFixed(1)}%</span>
          <span>{live.combo} 连击</span>
          <strong>{tier ? MEDAL_META[tier].rank : '—'}</strong>
          {status && <small>{status}</small>}
          {chart.bpm && <span className="fx-bpm">{chart.bpm} BPM</span>}
          {chorus && <span className="fx-peak">高潮</span>}
          <span>{open ? '▴' : '▾'}</span>
        </FxButton>
        <div className="fx-now">{issue || caption}</div>
      </div>
      <div className="fx-road">
        <canvas ref={canvas} aria-hidden="true" />
        <output key={notes.feedbackAt} className="fx-hit" data-hit={feedback}>{feedback}
          {live.combo>1 && <strong>{live.combo}<small>COMBO</small></strong>}
        </output>
      </div>
      <div className="fx-pads" data-ui-sound="off">
        {keys[difficulty].map((code, i) => (
          <FxButton
            key={i}
            className="fx-pad"
            aria-label={'轨道 ' + (i + 1)}
            onPointerDown={(e) => {
              if (e.button === 0) {
                e.preventDefault();
                if (e.isTrusted) e.currentTarget.setPointerCapture(e.pointerId);
                hit(i, 'p' + e.pointerId);
              }
            }}
            onPointerUp={(e) => light('p' + e.pointerId)}
            onPointerCancel={(e) => light('p' + e.pointerId)}
            onLostPointerCapture={(e) => light('p' + e.pointerId)}
            onClick={(e) => {
              if (!e.detail) {
                hit(i, 'tap');
                light('tap');
              }
            }}
          >
            {platform === 'desktop' ? <kbd>{keyCodeLabel(code)}</kbd> : <span>{i + 1}</span>}
          </FxButton>
        ))}
      </div>
      {open && (
        <aside
          className="fx-drawer"
          aria-label="音游成绩与设置"
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) setCapture(null);
          }}
          onPointerDown={(e) => {
            if (!(e.target as Element).closest('[aria-label^="设置轨道"]')) setCapture(null);
          }}
        >
          <div className="fx-row">
            <strong>成绩与设置</strong>
            <FxButton
              variant="icon"
              aria-label="关闭成绩与设置"
              onClick={() => {
                toggle();
                hud.current?.querySelector('button')?.focus();
              }}
            >
              ×
            </FxButton>
          </div>
          <Breakdown live={live} />
          <div className="fx-row fx-levels">
            {(Object.keys(DIFFICULTY_META) as RhythmDifficulty[]).map((d) => (
              <FxButton key={d} aria-pressed={d === difficulty} onClick={() => store({difficulty: d})}>
                {DIFFICULTY_META[d].name} {DIFFICULTY_META[d].lanes}键
              </FxButton>
            ))}
          </div>
          {!custom && <div className="fx-analysis">
            <span>{analysis.progress ? stages[analysis.progress.stage]+' '+analysis.progress.percent+'%' :
              analysis.data ? (analysis.cached?'已缓存音乐节拍':'音乐节拍')+' · '+analysis.data.bpm+' BPM' : '歌词节奏谱'}</span>
            {analysis.data && analysis.skipped ?
              <FxButton onClick={()=>{analysis.skip(false);toggle();}}>切换音乐谱面</FxButton> :
              <FxButton disabled={!!analysis.progress} onClick={()=>{analysis.reanalyze();toggle();}}>重新分析节拍</FxButton>}
            {analysis.failed && <small>音频暂不可用，继续使用当前谱面</small>}
          </div>}
          {platform === 'desktop' && (
            <>
              <div className="fx-row">
                {keys[difficulty].map((code, i) => (
                  <FxButton
                    key={i}
                    aria-label={'设置轨道 ' + (i + 1)}
                    aria-pressed={capture === i}
                    onClick={() => {
                      setCapture(i);
                      setMessage('');
                    }}
                  >
                    {capture === i ? '按键…' : keyCodeLabel(code)}
                  </FxButton>
                ))}
              </div>
              <FxButton
                variant="ghost"
                onClick={() => {
                  setCapture(null);
                  store({keys: {...keys, [difficulty]: DEFAULT_KEY_BINDINGS[difficulty]}});
                }}
              >
                恢复默认按键
              </FxButton>
            </>
          )}
          {message && <p role="alert">{message}</p>}
          <label>
            滚动速度 {speed.toFixed(1)}×
            <input
              type="range"
              min=".7"
              max="1.8"
              step=".1"
              value={speed}
              onChange={(e) => store({speed: +e.target.value})}
            />
          </label>
          <label>
            音频偏移 {offsetMs} ms
            <input
              type="range"
              min="-250"
              max="250"
              step="5"
              value={offsetMs}
              onChange={(e) => store({offsetMs: +e.target.value})}
            />
          </label>
          <label>
            导入谱面 · .osu / .sm
            <input
              type="file"
              accept=".osu,.sm"
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void load(file);
                e.target.value = '';
              }}
            />
          </label>
          {custom && (
            <FxButton loading={busy} onClick={() => void load()}>
              恢复自动谱面 · {custom}
            </FxButton>
          )}
          {issue && <p role="alert">{issue}</p>}
          <RecordList />
        </aside>
      )}
    </div>
  );
}

function RecordList() {
  const records = useRhythmRecords();
  const [error, setError] = useState('');
  return (
    <div className="fx-records">
      {!records.length && <p>达到 50 万分自动保存奖牌</p>}
      {error && <p role="alert">{error}</p>}
      {records.map((r) => (
        <div key={recordId(r)} className="fx-row">
          <MedalBadge record={r} />
          <span title={r.title}>
            {r.title}
            <small>
              {r.score.toLocaleString()} · {(r.accuracy * 100).toFixed(1)}%
            </small>
          </span>
          <FxButton
            aria-pressed={r.pinnedToHome}
            onClick={() => {
              try {
                toggleMedalPinned(recordId(r));
                setError('');
              } catch (e) {
                setError(String(e));
              }
            }}
          >
            {r.pinnedToHome ? '取消首页展示' : '展示到首页'}
          </FxButton>
        </div>
      ))}
    </div>
  );
}
