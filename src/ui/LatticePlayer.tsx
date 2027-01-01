import type {AssistantView} from '../features/assistant/controlUi';
import {PureLyricsFxBar,PureLyricsStage} from '../features/pureLyrics/PureLyricsStage';
import {usePureLyricsPrefs} from '../features/pureLyrics/storage';
import {useSpaceSettings,commitSpace,rules,type SpaceBookmark} from '../features/space/state';
import '../features/space/space.css';
import {useSpacePresentation} from '../features/space/presentation';
import SimpleSongList from '../features/space/SimpleSongList';
import SpaceDisplayOnboarding from '../features/space/SpaceDisplayOnboarding';
import type {Track} from '../core/types';
import BrowseLinks from './BrowseLinks';
import LyricControls, {setLyricBannerHidden, useLyricBannerHidden} from './LyricControls';
import {useLyricDisplay,type LyricDisplay} from '../core/listening';
import {useActiveLyricIndex,usePlaybackPosition} from '../core/usePlaybackClock';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react';
import TrackVersions from './TrackVersions';
import PlaybackQuickControl, { type PracticeState } from './PlaybackQuickPanel';
import type { InstalledSource } from '../core/types';
import { containsTrack } from '../core/searchGroups';
const loadSourceDiagnostics = () => window.yzqxy!.sources.diagnostics();
import { Captions, ChevronLeft, ChevronRight, Home, ListMusic, Layers, LoaderCircle, LogOut, Maximize2, Minimize2, Pause, Play, Repeat1, Repeat2, Search, Settings2, Shuffle, SkipBack, SkipForward, SlidersHorizontal, Sparkles, Volume2, VolumeX, X } from 'lucide-react';
import { playUiSound } from '../core/sounds';
import { trackCoverUrl } from '../core/trackCover';
import CoverArt from './CoverArt';
import TrackQuickActions from './TrackQuickActions';
import { usePlayerBarGesture } from './usePlayerBarGesture';
import { formatTime } from './formatTime';
import type { PersonalState } from '../core/types';
import { STICKER_GAP, expandedStickerLayout, indexStickerRects, stickerSlotsForCount, type StickerRect } from './stickerMosaic';
import type { LyricLineView, RepeatMode, TrackView } from './types';
import {useReducedMotion} from 'framer-motion';
import {themeVariables} from '../features/themes/model';
import {useActiveTheme} from '../features/themes/storage';
import '../features/themes/themes.css';

type LatticePlayerProps = {
  assistantView?: AssistantView;
  sources?: InstalledSource[];
  track: TrackView;
  hasPlayback?: boolean;
  personal: PersonalState;
  onToggleSaved?: (kind: 'liked' | 'favorites', track: TrackView) => void;
  onAddToPlaylist?: (id: string, track: TrackView) => void;
  onCreatePlaylist?: (name: string, track: TrackView) => void;
  queue: TrackView[];
  queueIndex: number;
  displayTracks?: TrackView[];
  onPlayTrack: (track: TrackView) => void;
  lyrics: LyricLineView[];
  playing: boolean;
  position: number;
  duration: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  onBack: () => void;
  onTogglePlay: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onSeek: (seconds: number) => void;
  onVolumeChange: (volume: number) => void;
  onToggleMute?: () => void;
  onToggleShuffle?: () => void;
  onCycleRepeat?: () => void;
  onSetRepeat?: (repeat: RepeatMode) => void;
  onOpenQueue: () => void;
  focusRequest?: number;
  loadingHidden?: boolean;
  onRecallLoading?: () => void;
  onFocusPlaying?: () => void;
  expandRequest?: number;
  onExpandPlayer: () => void;
  onOpenSettings: () => void;
  onOpenSearch: () => void;
  searchAvailable?: boolean;
  onStageChange?: (stage: {immersive:boolean; pureLyrics:boolean; onboarding:boolean}) => void;
  onOpenHub?: () => void;
  exitImmersiveRequest?: number;
  desktopLyricsVisible?: boolean;
  onToggleDesktopLyrics?: () => void;
};

function DesktopStage(props:Parameters<typeof PureLyricsStage>[0]){
  return <PureLyricsStage {...props} position={usePlaybackPosition(props.position)}/>;
}

function LatticeLyrics({lyrics,fallbackPosition,display,pure,immersive,focused,motion,viewportHeight,trackId,onSeek}:{
  lyrics:LyricLineView[];
  fallbackPosition:number;
  display:LyricDisplay;
  pure:boolean;
  immersive:boolean;
  focused:boolean;
  motion:'full'|'light'|'reduced';
  viewportHeight:number;
  trackId:string;
  onSeek:(seconds:number)=>void;
}) {
  const containerRef=useRef<HTMLDivElement>(null);
  const lineRefs=useRef<(HTMLButtonElement|null)[]>([]);
  const resetTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const previewRef=useRef<number|null>(null);
  const [preview,setPreview]=useState<number|null>(null);
  const activeLine=useActiveLyricIndex(lyrics,fallbackPosition,display.offset);
  const highlighted=preview??activeLine;
  const visible=lyrics.map((line,sourceIndex)=>({line,sourceIndex,distance:Math.abs(sourceIndex-highlighted)}));
  const browsing = useRef(false);
  const [followRevision, resumeFollow] = useState(0);
  const reduced = useReducedMotion();

  useEffect(() => {
    const container=containerRef.current;
    const line=lineRefs.current[preview??activeLine];
    if (!container||!line||!focused||(pure && browsing.current)) return;
    const lineTop=line.getBoundingClientRect().top-container.getBoundingClientRect().top+container.scrollTop;
    container.scrollTo({
      top:Math.max(0,lineTop-(pure&&immersive?container.clientHeight/2-line.clientHeight/2:22)),
      behavior:pure||reduced||motion==='reduced'?'auto':'smooth',
    });
  },[activeLine,preview,focused,trackId,immersive,pure,viewportHeight,motion,reduced,followRevision]);

  useEffect(() => {
    const container=containerRef.current;
    if (!container||!lyrics.length||!focused) return;
    const browse=(event:WheelEvent) => {
      if (event.ctrlKey || event.metaKey || !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY) * 1.4) return;
      if (pure) {
        // Native scrolling keeps fractional trackpad movement and never seeks.
        browsing.current = true;
        if (resetTimer.current) clearTimeout(resetTimer.current);
        resetTimer.current = setTimeout(() => {
          browsing.current = false;
          resumeFollow(revision => revision + 1);
        }, 3000);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const step=Math.max(1,Math.min(3,Math.round(Math.abs(event.deltaY)/100)));
      const index=Math.max(0,Math.min(lyrics.length-1,(previewRef.current??Math.max(0,activeLine))+Math.sign(event.deltaY)*step));
      previewRef.current=index;
      setPreview(index);
      if (resetTimer.current) clearTimeout(resetTimer.current);
      resetTimer.current=setTimeout(() => { previewRef.current=null;setPreview(null); },3000);
    };
    container.addEventListener('wheel',browse,{passive:false});
    return () => container.removeEventListener('wheel',browse);
  },[activeLine,focused,lyrics.length,pure]);

  useEffect(() => {
    browsing.current=false;
    previewRef.current=null;
    setPreview(null);
    if (resetTimer.current) clearTimeout(resetTimer.current);
    return () => { if (resetTimer.current) clearTimeout(resetTimer.current); };
  },[trackId,pure]);

  return <div className={`yz-lattice-lyrics${display.focus?' listening-lyric-focus':''}${pure?' is-theme-window':''}`} data-custom-size={display.customSize} data-custom-height={display.customLineHeight} data-custom-weight={display.customWeight} style={{fontSize:display.customSize&&!pure?display.fontSize:undefined,lineHeight:display.customLineHeight&&!pure?display.lineHeight:undefined,fontWeight:display.customWeight&&!pure?display.weight:undefined}} ref={containerRef}>
    {lyrics.length?visible.map(({line,sourceIndex,distance}) => <button key={`${line.time}-${sourceIndex}`} ref={element => { lineRefs.current[sourceIndex]=element; }} data-distance={pure?Math.min(2,distance):undefined} className={`yz-lattice-lyric ${sourceIndex===highlighted?'is-current':''} ${sourceIndex<highlighted?'is-past':''}`} onClick={() => {
      browsing.current=false;
      onSeek(Math.max(0,line.time+display.offset));
      previewRef.current=null;
      setPreview(null);
      if (resetTimer.current) clearTimeout(resetTimer.current);
    }} title={`跳转到 ${formatTime(line.time)}`}>{line.text}{display.translation&&<small>{line.translation}</small>}</button>):<div className="yz-lattice-no-lyrics">暂无歌词</div>}
  </div>;
}

