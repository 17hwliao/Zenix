import {useLayoutEffect, useState} from 'react';
import {ArrowLeft, ArrowRight, Check, GalleryHorizontal, PanelTop, Search, Sparkles} from 'lucide-react';
import {useDialogFocus} from './useDialogFocus';

const steps = [
  {title:'纯净壁纸舞台', icon:GalleryHorizontal, target:'.yz-shell--island',
    text:'把九成以上的视野留给喜欢的图片或视频。展开灵动岛后，轻点空白画布就能收起面板。'},
  {title:'顶部灵动岛中枢', icon:PanelTop, target:'.zenix-dynamic-island',
    text:'点顶部胶囊，切歌、打开歌单和本地曲库，或从「工具」进入 K 歌。按 Esc 可逐层返回画布。'},
  {title:'极速搜歌与上手', icon:Search, target:'.zenix-island-ambient',
    text:<>按 <kbd>Ctrl + K</kbd> 随时搜歌。第一次使用，可以从岛内导入本地音乐文件夹或添加音乐源。左下角也能直达音乐。</>},
  {title:'随心切换与星音陪伴', icon:Sparkles, target:'.assistant-corner-character',
    text:'在「画布」里调节壁纸，或切回经典侧边栏。轻点右下角的星音，可配置 DeepSeek、通义千问等模型。'},
];

export default function IslandOnboardingTour({onFinish, onSearch}: {onFinish(): void; onSearch(): void}) {
  const [index, setIndex] = useState(0);
  const dialog = useDialogFocus<HTMLDivElement>(true, onFinish);
  const {title, text, icon:Icon, target} = steps[index];
  const [rect, setRect] = useState<DOMRect>();
  const last = index === steps.length - 1;
  useLayoutEffect(() => {
    // Follow the character even when it moves, and remeasure after resizing.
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

  return <div className="zenix-island-tour" role="dialog" aria-modal="true" ref={dialog} tabIndex={-1}
    aria-labelledby="island-tour-title" aria-describedby="island-tour-text" onKeyDown={event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault(); onSearch();
      }
    }}>
    {rect && <div aria-hidden="true" className="island-highlight" style={index === 0 ? {inset:12} : {
      left:rect.left-5, top:rect.top-5, width:rect.width+10, height:Math.min(rect.height+10, innerHeight-rect.top+2),
    }}/>}
    <div id="island-guide" className="island-tour-card">
      <div className="island-actions">
        <Icon size={23}/><span>{index+1} / {steps.length}</span>
        <span className="island-spacer"/>
        <button onClick={onFinish}>跳过引导</button>
      </div>
      <div aria-live="polite" aria-atomic="true">
        <h2 id="island-tour-title">{title}</h2>
        <p id="island-tour-text">{text}</p>
      </div>
      <div className="island-actions">
        <div className="island-dots" aria-hidden="true">{steps.map((step,i) => <i key={step.title} data-active={i === index}/>)}</div>
        <span className="island-spacer"/>
        <button disabled={!index} onClick={() => setIndex(index-1)}><ArrowLeft size={15}/>上一步</button>
        <button className="island-primary" onClick={last ? onFinish : () => setIndex(index+1)}>
          {last ? <>完成体验<Check size={15}/></> : <>下一步<ArrowRight size={15}/></>}
        </button>
      </div>
    </div>
  </div>;
}
