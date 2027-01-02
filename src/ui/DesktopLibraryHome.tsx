import HomeGlassWidgets from '../features/homeWidgets/HomeGlassWidgets';
import {RhythmMedalsShelf} from '../features/pureLyrics/RhythmMedalsShelf';
import {ArrowRight, ChevronRight, Compass, Download, FolderOpen, Heart, History, Home, Layers, ListMusic, Mic2, MonitorSmartphone, Pause, Play, Plus, Search, Swords, Upload, Settings2, Sparkles} from 'lucide-react';
import {recordFeatureUsage, useFeatureUsageOrder} from '../core/usageFrequency';
import type {PersonalState} from '../core/types';
import {trackCoverUrl} from '../core/trackCover';
import CoverArt from './CoverArt';
import type {TrackView} from './types';
import {motion, useReducedMotion} from 'framer-motion';
import BlogTurntable from './BlogTurntable';
import {StyleButton} from '../features/themes/ApplicationStyleSettings';
import './BentoHome.css';

type NavProps = {
  active: string;
  reducedMotion?: boolean;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  onHome(): void;
  onSearch?: () => void;
  onSpace(): void;
  onRoaming?: () => void;
  onCollection(id: string): void;
  onLibrary(): void;
  onTool(id: string): void;
  onSettings(): void;
};

function SidebarToggleIcon({collapsed}: {collapsed?: boolean}) {
  return <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <rect x="2.25" y="3.25" width="15.5" height="13.5" rx="3.25" stroke="currentColor" strokeWidth="1.6"/>
    <rect x="2.75" y="3.75" width={collapsed ? '4.2' : '5.4'} height="12.5" rx="2.2" fill="currentColor" fillOpacity={collapsed ? 0.38 : 0.9}/>
    <line x1={collapsed ? '7.2' : '8.2'} y1="3.5" x2={collapsed ? '7.2' : '8.2'} y2="16.5" stroke="currentColor" strokeWidth="1.5"/>
  </svg>;
}

export function DesktopLibraryNavigation({active, reducedMotion, collapsed, onToggleCollapsed, onHome, onSearch, onSpace, onRoaming, onCollection, onLibrary, onTool, onSettings}: NavProps) {
  const reduced = useReducedMotion();
  const item = (id: string, label: string, Icon: typeof Home, action: () => void) => (
    <button key={id} type="button" data-destination={id} aria-current={active === id ? 'page' : undefined} title={label} onClick={action}>
      {active === id && <motion.span className="zenix-nav-active-surface" layoutId="desktop-navigation-selection" transition={{duration:reduced||reducedMotion?0:.18}} aria-hidden="true"/>}
      <Icon size={19} aria-hidden="true"/><span>{label}</span>
    </button>
  );

  return <nav className="zenix-desktop-nav" data-collapsed={collapsed ? 'true' : undefined} aria-label="桌面主导航">
    <div className="zenix-desktop-nav-head">
      <button type="button" className="zenix-desktop-brand" onClick={onHome} aria-label="Zenix 首页">Zenix</button>
      {onToggleCollapsed && (
        <button
          type="button"
          className="zenix-desktop-nav-toggle"
          aria-label={collapsed ? '展开侧边栏' : '收起侧边栏'}
          aria-expanded={!collapsed}
          title={collapsed ? '展开侧边栏' : '收起侧边栏'}
          onClick={onToggleCollapsed}
        >
          <SidebarToggleIcon collapsed={collapsed}/>
        </button>
      )}
    </div>
    <div className="zenix-desktop-nav-scroll">
      <div className="zenix-desktop-nav-group">
        {item('home', '首页', Home, onHome)}
        {onSearch && item('search', '搜索', Search, onSearch)}
        {item('space', '音乐空间', Layers, onSpace)}
        {onRoaming && item('roaming', '音乐漫游', Compass, onRoaming)}
      </div>
      <div className="zenix-desktop-nav-group" role="group" aria-label="我的资料">
        <span className="zenix-desktop-nav-label" aria-hidden="true">我的资料</span>
        {item('liked', '喜欢与收藏', Heart, () => onCollection('liked'))}
        {item('playlists', '我的歌单', ListMusic, () => onCollection('playlists'))}
        {item('history', '听歌历史', History, () => onCollection('history'))}
        {item('library', '本地曲库', FolderOpen, onLibrary)}
      </div>
      <div className="zenix-desktop-nav-group" role="group" aria-label="工具">
        <span className="zenix-desktop-nav-label" aria-hidden="true">工具</span>
        {item('karaoke', 'K 歌', Mic2, () => onTool('karaoke'))}
        {item('tasks', '缓存与任务', Download, () => onTool('tasks'))}
        {item('connections', '设备协作', MonitorSmartphone, () => onTool('connections'))}
        {item('assistant', '音乐助手', Sparkles, () => onTool('assistant'))}
      </div>
    </div>
    <div className="zenix-desktop-nav-group zenix-desktop-nav-settings">{item('settings', '设置', Settings2, onSettings)}</div>
  </nav>;
}

