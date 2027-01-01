import { useEffect, useRef, useState } from 'react';
import {
  Captions,
  Disc3,
  Heart,
  Layers,
  Music2,
  Pause,
  Play,
  Search,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { trackCoverUrl } from '../core/trackCover';
import { useActiveLyricIndex, usePlaybackPosition } from '../core/usePlaybackClock';
import CoverArt from './CoverArt';
import { formatTime } from './formatTime';
import type { LyricLineView, TrackView } from './types';

export interface IslandAmbientCapsuleProps {
  currentTrack?: TrackView | null;
  lyrics?: LyricLineView[];
  playing: boolean;
  position: number;
  duration: number;
  liked?: boolean;
  loadingHidden?: boolean;
  desktopLyricsVisible?: boolean;
  islandExpanded?: boolean;
  onFocusPlaying: () => void;
  onOpenIsland: () => void;
  onOpenSearch: () => void;
  onTogglePlay: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onSeek: (seconds: number) => void;
  onToggleLike?: () => void;
  onToggleDesktopLyrics?: () => void;
}

function AmbientSubtitle({
  lyrics,
  fallbackPosition,
  artist,
}: {
  lyrics: LyricLineView[];
  fallbackPosition: number;
  artist: string;
}) {
  const index = useActiveLyricIndex(lyrics, fallbackPosition);
  const text = lyrics[index]?.text.trim() || artist || '未知歌手';
  return <span title={text}>{text}</span>;
}

function AmbientLiveProgress({
  position,
  duration,
  onSeek,
  onScrubChange,
}: {
  position: number;
  duration: number;
  onSeek: (seconds: number) => void;
  onScrubChange: (scrubbing: boolean) => void;
}) {
  // Chromium can transfer capture to the native range thumb before the drag ends.
  const dragRef = useRef<AbortController | null>(null);
  useEffect(() => () => dragRef.current?.abort(), []);
  const endDrag = () => {
    if (!dragRef.current) return;
    dragRef.current.abort();
    dragRef.current = null;
    onScrubChange(false);
  };
  const elapsed = usePlaybackPosition(position);
  const total = Math.max(0, duration || 0);
  const clamped = total > 0 ? Math.min(total, Math.max(0, elapsed)) : 0;
  const percent = total > 0 ? (clamped / total) * 100 : 0;

  return (
    <div
      className="ambient-progress"
      onClick={event => event.stopPropagation()}
    >
      <div className="ambient-progress-track">
        <div className="ambient-progress-fill" style={{ width: `${percent.toFixed(2)}%` }} />
        <input
          type="range"
          aria-label="播放进度"
          min={0}
          max={total || 1}
          step={0.1}
          disabled={!total}
          value={clamped}
          onPointerDown={event => {
            if (!event.isPrimary || event.button !== 0 || dragRef.current) return;
            dragRef.current = new AbortController();
            const {signal} = dragRef.current;
            window.addEventListener('pointerup', endDrag, {signal, capture: true});
            window.addEventListener('pointercancel', endDrag, {signal, capture: true});
            window.addEventListener('blur', endDrag, {signal});
            onScrubChange(true);
          }}
          onBlur={endDrag}
          onChange={event => onSeek(event.target.valueAsNumber)}
        />
      </div>
      <div className="ambient-progress-times">
        <span>{formatTime(clamped)}</span>
        <span>{formatTime(total)}</span>
      </div>
    </div>
  );
}

export default function IslandAmbientCapsule({
  currentTrack,
  lyrics = [],
  playing,
  position,
  duration,
  liked = false,
  loadingHidden = false,
  desktopLyricsVisible = false,
  islandExpanded = false,
  onFocusPlaying,
  onOpenIsland,
  onOpenSearch,
  onTogglePlay,
  onPrevious,
  onNext,
  onSeek,
  onToggleLike,
  onToggleDesktopLyrics,
}: IslandAmbientCapsuleProps) {
  const [hovered, setHovered] = useState(false);
  const [focusExpanded, setFocusExpanded] = useState(false);
  const scrubbingRef = useRef(false);
  const pointerInsideRef = useRef(false);
  const closeTimerRef = useRef<number | undefined>(undefined);

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== undefined) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = undefined;
    }
  };

  useEffect(() => clearCloseTimer, []);

  useEffect(() => {
    if (islandExpanded) {
      clearCloseTimer();
      scrubbingRef.current = false;
      setHovered(false);
      setFocusExpanded(false);
    }
  }, [islandExpanded]);

  const scheduleClose = () => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = undefined;
      if (!pointerInsideRef.current && !scrubbingRef.current) {
        setHovered(false);
      }
    }, 240);
  };

  const expanded = !islandExpanded && (hovered || focusExpanded);
  const effectiveDuration = duration || currentTrack?.duration || 0;
  const coverUrl = trackCoverUrl(currentTrack);

  return (
    <div
      className="zenix-island-ambient"
      data-expanded={expanded ? 'true' : 'false'}
      data-has-track={currentTrack ? 'true' : 'false'}
      data-playing={playing ? 'true' : 'false'}
      role="region"
      aria-label={currentTrack ? `正在播放：${currentTrack.title}` : '快捷入口'}
      onMouseEnter={() => {
        pointerInsideRef.current = true;
        clearCloseTimer();
        setHovered(true);
      }}
      onMouseLeave={() => {
        pointerInsideRef.current = false;
        if (!scrubbingRef.current) scheduleClose();
      }}
      onFocus={event => {
        if (event.target instanceof HTMLElement && event.target.matches(':focus-visible')) {
          setFocusExpanded(true);
        }
      }}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setFocusExpanded(false);
        }
      }}
      onKeyDown={event => {
        if (event.key === 'Escape' && expanded) {
          event.stopPropagation();
          event.currentTarget.querySelector<HTMLButtonElement>('.ambient-meta-btn, .ambient-empty-trigger')?.focus();
          clearCloseTimer();
          scrubbingRef.current = false;
          setHovered(false);
          setFocusExpanded(false);
        }
      }}
      onClick={event => {
        const target = event.target as Element | null;
        if (target?.closest('button, input')) return;
        if (currentTrack) onFocusPlaying();
        else onOpenIsland();
      }}
    >
      {currentTrack ? (
        <>
          <div className="ambient-head">
            <button
              type="button"
              className="ambient-cover-slot"
              aria-label="进入音乐空间"
              title="点击进入音乐空间"
              onClick={event => {
                event.stopPropagation();
                onFocusPlaying();
              }}
            >
              <CoverArt title={currentTrack.title} coverUrl={coverUrl} />
            </button>
            <button
              type="button"
              className="ambient-meta-btn"
              aria-label={loadingHidden ? '查看加载进度并回归歌曲' : `进入音乐空间：${currentTrack.title}`}
              onClick={event => {
                event.stopPropagation();
                onFocusPlaying();
              }}
            >
              <strong title={currentTrack.title}>{currentTrack.title}</strong>
              {loadingHidden ? (
                <span title="后台加载中 · 点击查看并回归歌曲">后台加载中 · 点击查看并回归歌曲</span>
              ) : (
                <AmbientSubtitle lyrics={lyrics} fallbackPosition={position} artist={currentTrack.artist} />
              )}
            </button>
            <span className="ambient-eq" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          </div>

          <div className="ambient-drawer" aria-hidden={!expanded} inert={!expanded}>
            <div className="ambient-drawer-inner">
              {expanded && (
                <AmbientLiveProgress
                  position={position}
                  duration={effectiveDuration}
                  onSeek={onSeek}
                  onScrubChange={active => {
                    scrubbingRef.current = active;
                    if (!active && !pointerInsideRef.current) scheduleClose();
                  }}
                />
              )}
              <div className="ambient-controls">
                <div className="ambient-transport">
                  <button
                    type="button"
                    className="ambient-ctrl-btn"
                    aria-label="上一首"
                    title="上一首"
                    onClick={event => {
                      event.stopPropagation();
                      onPrevious();
                    }}
                  >
                    <SkipBack size={15} />
                  </button>
                  <button
                    type="button"
                    className="ambient-ctrl-btn ambient-ctrl-btn--primary"
                    aria-label={playing ? '暂停' : '播放'}
                    title={playing ? '暂停' : '播放'}
                    onClick={event => {
                      event.stopPropagation();
                      onTogglePlay();
                    }}
                  >
                    {playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
                  </button>
                  <button
                    type="button"
                    className="ambient-ctrl-btn"
                    aria-label="下一首"
                    title="下一首"
                    onClick={event => {
                      event.stopPropagation();
                      onNext();
                    }}
                  >
                    <SkipForward size={15} />
                  </button>
                </div>

                <div className="ambient-aux">
                  {onToggleLike && (
                    <button
                      type="button"
                      className="ambient-ctrl-btn"
                      data-action="like"
                      aria-label={liked ? '取消喜欢' : '喜欢'}
                      title={liked ? '取消喜欢' : '喜欢'}
                      aria-pressed={liked}
                      onClick={event => {
                        event.stopPropagation();
                        onToggleLike();
                      }}
                    >
                      <Heart size={15} fill={liked ? 'currentColor' : 'none'} />
                    </button>
                  )}
                  {onToggleDesktopLyrics && (
                    <button
                      type="button"
                      className="ambient-ctrl-btn"
                      aria-label="桌面歌词"
                      title="桌面歌词"
                      aria-pressed={desktopLyricsVisible}
                      onClick={event => {
                        event.stopPropagation();
                        onToggleDesktopLyrics();
                      }}
                    >
                      <Captions size={15} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="ambient-ctrl-btn"
                    aria-label="进入音乐空间"
                    title="进入音乐空间"
                    onClick={event => {
                      event.stopPropagation();
                      onFocusPlaying();
                    }}
                  >
                    <Disc3 size={15} />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </>
      ) : (
        <>
          <button
            type="button"
            className="ambient-empty-trigger"
            onClick={event => {
              event.stopPropagation();
              onOpenIsland();
            }}
          >
            <span className="ambient-note" aria-hidden="true"><Music2 size={21} /></span>
            <span className="ambient-empty-copy">
              <strong>Zenix</strong>
              <span>Ctrl+K 搜索音乐</span>
            </span>
          </button>
          <div className="ambient-drawer" aria-hidden={!expanded} inert={!expanded}>
            <div className="ambient-drawer-inner">
              <div className="ambient-empty-actions">
                <button
                  type="button"
                  className="ambient-pill-btn"
                  onClick={event => {
                    event.stopPropagation();
                    onOpenIsland();
                  }}
                >
                  <Layers size={14} />
                  <span>展开灵动岛</span>
                </button>
                <button
                  type="button"
                  className="ambient-pill-btn"
                  onClick={event => {
                    event.stopPropagation();
                    onOpenSearch();
                  }}
                >
                  <Search size={14} />
                  <span>搜索音乐</span>
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
