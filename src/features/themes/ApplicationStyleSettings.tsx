import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SlidersHorizontal, X } from 'lucide-react';
import {
  appearanceKey,
  defaults,
  readAppearance,
  saveAppearance,
  styles,
  type Appearance,
} from '../../../public/ui/appearance.js';
import UiSoundSettings from '../../ui/UiSoundSettings';
import { saveBackgroundTone } from './backgroundTone';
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
      saveAppearance({ ...snapshot.value, ...patch }, { reset });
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
          <h3>界面外观</h3>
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
        onClick={() => {
          change({ ...defaults }, true);
          saveBackgroundTone({ mode: 'auto', clarity: 'clear' });
        }}
      >
        恢复默认外观
      </button>
    </section>
  );
}
