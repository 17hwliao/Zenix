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
import type { InstalledSource } from '../core/types';
import { containsTrack } from '../core/searchGroups';
const loadSourceDiagnostics = () => window.yzqxy!.sources.diagnostics();
import { Captions, Home, ListMusic, LoaderCircle, Maximize2, Minimize2, Pause, Play, Repeat1, Repeat2, Search, Settings2, Shuffle, SkipBack, SkipForward, SlidersHorizontal, Volume2, VolumeX } from 'lucide-react';
import { playUiSound } from '../core/sounds';
import { trackCoverUrl } from '../core/trackCover';
import CoverArt from './CoverArt';
import TrackQuickActions from './TrackQuickActions';
import { usePlayerBarGesture } from './usePlayerBarGesture';
import { formatTime } from './formatTime';
import type { PersonalState } from '../core/types';
import { STICKER_GAP, expandedStickerLayout, indexStickerRects, stickerSlotsForCount, type StickerRect } from './stickerMosaic';
import type { LyricLineView, RepeatMode, TrackView } from './types';
import {lyricWindow, themeVariables} from '../features/themes/model';
import {useActiveTheme} from '../features/themes/storage';
import '../features/themes/themes.css';

type LatticePlayerProps = {
  assistantView?: {pure?:boolean;zone?:string;revision:number};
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
  searchRevealed?: boolean;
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
  const visible=pure
    ? lyricWindow(lyrics,highlighted,2)
    : lyrics.map((line,index)=>({line,sourceIndex:index,distance:Math.abs(index-highlighted)}));

  useEffect(() => {
    const container=containerRef.current;
    const line=lineRefs.current[preview??activeLine];
    if (!container||!line||!focused) return;
    const lineTop=line.getBoundingClientRect().top-container.getBoundingClientRect().top+container.scrollTop;
    container.scrollTo({
      top:Math.max(0,lineTop-(pure&&immersive?container.clientHeight/2-line.clientHeight/2:22)),
      behavior:motion==='reduced'?'auto':'smooth',
    });
  },[activeLine,preview,focused,trackId,immersive,pure,viewportHeight,motion]);

  useEffect(() => {
    const container=containerRef.current;
    if (!container||!lyrics.length||!focused) return;
    const browse=(event:WheelEvent) => {
      if (event.ctrlKey||event.metaKey||!event.deltaY) return;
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
  },[activeLine,focused,lyrics.length]);

  useEffect(() => {
    previewRef.current=null;
    setPreview(null);
    if (resetTimer.current) clearTimeout(resetTimer.current);
    return () => { if (resetTimer.current) clearTimeout(resetTimer.current); };
  },[trackId]);

  return <div className={`yz-lattice-lyrics${display.focus?' listening-lyric-focus':''}${pure?' is-theme-window':''}`} data-custom-size={display.customSize} data-custom-height={display.customLineHeight} data-custom-weight={display.customWeight} style={{fontSize:display.customSize&&!pure?display.fontSize:undefined,lineHeight:display.customLineHeight&&!pure?display.lineHeight:undefined,fontWeight:display.customWeight&&!pure?display.weight:undefined}} ref={containerRef}>
    {lyrics.length?visible.map(({line,sourceIndex,distance}) => <button key={`${line.time}-${sourceIndex}`} ref={element => { lineRefs.current[sourceIndex]=element; }} data-distance={pure?Math.min(2,distance):undefined} className={`yz-lattice-lyric ${sourceIndex===highlighted?'is-current':''} ${sourceIndex<highlighted?'is-past':''}`} onClick={() => {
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
  onToggleMute, onToggleShuffle, onCycleRepeat, onOpenQueue, onExpandPlayer, focusRequest = 0, loadingHidden, onRecallLoading, onFocusPlaying, expandRequest = 0, onOpenSettings, onOpenSearch, searchAvailable = true, searchRevealed = false, desktopLyricsVisible = false, onToggleDesktopLyrics,
}: LatticePlayerProps) {
  const pendingRestore=useRef<SpaceBookmark|undefined>(undefined);
  const settings=useSpaceSettings(),[zone,setZone]=useState(''),[zoneEditing,setZoneEditing]=useState(false),[restored,setRestored]=useState<TrackView[]>(),[zoom,setZoom]=useState(1);
  const [pureLyrics,setPureLyrics]=useState(false);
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
  const [immersive, setImmersive] = useState(Boolean(assistantView?.pure));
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
  useEffect(()=>{if(!assistantView)return;setPureLyrics(Boolean(assistantView.pure));setImmersive(Boolean(assistantView.pure));setZone(assistantView.zone||'');if(assistantView.pure){setSelectedSlot(Math.max(0,queue.findIndex(song=>song.id===track?.id)));setPanning(false);}},[assistantView]);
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

  useEffect(() => {
    if (!immersive) return;
    const restoreSticker = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || document.querySelector('.fx-drawer') || document.querySelector('[role="dialog"],.zenix-queue')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setImmersive(false);
      setPureLyrics(false);
      playUiSound('cancel');
    };
    window.addEventListener('keydown', restoreSticker, true);
    return () => window.removeEventListener('keydown', restoreSticker, true);
  }, [immersive]);

  useEffect(() => {
    const node = wallRef.current;
    if (!node || !showStickers) return;
    const onWheel = (event: WheelEvent) => {
      if (immersive) return;if(event.ctrlKey||event.metaKey){event.preventDefault();setZoom(previous=>Math.max(.4,Math.min(2.5,previous*Math.exp(-event.deltaY*.002))));return;}
      event.preventDefault();
      playUiSound('slide');
      const dx = event.shiftKey && !event.deltaX ? event.deltaY : event.deltaX;
      const dy = event.shiftKey && !event.deltaX ? 0 : event.deltaY;
      setPanning(true);
      setCamera(previous => clampCamera(previous.x - dx, previous.y - dy));
      if (wheelTimer.current) clearTimeout(wheelTimer.current);
      wheelTimer.current = setTimeout(() => setPanning(false), 140);
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => { node.removeEventListener('wheel', onWheel); if (wheelTimer.current) clearTimeout(wheelTimer.current); };
  }, [clampCamera, immersive, showStickers]);

  const pointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!showStickers || zoneEditing || immersive || event.button !== 0 || !event.isPrimary) return;
    didDragRef.current = false;
    if ((event.target as Element).closest('.yz-sticker.is-expanded button, .yz-sticker.is-expanded input')) return;
    dragRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY, cameraX: camera.x, cameraY: camera.y, dragged: false };
  };
  const pointerMove = (event: PointerEvent<HTMLDivElement>) => {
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
    if (dragRef.current?.id !== event.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const clickCapture = (event: MouseEvent<HTMLDivElement>) => {
    if (!didDragRef.current) return;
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

  return <div className={`yz-lattice zenix-motion-${settings.motion}${immersive ? ' is-immersive' : ''}${immersive&&pureLyrics?' is-pure-lyrics':''}`} data-lyric-theme={theme.id} style={themeVariables(theme)}>
    {!immersive&&<div className="yz-space-presentation-shell"><div className="yz-space-presentation-toolbar">{presentation.error&&<div className="space-presentation-error" role="alert"><span>{presentation.error}</span><button aria-label="关闭展示偏好错误" onClick={presentation.dismissError}>×</button></div>}
    {(settings.zones.length>0||restored)&&<nav className="zenix-space-zones" aria-label="音乐空间分区"><button aria-pressed={!activeZone} onClick={()=>setZone('')}>全部歌曲</button>{settings.zones.map(item=><button key={item.id} data-space-zone={item.id} onDragOver={event=>{if(zoneEditing)event.preventDefault();}} onDrop={event=>{event.preventDefault();const id=event.dataTransfer.getData('application/x-zenix-track');if(!baseTracks.some(song=>song.id===id))return;try{commitSpace({...settings,zones:settings.zones.map(zone=>zone.id===item.id?{...zone,trackIds:[...new Set([...zone.trackIds,id])]}:zone)});}catch(error){window.dispatchEvent(new CustomEvent('zenix-audio-notice',{detail:error instanceof Error?error.message:String(error)}));}}} aria-pressed={zone===item.id} onClick={()=>{setZone(item.id);setSelectedSlot(0);}}>{item.name}</button>)}{presentation.mode==='sticker'&&<button aria-pressed={zoneEditing} onClick={()=>setZoneEditing(value=>!value)}>{zoneEditing?'完成分区整理':'拖动贴纸归类'}</button>}{restored&&<button onClick={()=>{setRestored(undefined);setZone('');setZoom(1);}}>返回原空间</button>}</nav>}
    </div>{presentation.mode==='list'&&<div className="yz-space-presentation-stage"><SimpleSongList {...presentationProps}/></div>}</div>}
    {!wallTracks.length&&showStickers&&<p className="zenix-space-empty">分区内没有当前空间中的歌曲。</p>}
    <div className="yz-sticker-viewport" aria-hidden={!showStickers} style={{visibility:showStickers?undefined:'hidden',pointerEvents:showStickers?undefined:'none'}} ref={wallRef} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerEnd} onPointerCancel={pointerEnd} onClickCapture={clickCapture}>
      <div className={`yz-sticker-world${dragging || panning ? ' is-panning' : ''}`} style={{ width: immersive ? viewport.width : wallWidth, height: immersive ? viewport.height : wallHeight, transform: immersive ? 'translate3d(0,0,0)' : `translate3d(${camera.x}px,${camera.y}px,0) scale(${zoom})`,transformOrigin:'0 0' }}>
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
              {focusedIsCurrent && pureLyrics && immersive && <PureLyricsFxBar mode={prefs.fxMode} reduced={settings.motion==='reduced'}/>}
              {focusedIsCurrent && (pureLyrics && immersive && prefs.fxMode!=='classic'
                ? <DesktopStage platform="desktop" prefs={prefs} track={track} duration={total} playing={playing} position={position}
                    reduced={settings.motion==='reduced'} lines={lyrics} lyricOffset={lyricDisplay.offset} translation={lyricDisplay.translation}/>
                : <LatticeLyrics lyrics={lyrics} fallbackPosition={position} display={lyricDisplay} pure={pureLyrics} immersive={immersive} focused={focusedIsCurrent} motion={settings.motion} viewportHeight={viewport.height} trackId={track.id} onSeek={onSeek} />)}
              <div className="yz-sticker-corner-actions">
                {focusedIsCurrent && (!immersive || pureLyrics) && <button type="button" className="yz-sticker-expand-btn" onClick={() => { setImmersive(value => !value); setPanning(false); playUiSound(immersive ? 'cancel' : 'enter'); }} title={immersive ? '还原歌曲贴纸' : '放大歌曲至窗口'} aria-label={immersive ? '还原歌曲贴纸' : '放大歌曲至窗口'} aria-pressed={immersive}>{immersive ? <Minimize2 size={18} /> : <Maximize2 size={17} />}</button>}
                <button type="button" className={`yz-sticker-play-fab ${focusedChoiceIsCurrent && playing ? 'is-playing' : ''}`} onClick={playFocused} title={focusedChoiceIsCurrent && playing ? '暂停' : `播放 ${item.title}`} aria-label={focusedChoiceIsCurrent && playing ? '暂停' : `播放 ${item.title}`}>{focusedChoiceIsCurrent && playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}</button>
              </div>
              {focusedIsCurrent&&<button className="yz-pure-lyrics-toggle" aria-label={pureLyrics&&immersive?"退出歌词纯净模式":"歌词纯净模式"} aria-pressed={pureLyrics&&immersive} onClick={()=>{if(pureLyrics&&immersive)setPureLyrics(false);else{setPureLyrics(true);setImmersive(true);setPanning(false);}}}><Captions size={17}/>{pureLyrics&&immersive?"还原歌曲界面":"歌词纯净模式"}</button>}{focusedIsCurrent&&immersive&&(lyricBannerHidden ? <button type="button" className="lyric-banner-recall" aria-label="显示歌词设置与校正" title="显示歌词设置与校正" onClick={()=>setLyricBannerHidden(false)}><SlidersHorizontal size={16}/></button> : <LyricControls value={lyricDisplay} change={changeLyricDisplay} onHide={()=>setLyricBannerHidden(true)}/>)}<div className="yz-sticker-focus-controls">
                <TrackVersions track={item} selected={focusedChoice} sources={sources} load={loadSourceDiagnostics} select={candidate=>setChosenVariants(previous=>({...previous,[item.id]:candidate.id}))}/>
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
    {searchAvailable && <div className={`yz-lattice-search-zone${searchRevealed ? ' is-revealed' : ''}`}><button onClick={onOpenSearch} title="搜索歌曲" aria-label="搜索歌曲"><Search size={17} /><span>搜索音乐</span><kbd>Ctrl K</kbd></button></div>}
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
    <button className="yz-lattice-settings" onClick={onOpenSettings} title="选项" aria-label="选项"><Settings2 size={20} /></button>
  </div>;
}
