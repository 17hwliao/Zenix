import {useSyncExternalStore} from 'react';

export type DesktopLayoutMode = 'island' | 'classic';

const layoutKey = 'zenix.desktopLayout.v1';
const tourKey = 'zenix.islandTour.v1';
const changeEvent = 'zenix-desktop-layout-change';
const fallback = new Map<string, string>();

function read(key: string) {
  if (fallback.has(key)) return fallback.get(key);
  try { return localStorage.getItem(key); } catch { return null; }
}

function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
    fallback.delete(key);
  } catch {
    // Keep the current window usable when storage is disabled or full.
    fallback.set(key, value);
  }
}

export function readDesktopLayoutMode(): DesktopLayoutMode {
  return read(layoutKey) === 'classic' ? 'classic' : 'island';
}

export function writeDesktopLayoutMode(mode: DesktopLayoutMode) {
  save(layoutKey, mode);
  window.dispatchEvent(new Event(changeEvent));
}

function subscribe(listener: () => void) {
  window.addEventListener(changeEvent, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(changeEvent, listener);
    window.removeEventListener('storage', listener);
  };
}

export function useDesktopLayoutMode() {
  return useSyncExternalStore(subscribe, readDesktopLayoutMode, () => 'island' as const);
}

export const hasCompletedIslandTour = () => read(tourKey) === 'done';
export const completeIslandTour = () => save(tourKey, 'done');
