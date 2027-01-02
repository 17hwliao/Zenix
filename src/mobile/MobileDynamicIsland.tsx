import { useLayoutEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Captions, Check, ChevronDown, ChevronUp, CircleHelp, Compass, Disc3, Download,
  FolderOpen, Heart, History, House, ImagePlus, Layers, ListMusic, ListPlus, LoaderCircle, Lock,
  Maximize2, Mic2, MonitorSmartphone, Music2, Palette, Pause, Play, RotateCcw,
  Search, Settings2, SkipBack, SkipForward, Sparkles, Star, Swords, Unlock,
  type LucideIcon,
} from 'lucide-react';
import RadialPlayModeButton from '../ui/RadialPlayModeButton';
import type { RepeatMode, Track } from '../core/types';
import { recordFeatureUsage, useFeatureUsageOrder } from '../core/usageFrequency';
import { TONE_PRESETS, useBackgroundTone } from '../features/themes/backgroundTone';
import { useDialogFocus } from '../ui/useDialogFocus';
import { useTripleLike } from '../ui/useTripleLike';
import { Art, PlaybackCacheBadge, Seek } from './Player';
import { supportsOverlay, type MobileSnapshot } from './native';
import { writeMobileLayoutMode } from './mobileLayoutMode';
import type { MobileSeekExpected } from './playbackProgress';
import './MobileDynamicIsland.css';

type MobilePage = 'home' | 'space' | 'sources' | 'settings';

export type MobileIslandProps = {
  loadingHidden?: boolean;
  onRecallLoading?: () => void;
  state: MobileSnapshot;
  page: MobilePage;
  expanded: boolean;
  reduced: boolean;
  onExpand(value: boolean): void;
  onHome(): void;
  onSearch(): void;
  onSpace(): void;
  onSetPlaybackMode(mode: { shuffle: boolean; repeat: RepeatMode }): void;
  onRoaming(): void;
  onSources(): void;
  onSettings(): void;
  onTour(): void;
  onFullPlayer(): void;
  onQueue(): void;
  onImportLocal(): void;
  onOpenCollection(title: string, tracks: Track[], id: string): void;
  onOpenPlaylists(): void;
  onCreatePlaylist(): void;
  onPlayTrack(song: Track, tracks: Track[], source?: string): void;
  onTogglePlay(): void;
  onPrevious(): void;
  onNext(): void;
  onSeek(seconds: number, expected?: MobileSeekExpected): void;
  onToggleSaved(song: Track, kind: 'liked' | 'favorites', selected: boolean): void;
  onTripleLike(song: Track): void;
  onOpenTool(tab: string, karaokeMode?: 'solo' | 'lan'): void;
  onEditBackgroundCrop?: () => void;
  onPickBackground(): void;
  onClearBackground(): void;
  onToggleOverlay(): void;
  onToggleOverlayLock(): void;
};

function IslandIcon({
  label,
  icon: Icon,
  onClick,
  pressed,
  primary,
  disabled,
  expanded,
}: {
  label: string;
  icon: LucideIcon;
  onClick?: () => void;
  pressed?: boolean;
  primary?: boolean;
  disabled?: boolean;
  expanded?: boolean;
}) {
  return (
    <button
      type="button"
      className={primary ? 'm-island-icon m-island-primary' : Icon === LoaderCircle ? 'm-island-icon m-island-recall' : 'm-island-icon'}
      title={label}
      aria-label={label}
      aria-expanded={expanded}
      aria-pressed={pressed}
      disabled={disabled || !onClick}
      onClick={event => {
        event.stopPropagation();
        onClick?.();
      }}
    >
      <Icon size={primary ? 22 : 18} fill={primary || pressed ? 'currentColor' : 'none'} />
    </button>
  );
}

function getPlaybackSummary(props: MobileIslandProps) {
  const { state } = props;
  const player = state.playback;
  const history = state.personal.history.map(item => item.track);
  const local = state.localTracks ?? [];
  const song = player.track ?? history[0] ?? local[0];
  const playing = Boolean(player.track && (player.playWhenReady ?? player.playing));
  const toggle = player.track
    ? props.onTogglePlay
    : song
      ? () => props.onPlayTrack(song, history.length ? history : local, history.length ? 'history' : 'local')
      : undefined;
  return { song, playing, toggle, history, local };
}

