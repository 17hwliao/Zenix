import { useCallback, useSyncExternalStore } from 'react';
import { activeLyricIndex } from './lyrics';
import { player } from './player';

/**
 * Subscribes only leaf progress/lyric components to high-frequency playback clock ticks,
 * keeping <App /> and <ZenixShell /> completely idle (0 re-renders/sec) during playback.
 * Falls back to `fallbackPosition` in isolated component fixtures where `player` has no track.
 */
export function usePlaybackPosition(fallbackPosition: number): number {
  const live = useSyncExternalStore(
    player.subscribeClock,
    () => player.snapshot.position,
    () => fallbackPosition,
  );
  return player.snapshot.track ? live : fallbackPosition;
}

/**
 * Snapshotting the active line index keeps the lyric panel idle during clock ticks
 * that stay inside the same line.
 */
export function useActiveLyricIndex(lines: ReadonlyArray<{ time: number }>, fallbackPosition: number, offsetSeconds = 0): number {
  const readIndex = useCallback(
    () => activeLyricIndex(lines, player.snapshot.track ? player.snapshot.position : fallbackPosition, offsetSeconds),
    [fallbackPosition, lines, offsetSeconds],
  );
  return useSyncExternalStore(
    player.subscribeClock,
    readIndex,
    () => activeLyricIndex(lines, fallbackPosition, offsetSeconds),
  );
}
