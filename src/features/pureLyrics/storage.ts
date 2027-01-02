import {useSyncExternalStore, useMemo} from 'react';
import {
  DIFFICULTY_META,
  MANGA_THEME_PRESETS,
  type MangaTheme,
  PURE_LYRICS_FX_LIST,
  type MedalTier,
  type PureLyricsPrefs,
  type RhythmDifficulty,
  type RhythmRecord,
} from './types';
export {DIFFICULTY_META, PURE_LYRICS_FX_LIST};
export const DEFAULT_KEY_BINDINGS = {
  easy: ['KeyD', 'Space', 'KeyK'],
  normal: ['KeyD', 'KeyF', 'KeyJ', 'KeyK'],
  hard: ['KeyS', 'KeyD', 'KeyF', 'KeyJ', 'KeyK', 'KeyL'],
};
export const MEDAL_META = {
  bronze: {name: '铜音徽章', rank: 'B', color: '#ef9b65'},
  silver: {name: '银律徽章', rank: 'A', color: '#c0d7e8'},
  gold: {name: '鎏金大师', rank: 'S', color: '#ffcc52'},
  prism: {name: '霓虹棱镜', rank: 'S+', color: '#7dfaf2'},
  mythic: {name: '完美传说', rank: 'AP/FC', color: '#ff9ee8'},
};
export function medalForScore(score: number, fullCombo = false): MedalTier | null {
  if (score >= 990000 || (fullCombo && score >= 950000)) return 'mythic';
  return score >= 950000
    ? 'prism'
    : score >= 850000
    ? 'gold'
    : score >= 700000
    ? 'silver'
    : score >= 500000
    ? 'bronze'
    : null;
}
const MOBILE_LYRICS_LAYOUT_VERSION = 2;
const RECORDS = 'zenix.rhythmRecords.v1',
  PREFS = 'zenix.pureLyrics.v1',
  EVENT = 'zenix-rhythm-change';
const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
function parse(raw: string | null) {
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
function write(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    throw Error('无法写入本地存储，请检查可用空间或存储权限');
  }
  window.dispatchEvent(new Event(EVENT));
}
function subscribe(update: () => void) {
  window.addEventListener(EVENT, update);
  window.addEventListener('storage', update);
  return () => {
    window.removeEventListener(EVENT, update);
    window.removeEventListener('storage', update);
  };
}
function useRaw(key: string) {
  return useSyncExternalStore(
    subscribe,
    () => read(key),
    () => null
  );
}

export const keyCodeLabel = (code: string) =>
  code
    .replace(/^(Key|Digit)/, '')
    .replace('Arrow', '')
    .replace('Numpad', 'N');
const validCode = (value: string) =>
  /^(Key[A-Z]|Digit\d|Space|Arrow(Up|Down|Left|Right)|Numpad\d|Comma|Period|Slash|Quote|Semicolon|Bracket(Left|Right)|Minus|Equal|Backslash|Backquote)$/.test(
    value
  );
export function bindKey(keys: string[], index: number, code: string) {
  if (!validCode(code)) throw Error('请使用字母、数字、方向键、标点或空格');
  if (keys.some((key, i) => i !== index && key === code)) throw Error('该按键已分配给其他轨道');
  return keys.map((key, i) => (i === index ? code : key));
}
function cleanMangaTheme(value?: Partial<MangaTheme>): MangaTheme {
  const preset = MANGA_THEME_PRESETS.find(item => item.presetId === value?.presetId);
  if (preset || value?.presetId !== 'custom') return {...(preset ?? MANGA_THEME_PRESETS[0])};
  const color = (hex: unknown, fallback: string) =>
    typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex) ? hex : fallback;
  // Only the background and accent are editable. Keep the high-contrast ink/paper pair.
  const base = MANGA_THEME_PRESETS.find(item => item.ink === value.ink && item.paper === value.paper)
    ?? MANGA_THEME_PRESETS[0];
  return {...base, presetId: 'custom', bg: color(value.bg, base.bg), accent: color(value.accent, base.accent)};
}

