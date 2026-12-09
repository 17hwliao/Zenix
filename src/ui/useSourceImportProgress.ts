import { useEffect, useRef, useState } from 'react';

export type SourceImportProgress = {
  target: string;
  message: string;
  presetKey?: string;
  installing?: boolean;
};

/** Cancelling releases the UI immediately; callers discard any late preview token. */
export function useSourceImportProgress(setBusy: (busy: boolean) => void) {
  const [importProgress, setImportProgress] = useState<SourceImportProgress | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const importEpochRef = useRef(0), active = useRef(false);
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const returnFocus = useRef<HTMLElement | null>(null);
  const focusFrame = useRef<number | undefined>(undefined);
  const stopTimer = () => { clearInterval(timer.current); timer.current = undefined; };
  useEffect(() => () => {
    ++importEpochRef.current; active.current = false; stopTimer();
    if (focusFrame.current !== undefined) cancelAnimationFrame(focusFrame.current);
  }, []);
  const isCurrentImport = (epoch: number) => active.current && epoch === importEpochRef.current;
  const beginImport = (progress: SourceImportProgress) => {
    if (active.current) return null;
    if (focusFrame.current !== undefined) cancelAnimationFrame(focusFrame.current);
    const epoch = ++importEpochRef.current, started = Date.now();
    active.current = true;
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setBusy(true); setElapsed(0); setImportProgress(progress);
    stopTimer();
    timer.current = setInterval(() => {
      if (isCurrentImport(epoch)) setElapsed(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return epoch;
  };
  const updateImport = (epoch: number, progress: SourceImportProgress) => {
    if (isCurrentImport(epoch)) setImportProgress(progress);
  };
  const finishImport = (epoch: number) => {
    if (!isCurrentImport(epoch)) return;
    active.current = false; stopTimer(); setImportProgress(null); setBusy(false);
  };
  const cancelActiveImport = () => {
    ++importEpochRef.current; active.current = false; stopTimer();
    setImportProgress(null); setBusy(false);
    focusFrame.current = requestAnimationFrame(() => {
      const target = returnFocus.current;
      if (target?.isConnected && !target.matches(':disabled') && !target.closest('[inert]')) target.focus({ preventScroll: true });
    });
  };
  return { importProgress, elapsed, beginImport, updateImport, isCurrentImport, finishImport, cancelActiveImport };
}