function ExpandedLatticeProgress({fallbackPosition,total,onSeek}:{fallbackPosition:number;total:number;onSeek:(seconds:number)=>void}) {
  const position=usePlaybackPosition(fallbackPosition);
  return <input type="range" min={0} max={Math.max(total,1)} step={0.1} value={Math.min(position,Math.max(total,1))} onChange={event => onSeek(Number(event.target.value))} aria-label="播放进度" style={{'--range-fill':`${total?Math.min(100,position/total*100):0}%`} as CSSProperties} />;
}

function MiniLatticeProgress({fallbackPosition,total,hasPlayback,onSeek}:{fallbackPosition:number;total:number;hasPlayback:boolean;onSeek:(seconds:number)=>void}) {
  const livePosition=usePlaybackPosition(fallbackPosition);
  const draftRef=useRef<number|null>(null);
  const [draft,setDraft]=useState<number|null>(null);
  const shownPosition=draft??livePosition;
  const commit=() => {
    const seconds=draftRef.current;
    draftRef.current=null;
    setDraft(null);
    if (seconds!==null) onSeek(seconds);
  };
  return <>
    <input className="yz-lattice-mini-progress" type="range" min={0} max={Math.max(total,1)} step={0.1} value={Math.min(shownPosition,Math.max(total,1))} disabled={!hasPlayback||total<=0} onPointerDown={() => { draftRef.current=livePosition;setDraft(livePosition); }} onChange={event => {
      const seconds=Number(event.target.value);
      if (draftRef.current!==null) { draftRef.current=seconds;setDraft(seconds); }
      else onSeek(seconds);
    }} onPointerUp={commit} onPointerCancel={() => { draftRef.current=null;setDraft(null); }} aria-label="拖动歌曲进度" style={{'--range-fill':`${total?Math.min(100,shownPosition/total*100):0}%`} as CSSProperties} />
    <small className="yz-lattice-mini-time">{formatTime(shownPosition)} / {formatTime(total)}</small>
  </>;
}

