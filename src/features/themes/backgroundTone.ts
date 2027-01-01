import { useEffect, useState } from 'react';

export type BackgroundToneMode = 'mono' | 'auto' | 'custom';
export type BackgroundClarity = 'balanced' | 'clear' | 'pure';

export type BackgroundToneSettings = {
  mode: BackgroundToneMode;
  customColor: string;
  clarity: BackgroundClarity;
};

export type BackgroundMedia = {
  kind: 'image' | 'video';
  name: string;
  url: string;
} | null | undefined;

export const BACKGROUND_TONE_KEY = 'zenix.background-tone.v1';
export const BACKGROUND_EXTRACTED_KEY = 'zenix.background-tone.extracted.v1';
export const DEFAULT_BOOT_ACCENT = '#e63946';
const EVENT_NAME = 'zenix:background-tone-changed';

export const TONE_PRESETS = [
  { id: 'silver', label: '月白', color: '#e5e7eb' },
  { id: 'slate', label: '冷雾蓝', color: '#60a5fa' },
  { id: 'crimson', label: '克制绯红', color: '#e63946' },
  { id: 'amber', label: '焦糖琥珀', color: '#f59e0b' },
  { id: 'sage', label: '鼠尾草绿', color: '#34d399' },
  { id: 'violet', label: '雾霾紫', color: '#a78bfa' },
  { id: 'rose', label: '柔雾玫瑰', color: '#fb7185' },
  { id: 'teal', label: '深海青', color: '#2dd4bf' },
] as const;

const DEFAULT_SETTINGS: BackgroundToneSettings = {
  mode: 'auto',
  customColor: '#60a5fa',
  clarity: 'clear',
};

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

let cachedExtractedUrl = '';
let cachedExtractedColor: string | null = null;
let lastResolvedColor: string | null = null;
const colorCache = new Map<string, string | null>();

