import { useLayoutEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, GalleryHorizontal, PanelTop, Search, Sparkles } from 'lucide-react';
import { useDialogFocus } from '../ui/useDialogFocus';

const steps = [
  {
    title: '纯净壁纸舞台',
    icon: GalleryHorizontal,
    target: '.zenix-mobile--island',
    text: '把九成以上的手机屏幕留给你的壁纸与动态视频。展开灵动岛后，轻点空白画布即可随时收起面板。',
  },
  {
    title: '顶部灵动岛中枢',
    icon: PanelTop,
    target: '#mobile-island-hub',
    text: '轻点顶部灵动岛即可丝滑展开——切歌、进歌单、本地曲库、音乐源与 K 歌全部收纳其中。',
  },
  {
    title: '一键搜歌与听歌',
    icon: Search,
    target: '.m-island-ambient',
    text: '点岛上放大镜随时全网搜歌；首次使用可在岛内配置推荐音乐源或导入手机本地歌曲，左下角可直达播放页。',
  },
  {
    title: '画布调校与星音陪伴',
    icon: Sparkles,
    target: '.assistant-corner-character',
    text: '在岛内「画布」实时换壁纸、调通透度或切回经典卡片模式；轻点星音即可配置 DeepSeek、通义千问等国产大模型。',
  },
];

export default function MobileIslandTour({ onFinish }: { onFinish(): void }) {
  const [index, setIndex] = useState(0);
  const dialog = useDialogFocus<HTMLDivElement>(true, onFinish);
  const { title, text, icon: Icon, target } = steps[index];
  const [rect, setRect] = useState<DOMRect>();
  const last = index === steps.length - 1;

  useLayoutEffect(() => {
    let frame = 0;
    let previous = '';
    function measure() {
      const box = document.querySelector(target)?.getBoundingClientRect();
      const key = [box?.left, box?.top, box?.width, box?.height].join(',');
      if (previous !== key) {
        previous = key;
        setRect(box?.width && box.height ? box : undefined);
      }
      frame = requestAnimationFrame(measure);
    }
    measure();
    return () => cancelAnimationFrame(frame);
  }, [target]);

  return (
    <div
      className="m-island-tour"
      role="dialog"
      aria-modal="true"
      ref={dialog}
      tabIndex={-1}
      aria-labelledby="m-island-tour-title"
      aria-describedby="m-island-tour-text"
    >
      {rect && (
        <div
          aria-hidden="true"
          className="m-island-highlight"
          style={
            index === 0
              ? { inset: 10 }
              : {
                  left: Math.max(4, rect.left - 5),
                  top: Math.max(4, rect.top - 5),
                  width: Math.min(window.innerWidth - 8, rect.width + 10),
                  height: Math.min(rect.height + 10, window.innerHeight - rect.top + 2),
                }
          }
        />
      )}
      <div id="mobile-island-guide" className="m-island-tour-card">
        <div className="m-island-tour-head">
          <Icon size={21} />
          <span className="m-island-tour-step">
            {index + 1} / {steps.length}
          </span>
          <span className="m-island-tour-spacer" />
          <button type="button" onClick={onFinish}>
            跳过引导
          </button>
        </div>
        <div aria-live="polite" aria-atomic="true">
          <h2 id="m-island-tour-title">{title}</h2>
          <p id="m-island-tour-text">{text}</p>
        </div>
        <div className="m-island-tour-foot">
          <div className="m-island-dots" aria-hidden="true">
            {steps.map((step, i) => (
              <i key={step.title} data-active={i === index} />
            ))}
          </div>
          <span className="m-island-tour-spacer" />
          <button type="button" disabled={!index} onClick={() => setIndex(index - 1)}>
            <ArrowLeft size={15} />
            上一步
          </button>
          <button type="button" className="m-island-primary" onClick={last ? onFinish : () => setIndex(index + 1)}>
            {last ? (
              <>
                完成体验
                <Check size={15} />
              </>
            ) : (
              <>
                下一步
                <ArrowRight size={15} />
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
