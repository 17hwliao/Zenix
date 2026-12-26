import {PureLyricsFxBar,PureLyricsStage} from '../features/pureLyrics/PureLyricsStage';
import {usePureLyricsPrefs} from '../features/pureLyrics/storage';
import BrowseLinks from '../ui/BrowseLinks';
import LyricControls from '../ui/LyricControls';
import {useLyricDisplay} from '../core/listening';
import { memo, useCallback, useMemo, useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { Capacitor } from '@capacitor/core';
import { motion, useIsPresent, useReducedMotion } from 'framer-motion';
import { Captions, ChevronDown, ChevronLeft, ChevronRight, Disc3, ListMusic, LoaderCircle, LogOut, Minimize2, Pause, Play, Repeat, Shuffle, SkipBack, SkipForward, SlidersHorizontal, Sparkles, X } from 'lucide-react';
import { activeLyricIndex, parseLyrics } from '../core/lyrics';
import type { LyricLine, PlayerState, Track } from '../core/types';
import { isNativeMobile, isAndroid, command, supportsOverlay, readLyrics, type MobileSnapshot } from './native';
import { useSongGesture } from './useSongGesture';
import {useSpaceSettings} from '../features/space/state';
import {lyricWindow, themeVariables} from '../features/themes/model';
import {useActiveTheme} from '../features/themes/storage';
import {useSmoothedPlaybackPosition} from './useSmoothedPlaybackPosition';
import {mobileSeekExpected,useMobilePlaybackProgress,type MobileSeekExpected} from './playbackProgress';
import '../features/themes/themes.css';

export const fileUrl = (url?: string) => url && (url.startsWith('/') || url.startsWith('content:')) ? Capacitor.convertFileSrc(url) : url;
const clock = (seconds: number) => `${Math.floor(Math.max(0, seconds) / 60)}:${Math.floor(Math.max(0, seconds) % 60).toString().padStart(2, '0')}`;
const artworkPending = new Map<string, Promise<{ url?: string }>>();
const artworkKey = (track: Track) => [track.id, track.providerId || '', track.remoteId || '', track.coverHint || ''].join('\0');
function artwork(track: Track) {
  const key = artworkKey(track);
  let task = artworkPending.get(key);
  if (!task) {
    if (artworkPending.size >= 32) return Promise.reject(new Error('封面加载队列已满'));
    task = command<{ url?: string }>('artwork', { track }).finally(() => artworkPending.delete(key));
    artworkPending.set(key, task);
  }
  return task;
}
export const Art = memo(function Art({ track, defer = false }: { track?: Track; defer?: boolean }) {
  const [failed, setFailed] = useState(false);
  const [resolved, setResolved] = useState<string>();
  const element = useRef<HTMLDivElement | HTMLImageElement | null>(null);
  const localRetry = useRef<string | undefined>(undefined);
  const needsNative = isAndroid && track?.source === 'custom';
  // Show the existing native cover while a new bridge read is deferred.
  const localCover = track?.coverUrl?.startsWith('/') ? track.coverUrl : undefined;
  const identity = `${track?.id}|${track?.coverUrl}|${track?.coverHint}`;
  const url = needsNative ? resolved || localCover : track?.coverUrl;
  useEffect(() => {
    setFailed(false); setResolved(undefined); localRetry.current=undefined;
  }, [needsNative, track?.id, track?.coverUrl, track?.coverHint]);
  useEffect(() => {
    if (!needsNative || !track || defer || localCover && !failed) return;
    let cancelled = false, requested = false, settled = false;
    const load = () => { if (requested || localCover && localRetry.current===identity) return; requested = true;if(localCover)localRetry.current=identity;void artwork(track).then(value => { settled=true;if (!cancelled && value.url?.startsWith('/')) { setResolved(value.url); setFailed(false); } }).catch(() => {settled=true;}); };
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { observer.disconnect(); load(); } }, { rootMargin: '120px' });
    if (element.current) observer.observe(element.current);
    return () => { cancelled = true; observer.disconnect();if(requested&&!settled&&localRetry.current===identity)localRetry.current=undefined; };
  }, [needsNative, track?.id, track?.coverUrl, track?.coverHint, defer, failed]);
  return url && !failed ? <img ref={node => { element.current = node; }} className="mobile-art" src={fileUrl(url)} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} draggable={false} /> : <div ref={node => { element.current = node; }} className="mobile-art art-fallback"><Disc3 /><span>{track?.title?.slice(0, 1) || 'Z'}</span></div>;
}, (previous, next) => previous.defer === next.defer && previous.track?.source === next.track?.source && previous.track?.id === next.track?.id && previous.track?.coverUrl === next.track?.coverUrl && previous.track?.coverHint === next.track?.coverHint && previous.track?.title === next.track?.title);
export function Seek({ position, duration, onSeek, compact = false, playing, track, selectionRevision }: { position?: number; duration?: number; onSeek: (seconds: number, expected?: MobileSeekExpected) => void; compact?: boolean; playing?: boolean; track?: Track; selectionRevision?: number }) {
  const progress = useMobilePlaybackProgress();
  const ownsProgress = Boolean(
    track?.id
    && progress.trackId === track.id
    && Number.isSafeInteger(selectionRevision)
    && progress.selectionRevision === selectionRevision,
  );
  const useLiveProgress = ownsProgress;
  const actualPosition = useLiveProgress ? progress.position : position ?? progress.position;
  const actualDuration = useLiveProgress ? progress.duration : duration ?? progress.duration;
  const actualPlaying = useLiveProgress ? progress.playing : playing ?? progress.playing;
  const smooth = useSmoothedPlaybackPosition(actualPosition, actualDuration, actualPlaying);
  const [drag, setDrag] = useState<number | null>(null), dragOwner = useRef<MobileSeekExpected | undefined>(undefined); const value = drag ?? smooth;
  const expected = ownsProgress && progress.trackId && progress.selectionRevision !== undefined && progress.recordingIdentity
    ? { id: progress.trackId, selectionRevision: progress.selectionRevision, recordingIdentity: progress.recordingIdentity }
    : mobileSeekExpected(track, selectionRevision);
  const beginDrag = () => { dragOwner.current = expected; };
  const finishDrag = (seconds: number) => {
    onSeek(seconds, dragOwner.current || expected);
    dragOwner.current = undefined;
    setDrag(null);
  };
  return <div className={`mobile-seek ${compact ? 'compact' : ''}`}><span>{clock(value)}</span><input aria-label="歌曲进度" data-track-id={track?.id} data-selection-revision={selectionRevision} data-dragging={drag !== null ? 'true' : undefined} type="range" min="0" max={Math.max(1, actualDuration)} step="0.1" value={Math.min(value, Math.max(1, actualDuration))} style={{ '--progress': `${Math.min(100, value / Math.max(1, actualDuration) * 100)}%` } as CSSProperties} onPointerDown={beginDrag} onChange={event => { if (!dragOwner.current) beginDrag(); setDrag(Number(event.target.value)); }} onPointerUp={event => finishDrag(Number(event.currentTarget.value))} onPointerCancel={() => { dragOwner.current = undefined; setDrag(null); }} onBlur={() => { dragOwner.current = undefined; setDrag(null); }} onKeyUp={event => { if (event.key.startsWith('Arrow') || ['Home','End','PageUp','PageDown'].includes(event.key)) finishDrag(Number(event.currentTarget.value)); }} /><span>{clock(actualDuration)}</span></div>;
}
export function PlaybackCacheBadge({ trackId, fallback, compact = false }: { trackId?: string; fallback?: PlayerState['cacheStatus']; compact?: boolean }) {
  const progress = useMobilePlaybackProgress();
  const status = progress.trackId === trackId ? progress.cacheStatus : fallback;
  if (!status) return null;
  const labels: Record<NonNullable<PlayerState['cacheStatus']>, string> = {
    complete: '完整缓存 · 可离线',
    partial: compact ? '部分缓存' : '部分缓存 · 其余片段需联网',
    stream: '流式音频',
    none: '播放时自动缓存',
    disabled: '缓存已关闭',
    local: '本地音频',
  };
  return <small className="cache-playback-badge">{labels[status]}</small>;
}
function MobileStage({revision,...props}:Parameters<typeof PureLyricsStage>[0]&{revision?:number}){
  const live=useMobilePlaybackProgress();
  useEffect(()=>{
    if (!isAndroid || props.prefs.fxMode !== 'rhythm') return;
    const update = () => void command('rhythmClock', {active: !document.hidden}).catch(()=>{});
    update();
    document.addEventListener('visibilitychange', update);
    return () => {
      document.removeEventListener('visibilitychange', update);
      void command('rhythmClock', {active:false}).catch(()=>{});
    };
  },[props.prefs.fxMode]);
  const current=live.trackId===props.track.id && live.selectionRevision===revision;
  return <PureLyricsStage {...props} position={current?live.position:props.position}
    duration={current?live.duration:props.duration} playing={current?live.playing&&!live.buffering:props.playing}/>;
}