function readPersistedExtracted(): { key: string; color: string } | null {
  try {
    const raw = localStorage.getItem(BACKGROUND_EXTRACTED_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { key?: unknown; color?: unknown };
    if (typeof parsed.color === 'string' && HEX_RE.test(parsed.color)) {
      return { key: typeof parsed.key === 'string' ? parsed.key : '', color: parsed.color.toLowerCase() };
    }
    return null;
  } catch {
    return null;
  }
}

function writePersistedExtracted(key: string, color: string | null) {
  try {
    if (color && HEX_RE.test(color)) {
      localStorage.setItem(BACKGROUND_EXTRACTED_KEY, JSON.stringify({ key, color: color.toLowerCase() }));
    } else {
      localStorage.removeItem(BACKGROUND_EXTRACTED_KEY);
    }
  } catch {
    /* ignore storage errors */
  }
}

function hydrateExtractedCache() {
  if (cachedExtractedColor || cachedExtractedUrl) return;
  const saved = readPersistedExtracted();
  if (saved) {
    cachedExtractedUrl = saved.key;
    cachedExtractedColor = saved.color;
  }
}

export type BootConsolePalette = {
  source: 'default' | 'auto' | 'custom' | 'mono';
  hex: string;
  brightHex: string;
  vars: Record<string, string>;
};

export function resolveBootConsolePalette(
  settings: BackgroundToneSettings,
  extractedColor: string | null,
): BootConsolePalette {
  const buildVars = (
    source: BootConsolePalette['source'],
    accentHex: string,
    brightHex: string,
  ): BootConsolePalette => {
    const [r, g, b] = hexToRgb(accentHex);
    const lum = relativeLuminance(r, g, b);
    const onHover = lum > 0.58 ? '#0d0e12' : '#ffffff';
    return {
      source,
      hex: accentHex,
      brightHex,
      vars: {
        '--boot-accent': accentHex,
        '--boot-accent-bright': brightHex,
        '--boot-accent-border': `rgba(${r}, ${g}, ${b}, 0.34)`,
        '--boot-accent-border-soft': `rgba(${r}, ${g}, ${b}, 0.24)`,
        '--boot-accent-border-strong': `rgba(${r}, ${g}, ${b}, 0.45)`,
        '--boot-accent-bg-soft': `rgba(${r}, ${g}, ${b}, 0.10)`,
        '--boot-accent-bg-hover': `rgba(${r}, ${g}, ${b}, 0.24)`,
        '--boot-accent-glow': `rgba(${r}, ${g}, ${b}, 0.72)`,
        '--boot-screen-tint': `radial-gradient(circle at 18% 12%, rgba(${r}, ${g}, ${b}, 0.09), transparent 58%)`,
        '--boot-on-hover': onHover,
      },
    };
  };

  if (settings.mode === 'mono') {
    return buildVars('mono', '#e8eaf0', '#ffffff');
  }

  const candidate =
    settings.mode === 'custom'
      ? settings.customColor
      : extractedColor;

  if (!candidate || !HEX_RE.test(candidate)) {
    return buildVars('default', DEFAULT_BOOT_ACCENT, '#ff6b77');
  }

  const source: BootConsolePalette['source'] = settings.mode === 'custom' ? 'custom' : 'auto';
  const [r, g, b] = hexToRgb(candidate);
  const [h, s, l] = rgbToHsl(r, g, b);

  if (s < 0.08) {
    const liftedL = clamp(l, 0.72, 0.92);
    const accentHex = rgbToHex(...hslToRgb(h, s, liftedL));
    const brightHex = rgbToHex(...hslToRgb(h, s, clamp(liftedL + 0.08, 0.84, 0.98)));
    return buildVars(source, accentHex, brightHex);
  }

  // Calibrate saturation and lightness for high legibility on the dark #05070c boot console.
  const sat = clamp(s, 0.44, 0.90);
  const baseL = clamp(l, 0.56, 0.68);
  const accentHex = rgbToHex(...hslToRgb(h, sat, baseL));
  const brightHex = rgbToHex(...hslToRgb(h, clamp(sat + 0.06, 0.44, 0.94), clamp(baseL + 0.12, 0.68, 0.82)));
  return buildVars(source, accentHex, brightHex);
}

export function readBackgroundTone(): BackgroundToneSettings {
  try {
    const raw = localStorage.getItem(BACKGROUND_TONE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<BackgroundToneSettings>;
    const mode: BackgroundToneMode =
      parsed.mode === 'auto' || parsed.mode === 'custom' || parsed.mode === 'mono'
        ? parsed.mode
        : 'auto';
    const clarity: BackgroundClarity =
      parsed.clarity === 'balanced' || parsed.clarity === 'clear' || parsed.clarity === 'pure'
        ? parsed.clarity
        : 'clear';
    const customColor =
      typeof parsed.customColor === 'string' && HEX_RE.test(parsed.customColor)
        ? parsed.customColor.toLowerCase()
        : DEFAULT_SETTINGS.customColor;
    return { mode, customColor, clarity };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveBackgroundTone(patch: Partial<BackgroundToneSettings>): BackgroundToneSettings {
  const next: BackgroundToneSettings = {
    ...readBackgroundTone(),
    ...patch,
  };
  if (!HEX_RE.test(next.customColor)) next.customColor = DEFAULT_SETTINGS.customColor;
  try {
    localStorage.setItem(BACKGROUND_TONE_KEY, JSON.stringify(next));
  } catch {
    /* ignore storage quota errors */
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(EVENT_NAME));
  }
  return next;
}

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v));
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h * 60, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hn = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = l - c / 2;
  let rn = 0;
  let gn = 0;
  let bn = 0;
  if (hn < 60) [rn, gn, bn] = [c, x, 0];
  else if (hn < 120) [rn, gn, bn] = [x, c, 0];
  else if (hn < 180) [rn, gn, bn] = [0, c, x];
  else if (hn < 240) [rn, gn, bn] = [0, x, c];
  else if (hn < 300) [rn, gn, bn] = [x, 0, c];
  else [rn, gn, bn] = [c, 0, x];
  return [(rn + m) * 255, (gn + m) * 255, (bn + m) * 255];
}

