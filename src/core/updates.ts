import { Capacitor, registerPlugin } from '@capacitor/core';
import { automaticUpdateScheduler } from './updateScheduler';
export type UpdateState = {
  status: 'idle' | 'checking' | 'unpublished' | 'current' | 'available' | 'downloading' | 'paused' | 'ready' | 'installing' | 'error';
  currentVersion: string;
  currentBuild?: number;
  version?: string;
  build?: number;
  channel?: string;
  message: string;
  progress: number;
  notes?: string;
  downloadedBytes?: number;
  totalBytes?: number;
  resumedBytes?: number;
  segmentIndex?: number;
  segmentCount?: number;
  resumable?: boolean;
  cached?: boolean;
  hasPendingPartial?: boolean;
};
export type UpdateRequest = { operation: 'state' | 'check' | 'download' | 'pause' | 'cancel' | 'install' | 'sourceBundle'; channel?: string; url?: string };
export type UpdatePreferences = { automatic: boolean; autoDownload: boolean; channel: 'stable' | 'preview' };
const plugin = registerPlugin<{ invoke(options: { action: string; payload: UpdateRequest }): Promise<{ value: unknown }> }>('ZenixNative');
let pending = 0;
export const updatesBusy = () => pending > 0;
export const updateSupported = () => Boolean(window.yzqxy?.updates || Capacitor.isNativePlatform());
export const updateIsIOS = () => Capacitor.getPlatform() === 'ios';
export function formatUpdateBytes(bytes?: number) {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${Math.round(bytes)} B`;
}
// A cache scan after restart cannot tell an interrupted download from a user's pause.
const heldBuilds = new Map<string, string>();
function applyDownloadIntent(operation: UpdateRequest['operation'], state: UpdateState): UpdateState {
  if (!state?.channel || !state.build) return state;
  const key = 'zenix.updates.hold.' + state.channel;
  const build = String(state.build);
  if (operation === 'pause' || operation === 'cancel') {
    const intent = operation + ':' + build;
    heldBuilds.set(key, intent);
    try { localStorage.setItem(key, intent); } catch { /* A session hold still works. */ }
  } else if (state.status === 'available' || (state.status === 'error' && state.resumable)) {
    let held = heldBuilds.get(key);
    try { held ??= localStorage.getItem(key) ?? ''; } catch { /* Storage is optional. */ }
    if (held === 'pause:' + build || held === 'cancel:' + build) {
      const message = held.startsWith('cancel:') ? '下载已取消，已保留进度，可手动继续下载' : '下载已暂停，进度已保留，可手动继续下载';
      return { ...state, status: 'paused', message };
    }
  }
  return state;
}
export async function invokeUpdate<T = UpdateState>(request: UpdateRequest): Promise<T> {
  if (request.operation === 'download') {
    const key = 'zenix.updates.hold.' + (request.channel || updatePreferences().channel);
    heldBuilds.set(key, '');
    try { localStorage.removeItem(key); } catch { /* Keep the in-memory choice. */ }
  }
  const long = ['check', 'download', 'install'].includes(request.operation);
  if (long) { pending++; window.dispatchEvent(new Event('zenix-update-state')); }
  try {
    let value: unknown;
    if (window.yzqxy?.updates) value = await window.yzqxy.updates.invoke(request);
    else if (Capacitor.isNativePlatform()) value = (await plugin.invoke({ action: 'updates', payload: request })).value;
    else throw new Error('请在安装后的 Zenix 应用中使用此功能');
    if (request.operation === 'check' && ['available', 'current', 'ready'].includes((value as UpdateState).status)) {
      try { localStorage.setItem(`zenix.updates.lastCheck.${request.channel || 'stable'}`, String(Date.now())); } catch { /* Storage failure cannot turn a successful check into an error. */ }
    }
    if (request.operation === 'sourceBundle' || updateIsIOS()) return value as T;
    return applyDownloadIntent(request.operation, value as UpdateState) as T;
  } finally { if (long) { pending--; window.dispatchEvent(new Event('zenix-update-state')); } }
}
export function updatePreferences(): UpdatePreferences {
  try { const saved = JSON.parse(localStorage.getItem('zenix.updates') || '{}'); return { automatic: saved.automatic !== false, autoDownload: saved.autoDownload !== false, channel: saved.channel === 'preview' ? 'preview' : 'stable' }; }
  catch { return { automatic: true, autoDownload: true, channel: 'stable' }; }
}
export function saveUpdatePreferences(value: UpdatePreferences) { localStorage.setItem('zenix.updates', JSON.stringify(value)); window.dispatchEvent(new Event('zenix-update-preferences')); }
export function startAutomaticUpdates() {
  if (!updateSupported()) return () => {};
  const desktop = Boolean(window.yzqxy?.updates);
  const scheduler = automaticUpdateScheduler({ now: Date.now, allowed: () => navigator.onLine && (desktop || !document.hidden), busy: updatesBusy,
    preferences: updatePreferences,
    lastCheck: channel => { try { return Number(localStorage.getItem(`zenix.updates.lastCheck.${channel}`) || 0); } catch { return 0; } },
    check: channel => invokeUpdate({ operation: 'check', channel }), state: () => invokeUpdate({ operation: 'state' }),
    download: () => invokeUpdate({ operation: 'download' }), canDownload: () => !updateIsIOS(),
    setTimer: (callback, delay) => window.setTimeout(callback, delay), clearTimer: timer => window.clearTimeout(timer),
  });
  const onVisible = () => scheduler.wake(!document.hidden);
  const onOnline = () => scheduler.wake(true);
  document.addEventListener('visibilitychange', onVisible); window.addEventListener('online', onOnline);
  window.addEventListener('zenix-update-preferences', scheduler.preferencesChanged);
  return () => { scheduler.stop(); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('online', onOnline); window.removeEventListener('zenix-update-preferences', scheduler.preferencesChanged); };
}
