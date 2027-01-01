import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SlidersHorizontal, X } from 'lucide-react';
import {
  appearanceKey,
  defaults,
  fontStacks,
  readAppearance,
  saveAppearance,
  styles,
  type Appearance,
} from '../../../public/ui/appearance.js';
import UiSoundSettings from '../../ui/UiSoundSettings';
import { saveBackgroundTone } from './backgroundTone';
import { registerBundledFonts } from './bundledFonts';
import {
  customFontEvent, customFontLoaded, restoreCustomFont, importCustomFont, readCustomFontMeta, removeCustomFont, type CustomFontMeta,
} from './customFont';
import './application-style-settings.css';

export const styleNames = {
  default: '经典',
  glass: '玻璃',
  neon: '霓虹',
  paper: '纸质',
  sharp: '锐利',
} as const;

const styleLabels = {
  default: '深色中性',
  glass: '通透层次',
  neon: '高对比发光',
  paper: '柔和纸感',
  sharp: '清晰硬朗',
} as const;

const colors = [
  { id: 'cyan', name: '冰青', color: '#38bdf8' },
  { id: 'red', name: '绯红', color: '#e63946' },
  { id: 'orange', name: '暖橙', color: '#f97316' },
  { id: 'blue', name: '深海蓝', color: '#3b82f6' },
  { id: 'purple', name: '极光紫', color: '#a855f7' },
  { id: 'green', name: '苔针绿', color: '#22c55e' },
] as const;

export function useApplicationStyle() {
  const [snapshot, setSnapshot] = useState(() => readAppearance());

  useEffect(() => {
    const update = () => setSnapshot(readAppearance());
    const storage = (event: StorageEvent) => {
      if (event.key === appearanceKey || event.key === null) update();
    };
    window.addEventListener('zenix:appearance-changed', update);
    window.addEventListener('storage', storage);
    return () => {
      window.removeEventListener('zenix:appearance-changed', update);
      window.removeEventListener('storage', storage);
    };
  }, []);

  const change = (patch: Partial<Appearance>, reset = false) => {
    try {
      saveAppearance({ ...readAppearance().value, ...patch }, { reset });
      setSnapshot(readAppearance());
    } catch {
      setSnapshot(previous => ({
        ...previous,
        error: '外观未能保存，请重试。',
      }));
    }
  };

  return { ...snapshot, change };
}

