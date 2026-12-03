import {useAssistantUi} from '../features/assistant/controlUi';
import {useAssistantLibraryContext} from '../features/assistant/libraryContext';
import type {AssistantNavigation} from '../features/assistant/libraryHost';
import CatalogBrowser from './CatalogBrowser';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {createPortal} from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Compass, Home, LoaderCircle, Maximize2, Minimize2, Minus, Search, X } from 'lucide-react';
import PersonalBackdrop, { type PersonalScene } from './PersonalBackdrop';
import { queueForSelection } from '../core/searchGroups';
import LatticePlayer from './LatticePlayer';
import PlaybackBar from './PlaybackBar';
import SearchOverlay from './SearchOverlay';
import { useMusicSearch } from './useMusicSearch';
import PersonalHome from './PersonalHome';
import {DesktopLibraryNavigation, desktopHomeStyleKey, readDesktopHomeStyle, type DesktopHomeStyle} from './DesktopLibraryHome';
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
import './DesktopNativeSurfaces.css';
import {useSpaceSettings} from '../features/space/state';
import {useApplicationExperience} from './useApplicationExperience';
import ApplicationTransition from './ApplicationTransition';
import {useDialogFocus} from './useDialogFocus';

const ShaderBackdrop = lazy(() => import('./ShaderBackdrop'));
const DesktopTools = lazy(() => import('../features/FeatureWorkbench'));
const DesktopLocalLibrary = lazy(() => import('./DesktopLocalLibrary'));
const SettingsModal = lazy(() => import('./SettingsModal'));
const QueuePanel = lazy(() => import('./QueuePanel'));
type WorkspacePage = {kind: 'collection' | 'tool' | 'library'; id: string};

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
    onToggleMute, onToggleShuffle, onCycleRepeat, onImportFolder, onAddFiles, onImportPlaylist, onRefreshLibrary,
    onMinimize, onMaximize, onClose, onReplayIntro,
    personal = { liked: [], favorites: [], history: [], playlists: [] }, onToggleSaved, onCreatePersonalPlaylist, onAddToPersonalPlaylist, onRemovePersonalTrack, onRemoveSaved, onRenamePersonalPlaylist, onDeletePersonalPlaylist, onSetQueue,
    desktopLyricsVisible = false, onToggleDesktopLyrics, roaming, onStartRoaming, onStopRoaming, onPlayRoaming,
  } = props;
  const [catalog,setCatalog]=useState<{kind:'artist'|'album';name:string}>();
  const [dismissedError,setDismissedError]=useState('');
  const errorKey=`${currentTrack?.id}:${playbackError}`;
  useEffect(()=>{if(!playbackError)setDismissedError('');},[playbackError]);
  useEffect(()=>{const open=(event:Event)=>{const detail=(event as CustomEvent).detail;if(detail&&['artist','album'].includes(detail.kind))setCatalog(detail);};window.addEventListener('zenix-browse',open);return()=>window.removeEventListener('zenix-browse',open);},[]);
  const [view, setView] = useState<'home' | 'player'>('home');
  const [homeStyle, setHomeStyle] = useState(readDesktopHomeStyle);
  const changeHomeStyle = (style: DesktopHomeStyle) => {
    localStorage.setItem(desktopHomeStyleKey, style);
    setHomeStyle(style);
  };
  const [playerWallMode, setPlayerWallMode] = useState<'recent' | 'queue' | 'search' | 'roaming'>('recent');
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  useEffect(()=>{const open=()=>setSearchOpen(true);window.addEventListener('zenix-open-search',open);return()=>window.removeEventListener('zenix-open-search',open);},[]);
  const musicSearch = useMusicSearch(query, searchOpen || (view === 'player' && playerWallMode === 'search'), tracks);
  const [queueOpen, setQueueOpen] = useState(false);
  const [expandRequest, setExpandRequest] = useState(0);
  const expandPlaying = () => { if (!currentTrack) return; setAssistantView(undefined); setPlayerWallMode('queue'); setView('player'); setSearchOpen(false); setQueueOpen(false); setManagerSection(null); setExpandRequest(value => value + 1); };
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
  const [workspace, setWorkspace] = useState<WorkspacePage>();
  const managerSection = workspace?.kind === 'collection' ? workspace.id : null;
  const setManagerSection = useCallback((id: string | null) => {
    setWorkspace(id ? {kind: 'collection', id} : undefined);
    if (id) setView('home');
  }, []);
  const [assistantNavigation,setAssistantNavigation]=useState(0);
  useAssistantLibraryContext({playlistId:view==='player'&&playerWallMode==='queue'?currentTrack?.playlistId:undefined,collection:view==='home'?'home':playerWallMode});
  useEffect(()=>{const navigate=(event:Event)=>{const detail=(event as CustomEvent<AssistantNavigation>).detail;if(!detail||!['home','playlist'].includes(detail.page))return;if(detail.page==='playlist'&&!personal.playlists.some(list=>list.id===detail.id))return;
    setSettingsOpen(false);setQueueOpen(false);setSearchOpen(false);setCatalog(undefined);setExpandRequest(0);setAssistantNavigation(value=>value+1);
    if(detail.page==='home'){setManagerSection(null);setView('home');}else setManagerSection(detail.id!);detail.accept();
  };window.addEventListener('zenix-assistant-navigate',navigate);return()=>window.removeEventListener('zenix-assistant-navigate',navigate);},[personal.playlists]);
  const [assistantView,setAssistantView]=useState<{pure?:boolean;zone?:string;revision:number}>();
  const openWorkspace = useCallback((kind: WorkspacePage['kind'], id: string) => {
    setWorkspace({kind, id}); setView('home'); setSettingsOpen(false); setQueueOpen(false);
    setSearchOpen(false); setCatalog(undefined); setAssistantView(undefined);
  }, []);
  // A desktop shell owns tool navigation. Hosts without this shell (including mobile)
  // continue to use FeatureHost's modal fallback, without mounting a second workbench.
  useEffect(() => {
    const open = (event: Event) => {
      const tab = String((event as CustomEvent).detail?.tab || 'personal');
      if (!desktopToolPages[tab]) return;
      event.stopImmediatePropagation(); openWorkspace('tool', tab);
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
    if(!['space','pure-lyrics','lyrics-mode'].includes(action))return false;
    if(action!=='space'&&!currentTrack)throw Error('请先选择歌曲');
    const pure=action==='pure-lyrics'||action==='lyrics-mode'&&args.pure===true;
    setSettingsOpen(false);setQueueOpen(false);setManagerSection(null);setSearchOpen(false);setCatalog(undefined);
    if(action!=='space')setPlayerWallMode('queue');else if(view==='home')setPlayerWallMode('recent');setView('player');setAssistantView({pure,zone:String(args.zone||''),revision:Date.now()});return true;
  });
  const [fullscreen, setFullscreen] = useState(false);
  const [legacyReduceMotion, setReduceMotion] = useState(false);
  const spaceSettings=useSpaceSettings();
  const systemReducedMotion=useReducedMotion();
  const reduceMotion=legacyReduceMotion||spaceSettings.motion==='reduced'||Boolean(systemReducedMotion);
  useEffect(()=>{const open=(event:Event)=>{const query=String((event as CustomEvent).detail?.query||'');if(query){setQuery(query);setSearchOpen(true);}};window.addEventListener('zenix-assistant-search',open);return()=>window.removeEventListener('zenix-assistant-search',open);},[]);
  const [homeSearchRevealed, setHomeSearchRevealed] = useState(false);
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
      if (event.target instanceof Element && event.target.closest('[role=dialog]')) return;
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') {
        if (settingsOpen) { setSettingsOpen(false); setSettingsInitialTab('options'); }
        else if (searchOpen) setSearchOpen(false);
        else if (queueOpen) setQueueOpen(false);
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
  }, [currentTrack, duration, interactionLocked, onSeek, onTogglePlay, queueOpen, searchOpen, settingsOpen, managerSection, workspace, view, fullscreen]);

  const openSearch = (text = query) => {
    playUiSound('enter');
    setQueueOpen(false);
    setManagerSection(null);
    setQuery(text);
    setSearchOpen(true);
  };
  const showSearchResults = () => {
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
  const togglePlayback = () => { playUiSound('button'); onTogglePlay(); };
  const previousTrack = () => { playUiSound('button'); onPrevious(); };
  const nextTrack = () => { playUiSound('button'); onNext(); };
  const toggleDesktopLyrics = () => { playUiSound('button'); onToggleDesktopLyrics?.(); };

  const showWindowControls = Boolean(onMinimize || onMaximize || onClose);
  const searchAvailable = !interactionLocked && !searchOpen && !settingsOpen && !workspace && !queueOpen && !catalog;
  const personalScene: PersonalScene = settingsOpen ? 'settings' : searchOpen ? 'search' : managerSection ? 'collection' : queueOpen ? 'queue' : view === 'player' ? 'player' : 'home';
  const showPersonalBackground = Boolean(appearanceBackground);
  const recentTracks = personal.history.map(entry => entry.track);
  const searchingWall = searchOpen || playerWallMode === 'search';
  const roamingAttention = Boolean(roaming?.active && (roaming.phase === 'failed' || roaming.phase === 'exhausted'));
  const playerAnchor = currentTrack || (searchingWall ? musicSearch.visibleTracks[0] : playerWallMode === 'roaming' ? roaming?.tracks[0] : playerWallMode === 'recent' ? recentTracks[0] : queue[0]);
  const displayTracks = searchingWall ? musicSearch.visibleTracks : playerWallMode === 'roaming' ? roaming?.tracks || [] : playerWallMode === 'recent' ? recentTracks.length ? recentTracks : currentTrack ? [currentTrack] : [] : undefined;
  const showHome = () => {
    setAssistantView(undefined); setView('home'); setSearchOpen(false);
    setSettingsOpen(false); setQueueOpen(false); setManagerSection(null);
  };
  const activeDestination = settingsOpen ? 'settings' : workspace?.kind === 'tool' ? workspace.id : workspace?.kind === 'library' ? 'library' : managerSection ? (['liked', 'favorites'].includes(managerSection) ? 'liked' : managerSection === 'history' ? 'history' : 'playlists')
    : view === 'home' ? 'home' : playerWallMode === 'roaming' ? 'roaming' : 'space';
  const workspaceTitle = workspace?.kind === 'tool' ? desktopToolPages[workspace.id]?.title || '音乐工具'
    : workspace?.kind === 'library' ? '本地曲库' : activeDestination === 'liked' ? '喜欢与收藏' : activeDestination === 'history' ? '听歌历史' : '我的歌单';
  const workspaceDescription = workspace?.kind === 'tool' ? desktopToolPages[workspace.id]?.description || ''
    : workspace?.kind === 'library' ? '磁盘上的音乐，随时可以播放。' : activeDestination === 'history' ? '回到那些反复听过的旋律。' : activeDestination === 'liked' ? '把打动你的旋律留在身边。' : '按心情收纳音乐，留给下一次播放。';

  return (
    <div className={`yz-shell yz-shell--${view} yz-shell--library${workspace?' has-workspace':''}${view === 'home' && currentTrack ? ' has-docked-player' : ''}${showWindowControls ? ' has-window-controls' : ''}${reduceMotion ? ' yz-reduce-motion' : ''}${showPersonalBackground ? ' has-personal-background' : ''}`} onPointerMove={event => {
      if (view === 'home' || !searchAvailable || event.buttons) return;
      const target = event.target as Element;
      const overSearch = Boolean(target.closest('.yz-home-search-dock,.yz-lattice-search-zone'));
      const overAction = Boolean(target.closest('button,a,input,select,textarea,[role="button"],.yz-window-controls-zone'));
      setHomeSearchRevealed(overSearch || (!overAction && event.clientY >= 32 && event.clientY <= 148));
    }} onPointerLeave={() => setHomeSearchRevealed(false)}>
      {documentVisible && homeStyle === 'cards' && !showPersonalBackground && view === 'home' && !workspace && <Suspense fallback={null}><ShaderBackdrop surface={view} playing={playing} reduceMotion={reduceMotion||spaceSettings.motion==='light'} /></Suspense>}
      {showPersonalBackground && <PersonalBackdrop background={appearanceBackground} scene={personalScene} />}
      {trackCoverUrl(currentTrack) && view === 'player' && <div className="yz-cover-backdrop" style={{ backgroundImage: `url("${trackCoverUrl(currentTrack)?.replaceAll('"', '%22')}")` }} aria-hidden="true" />}
      <div className="yz-grain" aria-hidden="true" />
      <DesktopLibraryNavigation active={activeDestination} reducedMotion={reduceMotion} onHome={showHome} onSpace={() => enterPlayer('recent')}
        onRoaming={onStartRoaming ? () => {void startRoaming();} : undefined} onCollection={id => openWorkspace('collection', id)}
        onLibrary={() => openWorkspace('library', 'library')}
        onTool={tab => openWorkspace('tool', tab)}
        onSettings={() => {setSettingsInitialTab('options'); setSettingsOpen(true);}}/>
      {showWindowControls && createPortal(<div className="yz-titlebar-drag" aria-hidden="true"/>,document.body)}

      {view === 'home' && searchAvailable && (
        <div className={`yz-home-search-dock${homeSearchRevealed ? ' is-revealed' : ''}`} onMouseEnter={() => setHomeSearchRevealed(true)} >
          <form role="search" onSubmit={event => { event.preventDefault(); showSearchResults(); }}>
            <Search size={17} aria-hidden="true" />
            <input value={query} onChange={event => setQuery(event.target.value)} onFocus={() => setHomeSearchRevealed(true)} placeholder="搜索音乐" aria-label="搜索音乐" />
            <button type="submit" aria-label="搜索"><Search size={16} /></button>
          </form>
        </div>
      )}

      {showWindowControls && (
        createPortal(<div className="yz-window-controls-zone">
          <div className="yz-window-controls is-revealed is-docked" role="toolbar" aria-label="窗口控制">
          {onMinimize && <button title="最小化" aria-label="最小化" onClick={onMinimize}><Minus size={14} /></button>}
          {onMaximize && <button title={fullscreen ? '退出全屏（F11）' : '全屏（F11）'} aria-label={fullscreen ? '退出全屏' : '全屏'} onClick={onMaximize}>{fullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}</button>}
          {onClose && <button title="收起到托盘，继续播放" aria-label="收起到托盘" onClick={onClose}><X size={15} /></button>}
          </div>
        </div>,document.body)
      )}

      <ApplicationTransition identity={workspace?`${workspace.kind}:${workspace.id}`:view} reduced={reduceMotion}/>
      <AnimatePresence mode="wait" initial={false}>
        {workspace ? (
          <motion.div key="workspace" className="yz-page yz-workspace-page" initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} transition={{duration:reduceMotion?0:.16}}>
            <DesktopWorkspace page={`${workspace.kind}:${workspace.id}`} title={workspaceTitle} description={workspaceDescription} onHome={showHome}>
              {workspace.kind === 'collection' && <PersonalLibraryManager embedded key={assistantNavigation} initialSection={workspace.id} onSectionChange={id=>setWorkspace({kind:'collection',id})} personal={personal} tracks={tracks} queue={queue} onClose={showHome} onPlayTrack={onPlayTrack} onCreatePlaylist={name => onCreatePersonalPlaylist?.(name) ?? Promise.resolve(null)} onRenamePlaylist={(id, name) => onRenamePersonalPlaylist?.(id, name) ?? Promise.resolve(false)} onDeletePlaylist={id => onDeletePersonalPlaylist?.(id) ?? Promise.resolve(false)} onRemoveSaved={(kind, id) => onRemoveSaved?.(kind, id)} onRemovePersonalTrack={(id, trackId) => onRemovePersonalTrack?.(id, trackId)} onAddToPlaylist={(id, track) => onAddToPersonalPlaylist?.(id, track)} />}
              <Suspense fallback={<WorkspaceLoading/>}>
                {workspace.kind === 'tool' && <DesktopTools key={workspace.id} embedded mobile={false} initialTab={workspace.id} onNavigate={id=>openWorkspace('tool',id)} close={showHome}/>}
                {workspace.kind === 'library' && <DesktopLocalLibrary tracks={tracks} busy={libraryBusy} onImportFolder={onImportFolder} onAddFiles={onAddFiles} onRefresh={onRefreshLibrary} onPlayTrack={onPlayTrack}/>}
              </Suspense>
            </DesktopWorkspace>
          </motion.div>
        ) : view === 'home' ? (
          <motion.div key="home" className="yz-page yz-home" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduceMotion ? 0 : 0.32 }}>
            <PersonalHome onSpace={() => enterPlayer('recent')} onTool={id => openWorkspace('tool',id)} libraryLayout={homeStyle === 'library'} onSearch={() => openSearch()} personal={personal} tracks={tracks} appearanceBackground={appearanceBackground} appearanceBusy={appearanceBusy} onPlayTrack={onPlayTrack} onOpenManager={id=>openWorkspace('collection',id)} onOpenSettings={() => setSettingsOpen(true)} onChooseBackground={onChooseBackground} onClearBackground={onClearBackground} onReplayIntro={onReplayIntro} onImportFolder={onImportFolder} onAddFiles={onAddFiles} onImportPlaylist={onImportPlaylist} onOpenLocalLibrary={() => openWorkspace('library','library')} />
          </motion.div>
        ) : (
          <motion.div key="player" className="yz-page yz-player" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduceMotion ? 0 : 0.34 }}>
            {playerAnchor ? (
              <LatticePlayer assistantView={assistantView} sources={musicSearch.enabled} expandRequest={expandRequest} onExpandPlayer={expandPlaying} track={playerAnchor} hasPlayback={Boolean(currentTrack)} personal={personal} onToggleSaved={onToggleSaved} onAddToPlaylist={onAddToPersonalPlaylist} onCreatePlaylist={onCreatePersonalPlaylist} queue={queue} queueIndex={queueIndex} displayTracks={displayTracks} onPlayTrack={track => { playUiSound('button'); if (playerWallMode === 'roaming' && roaming?.active && onPlayRoaming) { onPlayRoaming(track); return; } onPlayTrack(track, searchingWall ? queueForSelection(musicSearch.playableTracks, track) : playerWallMode === 'recent' ? recentTracks : undefined); }} lyrics={lyrics} playing={playing} position={position} duration={duration} volume={volume} muted={muted} shuffle={shuffle} repeat={repeat} onBack={() => { setAssistantView(undefined);playUiSound('cancel'); setView('home'); }} onTogglePlay={currentTrack ? togglePlayback : () => onPlayTrack(playerAnchor, searchingWall ? musicSearch.playableTracks : recentTracks)} onPrevious={previousTrack} onNext={nextTrack} onSeek={onSeek} onVolumeChange={onVolumeChange} onToggleMute={onToggleMute} onToggleShuffle={onToggleShuffle} onCycleRepeat={onCycleRepeat} onOpenQueue={openQueue} onOpenSettings={() => setSettingsOpen(true)} onOpenSearch={() => openSearch()} searchRevealed={homeSearchRevealed} searchAvailable={searchAvailable} desktopLyricsVisible={desktopLyricsVisible} onToggleDesktopLyrics={onToggleDesktopLyrics ? toggleDesktopLyrics : undefined} />
            ) : <><button className="yz-player-back yz-player-back--empty" onClick={() => { playUiSound('cancel'); setView('home'); }} title="个人主页" aria-label="个人主页"><Home size={19} /></button>{searchAvailable && <div className={`yz-lattice-search-zone${homeSearchRevealed ? ' is-revealed' : ''}`}><button onClick={() => openSearch()} title="搜索歌曲" aria-label="搜索歌曲"><Search size={17} /><span>搜索音乐</span><kbd>Ctrl K</kbd></button></div>}<div className="yz-empty-player-dots" aria-hidden="true" /></>}
            {searchingWall && !musicSearch.visibleTracks.length && !searchOpen && <div className="yz-search-wall-status" role="status"><strong>{musicSearch.loading ? `正在搜索“${musicSearch.keyword}”…` : musicSearch.searchError ? '音乐源搜索出错' : `没有找到“${musicSearch.keyword}”`}</strong>{!musicSearch.loading && musicSearch.searchError && <small>{musicSearch.searchError}</small>}{!musicSearch.loading && <button onClick={() => openSearch()}>修改搜索或音乐源</button>}</div>}
          </motion.div>
        )}
      </AnimatePresence>
      {view==='home' && currentTrack && <div className="zenix-desktop-dock"><PlaybackBar track={currentTrack} personal={personal} onToggleSaved={onToggleSaved} onAddToPlaylist={onAddToPersonalPlaylist} onCreatePlaylist={onCreatePersonalPlaylist} playing={playing} position={position} duration={duration} volume={volume} muted={muted} shuffle={shuffle} repeat={repeat} surface="home" onTogglePlay={togglePlayback} onPrevious={previousTrack} onNext={nextTrack} onSeek={onSeek} onVolumeChange={onVolumeChange} onToggleMute={onToggleMute} onToggleShuffle={onToggleShuffle} onCycleRepeat={onCycleRepeat} onOpenPlayer={() => enterPlayer('recent')} onExpandPlayer={expandPlaying} onOpenQueue={openQueue}/></div>}

      {onStartRoaming && view === 'player' && (!sourceActivity || roamingAttention) && !searchOpen && !queueOpen && !settingsOpen && !managerSection && <div className={`yz-roaming-strip${playerWallMode === 'roaming' ? ' is-active' : ''}`} role="status">
        {roaming?.active && roaming.phase === 'searching' ? <LoaderCircle size={17} className="yz-roaming-spin" /> : <Compass size={17} />}
        <span title={roaming?.message}>{playerWallMode === 'roaming' && roaming?.message ? roaming.message : '按你的喜好，继续发现新歌'}</span>
        <button disabled={roaming?.phase === 'searching'} onClick={() => { void startRoaming(); }}>{playerWallMode === 'roaming' && roaming?.active ? roaming.phase === 'playing' ? '正在漫游' : '继续探索' : '开始漫游'}</button>
        {roamingAttention && <button onClick={() => { setSettingsInitialTab('sources'); setSettingsOpen(true); }}>音乐源</button>}
        {roaming?.active && <button aria-label="结束自动漫游" title="结束自动漫游" onClick={() => { onStopRoaming?.(); enterPlayer('queue'); }}><X size={15} /></button>}
      </div>}

      {sourceActivity && !(view === 'player' && roamingAttention) && <SourceCallout key={currentTrack?.id} onReplace={currentTrack?.playlistId?()=>{setManagerSection(currentTrack.playlistId!);setQueueOpen(false);setSearchOpen(false);}:undefined} activity={sourceActivity} title={currentTrack?.title} onRetry={onTogglePlay} onCancel={onCancelSourceRequest} onManage={() => { setSearchOpen(false); setQueueOpen(false); setSettingsInitialTab('sources'); setSettingsOpen(true); }} />}

      {playbackError && dismissedError!==errorKey && !sourceActivity && currentTrack && !searchOpen && !settingsOpen && !queueOpen && !managerSection && <div className="yz-playback-error" role="alert">
        <div><strong>播放失败</strong><span>{playbackError}</span></div>
        <div className="yz-playback-error-actions"><button onClick={onTogglePlay}>重试</button>{currentTrack.source === 'custom' && <button onClick={() => { setSettingsInitialTab('sources'); setSettingsOpen(true); }}>管理音乐源</button>}<button aria-label="关闭播放错误" onClick={()=>setDismissedError(errorKey)}><X size={16}/></button></div>
      </div>}

      <AnimatePresence>
        {searchOpen && <motion.div key="search" className={`yz-search-layer yz-search-layer--${view}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduceMotion ? 0 : .18 }}><SearchOverlay query={query} onQueryChange={setQuery} search={musicSearch} onPlayTrack={(track, queue) => { onPlayTrack(track, queue); enterPlayer('queue'); }} onShowResults={showSearchResults} onClose={() => setSearchOpen(false)} onOpenSources={() => { setSearchOpen(false); setSettingsInitialTab('sources'); setSettingsOpen(true); }} background={appearanceBackground} /></motion.div>}
        {catalog&&<CatalogDialog onClose={()=>setCatalog(undefined)}><CatalogBrowser initialKind={catalog.kind} initialName={catalog.name} tracks={[...tracks,...personal.liked,...personal.favorites,...personal.history.map(item=>item.track),...queue]} play={(tracks,index)=>{onPlayTrack(tracks[index],tracks);setCatalog(undefined);}}/></CatalogDialog>}
        {queueOpen && <motion.div className="yz-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setQueueOpen(false)}><Suspense fallback={null}><QueuePanel onPlayRoaming={roaming?.active?onPlayRoaming:undefined} personal={personal} tracks={tracks} playlists={playlists} queue={queue} currentTrack={currentTrack} onPlayTrack={onPlayTrack} onToggleSaved={(kind, track) => onToggleSaved?.(kind, track)} onAddToPlaylist={(id, track) => onAddToPersonalPlaylist?.(id, track)} onCreatePlaylist={(name, track) => onCreatePersonalPlaylist?.(name, track) ?? Promise.resolve(null)} onOpenManager={() => { setQueueOpen(false); setManagerSection('playlists'); }} onClose={() => setQueueOpen(false)} /></Suspense></motion.div>}
        {settingsOpen && <motion.div key="settings" className="yz-settings-layer" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}><Suspense fallback={null}><SettingsModal tracks={[...tracks,...personal.liked,...personal.favorites,...personal.history.map(item=>item.track),...queue]} initialTab={settingsInitialTab} homeStyle={homeStyle} onHomeStyleChange={changeHomeStyle} reduceMotion={reduceMotion} libraryBusy={libraryBusy} appearanceBackground={appearanceBackground} appearanceBusy={appearanceBusy} desktopLyricsVisible={desktopLyricsVisible} onToggleDesktopLyrics={onToggleDesktopLyrics ? toggleDesktopLyrics : undefined} onChooseBackground={onChooseBackground} onClearBackground={onClearBackground} onReduceMotionChange={setReduceMotion} onImportFolder={onImportFolder} onRefreshLibrary={onRefreshLibrary} onClose={() => { setSettingsOpen(false); setSettingsInitialTab('options'); }} /></Suspense></motion.div>}
      </AnimatePresence>
    </div>
  );
}
