import {useLayoutEffect, useRef, useState} from 'react';
import {motion} from 'framer-motion';
import {
  Captions, Check, ChevronDown, ChevronUp, CircleHelp, Compass, Disc3, Download,
  FolderOpen, Heart, History, House, ImagePlus, Layers, ListMusic, ListPlus, LoaderCircle, Mic2,
  MonitorSmartphone, Music2, Palette, Pause, Play, RotateCcw, Search, Settings,
  SkipBack, SkipForward, Sparkles, Star, Swords, Upload, type LucideIcon,
} from 'lucide-react';
import {trackCoverUrl} from '../core/trackCover';
import {recordFeatureUsage, useFeatureUsageOrder} from '../core/usageFrequency';
import {usePlaybackPosition} from '../core/usePlaybackClock';
import {TONE_PRESETS, useBackgroundTone} from '../features/themes/backgroundTone';
import RadialPlayModeButton from './RadialPlayModeButton';
import CoverArt from './CoverArt';
import {useDesktopLayoutMode, writeDesktopLayoutMode} from './desktopLayoutMode';
import {formatTime} from './formatTime';
import type {ZenixShellProps} from './types';
import {useDialogFocus} from './useDialogFocus';
import './DynamicIslandHub.css';

type HubProps = {
  loadingHidden?: boolean;
  onRecallLoading?: () => void;
  shell: ZenixShellProps;
  expanded: boolean;
  reduced: boolean;
  hasWorkspace: boolean;
  proximity?: boolean;
  revealed?: boolean;
  overlayOnly?: boolean;
  activeDestination?: string;
  karaokeMode?: 'solo' | 'lan';
  contextLabel?: string;
  onHoverChange?: (hovered: boolean) => void;
  onExpand(value: boolean): void;
  onHome(): void;
  onSearch(): void;
  onSpace(): void;
  onQueue(): void;
  onTour(): void;
  onRoaming(): void;
  onSettings(sources?: boolean): void;
  onLibrary(): void;
  onCollection(id: string, create?: boolean): void;
  onTool(id: string, mode?: 'solo' | 'lan'): void;
};

function Action({label, title, icon: Icon, onClick, pressed, primary, disabled, expanded}: {
  label: string; title?: string; icon: LucideIcon; onClick?: () => void; pressed?: boolean; primary?: boolean; disabled?: boolean; expanded?: boolean;
}) {
  return <button type="button" className={primary ? 'island-icon island-primary' : Icon === LoaderCircle ? 'island-icon island-recall' : 'island-icon'}
    title={title ?? label} aria-label={label} aria-expanded={expanded} aria-pressed={pressed} disabled={disabled || !onClick}
    onClick={event => { event.stopPropagation(); onClick?.(); }}>
    <Icon size={primary ? 21 : 17} fill={primary || pressed ? 'currentColor' : 'none'}/>
  </button>;
}

// Only this leaf subscribes to the playback clock.
function Progress({position, duration, onSeek}: Pick<ZenixShellProps, 'position' | 'duration' | 'onSeek'>) {
  const elapsed = usePlaybackPosition(position);
  const time = (seconds: number) => formatTime(seconds).padStart(5, '0');
  return <div className="island-progress">
    <input type="range" aria-label="播放进度" min={0} max={duration} step={0.1}
      disabled={!duration} value={Math.min(duration, elapsed)} onChange={event => onSeek(event.target.valueAsNumber)}/>
    <span>{time(elapsed)} / {time(duration)}</span>
  </div>;
}

function playback(shell: ZenixShellProps) {
  const {currentTrack, tracks, personal, onTogglePlay, onPlayTrack} = shell;
  const song = currentTrack ?? personal?.history[0]?.track ?? tracks[0];
  const toggle = currentTrack ? onTogglePlay : song
    ? () => onPlayTrack(song, personal?.history.length ? personal.history.map(entry => entry.track) : tracks)
    : undefined;
  return {song, toggle, playing: !!currentTrack && shell.playing};
}