export function StyleQuickControls({ onOpen }: { onOpen(): void }) {
  const { value, change, error } = useApplicationStyle();

  return (
    <section className="zx-style-quick">
      <header>
        <h2>
          外观<span>.</span>
        </h2>
        <button type="button" onClick={onOpen} aria-label="调整界面外观">
          <SlidersHorizontal size={15} />
          调节
        </button>
      </header>
      <div className="zx-swatches">
        {colors.map(color => (
          <button
            key={color.id}
            type="button"
            style={{ '--swatch': color.color } as React.CSSProperties}
            aria-label={color.name}
            aria-pressed={value.accent === color.id}
            onClick={() => {
              change({ accent: color.id });
              saveBackgroundTone({ mode: 'custom', customColor: color.color });
            }}
          />
        ))}
      </div>
      <div className="zx-style-pills">
        {styles.map(style => (
          <button
            type="button"
            key={style}
            aria-pressed={value.style === style}
            onClick={() => change({ style })}
          >
            {styleNames[style]}
          </button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

export function StyleButton() {
  const [open, setOpen] = useState(false);
  const { value } = useApplicationStyle();

  return (
    <>
      <button
        type="button"
        className="zx-action zx-style-trigger"
        onClick={() => setOpen(true)}
        aria-label={`调整界面外观，当前为${styleNames[value.style]}`}
      >
        <SlidersHorizontal size={16} />
        外观
        <span>{styleNames[value.style]}</span>
      </button>
      {open && <StyleDialog onClose={() => setOpen(false)} />}
    </>
  );
}

export function StyleDialog({ onClose }: { onClose(): void }) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.showModal();
    return () => {
      ref.current?.close();
      previous?.focus();
    };
  }, []);

  return createPortal(
    <dialog
      className="zx-style-dialog"
      ref={ref}
      aria-labelledby="zx-style-title"
      onCancel={event => {
        event.preventDefault();
        onClose();
      }}
      onClick={event => {
        if (event.target !== event.currentTarget) return;
        const rect = event.currentTarget.getBoundingClientRect();
        if (
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom
        ) {
          onClose();
        }
      }}
    >
      <header>
        <div>
          <small>个性化设置</small>
          <h2 id="zx-style-title">界面外观</h2>
        </div>
        <button type="button" aria-label="关闭外观设置" onClick={onClose}>
          <X size={20} />
        </button>
      </header>
      <div className="zx-style-scroll">
        <ApplicationStyleSettings />
        <UiSoundSettings />
      </div>
      <footer>
        <button type="button" className="zx-action" onClick={onClose}>
          完成
        </button>
      </footer>
    </dialog>,
    document.body,
  );
}

const fontChoices = [
  ['system', '跟随系统', '自然适配手机/系统字体', false],
  ['wenkai', '霞鹜文楷', '温润手写 · 歌词极佳', true],
  ['smiley', '得意黑', '潮流斜切 · 唱片质感', true],
  ['xiaowei', '站酷小薇体', '雅致微衬 · 文艺清透', true],
  ['rounded', '站酷快乐体', '圆润轻快 · 柔和易读', true],
  ['sans', '思源黑体', '现代无衬线 · 简洁清晰', false],
  ['serif', '思源宋体', '人文衬线 · 书页质感', false],
  ['kaiti', '经典楷体', '传统笔锋 · 诗词古风', false],
  ['fangsong', '书卷仿宋', '清瘦典雅 · 纸质书感', false],
  ['mono', '等宽代码', '规整对齐 · 极客质感', true],
] as const;

const fontDisplayNames: Record<Appearance['font'], string> = {
  system: '跟随系统',
  wenkai: '霞鹜文楷',
  smiley: '得意黑',
  xiaowei: '站酷小薇体',
  rounded: '站酷快乐体',
  sans: '思源黑体',
  serif: '思源宋体',
  kaiti: '经典楷体',
  fangsong: '书卷仿宋',
  mono: '等宽代码',
  custom: '本地字体',
};

function FontSettings({ font, select }: { font: Appearance['font']; select(font: Appearance['font']): void }) {
  const picker = useRef<HTMLInputElement>(null);
  const [meta, setMeta] = useState(readCustomFontMeta);
  const [loaded, setLoaded] = useState(customFontLoaded);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    registerBundledFonts();
    const update = (event: Event) => {
      setMeta((event as CustomEvent<CustomFontMeta | null>).detail);
      setLoaded(customFontLoaded());
    };
    setMeta(readCustomFontMeta());
    setLoaded(customFontLoaded());
    window.addEventListener(customFontEvent, update);
    return () => window.removeEventListener(customFontEvent, update);
  }, []);

  const updateFile = async (file?: File) => {
    setBusy(true);
    setError('');
    try {
      if (file) {
        await importCustomFont(file);
        if (readAppearance().value.font === font) select('custom');
      } else {
        await removeCustomFont();
        if (readAppearance().value.font === 'custom') select('system');
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '字体操作失败，请稍后重试。');
    } finally {
      setBusy(false);
    }
  };

  const usingCustom = font === 'custom' && loaded && !!meta;
  const activeName = usingCustom ? meta.name : fontDisplayNames[font === 'custom' ? 'system' : font];
  async function retryFont() {
    setBusy(true);
    setError('');
    try {
      if (await restoreCustomFont()) select('custom');
      else setError('字体加载失败，请重试或重新导入。');
    } finally { setBusy(false); }
  }

  return (
    <fieldset className="zx-font-settings" disabled={busy} aria-busy={busy}>
      <legend>字体风格</legend>
      <div className="zx-font-sample" style={{ fontFamily: fontStacks[font] }}>
        <div className="zx-font-sample-head">
          <strong>当前字体：{activeName}</strong>
          <span>03:42</span>
        </div>
        <p>愿与愁 · Zenix Music — 听见每一句歌词的温度与留白</p>
      </div>
      <div className="zx-font-presets">
        {fontChoices.map(([id, label, description, bundled]) => (
          <button type="button" key={id} data-font-option={id} aria-pressed={font === id}
            onClick={() => { setError(''); select(id); }}>
            <span className="zx-font-preset-top">
              <strong style={{ fontFamily: fontStacks[id] }}>{label}</strong>
              {bundled && <em className="zx-font-badge">内置</em>}
            </span>
            <small>{description}</small>
          </button>
        ))}
      </div>
      <div className="zx-font-file">
        <input ref={picker} type="file" hidden accept=".ttf,.otf,.woff2,.ttc" onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void updateFile(file);
        }} />
        <button type="button" onClick={() => picker.current?.click()}>{busy ? '处理中…' : '导入本地字体'}</button>
        <small>支持 TTF、OTF、WOFF2、TTC，最大 30 MB。仅保存在此设备，导入后替换原文件。</small>
      </div>
      {meta && <div className="zx-font-file zx-font-saved">
        <span>{meta.name}</span>
        <button type="button" aria-pressed={usingCustom} disabled={usingCustom}
          onClick={() => loaded ? select('custom') : void retryFont()}>{usingCustom ? '正在使用' : loaded ? '使用此字体' : '重试加载'}</button>
        <button type="button" onClick={() => void updateFile()}>移除</button>
      </div>}
      {!usingCustom && font === 'custom' && <p role="status">本地字体不可用，当前使用系统字体。</p>}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  );
}