export default function LatticePlayer({ assistantView,
  track, sources = [], hasPlayback = true, personal, onToggleSaved, onAddToPlaylist, onCreatePlaylist, queue, queueIndex, displayTracks, onPlayTrack, lyrics, playing, position, duration, volume, muted, shuffle, repeat,
  onBack, onTogglePlay, onPrevious, onNext, onSeek, onVolumeChange,
  onToggleMute, onToggleShuffle, onCycleRepeat, onSetRepeat, onOpenQueue, onExpandPlayer, focusRequest = 0, loadingHidden, onRecallLoading, onFocusPlaying, expandRequest = 0, onOpenSettings, onOpenSearch, searchAvailable = true, onStageChange, onOpenHub, exitImmersiveRequest = 0, desktopLyricsVisible = false, onToggleDesktopLyrics,
}: LatticePlayerProps) {
  const pendingRestore=useRef<SpaceBookmark|undefined>(undefined);
  const settings=useSpaceSettings(),[zone,setZone]=useState(''),[zoneEditing,setZoneEditing]=useState(false),[restored,setRestored]=useState<TrackView[]>(),[zoom,setZoom]=useState(1);
  const [pureLyrics,setPureLyrics]=useState(false);
  const [pureSideOpen,setPureSideOpen]=useState(false);
  const [lyricControlsOpen,setLyricControlsOpen]=useState(false);
  const prefs=usePureLyricsPrefs();
  const lyricBannerHidden=useLyricBannerHidden();
  const presentation=useSpacePresentation();
  const {theme}=useActiveTheme();
  const wallRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ id: number; x: number; y: number; cameraX: number; cameraY: number; dragged: boolean } | null>(null);
  const didDragRef = useRef(false);
  const wheelTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [viewport, setViewport] = useState({ width: window.innerWidth, height: window.innerHeight });
  const [camera, setCamera] = useState({ x: 0, y: 0 });
  const [selectedSlot, setSelectedSlot] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [panning, setPanning] = useState(false);
  const [immersive, setImmersive] = useState(Boolean(assistantView?.immersive??assistantView?.pure));
  const systemReduced = useReducedMotion();
  const reduced = systemReduced || settings.motion === 'reduced';
  const rhythm = pureLyrics && prefs.fxMode === 'rhythm';
  const pageDrag = useRef<{id:number;x:number;y:number;horizontal:boolean} | null>(null);
  const wheelUntil = useRef(0);
  const [turn, setTurn] = useState<{pure:boolean;phase:'cover'|'reveal'} | null>(null);
  const switchPage = useCallback((pure:boolean) => {
    if (!immersive || pure === pureLyrics || turn || pureSideOpen || lyricControlsOpen ||
        document.querySelector('.listening-lyric-controls[open],.fx-drawer')) return;
    if (reduced) setPureLyrics(pure);
    else setTurn({pure, phase:'cover'});
  }, [immersive, pureLyrics, turn, pureSideOpen, lyricControlsOpen, reduced]);
  useEffect(() => {
    if (!turn) return;
    if (!immersive) { setTurn(null); return; }
    const timer = setTimeout(() => {
      if (turn.phase === 'cover') {
        setPureLyrics(turn.pure);
        setTurn({...turn, phase:'reveal'});
      } else setTurn(null);
    }, reduced ? 0 : 210);
    return () => clearTimeout(timer);
  }, [turn, immersive, reduced]);
  useEffect(() => {
    pageDrag.current = null;
    wallRef.current?.style.removeProperty('--page-drag');
  }, [immersive, pureLyrics, pureSideOpen, lyricControlsOpen, turn]);
  useEffect(() => {
    onStageChange?.({immersive, pureLyrics, onboarding:presentation.needsOnboarding && !immersive});
  }, [immersive, pureLyrics, presentation.needsOnboarding, onStageChange]);
  const lastExit = useRef(exitImmersiveRequest);
  useEffect(() => {
    if (exitImmersiveRequest <= lastExit.current) return;
    lastExit.current = exitImmersiveRequest;
    setTurn(null);
    setPureSideOpen(false);
    setPureLyrics(false);
    setImmersive(false);
    setPanning(false);
  }, [exitImmersiveRequest]);
  const showStickers=presentation.mode==='sticker'||immersive;
  useEffect(()=>{
    if(showStickers)return;
    const drag=dragRef.current;
    dragRef.current=null;
    const wall=wallRef.current;
    if(drag&&wall?.hasPointerCapture(drag.id))wall.releasePointerCapture(drag.id);
    setDragging(false);
    setZoneEditing(false);
  },[showStickers]);
  // Each poster belongs to the visible search result or the current playback queue exactly once.
  const queueTracks = useMemo(() => hasPlayback && !queue.some(song => containsTrack(song, track.id))
    ? [track, ...queue] : queue.length ? queue : [track], [hasPlayback, queue, track]);
  const baseTracks=restored??displayTracks??queueTracks;
  const activeZone=settings.zones.find(value=>value.id===zone);
  const wallTracks=useMemo(()=>{
    if (!activeZone) return baseTracks;
    const ids = new Set(activeZone.trackIds);
    return baseTracks.filter(song => ids.has(song.id));
  },[baseTracks,activeZone]);
  const wallTracksRef = useRef(wallTracks);
  // Display adapters retain original records for every business operation.
  const presentationTracks=useMemo(()=>wallTracks.map(song=>({...song,audioUrl:song.audioUrl||'',searchAlternatives:undefined})),[wallTracks]);
  wallTracksRef.current = wallTracks;
  const focusedTrackIdRef = useRef<string | null>(null);
  const displayedIdsRef = useRef<string[]>([]);
  const slots = useMemo(() => stickerSlotsForCount(wallTracks.length), [wallTracks.length]);
  const activeIndex = useMemo(() => hasPlayback ? wallTracks.findIndex(item => containsTrack(item, track.id)) : -1, [hasPlayback, wallTracks, track.id]);
  const queueSignature = useMemo(() => queue.map(item => item.id).join('|'), [queue]);
  const displaySignature = useMemo(() => displayTracks?.map(item => item.id).join('|') ?? '', [displayTracks]);
  const focusedTrack = wallTracks[selectedSlot] ?? track;
  const [chosenVariants, setChosenVariants] = useState<Record<string, string>>({});
  const candidateChoice = focusedTrack.searchAlternatives?.find(item => item.id === chosenVariants[focusedTrack.id]) || focusedTrack.searchAlternatives?.find(candidate=>sources.some(source=>source.id===candidate.providerId&&source.enabled&&source.manifest.capabilities.includes('resolvePlayback'))) || focusedTrack;
  const focusedChoice = chosenVariants[focusedTrack.id] ? {...candidateChoice, preferredPlaybackProviderId:candidateChoice.providerId} : candidateChoice;
  const focusedChoiceIsCurrent = hasPlayback && (focusedChoice.id === track.id || containsTrack(focusedTrack,track.id) && !chosenVariants[focusedTrack.id]);
  const focusedIsCurrent = hasPlayback && containsTrack(focusedTrack, track.id);
  const cellPitch = Math.max(44, Math.min(112, viewport.width / 7.1, viewport.height / 8.8));
  const total = duration || track.duration || 0;
  const [lyricDisplay,changeLyricDisplay]=useLyricDisplay(track);
  const expandedRects = useMemo(() => expandedStickerLayout(selectedSlot, slots), [selectedSlot, slots]);
  const spatialIndex = useMemo(() => indexStickerRects(slots.map((slot, index) => expandedRects.get(index) ?? slot)), [slots, expandedRects]);
  const visibleSlots = useMemo(() => {
    if (immersive) return slots[selectedSlot] ? [selectedSlot] : [];
    const overscan = cellPitch * (dragging || panning ? 1.5 : 1);
    const scale = cellPitch * zoom;
    const visible = spatialIndex.visible((-camera.x - overscan) / scale, (-camera.y - overscan) / scale,
      (viewport.width - camera.x + overscan) / scale, (viewport.height - camera.y + overscan) / scale);
    if (slots[selectedSlot] && !visible.includes(selectedSlot)) visible.push(selectedSlot);
    return visible.sort((first, second) => first - second);
  }, [immersive, selectedSlot, slots, cellPitch, dragging, panning, zoom, camera.x, camera.y, viewport.width, viewport.height, spatialIndex]);
  const layoutBounds = useCallback((layout: Map<number, StickerRect>) => {
    if (!slots.length) return { left: 0, top: 0, right: 0, bottom: 0 };
    const result = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
    slots.forEach((slot, index) => {
      const rect = layout.get(index) ?? slot;
      result.left = Math.min(result.left, rect.x);
      result.top = Math.min(result.top, rect.y);
      result.right = Math.max(result.right, rect.x + rect.columns);
      result.bottom = Math.max(result.bottom, rect.y + rect.rows);
    });
    return result;
  }, [slots]);
  const bounds = useMemo(() => layoutBounds(expandedRects), [layoutBounds, expandedRects]);
  useEffect(()=>{const request=(event:Event)=>{if(presentation.mode!=='sticker'&&(event as CustomEvent).detail.purpose!=='selection'){window.dispatchEvent(new CustomEvent('zenix-space-response',{detail:{token:(event as CustomEvent).detail.token,error:'请切换到贴纸拼贴后保存空间位置。'}}));return;}window.dispatchEvent(new CustomEvent('zenix-space-response',{detail:{token:(event as CustomEvent).detail.token,snapshot:{camera:presentation.mode==='sticker'?{...camera,scale:zoom}:{x:0,y:0,scale:1},selectedId:wallTracks[selectedSlot]?.id||'',tracks:wallTracks.map(rules.reference)}}}));};const restore=(event:Event)=>{presentation.change({mode:'sticker'});const bookmark=(event as CustomEvent<SpaceBookmark>).detail;const known=new Map(baseTracks.map(song=>[song.id,song]));const tracks=bookmark.tracks.filter(song=>song.source!=='local'||known.has(song.id)).map(song=>known.get(song.id)||song);pendingRestore.current=bookmark;setRestored(tracks);setZone('');setSelectedSlot(Math.max(0,tracks.findIndex(song=>song.id===bookmark.selectedId)));setZoom(bookmark.camera.scale);setCamera({x:bookmark.camera.x,y:bookmark.camera.y});setPanning(true);};window.addEventListener('zenix-space-request',request);window.addEventListener('zenix-space-restore',restore);return()=>{window.removeEventListener('zenix-space-request',request);window.removeEventListener('zenix-space-restore',restore);};},[camera,zoom,wallTracks,selectedSlot,baseTracks,presentation.mode,presentation.change]);
  const wallWidth = bounds.right * cellPitch;
  const wallHeight = bounds.bottom * cellPitch;
  const clampCamera = useCallback((x: number, y: number, target = bounds) => ({
    x: Math.max(viewport.width / 2 - target.right * cellPitch * zoom, Math.min(viewport.width / 2 - target.left * cellPitch * zoom, x)),
    y: Math.max(viewport.height / 2 - target.bottom * cellPitch * zoom, Math.min(viewport.height / 2 - target.top * cellPitch * zoom, y)),
  }), [bounds.left, bounds.top, bounds.right, bounds.bottom, cellPitch, viewport.width, viewport.height,zoom]);

  const focusSlot = useCallback((slot: number, remember = true) => {
    const layout = expandedStickerLayout(slot, slots);
    const focus = layout.get(slot);
    if (!focus) return;
    if (remember) focusedTrackIdRef.current = wallTracksRef.current[slot]?.id ?? null;
    setSelectedSlot(slot);
    setPanning(false);
    setCamera(clampCamera(viewport.width / 2 - (focus.x + focus.columns / 2) * cellPitch * zoom + STICKER_GAP / 2, viewport.height / 2 - (focus.y + focus.rows / 2) * cellPitch * zoom + STICKER_GAP / 2, layoutBounds(layout)));
  }, [cellPitch, clampCamera, layoutBounds, slots, viewport.height, viewport.width,zoom]);

  const focusCurrent = () => {
    onRecallLoading?.();
    if (activeIndex < 0) { onFocusPlaying?.(); return; }
    setImmersive(false);
    focusSlot(activeIndex);
    playUiSound('enter');
  };

  const openBar = usePlayerBarGesture(focusCurrent, () => { onRecallLoading?.(); onExpandPlayer(); });
  const lastExpand = useRef(0);
  useEffect(() => {
    if (!expandRequest || lastExpand.current === expandRequest || !hasPlayback) return;
    const index = wallTracks.findIndex(item => item.id === track.id);
    if (index < 0) return;
    lastExpand.current = expandRequest; focusSlot(index); setImmersive(true); setPanning(false);
  }, [expandRequest, hasPlayback, track.id, wallTracks, focusSlot]);

  useEffect(() => {
    const node = wallRef.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {if(entry.contentRect.width>0&&entry.contentRect.height>0)setViewport({ width: entry.contentRect.width, height: entry.contentRect.height });});
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  // Recenter on an actual viewport change, not on every appended source reply.
  useEffect(() => { focusSlot(selectedSlot, false); }, [cellPitch, viewport.width, viewport.height,zoom]);
  useEffect(() => { if (displayTracks === undefined) focusSlot(Math.max(0, queueIndex >= 0 ? queueIndex : activeIndex)); }, [queueSignature, displayTracks === undefined]);
  useEffect(() => {
    if (displayTracks === undefined) { displayedIdsRef.current = []; return; }
    const ids = wallTracks.map(item => item.id), previousIds = displayedIdsRef.current;
    displayedIdsRef.current = ids;
    const appended = previousIds.length > 0 && previousIds.length <= ids.length && previousIds.every((id, index) => id === ids[index]);
    if (!slots.length || appended) return;
    const previous = wallTracks.findIndex(item => item.id === focusedTrackIdRef.current);
    focusSlot(previous >= 0 ? previous : 0);
  }, [displayTracks === undefined, displaySignature, slots.length]);
  useEffect(() => {
    if (hasPlayback && displayTracks !== undefined && activeIndex >= 0) focusSlot(activeIndex);
  }, [track.id, hasPlayback]);

  // Following playback does not interrupt a poster selected for browsing.
  useEffect(() => {
    if (displayTracks !== undefined || activeIndex < 0) return;
    focusSlot(activeIndex);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track.id]);

  useEffect(()=>{const restore=pendingRestore.current;if(!restore)return;pendingRestore.current=undefined;setSelectedSlot(Math.max(0,wallTracks.findIndex(v=>v.id===restore.selectedId)));setCamera({x:restore.camera.x,y:restore.camera.y});setZoom(restore.camera.scale);},[restored]);

  const lastFocus = useRef(0);
  useEffect(() => {
    if (!focusRequest || lastFocus.current === focusRequest || !hasPlayback) return;
    if (activeIndex < 0) {
      // A restored wall or a zone may still mask the newly selected queue.
      setZone('');
      setRestored(undefined);
      return;
    }
    lastFocus.current = focusRequest;
    setImmersive(false);
    focusSlot(activeIndex);
  }, [focusRequest, hasPlayback, activeIndex, focusSlot]);

  const appliedRevision=useRef<number|undefined>(undefined);
  useEffect(()=>{
    if(!assistantView||appliedRevision.current===assistantView.revision)return;
    if(assistantView.immersive===false){
      appliedRevision.current=assistantView.revision;
      setTurn(null);setPureLyrics(false);setImmersive(false);setPanning(false);
      setZone(assistantView.zone||'');return;
    }
    if(turn)return;
    if(pureSideOpen||lyricControlsOpen){setPureSideOpen(false);setLyricControlsOpen(false);return;}
    if(activeIndex<0){setZone('');setRestored(undefined);return;}
    appliedRevision.current=assistantView.revision;
    focusSlot(activeIndex);setPanning(false);
    const page=assistantView.togglePage?!pureLyrics:assistantView.pure;
    if(!immersive){setImmersive(true);setPureLyrics(page??false);}
    else if(page!==undefined)switchPage(page);
  },[assistantView,turn,pureSideOpen,lyricControlsOpen,activeIndex,focusSlot,pureLyrics,immersive,switchPage]);
  useEffect(() => {
    if (!immersive) setPureLyrics(false);
    if (!pureLyrics || !immersive) { setPureSideOpen(false); setLyricControlsOpen(false); }
  }, [pureLyrics, immersive]);
  useEffect(() => {
    if (!immersive) return;
    const restoreSticker = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('.fx-drawer') || document.querySelector('.listening-lyric-controls[open]') || document.querySelector('[role="dialog"],.zenix-queue,.island-expanded')) return;
      if (pureSideOpen) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setPureSideOpen(false);
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      setImmersive(false);
      setPureLyrics(false);
      playUiSound('cancel');
    };
    window.addEventListener('keydown', restoreSticker, true);
    return () => window.removeEventListener('keydown', restoreSticker, true);
  }, [immersive, pureSideOpen]);

  useEffect(() => {
    const node = wallRef.current;
    if (!node || !showStickers) return;
    const onWheel = (event: WheelEvent) => {
      if (immersive) {
        if (event.ctrlKey || event.metaKey || rhythm || pureSideOpen || lyricControlsOpen ||
            (event.target as Element).closest('.pure-side-dock,.fx-drawer,input,select,[role="slider"]')) return;
        if (Math.abs(event.deltaX) >= 36 && Math.abs(event.deltaX) > Math.abs(event.deltaY) * 1.4) {
          event.preventDefault();
          event.stopPropagation();
          const now = performance.now();
          if (now < wheelUntil.current) return;
          wheelUntil.current = now + 450;
          switchPage(event.deltaX > 0);
        }
        return;
      }
      if(event.ctrlKey||event.metaKey){event.preventDefault();setZoom(previous=>Math.max(.4,Math.min(2.5,previous*Math.exp(-event.deltaY*.002))));return;}
      event.preventDefault();
      playUiSound('slide');
      const dx = event.shiftKey && !event.deltaX ? event.deltaY : event.deltaX;
      const dy = event.shiftKey && !event.deltaX ? 0 : event.deltaY;
      setPanning(true);
      setCamera(previous => clampCamera(previous.x - dx, previous.y - dy));
      if (wheelTimer.current) clearTimeout(wheelTimer.current);
      wheelTimer.current = setTimeout(() => setPanning(false), 140);
    };
    node.addEventListener('wheel', onWheel, { passive: false, capture: immersive });
    return () => { node.removeEventListener('wheel', onWheel, immersive); if (wheelTimer.current) clearTimeout(wheelTimer.current); };
  }, [clampCamera, immersive, showStickers, rhythm, pureSideOpen, lyricControlsOpen, switchPage]);

  const pointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!showStickers || event.button !== 0 || !event.isPrimary) return;
    didDragRef.current = false;
    if (immersive) {
      if (turn || rhythm || pureSideOpen || lyricControlsOpen || document.querySelector('.listening-lyric-controls[open],.fx-drawer') ||
          (event.target as Element).closest('button:not(.yz-lattice-lyric),input,select,a,[role="slider"],.pure-side-dock,.fx-game,.fx-drawer')) return;
      pageDrag.current = {id:event.pointerId,x:event.clientX,y:event.clientY,horizontal:false};
      return;
    }
    if (zoneEditing) return;
    if ((event.target as Element).closest('.yz-sticker.is-expanded button, .yz-sticker.is-expanded input')) return;
    dragRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY, cameraX: camera.x, cameraY: camera.y, dragged: false };
  };
  const pointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const swipe = pageDrag.current;
    if (swipe?.id === event.pointerId) {
      const dx = event.clientX - swipe.x, dy = event.clientY - swipe.y;
      if (!swipe.horizontal) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
        if (Math.abs(dx) <= Math.abs(dy) * 1.4) { pageDrag.current = null; return; }
        swipe.horizontal = true;
        didDragRef.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
      }
      if (!reduced) event.currentTarget.style.setProperty('--page-drag', Math.max(-36, Math.min(36, dx * .18)) + 'px');
      return;
    }
    const drag = dragRef.current;
    if (!drag || drag.id !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!drag.dragged && Math.hypot(dx, dy) > 7) {
      drag.dragged = true;
      didDragRef.current = true;
      setDragging(true);
      playUiSound('slide');
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (drag.dragged) setCamera(clampCamera(drag.cameraX + dx, drag.cameraY + dy));
  };
  const pointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    const swipe = pageDrag.current;
    if (swipe?.id === event.pointerId) {
      pageDrag.current = null;
      event.currentTarget.style.removeProperty('--page-drag');
      const dx = event.clientX - swipe.x;
      if (event.type === 'pointerup' && swipe.horizontal && Math.abs(dx) >= 56 &&
          Math.abs(dx) > Math.abs(event.clientY - swipe.y) * 1.4) switchPage(dx < 0);
      return;
    }
    if (dragRef.current?.id !== event.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const clickCapture = (event: MouseEvent<HTMLDivElement>) => {
    if (!didDragRef.current || event.detail === 0) return;
    didDragRef.current = false;
    event.preventDefault();
    event.stopPropagation();
  };
  const playFocused = () => focusedChoiceIsCurrent ? onTogglePlay() : onPlayTrack(focusedChoice);

  const originalsById=useMemo(()=>new Map(wallTracks.map(song=>[song.id,song])),[wallTracks]);
  const originalSong=(song:Track)=>originalsById.get(song.id);
  const displayPlay=(song:Track)=>{
    const original=originalSong(song);
    if(!original)return;
    const candidate=original.searchAlternatives?.find(item=>item.id===chosenVariants[original.id])
      ||original.searchAlternatives?.find(item=>sources.some(source=>source.id===item.providerId&&source.enabled&&source.manifest.capabilities.includes('resolvePlayback')))
      ||original;
    const choice=chosenVariants[original.id]?{...candidate,preferredPlaybackProviderId:candidate.providerId}:candidate;
    const current=hasPlayback&&(choice.id===track.id||containsTrack(original,track.id)&&!chosenVariants[original.id]);
    if(current)onTogglePlay();else onPlayTrack(choice);
  };
  const presentationProps={
    tracks:presentationTracks,selectedId:wallTracks[selectedSlot]?.id,
    currentId:hasPlayback?wallTracks[activeIndex]?.id:undefined,playing,cardScale:presentation.cardScale,motionLevel:settings.motion,
    onFocus:(song:Track)=>{const index=wallTracks.findIndex(item=>item.id===song.id);if(index>=0)focusSlot(index);},
    onPlay:displayPlay,
    onExpand:()=>{if(!focusedIsCurrent)return;focusSlot(activeIndex);setImmersive(true);setPanning(false);},
    renderCover:(song:Track)=><CoverArt title={song.title} coverUrl={trackCoverUrl(originalSong(song)||song)}/>,
    renderActions:(song:Track)=>{
      const original=originalSong(song);
      return original?<>
        <TrackQuickActions track={original} personal={personal} onToggleSaved={onToggleSaved} onAddToPlaylist={onAddToPlaylist} onCreatePlaylist={onCreatePlaylist} compact/>
        {original.id===focusedTrack.id&&<TrackVersions track={original} selected={focusedChoice} sources={sources} load={loadSourceDiagnostics} select={candidate=>setChosenVariants(previous=>({...previous,[original.id]:candidate.id}))}/>}
      </>:null;
    },
  };

  const readDesktopPractice = useCallback(async (): Promise<PracticeState> => {
    try {
      const { player } = await import('../core/player');
      const state = player.practiceState();
      return { loop: state.loop ?? null, rate: state.rate || 1 };
    } catch {
      return { loop: null, rate: 1 };
    }
  }, []);
  const applyDesktopPractice = useCallback(async (args: { enabled?: boolean; start?: number; end?: number; rate?: number }): Promise<PracticeState> => {
    const { player } = await import('../core/player');
    const current = hasPlayback ? track : null;
    const expected = current ? {
      id: current.id,
      remoteId: current.remoteId,
      replacementPlayback: (current as Track).replacementPlayback,
      playbackProviderId: (current as Track).playbackProviderId,
    } : undefined;
    const state = player.configurePractice({ ...args, expected: args.enabled ? expected : undefined });
    return { loop: state.loop ?? null, rate: state.rate || 1 };
  }, [hasPlayback, track]);
  const desktopPlayerRef = useRef<{ snapshot?: { position: number } } | null>(null);
  useEffect(() => {
    let alive = true;
    void import('../core/player').then(({ player }) => { if (alive) desktopPlayerRef.current = player; }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const setDesktopRepeat = useCallback((next: RepeatMode) => {
    if (onSetRepeat) { onSetRepeat(next); return; }
    if (next === repeat || !onCycleRepeat) return;
    const order: RepeatMode[] = ['off', 'all', 'one'];
    const steps = (order.indexOf(next) - order.indexOf(repeat) + 3) % 3;
    for (let i = 0; i < steps; i++) onCycleRepeat();
  }, [onSetRepeat, onCycleRepeat, repeat]);

  return <div className={`yz-lattice zenix-motion-${settings.motion}${immersive ? ' is-immersive' : ''}${immersive&&pureLyrics?' is-pure-lyrics':''}${immersive && pureLyrics && prefs.fxMode==='classic'?' is-classic-pure':''}`} data-lyric-theme={theme.id} style={themeVariables(theme)}>
    {!immersive&&<div className="yz-space-presentation-shell"><div className="yz-space-presentation-toolbar">{presentation.error&&<div className="space-presentation-error" role="alert"><span>{presentation.error}</span><button aria-label="关闭展示偏好错误" onClick={presentation.dismissError}>×</button></div>}
    {(settings.zones.length>0||restored)&&<nav className="zenix-space-zones" aria-label="音乐空间分区"><button aria-pressed={!activeZone} onClick={()=>setZone('')}>全部歌曲</button>{settings.zones.map(item=><button key={item.id} data-space-zone={item.id} onDragOver={event=>{if(zoneEditing)event.preventDefault();}} onDrop={event=>{event.preventDefault();const id=event.dataTransfer.getData('application/x-zenix-track');if(!baseTracks.some(song=>song.id===id))return;try{commitSpace({...settings,zones:settings.zones.map(zone=>zone.id===item.id?{...zone,trackIds:[...new Set([...zone.trackIds,id])]}:zone)});}catch(error){window.dispatchEvent(new CustomEvent('zenix-audio-notice',{detail:error instanceof Error?error.message:String(error)}));}}} aria-pressed={zone===item.id} onClick={()=>{setZone(item.id);setSelectedSlot(0);}}>{item.name}</button>)}{presentation.mode==='sticker'&&<button aria-pressed={zoneEditing} onClick={()=>setZoneEditing(value=>!value)}>{zoneEditing?'完成分区整理':'拖动贴纸归类'}</button>}{restored&&<button onClick={()=>{setRestored(undefined);setZone('');setZoom(1);}}>返回原空间</button>}</nav>}
    </div>{presentation.mode==='list'&&<div className="yz-space-presentation-stage"><SimpleSongList {...presentationProps}/></div>}</div>}
    {!wallTracks.length&&showStickers&&<p className="zenix-space-empty">分区内没有当前空间中的歌曲。</p>}
    {immersive && focusedIsCurrent && !rhythm && <div className="yz-pure-pages" role="group" aria-label="播放页" aria-busy={!!turn} inert={pureSideOpen || undefined}>
      <button type="button" aria-label="封面" aria-pressed={!pureLyrics} onClick={() => switchPage(false)}>封面</button>
      <button type="button" aria-label="歌词纯净模式" aria-pressed={pureLyrics} onClick={() => switchPage(true)}>纯净歌词</button>
    </div>}
    {turn && <div className="yz-page-grid-mask" data-phase={turn.phase} aria-hidden="true">
      {Array.from({length:144}, (_, i) => <i key={i} style={{animationDelay: ((i % 16) + Math.floor(i / 16)) * 4 + 'ms'}} />)}
    </div>}
    <div inert={!!turn || undefined} className="yz-sticker-viewport" aria-hidden={!showStickers} style={{visibility:showStickers?undefined:'hidden',pointerEvents:showStickers?undefined:'none'}} ref={wallRef} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerEnd} onPointerCancel={pointerEnd} onLostPointerCapture={pointerEnd} onClickCapture={clickCapture}>
      <div className={`yz-sticker-world${dragging || panning ? ' is-panning' : ''}`} style={{ width: immersive ? viewport.width : wallWidth, height: immersive ? viewport.height : wallHeight, transform: immersive ? 'translate3d(var(--page-drag, 0px),0,0)' : `translate3d(${camera.x}px,${camera.y}px,0) scale(${zoom})`,transformOrigin:'0 0' }}>
        {showStickers&&visibleSlots.map(slot => {
          const tile = slots[slot];
          const itemIndex = slot;
          const item = wallTracks[itemIndex];
          const rect = expandedRects.get(slot) ?? tile;
          const expanded = slot === selectedSlot;
          const current = hasPlayback && containsTrack(item, track.id);
          // Keep only the camera's visible posters and a small overscan mounted.
          const overscan = cellPitch * (dragging || panning ? 1.5 : 1);
          if (!expanded && (immersive || rect.x * cellPitch * zoom + camera.x > viewport.width + overscan || rect.y * cellPitch * zoom + camera.y > viewport.height + overscan || (rect.x + rect.columns) * cellPitch * zoom + camera.x < -overscan || (rect.y + rect.rows) * cellPitch * zoom + camera.y < -overscan)) return null;
          return <div key={slot} draggable={zoneEditing} onDragStart={event=>{if(!zoneEditing){event.preventDefault();return;}event.dataTransfer.setData('application/x-zenix-track',item.id);event.dataTransfer.effectAllowed='copy';}} className={`yz-sticker${expanded ? ' is-expanded' : ''}${current ? ' is-current' : ''}${rect.columns * rect.rows <= 6 ? ' is-compact' : ''}`} style={{ left: immersive && expanded ? 0 : rect.x * cellPitch, top: immersive && expanded ? 0 : rect.y * cellPitch, width: immersive && expanded ? viewport.width : rect.columns * cellPitch - STICKER_GAP, height: immersive && expanded ? viewport.height : rect.rows * cellPitch - STICKER_GAP, visibility: immersive && !expanded ? 'hidden' : undefined }} onClick={() => { if (!expanded) { playUiSound('enter'); focusSlot(slot); } }} onKeyDown={event => {
            if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
            event.preventDefault();
            if (!expanded) focusSlot(slot);
            else if (event.key === 'Enter') playFocused();
          }} role={expanded ? 'group' : 'button'} tabIndex={expanded ? -1 : 0} title={expanded ? undefined : `展开 ${item.title} · ${item.artist}`} aria-label={`${item.title} · ${item.artist}`}>
            <CoverArt title={item.title} coverUrl={trackCoverUrl(item)} />
            <span className="yz-sticker-shade" />
            {expanded ? <>
              <div className="yz-sticker-focus-shade" />
              <div className="yz-sticker-focus-meta"><small>{focusedIsCurrent ? '正在播放 · ' : itemIndex < activeIndex ? '此前播放 · ' : ''}{String(itemIndex + 1).padStart(2, '0')}</small><h1>{item.title}</h1><BrowseLinks track={item}/></div>
              {focusedIsCurrent && (pureLyrics && immersive && prefs.fxMode!=='classic'
                ? <DesktopStage platform="desktop" prefs={prefs} track={track} duration={total} playing={playing} position={position}
                    reduced={reduced} lines={lyrics} lyricOffset={lyricDisplay.offset} translation={lyricDisplay.translation}/>
                : <LatticeLyrics lyrics={lyrics} fallbackPosition={position} display={lyricDisplay} pure={pureLyrics && immersive} immersive={immersive} focused={focusedIsCurrent} motion={settings.motion} viewportHeight={viewport.height} trackId={track.id} onSeek={onSeek} />)}
              {focusedIsCurrent && pureLyrics && immersive && <>
                {pureSideOpen && <div className="pure-side-scrim" aria-hidden="true" onClick={() => setPureSideOpen(false)} />}
                <div className={`pure-side-dock${pureSideOpen ? ' is-open' : ''}`}>
                  <button type="button" className="pure-side-handle" aria-label={pureSideOpen ? '收起纯净歌词侧边栏' : '展开纯净歌词侧边栏'} aria-expanded={pureSideOpen} title={pureSideOpen ? '收起功能栏' : '展开特效与功能栏'} onClick={() => setPureSideOpen(value => !value)}>
                    {pureSideOpen ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}
                  </button>
                  <aside className="pure-side-rail" aria-label="纯净歌词控制栏" aria-hidden={!pureSideOpen} inert={!pureSideOpen || undefined}>
                    <div className="pure-side-head">
                      <div className="pure-side-track">
                        <strong title={track.title}>{track.title}</strong>
                        <small title={track.artist}>{track.artist || '未知艺术家'}</small>
                      </div>
                      <button type="button" className="pure-side-close" aria-label="关闭侧边栏" onClick={() => setPureSideOpen(false)}><X size={16} /></button>
                    </div>
                    <div className="pure-side-transport" role="group" aria-label="播放控制">
                      <button type="button" aria-label="上一首" onClick={onPrevious}><SkipBack size={17} fill="currentColor" /></button>
                      <button type="button" className="is-primary" aria-label={playing ? '暂停' : '播放'} onClick={onTogglePlay}>{playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}</button>
                      <button type="button" aria-label="下一首" onClick={onNext}><SkipForward size={17} fill="currentColor" /></button>
                    </div>
                    <div className="pure-side-progress">
                      <ExpandedLatticeProgress fallbackPosition={position} total={total} onSeek={onSeek} />
                    </div>
                    <div className="pure-side-section">
                      <span className="pure-side-label"><Sparkles size={13} />动效模式</span>
                      <PureLyricsFxBar mode={prefs.fxMode} reduced={reduced} layout="rail" onSelect={() => setPureSideOpen(false)} />
                    </div>
                    <div className="pure-side-section">
                      <span className="pure-side-label">歌词与系统功能</span>
                      <div className="pure-side-actions">
                        {onOpenHub && <button type="button" title="切换模式与歌单" aria-label="切换模式与歌单"
                          onClick={() => { setPureSideOpen(false); onOpenHub(); }}><Layers size={17}/>切换模式与歌单</button>}
                        <button type="button" aria-label="歌词设置与校正" onClick={() => { setPureSideOpen(false); setLyricControlsOpen(true); }}><SlidersHorizontal size={16} /><span>调整歌词</span></button>
                        {onToggleDesktopLyrics && <button type="button" aria-pressed={desktopLyricsVisible} onClick={() => { onToggleDesktopLyrics(); setPureSideOpen(false); }}><Captions size={16} /><span>{desktopLyricsVisible ? '关闭桌面歌词' : '开启桌面歌词'}</span></button>}
                        <button type="button" aria-label="播放队列" onClick={() => { setPureSideOpen(false); onOpenQueue(); }}><ListMusic size={16} /><span>当前队列 · {queue.length}</span></button>
                        <button type="button" aria-label="搜索歌曲" onClick={() => { setPureSideOpen(false); onOpenSearch(); }}><Search size={16} /><span>搜索音乐</span></button>
                        <button type="button" aria-label="选项" onClick={() => { setPureSideOpen(false); onOpenSettings(); }}><Settings2 size={16} /><span>系统设置</span></button>
                        <button type="button" aria-label="退出歌词纯净模式" onClick={() => { setPureSideOpen(false); setPureLyrics(false); playUiSound('cancel'); }}><LogOut size={16} /><span>退出纯净模式</span></button>
                        <button type="button" aria-label="还原歌曲贴纸" onClick={() => { setPureSideOpen(false); setPureLyrics(false); setImmersive(false); setPanning(false); playUiSound('cancel'); }}><Minimize2 size={16} /><span>还原歌曲贴纸</span></button>
                        <button type="button" aria-label="个人主页" onClick={() => { setPureSideOpen(false); onBack(); }}><Home size={16} /><span>返回主页</span></button>
                      </div>
                    </div>
                  </aside>
                </div>
              </>}
              <div className="yz-sticker-corner-actions">
                {focusedIsCurrent && (!immersive || pureLyrics) && <button type="button" className="yz-sticker-expand-btn" onClick={() => { setImmersive(value => !value); setPanning(false); playUiSound(immersive ? 'cancel' : 'enter'); }} title={immersive ? '还原歌曲贴纸' : '放大歌曲至窗口'} aria-label={immersive ? '还原歌曲贴纸' : '放大歌曲至窗口'} aria-pressed={immersive}>{immersive ? <Minimize2 size={18} /> : <Maximize2 size={17} />}</button>}
                <button type="button" className={`yz-sticker-play-fab ${focusedChoiceIsCurrent && playing ? 'is-playing' : ''}`} onClick={playFocused} title={focusedChoiceIsCurrent && playing ? '暂停' : `播放 ${item.title}`} aria-label={focusedChoiceIsCurrent && playing ? '暂停' : `播放 ${item.title}`}>{focusedChoiceIsCurrent && playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}</button>
              </div>
              {focusedIsCurrent&&!immersive&&<button type="button" className="yz-pure-lyrics-toggle" aria-label="歌词纯净模式" aria-pressed={false} onClick={()=>{setPureSideOpen(false);setPureLyrics(true);setImmersive(true);setPanning(false);}}><Captions size={17}/>歌词纯净模式</button>}
              <div className="yz-sticker-focus-controls">
                <div className="yz-sticker-focus-bar">
                  <PlaybackQuickControl
                    compact
                    currentTrack={hasPlayback ? track : null}
                    position={position}
                    duration={total}
                    queueCount={queue.length}
                    shuffle={shuffle}
                    repeat={repeat}
                    volume={volume}
                    muted={muted}
                    onOpenQueue={onOpenQueue}
                    onSetShuffle={next => { if (next !== shuffle) onToggleShuffle?.(); }}
                    onSetRepeat={setDesktopRepeat}
                    onVolumeChange={onVolumeChange}
                    onToggleMute={onToggleMute}
                    readPractice={readDesktopPractice}
                    applyPractice={applyDesktopPractice}
                    getLivePosition={() => desktopPlayerRef.current?.snapshot?.position ?? position}
                  />
                  <TrackVersions track={item} selected={focusedChoice} sources={sources} load={loadSourceDiagnostics} select={candidate=>setChosenVariants(previous=>({...previous,[item.id]:candidate.id}))}/>
                </div>
                {focusedIsCurrent && <ExpandedLatticeProgress fallbackPosition={position} total={total} onSeek={onSeek} />}
              </div>
            </> : <>
              <span className="yz-sticker-badge">{current ? '正在播放 · ' : itemIndex < activeIndex ? '此前播放 · ' : ''}{String(itemIndex + 1).padStart(2, '0')}</span>
              <span className="yz-sticker-caption"><strong>{item.title}</strong><small>{item.artist || '未知艺术家'}</small></span>
            </>}
          </div>;
        })}
      </div>
    <SpaceDisplayOnboarding open={presentation.needsOnboarding&&!immersive} error={presentation.error} onChoose={mode=>presentation.change({mode})}/>
    </div>
    <button className="yz-lattice-back" onClick={onBack} aria-label="个人主页" title="个人主页"><Home size={19} /></button>
    {immersive && !pureLyrics && searchAvailable && <div className="yz-immersive-top-actions">
      <button type="button" onClick={onOpenSearch} title="搜索歌曲" aria-label="搜索歌曲"><Search size={17}/></button>
      {onOpenHub && <button type="button" onClick={onOpenHub} title="切换模式与歌单" aria-label="切换模式与歌单"><Layers size={17}/></button>}
    </div>}
    <div className="yz-lattice-mini" data-companion-ground="playback" data-companion-ground-priority="30" onClick={event => { if (!(event.target as Element).closest('button,input,select,a,[role="button"]')) openBar(); }}>
      <button className="yz-lattice-mini-focus" onClick={openBar} title="单击定位，双击放大当前歌曲"><CoverArt title={track.title} coverUrl={trackCoverUrl(track)} />{loadingHidden && <LoaderCircle data-loading-hidden="true" size={16} aria-label="后台加载中，单击召回进度" role="img"/>}<span className="yz-lattice-mini-text"><strong>{track.title}</strong><em>{track.artist || '未知艺术家'}</em></span></button>
      <button className={`yz-lattice-mini-lyrics${desktopLyricsVisible ? ' is-active' : ''}`} onClick={onToggleDesktopLyrics} disabled={!onToggleDesktopLyrics} title={desktopLyricsVisible ? '关闭桌面歌词' : '打开桌面歌词'} aria-label={desktopLyricsVisible ? '关闭桌面歌词' : '打开桌面歌词'} aria-pressed={desktopLyricsVisible}><Captions size={18} /></button>
      <TrackQuickActions track={track} personal={personal} onToggleSaved={onToggleSaved} onAddToPlaylist={onAddToPlaylist} onCreatePlaylist={onCreatePlaylist} compact />
      <MiniLatticeProgress fallbackPosition={position} total={total} hasPlayback={hasPlayback} onSeek={onSeek} />
      <div className="yz-lattice-mini-controls">
        <button onClick={onPrevious} title="上一首" aria-label="上一首"><SkipBack size={16} fill="currentColor" /></button>
        <button onClick={onTogglePlay} title={playing ? '暂停' : '播放'} aria-label={playing ? '暂停' : '播放'}>{playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}</button>
        <button onClick={onNext} title="下一首" aria-label="下一首"><SkipForward size={16} fill="currentColor" /></button>
        <button onClick={onToggleShuffle} disabled={!onToggleShuffle} className={shuffle ? 'is-active' : ''} title="随机播放" aria-label="随机播放"><Shuffle size={16} /></button>
        <button onClick={onCycleRepeat} disabled={!onCycleRepeat} className={repeat !== 'off' ? 'is-active' : ''} title="循环模式" aria-label="循环模式">{repeat === 'one' ? <Repeat1 size={16} /> : <Repeat2 size={16} />}</button>
        <button onClick={onOpenQueue} title="播放队列" aria-label="播放队列"><ListMusic size={17} /></button>
        <button onClick={() => onToggleMute ? onToggleMute() : onVolumeChange(muted || volume === 0 ? .7 : 0)} title="静音" aria-label="切换静音">{muted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}</button>
        <input type="range" min={0} max={1} step={.01} value={muted ? 0 : volume} onChange={event => onVolumeChange(Number(event.target.value))} aria-label="音量" style={{ '--range-fill': `${(muted ? 0 : volume) * 100}%` } as CSSProperties} />
      </div>
      {immersive && <button type="button" className="yz-sticker-expand-btn yz-lattice-mini-restore" onClick={() => { setImmersive(false); setPanning(false); playUiSound('cancel'); }} title="还原歌曲贴纸" aria-label="还原歌曲贴纸" aria-pressed={true}><Minimize2 size={17} /></button>}
    </div>
    {immersive && focusedIsCurrent && (pureLyrics
      ? <LyricControls key="pure" value={lyricDisplay} change={changeLyricDisplay} controlledOpen={lyricControlsOpen}
          onClose={() => { setLyricControlsOpen(false); wallRef.current?.querySelector<HTMLButtonElement>('.pure-side-handle')?.focus(); }}/>
      : lyricBannerHidden
        ? <button type="button" className="lyric-banner-recall" aria-label="显示歌词设置与校正" title="显示歌词设置与校正" onClick={()=>setLyricBannerHidden(false)}><SlidersHorizontal size={16}/></button>
        : <LyricControls key="cover" value={lyricDisplay} change={changeLyricDisplay} onHide={()=>setLyricBannerHidden(true)}/>)}
    <button className="yz-lattice-settings" onClick={onOpenSettings} title="选项" aria-label="选项"><Settings2 size={20} /></button>
  </div>;
}
