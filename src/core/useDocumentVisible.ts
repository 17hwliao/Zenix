import { useSyncExternalStore } from 'react';
const listeners = new Set<() => void>();
let nativeVisible = true;
let stopNative: (() => void) | undefined;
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
    let receivedEvent = false;
    document.addEventListener('visibilitychange', notify);
    stopNative = window.yzqxy?.window?.onVisibilityChanged?.(visible => {
      receivedEvent = true;
      nativeVisibility(visible);
    });
    void window.yzqxy?.window?.isVisible?.().then(visible => {
      if (generation === current && !receivedEvent) nativeVisibility(visible);
    }).catch(() => {});
  }
  return () => {
    listeners.delete(callback);
    if (!listeners.size) {
      generation++;
      document.removeEventListener('visibilitychange', notify);
      stopNative?.();
      stopNative = undefined;
    }
  };
};
const snapshot = () => document.visibilityState !== 'hidden' && nativeVisible;
export const useDocumentVisible = () => useSyncExternalStore(subscribe, snapshot, () => true);
