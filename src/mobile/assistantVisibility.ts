import { useSyncExternalStore } from 'react';

// Start hidden so the realtime companion cannot paint over the first-run intro
// before MobileApp publishes its first effective surface state.
let suppressed = true;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot() {
  return suppressed;
}

export function setMobileAssistantSuppressed(next: boolean) {
  if (suppressed === next) return;
  suppressed = next;
  listeners.forEach(listener => listener());
}

export function useMobileAssistantSuppressed() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
