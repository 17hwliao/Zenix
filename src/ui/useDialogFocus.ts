import { useEffect, useRef } from 'react';
export function useDialogFocus<T extends HTMLElement = HTMLElement>(open: boolean, close: () => void) {
  const ref = useRef<T>(null), restoreFrame = useRef(0), closeRef = useRef(close);
  // A lazily mounted modal renders before autofocus moves focus into it. Capture
  // the trigger during render so focus can return to the control that opened it.
  const returnTarget = useRef<HTMLElement | null>(
    typeof document === 'undefined' ? null : document.activeElement as HTMLElement | null,
  );
  closeRef.current = close;
  useEffect(() => {
    if (open) return;
    const remember = (event: FocusEvent) => {
      if (event.target instanceof HTMLElement && !ref.current?.contains(event.target)) returnTarget.current = event.target;
    };
    document.addEventListener('focusin', remember, true);
    return () => document.removeEventListener('focusin', remember, true);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    cancelAnimationFrame(restoreFrame.current);
    const previous = returnTarget.current ?? document.activeElement as HTMLElement | null; ref.current?.focus({ preventScroll: true });
    const key = (event: KeyboardEvent) => {
      if(document.activeElement instanceof Element && document.activeElement.closest('dialog[open]')) return;
      if(document.activeElement instanceof Element && document.activeElement.closest('.zenix-select-menu, .glass-sheet')) return;
      if (event.key === 'Escape' && document.querySelector('.listening-lyric-controls[open], .pure-side-dock.is-open')) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); closeRef.current(); return; }
      if (event.key !== 'Tab') return;
      const nodes = [...(ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),textarea,select:not(:disabled),[tabindex="0"]') || [])]
        .filter(node => !node.closest('[inert],[aria-hidden="true"]') && node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden');
      if (!nodes.length) return;
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || document.activeElement === ref.current)) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('keydown', key, true);
      restoreFrame.current = requestAnimationFrame(() => {
        if (previous?.isConnected && !previous.closest('[inert]')) previous.focus({preventScroll: true});
      });
    };
  }, [open]);
  return ref;
}