export function FullPlayer({ assistantView, state, act, actions, close, queue, longPress, dialogRef, modalInert = false, playbackStatus }: { assistantView?:{pure?:boolean;revision:number}; state: MobileSnapshot; act: (action: string, payload?: Record<string, unknown>) => Promise<unknown>; actions: ReactNode; close: () => void; queue: () => void; longPress?: (song:Track)=>void; dialogRef?: RefObject<HTMLElement | null>; modalInert?: boolean; playbackStatus?: ReactNode }) {
  const [pureLyrics,setPureLyrics]=useState(Boolean(assistantView?.pure));
  const [pureSideOpen,setPureSideOpen]=useState(false);
  const [lyricControlsOpen,setLyricControlsOpen]=useState(false);
  const prefs=usePureLyricsPrefs();
  useEffect(()=>{if(assistantView)setPureLyrics(Boolean(assistantView.pure));},[assistantView]);
  useEffect(()=>{if(!pureLyrics)setPureSideOpen(false);},[pureLyrics]);
  useEffect(()=>{
    if(!pureSideOpen)return;
    const onKey=(event:KeyboardEvent)=>{
      if(event.key!=='Escape'||event.defaultPrevented||document.querySelector('.listening-lyric-controls[open]'))return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setPureSideOpen(false);
    };
    window.addEventListener('keydown',onKey,true);
    return()=>window.removeEventListener('keydown',onKey,true);
  },[pureSideOpen]);
  const spaceSettings=useSpaceSettings();
  const {theme}=useActiveTheme();
  const systemReducedMotion=useReducedMotion();
  const reducedMotion=systemReducedMotion||spaceSettings.motion==='reduced';
  const present = useIsPresent();
  const [entered,setEntered] = useState(Boolean(reducedMotion));
  const player = state.playback, track = player.track;
  const [lyricDisplay,changeLyricDisplay]=useLyricDisplay(track,state.profile?.lyricSize||26);
  const playbackWanted=player.playWhenReady??player.playing;
  const actRef=useRef(act);actRef.current=act;
  const seek=useCallback((seconds:number,expected=mobileSeekExpected(track,player.selectionRevision))=>{
    void actRef.current('seek',{seconds,...(expected?{expected}:{} )});
  },[track,player.selectionRevision]);
  const songGesture=useSongGesture(track&&longPress?()=>longPress(track):undefined);
  const [lines, setLines] = useState<LyricLine[]>([]), [loading, setLoading] = useState(false);
  const shownLines=useMemo(()=>lines.map(line=>({...line,time:Math.max(0,line.time+lyricDisplay.offset),translation:lyricDisplay.translation?line.translation:undefined})),[lines,lyricDisplay.offset,lyricDisplay.translation]);
  useEffect(() => { if (reducedMotion) setEntered(true); }, [reducedMotion]);
  const panelVariants = {
    closed: { y: reducedMotion ? 0 : '100%', pointerEvents: 'none' as const, transition: { type: 'tween' as const, duration: reducedMotion ? 0 : spaceSettings.motion==='light'?.1:.18, ease: [.4, 0, 1, 1] as const } },
    open: { y: 0, pointerEvents: 'auto' as const, transition: { type: 'tween' as const, duration: reducedMotion ? 0 : spaceSettings.motion==='light'?.12:.22, ease: [.22, 1, .36, 1] as const } },
  };
  useEffect(()=>{if(entered&&present&&track&&isNativeMobile)void actRef.current('lyricsConfigure',{id:track.id,offset:lyricDisplay.offset});},[entered,present,track?.id,lyricDisplay.offset]);
  useEffect(() => {
    // Keep native reads, parsing and the full lyric list out of the slide frames.
    // Exit keeps the already rendered content until AnimatePresence removes it.
    if(!entered||!present||!track||!isNativeMobile)return;
    let cancelled=false;setLines([]);setLoading(true);
    void readLyrics(track).then(raw=>{if(!cancelled)setLines(raw?parseLyrics(raw):[]);}).catch(()=>{}).finally(()=>{if(!cancelled)setLoading(false);});
    return()=>{cancelled=true;};
  },[track?.id,entered,present]);
  if (!track) return null;
return <motion.section ref={dialogRef} tabIndex={-1} className={`mobile-full-player${pureLyrics?' is-pure-lyrics':''}`} role="dialog" aria-modal="true" aria-label={`正在播放 ${track.title}`} inert={modalInert || undefined} data-lyric-theme={theme.id} style={{willChange:'transform',...themeVariables(theme)}} initial="closed" animate="open" exit="closed" variants={panelVariants} onAnimationComplete={name=>{if(name==='open'&&present)setEntered(true);}}>{entered && <div className="full-player-art"><Art track={track} /></div>}{!pureLyrics && <header><button aria-label="收起" onClick={close}><ChevronDown /></button><span>ZENIX · NOW PLAYING</span><div className="full-player-tools"><button aria-label="歌词设置与校正" aria-pressed={lyricControlsOpen} title="歌词设置与校正" onClick={()=>setLyricControlsOpen(value=>!value)}><SlidersHorizontal/></button><button aria-label="歌词纯净模式" aria-pressed={false} onClick={()=>{setPureSideOpen(false);setPureLyrics(true);}}><Captions/></button><button aria-label="播放列表" onClick={queue}><ListMusic /></button></div></header>}<div className="full-song" aria-hidden={pureLyrics} inert={pureLyrics || undefined} {...songGesture.handlers}><Art track={track} defer={!entered} /><h1>{track.title}</h1><BrowseLinks track={track}/><PlaybackCacheBadge trackId={track.id} fallback={player.cacheStatus}/></div><LyricControls value={lyricDisplay} change={changeLyricDisplay} controlledOpen={lyricControlsOpen} onClose={()=>setLyricControlsOpen(false)}/>
    {pureLyrics && prefs.fxMode!=='classic'
      ? <MobileStage platform="mobile" prefs={prefs} track={track} duration={player.duration} position={player.position}
          playing={player.playing} revision={player.selectionRevision} reduced={!!reducedMotion} lines={shownLines}/>
      : <Lyrics lines={shownLines} active={activeLyricIndex(shownLines,player.position)} loading={!entered || loading} size={lyricDisplay.fontSize} display={lyricDisplay} color={state.profile?.lyricColor || '#c5e9ff'} pure={pureLyrics} reducedMotion={reducedMotion} onSeek={seek} />}
    {pureLyrics && <>
      {pureSideOpen && <div className="pure-side-scrim" aria-hidden="true" onClick={()=>setPureSideOpen(false)}/>}
      <div className={`pure-side-dock${pureSideOpen?' is-open':''}`}>
        <button type="button" className="pure-side-handle" aria-label={pureSideOpen?'收起纯净歌词侧边栏':'展开纯净歌词侧边栏'} aria-expanded={pureSideOpen} onClick={()=>setPureSideOpen(value=>!value)}>
          {pureSideOpen ? <ChevronRight size={18}/> : <ChevronLeft size={18}/>}
        </button>
        <aside className="pure-side-rail" aria-label="纯净歌词控制栏" aria-hidden={!pureSideOpen} inert={!pureSideOpen || undefined}>
          <div className="pure-side-head">
            <div className="pure-side-track">
              <strong>{track.title}</strong>
              <small>{track.artist}</small>
            </div>
            <button type="button" className="pure-side-close" aria-label="关闭侧边栏" onClick={()=>setPureSideOpen(false)}><X size={16}/></button>
          </div>
          <div className="pure-side-transport" role="group" aria-label="播放控制">
            <button type="button" aria-label="上一首" onClick={()=>void act('previous')}><SkipBack size={17} fill="currentColor"/></button>
            <button type="button" className="is-primary" aria-label={playbackWanted?'暂停':'播放'} onClick={()=>void act('toggle')}>{playbackWanted?<Pause size={18} fill="currentColor"/>:<Play size={18} fill="currentColor"/>}</button>
            <button type="button" aria-label="下一首" onClick={()=>void act('next')}><SkipForward size={17} fill="currentColor"/></button>
          </div>
          <div className="pure-side-section">
            <span className="pure-side-label"><Sparkles size={13}/>动效模式</span>
            <PureLyricsFxBar mode={prefs.fxMode} reduced={!!reducedMotion} layout="rail" onSelect={()=>setPureSideOpen(false)}/>
          </div>
          <div className="pure-side-section">
            <span className="pure-side-label">歌词与系统功能</span>
            <div className="pure-side-actions">
              <button type="button" aria-label="歌词设置与校正" onClick={()=>{setPureSideOpen(false);setLyricControlsOpen(true);}}><SlidersHorizontal size={16}/><span>调整歌词</span></button>
              <button type="button" aria-label="播放列表" onClick={()=>{setPureSideOpen(false);queue();}}><ListMusic size={16}/><span>当前队列 · {player.queue.length}</span></button>
              {supportsOverlay && <button type="button" aria-pressed={state.overlay?.enabled||false} onClick={async()=>{if(!state.overlay?.enabled)await act('notifications');await act('overlayEnable',{enabled:!state.overlay?.enabled});setPureSideOpen(false);}}><Captions size={16}/><span>{state.overlay?.enabled?'关闭悬浮歌词':'开启悬浮歌词'}</span></button>}
              <button type="button" aria-label="退出歌词纯净模式" onClick={()=>{setPureSideOpen(false);setPureLyrics(false);}}><LogOut size={16}/><span>退出纯净模式</span></button>
              <button type="button" aria-label="收起" onClick={()=>{setPureSideOpen(false);close();}}><Minimize2 size={16}/><span>收起播放页</span></button>
            </div>
          </div>
        </aside>
      </div>
    </>}
    <div className="full-controls">{playbackStatus}{supportsOverlay && <button className="floating-lyric-toggle glass" aria-pressed={state.overlay?.enabled || false} onClick={async () => { if (!state.overlay?.enabled) await act('notifications'); await act('overlayEnable', { enabled: !state.overlay?.enabled }); }}><Captions />{state.overlay?.enabled ? '关闭悬浮歌词' : '悬浮歌词'}</button>}{actions}<Seek position={player.position} duration={player.duration} playing={player.playing} track={track} selectionRevision={player.selectionRevision} onSeek={seek} /><div className="transport"><button className={player.shuffle ? 'selected' : ''} aria-label="随机播放" onClick={() => void act('mode', { shuffle: !player.shuffle })}><Shuffle /></button><button aria-label="上一首" onClick={() => void act('previous')}><SkipBack fill="currentColor" /></button><button className="primary-play" aria-label={playbackWanted ? '暂停' : '播放'} onClick={() => void act('toggle')}>{playbackWanted ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}</button><button aria-label="下一首" onClick={() => void act('next')}><SkipForward fill="currentColor" /></button><button className={player.repeat !== 'off' ? 'selected' : ''} aria-label="循环模式" onClick={() => void act('mode', { repeat: player.repeat === 'all' ? 'one' : player.repeat === 'one' ? 'off' : 'all' })}><Repeat />{player.repeat === 'one' && <small>1</small>}</button></div><button className="queue-open" onClick={queue}><ListMusic />当前队列 · {player.queue.length} 首</button></div></motion.section>;
}
const Lyrics = memo(function Lyrics({ lines, active: fallbackActive, loading, onSeek, size, color, display, pure, reducedMotion }: { display?: {lineHeight:number;weight:number;focus:boolean;customLineHeight?:boolean;customWeight?:boolean}; lines: LyricLine[]; active: number; loading: boolean; onSeek: (seconds: number) => void; size: number; color: string; pure: boolean; reducedMotion: boolean }) {
  const progress = useMobilePlaybackProgress();
  const active = progress.trackId ? activeLyricIndex(lines, progress.position) : fallbackActive;
  const ref = useRef<HTMLDivElement>(null), manual = useRef(0), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const activeRef = useRef(active); activeRef.current = active;
  const visible = useMemo(() => pure
    ? lyricWindow(lines,active,2)
    : lines.map((line,sourceIndex)=>({line,sourceIndex,distance:Math.abs(sourceIndex-active)})),
  [lines,active,pure]);
  const follow = useCallback(() => { const area = ref.current, row = area?.querySelector<HTMLButtonElement>(`[data-line="${activeRef.current}"]`); if (area && row) area.scrollTo({ top: row.offsetTop - area.clientHeight / 2 + row.clientHeight / 2, behavior: reducedMotion ? 'auto' : 'smooth' }); }, [reducedMotion]);
  useEffect(() => { if (Date.now() >= manual.current) follow(); }, [active, lines, follow]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const preview = () => { manual.current = Date.now() + 3000; clearTimeout(timer.current); timer.current = setTimeout(() => { manual.current = 0; follow(); }, 3000); };
  return <div ref={ref} className={`mobile-lyrics${display?.focus?' listening-lyric-focus':''}${pure?' is-theme-window':''}`} data-custom-height={display?.customLineHeight} data-custom-weight={display?.customWeight} style={{ '--lyric-size': `${size}px`, '--lyric-color': color, lineHeight:display?.customLineHeight&&!pure?display.lineHeight:undefined,fontWeight:display?.customWeight&&!pure?display.weight:undefined } as CSSProperties} onTouchStart={preview} onTouchMove={preview} onWheel={preview}>{!lines.length ? <div className="lyrics-empty">{loading ? <><LoaderCircle className="spin" />正在获取歌词</> : '暂未找到歌词'}</div> : visible.map(({line,sourceIndex,distance}) => <button data-line={sourceIndex} data-distance={pure?Math.min(2,distance):undefined} aria-current={sourceIndex===active?true:undefined} className={sourceIndex === active ? 'active-line' : ''} key={`${line.time}-${sourceIndex}`} onClick={() => { onSeek(line.time); manual.current = 0; clearTimeout(timer.current); }}><span>{line.text}</span>{line.translation && <small>{line.translation}</small>}</button>)}</div>;
});
