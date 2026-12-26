import { useEffect, useRef } from 'react';
import { useApplicationStyle } from '../features/themes/ApplicationStyleSettings';

/** Visual-only smooth veil transition (replaces pixelated grid blocks). */
export default function ApplicationTransition({ identity, mobile = false, reduced = false }: { identity: string; mobile?: boolean; reduced?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null), previous = useRef(identity);
  const { value } = useApplicationStyle();
  useEffect(() => {
    const changed = previous.current !== identity; previous.current = identity;
    const canvas = ref.current; if (!changed || !canvas || reduced || !value.motion || document.hidden || document.documentElement.dataset.uiMotion === 'reduced') return;
    const media = matchMedia('(prefers-reduced-motion: reduce)'); if (media.matches) return;
    const ctx = canvas.getContext('2d'); if (!ctx) return;
    const rect = canvas.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.ceil(rect.width * dpr); canvas.height = Math.ceil(rect.height * dpr); ctx.scale(dpr, dpr);
    const started = performance.now();
    const isLight = document.documentElement.dataset.theme === 'light';
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--zx-bg').trim() || (isLight ? '#f5f5f7' : '#0a0b0f');
    let frame = 0, disposed = false;
    canvas.style.opacity = '1';
    const stop = () => { disposed = true; cancelAnimationFrame(frame); canvas.style.opacity = '0'; ctx.clearRect(0, 0, rect.width, rect.height); };
    const tick = (now: number) => {
      if (disposed) return;
      const t = (now - started) / 220;
      ctx.clearRect(0, 0, rect.width, rect.height);
      const alpha = Math.sin(Math.min(1, t) * Math.PI) * 0.28;
      if (alpha > 0.004) {
        ctx.globalAlpha = alpha;
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, rect.width, rect.height);
        ctx.globalAlpha = 1;
      }
      if (t < 1) frame = requestAnimationFrame(tick); else stop();
    };
    frame = requestAnimationFrame(tick); const timeout = setTimeout(stop, 420);
    const visibility = () => { if (document.hidden) stop(); }; window.addEventListener('resize', stop); media.addEventListener('change', stop); document.addEventListener('visibilitychange', visibility);
    return () => { stop(); clearTimeout(timeout); window.removeEventListener('resize', stop); media.removeEventListener('change', stop); document.removeEventListener('visibilitychange', visibility); };
  }, [identity, value.motion, reduced]);
  return <canvas ref={ref} className={`zx-route-transition${mobile ? ' is-mobile' : ''}`} data-reduced={reduced || undefined} aria-hidden="true" />;
}
