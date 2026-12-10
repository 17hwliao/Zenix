import {useAssistantUi} from '../features/assistant/controlUi';
import {useApplicationExperience} from '../ui/useApplicationExperience';
import {useAssistantLibraryContext} from '../features/assistant/libraryContext';
import type {AssistantNavigation} from '../features/assistant/libraryHost';
import {inspectMobileReplacement,mutateMobileReplacement,refreshMobileReplacement} from './replacement';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ArrowLeft, ArrowRight, Captions, Check, Compass, Disc3, Download, FolderOpen, Heart, History, Home, ImagePlus, ListMusic, LoaderCircle, Mic2, MonitorSmartphone, Music2, Pause, Pencil, Play, Plus, Search, Settings2, SkipForward, SlidersHorizontal, Sparkles, Star, Swords, Trash2, X } from 'lucide-react';
import type { InstalledSource, SourcePreview, Track } from '../core/types';
import { command, initialSnapshot, isNativeMobile, isAndroid, mobilePlatform, supportsOverlay, observe, observePlaybackProgress, type MobileSearchPage, type MobileSnapshot, type MobileUpdate } from './native';
import { FullPlayer, PlaybackCacheBadge, Seek, Art, fileUrl } from './Player';
import MobileButton from './MobileButton';
import SourceImportProgress from '../ui/SourceImportProgress';
import { useSourceImportProgress } from '../ui/useSourceImportProgress';
import { LX_PRESETS, getPresetUrls, presetMatchesOrigin, type LxPreset } from '../ui/lxPresets';
import MobileRouteTransition, {
  MOBILE_ROUTE_COVER_MS,
  MOBILE_ROUTE_REVEAL_MS,
  type MobileRoutePhase,
} from './MobileRouteTransition';
import { usePlayerBarGesture } from '../ui/usePlayerBarGesture';
import { useMobileViewport } from './useMobileViewport';
import { useDialogFocus } from '../ui/useDialogFocus';
import StickerSpace from './StickerSpace';
import PlaybackStatus from './PlaybackStatus';
import { mergeMobileSnapshot } from './snapshot';
import { mobileSeekExpected, resetMobilePlaybackProgress, updateMobilePlaybackProgress, type MobileSeekExpected } from './playbackProgress';
import './mobile.css';
import './mobile-neon.css';
import './mobile-redesign.css';
import { mergeSearchGroups, queueForSelection } from '../core/searchGroups';
import type { SourceDiagnosticsState } from '../core/types';
const loadDiagnostics = () => command<SourceDiagnosticsState>('sourceDiagnostics');
const configureDiagnostics = (smooth: boolean) => command<SourceDiagnosticsState>('sourceDiagnosticsConfigure', { smooth });
import { SourceNetworkOptions, SourceNetworkEditor, DEFAULT_SOURCE_POLICY, type SourceNetworkPolicy } from '../ui/SourceNetworkOptions';
import SearchAssist from '../ui/SearchAssist';
import {rememberSearch} from '../core/listening';
import MobileSearchBar from './MobileSearchBar';
import { MusicToolsButton, type ToolInvoke } from '../ui/MusicTools';
import SwipeTrackRow from './SwipeTrackRow';
import SaveFeedback from './SaveFeedback';
import { useTripleLike } from '../ui/useTripleLike';
import { useSongGesture } from './useSongGesture';
import { useGlassConfirm } from '../ui/useGlassConfirm';
import FeatureLauncherButton from '../features/FeatureLauncherButton';
import {useSpaceSettings,writeSpace,type SpaceState} from '../features/space/state';
import {versionPreferences} from '../features/playback/preferences';
import {searchLocalTracks} from './localSearch';
import {setMobileAssistantSuppressed} from './assistantVisibility';

const mobileTool:ToolInvoke=args=>command('features',args);

const ZenixIntro = lazy(() => import('../ui/ZenixIntro'));
const MobileSettings = lazy(() => import('./MobileSettings'));
const BlogTurntable = lazy(() => import('../ui/BlogTurntable'));
const PlaylistShareInbox = lazy(() => import('./PlaylistShareInbox'));
const CatalogBrowser = lazy(() => import('../ui/CatalogBrowser'));
const PlatformReplacement = lazy(() => import('../ui/PlatformReplacement'));
const PlaylistBatchTools = lazy(() => import('../ui/PlaylistBatchTools'));
const SourceBundleImport = lazy(() => import('../ui/SourceBundleImport'));
const SourceBundleExport = lazy(() => import('../ui/SourceBundleExport'));
const SourceDiagnosticsPanel = lazy(() => import('../ui/SourceDiagnosticsPanel'));
const SourceSetupGuide = lazy(() => import('../ui/SourceSetupGuide'));
const QueueEditor = lazy(() => import('../ui/QueueEditor'));

