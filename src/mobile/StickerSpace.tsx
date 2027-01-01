import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, animate, motion, useMotionValue, useMotionValueEvent, useReducedMotion } from 'framer-motion';
import { Maximize2, Pause, Play } from 'lucide-react';
import TrackVersions from '../ui/TrackVersions';
import PlaybackQuickControl, { type PracticeState } from '../ui/PlaybackQuickPanel';
import { containsTrack } from '../core/searchGroups';
import type { SourceDiagnosticsState } from '../core/types';
import { command } from './native';
const loadSourceDiagnostics = () => command<SourceDiagnosticsState>('sourceDiagnostics');
import { activeLyricIndex, parseLyrics } from '../core/lyrics';
import type { LyricLine } from '../core/types';
import type { Track } from '../core/types';
import { STICKER_GAP, expandedStickerLayout, focusedStickerRect, stickerSlotsForCount } from '../ui/stickerMosaic';
import { Art } from './Player';
import { isNativeMobile, readLyrics, type MobileSnapshot } from './native';
import { useSongGesture } from './useSongGesture';
import { projectStickerLayout, type StickerGeometry } from './stickerMotion';
import { StickerCameraGesture } from './stickerCamera';
import { readMobilePlaybackProgress, useMobilePlaybackProgress } from './playbackProgress';
import {useSpaceSettings,writeSpace,rules,type SpaceBookmark} from '../features/space/state';
import '../features/space/space.css';
import {useSpacePresentation} from '../features/space/presentation';
import SimpleSongList from '../features/space/SimpleSongList';
import SpaceDisplayOnboarding from '../features/space/SpaceDisplayOnboarding';

