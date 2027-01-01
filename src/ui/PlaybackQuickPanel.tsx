import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import {
  Gauge,
  ListMusic,
  Minus,
  Plus,
  Repeat,
  Repeat1,
  RotateCcw,
  Shuffle,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { RepeatMode, Track } from '../core/types';
import type { TrackView } from './types';
import { useDialogFocus } from './useDialogFocus';
import './PlaybackQuickPanel.css';

export type PracticeState = {
  loop: { trackId: string; start: number; end: number } | null;
  rate: number;
};

export type PlaybackQuickProps = {
  compact?: boolean;
  mobile?: boolean;
  currentTrack?: TrackView | null;
  position: number;
  duration: number;
  queueCount: number;
  shuffle: boolean;
  repeat: RepeatMode;
  volume: number;
  muted?: boolean;
  onOpenQueue: () => void;
  onSetShuffle: (next: boolean) => void;
  onSetRepeat: (next: RepeatMode) => void;
  onVolumeChange: (value: number) => void;
  onToggleMute?: () => void;
  readPractice: () => Promise<PracticeState>;
  applyPractice: (args: {
    enabled?: boolean;
    start?: number;
    end?: number;
    rate?: number;
  }) => Promise<PracticeState>;
  getLivePosition?: () => number;
};

const RATES = [0.5, 0.75, 1, 1.25, 1.5] as const;
const REPEAT_OPTIONS: Array<{ value: RepeatMode; label: string }> = [
  { value: 'off', label: '顺序播放' },
  { value: 'all', label: '列表循环' },
  { value: 'one', label: '单曲循环' },
];

export function formatLoopTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const tenths = Math.floor((seconds - Math.floor(seconds)) * 10);
  const base = `${mins}:${String(secs).padStart(2, '0')}`;
  return tenths > 0 ? `${base}.${tenths}` : base;
}

export function practiceKey(track?: TrackView | null) {
  const version = track as Partial<Track> | null;
  return JSON.stringify([track?.id, track?.remoteId, track?.providerId, version?.replacementPlayback,
    version?.playbackProviderId, version?.playbackRecording?.remoteId, version?.playbackRecording?.providerId]);
}

export function clampAbPoints(start: number, end: number, duration: number): { start: number; end: number } {
  const max = duration > 0 ? Math.floor(duration * 10) / 10 : Math.max(end, 600);
  const safeStart = Math.max(0, Math.min(Math.max(0, max - 0.5), Math.round(start * 10) / 10));
  const safeEnd = Math.max(Math.min(max, safeStart + 0.5), Math.min(max, Math.round(end * 10) / 10));
  return { start: safeStart, end: safeEnd };
}

export default function PlaybackQuickControl(props: PlaybackQuickProps) {
  const key = practiceKey(props.currentTrack);
  const [open, setOpen] = useState(false);
  const [practice, setPractice] = useState<PracticeState>({ loop: null, rate: 1 });
  const loopActive = Boolean(practice.loop && props.currentTrack && practice.loop.trackId === props.currentTrack.id);
  const hasIndicator = loopActive || Math.abs((practice.rate || 1) - 1) > 0.01;

  useEffect(() => {
    let alive = true;
    void props.readPractice().then(value => {
      if (alive && value) setPractice({ loop: value.loop ?? null, rate: value.rate || 1 });
    }).catch(() => {});
    return () => { alive = false; };
  }, [key, open]);

  return (
    <>
      <button
        type="button"
        className={`playback-quick-trigger${props.compact ? ' is-compact' : ''}${hasIndicator ? ' is-active' : ''}`}
        data-loop-active={loopActive || undefined}
        aria-label="播放配置"
        aria-haspopup="dialog"
        aria-expanded={open}
        title={loopActive ? `播放配置 · 正在循环 ${formatLoopTime(practice.loop!.start)}–${formatLoopTime(practice.loop!.end)}` : '播放配置：队列、模式、音量与片段循环'}
        onPointerDown={event => event.stopPropagation()}
        onClick={event => {
          event.stopPropagation();
          setOpen(true);
        }}
      >
        <SlidersHorizontal size={props.compact ? 14 : 16} aria-hidden="true" />
        {!props.mobile && <span className="playback-quick-trigger-label">播控</span>}
        {hasIndicator && <i className="playback-quick-dot" aria-hidden="true" />}
      </button>
      {open && createPortal(
        <PlaybackQuickDialog key={key}
          {...props}
          practice={practice}
          onPracticeChange={setPractice}
          onClose={() => setOpen(false)}
        />,
        document.body,
      )}
    </>
  );
}

