import {useEffect, useMemo, useRef, useState, type CSSProperties} from 'react';
// Reuse Zenix's scoped CARD_HOVER handler, including its keyboard, mute and teardown guards.
import {useKaraokeFeedback as useCardHover} from '../karaoke/useKaraokeFeedback';
import type {Stats} from '../../ui/MusicTools';
import {analyzeHabits, catalog, periodRange} from './habitsAnalytics';
import {
  clarities,
  defaultOrder,
  goals,
  noteBadges,
  slots,
  themes,
  type GlassClarity,
  type LayoutMode,
  type ListeningProps,
  type NoteBadge,
  type Period,
  type PlacementScope,
  type Preferences,
  type Theme,
  type Widget,
  type WidgetPlacement,
} from './types';

const key = 'zenix.homeWidgets.v1';

export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export const defaultPreferences: Preferences = {
  enabled: {
    'holo-card': true,
    habits: true,
    wrapped: true,
    'top-track': true,
    'now-playing': false,
    'quick-note': false,
    'sleep-timer': false,
    'desktop-widget': false,
    'playlist-share': false,
  },
  order: [...defaultOrder],
  layoutMode: 'grid',
  snapGrid: true,
  cardScale: 1,
  clarity: 'balanced',
  goal: 60,
  preferred: '随心',
  signature: '',
  theme: 'prism',
  noteTitle: '今日心情',
  noteBody: '把喜欢的旋律贴在首页',
  noteBadge: 'spark',
  placements: {desktop: {}, mobile: {}},
};

function cleanOrder(raw: unknown): Widget[] {
  const seen = new Set<Widget>();
  const out: Widget[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string' && (defaultOrder as string[]).includes(item) && !seen.has(item as Widget)) {
        seen.add(item as Widget);
        out.push(item as Widget);
      }
    }
  }
  for (const id of defaultOrder) {
    if (!seen.has(id)) out.push(id);
  }
  return out;
}

function cleanScopePlacements(raw: unknown): Partial<Record<Widget, WidgetPlacement>> {
  const out: Partial<Record<Widget, WidgetPlacement>> = {};
  if (!raw || typeof raw !== 'object') return out;
  const record = raw as Record<string, unknown>;
  for (const id of defaultOrder) {
    const entry = record[id];
    if (!entry || typeof entry !== 'object') continue;
    const {x, y, size, z} = entry as Record<string, unknown>;
    if (
      typeof x === 'number' && Number.isFinite(x) &&
      typeof y === 'number' && Number.isFinite(y) &&
      typeof size === 'number' && Number.isFinite(size)
    ) {
      out[id] = {
        x: Math.round(clamp(x, 0, 100) * 100) / 100,
        y: Math.round(clamp(y, 0, 100) * 100) / 100,
        size: Math.round(clamp(size, 112, 260)),
        z: typeof z === 'number' && Number.isFinite(z) ? Math.round(clamp(z, 1, 999)) : 1,
      };
    }
  }
  return out;
}

function read(): Preferences {
  try {
    const data = JSON.parse(localStorage.getItem(key) || '{}');
    const enabled = {...defaultPreferences.enabled};
    for (const id of defaultOrder) {
      enabled[id] = typeof data.enabled?.[id] === 'boolean' ? data.enabled[id] : defaultPreferences.enabled[id];
    }
    const layoutMode: LayoutMode = data.layoutMode === 'free' ? 'free' : 'grid';
    const clarity: GlassClarity = typeof data.clarity === 'string' && Object.hasOwn(clarities, data.clarity)
      ? (data.clarity as GlassClarity) : 'balanced';
    const noteBadge: NoteBadge = typeof data.noteBadge === 'string' && Object.hasOwn(noteBadges, data.noteBadge)
      ? (data.noteBadge as NoteBadge) : 'spark';
    const scaleRaw = typeof data.cardScale === 'number' && Number.isFinite(data.cardScale) ? data.cardScale : 1;
    const placements: Record<PlacementScope, Partial<Record<Widget, WidgetPlacement>>> = {
      desktop: cleanScopePlacements(data.placements?.desktop),
      mobile: cleanScopePlacements(data.placements?.mobile),
    };
    return {
      enabled,
      order: cleanOrder(data.order),
      layoutMode,
      snapGrid: typeof data.snapGrid === 'boolean' ? data.snapGrid : true,
      cardScale: Math.round(clamp(scaleRaw, 0.7, 1.36) * 100) / 100,
      clarity,
      goal: goals.includes(data.goal) ? data.goal : 60,
      preferred: slots.includes(data.preferred) ? data.preferred : '随心',
      signature: typeof data.signature === 'string' ? data.signature.slice(0, 32) : '',
      theme: typeof data.theme === 'string' && Object.hasOwn(themes, data.theme) ? (data.theme as Theme) : 'prism',
      noteTitle: typeof data.noteTitle === 'string' ? data.noteTitle.slice(0, 16) : defaultPreferences.noteTitle,
      noteBody: typeof data.noteBody === 'string' ? data.noteBody.slice(0, 60) : defaultPreferences.noteBody,
      noteBadge,
      placements,
    };
  } catch {
    return defaultPreferences;
  }
}

