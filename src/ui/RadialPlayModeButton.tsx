import {useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent} from 'react';
import {createPortal} from 'react-dom';
import {ListOrdered, Repeat, Repeat1, Shuffle} from 'lucide-react';
import type {RepeatMode} from '../core/types';
import './RadialPlayModeButton.css';

export type PlayModeOptionId = 'order' | 'list' | 'single' | 'shuffle';
export type RadialPlayModeOption = {
  id: PlayModeOptionId;
  label: string;
  shortLabel: string;
  shuffle: boolean;
  repeat: RepeatMode;
};
export type RadialPlayModeButtonProps = {
  shuffle: boolean;
  repeat: RepeatMode;
  variant: 'mobile' | 'desktop';
  disabled?: boolean;
  reduced?: boolean;
  onSelectMode: (next: Omit<RadialPlayModeOption, 'shortLabel'>) => void;
};

const options: RadialPlayModeOption[] = [
  {id:'order', label:'顺序播放', shortLabel:'顺序', shuffle:false, repeat:'off'},
  {id:'list', label:'列表循环', shortLabel:'循环', shuffle:false, repeat:'all'},
  {id:'single', label:'单曲循环', shortLabel:'单曲', shuffle:false, repeat:'one'},
  {id:'shuffle', label:'随机播放', shortLabel:'随机', shuffle:true, repeat:'all'},
];
const icons = {order:ListOrdered, list:Repeat, single:Repeat1, shuffle:Shuffle};

export function resolvePlaybackModeKey(shuffle: boolean, repeat: RepeatMode): PlayModeOptionId {
  return shuffle ? 'shuffle' : repeat === 'one' ? 'single' : repeat === 'off' ? 'order' : 'list';
}

export function playbackModePayload(key: PlayModeOptionId) {
  const {shuffle, repeat} = options.find(option => option.id === key)!;
  return {shuffle, repeat};
}

type Point = {x:number; y:number};

// A 34° step at 108px gives 63px between centres, enough even for diagonal
// 44px square hit targets. Mirror the whole arc instead of clamping each item.
function orbit(anchor: Point, obstacles: DOMRect[]) {
  const inset = 32;
  const right = innerWidth - inset, bottom = innerHeight - inset;
  const side = anchor.x > innerWidth / 2 ? -1 : 1;
  let best: {points:Point[]; radius:number; sweep:number} | undefined;
  let fewest = Infinity;
  for (const vertical of [-1, 1]) {
    for (const [start, step, radius] of [[34,34,108], [42,32,116], [26,34,108], [38,34,108], [56,22,168], [18,34,108], [10,34,108]]) {
      const points = options.map((_, i) => {
        const angle = (start + step * i) * Math.PI / 180;
        return {x: side * radius * Math.cos(angle), y: vertical * radius * Math.sin(angle)};
      });
      const xs = points.map(p => p.x + anchor.x), ys = points.map(p => p.y + anchor.y);
      const dx = Math.max(0, inset - Math.min(...xs)) + Math.min(0, right - Math.max(...xs));
      const dy = Math.max(0, inset - Math.min(...ys)) + Math.min(0, bottom - Math.max(...ys));
      let cost = Math.hypot(dx, dy);
      for (const point of points) {
        point.x += dx;
        point.y += dy;
        const x = anchor.x + point.x, y = anchor.y + point.y;
        if (Math.hypot(point.x, point.y) < 54) cost += 1000;
        for (const r of obstacles) {
          if (x > r.left - 24 && x < r.right + 24 && y > r.top - 24 && y < r.bottom + 24) cost += 200;
        }
      }
      const arc = {points, radius, sweep:side === vertical ? 1 : 0};
      if (cost === 0) return arc;
      if (cost < fewest) { fewest = cost; best = arc; }
    }
  }
  return best!;
}

