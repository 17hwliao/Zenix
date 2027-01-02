import BackgroundCropModal from '../features/themes/BackgroundCropModal';
import HomeGlassWidgets from '../features/homeWidgets/HomeGlassWidgets';
import {RhythmMedalsShelf} from '../features/pureLyrics/RhythmMedalsShelf';
import {useAssistantUi,playerViewRequest,type AssistantView} from '../features/assistant/controlUi';
import {useAssistantLibraryContext} from '../features/assistant/libraryContext';
import type {AssistantNavigation} from '../features/assistant/libraryHost';
import CatalogBrowser from './CatalogBrowser';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {createPortal} from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Compass, Home, LoaderCircle, Maximize2, Minimize2, Minus, X } from 'lucide-react';
import PersonalBackdrop, { type PersonalScene } from './PersonalBackdrop';
import { queueForSelection } from '../core/searchGroups';
import LatticePlayer from './LatticePlayer';
import PlaybackBar from './PlaybackBar';
import SearchOverlay from './SearchOverlay';
import { useMusicSearch } from './useMusicSearch';
import PersonalHome from './PersonalHome';
import {DesktopLibraryNavigation} from './DesktopLibraryHome';
import PersonalLibraryManager from './PersonalLibraryManager';
import DesktopWorkspace, {desktopToolPages, WorkspaceLoading} from './DesktopWorkspace';
import SourceCallout from './SourceCallout';
import { playUiSound } from '../core/sounds';
import { player } from '../core/player';
import { useDocumentVisible } from '../core/useDocumentVisible';
import { trackCoverUrl } from '../core/trackCover';
import type { ZenixShellProps } from './types';
import './Zenix.css';
import './DesktopLibraryHome.css';
import './DesktopWorkspace.css';
import {useSpaceSettings} from '../features/space/state';
import {useApplicationExperience} from './useApplicationExperience';
import ApplicationTransition from './ApplicationTransition';
import './DesktopNativeSurfaces.css';
import './DesktopCraft.css';
import DynamicIslandHub from './DynamicIslandHub';
import IslandAmbientCapsule from './IslandAmbientCapsule';
import IslandOnboardingTour from './IslandOnboardingTour';
import {completeIslandTour, hasCompletedIslandTour, useDesktopLayoutMode, writeDesktopLayoutMode} from './desktopLayoutMode';
import {useDialogFocus} from './useDialogFocus';

const DesktopTools = lazy(() => import('../features/FeatureWorkbench'));
const DesktopLocalLibrary = lazy(() => import('./DesktopLocalLibrary'));
const SettingsModal = lazy(() => import('./SettingsModal'));
const QueuePanel = lazy(() => import('./QueuePanel'));
type WorkspacePage = {kind: 'collection' | 'tool' | 'library'; id: string; createPlaylist?: boolean; karaokeMode?: 'solo' | 'lan'};

function CatalogDialog({onClose,children}:{onClose:()=>void;children:React.ReactNode}) {
  const dialog = useDialogFocus<HTMLDivElement>(true,onClose);
  return <motion.div className="yz-settings-backdrop" onClick={onClose}>
    <div ref={dialog} className="yz-settings-modal" role="dialog" aria-modal="true" aria-label="歌手与专辑" tabIndex={-1} onClick={event=>event.stopPropagation()}>
      <button onClick={onClose} aria-label="关闭歌手与专辑">关闭</button>
      {children}
    </div>
  </motion.div>;
}