function relativeLuminance(r: number, g: number, b: number): number {
  const lin = [r, g, b].map(v => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function sampleCanvasColor(ctx: CanvasRenderingContext2D, size: number): string | null {
  const data = ctx.getImageData(0, 0, size, size).data;
  const bins = Array.from({ length: 18 }, () => ({ weight: 0, r: 0, g: 0, b: 0 }));
  let totalChromaticWeight = 0;

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a < 180) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const [h, s, l] = rgbToHsl(r, g, b);
    if (l < 0.1 || l > 0.92) continue;
    if (s < 0.14) continue;
    const binIndex = Math.floor(h / 20) % 18;
    const lWeight = 1 - Math.abs(l - 0.52) * 1.15;
    const weight = (0.35 + s * s * 2.2) * Math.max(0.15, lWeight);
    const bin = bins[binIndex];
    bin.weight += weight;
    bin.r += r * weight;
    bin.g += g * weight;
    bin.b += b * weight;
    totalChromaticWeight += weight;
  }

  if (totalChromaticWeight < 4) return null;
  let best = bins[0];
  for (const bin of bins) {
    if (bin.weight > best.weight) best = bin;
  }
  if (!best.weight) return null;
  return rgbToHex(best.r / best.weight, best.g / best.weight, best.b / best.weight);
}

export async function extractDominantColor(url: string, kind: 'image' | 'video' = 'image'): Promise<string | null> {
  if (!url || typeof document === 'undefined') return null;
  const cacheKey = `${kind}:${url}`;
  if (colorCache.has(cacheKey)) return colorCache.get(cacheKey) ?? null;

  const size = 48;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  try {
    if (kind === 'video') {
      const video = document.createElement('video');
      video.crossOrigin = 'anonymous';
      video.muted = true;
      video.playsInline = true;
      video.preload = 'auto';
      const color = await new Promise<string | null>(resolve => {
        let settled = false;
        let triedSeek = false;
        const finish = (value: string | null) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          video.onloadeddata = null;
          video.onseeked = null;
          video.onerror = null;
          video.pause();
          video.removeAttribute('src');
          video.load();
          resolve(value);
        };
        const sample = () => {
          try {
            ctx.drawImage(video, 0, 0, size, size);
            return sampleCanvasColor(ctx, size);
          } catch {
            return null;
          }
        };
        const timer = window.setTimeout(() => finish(null), 4500);
        video.onloadeddata = () => {
          const first = sample();
          if (first) {
            finish(first);
            return;
          }
          // Skip dark fade-in frames if the video has duration > 0.2s.
          if (!triedSeek && Number.isFinite(video.duration) && video.duration > 0.2) {
            triedSeek = true;
            try {
              video.currentTime = Math.min(0.5, video.duration / 3);
              return;
            } catch {
              /* fall through to null */
            }
          }
          finish(null);
        };
        video.onseeked = () => finish(sample());
        video.onerror = () => finish(null);
        video.src = url;
        video.load();
      });
      colorCache.set(cacheKey, color);
      return color;
    }

    const color = await new Promise<string | null>(resolve => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      let settled = false;
      const finish = (value: string | null) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      const timer = window.setTimeout(() => finish(null), 3500);
      img.onload = () => {
        window.clearTimeout(timer);
        try {
          ctx.drawImage(img, 0, 0, size, size);
          finish(sampleCanvasColor(ctx, size));
        } catch {
          finish(null);
        }
      };
      img.onerror = () => {
        window.clearTimeout(timer);
        finish(null);
      };
      img.src = url;
    });
    colorCache.set(cacheKey, color);
    return color;
  } catch {
    return null;
  }
}

const TONE_VARS = [
  '--primary-300',
  '--primary-400',
  '--primary-500',
  '--primary-600',
  '--primary-glow',
  '--zx-on-accent',
  '--zx-mobile-on-accent',
  '--zx-bg-tint',
] as const;

