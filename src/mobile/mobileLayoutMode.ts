import { useSyncExternalStore } from 'react';

export type MobileLayoutMode = 'island' | 'classic';

const LAYOUT_KEY = 'zenix.mobileLayout.v1';
const TOUR_KEY = 'zenix.mobileIslandTour.v2';
const LAYOUT_EVENT = 'zenix-mobile-layout';

export function readMobileLayoutMode(): MobileLayoutMode {
  try {
    return localStorage.getItem(LAYOUT_KEY) === 'classic' ? 'classic' : 'island';
  } catch {
    return 'island';
  }
}

export function writeMobileLayoutMode(mode: MobileLayoutMode): void {
  try {
    localStorage.setItem(LAYOUT_KEY, mode);
  } catch {
    // Ignore storage quota or private-mode errors.
  }
  window.dispatchEvent(new Event(LAYOUT_EVENT));
}

function subscribeMobileLayoutMode(callback: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (!event.key || event.key === LAYOUT_KEY) callback();
  };
  window.addEventListener(LAYOUT_EVENT, callback);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(LAYOUT_EVENT, callback);
    window.removeEventListener('storage', onStorage);
  };
}

export function useMobileLayoutMode(): MobileLayoutMode {
  return useSyncExternalStore(subscribeMobileLayoutMode, readMobileLayoutMode, () => 'island');
}

export function readMobileIslandTourDone(): boolean {
  try {
    return localStorage.getItem(TOUR_KEY) === 'done';
  } catch {
    return true;
  }
}

export function markMobileIslandTourDone(): void {
  try {
    localStorage.setItem(TOUR_KEY, 'done');
  } catch {
    // Ignore storage errors.
  }
}

export function resetMobileIslandTour(): void {
  try {
    localStorage.removeItem(TOUR_KEY);
  } catch {
    // Ignore storage errors.
  }
}