export type HomeProps = {
  onLibrary(): void;
  personal: PersonalState;
  currentTrack?: TrackView | null;
  playing: boolean;
  localTracks: TrackView[];
  sourceCount: number;
  onSearch(): void;
  onOpenCollection(id: string): void;
  onPlay(track: TrackView, queue: TrackView[]): void;
  onTogglePlay(): void;
  onSpace(): void;
  onTool(id: string, mode?: 'solo' | 'lan'): void;
  onOpenSources(): void;
  onImportFolder(): void | Promise<void>;
  onCreatePlaylist(): void;
  onImportPlaylist?: () => void | Promise<void>;
  onOpenAssistant(): void;
  onRoaming?: () => void;
};

const tools = [
  {id:'roaming', name:'音乐漫游', icon:Compass},
  {id:'sources', name:'音乐源', icon:Layers},
  {id:'solo', name:'个人练唱', icon:Mic2},
  {id:'lan', name:'歌曲 PK', icon:Swords},
  {id:'connections', name:'设备协作', icon:MonitorSmartphone},
  {id:'tasks', name:'缓存离线', icon:Download},
] as const;

export default function DesktopLibraryHome(props: HomeProps) {
  const {personal, currentTrack, playing = false, localTracks = [], sourceCount = 0, onSearch, onPlay, onTogglePlay,
    onSpace, onTool, onOpenSources, onOpenAssistant, onRoaming} = props;
  const reduced = useReducedMotion();
  const ordered = useFeatureUsageOrder(tools);
  const history = personal.history.map(item => item.track);
  const song = currentTrack ?? history[0] ?? localTracks[0];
  const pause = currentTrack && playing;
  const recent = [...new Map(history.filter(item => item.id !== song?.id).map(item => [item.id, item])).values()].slice(0, 3);
  const openTool = (id: typeof tools[number]['id']) => {
    recordFeatureUsage(id);
    if (id === 'roaming') return sourceCount ? onRoaming?.() : onOpenSources();
    if (id === 'sources') return onOpenSources();
    if (id === 'solo' || id === 'lan') return onTool('karaoke', id);
    onTool(id);
  };
  const actions = <>
    <button type="button" className="zx-action" onClick={() => void props.onImportFolder()}><FolderOpen size={16}/>导入本地音乐</button>
    <button type="button" className="zx-action" onClick={() => openTool('sources')}><Plus size={16}/>添加音乐源</button>
    <button type="button" className="zx-action" onClick={onSearch}><Search size={16}/>搜索音乐</button>
  </>;
  return <main className="zenix-desktop-home" aria-label="首页内容">
    <header className="zx-home-heading">
      <div><h1>立即聆听</h1><p>{localTracks.length || sourceCount || song
        ? `本地 ${localTracks.length} 首 · 喜欢 ${personal.liked.length} 首 · 音源 ${sourceCount} 个`
        : '导入本地音乐或添加音源即可开始'}</p></div>
      <StyleButton/>
    </header>
    <div className="zx-home-grid">
      <section className="bento-card card--ns zx-home-hero">
        <div className="zx-home-copy">
          {song ? <>
            <div className="zx-resume-song">
              <CoverArt title={song.title} coverUrl={trackCoverUrl(song)}/>
              <div>
                <small>{pause ? '正在播放' : currentTrack || history.length ? '继续播放' : '本地音乐'}</small>
                <h2 title={song.title}>{song.title}</h2>
                <p title={song.artist}>{song.artist || '未知歌手'}</p>
              </div>
            </div>
            <div className="zx-listen-actions">
              <button type="button" className="zx-action is-primary" onClick={() => currentTrack ? onTogglePlay() : onPlay(song, history.length ? history : localTracks)}>
                {pause ? <Pause size={16}/> : <Play size={16}/>}{pause ? '暂停' : currentTrack || history.length ? '继续播放' : '播放'}
              </button>
              <button type="button" className="zx-action" onClick={currentTrack || history.length ? onSpace : props.onLibrary}>{currentTrack || history.length ? '进入音乐空间' : '查看本地曲库'}<ArrowRight size={16}/></button>
            </div>
            {recent.length > 0 && <div className="zx-quick-listen" aria-label="快速续听">
              {recent.map(item => <button key={item.id} type="button" title={item.title} onClick={() => onPlay(item, history)}><Play size={12}/><span>{item.title}</span></button>)}
            </div>}
          </> : <>
            <h2>{sourceCount ? '搜索音乐' : '开始听第一首歌'}</h2>
            <p>{sourceCount ? '输入歌名或歌手，搜索已启用的音乐源。' : '从电脑选择音乐文件夹，或添加音乐源后在线搜索。'}</p>
            <div className="zx-listen-actions">{sourceCount
              ? <button type="button" className="zx-action is-primary" onClick={onSearch}><Search size={16}/>搜索音乐</button>
              : actions}</div>
          </>}
        </div>
        <div className="zx-home-character" aria-label="首页旋转人物">
          <BlogTurntable reduced={Boolean(reduced)}/>
          <button type="button" className="zx-action" onClick={onOpenAssistant}><Sparkles size={15}/>让星音找歌</button>
        </div>
      </section>
      <HomeGlassWidgets variant="desktop-home" personal={personal} currentTrack={currentTrack} tracks={localTracks} playing={playing} onTogglePlay={onTogglePlay} onPlay={song=>onPlay(song,[song])}/>
      <RhythmMedalsShelf variant="desktop-home" tracks={()=>[...localTracks,...history,...personal.liked,...personal.favorites,...personal.playlists.flatMap(list=>list.tracks)]} onPlay={song=>onPlay(song,[song])}/>
      <div className="zx-home-collections"><DesktopLibraryCollections {...props} actions={actions}/></div>
      <section className="bento-card card--ns zx-home-tools">
        <h2>常用功能</h2>
        <div>{ordered.map(tool => (tool.id !== 'roaming' || onRoaming) &&
          <button type="button" key={tool.id} data-home-tool={tool.id} onClick={() => openTool(tool.id)}><tool.icon size={18}/>{tool.name}</button>)}</div>
      </section>
    </div>
  </main>;
}

