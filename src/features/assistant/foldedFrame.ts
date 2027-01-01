import {useEffect, type RefObject} from 'react';

type FoldShape = 'bubble-left' | 'bubble-right' | 'panel' | 'ribbon';
const SHAPES = new Set<FoldShape>(['bubble-left', 'bubble-right', 'panel', 'ribbon']);

interface FrameState {
  svg: SVGSVGElement;
  shadow: SVGPathElement;
  face: SVGPathElement;
  lastW?: number;
  lastH?: number;
  shape?: FoldShape;
  variant?: number;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const svgNode = <K extends keyof SVGElementTagNameMap>(name: K) => document.createElementNS(SVG_NS, name);

// Pixel-exact folded contour generator adapted from personal-frontend folded-frame.js.
// Coordinates use the measured border box so pointer tails & folds never stretch or collide with text.
function outline(w: number, h: number, shape: FoldShape, variant: number): string {
  const ridge = w * ([0.44, 0.62, 0.51][variant] ?? 0.44);
  let points: [number, number][];
  if (shape === 'ribbon') {
    points = [
      [2, 4], [ridge, 2], [w - 2, 3], [w - 9, h / 2], [w - 3, h - 3],
      [ridge, h - 4], [ridge - 5, h - 2], [2, h - 3], [8, h / 2],
    ];
  } else if (shape === 'panel') {
    points = [
      [2, 6], [ridge, 2], [w - 3, 5], [w - 5, h * 0.42], [w - 2, h - 4],
      [ridge, h - 2], [6, h - 6], [2, h * 0.64], [5, h * 0.38],
    ];
  } else {
    const tailW = w < 220 ? 18 : 22;
    const y = Math.min(18, Math.max(7, h * 0.2));
    const span = Math.max(12, Math.min(26, h - y - 10));
    const tail: [number, number][][] = [
      [[tailW, y + span], [2, y + span * 0.72], [tailW * 0.54, y + span * 0.48], [4, y + span * 0.24], [tailW, y]],
      [[tailW, y + span * 0.92], [2, y + span * 0.5], [tailW, y + span * 0.1]],
      [[tailW, y + span], [6, y + span * 0.82], [tailW * 0.58, y + span * 0.55], [2, y + span * 0.3], [tailW, y]],
    ];
    points = [
      [tailW, variant === 1 ? 3 : 6],
      [Math.max(tailW + 10, ridge), variant === 1 ? 6 : 2],
      [w - 2, variant === 1 ? 2 : 5],
      [w - 5, h * 0.52],
      [w - 2, h - 4],
      [Math.max(tailW + 10, w - ridge), h - 2],
      [tailW + 1, h - 6],
      ...(tail[variant] || tail[0]),
    ];
    if (shape === 'bubble-right') points = points.map(([x, py]) => [w - x, py]);
  }
  return 'M' + points.map(([x, py]) => `${Math.round(x * 10) / 10} ${Math.round(py * 10) / 10}`).join(' L') + ' Z';
}

/**
 * Mounts pixel-exact non-scaling-stroke SVG folded frames on every `[data-pf-fold]`
 * descendant of `rootRef`, observing size and DOM changes with batched rAF updates.
 */
export function useFoldedFrames(rootRef: RefObject<HTMLElement | null>, deps: readonly unknown[] = []) {
  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof ResizeObserver === 'undefined') return;
    const frames = new Map<HTMLElement, FrameState>();
    const dirty = new Set<HTMLElement>();
    let frameId: number | null = null;

    const unmount = (el: HTMLElement) => {
      const state = frames.get(el);
      if (!state) return;
      resizeObserver.unobserve(el);
      dirty.delete(el);
      state.svg.remove();
      frames.delete(el);
    };

    const flush = () => {
      frameId = null;
      const writes: {state: FrameState; w: number; h: number; shape: FoldShape; variant: number}[] = [];
      for (const el of dirty) {
        const state = frames.get(el);
        if (!state) continue;
        if (!el.isConnected) {
          unmount(el);
          continue;
        }
        const rect = el.getBoundingClientRect();
        const w = Math.round(rect.width * 2) / 2;
        const h = Math.round(rect.height * 2) / 2;
        const shape = el.dataset.pfFold as FoldShape;
        const rawVariant = Number(el.dataset.pfFoldVariant);
        const variant = rawVariant === 1 || rawVariant === 2 ? rawVariant : 0;
        if (w < 24 || h < 20 || !SHAPES.has(shape)) continue;
        if (state.lastW === w && state.lastH === h && state.shape === shape && state.variant === variant) continue;
        writes.push({state, w, h, shape, variant});
      }
      dirty.clear();
      for (const {state, w, h, shape, variant} of writes) {
        const d = outline(w, h, shape, variant);
        state.svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
        state.shadow.setAttribute('transform', `translate(${shape === 'bubble-right' ? -3 : 3} 3)`);
        state.shadow.setAttribute('d', d);
        state.face.setAttribute('d', d);
        state.lastW = w;
        state.lastH = h;
        state.shape = shape;
        state.variant = variant;
      }
    };

    const queue = (el: HTMLElement) => {
      if (!frames.has(el)) return;
      dirty.add(el);
      if (frameId === null) frameId = requestAnimationFrame(flush);
    };

    const resizeObserver = new ResizeObserver(entries => {
      for (const entry of entries) queue(entry.target as HTMLElement);
    });

    const register = (el: HTMLElement) => {
      const shape = el.dataset.pfFold as FoldShape;
      if (!SHAPES.has(shape)) return;
      if (!frames.has(el)) {
        const existing = el.querySelector<SVGSVGElement>(':scope > svg.pf-fold');
        existing?.remove();
        const svg = svgNode('svg');
        svg.setAttribute('class', 'pf-fold');
        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('focusable', 'false');
        const shadow = svgNode('path');
        shadow.setAttribute('class', 'pf-fold-shadow');
        const face = svgNode('path');
        face.setAttribute('class', 'pf-fold-face');
        face.setAttribute('vector-effect', 'non-scaling-stroke');
        svg.append(shadow, face);
        el.prepend(svg);
        frames.set(el, {svg, shadow, face});
        resizeObserver.observe(el);
      }
      queue(el);
    };

    const scan = () => {
      if (root.matches('[data-pf-fold]')) register(root);
      root.querySelectorAll<HTMLElement>('[data-pf-fold]').forEach(register);
      for (const el of [...frames.keys()]) {
        if (!el.isConnected || !root.contains(el)) unmount(el);
      }
    };

    const mutationObserver = new MutationObserver(() => scan());
    mutationObserver.observe(root, {childList: true, subtree: true});
    scan();
    flush();

    return () => {
      mutationObserver.disconnect();
      resizeObserver.disconnect();
      if (frameId !== null) cancelAnimationFrame(frameId);
      dirty.clear();
      for (const {svg} of frames.values()) svg.remove();
      frames.clear();
    };
  }, [rootRef, ...deps]);
}
