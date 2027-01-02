import { Eye, ImagePlus, Palette, Sparkles, Wand2 } from 'lucide-react';
import {
  TONE_PRESETS,
  useBackgroundTone,
  type BackgroundClarity,
  type BackgroundMedia,
  type BackgroundToneMode,
} from './backgroundTone';

type Props = {
  background: BackgroundMedia;
  onPickBackground: () => void;
  onEditBackgroundCrop?: () => void;
  onClearBackground: () => void;
  busy?: boolean;
};

const MODES: Array<{ id: BackgroundToneMode; label: string; desc: string }> = [
  { id: 'auto', label: '跟随背景', desc: '自动提取背景主色' },
  { id: 'mono', label: '极简黑白', desc: '纯粹黑白灰单色' },
  { id: 'custom', label: '自选色彩', desc: '手动指定主题色调' },
];

const CLARITIES: Array<{ id: BackgroundClarity; label: string; desc: string }> = [
  { id: 'balanced', label: '均衡', desc: '稳重磨砂底' },
  { id: 'clear', label: '通透', desc: '清晰壁纸玻璃' },
  { id: 'pure', label: '极净', desc: '原图高透视野' },
];

export default function BackgroundTonePanel({
  background,
  onPickBackground,
  onEditBackgroundCrop,
  onClearBackground,
  busy = false,
}: Props) {
  const { settings, extractedColor, update } = useBackgroundTone();

  return (
    <section className="settings-card bg-tone-card" data-setting="appearance" data-mobile-setting="appearance">
      <div className="mobile-setting-heading">
        <div>
          <h3>背景与色彩</h3>
          <p>{background?.name ? `当前背景：${background.name}` : '默认纯色背景 · 选图后自动开启通透玻璃与取色'}</p>
        </div>
        <ImagePlus size={19} />
      </div>

      <div className="mobile-settings-actions bg-tone-media-actions">
        <button type="button" disabled={busy} onClick={onPickBackground}>
          <ImagePlus size={16} />
          {background ? '更换图片或视频' : '选择图片或视频'}
        </button>
        {background && onEditBackgroundCrop && <button type="button" disabled={busy} onClick={onEditBackgroundCrop}>调整画面构图</button>}
        {background && (
          <button type="button" disabled={busy} onClick={onClearBackground}>
            恢复默认背景
          </button>
        )}
      </div>

      {background && (
        <div className="bg-tone-section">
          <div className="bg-tone-label">
            <Eye size={14} />
            <span>背景通透度</span>
          </div>
          <div className="bg-tone-modes" role="radiogroup" aria-label="背景通透度">
            {CLARITIES.map(item => {
              const active = settings.clarity === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`bg-tone-mode-btn${active ? ' is-active' : ''}`}
                  onClick={() => update({ clarity: item.id })}
                >
                  <strong>{item.label}</strong>
                  <small>{item.desc}</small>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="bg-tone-section">
        <div className="bg-tone-label">
          <Palette size={14} />
          <span>主题色彩效果</span>
        </div>
        <div className="bg-tone-modes" role="radiogroup" aria-label="主题色彩效果">
          {MODES.map(item => {
            const active = settings.mode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={active}
                className={`bg-tone-mode-btn${active ? ' is-active' : ''}`}
                onClick={() => update({ mode: item.id })}
              >
                <strong>{item.label}</strong>
                <small>{item.desc}</small>
              </button>
            );
          })}
        </div>
      </div>

      {settings.mode === 'auto' && (
        <div className="bg-tone-auto-status">
          <Wand2 size={15} />
          {background ? (
            extractedColor ? (
              <>
                <span className="bg-tone-dot" style={{ background: extractedColor }} aria-hidden="true" />
                <span>已跟随当前背景自动取色 ({extractedColor.toUpperCase()})</span>
              </>
            ) : (
              <span>当前背景为中性色系，自动呈现极简黑白质感</span>
            )
          ) : (
            <span>未选背景图时自动保持极简黑白；选图后立即随背景自动取色</span>
          )}
        </div>
      )}

      {settings.mode === 'custom' && (
        <div className="bg-tone-custom-picker">
          <div className="bg-tone-swatches" role="group" aria-label="预设主题色彩">
            {TONE_PRESETS.map(preset => {
              const selected = settings.customColor.toLowerCase() === preset.color.toLowerCase();
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={`bg-tone-swatch${selected ? ' is-selected' : ''}`}
                  style={{ '--swatch-color': preset.color } as React.CSSProperties}
                  aria-label={preset.label}
                  aria-pressed={selected}
                  title={preset.label}
                  onClick={() => update({ mode: 'custom', customColor: preset.color })}
                />
              );
            })}
          </div>
          <label className="bg-tone-color-input">
            <Sparkles size={14} />
            <span>自定义色值</span>
            <input
              type="color"
              aria-label="自选背景主题色"
              value={settings.customColor}
              onChange={event => update({ mode: 'custom', customColor: event.target.value })}
            />
            <code>{settings.customColor.toUpperCase()}</code>
          </label>
        </div>
      )}
    </section>
  );
}