function PlaybackPanel({shell, loadingHidden, onRecallLoading, onSearch, onSettings, onQueue, onSpace, reduced}: HubProps) {
  const {song, toggle, playing} = playback(shell);
  const {personal, currentTrack, onToggleSaved} = shell;
  if (!song) return <div className="island-grid island-cold">
    <button onClick={shell.onImportFolder}><FolderOpen/>导入本地音乐</button>
    <button onClick={() => onSettings(true)}><Layers/>添加音乐源</button>
    <button onClick={onSearch}><Search/>搜索音乐</button>
  </div>;
  const recent = personal?.history.slice(0, 3) ?? [];
  return <>
    <div className="island-now">
      <button type="button" className="island-cover-btn" title="进入音乐空间" aria-label="点击封面进入音乐空间"
        onClick={event => { event.stopPropagation(); onSpace(); }}>
        <CoverArt title={song.title} coverUrl={trackCoverUrl(song)}/>
      </button>
      <div>
        <h2 title={song.title}>{song.title}</h2>
        <p title={song.artist}>{song.artist}</p>
        {currentTrack ? <Progress position={shell.position} duration={shell.duration || song.duration} onSeek={shell.onSeek}/>
          : <small>准备播放 · {formatTime(song.duration)}</small>}
        <div className="island-actions">
          <Action label="上一首" icon={SkipBack} onClick={shell.onPrevious} disabled={!currentTrack}/>
          <Action primary label={playing ? '暂停' : '播放'} icon={playing ? Pause : Play} onClick={toggle}/>
          <Action label="下一首" icon={SkipForward} onClick={shell.onNext} disabled={!currentTrack}/>
          <span className="island-spacer"/>
          {loadingHidden && <Action label="召回加载进度并回归当前歌曲" icon={LoaderCircle} onClick={onRecallLoading}/>}
          <Action label="喜欢" icon={Heart} pressed={!!personal?.liked.some(item => item.id === song.id)}
            disabled={!onToggleSaved} onClick={() => onToggleSaved?.('liked', song)}/>
          <Action label="收藏" icon={Star} pressed={!!personal?.favorites.some(item => item.id === song.id)}
            disabled={!onToggleSaved} onClick={() => onToggleSaved?.('favorites', song)}/>
          <Action label="桌面歌词" icon={Captions} pressed={!!shell.desktopLyricsVisible} onClick={shell.onToggleDesktopLyrics}/>
          <Action label="播放队列" icon={ListMusic} onClick={onQueue}/>
          <RadialPlayModeButton variant="desktop" reduced={reduced}
            shuffle={!!shell.shuffle} repeat={shell.repeat ?? 'off'}
            disabled={!shell.onSetPlaybackMode}
            onSelectMode={next => shell.onSetPlaybackMode?.(next.shuffle, next.repeat)}/>
        </div>
      </div>
    </div>
    {!!recent.length && <>
      <h3>快速续听</h3>
      <div className="island-row">
        {recent.map(({track}) => <button key={track.id} title={track.title}
          onClick={() => shell.onPlayTrack(track, personal?.history.map(entry => entry.track))}>
          <CoverArt title={track.title} coverUrl={trackCoverUrl(track)}/><span>{track.title}</span>
        </button>)}
      </div>
    </>}
  </>;
}

function LibraryPanel({shell, activeDestination, onSpace, onRoaming, onLibrary, onCollection}: HubProps) {
  const playlists = shell.personal?.playlists.slice(0, 6);
  return <>
    <div className="island-grid">
      <button data-current={activeDestination === 'space' || undefined} onClick={onSpace}><Disc3/>音乐空间</button>
      <button data-current={activeDestination === 'roaming' || undefined} onClick={onRoaming}><Compass/>音乐漫游</button>
      <button data-current={activeDestination === 'liked' || undefined} onClick={() => onCollection('liked')}><Heart/>喜欢与收藏</button>
      <button data-current={activeDestination === 'playlists' || undefined} onClick={() => onCollection('playlists')}><ListMusic/>我的歌单</button>
      <button data-current={activeDestination === 'history' || undefined} onClick={() => onCollection('history')}><History/>听歌历史</button>
      <button data-current={activeDestination === 'library' || undefined} onClick={onLibrary}><FolderOpen/>本地曲库</button>
    </div>
    <div className="island-actions island-lists">
      <h3>歌单</h3><span className="island-spacer"/>
      <button onClick={() => onCollection('playlists', true)}><ListPlus size={16}/>新建歌单</button>
      <button disabled={!shell.onImportPlaylist} onClick={shell.onImportPlaylist}><Upload size={16}/>导入歌单</button>
    </div>
    {!!playlists?.length && <div className="island-row island-playlists">
      {playlists.map(list => <button key={list.id} data-current={activeDestination === list.id || undefined} onClick={() => onCollection(list.id)} title={list.name}>
        <CoverArt title={list.name} coverUrl={trackCoverUrl(list.tracks[0])}/><span>{list.name}</span>
      </button>)}
    </div>}
  </>;
}

const tools = [
  {id:'solo', label:'个人练唱', icon:Mic2}, {id:'lan', label:'歌曲 PK', icon:Swords},
  {id:'assistant', label:'音乐助手', icon:Sparkles}, {id:'tasks', label:'缓存与任务', icon:Download},
  {id:'connections', label:'设备协作', icon:MonitorSmartphone}, {id:'sources', label:'音乐源管理', icon:Layers},
  {id:'settings', label:'系统设置', icon:Settings},
] as const;

