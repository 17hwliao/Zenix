import { useEffect, useRef } from 'react';

export type MobileRoutePhase = 'idle' | 'cover' | 'reveal';

export const MOBILE_ROUTE_COVER_MS = 220;
export const MOBILE_ROUTE_REVEAL_MS = 260;

const clamp = (value: number) => Math.max(0, Math.min(1, value));

/**
 * A single owner for the pixel-grid route effect. Navigation waits for the
 * cover phase, swaps the destination, then reveals it without fading two page
 * trees at the same time.
 */
export default function MobileRouteTransition({ phase }: { phase: MobileRoutePhase }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const context = element.getContext('2d');
    if (!context) return;
    if (phase === 'idle') {
      context.clearRect(0, 0, element.width, element.height);
      return;
    }

    const rect = element.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.ceil(rect.width));
    const height = Math.max(1, Math.ceil(rect.height));
    element.width = Math.ceil(width * ratio);
    element.height = Math.ceil(height * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);

    const cell = width < 420 ? 24 : 30;
    const columns = Math.ceil(width / cell);
    const rows = Math.ceil(height / cell);
    const styles = getComputedStyle(document.documentElement);
    const accent = styles.getPropertyValue('--primary-500').trim() || '#ff2b4f';
    const background = styles.getPropertyValue('--zx-bg').trim() || '#03050a';
    const started = performance.now();
    const duration = phase === 'cover' ? MOBILE_ROUTE_COVER_MS : MOBILE_ROUTE_REVEAL_MS;
    let frame = 0;
    let stopped = false;

    const draw = (now: number) => {
      if (stopped) return;
      const elapsed = now - started;
      context.clearRect(0, 0, width, height);
      context.fillStyle = background;
      for (let row = 0; row < rows; row += 1) {
        for (let column = 0; column < columns; column += 1) {
          const diagonal = (column + row) / Math.max(1, columns + rows - 2);
          const local = clamp((elapsed - diagonal * 50) / 140);
          const value = phase === 'cover' ? local : 1 - local;
          if (value <= 0) continue;
          const inset = Math.max(0, (1 - value) * cell * .54);
          context.globalAlpha = value * .985;
          context.fillRect(
            column * cell + inset,
            row * cell + inset,
            Math.max(0, cell - inset * 2),
            Math.max(0, cell - inset * 2),
          );
          context.fillStyle = accent;
          context.globalAlpha = .34 + value * .3;
          context.fillRect(column * cell + inset, row * cell + inset, Math.max(0, cell - inset * 2), 1);
          context.fillRect(column * cell + inset, row * cell + inset, 1, Math.max(0, cell - inset * 2));
          context.fillStyle = background;
        }
      }
      context.globalAlpha = 1;
      if (elapsed < duration) frame = requestAnimationFrame(draw);
      else if (phase === 'reveal') context.clearRect(0, 0, width, height);
    };

    if (document.hidden) {
      if (phase === 'cover') {
        context.fillStyle = background;
        context.fillRect(0, 0, width, height);
        context.fillStyle = accent;
        for (let row = 0; row < rows; row += 1) {
          context.fillRect(0, row * cell, width, 1);
        }
        for (let column = 0; column < columns; column += 1) {
          context.fillRect(column * cell, 0, 1, height);
        }
      }
      return;
    }
    frame = requestAnimationFrame(draw);
    const visibility = () => {
      if (!document.hidden) return;
      stopped = true;
      cancelAnimationFrame(frame);
      context.clearRect(0, 0, width, height);
    };
    document.addEventListener('visibilitychange', visibility);
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [phase]);

  return (
    <canvas
      ref={canvas}
      className="mobile-route-transition"
      data-phase={phase}
      aria-hidden="true"
      onPointerDown={event => {
        if (phase !== 'idle') event.preventDefault();
      }}
    />
  );
}
