import { useSyncExternalStore } from 'react';
import type { PlayerState, Track } from '../core/types';
import type { MobilePlaybackProgress } from './native';

type ProgressUpdate = Partial<PlayerState> & {
  buffering?: boolean;
  trackId?: string;
  recordingIdentity?: string;
};

export type MobileSeekExpected = {
  id: string;
  selectionRevision: number;
  recordingIdentity: string;
};

export function mobileRecordingIdentity(track?: Track) {
  const actual = track?.playbackRecording || track;
  return `${actual?.source || 'custom'}\0${actual?.providerId || ''}\0${actual?.remoteId || actual?.id || ''}`;
}

export function mobileSeekExpected(track?: Track, selectionRevision?: number): MobileSeekExpected | undefined {
  if (!track?.id || !Number.isSafeInteger(selectionRevision)) return undefined;
  return {
    id: track.id,
    selectionRevision: selectionRevision as number,
    recordingIdentity: mobileRecordingIdentity(track),
  };
}

const initial: MobilePlaybackProgress = {
  selectionRevision: undefined,
  recordingIdentity: undefined,
  position: 0,
  duration: 0,
  playing: false,
  buffering: false,
  playWhenReady: false,
  queueIndex: -1,
  quality: undefined,
  cacheStatus: undefined,
};

let current = initial;
const listeners = new Set<() => void>();

const finiteNonNegative = (value: unknown, fallback: number) => (
  typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : fallback
);

const sameProgress = (left: MobilePlaybackProgress, right: MobilePlaybackProgress) => (
  left.trackId === right.trackId &&
  left.selectionRevision === right.selectionRevision &&
  left.recordingIdentity === right.recordingIdentity &&
  Math.abs(left.position - right.position) < 0.001 &&
  Math.abs(left.duration - right.duration) < 0.001 &&
  left.playing === right.playing &&
  left.buffering === right.buffering &&
  left.playWhenReady === right.playWhenReady &&
  left.queueIndex === right.queueIndex &&
  left.quality === right.quality &&
  left.cacheStatus === right.cacheStatus
);

export function updateMobilePlaybackProgress(update: ProgressUpdate, authoritative = false) {
  const updateTrackId = update.trackId ?? update.track?.id;
  if (!authoritative && (
    !current.trackId
    || updateTrackId !== undefined && updateTrackId !== current.trackId
    || update.selectionRevision !== undefined
      && current.selectionRevision !== undefined
      && update.selectionRevision !== current.selectionRevision
  )) return;
  const trackId = authoritative ? updateTrackId : updateTrackId ?? current.trackId;
  const playing = typeof update.playing === 'boolean' ? update.playing : current.playing;
  const next: MobilePlaybackProgress = {
    trackId,
    selectionRevision: Number.isInteger(update.selectionRevision)
      ? update.selectionRevision as number
      : authoritative ? undefined : current.selectionRevision,
    recordingIdentity: update.recordingIdentity
      ?? (authoritative ? mobileRecordingIdentity(update.track) : current.recordingIdentity),
    position: finiteNonNegative(update.position, current.position),
    duration: finiteNonNegative(update.duration, current.duration),
    playing,
    buffering: typeof update.buffering === 'boolean'
      ? update.buffering
      : authoritative
        ? update.sourceActivity?.phase === 'buffering'
        : current.buffering,
    playWhenReady: typeof update.playWhenReady === 'boolean' ? update.playWhenReady : playing,
    queueIndex: Number.isInteger(update.queueIndex)
      ? update.queueIndex as number
      : authoritative ? -1 : current.queueIndex,
    quality: update.quality ?? (authoritative ? undefined : current.quality),
    cacheStatus: update.cacheStatus ?? (authoritative ? undefined : current.cacheStatus),
  };
  if (sameProgress(current, next)) return;
  current = next;
  for (const listener of listeners) listener();
}

export function resetMobilePlaybackProgress() {
  current = initial;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const snapshot = () => current;
export const readMobilePlaybackProgress = snapshot;
const serverSnapshot = () => initial;

/**
 * Progress is a leaf-level subscription. Snapshot events still own the
 * authoritative queue and track state, while this store carries the clock.
 */
export function useMobilePlaybackProgress() {
  return useSyncExternalStore(subscribe, snapshot, serverSnapshot);
}