function MobileLikeButton({
  song,
  liked,
  onToggle,
  onTriple,
}: {
  song: Track;
  liked: boolean;
  onToggle(): void;
  onTriple(): void;
}) {
  const triple = useTripleLike(onTriple);
  return (
    <button
      type="button"
      className={`m-island-icon${triple.charging ? ' is-charging' : ''}${triple.bursting ? ' is-burst' : ''}`}
      aria-label={liked ? '取消喜欢' : '喜欢'}
      title={liked ? '取消喜欢（长按一键三连）' : '喜欢（长按一键三连）'}
      aria-pressed={liked}
      {...triple.handlers}
      onClick={event => {
        event.stopPropagation();
        if (triple.consumeSuppressClick()) return;
        onToggle();
      }}
    >
      <Heart size={18} fill={liked ? 'currentColor' : 'none'} />
    </button>
  );
}

function PlaybackTab(props: MobileIslandProps) {
  const { state } = props;
  const { song, playing, toggle, history } = getPlaybackSummary(props);
  const enabledSources = state.sources.filter(source => source.enabled);

  if (!song) {
    return (
      <div className="m-island-cold">
        <p className="m-island-cold-tip">
          {enabledSources.length ? '搜索喜欢的歌曲，立即开启沉浸听歌。' : '导入本地音乐或添加自定义音乐源，开始听第一首歌。'}
        </p>
        <div className="m-island-grid m-island-cold-grid">
          {!enabledSources.length && (
            <button
              type="button"
              className="m-island-accent-tile"
              onClick={() => {
                props.onExpand(false);
                props.onSources();
              }}
            >
              <Layers size={20} />
              <span>配置自定义音乐源</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              props.onExpand(false);
              props.onImportLocal();
            }}
          >
            <FolderOpen size={20} />
            <span>导入本地音乐</span>
          </button>
          <button
            type="button"
            className={enabledSources.length ? 'm-island-accent-tile' : undefined}
            onClick={() => {
              props.onExpand(false);
              props.onSearch();
            }}
          >
            <Search size={20} />
            <span>搜索歌曲</span>
          </button>
        </div>
      </div>
    );
  }

  const liked = state.personal.liked.some(item => item.id === song.id);
  const favorite = state.personal.favorites.some(item => item.id === song.id);
  const recent = history.slice(0, 4);
  const currentTrack = state.playback.track;

  return (
    <div className="m-island-playback">
      <div className="m-island-now">
        <button
          type="button"
          className="m-island-cover-btn"
          aria-label="打开全屏歌词播放器"
          onClick={() => {
            props.onExpand(false);
            if (currentTrack) props.onFullPlayer();
            else toggle?.();
          }}
        >
          <Art track={song} />
        </button>
        <div className="m-island-meta">
          <strong title={song.title}>{song.title}</strong>
          <span title={song.artist}>{song.artist || '未知歌手'}</span>
          {currentTrack && (
            <PlaybackCacheBadge trackId={currentTrack.id} fallback={state.playback.cacheStatus} compact />
          )}
        </div>
        {props.loadingHidden && <IslandIcon label="召回加载进度并回归当前歌曲" icon={LoaderCircle} onClick={props.onRecallLoading} />}
      </div>

      {currentTrack && (
        <div className="m-island-seek">
          <Seek
            position={state.playback.position}
            duration={state.playback.duration}
            track={currentTrack}
            selectionRevision={state.playback.selectionRevision}
            onSeek={props.onSeek}
          />
        </div>
      )}

      <div className="m-island-transport">
        <IslandIcon label="上一首" icon={SkipBack} onClick={props.onPrevious} disabled={!currentTrack} />
        <IslandIcon primary label={playing ? '暂停' : '播放'} icon={playing ? Pause : Play} onClick={toggle} />
        <IslandIcon label="下一首" icon={SkipForward} onClick={props.onNext} disabled={!currentTrack} />
      </div>

      <div className="m-island-sub-actions">
        <MobileLikeButton
          song={song}
          liked={liked}
          onToggle={() => props.onToggleSaved(song, 'liked', liked)}
          onTriple={() => props.onTripleLike(song)}
        />
        <IslandIcon
          label={favorite ? '取消收藏' : '收藏'}
          icon={Star}
          pressed={favorite}
          onClick={() => props.onToggleSaved(song, 'favorites', favorite)}
        />
        <IslandIcon
          label="当前播放列表"
          icon={ListMusic}
          onClick={() => {
            props.onExpand(false);
            props.onQueue();
          }}
        />
        <RadialPlayModeButton
          variant="mobile"
          reduced={props.reduced}
          shuffle={state.playback.shuffle}
          repeat={state.playback.repeat}
          onSelectMode={({ shuffle, repeat }) => props.onSetPlaybackMode({ shuffle, repeat })}
        />
        {currentTrack && (
          <IslandIcon
            label="打开全屏播放页"
            icon={Maximize2}
            onClick={() => {
              props.onExpand(false);
              props.onFullPlayer();
            }}
          />
        )}
      </div>

      {recent.length > 0 && (
        <div className="m-island-recent">
          <h3>快速续听</h3>
          <div className="m-island-strip">
            {recent.map(item => (
              <button
                key={item.id}
                type="button"
                className="m-island-recent-chip"
                onClick={() => {
                  props.onPlayTrack(item, history, 'history');
                }}
              >
                <Art track={item} />
                <span>{item.title}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function LibraryTab(props: MobileIslandProps) {
  const { personal, localTracks = [] } = props.state;
  const history = personal.history.map(item => item.track);
  const playlists = personal.playlists.slice(0, 6);

  const openAndClose = (fn: () => void) => {
    props.onExpand(false);
    fn();
  };

  return (
    <div className="m-island-library">
      <div className="m-island-grid">
        <button type="button" onClick={() => openAndClose(props.onSpace)}>
          <Disc3 size={19} />
          <span>音乐空间</span>
        </button>
        <button
          type="button"
          onClick={() =>
            openAndClose(() => {
              recordFeatureUsage('roaming');
              props.onRoaming();
            })
          }
        >
          <Compass size={19} />
          <span>音乐漫游</span>
        </button>
        <button type="button" onClick={() => openAndClose(() => props.onOpenCollection('我的喜欢', personal.liked, 'liked'))}>
          <Heart size={19} />
          <span>我的喜欢</span>
        </button>
        <button type="button" onClick={() => openAndClose(() => props.onOpenCollection('我的收藏', personal.favorites, 'favorites'))}>
          <Star size={19} />
          <span>我的收藏</span>
        </button>
        <button type="button" onClick={() => openAndClose(() => props.onOpenCollection('听歌历史', history, 'history'))}>
          <History size={19} />
          <span>听歌历史</span>
        </button>
        <button
          type="button"
          onClick={() =>
            openAndClose(() => {
              if (localTracks.length) props.onOpenCollection('本地曲库', localTracks, 'local');
              else props.onImportLocal();
            })
          }
        >
          <FolderOpen size={19} />
          <span>{localTracks.length ? `本地曲库 (${localTracks.length})` : '导入本地音乐'}</span>
        </button>
      </div>

      <div className="m-island-list-head">
        <h3>我的歌单</h3>
        <div>
          <button type="button" onClick={() => openAndClose(props.onCreatePlaylist)}>
            <ListPlus size={15} />
            <span>新建</span>
          </button>
          <button type="button" onClick={() => openAndClose(props.onOpenPlaylists)}>
            <ListMusic size={15} />
            <span>管理</span>
          </button>
        </div>
      </div>

      {playlists.length > 0 ? (
        <div className="m-island-strip">
          {playlists.map(list => (
            <button
              key={list.id}
              type="button"
              className="m-island-recent-chip"
              onClick={() => openAndClose(() => props.onOpenCollection(list.name, list.tracks, list.id))}
            >
              <Art track={list.tracks[0]} />
              <span>{list.name}</span>
            </button>
          ))}
        </div>
      ) : (
        <p className="m-island-empty-note">还没有自建歌单，点击右上角「新建」或「管理」导入。</p>
      )}
    </div>
  );
}

const mobileTools = [
  { id: 'solo', label: '个人练唱', icon: Mic2 },
  { id: 'lan', label: '歌曲 PK', icon: Swords },
  { id: 'assistant', label: '音乐助手', icon: Sparkles },
  { id: 'sources', label: '音乐源管理', icon: Layers },
  { id: 'tasks', label: '离线准备', icon: Download },
  { id: 'connections', label: '设备协作', icon: MonitorSmartphone },
  { id: 'settings', label: '系统设置', icon: Settings2 },
] as const;

function ToolsTab(props: MobileIslandProps) {
  const ordered = useFeatureUsageOrder(mobileTools);
  return (
    <div className="m-island-grid m-island-tools-grid">
      {ordered.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          type="button"
          onClick={() => {
            recordFeatureUsage(id);
            props.onExpand(false);
            if (id === 'sources') props.onSources();
            else if (id === 'settings') props.onSettings();
            else if (id === 'solo' || id === 'lan') props.onOpenTool('karaoke', id);
            else props.onOpenTool(id);
          }}
        >
          <Icon size={20} />
          <span>{label}</span>
        </button>
      ))}
    </div>
  );
}

function CanvasTab(props: MobileIslandProps) {
  const { settings, update } = useBackgroundTone();
  const hasBg = Boolean(props.state.appearance?.background);
  const overlay = props.state.overlay;

  return (
    <div className="m-island-canvas">
      <div className="m-island-canvas-row">
        <strong>画布背景</strong>
        <div className="m-island-seg">
          <button
            type="button"
            onClick={() => {
              props.onExpand(false);
              props.onPickBackground();
            }}
          >
            <ImagePlus size={15} />
            <span>{hasBg ? '更换壁纸' : '选择壁纸'}</span>
          </button>
          {hasBg && props.onEditBackgroundCrop && <button type="button" onClick={()=>{
            props.onExpand(false); props.onEditBackgroundCrop?.();
          }}>调整画面构图</button>}
          <button type="button" disabled={!hasBg} onClick={props.onClearBackground}>
            <RotateCcw size={15} />
            <span>恢复默认</span>
          </button>
        </div>
      </div>

      <div className="m-island-canvas-row">
        <strong>通透度</strong>
        <div className="m-island-seg">
          {([
            ['balanced', '均衡'],
            ['clear', '通透'],
            ['pure', '极净'],
          ] as const).map(([clarity, label]) => (
            <button
              key={clarity}
              type="button"
              aria-pressed={settings.clarity === clarity}
              onClick={() => update({ clarity })}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="m-island-canvas-row">
        <strong>主题取色</strong>
        <div className="m-island-seg">
          {([
            ['auto', '跟随背景'],
            ['mono', '极简黑白'],
            ['custom', '自选色彩'],
          ] as const).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              aria-pressed={settings.mode === mode}
              onClick={() => update({ mode })}
            >
              {label}
            </button>
          ))}
        </div>
        {settings.mode === 'custom' && (
          <div className="m-island-swatches">
            {TONE_PRESETS.map(({ id, label, color }) => (
              <button
                key={id}
                type="button"
                aria-label={label}
                title={label}
                aria-pressed={settings.customColor === color}
                style={{ backgroundColor: color }}
                onClick={() => update({ customColor: color })}
              >
                {settings.customColor === color && <Check size={15} />}
              </button>
            ))}
          </div>
        )}
      </div>

      {supportsOverlay && (
        <div className="m-island-canvas-row">
          <strong>桌面歌词</strong>
          <div className="m-island-seg">
            <button type="button" aria-pressed={Boolean(overlay?.enabled)} onClick={props.onToggleOverlay}>
              <Captions size={15} />
              <span>{overlay?.enabled ? '关闭悬浮歌词' : '打开悬浮歌词'}</span>
            </button>
            {overlay?.enabled && (
              <button type="button" aria-pressed={Boolean(overlay?.locked)} onClick={props.onToggleOverlayLock}>
                {overlay.locked ? <Unlock size={15} /> : <Lock size={15} />}
                <span>{overlay.locked ? '解锁' : '锁定'}</span>
              </button>
            )}
          </div>
        </div>
      )}

      <div className="m-island-canvas-row">
        <strong>手机首页</strong>
        <div className="m-island-seg">
          <button type="button" aria-pressed="true" onClick={() => writeMobileLayoutMode('island')}>
            <Check size={15} />
            <span>灵动岛画布</span>
          </button>
          <button
            type="button"
            aria-pressed="false"
            onClick={() => {
              props.onExpand(false);
              writeMobileLayoutMode('classic');
            }}
          >
            <span>经典卡片</span>
          </button>
        </div>
      </div>
    </div>
  );
}

const tabs = [
  { name: '播放', icon: Music2, Panel: PlaybackTab },
  { name: '曲库', icon: ListMusic, Panel: LibraryTab },
  { name: '工具', icon: Layers, Panel: ToolsTab },
  { name: '画布', icon: Palette, Panel: CanvasTab },
];

function ExpandedMobileIsland(props: MobileIslandProps) {
  const [tab, setTab] = useState(0);
  const close = () => props.onExpand(false);
  const panelRef = useDialogFocus<HTMLDivElement>(true, close);
  const { Panel } = tabs[tab];

  return (
    <div className="m-island-expanded" ref={panelRef} tabIndex={-1} role="region" aria-label="手机灵动岛中枢">
      <div className="m-island-top-bar">
        <span className="m-island-brand">Zenix<span>.</span></span>
        <div className="m-island-top-actions">
          {props.page !== 'home' && (
            <IslandIcon
              label="返回纯净画布"
              icon={House}
              onClick={() => {
                props.onExpand(false);
                props.onHome();
              }}
            />
          )}
          <IslandIcon
            label="搜索音乐"
            icon={Search}
            onClick={() => {
              props.onExpand(false);
              props.onSearch();
            }}
          />
          <button
            type="button"
            className="m-island-guide-pill"
            aria-label="新手教程"
            onClick={event => {
              event.stopPropagation();
              props.onExpand(false);
              props.onTour();
            }}
          >
            <CircleHelp size={15} />
            <span>引导</span>
          </button>
          <IslandIcon
            label="系统设置"
            icon={Settings2}
            onClick={() => {
              props.onExpand(false);
              props.onSettings();
            }}
          />
          <IslandIcon expanded label="收起灵动岛" icon={ChevronUp} onClick={close} />
        </div>
      </div>

      <div className="m-island-tablist" role="tablist" aria-label="灵动岛功能">
        {tabs.map(({ name, icon: Icon }, index) => (
          <button
            key={name}
            type="button"
            role="tab"
            id={`m-island-tab-${index}`}
            aria-selected={index === tab}
            tabIndex={index === tab ? 0 : -1}
            aria-controls="m-island-panel"
            onClick={() => setTab(index)}
          >
            <Icon size={15} />
            <span>{name}</span>
          </button>
        ))}
      </div>

      <div className="m-island-panel" role="tabpanel" id="m-island-panel" aria-labelledby={`m-island-tab-${tab}`}>
        <Panel {...props} />
      </div>
    </div>
  );
}

export default function MobileDynamicIsland(props: MobileIslandProps) {
  const { state, page, expanded, reduced, onExpand, onHome, onSearch } = props;
  const { song, playing, toggle } = getPlaybackSummary(props);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  useLayoutEffect(() => {
    if (!expanded && wasOpen.current) triggerRef.current?.focus({ preventScroll: true });
    wasOpen.current = expanded;
  }, [expanded]);

  const noMotion =
    reduced ||
    (typeof document !== 'undefined' &&
      document.documentElement.matches('[data-appearance-motion=reduced],[data-ui-motion=reduced]'));

  const pageTitle =
    page === 'space' ? '音乐空间' : page === 'sources' ? '音乐源' : page === 'settings' ? '设置' : '';

  return (
    <>
      {expanded && <div className="m-island-backdrop" aria-hidden="true" onClick={() => onExpand(false)} />}
      <div className="m-island-anchor" data-expanded={expanded} data-reduced={noMotion}>
        <motion.div
          id="mobile-island-hub"
          className="m-island"
          layout={noMotion ? false : 'size'}
          style={{ borderRadius: expanded ? 28 : 22 }}
          transition={noMotion ? { duration: 0 } : { type: 'spring', stiffness: 380, damping: 32 }}
        >
          {expanded ? (
            <ExpandedMobileIsland {...props} />
          ) : (
            <div className="m-island-pill" data-playing={playing}>
              {page !== 'home' && <IslandIcon label="返回纯净画布" icon={House} onClick={onHome} />}
              <button
                ref={triggerRef}
                type="button"
                className="m-island-trigger"
                aria-label="展开灵动岛"
                aria-expanded={expanded}
                onClick={() => onExpand(true)}
              >
                {song ? <Art track={song} /> : <i className="m-island-dot" aria-hidden="true" />}
                <span className="m-island-label">
                  {song?.title || (pageTitle ? `Zenix · ${pageTitle}` : 'Zenix · 轻触展开功能岛')}
                </span>
                {playing && !props.loadingHidden && (
                  <span className="m-island-meter" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                )}
              </button>
              {props.loadingHidden && <IslandIcon label="召回加载进度并回归当前歌曲" icon={LoaderCircle} onClick={props.onRecallLoading} />}
              <IslandIcon
                label={playing ? '暂停' : '播放'}
                icon={playing ? Pause : Play}
                onClick={toggle ?? (() => onExpand(true))}
              />
              <IslandIcon label="搜索音乐" icon={Search} onClick={onSearch} />
              <IslandIcon expanded={false} label="展开功能" icon={ChevronDown} onClick={() => onExpand(true)} />
            </div>
          )}
        </motion.div>
      </div>
    </>
  );
}
