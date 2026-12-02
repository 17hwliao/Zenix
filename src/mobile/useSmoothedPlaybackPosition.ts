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

    let frame = 0;
    let lastPaint = performance.now();
    const started = lastPaint;
    const tick = (now: number) => {
      if (now - lastPaint >= 80) {
        const next = safePosition + (now - started) / 1000;
        setValue(safeDuration > 0 ? Math.min(safeDuration, next) : next);
        lastPaint = now;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [position, duration, playing]);

  return value;
}