function ToolsPanel({onTool, onSettings, activeDestination, karaokeMode}: HubProps) {
  const ordered = useFeatureUsageOrder(tools);
  const currentTool = activeDestination === 'karaoke' ? karaokeMode ?? 'solo' : activeDestination;
  return <div className="island-grid island-tools">
    {ordered.map(({id, label, icon: Icon}) => <button key={id} data-current={currentTool === id || undefined} onClick={() => {
      recordFeatureUsage(id);
      if (id === 'sources' || id === 'settings') onSettings(id === 'sources');
      else if (id === 'solo' || id === 'lan') onTool('karaoke', id);
      else onTool(id);
    }}><Icon/>{label}</button>)}
  </div>;
}

function CanvasPanel({shell}: HubProps) {
  const layout = useDesktopLayoutMode();
  const {settings, update} = useBackgroundTone();
  const {appearanceBusy, onChooseBackground, onClearBackground} = shell;
  return <div className="island-canvas">
    <strong>画布背景</strong>
    <div>
      <button disabled={appearanceBusy || !onChooseBackground} onClick={onChooseBackground}><ImagePlus size={16}/>更换图片或视频</button>
      {shell.appearanceBackground && shell.onEditBackgroundCrop &&
        <button disabled={appearanceBusy} onClick={shell.onEditBackgroundCrop}>调整画面构图</button>}
      <button disabled={appearanceBusy || !shell.appearanceBackground || !onClearBackground} onClick={onClearBackground}><RotateCcw size={16}/>恢复默认背景</button>
    </div>
    <strong>通透度</strong>
    <div>{([['balanced','均衡'],['clear','通透'],['pure','极净']] as const).map(([clarity,label]) =>
      <button key={clarity} aria-pressed={settings.clarity === clarity} onClick={() => update({clarity})}>{label}</button>)}</div>
    <strong>主题取色</strong>
    <div>{([['auto','跟随背景'],['mono','极简黑白'],['custom','自选色彩']] as const).map(([mode,label]) =>
      <button key={mode} aria-pressed={settings.mode === mode} onClick={() => update({mode})}>{label}</button>)}</div>
    {settings.mode === 'custom' && <div className="island-swatches">{TONE_PRESETS.map(({id,label,color}) =>
      <button key={id} aria-label={label} title={label} aria-pressed={settings.customColor === color}
        style={{backgroundColor:color}} onClick={() => update({customColor:color})}>{settings.customColor === color && <Check size={17}/>}</button>)}</div>}
    <strong>桌面首页</strong>
    <div>
      <button aria-pressed={layout === 'island'} onClick={() => writeDesktopLayoutMode('island')}>{layout === 'island' && <Check size={16}/>}灵动岛画布（推荐）</button>
      <button aria-pressed={layout === 'classic'} onClick={() => writeDesktopLayoutMode('classic')}>{layout === 'classic' && <Check size={16}/>}经典侧边栏</button>
    </div>
  </div>;
}

const tabs = [
  {name:'播放', icon:Music2, Panel:PlaybackPanel}, {name:'曲库', icon:ListMusic, Panel:LibraryPanel},
  {name:'工具', icon:Layers, Panel:ToolsPanel}, {name:'画布', icon:Palette, Panel:CanvasPanel},
];

function Expanded(props: HubProps) {
  const [tab, select] = useState(props.proximity || props.overlayOnly ? 1 : 0);
  const close = () => props.onExpand(false);
  const panel = useDialogFocus<HTMLDivElement>(true, close);
  const {Panel} = tabs[tab];
  return <div className="island-expanded" ref={panel} tabIndex={-1} role="region" aria-label="灵动岛中枢">
    <div className="island-toolbar">
      <div role="tablist" aria-label="灵动岛功能" onKeyDown={event => {
        const next = {ArrowRight:tab+1, ArrowLeft:tab-1, Home:0, End:tabs.length-1}[event.key];
        if (next == null) return;
        event.preventDefault();
        const index = (next + tabs.length) % tabs.length;
        select(index);
        event.currentTarget.querySelectorAll('button')[index]?.focus();
      }}>
        {tabs.map(({name,icon: Icon}, i) => <button key={name} role="tab" id={'island-tab-'+i}
          aria-selected={i === tab} tabIndex={i === tab ? 0 : -1} aria-controls="island-panel"
          onClick={() => select(i)}><Icon size={16}/>{name}</button>)}
      </div>
      <div className="island-actions">
        {(props.hasWorkspace || props.proximity || props.overlayOnly) && <Action label="返回画布" icon={House} onClick={props.onHome}/>}
        <Action label="搜索 (Ctrl K)" icon={Search} onClick={props.onSearch}/>
        <Action label="新手教程" icon={CircleHelp} onClick={props.onTour}/>
        <Action label="系统设置" icon={Settings} onClick={() => props.onSettings()}/>
        <Action expanded label="收起 (Esc)" icon={ChevronUp} onClick={close}/>
      </div>
    </div>
    <div role="tabpanel" id="island-panel" aria-labelledby={'island-tab-'+tab}><Panel {...props}/></div>
  </div>;
}