type Page = 'home' | 'space' | 'sources' | 'settings';
type Modal = 'add' | 'create' | 'lists' | 'welcome' | 'licenses' | 'queue' | 'songs' | 'songActions' | 'catalog' | null;
// The primary import confirmation grants compatibility access for new LX sources.
// Reimporting must preserve an existing HTTPS-only choice and domain restrictions.
function importNetworkPolicy(preview: SourcePreview, sources: InstalledSource[]): SourceNetworkPolicy {
  return sources.find(source => source.id === preview.manifest.id)?.networkPolicy
    ?? { allowHttp: preview.kind === 'lx', hosts: null };
}
export default function MobileApp() {
  useApplicationExperience(true);
  const [settingsCategory,setSettingsCategory]=useState('playback');
  const [browse,setBrowse]=useState<{kind:'artist'|'album';name:string}>({kind:'artist',name:''});
  useEffect(()=>{const open=(event:Event)=>{const detail=(event as CustomEvent).detail;if(detail&&['artist','album'].includes(detail.kind)){setBrowse(detail);setModal('catalog');}};window.addEventListener('zenix-browse',open);return()=>window.removeEventListener('zenix-browse',open);},[]);
  const [state, setState] = useState<MobileSnapshot>(initialSnapshot);
  const [page, setPageState] = useState<Page>('home');
  const spaceSettings=useSpaceSettings();
  const systemReducedMotion = useReducedMotion();
  const reducedMotion=systemReducedMotion||spaceSettings.motion==='reduced';
  const { confirm, dialog } = useGlassConfirm();
  const panelTransition = { duration: reducedMotion ? 0 : spaceSettings.motion==='light'?.12:.22, ease: [.22, 1, .36, 1] as const };
  const [routePhase,setRoutePhase]=useState<MobileRoutePhase>('idle');
  const routeTimer=useRef<number|undefined>(undefined),revealTimer=useRef<number|undefined>(undefined),targetPage=useRef<Page>(page);
  const routeLock=useRef(false),routeFocusPending=useRef(false),mainRef=useRef<HTMLElement>(null);
  const queuedPage=useRef<Page | null>(null);
  useEffect(()=>()=>{window.clearTimeout(routeTimer.current);window.clearTimeout(revealTimer.current);},[]);
  function setPage(next: Page) {
    if (next === targetPage.current) {
      if (routeLock.current) queuedPage.current = null;
      return;
    }
    if (routeLock.current) {
      queuedPage.current = next;
      return;
    }
    targetPage.current = next;
    window.clearTimeout(routeTimer.current);
    window.clearTimeout(revealTimer.current);
    const commit = () => {
      window.scrollTo(0, 0);
      setPageState(next);
      routeFocusPending.current = true;
    };
    if (reducedMotion || document.hidden) {
      routeLock.current = false;
      setRoutePhase('idle');
      commit();
      return;
    }
    routeLock.current = true;
    setRoutePhase('cover');
    routeTimer.current = window.setTimeout(() => {
      commit();
      setRoutePhase('reveal');
      revealTimer.current = window.setTimeout(() => {
        routeLock.current = false;
        setRoutePhase('idle');
        const queued = queuedPage.current;
        queuedPage.current = null;
        if (queued && queued !== targetPage.current) setPage(queued);
      }, MOBILE_ROUTE_REVEAL_MS + 16);
    }, MOBILE_ROUTE_COVER_MS);
  }
  useEffect(() => {
    if (routePhase !== 'idle' || !routeFocusPending.current) return;
    routeFocusPending.current = false;
    const frame = requestAnimationFrame(() => mainRef.current?.focus({preventScroll: true}));
    return () => cancelAnimationFrame(frame);
  }, [page, routePhase]);
  const [wall, setWall] = useState<Track[]>([]), [label, setLabel] = useState('最近播放');
  const [searchOpen, setSearchOpen] = useState(false), [keyword, setKeyword] = useState(''), [sourceId, setSourceId] = useState('all');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [more, setMore] = useState<Record<string, string>>({});
  const [toast, setToast] = useState(''), [modal, setModal] = useState<Modal>(null), [adding, setAdding] = useState<Track>();
  const [name, setName] = useState(''), [editing, setEditing] = useState('');
  const [url, setUrl] = useState(''), [importing, setImporting] = useState(false), [preview, setPreview] = useState<SourcePreview>();
  const [permission, setPermission] = useState<SourceNetworkPolicy>(DEFAULT_SOURCE_POLICY);
  const { importProgress, elapsed, beginImport, updateImport, isCurrentImport, finishImport, cancelActiveImport } = useSourceImportProgress(setImporting);
  const discardSourcePreview = async (token: string) => { try { await command('cancelImport', { token }); } catch { /* Older native clients may not provide preview cleanup. */ } };
  useEffect(() => () => { if (preview) void discardSourcePreview(preview.token); }, [preview?.token]);
  useEffect(() => { if (page !== 'sources') cancelActiveImport(); }, [page]);
  const cancelSourceImport = () => { const installing = importProgress?.installing; cancelActiveImport(); if (installing) setPreview(undefined); };
  // Keep the backdrop idle through the exit frames, including a quick reopen.
  const [fullPresent, setFullPresent] = useState(false);
  const [full, setFull] = useState(false), [focusRequest, setFocusRequest] = useState(0), [boot, setBoot] = useState(() => {
    try { return sessionStorage.getItem('zenix.coldBoot.completed') !== '1'; } catch { return true; }
  });
  const fullVisible = full || fullPresent;
  const fullRef = useRef(full); fullRef.current = full;
  useEffect(() => { if (full) setFullPresent(true); }, [full]);
  const [bootReady, setBootReady] = useState(!isNativeMobile);
  const mobileBootStages = useMemo(() => [
    { id: 'native', label: 'connecting native audio & source runtime', done: bootReady },
    { id: 'personal', label: 'loading personal backdrop, playlists & sources', done: bootReady },
  ], [bootReady]);
  const finishBoot = useCallback(() => {
    try { sessionStorage.setItem('zenix.coldBoot.completed', '1'); } catch {}
    setBoot(false);
  }, []);
  const query = useRef(0), lastBack = useRef(0), backdropVideo = useRef<HTMLVideoElement>(null), searchInFlight = useRef(false);
  const searchRequest = useRef({ keyword: '', sourceId: 'all' });
  const searchLatest = useRef<((append?: boolean, explicit?: { keyword: string; sourceId: string }) => Promise<void>) | undefined>(undefined);
  const [searchGeneration, setSearchGeneration] = useState(0);
  const [collectionId, setCollectionId] = useState('history');
  const [legal, setLegal] = useState('');
  const [saveFeedback,setSaveFeedback]=useState<{id:number;kinds:('liked'|'favorites')[]}>();
  const searchReturnFocus=useRef<HTMLElement|null>(null),restoreSearchFocus=useRef(false),searchRestoreTimer=useRef<number|undefined>(undefined);
  useEffect(()=>()=>window.clearTimeout(searchRestoreTimer.current),[]);
  function openSearch(){const active=document.activeElement;if(active instanceof HTMLElement&&active!==document.body&&!active.closest('[role="dialog"]'))searchReturnFocus.current=active;restoreSearchFocus.current=false;window.clearTimeout(searchRestoreTimer.current);setSearchOpen(true);}
  function closeSearch(){restoreSearchFocus.current=true;setSearchOpen(false);window.clearTimeout(searchRestoreTimer.current);searchRestoreTimer.current=window.setTimeout(()=>{if(!restoreSearchFocus.current)return;restoreSearchFocus.current=false;const target=searchReturnFocus.current;if(target?.isConnected&&!target.closest('[inert]'))target.focus({preventScroll:true});},reducedMotion?0:180);}
  const searchFocus = useDialogFocus<HTMLElement>(searchOpen, closeSearch);
  const sheetFocus = useDialogFocus<HTMLElement>(Boolean(modal || preview), () => { setModal(null); setPreview(undefined); });
  const overlayOpen = searchOpen || Boolean(modal || preview);
  const fullDialogOpen = full && !overlayOpen;
  const fullFocus = useDialogFocus<HTMLElement>(fullDialogOpen, () => { setFull(false); setAssistantView(undefined); });
  const routeBlocked = routePhase !== 'idle';
  const assistantSuppressed = overlayOpen || fullVisible || routeBlocked || boot;
  useEffect(() => {
    setMobileAssistantSuppressed(assistantSuppressed);
    return () => setMobileAssistantSuppressed(false);
  }, [assistantSuppressed]);
  const sheetLabel = preview
    ? '添加音乐源'
    : modal === 'queue'
      ? '当前播放列表'
      : modal === 'songs'
        ? '歌曲管理'
        : modal === 'songActions'
          ? '快捷保存'
          : modal === 'lists'
            ? '我的歌单'
              : modal === 'catalog'
                ? '歌手与专辑'
                : modal === 'add'
                  ? '加入歌单'
                  : modal === 'create'
                    ? editing ? '重命名歌单' : '新建歌单'
                    : modal === 'licenses'
                      ? '开源许可与致谢'
                      : modal === 'welcome'
                        ? '首次设置'
                        : '音乐面板';
  useEffect(()=>{if(!saveFeedback)return;const timer=setTimeout(()=>setSaveFeedback(undefined),1000);return()=>clearTimeout(timer);},[saveFeedback]);
  useMobileViewport();
  useEffect(()=>{if(!isNativeMobile)return;let alive=true;void command<SpaceState>('features',{operation:'spaceFeatures',action:'read'}).then(value=>{if(alive)writeSpace(value);}).catch(()=>{});void command('playbackFeature',{operation:'preferences'}).then(value=>{if(alive)versionPreferences.write(versionPreferences.clean(value));}).catch(()=>{});return()=>{alive=false;};},[]);
  useEffect(()=>{const open=(event:Event)=>{const text=String((event as CustomEvent).detail?.query||'');if(text){setKeyword(text);void searchLatest.current?.(false,{keyword:text,sourceId:'all'});}};window.addEventListener('zenix-assistant-search',open);return()=>window.removeEventListener('zenix-assistant-search',open);});
  useEffect(() => { document.documentElement.dataset.mobilePlatform = mobilePlatform.toLowerCase(); return () => { delete document.documentElement.dataset.mobilePlatform; }; }, []);
  const player = state.playback, track = player.track, personal = state.personal;
  useAssistantLibraryContext({playlistId:page==='space'?personal.playlists.find(list=>list.id===collectionId)?.id:undefined,collection:page==='space'?collectionId:page});
  useEffect(()=>{const navigate=(event:Event)=>{const detail=(event as CustomEvent<AssistantNavigation>).detail;if(!detail||!['home','playlist'].includes(detail.page))return;const list=personal.playlists.find(row=>row.id===detail.id);if(detail.page==='playlist'&&!list)return;
    setFull(false);setModal(null);setPreview(undefined);setSearchOpen(false);if(detail.page==='home')setPage('home');else collection(list!.name,list!.tracks,list!.id);detail.accept();
  };window.addEventListener('zenix-assistant-navigate',navigate);return()=>window.removeEventListener('zenix-assistant-navigate',navigate);},[personal.playlists]);
  const [assistantView,setAssistantView]=useState<{pure?:boolean;zone?:string;revision:number}>();
  useAssistantUi((action,args)=>{
    if(action==='tasks'||action==='connections'||action==='karaoke'){window.dispatchEvent(new CustomEvent('zenix-open-workbench',{detail:{tab:action}}));return true;}
    if(action==='stats'){window.dispatchEvent(new Event('zenix-open-assistant-stats'));return true;}
    if(action==='search'){openSearch();return true;}
    if(action==='queue'){setModal('queue');return true;}
    if(action==='settings'){setModal(null);setFull(false);setSettingsCategory('playback');setPage('settings');return true;}
    if(!['space','pure-lyrics','lyrics-mode'].includes(action))return false;
    if(action!=='space'&&!track)throw Error('请先选择歌曲');
    const pure=action==='pure-lyrics'||action==='lyrics-mode'&&args.pure===true;
    setModal(null);setSearchOpen(false);setPreview(undefined);setFull(action!=='space');
    if(action!=='space')collection('当前队列',player.queue,'queue');else if(page!=='space')enter();setAssistantView({pure,zone:String(args.zone||''),revision:Date.now()});return true;
  });
  const playbackWanted=player.playWhenReady??player.playing;
  function seekPlayback(seconds:number, expected:MobileSeekExpected|undefined = mobileSeekExpected(track,player.selectionRevision)) {
    void act('seek',{seconds,...(expected?{expected}:{})});
  }
  const fallbackActivity=useMemo(()=>player.error?{phase:'failed' as const,message:'播放失败',detail:player.error,startedAt:Date.now()}:undefined,[player.error,track?.id]);
  const playbackActivity=player.sourceActivity||fallbackActivity;
  const playbackStatus=playbackActivity?<PlaybackStatus replace={track?.playlistId?()=>{const list=personal.playlists.find(list=>list.id===track.playlistId);if(list){collection(list.name,list.tracks,list.id);setModal("songs");}}:undefined} key={track?.id} activity={playbackActivity} stop={()=>void act('toggle')} retry={()=>void act('toggle')} sources={()=>setPage('sources')} inert={routeBlocked}/>:null;
  const playingGesture=useSongGesture(track?()=>songMenu(track):undefined);
  const openBar = usePlayerBarGesture(openPlayingSpace, () => setFull(true));
  const enabled = useMemo(() => state.sources.filter(source => source.enabled), [state.sources]);
  const roamingAttention = Boolean(state.roaming?.active && (state.roaming.phase === 'failed' || state.roaming.phase === 'exhausted'));
  const background = state.appearance?.background;
  useEffect(() => { if (backdropVideo.current) { if (fullVisible || boot || document.hidden) backdropVideo.current.pause(); else void backdropVideo.current.play().catch(() => {}); } }, [fullVisible, boot, background?.url]);
  useEffect(() => { const update = () => { document.documentElement.classList.toggle('mobile-suspended', document.hidden); if (backdropVideo.current) { if (document.hidden || fullVisible || boot) backdropVideo.current.pause(); else void backdropVideo.current.play().catch(() => {}); } if (!document.hidden && isNativeMobile) void command<MobileSnapshot>('snapshot').then(snapshot => { if (document.hidden) return; updateMobilePlaybackProgress(snapshot.playback, true); setState(previous => mergeMobileSnapshot(previous,snapshot)); }).catch(() => {}); }; document.addEventListener('visibilitychange', update); return () => { document.removeEventListener('visibilitychange', update); document.documentElement.classList.remove('mobile-suspended'); }; }, [fullVisible, boot]);
  useEffect(() => {
    if (page !== 'space') return;
    if (collectionId === 'liked') setWall(personal.liked);
    else if (collectionId === 'favorites') setWall(personal.favorites);
    else if (collectionId === 'history') setWall(personal.history.map(item => item.track));
    else if (collectionId === 'local') setWall(state.localTracks || []);
    else if (collectionId === 'queue') setWall(player.queue);
    else if (collectionId === 'roaming') setWall(state.roaming?.tracks || []);
    else if (collectionId.startsWith('list-')) setWall(personal.playlists.find(list => list.id === collectionId)?.tracks || []);
  }, [page, collectionId, personal.liked, personal.favorites, personal.history, personal.playlists, player.queue, state.roaming?.tracks, state.localTracks]);
  async function act<T = unknown>(action: string, payload: Record<string, unknown> = {}): Promise<T | undefined> {
    try { return await command<T>(action, payload); } catch (e) { setToast(e instanceof Error ? e.message : '操作失败'); }
  }
  function acceptSnapshot(update:MobileUpdate){if(!update||typeof update!=='object')return;if(update.playback)updateMobilePlaybackProgress(update.playback, true);setState(previous=>mergeMobileSnapshot(previous,update));}
  useEffect(() => {
    let alive = true, stop: (() => void) | undefined, stopProgress: (() => void) | undefined;
    if (!isNativeMobile) return;
    void observe(snapshot => { if (alive && !document.hidden) { if(snapshot.playback)updateMobilePlaybackProgress(snapshot.playback, true);setState(previous => mergeMobileSnapshot(previous,snapshot)); } }).then(handle => { if (!alive) void handle.remove(); else stop = () => { void handle.remove(); }; }).catch(() => {});
    void observePlaybackProgress(progress => { if (alive && !document.hidden) updateMobilePlaybackProgress(progress); }).then(handle => { if (!alive) void handle.remove(); else stopProgress = () => { void handle.remove(); }; }).catch(() => {});
    const timer = setTimeout(() => { void command<MobileSnapshot>('snapshot').then(snapshot => { if (alive && !document.hidden) { updateMobilePlaybackProgress(snapshot.playback, true); setState(snapshot); if (!snapshot.appearance?.completed) setModal('welcome'); } }).catch(e => setToast(String(e))).finally(() => { if (alive) setBootReady(true); }); }, 650);
    return () => { alive = false; clearTimeout(timer); resetMobilePlaybackProgress(); stop?.(); stopProgress?.(); };
  }, []);
  // Wait for saved appearance before starting the full intro. Never wait on music sources.
  useEffect(() => { const timer = setTimeout(() => setBootReady(true), 1800); return () => clearTimeout(timer); }, []);
  useEffect(() => { if (!boot) return; const overflow = document.body.style.overflow; document.body.style.overflow = 'hidden'; return () => { document.body.style.overflow = overflow; }; }, [boot]);
  useEffect(() => { if (state.storageError) setToast(state.storageError); }, [state.storageError]);
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(''), 4200); return () => clearTimeout(timer); }, [toast]);
  useEffect(() => {
    const back = () => { if (routeBlocked) return; if (modal) setModal(null); else if (preview) setPreview(undefined); else if (searchOpen) closeSearch(); else if (full) setFull(false); else if (page !== 'home') setPage('home'); else if (Date.now() - lastBack.current < 1800) void act('exit'); else { lastBack.current = Date.now(); setToast('再按一次返回退出界面，音乐继续播放'); } };
    document.addEventListener('zenix-back', back); return () => document.removeEventListener('zenix-back', back);
  }, [modal, preview, searchOpen, full, page, routeBlocked]);
  useEffect(() => {
    if (!isAndroid) return;
    const marker = window as typeof window & { __zenixBackReady?: boolean };
    marker.__zenixBackReady = true;
    void command('backReady', { ready: true }).catch(() => {});
    return () => {
      marker.__zenixBackReady = false;
      void command('backReady', { ready: false }).catch(() => {});
    };
  }, []);
  function collection(title: string, tracks: Track[], id = '') { query.current++; setCollectionId(id); setBusy(false); setWall(tracks); setLabel(title); setMore({}); setPage('space'); setSearchOpen(false); }
  function enter() { if (state.roaming?.active) collection('音乐漫游', state.roaming.tracks, 'roaming'); else collection('最近播放', personal.history.map(item => item.track), 'history'); }
  async function startRoaming() {
    if (!enabled.length) { setPage('sources'); setToast('先添加音乐源，就可以开始漫游'); return; }
    if (!personal.history.length && !personal.liked.length && !personal.favorites.length) { openSearch(); setToast('先搜索并听一首，漫游就能找到你的方向'); return; }
    collection('音乐漫游', state.roaming?.tracks || [], 'roaming'); setFull(false);
    if (state.roaming?.active && state.roaming.phase === 'playing') return;
    await act('roamingStart');
    void act('notifications');
  }
  function openPlayingSpace() {
    if (!track) return;
    if (state.roaming?.active) { collection('音乐漫游', state.roaming.tracks, 'roaming'); setFull(false); setFocusRequest(value => value + 1); return; }
    if (page !== 'space' || !wall.some(song => song.id === track.id)) {
      const inQueue = player.queue.some(song => song.id === track.id);
      collection('当前播放', inQueue ? player.queue : [track], inQueue ? 'queue' : '');
    }
    setFull(false); setFocusRequest(value => value + 1);
  }
  async function play(
    song: Track,
    tracks = wall,
    playlistSource: string | undefined = page === 'space' && modal !== 'catalog' ? collectionId : undefined,
  ) {
    const list = playlistSource ? personal.playlists.find(item => item.id === playlistSource) : undefined;
    const queue: Track[] = queueForSelection(tracks, song).map(track => {
      if (list) return {...track, playlistId: list.id};
      if (playlistSource !== undefined) return track;
      const clean = {...track};
      delete clean.playlistId;
      return clean;
    });
    await act('play', {tracks: queue, index: queue.findIndex(item => item.id === song.id)});
    void act('notifications');
  }
  async function search(append = false, explicit?: { keyword: string; sourceId: string }) {
    if (append && searchInFlight.current) return;
    const request = append ? searchRequest.current : explicit || { keyword: keyword.trim(), sourceId };
    if (!request.keyword) return; if(!append)rememberSearch(request.keyword); searchRequest.current = request;
    (document.activeElement as HTMLElement | null)?.blur(); const version = ++query.current;
    searchInFlight.current = true;
    setBusy(true); setError(''); setCollectionId('search'); setPage('space'); setLabel(`搜索 · ${request.keyword}`); setSearchOpen(false);
    const candidates = enabled.filter(source => source.manifest.capabilities.includes('search') && (request.sourceId === 'all' || source.id === request.sourceId));
    const local = !append && (request.sourceId === 'all' || request.sourceId === 'local')
      ? searchLocalTracks(state.localTracks || [], request.keyword)
      : [];
    const pendingCursors: Record<string, string> = Object.fromEntries(candidates.map(source => [source.id, '']));
    if (!append) { setSearchGeneration(value => value + 1); setWall(local); setMore(pendingCursors); }
    const seen = new Set<string>(); const sources = candidates.filter(source => { const key = source.id; if (seen.has(key)) return false; seen.add(key); return !append || Object.hasOwn(more, source.id); });
    const cursors: Record<string, string> = append ? { ...more } : { ...pendingCursors }, errors: string[] = [];
    let found = append ? wall.length : local.length;
    const resultBySource = new Map<string, MobileSearchPage & { sourceId: string }>();
    let flushTimer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      flushTimer = undefined;
      if (version !== query.current || !resultBySource.size) return;
      const pages = [...resultBySource.values()];
      resultBySource.clear();
      for (const page of pages) {
        if (page.nextCursor) cursors[page.sourceId] = page.nextCursor;
        else delete cursors[page.sourceId];
      }
      const additions = pages.flatMap(page => page.items);
      if (additions.length) {
        setWall(previous => version === query.current
          ? mergeSearchGroups(previous, additions)
          : previous);
      }
      setMore(previous => version === query.current
        ? { ...cursors }
        : previous);
    };
    const queueFlush = () => {
      if (flushTimer !== undefined) return;
      flushTimer = setTimeout(flush, 0);
    };
    try {
      await Promise.allSettled(sources.map(async source => {
        try {
          const result = await command<MobileSearchPage>('search', { id: source.id, keyword: request.keyword, cursor: append ? more[source.id] : '' });
          if (version !== query.current) return;
          found += result.items.length;
          resultBySource.set(source.id, { ...result, sourceId: source.id });
          queueFlush();
        } catch (reason) { if (version === query.current) errors.push(String(reason)); }
      }));
      if (version !== query.current) return;
      if (flushTimer !== undefined) {
        clearTimeout(flushTimer);
        flushTimer = undefined;
        flush();
      }
      if (append && errors.length) setToast('部分音乐源未返回，可点击查看更多重试');
      if (!found) setError(candidates.length ? errors[0] ? `${errors[0]}；可在音乐源页面检查搜索平台或更换音源` : '没有找到匹配歌曲' : (state.localTracks || []).length ? '本地曲库没有匹配歌曲，可添加音乐源继续搜索' : '请先配置音乐源，或导入本地音乐');
    } finally {
      if (flushTimer !== undefined) clearTimeout(flushTimer);
      if (version === query.current) {
        searchInFlight.current = false;
        setBusy(false);
      }
    }
  }
  searchLatest.current = search;
  const saved = (operation: string, payload: Record<string, unknown>) => void act('personal', { operation, ...payload });
  function songMenu(song:Track){const list=personal.playlists.find(list=>list.id===collectionId&&list.tracks.some(track=>track.id===song.id));setAdding(list?{...song,playlistId:list.id}:song);setModal('songActions');}
  async function quickSave(song:Track,kinds:('liked'|'favorites')[]){const value=await act<MobileSnapshot['personal']>('personal',{operation:'addToCollections',track:song,kinds});if(value){setState(previous=>({...previous,personal:value}));setModal(null);setSaveFeedback({id:Date.now(),kinds});}}
  async function toggleSaved(song:Track,kind:'liked'|'favorites',selected:boolean){const value=await act<MobileSnapshot['personal']>('personal',{operation:'toggle',kind,track:song});if(value){setState(previous=>({...previous,personal:value}));if(!selected)setSaveFeedback({id:Date.now(),kinds:[kind]});}}
  async function removeSong(song:Track,fromQueue:boolean){if(fromQueue){const removed=await act<boolean>('removeQueue',{id:song.id});if(!removed)return false;}else{const payload=collectionId.startsWith('list-')?{operation:'removeFromPlaylist',id:collectionId,trackId:song.id}:{operation:'removeSaved',kind:collectionId,id:song.id};const value=await act<MobileSnapshot['personal']>('personal',payload);if(!value)return false;setState(previous=>({...previous,personal:value}));}setToast('已移出当前列表');return true;}
  function add(song: Track) { setAdding(song); setModal('add'); }
  function newList(song?: Track) { setAdding(song); setEditing(''); setName(''); setModal('create'); }
  function actions(song: Track) {
    return <MobileTrackActions
      song={song}
      liked={personal.liked.some(item => item.id === song.id)}
      favorite={personal.favorites.some(item => item.id === song.id)}
      onToggle={(kind, selected) => void toggleSaved(song, kind, selected)}
      onTriple={() => void quickSave(song, ['liked', 'favorites'])}
      onAdd={() => add(song)}
    />;
  }
  const presetInstalled = (preset: LxPreset) => state.sources.find(source => presetMatchesOrigin(preset, source.origin.label));
  async function installPreset(preset: LxPreset) {
    if (importing || !preset.url) return;
    const baseUrls = getPresetUrls(preset);
    const extraMirrors = preset.url.startsWith('https://cdn.jsdelivr.net/gh/')
      ? [preset.url.replace('https://cdn.jsdelivr.net/gh/', 'https://fastly.jsdelivr.net/gh/')]
      : [];
    const urls = [...new Set([presetInstalled(preset)?.origin.label || preset.url, ...baseUrls, ...extraMirrors])];
    const epoch = beginImport({ target: preset.name, presetKey: preset.key, message: `正在获取 ${preset.name}（线路 1/${urls.length} · ${new URL(urls[0]).hostname}）` });
    if (epoch === null) return;
    let lastError = '';
    for (const [index, address] of urls.entries()) {
      if (!isCurrentImport(epoch)) return;
      if (index > 0) updateImport(epoch, { target: preset.name, presetKey: preset.key, message: `线路 ${index} 获取失败，正在切换备用线路（${index + 1}/${urls.length} · ${new URL(address).hostname}）` });
      let token = '';
      try {
        const value = await command<SourcePreview>('importUrl', { url: address });
        token = value?.token || '';
        if (!isCurrentImport(epoch)) { if (token) void discardSourcePreview(token); return; }
        if (value) {
          setPermission(presetInstalled(preset)?.networkPolicy || importNetworkPolicy(value, state.sources));
          setPreview(value);
          finishImport(epoch);
          return;
        }
      } catch (reason) {
        if (token) void discardSourcePreview(token);
        if (!isCurrentImport(epoch)) return;
        lastError = reason instanceof Error ? reason.message : '获取音乐源失败';
      }
    }
    if (isCurrentImport(epoch)) setToast(`${preset.name} 获取失败：${lastError}`);
    finishImport(epoch);
  }
  async function importSource() {
    if (importing || !url.trim()) return;
    const epoch = beginImport({ target: '链接音乐源', message: '正在下载并初始化音乐源脚本…' });
    if (epoch === null) return;
    try {
      const value = await command<SourcePreview>('importUrl', { url: url.trim() });
      if (!isCurrentImport(epoch)) { if (value?.token) void discardSourcePreview(value.token); return; }
      if (value) { setPermission(importNetworkPolicy(value, state.sources)); setPreview(value); }
    } catch (reason) { if (isCurrentImport(epoch)) setToast(reason instanceof Error ? reason.message : '获取音乐源失败'); }
    finally { finishImport(epoch); }
  }
  async function installSourcePreview() {
    if (!preview || importing) return;
    const epoch = beginImport({ target: preview.manifest.name, message: '正在验证并安装音乐源…取消等待不会撤销已经完成的安装。', installing: true });
    if (epoch === null) return;
    try {
      await command('install', { token: preview.token, networkPolicy: permission });
      if (!isCurrentImport(epoch)) return;
      setPreview(undefined); setUrl(''); setToast('音乐源已加入调用队列');
    } catch (reason) { if (isCurrentImport(epoch)) setToast(reason instanceof Error ? reason.message : '安装音乐源失败'); }
    finally { finishImport(epoch); }
  }
  async function moveSource(id:string,direction:number){const value=await act<InstalledSource[]>('sourceMove',{id,direction});if(value)setState(previous=>({...previous,sources:value}));}
  const historyTracks = personal.history.map(item => item.track);
  const homeShortcuts = [
    { id: 'liked', title: '我的喜欢', caption: `${personal.liked.length} 首歌曲`, icon: Heart, open: () => collection('我的喜欢', personal.liked, 'liked') },
    { id: 'favorites', title: '我的收藏', caption: `${personal.favorites.length} 首歌曲`, icon: Star, open: () => collection('我的收藏', personal.favorites, 'favorites') },
    { id: 'history', title: '听歌历史', caption: `${historyTracks.length} 首歌曲`, icon: History, open: () => collection('听歌历史', historyTracks, 'history') },
    { id: 'playlists', title: '我的歌单', caption: `${personal.playlists.length} 个歌单`, icon: ListMusic, open: () => setModal('lists') },
    { id: 'local', title: '本地曲库', caption: `${state.localTracks?.length || 0} 首音乐`, icon: FolderOpen, open: () => collection('本地曲库', state.localTracks || [], 'local') },
    { id: 'settings', title: '播放器设置', caption: '声音、歌词与动效', icon: Settings2, open: () => setPage('settings') },
  ];
  const homeContent = useMemo(() => (page === 'home' && <section className="personal-home mobile-home-dashboard">
    <header className="mobile-home-hero bento-card">
      <div className="home-hero-copy">
        <span className="home-eyebrow"><i aria-hidden="true"/> ZENIX / {mobilePlatform.toUpperCase()} / PERSONAL RADIO</span>
        <h1>把今天，<br/><em>交给音乐。</em></h1>
        <p>{track ? `正在播放 ${track.title}，继续沉浸或用漫游发现下一首。` : '从最近听到新的方向，让收藏、歌单和音乐空间留在同一处。'}</p>
        <div className="home-entry-actions">
          <MobileButton variant="primary" onClick={() => { void startRoaming(); }}><Compass />{state.roaming?.active ? '继续音乐漫游' : '开始音乐漫游'}</MobileButton>
          <MobileButton variant="ghost" onClick={enter}>进入音乐空间<ArrowRight /></MobileButton>
        </div>
      </div>
      <div className="home-character-stage" aria-label="Zenbot 首页旋转人物">
        <Suspense fallback={<div className="home-character-loading" role="status"><Disc3 className="spin"/>载入人物</div>}>
          <BlogTurntable reduced={Boolean(reducedMotion)}/>
        </Suspense>
        <span className="home-character-signal"><i aria-hidden="true"/> ZENBOT / 360°</span>
      </div>
      <span className="home-grid-corner home-grid-corner--a" aria-hidden="true"/>
      <span className="home-grid-corner home-grid-corner--b" aria-hidden="true"/>
    </header>
    <div className="home-metrics" aria-label="音乐资料概览">
      <button type="button" onClick={() => collection('我的喜欢', personal.liked, 'liked')}><span>喜欢</span><strong>{personal.liked.length}</strong><Heart aria-hidden="true"/></button>
      <button type="button" onClick={() => collection('我的收藏', personal.favorites, 'favorites')}><span>收藏</span><strong>{personal.favorites.length}</strong><Star aria-hidden="true"/></button>
      <button type="button" onClick={() => setModal('lists')}><span>歌单</span><strong>{personal.playlists.length}</strong><ListMusic aria-hidden="true"/></button>
    </div>
    <div className="home-collections">{homeShortcuts.map(item => <MobileButton variant="secondary" className="collection-card" key={item.id} onClick={item.open}><item.icon /><span>{item.title}</span><small>{item.caption}</small><ArrowRight/></MobileButton>)}</div>
<section className="home-recent bento-card"><div className="home-section-title"><div><span>RECENT SIGNAL</span><h2>最近播放</h2></div><MobileButton variant="icon" aria-label="进入最近播放" onClick={enter}><ArrowRight /></MobileButton></div>{personal.history.length ? <div className="recent-strip">{personal.history.slice(0, 12).map(({ track: song }) => <button key={song.id} onClick={() => { collection('最近播放', historyTracks, 'history'); void play(song, historyTracks, 'history'); }}><Art track={song} /><strong>{song.title}</strong><small>{song.artist}</small></button>)}</div> : <MobileButton variant="secondary" className="empty" onClick={() => setSearchOpen(true)}><Search />搜索你的第一首音乐</MobileButton>}</section>
    <section className="home-tools bento-card" aria-labelledby="mobile-home-tools-title">
      <div className="home-section-title home-tools-heading">
        <div><span>PLAY &amp; CONNECT</span><h2 id="mobile-home-tools-title">音乐玩法</h2></div>
        <FeatureLauncherButton
          tab="personal"
          variant="icon"
          className="home-tools-all"
          icon={<SlidersHorizontal aria-hidden="true"/>}
          aria-label="打开全部音乐工具"
        />
      </div>
      <div className="home-tools-grid">
        <FeatureLauncherButton
          tab="karaoke"
          karaokeMode="solo"
          variant="secondary"
          className="home-tool-card"
          icon={<Mic2 aria-hidden="true"/>}
        >
          <span>个人练唱</span>
          <small>选歌、跟唱与评分</small>
        </FeatureLauncherButton>
        <FeatureLauncherButton
          tab="karaoke"
          karaokeMode="lan"
          variant="primary"
          className="home-tool-card home-tool-card--pk"
          icon={<Swords aria-hidden="true"/>}
        >
          <span>歌曲 PK</span>
          <small>加入电脑房间，红蓝对战</small>
        </FeatureLauncherButton>
        <FeatureLauncherButton
          tab="connections"
          variant="secondary"
          className="home-tool-card"
          icon={<MonitorSmartphone aria-hidden="true"/>}
        >
          <span>设备协作</span>
          <small>播放接力与资料同步</small>
        </FeatureLauncherButton>
        <FeatureLauncherButton
          tab="tasks"
          variant="secondary"
          className="home-tool-card"
          icon={<Download aria-hidden="true"/>}
        >
          <span>离线准备</span>
          <small>缓存任务与下载进度</small>
        </FeatureLauncherButton>
        <FeatureLauncherButton
          tab="assistant"
          variant="secondary"
          className="home-tool-card home-tool-card--assistant"
          icon={<Sparkles aria-hidden="true"/>}
        >
          <span>音乐助手</span>
          <small>Zenbot、语音与动作设置</small>
        </FeatureLauncherButton>
      </div>
    </section>
  </section>), [page, personal, background, state.roaming, state.localTracks, track?.id, player.playing]);
  const sourcesContent = useMemo(() => (page === 'sources' && <section><div className="section-heading"><div><span>YOUR SOURCES</span><h1>音乐源</h1></div></div><p className="muted">按排列顺序尝试，可在播放诊断中开启流畅优先。前 4 个为实测高可用推荐组合，点击即可自动多线路获取。</p><div className="source-presets glass"><div className="source-presets-head"><strong>推荐音乐源预设</strong><small>支持主备线路自动切换</small></div>{importProgress && !importProgress.installing && <SourceImportProgress progress={importProgress} elapsed={elapsed} cancel={cancelSourceImport} reducedMotion={reducedMotion} />}<div className="source-preset-list">{LX_PRESETS.map(preset => { const installed = Boolean(presetInstalled(preset)); const activePreset = importProgress?.presetKey === preset.key; return <div key={preset.key} className={`source-preset-row${installed ? ' is-installed' : ''}`}><div><strong>{preset.name}{installed && <em>已安装</em>}</strong><small>{preset.description}</small></div><button type="button" className="pill" disabled={importing} onClick={() => void installPreset(preset)}>{activePreset ? <LoaderCircle className="spin" /> : installed ? '更新' : '获取'}</button></div>; })}</div></div><form className="source-import glass" onSubmit={event => { event.preventDefault(); void importSource(); }}><strong>通过链接添加音乐源</strong><input type="url" autoCapitalize="none" autoCorrect="off" enterKeyHint="go" aria-label="音乐源地址" value={url} onChange={event => setUrl(event.target.value)} placeholder="HTTP / HTTPS 音乐源脚本或完整源地址" /><button className="pill" disabled={importing || !url.trim()} type="submit">{importing ? <LoaderCircle className="spin" /> : <Plus />}导入链接</button></form><Suspense fallback={<MobileAsyncFallback label="正在加载高级音乐源工具" />}><SourceSetupGuide sources={state.sources} configure={async (id, platform) => {
      const snapshot = await command<MobileSnapshot>('snapshot');
      const source = snapshot.sources.find(item => item.id === id);
      if (!source) throw Error('音乐源已移除，请重新选择');
      const values = (source as InstalledSource & {settings?: Record<string,string>}).settings || {};
      const sources = await command<InstalledSource[]>('sourceConfigure', { id, values: { ...values, lxCatalog: platform } });
      setState(previous => ({ ...previous, sources }));
    }} search={(text,id) => {setKeyword(text);setSourceId(id);void search(false,{keyword:text,sourceId:id});}}/>{mobilePlatform==='Android'&&<SourceBundleExport count={state.sources.length} disabled={importing||Boolean(preview)||!isNativeMobile} onBusy={setImporting} save={()=>command('exportSourceBundle')}/>}<SourceBundleImport localScripts importNotice="新兼容源随本次添加允许 HTTP 公网连接（传输不加密），无需另行开启；已有源保留原网络权限。" disabled={importing || Boolean(preview) || !isNativeMobile} onBusy={setImporting} pickFile={() => command('pickSourceBundle')} digest={text => command<string>('sourceDigest', { text })} install={async entry => { const next = await command<SourcePreview>(entry.script !== undefined ? 'previewSourceText' : 'importUrl', entry.script !== undefined ? { text: entry.script, url: entry.local ? entry.name : entry.url, originKind: entry.local ? 'file' : 'url' } : { url: entry.url }); await command('install', { token: next.token, networkPolicy: importNetworkPolicy(next, state.sources) }); }} /><SourceDiagnosticsPanel sources={state.sources} load={loadDiagnostics} configure={configureDiagnostics}/></Suspense>{state.sources.map((source, index) => <article key={source.id} className="source-card glass"><div className="source-title"><span>{String(index + 1).padStart(2, '0')}</span><div><h3>{source.manifest.name}</h3><small>v{source.manifest.version} · {Object.values(source.manifest.lxPlatforms || {}).map(platform => platform.name).join(' / ') || '完整源协议'}</small></div><button className={`toggle ${source.enabled ? 'on' : ''}`} aria-label="启用音乐源" aria-pressed={source.enabled} onClick={() => void act('sourceEnable', { id: source.id, enabled: !source.enabled })}><span /></button></div><div className="source-priority"><button disabled={index===0} aria-label={`上移 ${source.manifest.name}`} onClick={()=>void moveSource(source.id,-1)}>↑ 上移</button><button disabled={index===state.sources.length-1} aria-label={`下移 ${source.manifest.name}`} onClick={()=>void moveSource(source.id,1)}>↓ 下移</button></div>{source.manifest.settings.map(field => { const values = (source as InstalledSource & { settings?: Record<string, string> }).settings || {}; return <label className="source-setting" key={field.key}>{field.label}{field.type === 'select' ? <select value={values[field.key] || field.default} onChange={event => void act('sourceConfigure', { id: source.id, values: { ...values, [field.key]: event.target.value } })}>{field.options.map(value => <option key={value}>{value}</option>)}</select> : <input defaultValue={values[field.key] || field.default} onBlur={event => void act('sourceConfigure', { id: source.id, values: { ...values, [field.key]: event.target.value } })} />}</label>; })}<SourceNetworkEditor compatible={source.kind === 'lx'} policy={source.networkPolicy || DEFAULT_SOURCE_POLICY} save={networkPolicy => act('sourceConfigure', { id: source.id, networkPolicy })} /><button className="source-delete zx-btn zx-btn--danger" onClick={async () => { if (await confirm({title:'移除音乐源',message:`移除「${source.manifest.name}」？歌曲与歌单将保留。`,confirmLabel:'移除',danger:true})) void act('sourceRemove', { id: source.id }); }}><Trash2 size={15} />移除</button></article>)}{!state.sources.length && <div className="empty"><Disc3 /><p>还未配置音乐源</p><small>支持兼容脚本及 Zenix 完整源包</small></div>}</section>), [page, state.sources, importing, preview, url, importProgress, elapsed, reducedMotion]);