/** Uses the desktop mosaic algorithm, finite posters and a touch camera. */
const layouts = new Map<string, ReturnType<typeof expandedStickerLayout>>();
function mobileLayout(count: number, selected: number, slots: ReturnType<typeof stickerSlotsForCount>) {
  const key = `${count}:${selected}`;
  let layout = layouts.get(key);
  if (!layout) {
    layout = expandedStickerLayout(selected, slots);
    if (layouts.size >= 32) layouts.delete(layouts.keys().next().value!);
    layouts.set(key, layout);
  }
  return layout;
}
export default memo(function StickerSpace({ hasMore, onLoadMore, assistantView, songs:providedSongs, state, label, play, full, actions, focusRequest, seek, longPress, suspended = false, onOpenQueue, act }: {
  hasMore: boolean;
  onLoadMore: () => void;
  assistantView?:{zone?:string;revision:number};
  songs: Track[]; state: MobileSnapshot; label: string; play: (song: Track) => void;
  full: () => void; actions: (song: Track) => ReactNode;
  seek: (seconds: number) => void;
  focusRequest: number;
  longPress?: (song:Track)=>void;
  suspended?: boolean;
  onOpenQueue?: () => void;
  act?: <T = unknown>(action: string, payload?: Record<string, unknown>) => Promise<T | undefined>;
}) {
  const zoneDrag=useRef<{id:string;pointer:number}|undefined>(undefined);
  const presentation=useSpacePresentation();
  const showStickers=presentation.mode==='sticker';
  const settings=useSpaceSettings(),[zone,setZone]=useState(''),[zoneEditing,setZoneEditing]=useState(false),[restored,setRestored]=useState<Track[]>(),[restoreVersion,setRestoreVersion]=useState(0);
  const pendingRestore=useRef<SpaceBookmark|undefined>(undefined);
  const presentationFocus=useRef<string|undefined>(undefined);
  const baseSongs=restored||providedSongs;
  const activeZone=settings.zones.find(value=>value.id===zone);
  const songs=useMemo(()=>activeZone?baseSongs.filter(song=>activeZone.trackIds.includes(song.id)):baseSongs,[baseSongs,activeZone]);
  useEffect(()=>{setRestored(undefined);setZone('');},[label]);
  useEffect(()=>{if(assistantView)setZone(assistantView.zone||'');},[assistantView]);
  const viewport = useRef<HTMLDivElement>(null), gesture = useRef(new StickerCameraGesture()), gestureOrigin=useRef({left:0,top:0});
  const dragged = useRef(false), x = useMotionValue(0), y = useMotionValue(0), scale=useMotionValue(1), systemReduced = useReducedMotion();
  const reduced=systemReduced||settings.motion==='reduced';
  const [camera, setCamera] = useState<{x:number;y:number;scale:number;toX?:number;toY?:number}>({ x: 0, y: 0, scale:1 });
  const cameraFlight = useRef(false), flightGeneration = useRef(0), gestureActive = useRef(false), cameraCommitAt = useRef(0);
  const cameraCommitted = useRef({x:0,y:0,scale:1});
  const cameraTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cameraValue=()=>({x:x.get(),y:y.get(),scale:scale.get()});
  const updateCamera = () => {
    if (cameraFlight.current || cameraTimer.current !== undefined) return;
    // MotionValues own every pointer frame. React receives a culling snapshot
    // only after the camera leaves the poster overscan or the gesture ends.
    if (gestureActive.current) {
      const current = cameraValue(), committed = cameraCommitted.current;
      const moved = Math.abs(current.x - committed.x) >= 120 || Math.abs(current.y - committed.y) >= 120;
      const zoomed = Math.abs(current.scale - committed.scale) >= Math.max(.1, committed.scale * .14);
      if (!moved && !zoomed) return;
    }
    const delay = gestureActive.current ? Math.max(0, 100 - (performance.now() - cameraCommitAt.current)) : 50;
    cameraTimer.current = setTimeout(() => {
      cameraTimer.current = undefined;
      cameraCommitAt.current = performance.now();
      const next = cameraValue();
      cameraCommitted.current = next;
      setCamera(next);
    }, delay);
  };
  useMotionValueEvent(x, 'change', updateCamera); useMotionValueEvent(y, 'change', updateCamera);useMotionValueEvent(scale,'change',updateCamera);
  useEffect(() => () => clearTimeout(cameraTimer.current), []);
  const animations = useRef<ReturnType<typeof animate>[]>([]);
  const [size, setSize] = useState({ width: 390, height: 500 }), [selected, setSelected] = useState(() => Math.max(0,songs.findIndex(song=>song.id===state.playback.track?.id))), [moving, setMoving] = useState(false);
  const [chosenVariants, setChosenVariants] = useState<Record<string, string>>({});
  const signature = useMemo(() => songs.map(song => song.id).join('|'), [songs]), player = state.playback;
  const previousLayout = useRef({ ids: [] as string[], focusRequest: -1, width: 0, height: 0 });
  const slots = useMemo(() => stickerSlotsForCount(songs.length), [songs.length]);
  // A focused poster expands inside the mosaic, as on PC. This is independent
  // of playback and of the explicit button that opens the full-screen player.
  const expanded = useMemo(() => mobileLayout(songs.length,Math.min(selected, songs.length - 1),slots), [selected, slots, songs.length]);
  const pitch = Math.max(32, Math.min(85, (size.width - 32) / 6, (size.height - 16) / 5.2));
  const rects = useMemo(() => slots.map((slot, index) => expanded.get(index) || slot), [slots, expanded]);
  const stickerElements = useRef(new Map<string, HTMLElement>()), stickerAnimations = useRef(new Map<string, Animation>());
  const layoutGeometry = useRef(new Map<string, StickerGeometry>()), transitionGeometry = useRef(layoutGeometry.current);
  const geometry = useMemo(() => new Map(songs.map((song,index) => { const rect=rects[index];return [song.id,{left:rect.x*pitch,top:rect.y*pitch,width:rect.columns*pitch-STICKER_GAP,height:rect.rows*pitch-STICKER_GAP}]; })), [songs,rects,pitch]);
  const currentTrackIndex=useMemo(()=>player.track?songs.findIndex(song=>containsTrack(song,player.track!.id)):-1,[songs,player.track?.id]);
  const visibleIndexes=useMemo(()=>{
    if(!songs.length)return [];
    const overscan=240,scale=camera.scale;
    const lowX=Math.min(camera.x,camera.toX??camera.x),highX=Math.max(camera.x,camera.toX??camera.x);
    const lowY=Math.min(camera.y,camera.toY??camera.y),highY=Math.max(camera.y,camera.toY??camera.y);
    const visible=(left:number,top:number,width:number,height:number)=>
      left*scale+lowX<size.width+overscan&&(left+width)*scale+highX>-overscan
      &&top*scale+lowY<size.height+overscan&&(top+height)*scale+highY>-overscan;
    const indexes:number[]=[];
    for(let index=0;index<songs.length;index++){
      const item=geometry.get(songs[index].id);
      if(!item)continue;
      const previous=transitionGeometry.current.get(songs[index].id);
      if(index===selected||visible(item.left,item.top,item.width,item.height)||previous&&visible(previous.left,previous.top,previous.width,previous.height))indexes.push(index);
    }
    return indexes;
  },[camera,geometry,player.track?.id,selected,size.height,size.width,songs]);
  const registerSticker = useCallback((id: string, element: HTMLElement | null) => {
    if(element)stickerElements.current.set(id,element);
    else{stickerElements.current.delete(id);stickerAnimations.current.get(id)?.cancel();stickerAnimations.current.delete(id);}
  },[]);
  useLayoutEffect(()=>{
    projectStickerLayout(stickerElements.current,layoutGeometry.current,geometry,stickerAnimations.current,showStickers&&!suspended&&!reduced,settings.motion==='light'?240:580);
    layoutGeometry.current=geometry;
  },[geometry,suspended,reduced,settings.motion,showStickers]);
  const bounds = rects.length ? { left: Math.min(...rects.map(rect => rect.x)) * pitch, top: Math.min(...rects.map(rect => rect.y)) * pitch, right: Math.max(...rects.map(rect => rect.x + rect.columns)) * pitch, bottom: Math.max(...rects.map(rect => rect.y + rect.rows)) * pitch } : { left: 0, top: 0, right: 0, bottom: 0 };
  // Failed first pages have no poster to anchor the retry action.
  const gridBottom = rects.length ? bounds.bottom : size.height / 2 - 40;
  // Leave room to pan past the island controls, including at minimum zoom.
  if (hasMore) bounds.bottom += 18 + 44 + 168;
  function stop() { flightGeneration.current++; animations.current.forEach(animation => animation.stop()); if(cameraFlight.current){cameraFlight.current=false;setCamera(cameraValue());} }
  function cancelGesture(){zoneDrag.current=undefined;dragged.current=false;gestureActive.current=false;const ids=gesture.current.ids();gesture.current.cancel();for(const id of ids)if(viewport.current?.hasPointerCapture(id))viewport.current.releasePointerCapture(id);setMoving(false);}
  useEffect(() => {
    if(suspended){gestureActive.current=false;stop();cancelGesture();clearTimeout(cameraTimer.current);cameraTimer.current=undefined;}
  }, [suspended]);
  useEffect(()=>{
    stop();cancelGesture();clearTimeout(cameraTimer.current);cameraTimer.current=undefined;setZoneEditing(false);
    if(showStickers&&presentationFocus.current){
      const index=songs.findIndex(song=>song.id===presentationFocus.current);presentationFocus.current=undefined;
      if(index>=0)focus(index);
    }
  },[presentation.mode]);
  function focus(index: number) {
    if (!songs.length) return; if(gesture.current.count)cancelGesture();transitionGeometry.current=layoutGeometry.current;setSelected(index); stop();
    const rect = focusedStickerRect(index, slots) || slots[index];
    const options = reduced||!showStickers ? { duration: 0 } : { duration: settings.motion==='light'?.28:.62, ease: [.22, 1, .36, 1] as [number, number, number, number] };
    // Focus is centered deliberately; empty space is filled by the personal background.
    const toX=size.width / 2 - (rect.x + rect.columns / 2) * pitch * scale.get(), toY=size.height / 2 - (rect.y + rect.rows / 2) * pitch * scale.get();
    // Mount the swept viewport once. Camera frames update the plane directly,
    // rather than rerendering every poster and measuring its layout every 50ms.
    clearTimeout(cameraTimer.current);cameraTimer.current=undefined;
    cameraFlight.current=true;const generation=flightGeneration.current;
    setCamera({...cameraValue(),toX,toY});
    animations.current = [animate(x,toX,options),animate(y,toY,options)];
    void Promise.all(animations.current).then(()=>{if(generation===flightGeneration.current){cameraFlight.current=false;setCamera(cameraValue());}});
  }
  useEffect(() => { const element = viewport.current; if (!element) return; const observer = new ResizeObserver(entries => { const { width, height } = entries[0].contentRect; if(width>0&&height>0)setSize(previous=>previous.width===width&&previous.height===height?previous:{width,height}); }); observer.observe(element); return () => observer.disconnect(); }, []);
  useEffect(() => {
    if(suspended)return;
    const previous = previousLayout.current, ids = songs.map(song => song.id);
    const appended = previous.ids.length > 0 && previous.ids.length <= ids.length && previous.ids.every((id, index) => id === ids[index]);
    const current = songs.findIndex(song => song.id === player.track?.id);
    // A saved wall or a zone can exclude the playing track from the queue.
    // Release that filter before consuming the explicit focus request.
    if (focusRequest && previous.focusRequest !== focusRequest && current < 0 && (zone || restored)) {
      setZone('');
      setRestored(undefined);
      return;
    }
    const restore=pendingRestore.current;
    if(restore){pendingRestore.current=undefined;stop();cancelGesture();setSelected(Math.max(0,songs.findIndex(song=>song.id===restore.selectedId)));x.set(restore.camera.x);y.set(restore.camera.y);scale.set(restore.camera.scale);setCamera(cameraValue());previousLayout.current={ids,focusRequest,width:size.width,height:size.height};return;}
    if (!appended) {
      focus(current >= 0 ? current : 0);
    } else if (previous.focusRequest !== focusRequest) {
      focus(current >= 0 ? current : selected);
    } else if (previous.width !== size.width || previous.height !== size.height) {
      cancelGesture();
      focus(selected);
    }
    // Progressive source replies and pagination extend the same wall. They must
    // not recenter the user's camera or change the selected poster.
    previousLayout.current = { ids, focusRequest, width: size.width, height: size.height };
  }, [signature, focusRequest, size.width, size.height, suspended,restoreVersion,zone,restored]);
  useEffect(() => () => stop(), []);
  useEffect(()=>{const request=(event:Event)=>{if(suspended)return;if(presentation.mode!=='sticker'&&(event as CustomEvent).detail.purpose!=='selection'){window.dispatchEvent(new CustomEvent('zenix-space-response',{detail:{token:(event as CustomEvent).detail.token,error:'请切换到贴纸拼贴后保存空间位置。'}}));return;}window.dispatchEvent(new CustomEvent('zenix-space-response',{detail:{token:(event as CustomEvent).detail.token,snapshot:{camera:showStickers?cameraValue():{x:0,y:0,scale:1},selectedId:songs[selected]?.id||'',tracks:songs.map(rules.reference)}}}));};const restore=(event:Event)=>{if(suspended)return;presentationFocus.current=undefined;presentation.change({mode:'sticker'});const bookmark=(event as CustomEvent<SpaceBookmark>).detail;const known=new Map(baseSongs.map(song=>[song.id,song]));setRestored(bookmark.tracks.filter(song=>song.source!=='local'||known.has(song.id)).map(song=>known.get(song.id)||song));setZone('');pendingRestore.current=bookmark;setRestoreVersion(v=>v+1);};window.addEventListener('zenix-space-request',request);window.addEventListener('zenix-space-restore',restore);return()=>{window.removeEventListener('zenix-space-request',request);window.removeEventListener('zenix-space-restore',restore);};},[songs,selected,baseSongs,suspended,presentation.mode,presentation.change]);
  const playableProviderIds=useMemo(()=>new Set((state.sources||[]).filter(source=>source.enabled&&source.manifest.capabilities.includes('resolvePlayback')).map(source=>source.id)),[state.sources]);
  const displayedChoice=useCallback((song:Track)=>{
    const candidate=song.searchAlternatives?.find(item=>item.id===chosenVariants[song.id])
      ||song.searchAlternatives?.find(item=>{
        const providerId=item.providerId;
        return Boolean(providerId&&playableProviderIds.has(providerId));
      })
      ||song;
    return chosenVariants[song.id]?{...candidate,preferredPlaybackProviderId:candidate.providerId}:candidate;
  },[chosenVariants,playableProviderIds]);
  const playDisplayed=(song:Track)=>{
    const choice=displayedChoice(song);
    const current=choice.id===player.track?.id||Boolean(player.track&&containsTrack(song,player.track.id))&&!chosenVariants[song.id];
    play(current?player.track||choice:choice);
  };
  const fallbackPracticeRef = useRef<PracticeState>({ loop: null, rate: 1 });
  const readMobilePractice = useCallback(async (): Promise<PracticeState> => {
    try {
      const value = await command<PracticeState>('playbackFeature', { operation: 'state' });
      if (value && typeof value === 'object') {
        const next = { loop: value.loop ?? null, rate: value.rate || 1 };
        fallbackPracticeRef.current = next;
        return next;
      }
    } catch { /* fall back to local preview state */ }
    return fallbackPracticeRef.current;
  }, []);
  const applyMobilePractice = useCallback(async (args: { enabled?: boolean; start?: number; end?: number; rate?: number }): Promise<PracticeState> => {
    const current = state.playback.track;
    const expected = current ? {
      id: current.id,
      remoteId: current.remoteId,
      replacementPlayback: current.replacementPlayback,
      playbackProviderId: current.playbackProviderId,
    } : undefined;
    try {
      const value = await command<PracticeState>('playbackFeature', {
        operation: 'practice',
        ...args,
        ...(args.enabled && expected ? { expected } : {}),
      });
      if (value && typeof value === 'object') {
        const next = { loop: value.loop ?? null, rate: value.rate || 1 };
        fallbackPracticeRef.current = next;
        return next;
      }
    } catch (reason) {
      if (isNativeMobile) throw reason;
    }
    const prev = fallbackPracticeRef.current;
    const next: PracticeState = {
      loop: args.enabled === false ? null : args.enabled && current
        ? { trackId: current.id, start: args.start ?? 0, end: args.end ?? 10 }
        : prev.loop,
      rate: args.rate ?? prev.rate,
    };
    fallbackPracticeRef.current = next;
    return next;
  }, [state.playback.track]);
  const presentationProps={
    tracks:songs,selectedId:songs[selected]?.id,currentId:songs.find(song=>containsTrack(song,player.track?.id))?.id,
    playing:player.playWhenReady??player.playing,compact:true,cardScale:presentation.cardScale,motionLevel:settings.motion,
    onFocus:(song:Track)=>{const index=songs.findIndex(item=>item.id===song.id);if(index>=0){if(showStickers)focus(index);else{if(songs[selected]?.id!==song.id)presentationFocus.current=song.id;setSelected(index);}}},
    onPlay:playDisplayed,onExpand:full,renderCover:(song:Track)=><Art track={song}/>,
    renderActions:(song:Track)=><>
      {actions(displayedChoice(song))}
      {songs[selected]?.id===song.id&&<TrackVersions track={song} selected={displayedChoice(song)} sources={state.sources} select={candidate=>setChosenVariants(previous=>({...previous,[song.id]:candidate.id}))} load={loadSourceDiagnostics}/>}
    </>,
  };
  return <><section className={`mobile-space ${moving ? 'is-panning' : ''} ${suspended ? 'is-suspended' : ''}`} aria-hidden={suspended}>
    <div className="mobile-space-presentation-shell"><div className="mobile-space-presentation-toolbar">{presentation.error&&<div className="space-presentation-error" role="alert"><span>{presentation.error}</span><button aria-label="关闭展示偏好错误" onClick={presentation.dismissError}>×</button></div>}
    {(settings.zones.length>0||restored)&&<nav className="zenix-space-zones" aria-label="音乐空间分区"><button aria-pressed={!activeZone} onClick={()=>setZone('')}>全部歌曲</button>{settings.zones.map(item=><button key={item.id} data-space-zone={item.id} aria-pressed={zone===item.id} onClick={()=>setZone(item.id)}>{item.name}</button>)}{showStickers&&<button aria-pressed={zoneEditing} onClick={()=>setZoneEditing(value=>!value)}>{zoneEditing?'完成整理':'拖动贴纸归类'}</button>}{restored&&<button onClick={()=>{setRestored(undefined);setZone('');}}>返回原空间</button>}</nav>}
    </div>{!showStickers&&!suspended&&<div className="mobile-space-presentation-stage"><SimpleSongList {...presentationProps}/>
      {hasMore && <button type="button" className="load-more space-more" onClick={onLoadMore}>{songs.length ? '加载更多歌曲' : '重试加载歌曲'}</button>}</div>}</div>
    {zoneEditing&&showStickers&&<p className="zenix-space-empty">将贴纸拖到上方分区按钮，松开即可归类。</p>}
    {!songs.length&&showStickers&&<p className="zenix-space-empty">分区内没有当前空间中的歌曲，可以从工作台加入聚焦歌曲。</p>}
    <div ref={viewport} className="space-viewport" aria-hidden={!showStickers} style={{visibility:showStickers?undefined:'hidden',pointerEvents:showStickers?undefined:'none'}} onPointerDownCapture={event => {
      if(!showStickers || !songs.length)return;
      if(zoneEditing){const sticker=(event.target as Element).closest<HTMLElement>('[data-song-id]');if(sticker?.dataset.songId){zoneDrag.current={id:sticker.dataset.songId,pointer:event.pointerId};dragged.current=true;event.currentTarget.setPointerCapture(event.pointerId);event.preventDefault();}return;}
      if(suspended||event.button!==0)return;
      if(!gesture.current.count){
        dragged.current=false;
        if((event.target as Element).closest('.sticker-corner-actions,.sticker-play-fab,.sticker-toolbar,input,.focused-lyrics,.space-more')){
          if((event.target as Element).closest('.sticker-corner-actions,.sticker-play-fab'))stop();
          return;
        }
        if(event.pointerType==='touch'&&!event.isPrimary)return;
        stop();gestureOrigin.current=event.currentTarget.getBoundingClientRect();
      }
      const point={x:event.clientX-gestureOrigin.current.left,y:event.clientY-gestureOrigin.current.top};
      if(!gesture.current.down(event.pointerId,point,cameraValue()))return;
      if(gesture.current.count===2){dragged.current=true;setMoving(true);for(const id of gesture.current.ids())event.currentTarget.setPointerCapture(id);event.preventDefault();event.stopPropagation();}
    }} onPointerMoveCapture={event=>{
      if(zoneDrag.current){event.preventDefault();return;}
      const value=gesture.current.move(event.pointerId,{x:event.clientX-gestureOrigin.current.left,y:event.clientY-gestureOrigin.current.top},bounds,size);if(!value)return;
      gestureActive.current=true;
      if(!dragged.current){dragged.current=true;setMoving(true);event.currentTarget.setPointerCapture(event.pointerId);}
      x.set(value.x);y.set(value.y);scale.set(value.scale);
      if(gesture.current.count===2){event.preventDefault();event.stopPropagation();}
    }} onPointerUpCapture={event=>{if(zoneDrag.current){const drag=zoneDrag.current;zoneDrag.current=undefined;const target=document.elementFromPoint(event.clientX,event.clientY)?.closest<HTMLElement>('[data-space-zone]'),id=target?.dataset.spaceZone;if(id){const next={...settings,zones:settings.zones.map(zone=>zone.id===id?{...zone,trackIds:[...new Set([...zone.trackIds,drag.id])]}:zone)};void command('features',{operation:'spaceFeatures',action:'save',value:next}).then(saved=>writeSpace(saved)).catch(error=>window.dispatchEvent(new CustomEvent('zenix-audio-notice',{detail:String(error)})));}if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);return;}gesture.current.up(event.pointerId,cameraValue());if(!gesture.current.count){gestureActive.current=false;clearTimeout(cameraTimer.current);cameraTimer.current=undefined;const next=cameraValue();cameraCommitted.current=next;setCamera(next);setMoving(false);}if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);}} onPointerCancelCapture={cancelGesture} onLostPointerCapture={event=>{
      // Touch starts with implicit capture on the poster. Its bubbled loss when
      // the viewport takes over is a handoff, not cancellation of the camera.
      if(event.target===event.currentTarget&&gesture.current.has(event.pointerId)&&!event.currentTarget.hasPointerCapture(event.pointerId))cancelGesture();
    }} onClickCapture={event=>{if(dragged.current&&event.detail!==0){dragged.current=false;event.preventDefault();event.stopPropagation();}}}>
      <motion.div className="space-plane" style={{ x: rects.length ? x : 0, y: rects.length ? y : 0, scale: rects.length ? scale : 1, width: rects.length ? bounds.left + bounds.right : size.width, transformOrigin:'0 0' }}>{showStickers&&visibleIndexes.map(index => {
        const song=songs[index],choice=displayedChoice(song);
        const rect = rects[index], current = index === currentTrackIndex, focused = index === selected;
        const choiceCurrent = choice.id === player.track?.id || current && !chosenVariants[song.id];
        return <MosaicSticker key={song.id} id={song.id} register={registerSticker} className={`space-sticker ${focused ? 'is-focused is-expanded' : ''} ${current ? 'is-current' : ''}`} left={rect.x*pitch} top={rect.y*pitch} width={rect.columns*pitch-STICKER_GAP} height={rect.rows*pitch-STICKER_GAP}>
          <SongPoster song={song} index={index} current={current} defer={camera.toX!==undefined} gesturing={moving} focus={()=>focus(index)} longPress={longPress}/>
          {focused && current && <FocusedLyrics track={player.track || song} seek={seek} suspended={suspended} reduced={Boolean(reduced)} />}
          {focused && <div className="sticker-corner-actions">
            {current && <button type="button" className="sticker-expand-fab" aria-label="打开完整播放器" onClick={full}><Maximize2/></button>}
            <button type="button" className={`sticker-play-fab ${choiceCurrent && (player.playWhenReady ?? player.playing) ? 'is-playing' : ''}`} aria-label={`${choiceCurrent && (player.playWhenReady ?? player.playing) ? '暂停' : '播放'} ${song.title}`} onClick={()=>{if(!choiceCurrent)focus(index);play(choiceCurrent ? player.track || choice : choice);}}>{choiceCurrent && (player.playWhenReady ?? player.playing) ? <Pause/> : <Play/>}</button>
          </div>}
          <AnimatePresence initial={false}>{focused && <motion.div className="sticker-toolbar" initial={{ opacity: 0, y: reduced ? 0 : 11 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: reduced ? 0 : 4 }} transition={{ duration: reduced ? 0 : .3, delay: focused && !reduced ? .19 : 0 }}>
            {actions(choice)}
            <div className="sticker-toolbar-right">
              <PlaybackQuickControl
                mobile
                compact
                currentTrack={player.track}
                position={player.position}
                duration={player.duration}
                queueCount={player.queue.length}
                shuffle={player.shuffle}
                repeat={player.repeat}
                volume={player.volume}
                onOpenQueue={() => onOpenQueue?.()}
                onSetShuffle={next => { void (act ? act('mode', { shuffle: next }) : command('mode', { shuffle: next }).catch(() => {})); }}
                onSetRepeat={next => { void (act ? act('mode', { repeat: next }) : command('mode', { repeat: next }).catch(() => {})); }}
                onVolumeChange={value => { void (act ? act('volume', { value }) : command('volume', { value }).catch(() => {})); }}
                readPractice={readMobilePractice}
                applyPractice={applyMobilePractice}
                getLivePosition={() => {
                  const live = readMobilePlaybackProgress();
                  return live.trackId === player.track?.id ? live.position : player.position;
                }}
              />
              <TrackVersions track={song} selected={choice} sources={state.sources} select={candidate=>setChosenVariants(previous=>({...previous,[song.id]:candidate.id}))} load={loadSourceDiagnostics}/>
            </div>
          </motion.div>}</AnimatePresence>

        </MosaicSticker>;
      })}
        {showStickers && hasMore && <button type="button" className="load-more space-more space-more--inline"
          style={{top: gridBottom + 18}} onClick={onLoadMore}>{songs.length ? '加载更多歌曲' : '重试加载歌曲'}</button>}
      </motion.div>
    </div>
  </section><SpaceDisplayOnboarding open={presentation.needsOnboarding&&!suspended} error={presentation.error} onChoose={mode=>presentation.change({mode})}/></>;
}, (previous,next) => Boolean(previous.suspended && next.suspended));

