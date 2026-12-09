import { useSyncExternalStore } from 'react';
const listeners = new Set<() => void>();
let nativeVisible = true;
let stopNative: (() => void) | undefined;
let stopReads: (() => void) | undefined;
let generation = 0;
const notify = () => listeners.forEach(callback => callback());
const nativeVisibility = (visible: boolean) => {
  nativeVisible = visible;
  document.documentElement.dataset.zenixWindowHidden = String(!visible);
  document.dispatchEvent(new Event('zenix-visual-visibility'));
  notify();
};
const subscribe = (callback: () => void) => {
  listeners.add(callback);
  if (listeners.size === 1) {
    const current = ++generation;
    let nativeEvents = 0;
    let readRevision = 0;
    // A read that started before a newer native event must not override it.
    const readNative = () => {
      const revision = ++readRevision;
      const seen = nativeEvents;
      void window.yzqxy?.window?.isVisible?.().then(visible => {
        if (generation === current && nativeEvents === seen && revision === readRevision) nativeVisibility(visible);
      }).catch(() => {});
    };
    const onDocumentVisibilityChange = () => {
      notify();
      if (document.visibilityState !== 'hidden') readNative();
    };
    window.addEventListener('focus', readNative);
    document.addEventListener('visibilitychange', onDocumentVisibilityChange);
    stopNative = window.yzqxy?.window?.onVisibilityChanged?.(visible => {
      nativeEvents++;
      nativeVisibility(visible);
    });
    readNative();
    // A host that never emits visibility events still converges once.
    const fallbackTimer = window.setTimeout(readNative, 1500);
    stopReads = () => {
      window.clearTimeout(fallbackTimer);
      window.removeEventListener('focus', readNative);
      document.removeEventListener('visibilitychange', onDocumentVisibilityChange);
    };
  }
  return () => {
    listeners.delete(callback);
    if (!listeners.size) {
      generation++;
      stopReads?.();
      stopReads = undefined;
      stopNative?.();
      stopNative = undefined;
    }
  };
};
const snapshot = () => document.visibilityState !== 'hidden' && nativeVisible;
export const useDocumentVisible = () => useSyncExternalStore(subscribe, snapshot, () => true);