const settingsContent = useMemo(() => (page === 'settings' && <MobileSettings state={state} category={settingsCategory} setCategory={setSettingsCategory} act={act} accept={acceptSnapshot} source={()=>setPage('sources')} clearCache={async()=>{if(await confirm({title:'清理音频缓存',message:'清理后需要重新联网加载歌曲。喜欢、收藏、歌单与本地文件会保留。',confirmLabel:'清理缓存',danger:true}))void act('cacheClear');}} licenses={text=>{setLegal(text);setModal('licenses');}} play={(song,tracks)=>void play(song,tracks,undefined)}/>), [page,settingsCategory,personal,state.appearance,state.cache,state.overlay,state.sources,player.quality,player.audioSettings,player.queue,player.track,state.localTracks]);
  return <div className={`zenix-mobile page-${page}`}>
    <MobileRouteTransition phase={routePhase}/>
    <div className="mobile-backdrop" aria-hidden="true">{background ? background.kind === 'video' ? <video ref={backdropVideo} src={fileUrl(background.url)} muted loop playsInline /> : <img src={fileUrl(background.url)} alt="" /> : <div className="default-universe" />}</div>
    {dialog}
<header className="mobile-header" inert={overlayOpen || full || routeBlocked}><MobileButton variant="ghost" className="brand" onClick={() => setPage('home')}>Zenix<span>.</span></MobileButton><div><MobileButton variant="icon" aria-label="搜索歌曲" onClick={openSearch}><Search /></MobileButton><MobileButton variant="icon" aria-label="设置" onClick={() => setPage('settings')}><Settings2 /></MobileButton></div></header>
    <div className="mobile-page-host" inert={overlayOpen || full || routeBlocked}><main ref={mainRef} tabIndex={-1} key={page} data-page={page} data-collection={collectionId} aria-busy={routeBlocked || undefined} className="mobile-content">
      {homeContent}
      {page === 'space' && <section>{!full && !searchOpen && !modal && !preview && (!player.sourceActivity || roamingAttention) && <div className="mobile-roaming glass" role="status">
        {state.roaming?.phase === 'searching' ? <LoaderCircle className="spin" /> : <Compass />}
        <span title={state.roaming?.message}>{collectionId === 'roaming' ? state.roaming?.message || '正在准备音乐漫游' : '按你的喜好发现新歌'}</span>
        <button className="zx-btn zx-btn--secondary" disabled={state.roaming?.phase === 'searching'} onClick={() => { void startRoaming(); }}>{collectionId === 'roaming' && state.roaming?.active ? state.roaming.phase === 'playing' ? '漫游中' : '继续探索' : '开始漫游'}</button>
        {roamingAttention && <button onClick={() => setPage('sources')}>音乐源</button>}
        {state.roaming?.active && <button aria-label="结束自动漫游" onClick={() => { void act('roamingStop'); collection('当前播放', track ? [track] : [], 'queue'); }}><X /></button>}
      </div>}<div className="section-heading"><div><span>YOUR MUSIC SPACE</span><h1>{label}</h1></div><div className="space-list-buttons"><FeatureLauncherButton tab="personal" variant="icon" className="space-tools-trigger" icon={<SlidersHorizontal aria-hidden="true"/>} aria-label="打开全部音乐工具"/>{((collectionId.startsWith('list-')||collectionId==='liked'||collectionId==='favorites'))&&<button className="mobile-button mobile-button--icon" data-mobile-button="icon" aria-label="管理歌单歌曲" onClick={()=>setModal('songs')}><ListMusic/></button>}<button className="mobile-button mobile-button--icon" data-mobile-button="icon" aria-label="搜索" onClick={() => setSearchOpen(true)}><Search /></button></div></div><StickerSpace assistantView={assistantView} suspended={fullVisible} key={collectionId === 'search' ? `search-${searchGeneration}` : collectionId} seek={seekPlayback} songs={wall} state={state} label={label} focusRequest={focusRequest} longPress={songMenu} play={song => { if (track?.id === song.id && track.playlistId===personal.playlists.find(list=>list.id===collectionId)?.id && !player.error) void act('toggle'); else if (collectionId === 'roaming' && state.roaming?.active) void act('roamingPlay', { id: song.id }); else void play(song); }} full={() => setFull(true)} actions={actions} />{busy && <div className="empty"><LoaderCircle className="spin" />正在查找音乐</div>}{!busy && !wall.length && collectionId !== 'roaming' && <div className="empty glass"><Music2 /><p>{error || '这里还没有歌曲'}</p><button className="pill" onClick={() => enabled.length ? setSearchOpen(true) : setPage('sources')}>{enabled.length ? '搜索音乐' : '配置音乐源'}</button><button onClick={() => void act('pickLocal')}>导入本地音乐</button></div>}{!busy && Object.keys(more).length > 0 && <button className="pill load-more space-more" onClick={() => void search(true)}>查看更多</button>}</section>}
      {sourcesContent}
      {settingsContent && <Suspense fallback={<section className="mobile-loading-card" role="status"><LoaderCircle className="spin"/>正在载入设置</section>}>{settingsContent}</Suspense>}
    </main></div>
    {track && <div className={`mobile-mini glass ${full ? 'is-covered' : ''}`} aria-hidden={full || overlayOpen || routeBlocked} inert={full || overlayOpen || routeBlocked} onClick={event => { if (!(event.target as Element).closest('button,input,select,a,[role="button"]')) openBar(); }}><button className="mini-info" {...playingGesture.handlers} aria-label="单击进入音乐空间，双击放大当前歌曲" onClick={openBar}><Art track={track} /><div><strong>{track.title}</strong><small>{track.artist}</small><PlaybackCacheBadge trackId={track.id} fallback={player.cacheStatus} compact/></div></button><button className="zx-btn zx-btn--icon zx-btn--ghost" aria-label={playbackWanted ? '暂停' : '播放'} onClick={() => void act('toggle')}>{playbackWanted ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}</button><button className="zx-btn zx-btn--icon zx-btn--ghost" aria-label="下一首" onClick={() => void act('next')}><SkipForward /></button><button className="zx-btn zx-btn--icon zx-btn--ghost" aria-label="当前播放列表" onClick={() => setModal('queue')}><ListMusic /></button><Seek compact position={player.position} duration={player.duration} track={track} selectionRevision={player.selectionRevision} onSeek={seekPlayback} /></div>}
    <nav className="mobile-nav glass" aria-label="主要导航" inert={overlayOpen || full || routeBlocked}>{([{ id: 'home' as Page, title: '个人', icon: Home }, { id: 'space' as Page, title: '空间', icon: Disc3 }, { id: 'sources' as Page, title: '音源', icon: FolderOpen }, { id: 'settings' as Page, title: '设置', icon: Settings2 }]).map(item => <button key={item.id} type="button" aria-current={page === item.id ? 'page' : undefined} className={page === item.id ? 'selected' : ''} onClick={() => item.id === 'space' ? enter() : setPage(item.id)}>{page === item.id && <motion.span className="mobile-nav-selection" layoutId="mobile-nav-selection" transition={reducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 36 }} />}<item.icon /><span>{item.title}</span></button>)}</nav>
    {playbackStatus && !fullVisible && !overlayOpen && !(page === 'space' && roamingAttention) && playbackStatus}
    <AnimatePresence>{searchOpen && <motion.div key="search" initial={{ opacity: 0 }} animate={{ opacity: 1, pointerEvents: 'auto' }} exit={{ opacity: 0, pointerEvents: 'none' }} transition={{ duration: reducedMotion ? 0 : .14 }} className="mobile-overlay" onClick={closeSearch}><motion.section ref={searchFocus} tabIndex={-1} initial={{ y: reducedMotion ? 0 : -12 }} animate={{ y: 0 }} exit={{ y: reducedMotion ? 0 : -8 }} transition={panelTransition} className="mobile-search glass" role="dialog" aria-modal="true" aria-label="搜索音乐" onClick={event => event.stopPropagation()}><MobileSearchBar keyword={keyword} onChange={setKeyword} onSearch={() => void search()} onClose={closeSearch} /><SearchAssist keyword={keyword} tracks={[...(state.localTracks || []), ...personal.liked, ...personal.favorites, ...personal.history.map(item => item.track)]} choose={value => { setKeyword(value); }}/><div className="source-chips"><button aria-pressed={sourceId === 'all'} className={sourceId === 'all' ? 'selected' : ''} onClick={() => setSourceId('all')}>全部音乐</button>{!!state.localTracks?.length && <button aria-pressed={sourceId === 'local'} className={sourceId === 'local' ? 'selected' : ''} onClick={() => setSourceId('local')}>本地音乐</button>}{enabled.map(source => <button aria-pressed={sourceId === source.id} key={source.id} className={sourceId === source.id ? 'selected' : ''} onClick={() => setSourceId(source.id)}>{source.manifest.name}</button>)}</div>{!enabled.length && <button className="zx-btn zx-btn--secondary" onClick={() => { setPage('sources'); setSearchOpen(false); }}>先添加自定义音乐源<ArrowRight /></button>}</motion.section></motion.div>}</AnimatePresence>
    <AnimatePresence onExitComplete={() => { if (!fullRef.current) setFullPresent(false); }}>{full && track && <FullPlayer dialogRef={fullFocus} modalInert={overlayOpen} assistantView={assistantView} state={state} act={act} actions={actions(track)} longPress={songMenu} close={() => {setFull(false);setAssistantView(undefined);}} queue={() => setModal('queue')} playbackStatus={playbackStatus} />}</AnimatePresence>
    <AnimatePresence>{saveFeedback&&<SaveFeedback key={saveFeedback.id} kinds={saveFeedback.kinds}/>}</AnimatePresence>
    <AnimatePresence>{(modal || preview) && <motion.div key="sheet" initial={{ opacity: 0 }} animate={{ opacity: 1, pointerEvents: 'auto' }} exit={{ opacity: 0, pointerEvents: 'none' }} transition={{ duration: reducedMotion ? 0 : .14 }} className="mobile-overlay sheet-overlay" onClick={() => { setModal(null); setPreview(undefined); }}><motion.section ref={sheetFocus} tabIndex={-1} initial={{ y: reducedMotion ? 0 : 28 }} animate={{ y: 0 }} exit={{ y: reducedMotion ? 0 : 20 }} transition={panelTransition} className="mobile-sheet glass" role="dialog" aria-modal="true" aria-label={sheetLabel} onClick={event => event.stopPropagation()}><button className="sheet-close zx-btn zx-btn--icon zx-btn--ghost" aria-label="关闭" onClick={() => { setModal(null); setPreview(undefined); }}><X /></button>
      {preview && <><h2>确认添加音乐源</h2>{importProgress?.installing && <SourceImportProgress progress={importProgress} elapsed={elapsed} cancel={cancelSourceImport} reducedMotion={reducedMotion} />}<h3>{preview.manifest.name}</h3><p>版本 {preview.manifest.version}</p><p className="muted">确认后将运行此脚本，请仅添加可信作者提供的文件。</p><code className="source-hash">SHA256 {preview.sha256}</code><p className="muted">{permission.allowHttp ? '保存后可直接访问 HTTP / HTTPS 公网地址；HTTP 传输不加密。' : '当前仅允许 HTTPS，沿用已有权限或完整源协议。'}</p><details><summary>网络选项（可选）</summary><SourceNetworkOptions compatible={preview.kind === 'lx'} policy={permission} onChange={setPermission} /></details><button disabled={importing} className="pill" onClick={() => void installSourcePreview()}>{importing ? <LoaderCircle className="spin" /> : <Check />}确认添加</button></>}
      {modal==='catalog'&&<Suspense fallback={<MobileAsyncFallback label="正在加载歌手与专辑" />}><CatalogBrowser initialKind={browse.kind} initialName={browse.name} tracks={[...(state.localTracks||[]),...personal.liked,...personal.favorites,...personal.history.map(item=>item.track),...player.queue]} play={(tracks,index)=>{void play(tracks[index] as Track,tracks as Track[]);setModal(null);}}/></Suspense>}
      {modal === 'queue' && <><h2>当前播放列表 · {player.queue.length} 首</h2>{personal.playlists.find(list=>list.id===track?.playlistId)&&<Suspense fallback={<MobileAsyncFallback label="正在加载替换工具" />}><PlatformReplacement autoOnly key={track!.playlistId} list={personal.playlists.find(list=>list.id===track?.playlistId)!} apply={mutateMobileReplacement} changed={personal=>setState(previous=>({...previous,personal}))} policyChanged={enabled=>refreshMobileReplacement(track!.playlistId!,player,enabled)}/></Suspense>}<Suspense fallback={<MobileAsyncFallback label="正在加载队列工具" />}><QueueEditor queue={player.queue} currentId={track?.id} edit={async (operation,args) => {await command('queueEdit',{operation,...args});}}/></Suspense><p className="song-gesture-hint">左右滑动移出列表 · 长按歌曲快捷保存</p><AnimatePresence initial={false}>{player.queue.map((song,index)=><SwipeTrackRow key={song.id} song={song} current={track?.id===song.id} play={()=>{if(state.roaming?.active)void act('roamingPlay',{id:song.id});else void act('play',{tracks:player.queue,index});setModal(null);}} longPress={()=>songMenu(song)} remove={()=>removeSong(song,true)} actions={actions(song)}/>)}</AnimatePresence>{!player.queue.length && <p>当前还没有播放队列。</p>}</>}
      {modal === 'songs' && <><h2>{label} · {wall.length} 首</h2>{personal.playlists.find(list=>list.id===collectionId)&&<Suspense fallback={<MobileAsyncFallback label="正在加载替换工具" />}><PlatformReplacement key={collectionId} list={personal.playlists.find(list=>list.id===collectionId)!} apply={mutateMobileReplacement} reload={()=>command<MobileSnapshot>("snapshot").then(state=>state.personal)} inspect={(song,signal,candidate)=>inspectMobileReplacement(collectionId,song,signal,candidate)} changed={personal=>setState(previous=>({...previous,personal}))} policyChanged={enabled=>refreshMobileReplacement(collectionId,player,enabled)}/></Suspense>}
      {collectionId.startsWith('list-')&&<><Suspense fallback={<MobileAsyncFallback label="正在加载歌单工具" />}><PlaylistBatchTools id={collectionId} tracks={wall} lists={personal.playlists} apply={async args=>{const value=await command<MobileSnapshot['personal']>('personal',{operation:'batchPlaylist',...args});setState(previous=>({...previous,personal:value}));}}/></Suspense><p className="song-gesture-hint">左右滑动移出歌单 · 长按歌曲快捷保存</p><AnimatePresence initial={false}>{wall.map(song=><SwipeTrackRow key={song.id} song={song} current={track?.id===song.id} play={()=>{void play(song);setModal(null);}} longPress={()=>songMenu(song)} remove={()=>removeSong(song,false)} actions={actions(song)}/>)}</AnimatePresence>{!wall.length&&<p>歌单中还没有歌曲。</p>}</>}</>}
      {modal === 'songActions' && adding && <><h2>快捷保存</h2><div className="song-action-summary"><Art track={adding}/><div><strong>{adding.title}</strong><small>{adding.artist}</small></div></div><div className="song-quick-actions"><button onClick={async () => {if(adding){try{await command('queueEdit',{operation:'next',track:adding});setModal(null);}catch(e){setToast(String(e));}}}}>下一首播放</button><button onClick={async () => {if(adding){try{await command('queueEdit',{operation:'enqueue',track:adding});setModal(null);}catch(e){setToast(String(e));}}}}>加入播放队列</button><button onClick={()=>void quickSave(adding,['liked'])}><Heart className="liked"/>加入喜欢</button><button onClick={()=>void quickSave(adding,['favorites'])}><Star className="favorites"/>加入收藏</button><button className="pill" onClick={()=>void quickSave(adding,['liked','favorites'])}><Heart/><Star/>同时加入喜欢和收藏</button><button onClick={()=>add(adding)}><ListMusic/>加入歌单</button></div></>}
      {modal === 'licenses' && <><h2>开源许可与致谢</h2><pre className="mobile-legal">{legal}</pre></>}
      {modal === 'welcome' && <><h2>让这里成为你的音乐空间</h2><p>选择照片或视频作为背景，之后可以在个人空间中修改。</p><button className="pill" onClick={async () => { if (await act('pickBackground')) setModal(null); }}><ImagePlus />选择背景</button><button onClick={() => { void act('completeWelcome'); setModal(null); }}>暂时跳过</button></>}
      {modal === 'add' && <><h2>加入歌单</h2>{personal.playlists.map(list => <button key={list.id} className="list-row" onClick={() => { if (adding) saved('addToPlaylist', { id: list.id, track: adding }); setModal(null); }}><Art track={list.tracks[0]} /><span>{list.name}<small>{list.tracks.length} 首</small></span><Plus /></button>)}<button className="pill" onClick={() => newList(adding)}><Plus />新建歌单</button></>}
      {modal === 'create' && <form onSubmit={async event => { event.preventDefault(); if (await act('personal', { operation: editing ? 'renamePlaylist' : 'createPlaylist', id: editing, name, ...(adding ? { track: adding } : {}) })) { setModal('lists'); setAdding(undefined); } }}><h2>{editing ? '重命名歌单' : '新建歌单'}</h2><input autoFocus maxLength={100} value={name} placeholder="给歌单起个名字" onChange={event => setName(event.target.value)} /><button className="pill" disabled={!name.trim()} type="submit"><Check />保存</button></form>}
      {modal === 'lists' && <><h2>我的歌单</h2><MusicToolsButton personal={personal} invoke={mobileTool} platform={mobilePlatform}/>{personal.playlists.map(list => <div className="list-row" key={list.id}><button onClick={() => { collection(list.name, list.tracks, list.id); setModal(null); }}><Art track={list.tracks[0]} /><span>{list.name}<small>{list.tracks.length} 首</small></span></button><button aria-label="重命名" onClick={() => { setName(list.name); setEditing(list.id); setAdding(undefined); setModal('create'); }}><Pencil /></button><button aria-label="删除歌单" onClick={async () => { if (await confirm({title:'删除歌单',message:`删除歌单「${list.name}」？歌曲文件与其他歌单将保留。`,confirmLabel:'删除歌单',danger:true})) saved('deletePlaylist', { id: list.id }); }}><Trash2 /></button></div>)}<button className="pill" onClick={() => newList()}><Plus />新建歌单</button></>}
    </motion.section></motion.div>}</AnimatePresence>
    <Suspense fallback={null}><PlaylistShareInbox/></Suspense>{toast && <div className="mobile-toast glass" role="status"><span style={{pointerEvents:toast.length>180?"auto":"none"}}>{toast}</span><button type="button" aria-label="关闭提示" onClick={() => setToast('')}><X /></button></div>}{!isNativeMobile && <div className="preview-label">{mobilePlatform} 界面预览 · 原生功能需安装应用</div>}{boot && <Suspense fallback={<div className="mobile-boot" role="status" aria-label="Zenix 正在启动"><div><Disc3 /><h1>Zenix<span>.</span></h1></div></div>}><ZenixIntro ready={bootReady} stages={mobileBootStages} onFinish={finishBoot} /></Suspense>}
  </div>;
}