export function applyBackgroundToneToRoot(
  root: HTMLElement,
  settings: BackgroundToneSettings,
  extractedColor: string | null,
  hasCustomBg: boolean,
) {
  const isLight = root.dataset.theme === 'light';
  root.dataset.toneMode = settings.mode;
  root.dataset.bgClarity = settings.clarity;
  root.dataset.hasCustomBg = hasCustomBg ? '1' : '0';

  const activeHex =
    settings.mode === 'custom'
      ? settings.customColor
      : settings.mode === 'auto'
        ? extractedColor
        : null;

  const bootPalette = resolveBootConsolePalette(settings, extractedColor);
  for (const [name, value] of Object.entries(bootPalette.vars)) {
    root.style.setProperty(name, value);
  }

  lastResolvedColor = activeHex;

  if (!activeHex || !HEX_RE.test(activeHex)) {
    // Pure monochrome black & white scale
    if (isLight) {
      root.style.setProperty('--primary-300', '#525866');
      root.style.setProperty('--primary-400', '#181a20');
      root.style.setProperty('--primary-500', '#14161b');
      root.style.setProperty('--primary-600', '#090a0d');
      root.style.setProperty('--primary-glow', 'rgba(15, 23, 42, 0.14)');
      root.style.setProperty('--zx-on-accent', '#ffffff');
      root.style.setProperty('--zx-mobile-on-accent', '#ffffff');
      root.style.setProperty('--zx-bg-tint', 'rgba(15, 23, 42, 0.04)');
    } else {
      root.style.setProperty('--primary-300', '#ffffff');
      root.style.setProperty('--primary-400', '#f4f5f8');
      root.style.setProperty('--primary-500', '#e8eaf0');
      root.style.setProperty('--primary-600', '#d6d9e2');
      root.style.setProperty('--primary-glow', 'rgba(255, 255, 255, 0.14)');
      root.style.setProperty('--zx-on-accent', '#0d0e12');
      root.style.setProperty('--zx-mobile-on-accent', '#0d0e12');
      root.style.setProperty('--zx-bg-tint', 'rgba(255, 255, 255, 0.05)');
    }
    return;
  }

  const [r, g, b] = hexToRgb(activeHex);
  const [h, s, l] = rgbToHsl(r, g, b);

  // Near-gray user pick stays crisp monochrome
  if (s < 0.08) {
    const lum = relativeLuminance(r, g, b);
    const onAccent = lum > 0.44 ? '#0d0e12' : '#ffffff';
    root.style.setProperty('--primary-300', rgbToHex(...hslToRgb(h, s, clamp(l + 0.12, 0.18, 0.96))));
    root.style.setProperty('--primary-400', rgbToHex(...hslToRgb(h, s, clamp(isLight ? l - 0.05 : l + 0.05, 0.12, 0.96))));
    root.style.setProperty('--primary-500', activeHex);
    root.style.setProperty('--primary-600', rgbToHex(...hslToRgb(h, s, clamp(l - 0.1, 0.06, 0.85))));
    root.style.setProperty('--primary-glow', `rgba(${r}, ${g}, ${b}, 0.22)`);
    root.style.setProperty('--zx-on-accent', onAccent);
    root.style.setProperty('--zx-mobile-on-accent', onAccent);
    root.style.setProperty('--zx-bg-tint', `rgba(${r}, ${g}, ${b}, 0.10)`);
    return;
  }

  const sat = clamp(s, 0.36, 0.86);
  const baseL = isLight ? clamp(l, 0.36, 0.48) : clamp(l, 0.56, 0.68);
  const [r5, g5, b5] = hslToRgb(h, sat, baseL);
  const [r4, g4, b4] = hslToRgb(h, clamp(sat + 0.05, 0.36, 0.92), isLight ? clamp(baseL - 0.06, 0.26, 0.46) : clamp(baseL + 0.08, 0.6, 0.8));
  const [r3, g3, b3] = hslToRgb(h, clamp(sat, 0.3, 0.88), clamp(baseL + 0.16, 0.68, 0.88));
  const [r6, g6, b6] = hslToRgb(h, clamp(sat + 0.04, 0.36, 0.9), clamp(baseL - 0.1, 0.24, 0.56));

  const lum = relativeLuminance(r5, g5, b5);
  const onAccent = lum > 0.52 ? '#0d0e12' : '#ffffff';

  root.style.setProperty('--primary-300', rgbToHex(r3, g3, b3));
  root.style.setProperty('--primary-400', rgbToHex(r4, g4, b4));
  root.style.setProperty('--primary-500', rgbToHex(r5, g5, b5));
  root.style.setProperty('--primary-600', rgbToHex(r6, g6, b6));
  root.style.setProperty('--primary-glow', `rgba(${Math.round(r5)}, ${Math.round(g5)}, ${Math.round(b5)}, 0.28)`);
  root.style.setProperty('--zx-on-accent', onAccent);
  root.style.setProperty('--zx-mobile-on-accent', onAccent);
  root.style.setProperty('--zx-bg-tint', `rgba(${Math.round(r5)}, ${Math.round(g5)}, ${Math.round(b5)}, 0.16)`);
}

