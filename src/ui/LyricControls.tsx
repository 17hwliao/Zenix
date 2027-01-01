import {useEffect, useRef, useState, useSyncExternalStore} from 'react';
import type { LyricDisplay } from '../core/listening';
import './ListeningTools.css';
import GlassSelect from './GlassSelect';

const BANNER_KEY = 'zenix.lyricBannerHidden.v1';
const BANNER_EVENT = 'zenix-lyric-banner-change';
function readBannerHidden() {
  try { return localStorage.getItem(BANNER_KEY) === '1'; } catch { return false; }
}
function subscribeBanner(listener: () => void) {
  window.addEventListener(BANNER_EVENT, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(BANNER_EVENT, listener);
    window.removeEventListener('storage', listener);
  };
}
export function useLyricBannerHidden() {
  return useSyncExternalStore(subscribeBanner, readBannerHidden, () => false);
}
export function setLyricBannerHidden(hidden: boolean) {
  try {
    if (hidden) localStorage.setItem(BANNER_KEY, '1');
    else localStorage.removeItem(BANNER_KEY);
  } catch { /* ignore storage restrictions */ }
  window.dispatchEvent(new Event(BANNER_EVENT));
}

export default function LyricControls({value, change, onHide, controlledOpen, onClose, extra}: {extra?: React.ReactNode; value: LyricDisplay; change: (patch: Partial<LyricDisplay>) => void; onHide?: () => void; controlledOpen?: boolean; onClose?: () => void}) {
  const panel = useRef<HTMLDetailsElement>(null);
  const controlled = controlledOpen !== undefined;
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlled ? controlledOpen : internalOpen;
  function close() {
    if (controlled) {
      onClose?.();
      return;
    }
    if (!panel.current) return;
    panel.current.open = false;
    setInternalOpen(false);
    panel.current.querySelector('summary')?.focus({preventScroll:true});
  }
  const closeRef = useRef(close);
  closeRef.current = close;
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (!(openRef.current || panel.current?.open) || event.key !== 'Escape' || event.defaultPrevented ||
        panel.current?.querySelector('[aria-haspopup="listbox"][aria-expanded="true"]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      closeRef.current();
    };
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, []);
  useEffect(() => {
    if (open && panel.current?.closest('.yz-lattice')) panel.current.querySelector('summary')?.focus({preventScroll:true});
  }, [open]);
  if (controlled && !controlledOpen) return null;
  const fields = <>
      {extra}
      <div className="listening-controls-grid">
    <label>歌词校正<span><button type="button" onClick={() => change({offset: Math.max(-30, Math.round((value.offset - .2) * 10) / 10)})}>提前 0.2s</button><output>{value.offset > 0 ? '+' : ''}{value.offset.toFixed(1)}s</output><button type="button" onClick={() => change({offset: Math.min(30, Math.round((value.offset + .2) * 10) / 10)})}>延后 0.2s</button><button type="button" onClick={() => change({offset: 0})}>重置</button></span></label>
    <label>字号<input aria-label="歌词字号" type="range" className="lyric-touch-range" min="18" max="44" value={value.fontSize}
      onPointerDown={event => {
        event.stopPropagation();
        try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* ignore */ }
        const rect = event.currentTarget.getBoundingClientRect();
        if (rect.width > 0) {
          const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
          change({fontSize: Math.max(18, Math.min(44, Math.round(18 + ratio * 26)))});
        }
      }}
      onPointerMove={event => {
        if (!event.buttons && event.pointerType === 'mouse') return;
        if (!event.currentTarget.hasPointerCapture?.(event.pointerId)) return;
        event.stopPropagation();
        const rect = event.currentTarget.getBoundingClientRect();
        if (rect.width > 0) {
          const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
          const next = Math.max(18, Math.min(44, Math.round(18 + ratio * 26)));
          if (next !== value.fontSize) change({fontSize: next});
        }
      }}
      onChange={event => change({fontSize: +event.target.value})}/></label>
    <label>行距<input aria-label="歌词行距" type="range" className="lyric-touch-range" min="1.2" max="2.6" step=".1" value={value.lineHeight}
      onPointerDown={event => {
        event.stopPropagation();
        try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* ignore */ }
        const rect = event.currentTarget.getBoundingClientRect();
        if (rect.width > 0) {
          const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
          const next = Math.max(1.2, Math.min(2.6, Math.round((1.2 + ratio * 1.4) * 10) / 10));
          change({lineHeight: next});
        }
      }}
      onPointerMove={event => {
        if (!event.buttons && event.pointerType === 'mouse') return;
        if (!event.currentTarget.hasPointerCapture?.(event.pointerId)) return;
        event.stopPropagation();
        const rect = event.currentTarget.getBoundingClientRect();
        if (rect.width > 0) {
          const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
          const next = Math.max(1.2, Math.min(2.6, Math.round((1.2 + ratio * 1.4) * 10) / 10));
          if (next !== value.lineHeight) change({lineHeight: next});
        }
      }}
      onChange={event => change({lineHeight: +event.target.value})}/></label>
    <div className="listening-weight"><span>字重</span><GlassSelect label="歌词字重" value={String(value.weight)} options={[{value:'400',label:'常规'},{value:'600',label:'适中'},{value:'800',label:'加粗'}]} onChange={weight=>change({weight:Number(weight)})}/></div>
    <label className="listening-check"><input type="checkbox" checked={value.translation} onChange={event => change({translation: event.target.checked})}/>显示翻译</label>
    <label className="listening-check"><input type="checkbox" checked={value.focus} onChange={event => change({focus: event.target.checked})}/>突出当前句</label>
  </div><small>校正仅作用于当前歌曲版本，不修改音频或原歌词文件。</small>
  </>;
  return <>
    {open && <div className="listening-lyric-scrim" aria-hidden="true" onClick={close}/>}
    <details className="listening-lyric-controls" ref={panel} open={controlled ? true : undefined} onToggle={event => {
      if (controlled) {
        if (!event.currentTarget.open) onClose?.();
      } else {
        setInternalOpen(event.currentTarget.open);
      }
      event.currentTarget.scrollTop=0;
    }}>
      <summary onClick={controlled ? event => { event.preventDefault(); close(); } : undefined}><span>歌词设置与校正</span>
        {open ? <button type="button" className="lyric-close" aria-label="关闭歌词设置与校正"
          onClick={event=>{event.preventDefault(); event.stopPropagation(); close();}}>关闭 ×</button> :
          <span className="lyric-summary-actions">
            <span className="lyric-adjust">调整 ▾</span>
            {onHide && <button type="button" className="lyric-banner-dismiss" aria-label="关闭歌词设置与校正横幅" title="隐藏横幅"
              onClick={event=>{event.preventDefault(); event.stopPropagation(); onHide();}}>×</button>}
          </span>}
      </summary>
      {extra ? <div className="lyric-options-scroll">{fields}</div> : fields}
    <div className="lyric-footer-actions">
      {onHide && <button type="button" className="lyric-hide-banner" onClick={()=>{close(); onHide();}}>隐藏此横幅</button>}
      <button type="button" className="lyric-done" onClick={close}>完成并关闭</button>
    </div>
    </details>
  </>;
}