export default function RadialPlayModeButton({
  shuffle, repeat, variant, disabled, reduced, onSelectMode,
}: RadialPlayModeButtonProps) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<'closed' | 'open' | 'closing'>('closed');
  const open = phase === 'open' && !disabled;
  const current = resolvePlaybackModeKey(shuffle, repeat);
  const Icon = icons[current];
  const title = '播放模式 · ' + options.find(o => o.id === current)!.label;

  function close(restore = true) {
    if (restore) trigger.current?.focus({preventScroll:true});
    setPhase(reduced || matchMedia('(prefers-reduced-motion: reduce)').matches ||
      trigger.current?.closest('[data-reduced=true]') ? 'closed' : 'closing');
  }

  useLayoutEffect(() => {
    if (disabled) { setPhase('closed'); return; }
    if (phase === 'closing') {
      const timer = window.setTimeout(() => setPhase('closed'), 170);
      return () => clearTimeout(timer);
    }
    if (!open) return;
    const button = trigger.current!, panel = menu.current!;
    const host = button.closest('[role=tabpanel]') ?? button.parentElement!;
    const items = [...panel.querySelectorAll('button')];
    const styles = getComputedStyle(button);
    for (const name of ['--radial-ink','--radial-surface','--radial-tint']) {
      panel.style.setProperty(name, styles.getPropertyValue(name));
    }
    panel.dataset.reduced = String(!!reduced || !!button.closest('[data-reduced=true]'));
    function position() {
      const r = button.getBoundingClientRect();
      const anchor = {x:r.x + r.width/2, y:r.y + r.height/2};
      const obstacles = [...host.querySelectorAll('button,input,.island-progress,.m-island-seek')].filter(node => node !== button)
        .map(node => node.getBoundingClientRect()).filter(rect => rect.width && rect.height);
      const {points, radius, sweep} = orbit(anchor, obstacles);
      const first = points[0], last = points[points.length-1];
      panel.querySelector('path')!.setAttribute('d',
        `M ${first.x} ${first.y} A ${radius} ${radius} 0 0 ${sweep} ${last.x} ${last.y}`);
      panel.style.left = anchor.x + 'px';
      panel.style.top = anchor.y + 'px';
      items.forEach((item, i) => {
        item.style.setProperty('--radial-x', points[i].x + 'px');
        item.style.setProperty('--radial-y', points[i].y + 'px');
      });
    }
    // Layout transitions can move the trigger without resizing the tab panel.
    let frame = 0;
    let lastX = NaN, lastY = NaN;
    function followTrigger() {
      const r = button.getBoundingClientRect();
      if (!r.width || !r.height) { setPhase('closed'); return; }
      const x = r.x + r.width / 2, y = r.y + r.height / 2;
      if (lastX !== x || lastY !== y) {
        lastX = x;
        lastY = y;
        position();
      }
      frame = requestAnimationFrame(followTrigger);
    }
    followTrigger();
    items.find(item => item.getAttribute('aria-checked') === 'true')?.focus({preventScroll:true});
    const observer = new ResizeObserver(position);
    observer.observe(host);
    const controller = new AbortController();
    const capture = {capture:true, signal:controller.signal};
    const dismiss = () => {
      if (panel.contains(document.activeElement)) button.focus({preventScroll:true});
      setPhase('closed');
    };
    function outside(event: Event) {
      const path = event.composedPath();
      if (!path.includes(button) && !path.includes(panel)) close(false);
    }
    window.addEventListener('pointerdown', outside, capture);
    window.addEventListener('click', outside, capture);
    window.addEventListener('focusin', outside, capture);
    window.addEventListener('scroll', dismiss, capture);
    window.addEventListener('resize', dismiss, capture);
    window.addEventListener('blur', dismiss, {signal:controller.signal});
    window.visualViewport?.addEventListener('resize', dismiss, capture);
    return () => { cancelAnimationFrame(frame); observer.disconnect(); controller.abort(); };
  }, [open, phase, disabled, reduced]);

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    event.stopPropagation();
    if (event.key === 'Tab') {
      event.preventDefault();
      const button = trigger.current!;
      const region = button.closest('[role=region]') ?? button.parentElement!;
      const targets = [...region.querySelectorAll<HTMLElement>('button,input,select,textarea,a[href],[tabindex]')]
        .filter(node => node.tabIndex >= 0 && !node.matches(':disabled') && !node.closest('[inert],[aria-hidden=true]') &&
          node.getClientRects().length && getComputedStyle(node).visibility === 'visible');
      const next = targets.indexOf(button) + (event.shiftKey ? -1 : 1);
      close(false);
      (targets[(next + targets.length) % targets.length] ?? button).focus({preventScroll:true});
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    const items = [...event.currentTarget.querySelectorAll('button')];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = {ArrowLeft:index-1, ArrowUp:index-1, ArrowRight:index+1, ArrowDown:index+1,
      Home:0, End:items.length-1}[event.key];
    if (next === undefined) return;
    event.preventDefault();
    items[(next + items.length) % items.length].focus({preventScroll:true});
  }

  return <>
    <button type="button" ref={trigger} className={(variant === 'mobile' ? 'm-island-icon' : 'island-icon') + ' radial-mode-trigger'}
      data-mode={current} title={title} aria-label={title} aria-haspopup="menu" disabled={disabled}
      aria-expanded={open} aria-controls={open ? id : undefined}
      onKeyDown={event => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault(); event.stopPropagation(); setPhase('open');
        }
      }}
      onClick={event => { event.stopPropagation(); if (open) close(); else setPhase('open'); }}>
      <Icon size={variant === 'mobile' ? 18 : 17} aria-hidden/>
    </button>
    {/* A non-modal dialog owns Escape while the island's useDialogFocus is active.
        Only the four choices intercept pointer events. */}
    {phase !== 'closed' && !disabled && createPortal(
      <dialog open className="radial-mode-layer" aria-label="选择播放模式" inert={!open}>
        <div ref={menu} id={id} role="menu" aria-label="播放模式" className="radial-mode-menu"
          data-phase={phase} onKeyDown={navigate}>
          <svg className="radial-mode-orbit" aria-hidden width="1" height="1"><path/></svg>
          {options.map(({id:key, label, shortLabel}, i) => {
            const Glyph = icons[key];
            return <button key={key} type="button" role="menuitemradio" tabIndex={-1}
              aria-label={label} aria-checked={key === current} data-mode={key}
              style={{'--radial-delay':i*28+'ms'} as CSSProperties}
              onClick={event => {
                event.stopPropagation();
                close();
                onSelectMode({id:key, label, ...playbackModePayload(key)});
              }}>
              <span><Glyph size={16} aria-hidden/>{shortLabel}</span>
            </button>;
          })}
        </div>
      </dialog>, document.body)}
  </>;
}