function MosaicSticker({id,className,left,top,width,height,register,children}:{id:string;className:string;left:number;top:number;width:number;height:number;register:(id:string,element:HTMLElement|null)=>void;children:ReactNode}){
  const ref=useCallback((element:HTMLElement|null)=>register(id,element),[id,register]);
  return <article ref={ref} className={className} data-song-id={id} data-compact={height<150||undefined} style={{left,top,width,height,transformOrigin:'0 0'}}>{children}</article>;
}

function SongPoster({song,index,current,focus,longPress,defer,gesturing}:{song:Track;index:number;current:boolean;focus:()=>void;longPress?:(song:Track)=>void;defer:boolean;gesturing:boolean}){
  const gesture=useSongGesture(longPress?()=>longPress(song):undefined,undefined,gesturing);
  return <button className="space-poster" {...gesture.handlers} onClick={focus} aria-label={`聚焦查看 ${song.title}`}><Art track={song} defer={defer}/><span className="sticker-index">{current?'正在播放 · ':''}{String(index+1).padStart(2,'0')}</span><span className="space-song"><strong>{song.title}</strong><small>{song.artist}</small></span></button>;
}

function FocusedLyrics({ track, position: fallbackPosition = 0, seek, suspended, reduced }: { track: Track; position?: number; seek: (seconds: number) => void; suspended: boolean; reduced: boolean }) {
  const [lines, setLines] = useState<LyricLine[]>([]), [preview, setPreview] = useState<number | null>(null);
  const progress = useMobilePlaybackProgress();
  const position = progress.trackId === track.id ? progress.position : fallbackPosition;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined), touch = useRef<number | null>(null);
  const active = activeLyricIndex(lines, position), center = preview ?? Math.max(0, active);
  useEffect(()=>setLines([]),[track.id]);
  useEffect(() => {
    if(suspended)return;
    let cancelled=false;setPreview(null);clearTimeout(timer.current);
    // Source WebView creation, bridge reads and LRC parsing must wait until the
    // camera and poster transition finish, and be canceled if the panel opens.
    const load=setTimeout(()=>{if(isNativeMobile)void readLyrics(track).then(raw=>{if(!cancelled)setLines(raw?parseLyrics(raw):[]);}).catch(()=>{});},reduced?0:640);
    return()=>{cancelled=true;clearTimeout(load);clearTimeout(timer.current);};
  },[track.id,suspended,reduced]);
  function browse(direction: number) { setPreview(value => Math.max(0, Math.min(lines.length - 1, (value ?? Math.max(0, active)) + direction))); clearTimeout(timer.current); timer.current = setTimeout(() => setPreview(null), 3000); }
  if (!lines.length) return null;
  return <div className="focused-lyrics" onWheel={event => { event.stopPropagation(); browse(event.deltaY > 0 ? 1 : -1); }} onPointerDown={event => { touch.current = event.clientY; event.currentTarget.setPointerCapture(event.pointerId); clearTimeout(timer.current); }} onPointerMove={event => { if (touch.current === null) return; const delta = event.clientY - touch.current; if (Math.abs(delta) >= 28) { touch.current = event.clientY; browse(delta < 0 ? 1 : -1); } }} onPointerUp={event => { touch.current = null; if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); clearTimeout(timer.current); timer.current = setTimeout(() => setPreview(null), 3000); }} onPointerCancel={() => { touch.current = null; timer.current = setTimeout(() => setPreview(null), 3000); }}>
    {[center - 1, center, center + 1].map((index, row) => <motion.div key={`${row}-${index}`} className={row === 1 ? 'center-line' : ''} initial={{ opacity: .2, y: 7 }} animate={{ opacity: row === 1 ? 1 : .4, y: 0 }} transition={{ duration: .22 }}><span>{lines[index]?.text || ''}</span></motion.div>)}
    {preview !== null && lines[center] && <button aria-label="跳到预览歌词" onClick={() => { seek(lines[center].time); clearTimeout(timer.current); setPreview(null); }}><Play fill="currentColor" size={15} /></button>}
  </div>;
}