function MobileTrackActions({ song, liked, favorite, onToggle, onTriple, onAdd }: {
  song: Track;
  liked: boolean;
  favorite: boolean;
  onToggle: (kind: 'liked' | 'favorites', selected: boolean) => void;
  onTriple: () => void;
  onAdd: () => void;
}) {
  const triple = useTripleLike(onTriple);
  return <div className={`track-actions${triple.charging ? ' is-triple-charging' : ''}${triple.bursting ? ' is-triple-burst' : ''}`} data-track-id={song.id}>
    <button
      type="button"
      aria-label="喜欢"
      title={liked ? '取消喜欢（长按一键三连）' : '喜欢（长按一键三连）'}
      aria-pressed={liked}
      className={`${liked ? 'liked' : ''}${triple.charging ? ' is-charging' : ''}${triple.bursting ? ' is-burst' : ''}`.trim()}
      {...triple.handlers}
      onClick={() => {
        if (triple.consumeSuppressClick()) return;
        onToggle('liked', liked);
      }}
    >
      {triple.charging && <svg className="mobile-triple-ring" viewBox="0 0 36 36" aria-hidden="true"><circle className="mobile-triple-ring-track" cx="18" cy="18" r="15" /><circle className="mobile-triple-ring-fill" cx="18" cy="18" r="15" /></svg>}
      <Heart fill={liked ? 'currentColor' : 'none'} />
    </button>
    <button
      type="button"
      aria-label="收藏"
      aria-pressed={favorite}
      className={`${favorite ? 'favorites' : ''}${triple.bursting ? ' is-burst' : ''}`.trim()}
      onClick={() => onToggle('favorites', favorite)}
    >
      <Star fill={favorite ? 'currentColor' : 'none'} />
    </button>
    <button type="button" className={triple.bursting ? 'is-burst' : ''} aria-label="加入歌单" onClick={onAdd}><ListMusic /></button>
  </div>;
}

function MobileAsyncFallback({label}:{label:string}){
  return <div className="mobile-async-fallback" role="status"><LoaderCircle className="spin" />{label}</div>;
}