function preferences(raw: string | null): PureLyricsPrefs {
  const p = parse(raw);
  const keys = {...DEFAULT_KEY_BINDINGS};
  for (const d of Object.keys(keys) as RhythmDifficulty[]) {
    const values = p?.keys?.[d];
    if (
      Array.isArray(values) &&
      values.length === keys[d].length &&
      new Set(values).size === values.length &&
      values.every(validCode)
    )
      keys[d] = values;
  }
  return {
    mangaTheme: cleanMangaTheme(p?.mangaTheme),
    // Older saves included the swipe default even when only the effect was changed.
    mobileFullLyricsLayout:
      p?.mobileLyricsLayoutVersion === MOBILE_LYRICS_LAYOUT_VERSION && p.mobileFullLyricsLayout === 'swipe'
        ? 'swipe'
        : 'inline',
    fxMode: PURE_LYRICS_FX_LIST.some(([id]) => id === p?.fxMode) ? p.fxMode : 'classic',
    difficulty: Object.hasOwn(keys, p?.difficulty) ? p.difficulty : 'normal',
    keys,
    speed: Number.isFinite(p?.speed) ? Math.min(1.8, Math.max(0.7, p.speed)) : 1,
    offsetMs: Number.isFinite(p?.offsetMs) ? Math.min(250, Math.max(-250, p.offsetMs)) : 0,
  };
}
export const readPrefs = () => preferences(read(PREFS));
export function savePrefs(change: Partial<PureLyricsPrefs>) {
  const next = {...readPrefs(), ...change, mobileLyricsLayoutVersion: MOBILE_LYRICS_LAYOUT_VERSION};
  write(PREFS, {...next, mangaTheme: cleanMangaTheme(next.mangaTheme)});
}
export function usePureLyricsPrefs() {
  const raw = useRaw(PREFS);
  return useMemo(() => preferences(raw), [raw]);
}

type Attempt = Omit<RhythmRecord, 'tier' | 'pinnedToHome'>;
export const recordId = (r: Pick<Attempt, 'trackIdentity' | 'difficulty'>) =>
  JSON.stringify([r.trackIdentity, r.difficulty]);
function records(raw: string | null): RhythmRecord[] {
  const list = parse(raw);
  return Array.isArray(list)
    ? list.filter(
        (r) =>
          typeof r?.trackIdentity === 'string' &&
          typeof r.title === 'string' &&
          typeof r.artist === 'string' &&
          Object.hasOwn(DIFFICULTY_META, r.difficulty) &&
          Number.isFinite(r.accuracy) &&
          Number.isInteger(r.score) &&
          r.score <= 1000000 &&
          r.tier &&
          medalForScore(r.score, r.fullCombo) === r.tier &&
          ['perfect', 'great', 'good', 'miss', 'maxCombo', 'totalNotes'].every(
            (key) => Number.isSafeInteger(r[key]) && r[key] >= 0
          )
      )
    : [];
}
export const readRecords = () => records(read(RECORDS));
export function useRhythmRecords() {
  const raw = useRaw(RECORDS);
  return useMemo(() => records(raw), [raw]);
}
export function saveRhythmRecordIfQualified(attempt: Attempt) {
  const tier = medalForScore(attempt.score, attempt.fullCombo);
  if (!tier || !Number.isInteger(attempt.score) || attempt.score > 1000000) return false;
  const list = readRecords(),
    id = recordId(attempt),
    previous = list.find((r) => recordId(r) === id);
  if (
    previous &&
    (previous.score > attempt.score ||
      (previous.score === attempt.score &&
        (previous.totalNotes !== attempt.totalNotes ||
          (previous.miss >= attempt.miss && (previous.fullCombo || !attempt.fullCombo)))))
  )
    return true;
  write(RECORDS, [
    {...attempt, tier, pinnedToHome: previous?.pinnedToHome ?? true},
    ...list.filter((r) => recordId(r) !== id),
  ]);
  return true;
}
export function toggleMedalPinned(id: string) {
  write(
    RECORDS,
    readRecords().map((r) => (recordId(r) === id ? {...r, pinnedToHome: !r.pinnedToHome} : r))
  );
}
export function deleteRhythmRecord(id: string) {
  write(
    RECORDS,
    readRecords().filter((r) => recordId(r) !== id)
  );
}
const chartKey = (id: string) => 'zenix.rhythmChart.v1.' + id;
export function saveCustomChart(id: string, name: string, text: string) {
  write(chartKey(id), {name, text});
}
export function readCustomChart(id: string): {name: string; text: string} | null {
  const value = parse(read(chartKey(id)));
  return typeof value?.name === 'string' && typeof value.text === 'string' ? value : null;
}
export function clearCustomChart(id: string) {
  write(chartKey(id), null);
}

