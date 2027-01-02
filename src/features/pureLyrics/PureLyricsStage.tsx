import {RotateCcw} from 'lucide-react';
import {type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import type {TrackView, LyricLineView} from '../../ui/types';
import {flushSync} from 'react-dom';
import {drawPlaylistGrid} from '../../ui/playlistTransition';
import {activeLyricIndex} from '../../core/lyrics';
import {analyzeTrack, type AnalysisStage} from './audioAnalysis';
import {recordingFor, recordingIdentity} from '../recording';
import {
  MANGA_THEME_PRESETS,
  type MangaTheme,
  type MangaShotSpec,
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
      host = strip.closest<HTMLElement>('.mobile-full-player, .yz-sticker.is-expanded') || strip.parentElement!;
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
    grid.height = Math.max(1, host.clientHeight - top - (layout === 'rail' || host.classList.contains('mobile-full-player') ? 0 : 90));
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
    prefs: {fxMode, mangaTheme},
    position,
    lyricOffset,
    reduced,
    playing,
  } = props;
  const index = activeLyricIndex(lines, position, lyricOffset);
  const id = recordingIdentity(track as Parameters<typeof recordingIdentity>[0]);
  const line = lines[index];
  const caption = line?.text || track.title;
  const shot = fxMode === 'manga' ? selectMangaShot(index) : undefined;
  const [system, setSystem] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const query = matchMedia('(prefers-reduced-motion: reduce)'),
      update = () => setSystem(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return (
    <div className={'fx-stage ' + platform} data-effect={fxMode} data-reduced={system || reduced}
      data-layout={shot?.layout} data-direction={shot?.dir} data-playing={shot && playing}
      style={shot && mangaStyle(mangaTheme, shot)}>
      {shot ? (
        <>
          <MangaColorBar theme={mangaTheme}/>
          <MangaPage key={id + '/' + index} theme={mangaTheme} shot={shot} caption={caption}
            translation={props.translation !== false ? line?.translation : undefined}/>
        </>
      ) : fxMode === 'rhythm' ? (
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

const mangaShots: readonly MangaShotSpec[] = [
  {layout: 'slash-band', dir: 'from-left', angleDeg: -10, focus: [.84, .24], enterX: -70, enterY: 12, enterScale: 1},
  {layout: 'reverse-slash', dir: 'from-right', angleDeg: 10, focus: [.16, .26], enterX: 70, enterY: 12, enterScale: 1},
  {layout: 'stepped-split', dir: 'from-top', angleDeg: -5, focus: [.36, .68], enterX: 0, enterY: -56, enterScale: .95},
  {layout: 'corner-wedge', dir: 'from-bottom-right', angleDeg: 13, focus: [.87, .86], enterX: 44, enterY: 38, enterScale: .76},
  {layout: 'cinema-impact', dir: 'zoom-slam', angleDeg: 0, focus: [.5, .5], enterX: 0, enterY: 0, enterScale: 1.55},
  {layout: 'dive-cut', dir: 'from-top-right', angleDeg: -13, focus: [.13, .78], enterX: 58, enterY: -52, enterScale: .9},
  {layout: 'z-fold', dir: 'from-bottom-left', angleDeg: 7, focus: [.73, .32], enterX: -50, enterY: 40, enterScale: .86},
  {layout: 'starburst-plaque', dir: 'split-open', angleDeg: -4, focus: [.5, .49], enterX: 0, enterY: 0, enterScale: .08},
];

export function selectMangaShot(index: number) {
  return mangaShots[Math.max(0, Math.trunc(index) || 0) % mangaShots.length];
}

function mangaStyle(theme: MangaTheme, shot: MangaShotSpec) {
  return {
    '--manga-bg': theme.bg, '--manga-accent': theme.accent,
    '--manga-ink': theme.ink, '--manga-paper': theme.paper,
    '--manga-angle': shot.angleDeg + 'deg',
    '--manga-enter-x': shot.enterX + 'cqw', '--manga-enter-y': shot.enterY + 'cqh',
    '--manga-enter-scale': shot.enterScale,
  } as CSSProperties;
}

const paletteNames = ['炽红热血', '电光钴蓝', '紫电暗潮', '疾风翠刃', '烈阳金闪', '极简墨韵'];
function MangaColorBar({theme}: {theme: MangaTheme}) {
  const [error, setError] = useState('');
  function choose(mangaTheme: MangaTheme) {
    try {
      savePrefs({mangaTheme});
      setError('');
    } catch {
      setError('配色未保存，请检查本地存储空间或权限');
    }
  }
  return (
    <div className="manga-color-bar" role="group" aria-label="漫画配色">
      <div className="manga-presets">
        {MANGA_THEME_PRESETS.map((item, i) => (
          <FxButton key={item.presetId} variant="icon" data-preset={item.presetId}
            aria-label={paletteNames[i]} title={paletteNames[i]} aria-pressed={theme.presetId === item.presetId}
            onClick={() => choose(item)}>
            <span style={{background: 'linear-gradient(135deg,' + item.accent + ' 38%,' + item.bg + ' 39%)'}}/>
          </FxButton>
        ))}
      </div>
      <div className="manga-edit">
        {(['bg', 'accent'] as const).map(key => (
          <label key={key}>
            <span style={{background: theme[key]}}/>
            {key === 'bg' ? '背景' : '高光'}
            <input type="color" aria-label={key === 'bg' ? '背景色' : '强调色'} value={theme[key]}
              onChange={event => choose({...theme, presetId: 'custom', [key]: event.currentTarget.value})}/>
          </label>
        ))}
        <FxButton variant="ghost" aria-label="恢复默认配色" onClick={() => choose(MANGA_THEME_PRESETS[0])}>
          <RotateCcw size={15} aria-hidden="true"/>重置
        </FxButton>
      </div>
      {error && <span role="alert">{error}</span>}
    </div>
  );
}

// Draw in CSS pixels. The fixed print layer and moving cutout only repaint on
// changes of shot, text metrics, viewport or palette, never on playback ticks.
function drawManga(back: HTMLCanvasElement, plate: HTMLCanvasElement, text: HTMLElement,
  theme: MangaTheme, shot: MangaShotSpec) {
  const w = back.clientWidth, h = back.clientHeight;
  if (!w || !h) return;
  const scale = Math.min(devicePixelRatio, 2, 2000 / Math.max(w, h));
  const {bg, accent, ink, paper} = theme;
  const a = back.getContext('2d'), b = plate.getContext('2d');
  if (!a || !b) return;
  for (const ctx of [a, b]) {
    ctx.canvas.width = Math.ceil(w * scale);
    ctx.canvas.height = Math.ceil(h * scale);
    ctx.scale(scale, scale);
  }
  const r = Math.min(w, h), diagonal = Math.hypot(w, h), turn = Math.PI * 2;
  const polygon = (ctx: CanvasRenderingContext2D, color: string, points: Point[]) => {
    ctx.beginPath();
    for (const point of points) ctx.lineTo(...point);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  };
  const {layout, focus: [fx, fy]} = shot;
  a.fillStyle = bg;
  a.fillRect(0, 0, w, h);
  // Offset colour fields with a graduated screen-tone in opposing corners.
  const mirror = fx < .5;
  a.save();
  if (mirror) { a.translate(w, 0); a.scale(-1, 1); }
  polygon(a, accent, [[0, 0], [w * .64, 0], [w * .22, h * .27], [w * .34, h * .26], [0, h * .48]]);
  polygon(a, ink, [[w, h], [w * .28, h], [w, h * .71]]);
  const pitch = Math.max(8, r / 66);
  for (const corner of [0, 1]) {
    a.beginPath();
    for (let y = 0; y < h * .39; y += pitch) {
      for (let x = 0; x < w * .55; x += pitch) {
        const size = pitch * .44 * (1 - x / (w * .55) - y / (h * .39));
        if (size < .5) continue;
        const dx = corner ? w - x : x, dy = corner ? h - y : y;
        a.moveTo(dx + size, dy);
        a.arc(dx, dy, size, 0, turn);
      }
    }
    a.fillStyle = corner ? accent : ink;
    a.fill();
  }
  a.restore();
  a.save();
  a.translate(w * fx, h * fy);
  const rays = layout === 'stepped-split' || layout === 'z-fold' ? 26 : 88;
  for (let i = 0; i < rays; i++) {
    a.rotate(turn / rays);
    const start = r * (.075 + ((i * 37) % 19) / 55);
    const tip = diagonal * (.56 + (i % 7) * .08);
    const edge = tip * (i % 6 === 0 ? .042 : .004 + (i % 5) * .003);
    polygon(a, i % 7 === 0 ? paper : i % 3 ? ink : accent, [[start, 0], [tip, -edge], [tip, 0]]);
  }
  if (layout === 'cinema-impact') {
    for (const radius of [.39, .42]) {
      a.strokeStyle = paper;
      a.lineWidth = radius === .39 ? 7 : 2;
      a.beginPath();
      a.arc(0, 0, r * radius, 0, turn);
      a.stroke();
    }
  }
  a.restore();

  b.translate(w / 2, h / 2);
  b.rotate(shot.angleDeg * Math.PI / 180);
  const d = Math.max(r * .125, text.offsetHeight / 2 + 16);
  const cut = Math.max(9, r * .035);
  const strip = (color: string, y: number, height: number) => {
    b.fillStyle = color;
    b.fillRect(-diagonal, y, diagonal * 2, height);
  };
  const band = (color: string, points: Point[]) => polygon(b, color, points);
  const L = w * .58;
  switch (layout) {
    case 'slash-band':
      for (const sign of [-1, 1]) {
        b.save();
        b.scale(sign, sign);
        strip(paper, d, cut);
        strip(ink, d + cut, 4);
        band(paper, [[-L, d + cut * 1.6], [L, d + cut * 1.2], [L, d + cut * 1.5], [-L, d + cut * 2.7]]);
        b.restore();
      }
      break;
    case 'reverse-slash':
      band(paper, [[-L,-d-cut*3], [L,-d-cut*.4], [L,d+cut*2], [-L,d+cut*.45]]);
      band(accent, [[-L,-d-cut*2], [L,-d], [-L,-d]]);
      band(ink, [[-L,d+cut*3], [L,d+cut*2.3], [L,d+cut*3.8]]);
      break;
    case 'stepped-split':
      for (const sign of [1, -1]) {
        b.save();
        b.scale(sign, sign);
        const step: Point[] = [[-L,d-2], [-L,d+cut*3], [-w*.12,d+cut*3], [-w*.06,d+cut],
          [w*.25,d+cut], [w*.3,d+cut*2], [L,d+cut*2], [L,d-2]];
        b.translate(0, cut*.45);
        band(paper, step);
        b.translate(0, -cut*.45);
        band(ink, step);
        b.restore();
      }
      break;
    case 'corner-wedge':
      band(paper, [[-L,-d-cut*4], [L,-d-cut*.2], [L,d+cut*.2], [-L,d+cut*4]]);
      band(ink, [[-L,-d-cut*3], [L,-d], [L,d], [-L,d+cut*3]]);
      for (let i = 0; i < 5; i++) {
        const x = w * (.35 - i * .17);
        band(i % 2 ? paper : accent, [[x,d+cut*2], [x-cut,d+cut*3], [x-w*.35,d+cut*(4+i)]]);
      }
      break;
    case 'cinema-impact':
      for (const sign of [1,-1]) {
        const teeth: Point[] = [[-L,sign*d]];
        for (let i = 0; i <= 48; i++)
          teeth.push([L * (i / 24 - 1), sign * (d + cut * (i%2 ? 1 : 2 + i%5))]);
        teeth.push([L,sign*d]);
        band(paper, teeth);
        strip(ink, sign*d-cut*.6, cut*1.2);
        strip(accent, sign*d-2, 4);
      }
      break;
    case 'dive-cut':
      for (const sign of [-1,1]) {
        b.save();
        b.scale(sign, sign);
        strip(paper, d, cut*2);
        strip(ink, d+cut*.5, cut*.8);
        strip(ink, d+cut*2, 5);
        for (let i = 0; i < 7; i++) {
          const y = d + cut * (2.6 + i*.53);
          band(i%2 ? accent : paper, [[L,y], [L,y+cut*.32], [w*(i*.11-.4),y]]);
        }
        b.restore();
      }
      break;
    case 'z-fold':
      for (const sign of [1,-1]) {
        b.save();
        b.scale(sign, sign);
        const fold: Point[] = [[-L,d-1], [L,d-1], [L,d+cut], [-w*.12,d+cut],
          [w*.2,d+cut*5], [-L,d+cut*2.5], [-w*.08,d+cut*3], [-w*.35,d+cut*.5]];
        b.translate(0, cut*.75);
        band(ink, fold);
        b.translate(0, -cut*.35);
        band(accent, fold);
        b.translate(0, -cut*.4);
        band(paper, fold);
        b.restore();
      }
      break;
    case 'starburst-plaque': {
      for (const [color, size] of [[ink,1], [paper,.94], [accent,.84]] as const) {
        const spikes: Point[] = [];
        for (let i = 0; i < 40; i++) {
          const theta = turn * i / 40, reach = size * (i%2 ? .51 : .8 + (i%7)*.04);
          spikes.push([Math.cos(theta)*reach*w*.61, Math.sin(theta)*reach*(d+r*.31)]);
        }
        band(color, spikes);
      }
      const half = w * .47;
      band(paper, [[-half,-d], [half,-d-cut], [half-cut,d], [-half,d+cut]]);
      band(ink, [[-half+4,-d+4], [half-5,-d-cut+5], [half-cut-4,d-4], [-half+4,d+cut-5]]);
      return;
    }
  }
  strip(ink, -d, d*2);
}

function MangaPage({theme, shot, caption, translation}: {
  theme: MangaTheme; shot: MangaShotSpec; caption: string; translation?: string;
}) {
  const back = useRef<HTMLCanvasElement>(null);
  const plate = useRef<HTMLCanvasElement>(null);
  const text = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const canvas = back.current!, cutout = plate.current!, lyric = text.current!;
    const stage = canvas.parentElement!;
    const bar = stage.querySelector<HTMLElement>('.manga-color-bar')!;
    const tilt = Math.abs(Math.sin(shot.angleDeg * Math.PI / 180));
    const draw = () => {
      if (document.hidden || !canvas.clientHeight) return;
      const h = canvas.clientHeight;
      const top = bar.offsetTop + bar.offsetHeight + 8;
      const available = Math.max(1, h - top - 8);
      // Reserve room for the rotated corners even in short landscape windows.
      const width = Math.min(canvas.clientWidth * .76, tilt ? available * .55 / tilt : Infinity);
      lyric.style.width = width + 'px';
      lyric.style.maxHeight = Math.min(h * .42, available - width * tilt) + 'px';
      const extent = (lyric.offsetHeight + width * tilt) / 2;
      const shift = Math.max(0, top + extent - h / 2);
      stage.style.setProperty('--manga-shift', shift + 'px');
      drawManga(canvas, cutout, lyric, theme, shot);
    };
    let frame = 0;
    const schedule = () => {
      if (!document.hidden && !frame) frame = requestAnimationFrame(() => {
        frame = 0;
        draw();
      });
    };
    const visibility = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      stage.dataset.hidden = String(document.hidden);
      draw();
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(canvas);
    observer.observe(bar);
    observer.observe(lyric);
    document.addEventListener('visibilitychange', visibility);
    visibility();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', visibility);
      delete stage.dataset.hidden;
      stage.style.removeProperty('--manga-shift');
    };
  }, [theme, shot]);
  return <>
    <canvas ref={back} aria-hidden="true"/>
    <canvas ref={plate} className="manga-plate" aria-hidden="true"/>
    <div className="fx-caption" ref={text} data-long={caption.length > 24 || (translation?.length ?? 0) > 32}>
      {caption}
      {translation && <small>{translation}</small>}
    </div>
  </>;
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
    const startCanvas = () => {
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
      let strike = bolt([w * (0.2 + rand() * 0.6), 0], [x, h], 7);
      let branches = strike
        .filter((_, i) => i % 15 === 4)
        .map((p) => bolt(p, [p[0] + (rand() - 0.5) * w * 0.72, p[1] + h * 0.29], 5));
      let boltStep = -1;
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
        const dt = Math.max(0, Math.min(80, now - last));
        last = now;
        if (!document.hidden) {
          elapsed += active.current || elapsed < 1150 ? dt : dt * 0.38;
        }
        const t = reduced ? 1.3 : elapsed / 1000,
          p = Math.min(t * 1.3, 1),
          burst = (1 - p) ** 2;
        c.clearRect(0, 0, w, h);
        c.save();
        if (mode === 'particle') {
          const k = p * p * (3 - 2 * p);
          c.globalCompositeOperation = 'lighter';
          // Continuous drifting stardust & twinkling nebula motes
          for (let i = 0; i < seeds.length; i++) {
            const [a, b, d, e] = seeds[i];
            const driftX = (a * w + t * (10 + d * 24) * (e > 0.5 ? 1 : -1) + Math.sin(t * 0.9 + b * turn) * 28 + w * 4) % w;
            const driftY = (b * h - t * (16 + e * 38) + h * 4) % h;
            const twinkle = 0.28 + 0.72 * (0.5 + 0.5 * Math.sin(t * (2.2 + d * 4.5) + e * turn));
            const size = 1.2 + d * 2.8;
            c.globalAlpha = twinkle * (0.48 + 0.35 * burst);
            c.fillStyle = i % 5 === 0 ? '#ffe7b3' : i % 3 === 0 ? '#b7d4ff' : '#7ae3ff';
            c.beginPath();
            c.arc(driftX, driftY, size, 0, turn);
            c.fill();
            if (d > 0.84) {
              c.globalAlpha = twinkle * 0.35;
              path(
                [
                  [driftX - size * 3.2, driftY],
                  [driftX + size * 3.2, driftY],
                ],
                '#c7f4ff',
                1
              );
              path(
                [
                  [driftX, driftY - size * 3.2],
                  [driftX, driftY + size * 3.2],
                ],
                '#c7f4ff',
                1
              );
            }
          }
          // Subtle living cosmic orbital rings around the lyric
          const orbitBreath = 1 + Math.sin(t * 1.4) * 0.035;
          c.globalAlpha = 0.24 + 0.25 * burst;
          ring(r * 0.36 * orbitBreath, '#72d8ff', 1.6, t * 0.35, 1.85);
          ring(r * 0.42 / orbitBreath, '#ffe2b0', 1.2, -t * 0.25 + 1.2, 1.35);
          // Morphing burst particles on line arrival + gentle lingering halo shimmer
          const morphAlpha = Math.min(1, Math.max(0, (1.15 - t) * 3.2));
          if (morphAlpha > 0.01) {
            c.globalAlpha = morphAlpha;
            for (let i = 0; i < dots.length; i++) {
              const [a, b] = old[i % old.length] || dots[i],
                [u, v] = dots[i],
                [s, d] = seeds[i % 160];
              const angle = Math.atan2(b - y, a - x) + s * 3 - 1.5;
              const spread = Math.sin(p * Math.PI) * r * (0.18 + d * 0.6);
              c.fillStyle = i % 3 ? '#79dcff' : '#ffe6b8';
              c.fillRect(a + (u - a) * k + Math.cos(angle) * spread, b + (v - b) * k + Math.sin(angle) * spread, 2, 2);
            }
          } else if (dots.length) {
            const stride = Math.max(1, Math.floor(dots.length / 90));
            for (let i = 0; i < dots.length; i += stride) {
              const [u, v] = dots[i],
                [s, d, e] = seeds[i % 160];
              const phase = (t * (0.35 + d * 0.55) + s) % 1;
              c.globalAlpha = Math.sin(phase * Math.PI) * 0.58;
              c.fillStyle = i % 3 ? '#8be6ff' : '#ffe6b8';
              c.fillRect(u + Math.sin(t * 2 + e * 6) * 14, v - phase * r * 0.14, 2.2, 2.2);
            }
          }
          if (burst > 0.005) {
            c.globalAlpha = burst;
            ring(p * length * 0.55, '#b5edff', 2 + 9 * burst);
          }
        } else if (mode === 'slash') {
          const move = Math.max(index, 0) % 5;
          const pulse = 0.5 + 0.5 * Math.sin(t * 4.6);
          c.translate(x, y);
          c.save();
          c.rotate(-0.18 + Math.sin(t * 0.9) * 0.015);
          const kanjiScale = 1 + burst * 0.08 + Math.sin(t * 1.8) * 0.018;
          c.scale(kanjiScale, kanjiScale);
          c.font = 'italic 1000 ' + r * 0.91 + 'px serif';
          c.textAlign = 'center';
          c.fillStyle = `rgba(255,206,182,${(0.08 + 0.04 * pulse + 0.08 * burst).toFixed(3)})`;
          c.fillText(['斩', '破', '闪', '裂', '逆'][move], 0, r * 0.32);
          c.restore();
          const angles = [[0.52], [Math.PI - 0.52], [0], [0.57, -0.57], [-0.95]][move];
          angles.forEach((angle, idx) => {
            c.save();
            c.rotate(angle);
            const tip = length * (Math.min(1, t * 6) - 0.5);
            c.shadowBlur = 16 + 10 * pulse + 12 * burst;
            c.shadowColor = '#ff4934';
            c.globalAlpha = 0.24 + 0.14 * pulse + 0.62 * burst;
            path(
              [
                [tip - length, -2 - pulse * 1.5],
                [tip, -8 - burst * 22 - pulse * 3],
                [tip - length * 0.4, 6 + pulse * 1.5],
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
              1.8 + pulse * 1.6 + burst * 6
            );
            // Traveling blade glint sweeping continuously along the cut
            const glintX = (((t * 0.72 + idx * 0.43) % 1) - 0.5) * length;
            c.globalAlpha = 0.55 + 0.35 * pulse;
            path(
              [
                [glintX - length * 0.12, 0],
                [glintX + length * 0.12, 0],
              ],
              '#fff9e6',
              2.6 + burst * 4
            );
            c.shadowBlur = 0;
            // Continuously flowing sparks & embers (never clamped at t = 1)
            for (const [a, b, d, e] of seeds) {
              const flow = (a + t * (0.28 + d * 0.62)) % 1;
              const u = (flow - 0.5) * length * 1.05;
              const spread = (b - 0.5) * r * (0.22 + 0.78 * p) + Math.sin(t * (2.6 + e * 3) + a * turn) * 18;
              const flicker = 0.35 + 0.65 * Math.sin(t * (6 + d * 9) + e * turn) ** 2;
              c.globalAlpha = (0.24 + 0.58 * burst + 0.28 * flicker) * Math.sin(flow * Math.PI);
              const streak = 14 + d * 28 + burst * 16;
              path(
                [
                  [u, spread],
                  [u - streak, spread - (b - 0.5) * 10],
                ],
                e > 0.72 ? '#fff0c4' : '#ff9f5a',
                1 + d * 2.1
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
          const pulse = 0.5 + 0.5 * Math.sin(t * 7);
          for (let i = 0; i < 8; i++) {
            const a = seeds[(i + Math.floor(t * 12)) % 160],
              v = a[1] * h;
            c.fillStyle = i % 2 ? '#ff117d77' : '#14faff66';
            c.fillRect(a[0] * w, v, w * 0.4, a[2] * (4 + pulse * 6 + burst * 22));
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
          // Periodically re-crack the lightning bolt so high-voltage arcs stay alive continuously
          const nextStep = reduced ? 0 : Math.floor(t * 11);
          if (nextStep !== boltStep) {
            boltStep = nextStep;
            const anchorX = w * (0.26 + 0.48 * (0.5 + 0.5 * Math.sin(nextStep * 1.7 + index)));
            const targetX = x + Math.cos(nextStep * 2.3) * w * 0.16;
            strike = bolt([anchorX, 0], [targetX, h], 7);
            branches = strike
              .filter((_, i) => i % 15 === 4)
              .map((pt, bi) => bolt(pt, [pt[0] + Math.sin(nextStep * 3.1 + bi * 2.2) * w * 0.36, pt[1] + h * 0.28], 5));
          }
          const surge = Math.pow(Math.max(0, Math.sin(t * 2.4 + Math.sin(t * 5.7))), 6);
          const crackle = 0.5 + 0.5 * Math.cos(t * 24);
          const flash = Math.max(burst * crackle, surge * 0.62);
          // Storm cloud electric aura pulsing at top
          const storm = c.createRadialGradient(x, 0, 0, x, 0, Math.max(w, h) * 0.85);
          storm.addColorStop(0, `rgba(116,174,255,${(0.18 + flash * 0.34).toFixed(3)})`);
          storm.addColorStop(0.5, `rgba(42,76,168,${(0.08 + flash * 0.12).toFixed(3)})`);
          storm.addColorStop(1, 'rgba(8,14,34,0)');
          c.fillStyle = storm;
          c.fillRect(0, 0, w, h);
          if (flash > 0.05) {
            c.fillStyle = 'rgba(202,224,255,' + (flash * 0.28).toFixed(3) + ')';
            c.fillRect(0, 0, w, h);
          }
          c.shadowColor = '#508cff';
          c.shadowBlur = 16 + flash * 16;
          c.globalAlpha = 0.28 + 0.22 * crackle + flash * 0.5;
          for (const branch of branches) path(branch, '#89b7ff', 1.4 + flash * 1.4);
          path(strike, '#396dee', 5 + flash * 14);
          path(strike, '#f4f9ff', 1.8 + flash * 5.2);
          // Continuously rising & zig-zagging charged plasma sparks
          c.shadowBlur = 0;
          for (let i = 0; i < 90; i++) {
            const [a, b, d, e] = seeds[i];
            const rise = (b - t * (0.22 + d * 0.42) + 8) % 1;
            const px = a * w + Math.sin(t * (7 + e * 8) + i) * 18;
            const py = rise * h;
            const sparkA = (0.28 + 0.55 * flash + 0.35 * Math.sin(t * 15 + i * 2) ** 2) * Math.sin(rise * Math.PI);
            c.globalAlpha = Math.max(0, Math.min(1, sparkA));
            path(
              [
                [px, py],
                [px + (e - 0.5) * 14, py - 8 - d * 14],
              ],
              i % 3 === 0 ? '#ffffff' : '#85beff',
              1 + d * 1.6
            );
          }
        } else if (mode === 'ink') {
          c.translate(x, y);
          c.rotate(-0.32 + Math.sin(t * 0.35) * 0.025);
          const wash = 1 - (1 - p) ** 4;
          // Soft breathing ink-wash mist clouds drifting across xuan paper
          for (let i = 0; i < 5; i++) {
            const [a, b, d] = seeds[i * 7];
            const mx = (a - 0.5) * w * 0.75 + Math.sin(t * (0.28 + d * 0.25) + i * 1.9) * w * 0.14;
            const my = (b - 0.5) * h * 0.65 + Math.cos(t * (0.22 + d * 0.2) + i * 2.4) * h * 0.1;
            const rad = r * (0.24 + d * 0.26) * (0.94 + 0.08 * Math.sin(t * 0.8 + i));
            const cloud = c.createRadialGradient(mx, my, 0, mx, my, rad);
            cloud.addColorStop(0, i === 4 ? 'rgba(177,49,33,0.09)' : 'rgba(34,29,25,0.12)');
            cloud.addColorStop(1, 'rgba(34,29,25,0)');
            c.fillStyle = cloud;
            c.beginPath();
            c.arc(mx, my, rad, 0, turn);
            c.fill();
          }
          // Living calligraphic strokes & drifting sumi-e droplets / vermilion flecks
          for (let i = 0; i < seeds.length; i++) {
            const [a, b, d, e] = seeds[i];
            const swayX = Math.sin(t * (0.45 + d * 0.65) + e * turn) * r * (0.04 + 0.05 * e);
            const swayY = Math.cos(t * (0.38 + e * 0.55) + a * turn) * r * (0.03 + 0.04 * d);
            const flowX = ((((a + t * (0.03 + d * 0.05) * (e > 0.35 ? 1 : -1)) % 1) + 1) % 1) - 0.5;
            const flowY = ((((b + t * (0.02 + e * 0.035)) % 1) + 1) % 1) - 0.5;
            const breathe = 0.86 + 0.22 * Math.sin(t * (1.2 + d * 1.5) + i);
            c.beginPath();
            c.fillStyle = d > 0.9 ? 'rgba(177,49,33,0.62)' : 'rgba(33,30,27,0.28)';
            c.ellipse(
              flowX * w * wash + swayX,
              flowY * h * 0.88 * wash + swayY,
              r * (0.003 + 0.038 * e ** 5) * breathe,
              r * (0.009 + 0.012 * d) * breathe,
              Math.sin(t * 0.6 + e * 6) * 0.4,
              0,
              turn
            );
            c.fill();
            if (i % 3 === 0) {
              const strokeShift = Math.sin(t * 0.42 + b * turn) * w * 0.08;
              c.fillStyle = 'rgba(49,40,34,0.045)';
              c.fillRect(-x * a + strokeShift, (b - 0.5) * r * 0.38 + swayY * 0.4, w * 0.78 * wash, 1.5 + d * 3.5);
            }
          }
          c.rotate(0.42);
          c.globalAlpha = wash * (0.9 + 0.1 * Math.sin(t * 1.6));
          c.fillStyle = '#b53526';
          c.fillRect(w * 0.27, r * 0.21, 36, 38);
          c.fillStyle = '#fff2d7';
          c.font = 'bold 24px serif';
          c.fillText('音', w * 0.27 + 6, r * 0.21 + 27);
        } else if (mode === 'shatter') {
          c.translate(x, y);
          // Zero-gravity floating crystal shards with continuous orbital drift & shimmering facets
          const explode = 1 - Math.exp(-t * 3.2);
          for (let i = 0; i < seeds.length; i++) {
            const [a, b, d, e] = seeds[i];
            const angle = a * turn + t * (0.08 + d * 0.18) * (e > 0.5 ? 1 : -1);
            const driftCycle = ((b + t * (0.06 + e * 0.09)) % 1.15);
            const dist = r * (0.12 + driftCycle * 0.92) * (0.35 + 0.85 * explode) + Math.sin(t * 1.7 + a * turn) * 14;
            c.save();
            c.rotate(angle);
            c.translate(dist, Math.cos(t * 1.3 + b * turn) * 12);
            c.transform(
              Math.cos(t * (1.8 + d * 2.2) + d * 6),
              Math.sin(t * (1.1 + e) + e * 4) * 0.7,
              0.35,
              Math.sin(t * (1.5 + b * 2) + b * 6),
              0,
              0
            );
            const size = r * (0.028 + d * 0.14);
            const points: Point[] = [
              [0, 0],
              [size, -size * 0.45],
              [size * 0.7, size * 0.3],
              [0, 0],
            ];
            const glint = 0.55 + 0.45 * Math.sin(t * (3.5 + d * 4) + i);
            c.globalAlpha = (0.45 + 0.5 * glint) * Math.min(1, driftCycle * 3.5);
            const gradient = c.createLinearGradient(0, 0, size, size * 0.3);
            gradient.addColorStop(0, '#eeffffcc');
            gradient.addColorStop(0.48, '#78beff28');
            gradient.addColorStop(1, '#e9abff99');
            c.fillStyle = gradient;
            c.beginPath();
            for (const point of points) c.lineTo(...point);
            c.fill();
            path(points, '#d0f6ffbb');
            c.restore();
          }
        }
        c.restore();
        if (!reduced && !document.hidden) frame = requestAnimationFrame(draw);
      }
      const onVisibility = () => {
        cancelAnimationFrame(frame);
        if (!reduced && !document.hidden) {
          last = performance.now();
          frame = requestAnimationFrame(draw);
        }
      };
      document.addEventListener('visibilitychange', onVisibility);
      draw(start);
      resume.current = () => {
        cancelAnimationFrame(frame);
        last = performance.now();
        if (!reduced && !document.hidden) frame = requestAnimationFrame(draw);
      };
      return onVisibility;
    };
    let cleanupVisibility: (() => void) | undefined;
    const resize = new ResizeObserver(() => {
      if (cleanupVisibility) {
        document.removeEventListener('visibilitychange', cleanupVisibility);
        cleanupVisibility = undefined;
      }
      cleanupVisibility = startCanvas();
    });
    resize.observe(canvas);
    return () => {
      resize.disconnect();
      if (cleanupVisibility) document.removeEventListener('visibilitychange', cleanupVisibility);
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
