import {useMemo, useSyncExternalStore} from 'react';

const key = 'zenix.feature-usage.v1';
const changed = 'zenix:feature-usage';
const week = 7 * 86400000;
type Usage = {count: number; last: number};

function snapshot() {
  try { return localStorage.getItem(key) ?? ''; }
  catch { return ''; }
}

function read(raw: string) {
  const entries = new Map<string, Usage>();
  if (!raw) return entries;
  try {
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return entries;
    for (const [id, value] of Object.entries(data)) {
      const row = value as Usage;
      if (Number.isSafeInteger(row?.count) && row.count > 0 && Number.isSafeInteger(row.last) && row.last >= 0) {
        entries.set(id, {count: row.count, last: row.last});
      }
    }
  } catch { /* A corrupt preference must not block navigation. */ }
  return entries;
}

export function recordFeatureUsage(id: string) {
  if (!id || id.length > 80) return;
  const usage = read(snapshot());
  const count = Math.min(Number.MAX_SAFE_INTEGER, 1 + (usage.get(id)?.count ?? 0));
  usage.set(id, {count, last: Date.now()});
  try { localStorage.setItem(key, JSON.stringify(Object.fromEntries(usage))); }
  catch { return; }
  window.dispatchEvent(new Event(changed));
}

function ordered<T extends {id: string}>(items: readonly T[], raw: string) {
  const usage = read(raw);
  const now = Date.now();
  // A fresh visit adds up to two clicks of weight, halving every week.
  const score = ({id}: T) => {
    const hit = usage.get(id);
    return hit ? hit.count + 2 ** (1 - Math.max(0, now - hit.last) / week) : 0;
  };
  return [...items].sort((a, b) => score(b) - score(a));
}

export function sortFeaturesByUsage<T extends {id: string}>(items: readonly T[]) {
  return ordered(items, snapshot());
}

function subscribe(update: () => void) {
  const storage = (event: StorageEvent) => {
    if (event.key === key || event.key === null) update();
  };
  window.addEventListener('storage', storage);
  window.addEventListener(changed, update);
  return () => {
    window.removeEventListener('storage', storage);
    window.removeEventListener(changed, update);
  };
}

export function useFeatureUsageOrder<T extends {id: string}>(items: readonly T[]) {
  const raw = useSyncExternalStore(subscribe, snapshot, () => '');
  return useMemo(() => ordered(items, raw), [items, raw]);
}