export function clearBackgroundToneFromRoot(root: HTMLElement) {
  for (const name of TONE_VARS) root.style.removeProperty(name);
  delete root.dataset.toneMode;
  delete root.dataset.bgClarity;
  delete root.dataset.hasCustomBg;
}

export function useBackgroundTone() {
  hydrateExtractedCache();
  const [settings, setSettings] = useState<BackgroundToneSettings>(() => readBackgroundTone());
  const [extractedColor, setExtractedColor] = useState<string | null>(() => cachedExtractedColor);

  useEffect(() => {
    const refresh = () => {
      setSettings(readBackgroundTone());
      setExtractedColor(cachedExtractedColor);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === BACKGROUND_TONE_KEY || event.key === null) refresh();
    };
    window.addEventListener(EVENT_NAME, refresh);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(EVENT_NAME, refresh);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const update = (patch: Partial<BackgroundToneSettings>) => {
    const next = saveBackgroundTone(patch);
    setSettings(next);
  };

  return { settings, extractedColor, activeColor: lastResolvedColor, update };
}

export function useBackgroundToneSync(background: BackgroundMedia, backgroundReady = true) {
  const { settings } = useBackgroundTone();
  const bgUrl = background?.url || '';
  const bgKind = background?.kind || 'image';
  const hasBg = Boolean(bgUrl);

  useEffect(() => {
    let active = true;
    const root = document.documentElement;
    hydrateExtractedCache();

    const applyCurrent = (extracted: string | null) => {
      if (!active) return;
      applyBackgroundToneToRoot(root, readBackgroundTone(), extracted, hasBg || (!backgroundReady && Boolean(extracted)));
    };

    const run = async () => {
      let extracted: string | null = null;
      if (bgUrl) {
        const key = `${bgKind}:${bgUrl}`;
        if (cachedExtractedUrl === key && cachedExtractedColor) {
          extracted = cachedExtractedColor;
        } else {
          // Keep the last persisted color painted while the new background samples.
          if (cachedExtractedColor) applyCurrent(cachedExtractedColor);
          extracted = await extractDominantColor(bgUrl, bgKind);
          if (!active) return;
          cachedExtractedUrl = key;
          cachedExtractedColor = extracted;
          writePersistedExtracted(key, extracted);
          window.dispatchEvent(new Event(EVENT_NAME));
        }
      } else if (backgroundReady) {
        cachedExtractedUrl = '';
        cachedExtractedColor = null;
        writePersistedExtracted('', null);
        window.dispatchEvent(new Event(EVENT_NAME));
      } else {
        extracted = cachedExtractedColor;
      }
      applyCurrent(extracted);
    };

    void run();

    const onAppearanceChanged = () => applyCurrent(cachedExtractedColor);
    window.addEventListener('zenix:appearance-changed', onAppearanceChanged);
    window.addEventListener(EVENT_NAME, onAppearanceChanged);
    const observer = new MutationObserver(() => applyCurrent(cachedExtractedColor));
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme', 'data-bento-style', 'data-bento-accent'] });

    return () => {
      active = false;
      window.removeEventListener('zenix:appearance-changed', onAppearanceChanged);
      window.removeEventListener(EVENT_NAME, onAppearanceChanged);
      observer.disconnect();
    };
  }, [bgUrl, bgKind, hasBg, backgroundReady, settings.mode, settings.customColor]);
}
