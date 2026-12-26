import {useEffect, useState} from 'react';

export type AndroidKaraokeAnalysisMode = 'fast' | 'accurate' | 'powersave';

export interface AndroidKaraokeSettings {
  analysisMode: AndroidKaraokeAnalysisMode;
}

export const ANDROID_KARAOKE_SETTINGS_KEY = 'zenix.karaoke.android.settings.v1';
const SETTINGS_EVENT = 'zenix-android-karaoke-settings';

export const ANDROID_KARAOKE_MODES: readonly {
  readonly value: AndroidKaraokeAnalysisMode;
  readonly label: string;
  readonly badge: string;
  readonly description: string;
}[] = Object.freeze([
  {
    value: 'fast',
    label: '快速模式（推荐）',
    badge: '双段并行',
    description: '合并声道并双段并行提取主唱音高，大幅缩短手机首次分析耗时，适合绝大多数歌曲。',
  },
  {
    value: 'accurate',
    label: '标准双声道',
    badge: '独立声道',
    description: '左右声道分别分离人声，耗时约翻倍，适合人声偏向单侧耳道的特殊录音。',
  },
  {
    value: 'powersave',
    label: '省电低发热',
    badge: '低功耗',
    description: '限制后台运算线程数以减少手机发热和耗电，适合电量偏低或边充电边练唱。',
  },
]);

export function normalizeAndroidKaraokeMode(value: unknown): AndroidKaraokeAnalysisMode {
  return value === 'accurate' || value === 'powersave' ? value : 'fast';
}

export function readAndroidKaraokeSettings(): AndroidKaraokeSettings {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(ANDROID_KARAOKE_SETTINGS_KEY);
    if (!raw) return {analysisMode: 'fast'};
    const parsed = JSON.parse(raw) as Partial<AndroidKaraokeSettings> | null;
    return {analysisMode: normalizeAndroidKaraokeMode(parsed?.analysisMode)};
  } catch {
    return {analysisMode: 'fast'};
  }
}

export function writeAndroidKaraokeSettings(patch: Partial<AndroidKaraokeSettings>): AndroidKaraokeSettings {
  const current = readAndroidKaraokeSettings();
  const next: AndroidKaraokeSettings = {
    analysisMode: normalizeAndroidKaraokeMode(patch.analysisMode ?? current.analysisMode),
  };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(ANDROID_KARAOKE_SETTINGS_KEY, JSON.stringify(next));
    }
  } catch {}
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SETTINGS_EVENT, {detail: next}));
  }
  return next;
}

export function androidKaraokeModeMeta(mode: AndroidKaraokeAnalysisMode) {
  return ANDROID_KARAOKE_MODES.find(item => item.value === mode) ?? ANDROID_KARAOKE_MODES[0];
}

export function useAndroidKaraokeSettings(): [
  AndroidKaraokeSettings,
  (patch: Partial<AndroidKaraokeSettings>) => void,
] {
  const [settings, setSettings] = useState<AndroidKaraokeSettings>(() => readAndroidKaraokeSettings());
  useEffect(() => {
    const refresh = () => setSettings(readAndroidKaraokeSettings());
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === ANDROID_KARAOKE_SETTINGS_KEY) refresh();
    };
    window.addEventListener(SETTINGS_EVENT, refresh);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(SETTINGS_EVENT, refresh);
      window.removeEventListener('storage', onStorage);
    };
  }, []);
  return [settings, patch => setSettings(writeAndroidKaraokeSettings(patch))];
}
