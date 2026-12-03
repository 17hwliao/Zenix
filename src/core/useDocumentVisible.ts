import { useSyncExternalStore } from 'react';
const listeners = new Set<() => void>();
let nativeVisible = true;
let stopNative: (() => void) | undefined;
let generation = 0;
const notify = () => listeners.forEach(callback => callback());
const recheckNative = () => {
  void window.yzqxy?.window?.isVisible?.().then(visible => {
    nativeVisibility(visible);
  }).catch(() => {});
};
const nativeVisibility = (visible: boolean) => {
  nativeVisible = visible;
  document.documentElement.dataset.zenixWindowHidden = String(!visible);
  document.dispatchEvent(new Event('zenix-visual-visibility'));
  notify();
};
const subscribe = (callback: () => void) => {
  listeners.add(callback);
  let onDocumentVisibilityChange: () => void;
  let fallbackTimer: number | undefined;
  if (listeners.size === 1) {
    const current = ++generation;
    let receivedEvent = false;
    onDocumentVisibilityChange = () => {
      notify();
      if (document.visibilityState !== 'hidden') recheckNative();
    };
    window.addEventListener('focus', recheckNative);
    document.addEventListener('visibilitychange', onDocumentVisibilityChange);
    stopNative = window.yzqxy?.window?.onVisibilityChanged?.(visible => {
      receivedEvent = true;
      nativeVisibility(visible);
    });
    void window.yzqxy?.window?.isVisible?.().then(visible => {
      if (generation === current && !receivedEvent) nativeVisibility(visible);
    }).catch(() => {});
    fallbackTimer = window.setTimeout(recheckNative, 1500);
  }
  return () => {
    listeners.delete(callback);
    if (!listeners.size) {
      generation++;
      window.clearTimeout(fallbackTimer);
      document.removeEventListener('visibilitychange', onDocumentVisibilityChange);
      window.removeEventListener('focus', recheckNative);
      stopNative?.();
      stopNative = undefined;
    }
  };
};
const snapshot = () => document.visibilityState !== 'hidden' && nativeVisible;
export const useDocumentVisible = () => useSyncExternalStore(subscribe, snapshot, () => true);