export function DesktopLibraryCollections({personal, onOpenCollection, onPlay, onCreatePlaylist, onImportPlaylist, actions}: HomeProps & {actions: React.ReactNode}) {
  const recent = personal.history.slice(0, 4);
  const playlists = personal.playlists.slice(0, 4);

  return <>
    <section className="zenix-desktop-section" aria-labelledby="zenix-desktop-recent">
      <header><h2 id="zenix-desktop-recent">最近播放</h2>{recent.length > 0 && <button type="button" aria-label="查看听歌历史" onClick={() => onOpenCollection('history')}><ChevronRight size={20}/></button>}</header>
      {recent.length > 0 ? <div className="zenix-desktop-recent">{recent.map(({id, track}) => (
        <button key={id} type="button" className="zenix-desktop-track" aria-label={`播放 ${track.title}`} onClick={() => onPlay(track, personal.history.map(entry => entry.track))}>
          <CoverArt title={track.title} coverUrl={trackCoverUrl(track)}/>
          <span className="zenix-desktop-track-caption"><span><strong title={track.title}>{track.title}</strong><small>{track.artist || '未知歌手'}</small></span><Play size={17} aria-hidden="true"/></span>
        </button>
      ))}</div> : <div className="zenix-desktop-empty">{actions}</div>}
    </section>

    <section className="zenix-desktop-section" aria-labelledby="zenix-desktop-playlists">
      <header><h2 id="zenix-desktop-playlists">我的歌单</h2><button type="button" aria-label="管理我的歌单" onClick={() => onOpenCollection('playlists')}><ChevronRight size={20}/></button></header>
      {playlists.length > 0 ? <ul className="zenix-desktop-playlists">{playlists.map(list => (
        <li key={list.id}>
          <button type="button" className="zenix-desktop-playlist-open" onClick={() => onOpenCollection(list.id)}>
            <CoverArt title={list.name} coverUrl={trackCoverUrl(list.tracks[0])}/><strong title={list.name}>{list.name}</strong><small>{list.tracks.length} 首</small>
          </button>
          <button type="button" className="zenix-desktop-playlist-play" disabled={!list.tracks.length} aria-label={`播放歌单 ${list.name}`} onClick={() => {
            const queue = list.tracks.map(track => ({...track, playlistId: list.id}));
            if (queue.length) onPlay(queue[0], queue);
          }}><Play size={17}/></button>
        </li>
      ))}</ul> : <div className="zenix-desktop-empty"><button type="button" onClick={onCreatePlaylist}><Plus size={16}/>新建歌单</button>
        {onImportPlaylist && <button type="button" onClick={() => void onImportPlaylist()}><Upload size={16}/>导入歌单</button>}</div>}
    </section>
  </>;
}