export default function DynamicIslandHub(props: HubProps) {
  const {shell, expanded, reduced, loadingHidden, onRecallLoading, hasWorkspace, onExpand, onHome, onSearch} = props;
  const {currentTrack} = shell;
  const {playing, toggle} = playback(shell);
  const trigger = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    if (!expanded && wasOpen.current && !props.proximity) trigger.current?.focus({preventScroll:true});
    wasOpen.current = expanded;
  }, [expanded]);
  if (props.overlayOnly && !expanded) return null;
  const hidden = props.proximity && !props.revealed && !expanded;
  const noMotion = reduced || document.documentElement.matches('[data-appearance-motion=reduced],[data-ui-motion=reduced]');
  return <>
    {hidden && <div className="zenix-island-proximity-hint" aria-hidden="true"/>}
    {expanded && <div className="zenix-island-backdrop" aria-hidden="true" onClick={() => onExpand(false)}/>}
    <div className="zenix-dynamic-island-anchor" data-expanded={expanded} data-reduced={noMotion}
      data-proximity={props.proximity} data-revealed={!hidden} data-overlay-only={props.overlayOnly}
      onPointerEnter={event => { if (!event.buttons) props.onHoverChange?.(true); }}
      onPointerLeave={event => {
        if (!event.currentTarget.querySelector(':focus-visible')) props.onHoverChange?.(false);
      }}
      onFocusCapture={() => props.onHoverChange?.(true)}
      onBlurCapture={event => {
        if (!event.currentTarget.contains(event.relatedTarget) && !event.currentTarget.matches(':hover')) props.onHoverChange?.(false);
      }}>
      <motion.div id="island-hub" className="zenix-dynamic-island" inert={hidden || undefined} aria-hidden={hidden || undefined}
        data-proximity={props.proximity} data-revealed={!hidden} layout={noMotion || props.proximity ? false : 'size'}
        style={{borderRadius:expanded ? 26 : 21}}
        transition={noMotion ? {duration:0} : {type:'spring', stiffness:380, damping:32}}>
        {expanded ? <Expanded {...props}/> : props.proximity ?
          <div className="island-pill island-pill--proximity" data-playing={playing}>
            <Action label="返回画布" title="返回桌面画布" icon={House} onClick={onHome}/>
            <button type="button" className="island-search-trigger" aria-label="搜索音乐" title="搜索音乐 (Ctrl K)" onClick={onSearch}>
              <Search size={15}/><span>搜索音乐</span><kbd>Ctrl K</kbd>
            </button>
            <button type="button" className="island-title island-jump-trigger" ref={trigger}
              aria-label="展开模式与歌单切换" aria-expanded={expanded} onClick={() => onExpand(true)}>
              {currentTrack ? <CoverArt title={currentTrack.title} coverUrl={trackCoverUrl(currentTrack)}/> : <i/>}
              <span>{props.contextLabel || '切换模式'}</span><ChevronDown size={15}/>
            </button>
            {loadingHidden && <Action label="召回加载进度并回归当前歌曲" icon={LoaderCircle} onClick={onRecallLoading}/>}
            <Action label={playing ? '暂停' : '播放'} icon={playing ? Pause : Play} onClick={toggle ?? (() => onExpand(true))}/>
          </div> : <div className="island-pill" data-playing={playing}>
          {hasWorkspace && <Action label="返回画布" icon={House} onClick={onHome}/>}
          <button className="island-title" ref={trigger} onClick={() => onExpand(true)}
            aria-label="展开灵动岛" aria-expanded={expanded} title={currentTrack?.title || '展开灵动岛'}>
            {currentTrack ? <CoverArt title={currentTrack.title} coverUrl={trackCoverUrl(currentTrack)}/> : <i/>}
            <span>{currentTrack?.title || 'Zenix · 探索功能岛'}</span>
            {playing && !loadingHidden && <span className="island-meter" aria-hidden="true"><i/><i/><i/><i/></span>}
          </button>
          {loadingHidden && <Action label="召回加载进度并回归当前歌曲" icon={LoaderCircle} onClick={onRecallLoading}/>}
          <Action label={playing ? '暂停' : '播放'} icon={playing ? Pause : Play} onClick={toggle ?? (() => onExpand(true))}/>
          <Action label="搜索音乐" icon={Search} onClick={onSearch}/>
          <Action expanded={false} label="展开功能" icon={ChevronDown} onClick={() => onExpand(true)}/>
        </div>}
      </motion.div>
    </div>
  </>;
}
