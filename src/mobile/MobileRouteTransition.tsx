import {drawPlaylistGrid} from '../ui/playlistTransition';
import { useLayoutEffect, useRef } from 'react';

export type MobileRoutePhase = 'idle' | 'cover' | 'reveal';

export const MOBILE_ROUTE_COVER_MS = 220;
export const MOBILE_ROUTE_REVEAL_MS = 260;

const clamp = (value: number) => Math.max(0, Math.min(1, value));
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

export default function MobileRouteTransition({ phase, grid = false }: { phase: MobileRoutePhase; grid?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useLayoutEffect(() => {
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

    const styles = getComputedStyle(document.documentElement);
    const isLight = document.documentElement.dataset.theme === 'light';
    const background = styles.getPropertyValue('--craft-bg').trim()
      || styles.getPropertyValue('--zx-bg').trim()
      || (isLight ? '#f5f5f7' : '#0a0b0f');
    const started = performance.now();
    const duration = phase === 'cover' ? 160 : 210;
    let frame = 0;
    let stopped = false;

    const draw = (now: number) => {
      if (stopped) return;
      const elapsed = now - started;
      const progress = clamp(elapsed / duration);
      const eased = easeOutCubic(progress);
      const opacity = phase === 'cover' ? eased * 0.72 : (1 - eased) * 0.72;

      context.clearRect(0, 0, width, height);
      if (grid) drawPlaylistGrid(context, width, height, progress, phase === 'cover');
      else if (opacity > 0.004) {
        context.globalAlpha = opacity;
        context.fillStyle = background;
        context.fillRect(0, 0, width, height);
        context.globalAlpha = 1;
      }

      if (elapsed < duration) frame = requestAnimationFrame(draw);
      else if (phase === 'reveal') context.clearRect(0, 0, width, height);
    };

    if (document.hidden) {
      if (phase === 'cover') {
        context.globalAlpha = 0.72;
        context.fillStyle = background;
        context.fillRect(0, 0, width, height);
        context.globalAlpha = 1;
      }
      return;
    }

    if (grid) draw(started);
    else frame = requestAnimationFrame(draw);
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
  }, [phase, grid]);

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