export default function ZenixShell(props: ZenixShellProps) {
  useApplicationExperience();
  const {
    appearanceBackground = null, interactionLocked = false, appearanceBusy = false, onChooseBackground, onClearBackground,
    tracks, playlists = [], currentTrack = null, playbackError, sourceActivity, onCancelSourceRequest, playing, position, duration, volume, muted = false,
    shuffle = false, repeat = 'off', queue = [], queueIndex = -1, lyrics = [], playerViewRequestKey, libraryBusy = false,
    onPlayTrack, onTogglePlay, onPrevious, onNext, onSeek, onVolumeChange,
    onToggleMute, onToggleShuffle, onCycleRepeat, onSetRepeat, onImportFolder, onAddFiles, onImportPlaylist, onRefreshLibrary,
    onMinimize, onMaximize, onClose, onReplayIntro,
    personal = { liked: [], favorites: [], history: [], playlists: [] }, onToggleSaved, onCreatePersonalPlaylist, onAddToPersonalPlaylist, onRemovePersonalTrack, onRemoveSaved, onRenamePersonalPlaylist, onDeletePersonalPlaylist, onSetQueue,
    desktopLyricsVisible = false, onToggleDesktopLyrics, roaming, onStartRoaming, onStopRoaming, onPlayRoaming,
  } = props;
  const activityKey = sourceActivity && sourceActivity.phase !== 'failed'
    ? `${currentTrack?.id || ''}:${sourceActivity.startedAt}` : '';
  const [hiddenActivityKey, setHiddenActivityKey] = useState('');
  const loadingCalloutHidden = Boolean(activityKey && hiddenActivityKey === activityKey);
  useEffect(() => { setHiddenActivityKey(''); }, [activityKey]);
  const [focusTrackRequest, setFocusTrackRequest] = useState(0);
  const [catalog,setCatalog]=useState<{kind:'artist'|'album';name:string}>();
  const [dismissedError,setDismissedError]=useState('');
  const errorKey=`${currentTrack?.id}:${playbackError}`;
  useEffect(()=>{if(!playbackError)setDismissedError('');},[playbackError]);
  useEffect(()=>{const open=(event:Event)=>{const detail=(event as CustomEvent).detail;if(detail&&['artist','album'].includes(detail.kind))setCatalog(detail);};window.addEventListener('zenix-browse',open);return()=>window.removeEventListener('zenix-browse',open);},[]);
  const [view, setView] = useState<'home' | 'player'>('home');
  useEffect(() => { if (view !== 'player') setFocusTrackRequest(0); }, [view]);
  const [playerWallMode, setPlayerWallMode] = useState<'recent' | 'queue' | 'search' | 'roaming'>('recent');
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchWallActiveTrackId,setSearchWallActiveTrackId]=useState('');
  useEffect(()=>{if(searchOpen)setSearchWallActiveTrackId('');},[searchOpen]);
  useEffect(()=>{const open=()=>setSearchOpen(true);window.addEventListener('zenix-open-search',open);return()=>window.removeEventListener('zenix-open-search',open);},[]);
  const musicSearch = useMusicSearch(query, searchOpen || (view === 'player' && playerWallMode === 'search'), tracks);
  const [queueOpen, setQueueOpen] = useState(false);
  const [expandRequest, setExpandRequest] = useState(0);
  const recallAndFocusPlaying = () => {
    setHiddenActivityKey('');
    if (!currentTrack) return;
    setExpanded(false);
    setSearchOpen(false);
    setQueueOpen(false);
    setSettingsOpen(false);
    setCatalog(undefined);
    setManagerSection(null);
    setAssistantView(undefined);
    setExpandRequest(0);
    setPlayerWallMode('queue');
    setView('player');
    setFocusTrackRequest(value => value + 1);
  };
  const expandPlaying = () => { setHiddenActivityKey(''); if (!currentTrack) return; setAssistantView(undefined); setPlayerWallMode('queue'); setView('player'); setSearchOpen(false); setQueueOpen(false); setManagerSection(null); setExpandRequest(value => value + 1); };
  const [settingsOpen, setSettingsOpen] = useState(false);
  useEffect(() => {
    const open = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (!detail || typeof detail.keyword !== 'string' || typeof detail.id !== 'string') return;
      setQuery(detail.keyword); musicSearch.setSelected(detail.id); setSettingsOpen(false);
      setManagerSection(null); setPlayerWallMode('search'); setView('player'); setSearchOpen(true);
    };
    window.addEventListener('zenix-source-search', open);
    return () => window.removeEventListener('zenix-source-search', open);
  }, []);
  const [settingsInitialTab, setSettingsInitialTab] = useState<'options' | 'sources'>('options');
  const [navCollapsed, setNavCollapsed] = useState(() => {
    try { return localStorage.getItem('zenix.desktopNavCollapsed.v1') === '1'; } catch { return false; }
  });
  const toggleNavCollapsed = () => setNavCollapsed(prev => {
    const next = !prev;
    try { localStorage.setItem('zenix.desktopNavCollapsed.v1', next ? '1' : '0'); } catch { /* Optional UI preference. */ }
    return next;
  });
  const [legacyReduceMotion, setReduceMotion] = useState(false);
  const spaceSettings=useSpaceSettings();
  const systemReducedMotion=useReducedMotion();
  const reduceMotion=legacyReduceMotion||spaceSettings.motion==='reduced'||Boolean(systemReducedMotion);
  const [workspace, setWorkspace] = useState<WorkspacePage>();
  const island = useDesktopLayoutMode() === 'island';
  const [expanded, setExpanded] = useState(false);
  const [tourWanted, setTourWanted] = useState(() => !hasCompletedIslandTour());
  const [homeSearchRevealed, setHomeSearchRevealed] = useState(false);
  const [playerStage, setPlayerStage] = useState({immersive:false, pureLyrics:false, onboarding:false});
  const [exitImmersiveRequest, setExitImmersiveRequest] = useState(0);
  const overlayBlocked = props.cropOpen || interactionLocked || searchOpen || queueOpen || settingsOpen || Boolean(catalog);
  const homeIslandVisible = island && view === 'home' && !overlayBlocked;
  const playerHubAllowed = view === 'player' && !overlayBlocked && !playerStage.onboarding;
  const playerHubOverlayOnly = playerHubAllowed && playerStage.immersive;
  const proximityHubVisible = playerHubAllowed && !playerHubOverlayOnly;
  const hubMounted = homeIslandVisible || proximityHubVisible || (playerHubOverlayOnly && expanded);
  const showTour = homeIslandVisible && !workspace && tourWanted;
  const contextLabel = playerWallMode === 'roaming' ? '音乐漫游' : playerWallMode === 'search' ? '搜索结果' : '音乐空间';
  const hubActiveDestination = workspace?.id ?? (view !== 'player' ? 'home' :
    playerWallMode === 'roaming' || playerWallMode === 'search' ? playerWallMode : 'space');

  const hubHoveredRef = useRef(false);
  const hideTimerRef = useRef<number | undefined>(undefined);
  const cancelHide = useCallback(() => {
    window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = undefined;
  }, []);
  const closeHub = useCallback(() => {
    cancelHide();
    hubHoveredRef.current = false;
    setExpanded(false);
    setHomeSearchRevealed(false);
  }, [cancelHide]);
  useEffect(closeHub, [closeHub, view, workspace, playerWallMode, overlayBlocked, playerStage.immersive, playerStage.onboarding]);
  const revealHub = useCallback(() => {
    cancelHide();
    setHomeSearchRevealed(true);
  }, [cancelHide]);
  const scheduleHide = useCallback(() => {
    if (expanded || hubHoveredRef.current || hideTimerRef.current !== undefined) return;
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = undefined;
      setHomeSearchRevealed(false);
    }, 220);
  }, [expanded]);
  const onHubHover = (hovered: boolean) => {
    hubHoveredRef.current = hovered;
    if (hovered) revealHub();
    else scheduleHide();
  };
  useEffect(() => {
    if (!proximityHubVisible) return;
    // The island lives in a portal, outside the player and its draggable wall.
    const move = (event: PointerEvent) => {
      if (event.buttons) return;
      const target = event.target instanceof Element ? event.target : null;
      const overHub = target?.closest('#island-hub, .zenix-dynamic-island-anchor');
      // The wall tiles themselves have role=button and fill the entire band.
      // Exclude their controls, but let a pointer over the artwork reveal the pill.
      const overAction = target?.closest('button,a,input,select,textarea,[role="button"]:not(.yz-sticker),.yz-window-controls-zone,.yz-lattice-back');
      const inTopBand = event.clientY >= 32 && event.clientY <= 148 && event.clientX >= 84 && event.clientX <= window.innerWidth - 180;
      if (overHub || (!overAction && inTopBand)) revealHub();
      else scheduleHide();
    };
    const leave = () => {
      hubHoveredRef.current = false;
      scheduleHide();
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('blur', leave);
    window.addEventListener('mouseleave', leave);
    return () => {
      cancelHide();
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('blur', leave);
      window.removeEventListener('mouseleave', leave);
    };
  }, [proximityHubVisible, cancelHide, revealHub, scheduleHide]);
  const managerSection = workspace?.kind === 'collection' ? workspace.id : null;
  const setManagerSection = useCallback((id: string | null) => {
    setWorkspace(id ? {kind: 'collection', id} : undefined);
    if (id) setView('home');
  }, [setWorkspace]);
  const [assistantNavigation,setAssistantNavigation]=useState(0);
  useAssistantLibraryContext({playlistId:view==='player'&&playerWallMode==='queue'?currentTrack?.playlistId:undefined,collection:view==='home'?'home':playerWallMode});
  useEffect(()=>{const navigate=(event:Event)=>{const detail=(event as CustomEvent<AssistantNavigation>).detail;if(!detail||!['home','playlist'].includes(detail.page))return;if(detail.page==='playlist'&&!personal.playlists.some(list=>list.id===detail.id))return;
    setSettingsOpen(false);setQueueOpen(false);setSearchOpen(false);setCatalog(undefined);setExpandRequest(0);setAssistantNavigation(value=>value+1);
    if(detail.page==='home'){setManagerSection(null);setView('home');}else setManagerSection(detail.id!);detail.accept();
  };window.addEventListener('zenix-assistant-navigate',navigate);return()=>window.removeEventListener('zenix-assistant-navigate',navigate);},[personal.playlists]);
  const [assistantView,setAssistantView]=useState<AssistantView>();
  const assistantRevision=useRef(0);
  const openWorkspace = useCallback((kind: WorkspacePage['kind'], id: string, options?: Pick<WorkspacePage, 'createPlaylist' | 'karaokeMode'>) => {
    setWorkspace({kind, id, ...options}); setView('home'); setSettingsOpen(false); setQueueOpen(false);
    setSearchOpen(false); setCatalog(undefined); setAssistantView(undefined);
  }, [setWorkspace]);
  // A desktop shell owns tool navigation. Hosts without this shell (including mobile)
  // continue to use FeatureHost's modal fallback, without mounting a second workbench.
  useEffect(() => {
    const open = (event: Event) => {
      const tab = String((event as CustomEvent).detail?.tab || 'personal');
      if (!desktopToolPages[tab]) return;
      event.stopImmediatePropagation();
      const karaokeMode = (event as CustomEvent).detail?.karaokeMode;
      openWorkspace('tool', tab, {karaokeMode: karaokeMode === 'lan' ? 'lan' : 'solo'});
    };
    window.addEventListener('zenix-open-workbench', open, true);
    return () => window.removeEventListener('zenix-open-workbench', open, true);
  }, [openWorkspace]);
  useAssistantUi((action,args)=>{
    if(action==='tasks'||action==='connections'||action==='karaoke'){window.dispatchEvent(new CustomEvent('zenix-open-workbench',{detail:{tab:action}}));return true;}
    if(action==='stats'){window.dispatchEvent(new Event('zenix-open-assistant-stats'));return true;}
    if(action==='search'){setSearchOpen(true);return true;}
    if(action==='queue'){openQueue();return true;}
    if(action==='settings'){setSettingsOpen(true);return true;}
    if(action==='background-crop'){
      if(!appearanceBackground?.url||!props.onEditBackgroundCrop)throw Error('请先选择自定义背景。');
      props.onEditBackgroundCrop();return true;
    }
    if(!['space','pure-lyrics','lyrics-mode','player-view','roaming-start','roaming-stop'].includes(action))return false;
    const next=playerViewRequest(action,args,++assistantRevision.current);
    if(next.immersive&&!currentTrack)throw Error('请先选择歌曲。');
    setSettingsOpen(false);setQueueOpen(false);setManagerSection(null);setSearchOpen(false);setCatalog(undefined);
    if(action==='roaming-start')setPlayerWallMode('roaming');
    else if(action!=='space')setPlayerWallMode('queue');
    else if(view==='home')setPlayerWallMode(currentTrack?'queue':'recent');
    setView('player');
    setAssistantView(next);return true;
  });
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(()=>{const open=(event:Event)=>{const query=String((event as CustomEvent).detail?.query||'');if(query){setQuery(query);setSearchOpen(true);}};window.addEventListener('zenix-assistant-search',open);return()=>window.removeEventListener('zenix-assistant-search',open);},[]);
  const documentVisible = useDocumentVisible();
  const previousViewRequestRef = useRef(playerViewRequestKey);
  const enterPlayer = (mode: 'recent' | 'queue' = 'recent') => {
    setManagerSection(null);
    setAssistantView(undefined);
    setExpandRequest(0);
    playUiSound('enter');
    setPlayerWallMode(mode);
    if (mode === 'recent' && !currentTrack && personal.history.length) onSetQueue?.(personal.history.map(entry => entry.track), 0);
    setView('player');
  };
  useEffect(() => {
    if (previousViewRequestRef.current !== playerViewRequestKey) {
      previousViewRequestRef.current = playerViewRequestKey;
      if (roaming?.active) { setPlayerWallMode('roaming'); setView('player'); }
      else enterPlayer('queue');
    }
  }, [playerViewRequestKey]);
  useEffect(() => {
    const bridge = window.yzqxy?.window;
    if (!bridge) return;
    void bridge.isFullscreen?.().then(setFullscreen);
    return bridge.onFullscreenChanged?.(setFullscreen);
  }, []);

  // Keyboard commands mirror the visible player controls while leaving text inputs alone.
  useEffect(() => {
    if (interactionLocked) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (document.querySelector('.bg-crop-modal[open]')) return;
      if (event.target instanceof Element && event.target.closest('[role=dialog]')) return;
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') {
        if (settingsOpen) { setSettingsOpen(false); setSettingsInitialTab('options'); }
        else if (searchOpen) setSearchOpen(false);
        else if (queueOpen) setQueueOpen(false);
        else if (expanded) closeHub();
        else if (workspace) setManagerSection(null);
        else if (view === 'player') { playUiSound('cancel'); setView('home'); }
        else if (fullscreen) void window.yzqxy?.window.toggleFullscreen();
        else return;
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.defaultPrevented) return;
      if (event.altKey || event.ctrlKey || event.metaKey) {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !settingsOpen && !queueOpen) {
          event.preventDefault();
          setSearchOpen(true);
        }
        return;
      }
      if (settingsOpen || queueOpen || searchOpen) return;
      const target = event.target;
      if (target instanceof Element && target.closest('button, a, input, textarea, select, [role="button"], [role="slider"], [contenteditable="true"]')) return;
      if (event.code === 'Space' && currentTrack) {
        event.preventDefault();
        onTogglePlay();
      } else if (event.key === 'ArrowRight') {
        if (view === 'player' && currentTrack) { const cur = player.snapshot.track ? player.snapshot.position : position; event.preventDefault(); onSeek(Math.min(cur + 5, duration)); }
      } else if (event.key === 'ArrowLeft') {
        if (view === 'player' && currentTrack) { const cur = player.snapshot.track ? player.snapshot.position : position; event.preventDefault(); onSeek(Math.max(cur - 5, 0)); }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentTrack, duration, interactionLocked, onSeek, onTogglePlay, queueOpen, searchOpen, settingsOpen, managerSection, workspace, view, fullscreen, expanded]);

  const openSearch = (text = query) => {
    setSearchWallActiveTrackId('');
    playUiSound('enter');
    setQueueOpen(false);
    setManagerSection(null);
    setQuery(text);
    setSearchOpen(true);
  };
  const showSearchResults = () => {
    setSearchWallActiveTrackId('');
    if (!query.trim()) { openSearch(); return; }
    musicSearch.submit();
    playUiSound('enter');
    setPlayerWallMode('search');
    setView('player');
    setSearchOpen(false);
    setQueueOpen(false);
    setManagerSection(null);
    setHomeSearchRevealed(false);
  };
  const openQueue = () => { playUiSound('enter'); setSearchOpen(false); setSettingsOpen(false); setQueueOpen(true); };
  const startRoaming = async () => {
    if (!personal.history.length && !personal.liked.length && !personal.favorites.length) { openSearch(''); return; }
    setPlayerWallMode('roaming'); setView('player'); setSearchOpen(false); setQueueOpen(false); setManagerSection(null);
    if (roaming?.active && roaming.phase === 'playing') return;
    await onStartRoaming?.();
  };
  const togglePlayback = () => { if(playerWallMode==='search'&&currentTrack)setSearchWallActiveTrackId(currentTrack.id);playUiSound('button'); onTogglePlay(); };
  const previousTrack = () => { playUiSound('button'); onPrevious(); };
  const nextTrack = () => { playUiSound('button'); onNext(); };
  const toggleDesktopLyrics = () => { playUiSound('button'); onToggleDesktopLyrics?.(); };

  const showWindowControls = Boolean(onMinimize || onMaximize || onClose);
  const searchAvailable = !interactionLocked && !searchOpen && !settingsOpen && !workspace && !queueOpen && !catalog;
  const personalScene: PersonalScene = settingsOpen ? 'settings' : searchOpen ? 'search' : managerSection ? 'collection' : queueOpen ? 'queue' : view === 'player' ? 'player' : 'home';
  const showPersonalBackground = Boolean(appearanceBackground);
  const recentTracks = personal.history.map(entry => entry.track);
  const searchingWall = searchOpen || playerWallMode === 'search';
  const hidePlaybackFeedback=searchOpen||(view==='player'&&playerWallMode==='search'&&(!searchWallActiveTrackId||searchWallActiveTrackId!==currentTrack?.id));
  const roamingAttention = Boolean(roaming?.active && (roaming.phase === 'failed' || roaming.phase === 'exhausted'));
  const playerAnchor = currentTrack || (searchingWall ? musicSearch.visibleTracks[0] : playerWallMode === 'roaming' ? roaming?.tracks[0] : playerWallMode === 'recent' ? recentTracks[0] : queue[0]);
  const hasPlayer = view === 'player' && !!playerAnchor;
  useEffect(() => {
    if (!hasPlayer) setPlayerStage({immersive:false, pureLyrics:false, onboarding:false});
  }, [hasPlayer]);
  const displayTracks = searchingWall ? musicSearch.visibleTracks : playerWallMode === 'roaming' ? roaming?.tracks || [] : playerWallMode === 'recent' ? recentTracks.length ? recentTracks : currentTrack ? [currentTrack] : [] : undefined;
  const showHome = () => {
    setAssistantView(undefined); setView('home'); setSearchOpen(false);
    setSettingsOpen(false); setQueueOpen(false); setManagerSection(null);
  };
  const replayTour = () => {
    writeDesktopLayoutMode('island');
    showHome();
    setExpanded(false);
    setTourWanted(true);
  };
  const finishTour = () => {
    completeIslandTour();
    setTourWanted(false);
    document.querySelector<HTMLButtonElement>('.island-title')?.focus({preventScroll:true});
  };
  const activeDestination = settingsOpen ? 'settings' : workspace?.kind === 'tool' ? workspace.id : workspace?.kind === 'library' ? 'library' : managerSection ? (['liked', 'favorites'].includes(managerSection) ? 'liked' : managerSection === 'history' ? 'history' : 'playlists')
    : view === 'home' ? 'home' : playerWallMode === 'roaming' ? 'roaming' : 'space';
  const workspaceTitle = workspace?.kind === 'tool' ? desktopToolPages[workspace.id]?.title || '音乐工具'
    : workspace?.kind === 'library' ? '本地曲库' : activeDestination === 'liked' ? '喜欢与收藏' : activeDestination === 'history' ? '听歌历史' : '我的歌单';
  const workspaceDescription = workspace?.kind === 'tool' ? desktopToolPages[workspace.id]?.description || ''
    : workspace?.kind === 'library' ? '磁盘上的音乐，随时可以播放。' : activeDestination === 'history' ? '回到那些反复听过的旋律。' : activeDestination === 'liked' ? '把打动你的旋律留在身边。' : '按心情收纳音乐，留给下一次播放。';

  return (
    <div data-ui-sound={documentVisible ? undefined : 'off'} className={`yz-shell yz-shell--${view} yz-shell--library${island ? ' yz-shell--island' : ''}${!island && navCollapsed ? ' is-nav-collapsed' : ''}${workspace?' has-workspace':''}${!island && view === 'home' && currentTrack ? ' has-docked-player' : ''}${showWindowControls ? ' has-window-controls' : ''}${reduceMotion ? ' yz-reduce-motion' : ''}${showPersonalBackground ? ' has-personal-background' : ''}`}>
      <BackgroundCropModal open={!!props.cropOpen} background={appearanceBackground} onClose={() => props.onCloseBackgroundCrop?.()}/>
      {showPersonalBackground && <PersonalBackdrop background={appearanceBackground} scene={personalScene} />}
      {trackCoverUrl(currentTrack) && view === 'player' && <div className="yz-cover-backdrop" style={{ backgroundImage: `url("${trackCoverUrl(currentTrack)?.replaceAll('"', '%22')}")` }} aria-hidden="true" />}
      <div className="yz-grain" aria-hidden="true" />
      {hubMounted && createPortal(<>
        <DynamicIslandHub loadingHidden={loadingCalloutHidden} onRecallLoading={() => { closeHub(); recallAndFocusPlaying(); }}
          shell={props} reduced={reduceMotion} hasWorkspace={!!workspace}
          proximity={proximityHubVisible} revealed={homeSearchRevealed} overlayOnly={playerHubOverlayOnly}
          contextLabel={contextLabel} activeDestination={hubActiveDestination} karaokeMode={workspace?.karaokeMode}
          onHoverChange={proximityHubVisible ? onHubHover : undefined}
          expanded={expanded && !showTour} onExpand={value => value ? setExpanded(true) : closeHub()}
          onHome={() => { closeHub(); showHome(); }} onTour={replayTour} onSearch={() => { closeHub(); setSearchOpen(true); }}
          onSpace={() => {
            closeHub();
            if (playerHubOverlayOnly) setExitImmersiveRequest(value => value + 1);
            enterPlayer(currentTrack ? 'queue' : 'recent');
          }}
          onQueue={() => { closeHub(); openQueue(); }}
          onSettings={sources => { closeHub(); setSettingsInitialTab(sources ? 'sources' : 'options'); setSettingsOpen(true); }}
          onRoaming={() => {
            closeHub();
            if (playerHubOverlayOnly) setExitImmersiveRequest(value => value + 1);
            setAssistantView(undefined);
            setExpandRequest(0);
            void startRoaming();
          }}
          onLibrary={() => { closeHub(); openWorkspace('library','library'); }}
          onCollection={(id,createPlaylist) => { closeHub(); setAssistantNavigation(value => value+1); openWorkspace('collection',id,{createPlaylist}); }}
          onTool={(id,karaokeMode) => { closeHub(); openWorkspace('tool',id,{karaokeMode}); }}/>
        {showTour && <IslandOnboardingTour onFinish={finishTour} onSearch={() => {finishTour(); setSearchOpen(true);}}/>}
      </>, document.body)}
      {!island && <DesktopLibraryNavigation active={activeDestination} reducedMotion={reduceMotion} collapsed={navCollapsed} onToggleCollapsed={toggleNavCollapsed} onHome={showHome} onSearch={() => openSearch()} onSpace={() => enterPlayer('recent')}
        onRoaming={onStartRoaming ? () => {void startRoaming();} : undefined} onCollection={id => openWorkspace('collection', id)}
        onLibrary={() => openWorkspace('library', 'library')}
        onTool={tab => openWorkspace('tool', tab)}
        onSettings={() => {setSettingsInitialTab('options'); setSettingsOpen(true);}}/>}
      {showWindowControls && createPortal(<div className="yz-titlebar-drag" aria-hidden="true"/>,document.body)}

      {showWindowControls && (
        createPortal(<div className="yz-window-controls-zone">
          <div className="yz-window-controls is-revealed is-docked" role="toolbar" aria-label="窗口控制">
          {onMinimize && <button title="最小化" aria-label="最小化" onClick={onMinimize}><Minus size={14} /></button>}
          {onMaximize && <button title={fullscreen ? '退出全屏（F11）' : '全屏（F11）'} aria-label={fullscreen ? '退出全屏' : '全屏'} onClick={onMaximize}>{fullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}</button>}
          {onClose && <button title="收起到托盘，继续播放" aria-label="收起到托盘" onClick={onClose}><X size={15} /></button>}
          </div>
        </div>,document.body)
      )}

      {view === 'home' && island && !workspace && !expanded && !showTour && <HomeGlassWidgets variant="desktop-island" personal={personal} currentTrack={currentTrack} tracks={tracks} queue={queue} playing={playing} onTogglePlay={togglePlayback} onPrevious={previousTrack} onNext={nextTrack} onPlay={song=>onPlayTrack(song,[song])}/>}
      {view === 'home' && island && !workspace && !expanded && !showTour && <RhythmMedalsShelf variant="island-dock" tracks={()=>[...tracks,...queue,...recentTracks,...personal.liked,...personal.favorites,...personal.playlists.flatMap(list=>list.tracks)]} onPlay={song=>onPlayTrack(song,[song])}/>}
      <ApplicationTransition identity={workspace ? `${workspace.kind}:${workspace.id}` : view} reduced={reduceMotion}/>
        {workspace ? (
          <div key="workspace" className="yz-page yz-workspace-page" tabIndex={-1}>
            <DesktopWorkspace page={`${workspace.kind}:${workspace.id}`} title={workspaceTitle} description={workspaceDescription} onHome={showHome}>
              {workspace.kind === 'collection' && <PersonalLibraryManager embedded key={assistantNavigation} initialSection={workspace.id} startCreating={workspace.createPlaylist} onSectionChange={id=>setWorkspace({kind:'collection',id})} personal={personal} tracks={tracks} queue={queue} onClose={showHome} onPlayTrack={onPlayTrack} onToggleSaved={onToggleSaved} onCreatePlaylist={(name, track) => onCreatePersonalPlaylist?.(name, track) ?? Promise.resolve(null)} onRenamePlaylist={(id, name) => onRenamePersonalPlaylist?.(id, name) ?? Promise.resolve(false)} onDeletePlaylist={id => onDeletePersonalPlaylist?.(id) ?? Promise.resolve(false)} onRemoveSaved={(kind, id) => onRemoveSaved?.(kind, id)} onRemovePersonalTrack={(id, trackId) => onRemovePersonalTrack?.(id, trackId)} onAddToPlaylist={(id, track) => onAddToPersonalPlaylist?.(id, track)} />}
              <Suspense fallback={<WorkspaceLoading/>}>
                {workspace.kind === 'tool' && <DesktopTools key={workspace.id+(workspace.karaokeMode ?? '')} embedded mobile={false} initialTab={workspace.id} initialKaraokeMode={workspace.karaokeMode} onNavigate={id=>openWorkspace('tool',id)} close={showHome}/>}
                {workspace.kind === 'library' && <DesktopLocalLibrary tracks={tracks} busy={libraryBusy} personal={personal} onImportFolder={onImportFolder} onAddFiles={onAddFiles} onRefresh={onRefreshLibrary} onPlayTrack={onPlayTrack} onToggleSaved={onToggleSaved} onAddToPlaylist={onAddToPersonalPlaylist} onCreatePlaylist={onCreatePersonalPlaylist}/>}
              </Suspense>
            </DesktopWorkspace>
          </div>
        ) : view === 'home' && island ? (
          <IslandAmbientCapsule
            currentTrack={currentTrack}
            lyrics={lyrics}
            playing={playing}
            position={position}
            duration={duration}
            liked={Boolean(currentTrack && personal.liked.some(item => item.id === currentTrack.id))}
            loadingHidden={loadingCalloutHidden}
            desktopLyricsVisible={desktopLyricsVisible}
            islandExpanded={expanded}
            onFocusPlaying={recallAndFocusPlaying}
            onOpenIsland={() => setExpanded(true)}
            onOpenSearch={() => openSearch()}
            onTogglePlay={togglePlayback}
            onPrevious={previousTrack}
            onNext={nextTrack}
            onSeek={onSeek}
            onToggleLike={currentTrack && onToggleSaved ? () => onToggleSaved('liked', currentTrack) : undefined}
            onToggleDesktopLyrics={onToggleDesktopLyrics ? toggleDesktopLyrics : undefined}
          />
        ) : view === 'home' ? (
          <div key="home" className="yz-page yz-home" tabIndex={-1}>
            <PersonalHome personal={personal} currentTrack={currentTrack} playing={playing}
              localTracks={tracks} sourceCount={musicSearch.enabled.length}
              onTogglePlay={togglePlayback} onPlay={onPlayTrack}
              onLibrary={() => openWorkspace('library', 'library')}
              onSpace={() => enterPlayer(currentTrack ? 'queue' : 'recent')} onSearch={() => openSearch()}
              onOpenCollection={id => openWorkspace('collection', id)}
              onCreatePlaylist={() => openWorkspace('collection', 'playlists', {createPlaylist:true})}
              onOpenSources={() => { setSettingsInitialTab('sources'); setSettingsOpen(true); }}
              onOpenAssistant={() => window.dispatchEvent(new Event('zenix-assistant-conversation'))}
              onRoaming={onStartRoaming ? startRoaming : undefined}
              onTool={(id, karaokeMode) => openWorkspace('tool', id, {karaokeMode})}
              onImportFolder={onImportFolder} onAddFiles={onAddFiles} onImportPlaylist={onImportPlaylist}/>
          </div>
        ) : (
          <div key="player" className="yz-page yz-player" tabIndex={-1}>
            {playerAnchor ? (
              <LatticePlayer onStageChange={setPlayerStage} exitImmersiveRequest={exitImmersiveRequest}
                onOpenHub={() => setExpanded(true)} focusRequest={focusTrackRequest} loadingHidden={loadingCalloutHidden}
                onRecallLoading={() => { setHiddenActivityKey(''); if (playerWallMode === 'search') setSearchWallActiveTrackId(currentTrack?.id || ''); }}
                onFocusPlaying={recallAndFocusPlaying} assistantView={assistantView} sources={musicSearch.enabled} expandRequest={expandRequest} onExpandPlayer={expandPlaying} track={playerAnchor} hasPlayback={Boolean(currentTrack)} personal={personal} onToggleSaved={onToggleSaved} onAddToPlaylist={onAddToPersonalPlaylist} onCreatePlaylist={onCreatePersonalPlaylist} queue={queue} queueIndex={queueIndex} displayTracks={displayTracks} onPlayTrack={track => { if(playerWallMode==='search')setSearchWallActiveTrackId(track.id);playUiSound('button'); if (playerWallMode === 'roaming' && roaming?.active && onPlayRoaming) { onPlayRoaming(track); return; } onPlayTrack(track, searchingWall ? queueForSelection(musicSearch.playableTracks, track) : playerWallMode === 'recent' ? recentTracks : undefined); }} lyrics={lyrics} playing={playing} position={position} duration={duration} volume={volume} muted={muted} shuffle={shuffle} repeat={repeat} onBack={() => { setAssistantView(undefined);playUiSound('cancel'); setView('home'); }} onTogglePlay={currentTrack ? togglePlayback : () => {if(playerWallMode==='search')setSearchWallActiveTrackId(playerAnchor.id);onPlayTrack(playerAnchor, searchingWall ? musicSearch.playableTracks : recentTracks);}} onPrevious={previousTrack} onNext={nextTrack} onSeek={onSeek} onVolumeChange={onVolumeChange} onToggleMute={onToggleMute} onToggleShuffle={onToggleShuffle} onCycleRepeat={onCycleRepeat} onSetRepeat={onSetRepeat} onOpenQueue={openQueue} onOpenSettings={() => setSettingsOpen(true)} onOpenSearch={() => openSearch()} searchAvailable={searchAvailable} desktopLyricsVisible={desktopLyricsVisible} onToggleDesktopLyrics={onToggleDesktopLyrics ? toggleDesktopLyrics : undefined} />
            ) : <><button className="yz-player-back yz-player-back--empty" onClick={() => { playUiSound('cancel'); setView('home'); }} title="个人主页" aria-label="个人主页"><Home size={19} /></button><div className="yz-empty-player-dots" aria-hidden="true" /></>}
            {searchingWall && !musicSearch.visibleTracks.length && !searchOpen && <div className="yz-search-wall-status" role="status"><strong>{musicSearch.loading ? `正在搜索“${musicSearch.keyword}”…` : musicSearch.searchError ? '音乐源搜索出错' : `没有找到“${musicSearch.keyword}”`}</strong>{!musicSearch.loading && musicSearch.searchError && <small>{musicSearch.searchError}</small>}{!musicSearch.loading && <button onClick={() => openSearch()}>修改搜索或音乐源</button>}</div>}
          </div>
        )}
      {!island && view==='home' && currentTrack && <div className="zenix-desktop-dock"><PlaybackBar loadingHidden={loadingCalloutHidden} track={currentTrack} personal={personal} onToggleSaved={onToggleSaved} onAddToPlaylist={onAddToPersonalPlaylist} onCreatePlaylist={onCreatePersonalPlaylist} playing={playing} position={position} duration={duration} volume={volume} muted={muted} shuffle={shuffle} repeat={repeat} surface="home" onTogglePlay={togglePlayback} onPrevious={previousTrack} onNext={nextTrack} onSeek={onSeek} onVolumeChange={onVolumeChange} onToggleMute={onToggleMute} onToggleShuffle={onToggleShuffle} onCycleRepeat={onCycleRepeat} onOpenPlayer={recallAndFocusPlaying} onExpandPlayer={expandPlaying} onOpenQueue={openQueue}/></div>}

      {onStartRoaming && view === 'player' && !searchingWall && (!sourceActivity || roamingAttention) && !queueOpen && !settingsOpen && !managerSection && <div className={`yz-roaming-strip${playerWallMode === 'roaming' ? ' is-active' : ''}`} role="status">
        {roaming?.active && roaming.phase === 'searching' ? <LoaderCircle size={17} className="yz-roaming-spin" /> : <Compass size={17} />}
        <span title={roaming?.message}>{playerWallMode === 'roaming' && roaming?.message ? roaming.message : '按你的喜好，继续发现新歌'}</span>
        <button disabled={roaming?.phase === 'searching'} onClick={() => { void startRoaming(); }}>{playerWallMode === 'roaming' && roaming?.active ? roaming.phase === 'playing' ? '正在漫游' : '继续探索' : '开始漫游'}</button>
        {roamingAttention && <button onClick={() => { setSettingsInitialTab('sources'); setSettingsOpen(true); }}>音乐源</button>}
        {roaming?.active && <button aria-label="结束自动漫游" title="结束自动漫游" onClick={() => { onStopRoaming?.(); enterPlayer('queue'); }}><X size={15} /></button>}
      </div>}

      {sourceActivity && !loadingCalloutHidden && !hidePlaybackFeedback && !(view === 'player' && roamingAttention && sourceActivity.phase !== 'failed') && <SourceCallout onHide={() => setHiddenActivityKey(activityKey)} key={currentTrack?.id} onReplace={currentTrack?.playlistId?()=>{setManagerSection(currentTrack.playlistId!);setQueueOpen(false);setSearchOpen(false);}:undefined} activity={sourceActivity} title={currentTrack?.title} onRetry={onTogglePlay} onCancel={onCancelSourceRequest} onManage={() => { setSearchOpen(false); setQueueOpen(false); setSettingsInitialTab('sources'); setSettingsOpen(true); }} />}

      {playbackError && dismissedError!==errorKey && !sourceActivity && !hidePlaybackFeedback && currentTrack && !settingsOpen && !queueOpen && !managerSection && <div className="yz-playback-error" role="alert">
        <div><strong>播放失败</strong><span>{playbackError}</span></div>
        <div className="yz-playback-error-actions"><button onClick={onTogglePlay}>重试</button>{currentTrack.source === 'custom' && <button onClick={() => { setSettingsInitialTab('sources'); setSettingsOpen(true); }}>管理音乐源</button>}<button aria-label="关闭播放错误" onClick={()=>setDismissedError(errorKey)}><X size={16}/></button></div>
      </div>}

      <AnimatePresence>
        {searchOpen && <motion.div key="search" className={`yz-search-layer yz-search-layer--${view}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduceMotion ? 0 : .18 }}><SearchOverlay query={query} onQueryChange={setQuery} search={musicSearch} personal={personal} onPlayTrack={(track, queue) => { onPlayTrack(track, queue); enterPlayer('queue'); }} onToggleSaved={onToggleSaved} onAddToPlaylist={onAddToPersonalPlaylist} onCreatePlaylist={onCreatePersonalPlaylist} onShowResults={showSearchResults} onClose={() => setSearchOpen(false)} onOpenSources={() => { setSearchOpen(false); setSettingsInitialTab('sources'); setSettingsOpen(true); }} background={appearanceBackground} /></motion.div>}
        {catalog&&<CatalogDialog onClose={()=>setCatalog(undefined)}><CatalogBrowser initialKind={catalog.kind} initialName={catalog.name} tracks={[...tracks,...personal.liked,...personal.favorites,...personal.history.map(item=>item.track),...queue]} personal={personal} onToggleSaved={onToggleSaved} onAddToPlaylist={onAddToPersonalPlaylist} onCreatePlaylist={onCreatePersonalPlaylist} play={(tracks,index)=>{onPlayTrack(tracks[index],tracks);setCatalog(undefined);}}/></CatalogDialog>}
        {queueOpen && <motion.div className="yz-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setQueueOpen(false)}><Suspense fallback={null}><QueuePanel onPlayRoaming={roaming?.active?onPlayRoaming:undefined} personal={personal} tracks={tracks} playlists={playlists} queue={queue} currentTrack={currentTrack} onPlayTrack={onPlayTrack} onToggleSaved={(kind, track) => onToggleSaved?.(kind, track)} onAddToPlaylist={(id, track) => onAddToPersonalPlaylist?.(id, track)} onCreatePlaylist={(name, track) => onCreatePersonalPlaylist?.(name, track) ?? Promise.resolve(null)} onOpenManager={() => { setQueueOpen(false); setManagerSection('playlists'); }} onClose={() => setQueueOpen(false)} /></Suspense></motion.div>}
        {settingsOpen && <motion.div key="settings" className="yz-settings-layer" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}><Suspense fallback={null}><SettingsModal tracks={[...tracks,...personal.liked,...personal.favorites,...personal.history.map(item=>item.track),...queue]} initialTab={settingsInitialTab} reduceMotion={reduceMotion} libraryBusy={libraryBusy} appearanceBackground={appearanceBackground} appearanceBusy={appearanceBusy} desktopLyricsVisible={desktopLyricsVisible} onToggleDesktopLyrics={onToggleDesktopLyrics ? toggleDesktopLyrics : undefined} onEditBackgroundCrop={props.onEditBackgroundCrop} onChooseBackground={onChooseBackground} onClearBackground={onClearBackground} onReduceMotionChange={setReduceMotion} onImportFolder={onImportFolder} onRefreshLibrary={onRefreshLibrary} onReplayIntro={onReplayIntro} onReplayIslandTour={replayTour} onClose={() => { setSettingsOpen(false); setSettingsInitialTab('options'); }} /></Suspense></motion.div>}
      </AnimatePresence>
    </div>
  );
}