function PlaybackQuickDialog({
  mobile,
  currentTrack,
  position,
  duration,
  queueCount,
  shuffle,
  repeat,
  volume,
  muted = false,
  onOpenQueue,
  onSetShuffle,
  onSetRepeat,
  onVolumeChange,
  onToggleMute,
  readPractice,
  applyPractice,
  getLivePosition,
  practice,
  onPracticeChange,
  onClose,
}: PlaybackQuickProps & {
  practice: PracticeState;
  onPracticeChange: (next: PracticeState) => void;
  onClose: () => void;
}) {
  const dialogRef = useDialogFocus<HTMLDialogElement>(true, onClose);
  const lastVolumeRef = useRef(volume > 0.02 ? volume : 0.75);
  const total = Math.max(0, duration || currentTrack?.duration || 0);
  const maxSeconds = total > 0 ? Math.floor(total * 10) / 10 : 300;
  const activeLoop = practice.loop && currentTrack && practice.loop.trackId === currentTrack.id ? practice.loop : null;
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(() => Math.min(maxSeconds, Math.max(15, Math.round(maxSeconds * 0.35 * 10) / 10)));
  const request = useRef(0);
  useLayoutEffect(() => {
    const points = clampAbPoints(start, end, maxSeconds);
    setStart(points.start);
    setEnd(points.end);
  }, [maxSeconds, start, end]);
  useEffect(() => () => { request.current++; }, []);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  if (volume > 0.02 && !muted) lastVolumeRef.current = volume;

  useLayoutEffect(() => {
    const node = dialogRef.current;
    if (!node) return;
    if (!node.open) node.showModal();
    return () => { if (node.open) node.close(); };
  }, [dialogRef]);

  useEffect(() => {
    const back = (event: Event) => {
      event.stopImmediatePropagation();
      onClose();
    };
    document.addEventListener('zenix-back', back, true);
    return () => document.removeEventListener('zenix-back', back, true);
  }, [onClose]);

  useEffect(() => {
    let alive = true;
    const owner = request.current;
    void readPractice().then(value => {
      if (!alive || !value || request.current !== owner) return;
      onPracticeChange({ loop: value.loop ?? null, rate: value.rate || 1 });
      if (value.loop && currentTrack && value.loop.trackId === currentTrack.id) {
        setStart(value.loop.start);
        setEnd(value.loop.end);
      }
    }).catch(() => {});
    return () => { alive = false; };
  }, [currentTrack?.id, readPractice, onPracticeChange]);

  const liveNow = useCallback(() => {
    const value = getLivePosition ? getLivePosition() : position;
    return Math.max(0, Math.min(maxSeconds, Math.round(value * 10) / 10));
  }, [getLivePosition, position, maxSeconds]);

  const effectiveVolume = muted ? 0 : Math.max(0, Math.min(1, volume));
  const toggleMute = () => {
    if (onToggleMute) {
      onToggleMute();
      return;
    }
    onVolumeChange(effectiveVolume <= 0.01 ? lastVolumeRef.current : 0);
  };

  const runPractice = async (work: () => Promise<PracticeState>, successText?: string) => {
    if (busy) return;
    const owner = ++request.current;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const next = await work();
      if (owner !== request.current) return;
      onPracticeChange({ loop: next.loop ?? null, rate: next.rate || 1 });
      if (successText) setNotice(successText);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const updateStart = (value: number) => {
    if (!busy) request.current++;
    const clamped = Math.max(0, Math.min(maxSeconds - 0.5, Math.round(value * 10) / 10));
    setStart(clamped);
    if (end <= clamped + 0.5) setEnd(Math.min(maxSeconds, Math.round((clamped + 5) * 10) / 10));
    setError('');
  };

  const updateEnd = (value: number) => {
    if (!busy) request.current++;
    const clamped = Math.max(0.5, Math.min(maxSeconds, Math.round(value * 10) / 10));
    setEnd(clamped);
    if (start >= clamped - 0.5) setStart(Math.max(0, Math.round((clamped - 5) * 10) / 10));
    setError('');
  };

  const markStartNow = () => {
    const now = liveNow();
    updateStart(now);
    setNotice(`已将起点 A 设为 ${formatLoopTime(now)}`);
  };

  const markEndNow = () => {
    const now = liveNow();
    if (now < 0.5) {
      setError('当前进度不足 0.5 秒，请播放到更后位置再设为终点 B');
      return;
    }
    updateEnd(now);
    setNotice(`已将终点 B 设为 ${formatLoopTime(now)}`);
  };

  const startLoop = () => {
    if (!currentTrack) {
      setError('请先播放一首歌曲后再设置片段循环');
      return;
    }
    if (end - start < 0.5) {
      setError('终点 B 需要晚于起点 A 至少 0.5 秒');
      return;
    }
    void runPractice(
      () => applyPractice({ enabled: true, start, end }),
      `已开启片段循环：${formatLoopTime(start)} — ${formatLoopTime(end)}`,
    );
  };

  const stopLoop = () => {
    void runPractice(() => applyPractice({ enabled: false }), '已结束片段循环');
  };

  const resetAb = () => {
    const nextStart = 0;
    const nextEnd = Math.min(maxSeconds, Math.max(15, Math.round(maxSeconds * 0.35 * 10) / 10));
    setStart(nextStart);
    setEnd(nextEnd);
    setError('');
    if (activeLoop) {
      void runPractice(() => applyPractice({ enabled: false }), '已重置并关闭片段循环');
    } else {
      setNotice('已重置起止时间');
    }
  };

  const aPct = maxSeconds > 0 ? Math.max(0, Math.min(100, (start / maxSeconds) * 100)) : 0;
  const bPct = maxSeconds > 0 ? Math.max(aPct, Math.min(100, (end / maxSeconds) * 100)) : 0;
  const posPct = maxSeconds > 0 ? Math.max(0, Math.min(100, (liveNow() / maxSeconds) * 100)) : 0;

  return (
    <dialog
      ref={dialogRef}
      className="playback-quick-modal"
      data-mobile={mobile || undefined}
      aria-labelledby="playback-quick-heading"
      onCancel={event => { event.preventDefault(); onClose(); }}
      onKeyDown={event => event.stopPropagation()}
      onPointerDown={event => {
        event.stopPropagation();
        if (event.target === event.currentTarget) onClose();
      }}
      onClick={event => event.stopPropagation()}
    >
      <section className="playback-quick-card" onPointerDown={event => event.stopPropagation()}>
        <header className="playback-quick-head">
          <div>
            <h2 id="playback-quick-heading">基础播放配置</h2>
            <small>
              {currentTrack
                ? `${currentTrack.title}${currentTrack.artist ? ` · ${currentTrack.artist}` : ''}`
                : '队列、播放模式、音量与 A–B 片段循环'}
            </small>
          </div>
          <button type="button" className="playback-quick-close" aria-label="关闭播放配置" onClick={onClose}>
            <X size={18} />
          </button>
        </header>

        <div className="playback-quick-body">
          {/* 1. Queue */}
          <div className="playback-quick-section">
            <div className="playback-quick-row">
              <div className="playback-quick-label">
                <ListMusic size={15} aria-hidden="true" />
                <span>当前播放列表</span>
              </div>
              <span className="playback-quick-meta">共 {queueCount} 首</span>
            </div>
            <button
              type="button"
              className="playback-quick-queue-btn"
              onClick={() => {
                onClose();
                onOpenQueue();
              }}
            >
              <ListMusic size={16} aria-hidden="true" />
              <span>打开并调整播放列表</span>
            </button>
          </div>

          {/* 2. Mode */}
          <div className="playback-quick-section">
            <div className="playback-quick-row">
              <div className="playback-quick-label">
                {repeat === 'one' ? <Repeat1 size={15} aria-hidden="true" /> : <Repeat size={15} aria-hidden="true" />}
                <span>播放模式</span>
              </div>
              <button
                type="button"
                className={`playback-quick-pill${shuffle ? ' is-selected' : ''}`}
                aria-pressed={shuffle}
                onClick={() => onSetShuffle(!shuffle)}
              >
                <Shuffle size={14} aria-hidden="true" />
                <span>随机播放{shuffle ? ' · 开' : ''}</span>
              </button>
            </div>
            <div className="playback-quick-segment" role="group" aria-label="循环模式">
              {REPEAT_OPTIONS.map(option => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={repeat === option.value}
                  className={repeat === option.value ? 'is-selected' : ''}
                  onClick={() => onSetRepeat(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          {/* 3. Sound & Speed */}
          <div className="playback-quick-section">
            <div className="playback-quick-row">
              <div className="playback-quick-label">
                {effectiveVolume <= 0.01 ? <VolumeX size={15} aria-hidden="true" /> : <Volume2 size={15} aria-hidden="true" />}
                <span>播放声音</span>
              </div>
              <output className="playback-quick-meta">{Math.round(effectiveVolume * 100)}%</output>
            </div>
            <div className="playback-quick-volume">
              <button
                type="button"
                className="playback-quick-icon-btn"
                aria-label={effectiveVolume <= 0.01 ? '取消静音' : '静音'}
                aria-pressed={effectiveVolume <= 0.01}
                onClick={toggleMute}
              >
                {effectiveVolume <= 0.01 ? <VolumeX size={16} /> : <Volume2 size={16} />}
              </button>
              <input
                type="range"
                aria-label="播放音量"
                min={0}
                max={1}
                step={0.01}
                value={effectiveVolume}
                style={{ '--pq-fill': `${effectiveVolume * 100}%` } as CSSProperties}
                onChange={event => {
                  const next = Number(event.target.value);
                  if (muted && next > 0 && onToggleMute) onToggleMute();
                  onVolumeChange(next);
                }}
              />
            </div>
            <div className="playback-quick-rate-row">
              <span className="playback-quick-sublabel">
                <Gauge size={14} aria-hidden="true" />
                倍速
              </span>
              <div className="playback-quick-rates" role="group" aria-label="播放倍速">
                {RATES.map(rate => {
                  const selected = Math.abs((practice.rate || 1) - rate) < 0.01;
                  return (
                    <button
                      key={rate}
                      type="button"
                      disabled={busy}
                      aria-pressed={selected}
                      className={selected ? 'is-selected' : ''}
                      onClick={() => void runPractice(() => applyPractice({ rate }), `已切换至 ${rate}× 倍速`)}
                    >
                      {rate}×
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 4. A-B Segment Loop */}
          <div className="playback-quick-section">
            <div className="playback-quick-row">
              <div className="playback-quick-label">
                <Repeat size={15} aria-hidden="true" />
                <span>片段反复听取 (A–B)</span>
              </div>
              <span className={`playback-quick-badge${activeLoop ? ' is-live' : ''}`}>
                {activeLoop
                  ? `循环中 ${formatLoopTime(activeLoop.start)}–${formatLoopTime(activeLoop.end)}`
                  : currentTrack
                    ? `总长 ${formatLoopTime(maxSeconds)}`
                    : '未播放'}
              </span>
            </div>

            <div className="playback-quick-timeline" aria-hidden="true">
              <div className="playback-quick-timeline-track">
                <span
                  className="playback-quick-timeline-range"
                  style={{ left: `${aPct}%`, width: `${Math.max(1, bPct - aPct)}%` }}
                />
                <i className="playback-quick-timeline-cursor" style={{ left: `${posPct}%` }} />
              </div>
              <div className="playback-quick-timeline-labels">
                <span>0:00</span>
                <span>A {formatLoopTime(start)} → B {formatLoopTime(end)}</span>
                <span>{formatLoopTime(maxSeconds)}</span>
              </div>
            </div>

            <div className="playback-quick-ab-grid">
              <div className="playback-quick-ab-point">
                <div className="playback-quick-ab-head">
                  <strong>起点 A</strong>
                  <output data-ab="start">{formatLoopTime(start)}</output>
                </div>
                <input
                  type="range"
                  aria-label="循环起点 A"
                  min={0}
                  max={Math.max(0.5, maxSeconds - 0.5)}
                  step={0.5}
                  value={Math.min(start, Math.max(0.5, maxSeconds - 0.5))}
                  disabled={!currentTrack}
                  style={{ '--pq-fill': `${aPct}%` } as CSSProperties}
                  onChange={event => updateStart(Number(event.target.value))}
                />
                <div className="playback-quick-ab-btns">
                  <button type="button" disabled={!currentTrack} aria-label="起点减 1 秒" onClick={() => updateStart(start - 1)}>
                    <Minus size={13} />1s
                  </button>
                  <button type="button" disabled={!currentTrack} onClick={markStartNow}>设为当前</button>
                  <button type="button" disabled={!currentTrack} aria-label="起点加 1 秒" onClick={() => updateStart(start + 1)}>
                    <Plus size={13} />1s
                  </button>
                </div>
              </div>

              <div className="playback-quick-ab-point">
                <div className="playback-quick-ab-head">
                  <strong>终点 B</strong>
                  <output data-ab="end">{formatLoopTime(end)}</output>
                </div>
                <input
                  type="range"
                  aria-label="循环终点 B"
                  min={0.5}
                  max={Math.max(1, maxSeconds)}
                  step={0.5}
                  value={Math.max(0.5, Math.min(end, Math.max(1, maxSeconds)))}
                  disabled={!currentTrack}
                  style={{ '--pq-fill': `${bPct}%` } as CSSProperties}
                  onChange={event => updateEnd(Number(event.target.value))}
                />
                <div className="playback-quick-ab-btns">
                  <button type="button" disabled={!currentTrack} aria-label="终点减 1 秒" onClick={() => updateEnd(end - 1)}>
                    <Minus size={13} />1s
                  </button>
                  <button type="button" disabled={!currentTrack} onClick={markEndNow}>设为当前</button>
                  <button type="button" disabled={!currentTrack} aria-label="终点加 1 秒" onClick={() => updateEnd(end + 1)}>
                    <Plus size={13} />1s
                  </button>
                </div>
              </div>
            </div>

            <div className="playback-quick-ab-actions">
              <button
                type="button"
                className="playback-quick-primary"
                disabled={busy || !currentTrack}
                onClick={startLoop}
              >
                {activeLoop ? '更新片段循环' : '开始片段循环'}
              </button>
              {activeLoop && (
                <button type="button" className="playback-quick-danger" disabled={busy} onClick={stopLoop}>
                  结束循环
                </button>
              )}
              <button type="button" disabled={busy || !currentTrack} onClick={resetAb}>
                <RotateCcw size={14} aria-hidden="true" />
                重置
              </button>
            </div>
          </div>

          {error && <p className="playback-quick-error" role="alert">{error}</p>}
          {!error && notice && <p className="playback-quick-notice" role="status">{notice}</p>}
        </div>
      </section>
    </dialog>
  );
}
