import { useEffect, useState } from 'react';

/**
 * Native snapshots arrive at a low frequency. Interpolate only inside the seek
 * leaf so the page tree and sticker mosaic stay idle while the thumb moves.
 */
export function useSmoothedPlaybackPosition(position: number, duration: number, playing: boolean) {
  const [value, setValue] = useState(position);

  useEffect(() => {
    const safePosition = Math.max(0, position);
    const safeDuration = Math.max(0, duration);
    setValue(safePosition);
    if (!playing) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    let started = performance.now();
    let hiddenAt: number | undefined;
    const tick = () => {
      if (document.hidden) {
        hiddenAt ??= performance.now();
        timer = undefined;
        return;
      }
      const next = safePosition + (performance.now() - started) / 1000;
      setValue(safeDuration > 0 ? Math.min(safeDuration, next) : next);
      timer = setTimeout(tick, 80);
    };
    const visibility = () => {
      if (document.hidden) {
        hiddenAt = performance.now();
        if (timer !== undefined) clearTimeout(timer);
        timer = undefined;
      } else if (timer === undefined) {
        if (hiddenAt !== undefined) {
          started += performance.now() - hiddenAt;
          hiddenAt = undefined;
        }
        tick();
      }
    };
    timer = setTimeout(tick, 80);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [position, duration, playing]);

  return value;
}