export default function ApplicationStyleSettings() {
  const { value, change, error } = useApplicationStyle();

  return (
    <section
      className="zenix-style-settings"
      data-setting="application-style"
      data-mobile-setting="application-style"
    >
      <header>
        <div>
          <h3 tabIndex={-1}>界面外观</h3>
          <p>选择适合你的配色与整体风格，并应用到首页、内页和浮层。</p>
        </div>
        <span>{styleNames[value.style]}</span>
      </header>
      {error && <p role="alert">{error}</p>}
      <fieldset>
        <legend>明暗模式</legend>
        <div className="zx-style-segment">
          {(['dark', 'light', 'system'] as const).map((mode, index) => (
            <button
              key={mode}
              type="button"
              aria-pressed={value.mode === mode}
              onClick={() => change({ mode })}
            >
              {['黑色', '浅色', '跟随系统'][index]}
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>外观风格</legend>
        <div className="zx-materials">
          {styles.map(style => (
            <button
              key={style}
              type="button"
              data-style-option={style}
              aria-pressed={value.style === style}
              onClick={() => change({ style })}
            >
              <i aria-hidden="true" />
              <strong>{styleNames[style]}</strong>
              <small>{styleLabels[style]}</small>
            </button>
          ))}
        </div>
      </fieldset>
      <FontSettings font={value.font} select={font => change({ font })} />
      <fieldset>
        <legend>强调色</legend>
        <div className="zx-swatches">
          {colors.map(color => (
            <button
              key={color.id}
              type="button"
              aria-label={color.name}
              title={color.name}
              style={{ '--swatch': color.color } as React.CSSProperties}
              aria-pressed={value.accent === color.id}
              onClick={() => {
              change({ accent: color.id });
              saveBackgroundTone({ mode: 'custom', customColor: color.color });
            }}
            />
          ))}
        </div>
      </fieldset>
      <label className="zx-style-switch">
        <span>
          页面切换动效
          <small>切换页面时显示动画。系统要求减少动态效果时会自动关闭。</small>
        </span>
        <input
          type="checkbox"
          role="switch"
          checked={value.motion}
          onChange={event => change({ motion: event.target.checked })}
        />
      </label>
      <button
        type="button"
        className="zx-style-reset"
        onClick={event => {
          change({ ...defaults }, true);
          saveBackgroundTone({ mode: 'auto', clarity: 'clear' });
          const pane = event.currentTarget.closest('.zx-style-scroll');
          if (pane) {
            pane.scrollTop = 0;
            pane.querySelector<HTMLElement>('h3')?.focus({ preventScroll: true });
          }
        }}
      >
        恢复默认外观
      </button>
    </section>
  );
}