import type {RhythmAudioAnalysis, RhythmAudioOnset} from './types';

const ANALYSIS = 'zenix.rhythmAnalysisCache.v1';
const bands: RhythmAudioOnset['band'][] = ['low','mid','high'];
type Packed = [string,number,number,number,number[],number[][],number[][]];
function entries(): Packed[] {
  const list = parse(read(ANALYSIS));
  return Array.isArray(list) ? list.filter(v=>Array.isArray(v) && v.length===7).slice(0,20) : [];
}

function persist(list: Packed[]) {
  // Evict only disposable analysis data if storage is tight. Reserve space for records.
  try {
    while (list.length) {
      const raw = JSON.stringify(list);
      if (raw.length<=1_500_000) {
        try {localStorage.setItem(ANALYSIS,raw); return true;} catch { /* try fewer entries */ }
      }
      list.pop();
    }
    localStorage.removeItem(ANALYSIS);
  } catch { /* private browsing */ }
  return false;
}

export function saveAudioAnalysisCache(id: string, a: RhythmAudioAnalysis) {
  const packed: Packed = [id,a.durationMs,a.bpm,a.frameMs,a.energy.map(x=>Math.round(x*1000)),
    a.onsets.map(o=>[o.timeMs,o.strength,o.energy,bands.indexOf(o.band),Number(!!o.accent)]),
    a.sections.map(s=>[s.startMs,s.endMs,s.energy,Number(s.chorus),s.speedMultiplier])];
  return persist([packed,...entries().filter(row=>row[0]!==id).slice(0,19)]);
}

export function readAudioAnalysisCache(id: string): RhythmAudioAnalysis | null {
  const list=entries(), index=list.findIndex(row=>row[0]===id);
  if (index<0) return null;
  try {
    const [,durationMs,bpm,frameMs,frames,hits,parts]=list[index];
    const energy=frames.map(x=>x/1000);
    const onsets=hits.map(([timeMs,strength,energy,band,accent])=>({timeMs,strength,energy,band:bands[band],accent:!!accent}));
    const sections=parts.map(([startMs,endMs,energy,chorus,speedMultiplier])=>({startMs,endMs,energy,chorus:!!chorus,speedMultiplier}));
    const unit=(x:number)=>Number.isFinite(x)&&x>=0&&x<=1;
    if (!(durationMs>0 && frameMs===40 && bpm>=75 && bpm<=185 && energy.length && energy.every(unit) &&
      onsets.length && onsets.every((o,i)=>o.band && unit(o.strength) && unit(o.energy) &&
        o.timeMs>=0 && o.timeMs<durationMs && (!i || o.timeMs>onsets[i-1].timeMs)) &&
      sections.length && sections.at(-1)!.endMs===durationMs &&
      sections.every((s,i)=>s.startMs===(sections[i-1]?.endMs??0) && s.endMs>s.startMs && unit(s.energy)
        && s.speedMultiplier>=.8 && s.speedMultiplier<=1.4))) return null;
    if (index) persist([list[index],...list.filter((_,i)=>i!==index)]);
    return {version:1,durationMs,bpm,frameMs,energy,onsets,sections};
  } catch {return null;}
}

export function clearAudioAnalysisCache(id?: string) {
  persist(id===undefined ? [] : entries().filter(row=>row[0]!==id));
}