function persist(next: Preferences) {
  localStorage.setItem(key, JSON.stringify(next));
  window.dispatchEvent(new Event(key));
}

export function setHomeWidgetEnabled(id: Widget, enabled: boolean) {
  const current = read();
  persist({...current, enabled: {...current.enabled, [id]: enabled}});
}

export function usePreferences() {
  const [prefs, set] = useState(read);
  const [failed, setFailed] = useState(false);
  const latestRef = useRef(prefs);
  latestRef.current = prefs;
  useEffect(() => {
    const refresh = () => {
      const fresh = read();
      latestRef.current = fresh;
      set(fresh);
    };
    window.addEventListener(key, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(key, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);
  function update(patch: Partial<Preferences> | ((current: Preferences) => Preferences)) {
    const next = typeof patch === 'function' ? patch(latestRef.current) : {...latestRef.current, ...patch};
    latestRef.current = next;
    set(next);
    try {
      persist(next);
      setFailed(false);
      return true;
    } catch {
      setFailed(true);
      return false;
    }
  }
  return {prefs, update, failed};
}

export function palette(theme: Theme, cardScale?: number) {
  const [, a, b, c] = themes[theme];
  return {
    '--hw-a': a,
    '--hw-b': b,
    '--hw-c': c,
    ...(cardScale !== undefined ? {'--hw-scale': String(cardScale)} : {}),
  } as CSSProperties;
}

export function useHabits(props: ListeningProps, goal: number, period: Period) {
  const {personal, tracks, currentTrack, queue, invokeStats} = props;
  const index = useMemo(() => catalog(props), [personal, tracks, currentTrack, queue]);
  const latest = useRef(invokeStats);
  useEffect(() => { latest.current = invokeStats; }, [invokeStats]);
  const [result, set] = useState<{period: Period; stats: Stats | null; error: boolean}>();
  useEffect(() => {
    let active = true, pending = false;
    async function load() {
      if (pending) return;
      pending = true;
      try {
        const value = latest.current
          ? await latest.current(period)
          : await window.yzqxy?.companion?.invoke({operation: 'stats', ...periodRange(period)}) as Stats | undefined;
        if (active) {
          set({
            period,
            stats: value && value.seconds > 0 && Array.isArray(value?.days) && Array.isArray(value?.topTracks) && Array.isArray(value?.topArtists) ? value : null,
            error: false,
          });
        }
      } catch {
        if (active) set(old => ({period, stats: old?.period === period ? old.stats : null, error: true}));
      } finally {
        pending = false;
      }
    }
    void load();
    const refresh = () => { if (!document.hidden) void load(); };
    const timer = setInterval(refresh, 30000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [period, currentTrack?.id]);
  const valid = result?.period === period ? result : null;
  const data = useMemo(() => analyzeHabits(valid?.stats ?? null, props, goal, period, new Date(), index), [valid, personal, index, goal, period]);
  return {...data, note: !valid ? '正在读取聆听记录…' : (valid.error ? '统计暂不可用 · ' : '') + data.note};
}

export function useModal() {
  const ref = useRef<HTMLDialogElement>(null);
  useCardHover(ref);
  useEffect(() => {
    const dialog = ref.current!;
    const previous = document.activeElement as HTMLElement | null;
    dialog.showModal();
    return () => {
      dialog.close();
      previous?.focus({preventScroll: true});
    };
  }, []);
  return ref;
}
