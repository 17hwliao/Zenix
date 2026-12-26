import {useCallback, useLayoutEffect, useRef} from 'react';
import {flushSync} from 'react-dom';

export function drawPlaylistGrid(ctx: CanvasRenderingContext2D, width: number, height: number, progress: number, cover: boolean) {
  const cols = 16, rows = 10;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#10121c';
  ctx.strokeStyle = '#ef465322';
  for (let y = 0; y < rows; ++y) for (let x = 0; x < cols; ++x) {
    const delay = ((cover ? x : cols-1-x) + y + ((x*17+y*7)%5)) / 30;
    if (cover ? progress < delay : progress >= delay + .04) continue;
    const left = Math.floor(x*width/cols), top = Math.floor(y*height/rows);
    const w = Math.ceil((x+1)*width/cols)-left, h = Math.ceil((y+1)*height/rows)-top;
    ctx.fillRect(left, top, w, h);
    ctx.strokeRect(left, top, w, h);
  }
}

// Only the recommended workspace needs a delayed commit. Keep other shell navigation synchronous.
export function usePlaylistTransition() {
  const cancel = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => () => cancel.current?.(), []);
  return useCallback((swap: () => void, reduced: boolean) => {
    cancel.current?.();
    const root = document.getElementById('root');
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const focus = () => document.querySelector<HTMLElement>('.yz-workspace-page,.yz-page[tabindex]')?.focus({preventScroll:true});
    if (!ctx || !root || reduced || document.hidden || document.documentElement.dataset.uiMotion === 'reduced' ||
      matchMedia('(prefers-reduced-motion:reduce)').matches) {
      swap();
      requestAnimationFrame(focus);
      return;
    }
    const inert = root.inert;
    root.inert = true;
    canvas.className = 'rp-transition';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.width = innerWidth;
    canvas.height = innerHeight;
    document.body.append(canvas);
    let frame = 0, committed = false;
    const start = performance.now();
    const stop = () => {
      cancelAnimationFrame(frame);
      canvas.remove();
      root.inert = inert;
      cancel.current = undefined;
      document.removeEventListener('visibilitychange', finish);
      if (committed) focus();
    };
    const finish = () => {
      try { if (!committed) flushSync(swap); } finally { stop(); }
    };
    cancel.current = stop;
    document.addEventListener('visibilitychange', finish);
    function tick(time: number) {
      const elapsed = time-start;
      const cover = !committed;
      drawPlaylistGrid(ctx!, canvas.width, canvas.height, cover ? elapsed/200 : (elapsed-200)/240, cover);
      if (cover && elapsed >= 200) {
        committed = true;
        try { flushSync(swap); } catch (error) { stop(); throw error; }
      }
      if (elapsed >= 440) stop();
      else frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
  }, []);
}
