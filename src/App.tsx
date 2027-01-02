import {clearBackgroundFraming} from './features/themes/backgroundFraming';
import {X} from 'lucide-react';
import {useLyricDisplay} from './core/listening';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ZenixShell } from './ui';
import { useBackgroundToneSync } from './features/themes/backgroundTone';
import ZenixIntro from './ui/ZenixIntro';
import type { BootStage } from './ui/ZenixIntro';
import { library, loadLyrics, parseLyrics, player } from './core';
import { activeLyricIndex } from './core/lyrics';
import { appBus } from './core/appBus';
import type { AppearanceState, LibrarySnapshot, LyricLine, PersonalState, PlayerState, Track } from './core';
import { resolveCustomTrack } from './core/sourcePlayback';
import { roaming } from './core/roaming';
import type { RoamingStatus } from './core/types';
import { ListeningTracker } from './core/listeningTracker';

const BOOT_SESSION_KEY = 'zenix.coldBoot.completed';
let coldBootCompleted = (() => {
  try { return sessionStorage.getItem(BOOT_SESSION_KEY) === '1'; } catch { return false; }
})();

export default function App() {
  const [introVisible, setIntroVisible] = useState(!coldBootCompleted);
  const [appearance, setAppearance] = useState<AppearanceState>({ completed: true, background: null });
  const [appearanceLoaded, setAppearanceLoaded] = useState(false);
  useBackgroundToneSync(appearance.background, appearanceLoaded);
  const [personalLoaded, setPersonalLoaded] = useState(!window.yzqxy?.personal);
  const [libraryLoaded, setLibraryLoaded] = useState(false);
  const [lyricsOverlayLoaded, setLyricsOverlayLoaded] = useState(!window.yzqxy?.desktopLyrics);
  const [cropOpen,setCropOpen] = useState(false);
  const [appearanceBusy, setAppearanceBusy] = useState(false);
  const finishIntro = useCallback(() => {
    coldBootCompleted = true;
    try { sessionStorage.setItem(BOOT_SESSION_KEY, '1'); } catch {}
    setIntroVisible(false);
  }, []);
  const [collection, setCollection] = useState<LibrarySnapshot>(library.snapshot);
  const [playback, setPlayback] = useState<PlayerState>(player.snapshot);
  const [personal, setPersonal] = useState<PersonalState>({ liked: [], favorites: [], history: [], playlists: [] });
  const [desktopLyricsVisible, setDesktopLyricsVisible] = useState(false);
  const [lyrics, setLyrics] = useState<LyricLine[]>([]);
  const [libraryBusy, setLibraryBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [roamingStatus, setRoamingStatus] = useState<RoamingStatus>(roaming.snapshot);
  const [playerViewRequestKey, setPlayerViewRequestKey] = useState(0);
  const [lyricDisplay]=useLyricDisplay(playback.track);
  const lastHistoryEvent = useRef('');
  const lyricsDelivery = useRef<{ lyrics: LyricLine[]; track: Track | undefined; offset:number } | null>(null);

  useEffect(() => {
    const bridge=window.yzqxy?.companion;if(!bridge)return;
    const tracker=new ListeningTracker((track,seconds,plays)=>bridge.invoke({operation:'statsRecord',track,seconds,plays}),undefined,error=>setNotice(error instanceof Error?error.message:'听歌统计保存失败'));
    const stop=player.subscribeLifecycle(event=>tracker.handle({...event,track:event.track?{...event.track,duration:event.track.duration||player.snapshot.duration}:undefined}));const timer=setInterval(()=>tracker.tick(),1000);
    return()=>{clearInterval(timer);stop();tracker.close();};
  },[]);

  const likedIds = useMemo(() => new Set(personal.liked.map(song => song.id)), [personal.liked]);
  useEffect(() => {
    const bridge = window.yzqxy?.companion;
    if (!bridge) return;
    let previous = '', cover: string | undefined;
    const {active:roamingActive, phase:roamingPhase} = roamingStatus;
    return player.subscribe(({track, playing, position, duration, volume, muted, shuffle, repeat}) => {
      const key = JSON.stringify([track?.id, track?.title, track?.artist, playing, Math.floor(position), duration, volume, muted, shuffle, repeat, roamingActive, roamingPhase]);
      if (key === previous && cover === track?.coverUrl) return;
      previous = key;
      cover = track?.coverUrl;
      void bridge.invoke({operation:'widgetUpdate', trackId:track?.id, title:track?.title,
        artist:track?.artist, coverUrl:cover, liked:!!track && likedIds.has(track.id),
        desktopLyricsVisible, playing, position, duration, volume:muted ? 0 : volume, shuffle, repeat, roamingActive, roamingPhase}).catch(()=>{});
    });
  }, [likedIds, desktopLyricsVisible, roamingStatus.active, roamingStatus.phase]);

  useEffect(()=>{const show=(event:Event)=>setNotice(String((event as CustomEvent).detail));window.addEventListener('zenix-audio-notice',show);return()=>window.removeEventListener('zenix-audio-notice',show);},[]);
  useEffect(()=>window.yzqxy?.desktop?.onCommand(({action,value})=>{
    if(action==='assistant-chat'){appBus.emit({type:'open-assistant-chat'});return;}
    if(action==='assistant'||action==='karaoke'){appBus.emit({type:'open-workbench',tab:action});return;}
    if(action==='seek')player.seek(value||0);else if(action==='volume'){
      if(player.snapshot.muted && value)player.setMuted(false);
      player.setVolume(value||0);
    }
    else if(action==='cycle-play-mode'){
      const {repeat,shuffle}=player.snapshot;
      player.setPlaybackMode(!shuffle && repeat==='one', shuffle ? 'off' : repeat==='all' ? 'one' : 'all');
    }
    else if(action==='toggle-roaming'){
      if(roaming.snapshot.active)roaming.stop();
      else void startRoaming();
    }
    else if(action==='volume-up')player.setVolume(player.snapshot.volume+.05);else if(action==='volume-down')player.setVolume(player.snapshot.volume-.05);
    else if(action==='search')appBus.emit({type:'open-search'});
    else if(action==='toggle-like' && player.snapshot.track) {
      void window.yzqxy?.personal.toggle('liked', player.snapshot.track)
        .catch(error => setNotice(error instanceof Error ? error.message : '喜欢状态保存失败'));
    }
    else if(action==='lyrics')toggleDesktopLyrics();
    else if(action==='play-pause')player.toggle();else if(action==='next')void player.next();else if(action==='previous')void player.previous();
  }),[]);
  useEffect(() => {
    const disconnect = roaming.connect();
    const unsubscribe = roaming.subscribe(setRoamingStatus);
    return () => { unsubscribe(); disconnect(); };
  }, []);
  useEffect(() => { roaming.setPersonal(personal); }, [personal]);
  const startRoaming = async () => {
    try { await roaming.start(); }
    catch (error) { setNotice(error instanceof Error ? error.message : '无法开始音乐漫游'); }
  };

  useEffect(() => {
    const bridge = window.yzqxy?.personal;
    if (!bridge) { setPersonalLoaded(true); return; }
    let active = true;
    void bridge.load().then(state => { if (active) setPersonal(state); })
      .catch(error => { if (active) setNotice(error instanceof Error ? error.message : '个人曲库读取失败'); })
      .finally(() => { if (active) setPersonalLoaded(true); });
    const unsubscribe = bridge.onChanged(state => { if (active) setPersonal(state); });
    return () => { active = false; unsubscribe(); };
  }, []);

  useEffect(() => {
    if (!playback.playing || !playback.track) { lastHistoryEvent.current = ''; return; }
    if (lastHistoryEvent.current === playback.track.id) return;
    lastHistoryEvent.current = playback.track.id;
    const bridge = window.yzqxy?.personal;
    if (bridge) void bridge.record(playback.track).then(setPersonal).catch(() => {});
  }, [playback.playing, playback.track?.id]);

  useEffect(() => {
    const bridge = window.yzqxy?.desktopLyrics;
    if (!bridge) return;
    let active = true;
    const unsubscribe = bridge.onVisibleChanged(visible => {
      if (!active) return;
      setDesktopLyricsVisible(visible);
      localStorage.setItem('zenix.desktopLyrics.enabled', visible ? '1' : '0');
    });
    void bridge.isVisible().then(async visible => {
      if (!active) return;
      if (!visible && localStorage.getItem('zenix.desktopLyrics.enabled') === '1') visible = await bridge.toggle();
      if (active) setDesktopLyricsVisible(visible);
    }).catch(() => {}).finally(() => { if (active) setLyricsOverlayLoaded(true); });
    return () => { active = false; unsubscribe(); };
  }, []);
  useEffect(() => {
    if (!desktopLyricsVisible) { lyricsDelivery.current = null; return; }
    const bridge = window.yzqxy?.desktopLyrics;
    if (!bridge) return;
    let lastKey = '';
    const sync = (forceFull = false) => {
      const snap = player.snapshot;
      const active = activeLyricIndex(lyrics, snap.position, lyricDisplay.offset);
      const full = forceFull || lyricsDelivery.current?.lyrics !== lyrics || lyricsDelivery.current?.track !== snap.track || lyricsDelivery.current?.offset !== lyricDisplay.offset;
      const key = `${snap.track?.id}|${snap.playing}|${active}|${Math.floor(snap.position)}|${Math.round(snap.duration)}`;
      if (!full && key === lastKey) return;
      lastKey = key;
      const previous = lyrics[active - 1];
      const current = lyrics[active];
      const following = lyrics[active + 1];
      lyricsDelivery.current = { lyrics, track: snap.track, offset: lyricDisplay.offset };
      void bridge.update({
        previous: previous?.text || '',
        line: current?.text || (lyrics.length ? '即将开始' : snap.track?.title || ''),
        next: following?.text || (lyrics.length ? '' : snap.track ? '暂无同步歌词' : ''),
        title: snap.track?.title || '',
        trackId: snap.track?.id || '',
        playing: snap.playing,
        position: snap.position,
        duration: snap.duration,
        ...(full ? { track: snap.track ?? null, lines: lyrics.map(line => ({ time: Math.max(0, line.time + lyricDisplay.offset), text: line.text })) } : {}),
      });
    };
    sync(true);
    return player.subscribeClock(() => sync(false));
  }, [desktopLyricsVisible, lyrics, playback.duration, playback.playing, playback.track?.id, playback.track?.title, lyricDisplay.offset]);

  const toggleDesktopLyrics = () => {
    const bridge = window.yzqxy?.desktopLyrics;
    if (!bridge) { setNotice('桌面歌词只在桌面版中可用'); return; }
    void bridge.toggle().then(visible => {
      setDesktopLyricsVisible(visible);
      localStorage.setItem('zenix.desktopLyrics.enabled', visible ? '1' : '0');
    }).catch(error => setNotice(error instanceof Error ? error.message : '桌面歌词无法打开'));
  };

  useEffect(() => {
    const bridge = window.yzqxy?.appearance;
    if (!bridge) { setAppearanceLoaded(true); return; }
    let active = true;
    void bridge.load().then(state => { if (active) setAppearance(state); })
      .catch(error => { if (active) setNotice(error instanceof Error ? error.message : '外观设置读取失败'); })
      .finally(() => { if (active) setAppearanceLoaded(true); });
    const unsubscribe = bridge.onChanged(state => { if (active) setAppearance(state); });
    return () => { active = false; unsubscribe(); };
  }, []);

  const chooseBackground = async () => {
    if (!window.yzqxy?.appearance || appearanceBusy) return;
    setAppearanceBusy(true);
    try {
      const state = await window.yzqxy.appearance.choose();
      if (!state) return;
      setAppearance(state);
      clearBackgroundFraming();
      setCropOpen(!!state.background);
    }
    catch (error) { setNotice(error instanceof Error ? error.message : '背景文件无法使用'); }
    finally { setAppearanceBusy(false); }
  };
  const clearBackground = async () => {
    if (!window.yzqxy?.appearance || appearanceBusy) return;
    setAppearanceBusy(true);
    try { setAppearance(await window.yzqxy.appearance.clear()); setCropOpen(false); clearBackgroundFraming(); }
    catch (error) { setNotice(error instanceof Error ? error.message : '背景移除失败'); }
    finally { setAppearanceBusy(false); }
  };

  useEffect(() => {
    player.setTrackResolver(async (track, failedAttempts, report, signal) => {
      if (track.source === 'online') throw new Error('旧在线来源已移除；请等待自定义源接入');
      if (track.source === 'custom') return resolveCustomTrack(track, failedAttempts, report, signal);
      return track;
    });
    const invalidatePreload = () => player.invalidatePreload();
    const unsubscribeSources = window.yzqxy?.sources.onChanged(invalidatePreload);
    window.addEventListener('zenix-playback-preferences', invalidatePreload);
    const unsubscribeLibrary = library.subscribe(setCollection);
    const unsubscribePlayer = player.subscribeMeta(setPlayback);
    const unsubscribeProgress = library.subscribeProgress(progress => setLibraryBusy(Boolean(progress)));
    let active = true;
    void library.init().then(snapshot => {
      if (active) player.restoreQueue(snapshot.tracks);
    }).catch(error => {
      if (active) setNotice(error instanceof Error ? error.message : '曲库读取失败');
    }).finally(() => {
      if (active) setLibraryLoaded(true);
    });
    return () => {
      player.setTrackResolver(undefined);
      active = false;
      unsubscribeLibrary();
      unsubscribeSources?.();
      window.removeEventListener('zenix-playback-preferences', invalidatePreload);
      unsubscribePlayer();
      unsubscribeProgress();
    };
  }, []);

  useEffect(() => {
    let active = true;
    setLyrics([]);
    if (playback.track) {
      const request = playback.track.source === 'online' ? Promise.resolve([])
        : playback.track.source === 'custom'
          ? window.yzqxy?.sources.lyrics(playback.track).then(raw => raw ? parseLyrics(raw) : []) ?? Promise.resolve([])
          : loadLyrics(playback.track);
      void request.then(lines => {
        if (active) setLyrics(lines);
      }).catch(() => {
        if (active) setLyrics([]);
      });
    }
    return () => { active = false; };
  }, [playback.track?.id]);

  const importFolder = async () => {
    setLibraryBusy(true);
    try { await library.importFolder(); }
    catch (error) { setNotice(error instanceof Error ? error.message : '导入失败'); }
    finally { setLibraryBusy(false); }
  };

  const addFiles = async () => {
    setLibraryBusy(true);
    try { await library.addFiles(); }
    catch (error) { setNotice(error instanceof Error ? error.message : '导入文件失败'); }
    finally { setLibraryBusy(false); }
  };

  const importPlaylist = async () => {
    setLibraryBusy(true);
    try { await library.importPlaylist(); }
    catch (error) { setNotice(error instanceof Error ? error.message : '导入歌单失败'); }
    finally { setLibraryBusy(false); }
  };

  const refreshLibrary = async () => {
    setLibraryBusy(true);
    try { await library.rescan(); }
    catch (error) { setNotice(error instanceof Error ? error.message : '刷新失败'); }
    finally { setLibraryBusy(false); }
  };

  const playTrack = async (track: Track, queue?: Track[]) => {
    try {
      await player.playTrack(track, queue);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '无法播放这首歌');
    }
  };

  const personalAction = async (action: () => Promise<PersonalState>) => {
    try { setPersonal(await action()); }
    catch (error) { setNotice(error instanceof Error ? error.message : '保存失败'); }
  };
  const toggleSaved = (kind: 'liked' | 'favorites', track: Track) => {
    const bridge = window.yzqxy?.personal;
    if (bridge) void personalAction(() => bridge.toggle(kind, track));
  };
  const createPersonalPlaylist = async (name: string, firstTrack?: Track): Promise<string | null> => {
    const bridge = window.yzqxy?.personal;
    if (!bridge) return null;
    try {
      const before = await bridge.load();
      const created = await bridge.createPlaylist(name, firstTrack);
      const playlist = created.playlists.find(item => !before.playlists.some(old => old.id === item.id));
      setPersonal(created);
      return playlist?.id || null;
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '创建歌单失败');
      return null;
    }
  };
  const addToPersonalPlaylist = (id: string, track: Track) => {
    const bridge = window.yzqxy?.personal;
    if (bridge) void personalAction(() => bridge.addToPlaylist(id, track));
  };
  const removePersonalTrack = (id: string, trackId: string) => {
    const bridge = window.yzqxy?.personal;
    if (bridge) void personalAction(() => bridge.removeFromPlaylist(id, trackId));
  };
  const removeSaved = (kind: 'liked' | 'favorites' | 'history', id: string) => {
    const bridge = window.yzqxy?.personal;
    if (bridge) void personalAction(() => bridge.removeSaved(kind, id));
  };
  const renamePersonalPlaylist = async (id: string, name: string): Promise<boolean> => {
    const bridge = window.yzqxy?.personal;
    if (!bridge) return false;
    try { setPersonal(await bridge.renamePlaylist(id, name)); return true; }
    catch (error) { setNotice(error instanceof Error ? error.message : '重命名失败'); return false; }
  };
  const deletePersonalPlaylist = async (id: string): Promise<boolean> => {
    const bridge = window.yzqxy?.personal;
    if (!bridge) return false;
    try { setPersonal(await bridge.deletePlaylist(id)); return true; }
    catch (error) { setNotice(error instanceof Error ? error.message : '删除歌单失败'); return false; }
  };

  const bootStages = useMemo<BootStage[]>(() => [
    { id: 'appearance', label: 'mounting theme & personal backdrop', done: appearanceLoaded },
    { id: 'personal', label: 'loading playlists, likes & listening history', done: personalLoaded },
    { id: 'library', label: 'scanning local library & restoring queue', done: libraryLoaded },
    { id: 'lyrics', label: 'arming desktop lyrics overlay & audio core', done: lyricsOverlayLoaded },
  ], [appearanceLoaded, personalLoaded, libraryLoaded, lyricsOverlayLoaded]);
  const bootReady = appearanceLoaded && personalLoaded && libraryLoaded && lyricsOverlayLoaded;

  return <>
    <ZenixShell
      appearanceBackground={introVisible ? null : appearance.background}
      interactionLocked={introVisible}
      appearanceBusy={appearanceBusy}
      cropOpen={cropOpen} onEditBackgroundCrop={() => setCropOpen(true)} onCloseBackgroundCrop={() => setCropOpen(false)}
      onChooseBackground={chooseBackground}
      onClearBackground={clearBackground}
      tracks={collection.tracks}
      personal={personal}
      desktopLyricsVisible={desktopLyricsVisible}
      onToggleDesktopLyrics={toggleDesktopLyrics}
      onToggleSaved={(kind, track) => toggleSaved(kind, track as Track)}
      onCreatePersonalPlaylist={(name, track) => createPersonalPlaylist(name, track as Track | undefined)}
      onAddToPersonalPlaylist={(id, track) => addToPersonalPlaylist(id, track as Track)}
      onRemovePersonalTrack={removePersonalTrack}
      onRemoveSaved={removeSaved}
      onRenamePersonalPlaylist={renamePersonalPlaylist}
      onDeletePersonalPlaylist={deletePersonalPlaylist}
      onSetQueue={(tracks, index) => { roaming.stop(true); player.setQueue(tracks as Track[], index); }}
      onRemoveFromQueue={index => player.removeFromQueue(index)}
      playlists={collection.playlists}
      playerViewRequestKey={playerViewRequestKey}
      roaming={roamingStatus}
      onStartRoaming={startRoaming}
      onStopRoaming={() => roaming.stop()}
      onPlayRoaming={track => { void roaming.playCandidate(track as Track); }}
      currentTrack={playback.track}
      playbackError={playback.error}
      sourceActivity={playback.sourceActivity}
      onCancelSourceRequest={() => player.pause()}
      playing={playback.playing}
      position={playback.position}
      duration={playback.duration}
      volume={playback.volume}
      muted={playback.muted}
      shuffle={playback.shuffle}
      repeat={playback.repeat}
      queue={playback.queue}
      queueIndex={playback.queueIndex}
      lyrics={lyrics}
      libraryBusy={libraryBusy}
      onPlayTrack={(track, queue) => { void playTrack(track as Track, queue as Track[] | undefined); }}
      onTogglePlay={() => player.toggle()}
      onPrevious={() => { void player.previous(); }}
      onNext={() => { void player.next(); }}
      onSeek={seconds => player.seek(seconds)}
      onVolumeChange={volume => player.setVolume(volume)}
      onToggleMute={() => player.toggleMute()}
      onToggleShuffle={() => player.setShuffle(!player.snapshot.shuffle)}
      onCycleRepeat={() => player.cycleRepeat()}
      onSetPlaybackMode={(shuffle, repeat) => player.setPlaybackMode(shuffle, repeat)}
      onSetRepeat={mode => player.setRepeat(mode)}
      onImportFolder={importFolder}
      onAddFiles={addFiles}
      onImportPlaylist={importPlaylist}
      onRefreshLibrary={refreshLibrary}
      onMinimize={window.yzqxy ? () => { void window.yzqxy?.window.minimize(); } : undefined}
      onMaximize={window.yzqxy ? () => { void window.yzqxy?.window.toggleFullscreen(); } : undefined}
      onClose={window.yzqxy ? () => { void window.yzqxy?.window.close(); } : undefined}
      onReplayIntro={() => setIntroVisible(true)}
    />
    {notice && <div className="yz-runtime-notice" role="alert"><span>{notice}</span><button type="button" aria-label="关闭提示" onClick={() => setNotice('')}><X size={18}/></button></div>}
    {introVisible && <ZenixIntro platform="desktop" ready={bootReady} stages={bootStages} onFinish={finishIntro} />}
  </>;
}
