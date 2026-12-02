import manifest from '../../public/assistant/zenbot/spin/manifest.json';

export const blogTurntable = {
  frames: manifest.frames,
  cols: manifest.cols,
  rows: manifest.rows,
  frameOrder: manifest.frameOrder,
  cycleMs: manifest.cycleMs,
  pixelsPerFrame: manifest.pixelsPerFrame,
};

export function turntableFrame(frame: number): number {
  return ((Math.trunc(frame) % blogTurntable.frames) + blogTurntable.frames) % blogTurntable.frames;
}

export function turntablePosition(frame: number): string {
  const source = blogTurntable.frameOrder[turntableFrame(frame)];
  return `${(source % blogTurntable.cols) * 100 / (blogTurntable.cols - 1)}% ${Math.floor(source / blogTurntable.cols) * 100 / (blogTurntable.rows - 1)}%`;
}

export function mountBlogTurntable(
  area: HTMLElement,
  sprite: HTMLElement,
  atlas: string,
  options: { reduced: () => boolean; ready: () => void; failed: () => void },
): () => void {
  let disposed = false, loaded = false, frame = 0, hovered = false, focused = area.matches(':focus-visible'), inView = false;
  let pointerId: number | null = null;
  let lastX = 0, travel = 0, lastTime = performance.now(), elapsed = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const media = matchMedia('(prefers-reduced-motion: reduce)');
  const interval = blogTurntable.cycleMs / blogTurntable.frames;
  const show = (next: number) => {
    frame = turntableFrame(next);
    sprite.style.backgroundPosition = turntablePosition(frame);
    sprite.dataset.frame = String(frame);
  };
  const pause = () => {
    clearTimeout(timer);
    timer = undefined;
    elapsed = 0;
    lastTime = performance.now();
    delete area.dataset.autoplay;
  };
  const canPlay = () => loaded && !disposed && inView && !document.hidden && document.documentElement?.dataset?.zenixWindowHidden !== 'true' && !media.matches
    && !options.reduced() && !hovered && !focused && pointerId === null;
  const schedule = () => {
    if (timer !== undefined || !canPlay()) return;
    area.dataset.autoplay = 'true';
    timer = setTimeout(tick, Math.max(1, interval - elapsed));
  };
  const tick = () => {
    timer = undefined;
    if (!canPlay()) { pause(); return; }
    const now = performance.now();
    elapsed += Math.min(250, now - lastTime);
    lastTime = now;
    const steps = Math.floor(elapsed / interval);
    if (steps > 0) { elapsed -= steps * interval; show(frame + steps); }
    schedule();
  };
  const refresh = () => { pause(); schedule(); };
  const image = new Image();
  image.onload = async () => {
    try { await image.decode(); }
    catch { if (!disposed) options.failed(); return; }
    if (disposed) return;
    loaded = true;
    show(0);
    sprite.dataset.spriteReady = 'true';
    options.ready();
    refresh();
  };
  image.onerror = () => { if (!disposed) options.failed(); };
  image.src = atlas;
  const observer = new IntersectionObserver(entries => {
    inView = entries[0].isIntersecting;
    refresh();
  });
  observer.observe(area);

  const enter = (event: PointerEvent) => {
    if (event.pointerType === 'touch' || pointerId !== null) return;
    hovered = true;
    focused = false;
    lastX = event.clientX;
    travel = 0;
    pause();
  };
  const leave = () => { hovered = false; travel = 0; refresh(); };
  const down = (event: PointerEvent) => {
    if (!loaded || event.button !== 0 || !event.isPrimary || pointerId !== null) return;
    pointerId = event.pointerId;
    focused = false;
    lastX = event.clientX;
    travel = 0;
    area.dataset.dragging = 'true';
    pause();
    if (event.isTrusted) area.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent) => {
    if (!loaded) return;
    if (pointerId !== null ? event.pointerId !== pointerId : !hovered || event.pointerType === 'touch') return;
    travel += event.clientX - lastX;
    lastX = event.clientX;
    const steps = Math.trunc(travel / blogTurntable.pixelsPerFrame);
    if (steps) { travel -= steps * blogTurntable.pixelsPerFrame; show(frame + steps); }
  };
  const release = () => {
    const captured = pointerId;
    pointerId = null;
    travel = 0;
    delete area.dataset.dragging;
    if (captured !== null && area.hasPointerCapture(captured)) area.releasePointerCapture(captured);
  };
  const up = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) return;
    release();
    const bounds = area.getBoundingClientRect();
    hovered = event.type === 'pointerup' && event.pointerType !== 'touch'
      && event.clientX >= bounds.left && event.clientX <= bounds.right
      && event.clientY >= bounds.top && event.clientY <= bounds.bottom;
    refresh();
  };
  const focus = () => { focused = area.matches(':focus-visible'); refresh(); };
  const blur = () => { focused = false; refresh(); };
  const windowBlur = () => { release(); hovered = false; refresh(); };
  const visibility = () => { if (document.hidden) { release(); hovered = false; } refresh(); };
  const keydown = (event: KeyboardEvent) => {
    if (!loaded || !['ArrowLeft', 'ArrowRight', 'Home'].includes(event.key)) return;
    event.preventDefault();
    focused = true;
    pause();
    show(event.key === 'Home' ? 0 : frame + (event.key === 'ArrowRight' ? 1 : -1));
  };
  area.addEventListener('pointerenter', enter);
  area.addEventListener('pointerleave', leave);
  area.addEventListener('pointerdown', down);
  area.addEventListener('pointermove', move);
  area.addEventListener('pointerup', up);
  area.addEventListener('pointercancel', up);
  area.addEventListener('lostpointercapture', up);
  area.addEventListener('focus', focus);
  area.addEventListener('blur', blur);
  area.addEventListener('keydown', keydown);
  document.addEventListener('visibilitychange', visibility);
  document.addEventListener('zenix-visual-visibility', visibility);
  window.addEventListener('blur', windowBlur);
  window.addEventListener('zenix-space-settings', refresh);
  media.addEventListener('change', refresh);
  return () => {
    disposed = true;
    pause();
    observer.disconnect();
    image.onload = image.onerror = null;
    area.removeEventListener('pointerenter', enter);
    area.removeEventListener('pointerleave', leave);
    area.removeEventListener('pointerdown', down);
    area.removeEventListener('pointermove', move);
    area.removeEventListener('pointerup', up);
    area.removeEventListener('pointercancel', up);
    area.removeEventListener('lostpointercapture', up);
    area.removeEventListener('focus', focus);
    area.removeEventListener('blur', blur);
    area.removeEventListener('keydown', keydown);
    release();
    document.removeEventListener('visibilitychange', visibility);
    document.removeEventListener('zenix-visual-visibility', visibility);
    window.removeEventListener('blur', windowBlur);
    window.removeEventListener('zenix-space-settings', refresh);
    media.removeEventListener('change', refresh);
  };
}
