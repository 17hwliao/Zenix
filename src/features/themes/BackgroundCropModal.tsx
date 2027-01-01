import {useEffect, useLayoutEffect, useRef, useState, type PointerEvent} from 'react';
import {createPortal} from 'react-dom';
import {Pause, Play, RotateCcw, X} from 'lucide-react';
import type {AppearanceBackground} from '../../core/types';
import {useDialogFocus} from '../../ui/useDialogFocus';
import {clampFraming, computeCropRectOnStage, framingFromCropRect, readBackgroundFraming,
  resizeCrop, saveBackgroundFraming, type BackgroundFraming, type CropRect} from './backgroundFraming';
import './BackgroundCropModal.css';

type Props = {open:boolean; background:AppearanceBackground|null; mobile?:boolean;
  onClose:()=>void; onSaved?:(f:BackgroundFraming)=>void};
type Point = {x:number;y:number};
type Gesture = {start:Point; rect:CropRect; handle?:string; distance:number};
const distance = ([a,b]:Point[]) => b ? Math.hypot(a.x-b.x,a.y-b.y) : 0;
const gcd = (a:number,b:number):number => b ? gcd(b,a%b) : a;
const COMMON_RATIOS: [number, string][] = [[16/9,'16:9'],[16/10,'16:10'],[4/3,'4:3'],[3/2,'3:2'],[21/9,'21:9'],[1,'1:1'],[9/16,'9:16'],[9/19,'9:19'],[9/20,'9:20'],[3/4,'3:4']];
function formatWindowRatio(vw:number, vh:number) {
  const r = vw / vh;
  const hit = COMMON_RATIOS.find(([target]) => Math.abs(r - target) / target < 0.025);
  if (hit) return hit[1];
  const u = gcd(vw, vh);
  return vw / u <= 32 && vh / u <= 32 ? `${vw/u}:${vh/u}` : `${vw}×${vh}`;
}

export default function BackgroundCropModal({open,background,...props}:Props) {
  return open && background ? createPortal(<Editor key={background.url} media={background} {...props}/>,document.body) : null;
}

function Editor({media,onClose,onSaved,mobile}:Omit<Props,'open'|'background'> & {media:AppearanceBackground}) {
  const dialog = useDialogFocus<HTMLDialogElement>(true,onClose);
  const stage = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [paused,setPaused] = useState(false);
  const [failed,setFailed] = useState(false);
  const [error,setError] = useState('');
  const [draft,setDraft] = useState(() => readBackgroundFraming(media.url));
  const [natural,setNatural] = useState({w:0,h:0});
  const [size,setSize] = useState({w:0,h:0,vw:innerWidth,vh:innerHeight});
  const [dragging,setDragging] = useState(false);
  const pointers = useRef(new Map<number,Point>());
  const gesture = useRef<Gesture|null>(null);

  useLayoutEffect(() => {
    const node = dialog.current!, area = stage.current!;
    node.showModal();
    const resize = () => {
      pointers.current.clear(); gesture.current=null; setDragging(false);
      setSize({w:area.clientWidth,h:area.clientHeight,vw:innerWidth,vh:innerHeight});
    };
    const observer = new ResizeObserver(resize);
    observer.observe(area);
    window.addEventListener('resize',resize);
    resize();
    return () => {observer.disconnect(); window.removeEventListener('resize',resize); node.close();};
  },[dialog]);
  useEffect(() => {
    const back = (e:Event) => {e.stopImmediatePropagation(); onClose();};
    document.addEventListener('zenix-back',back,true);
    return () => document.removeEventListener('zenix-back',back,true);
  },[onClose]);

  const vw = Math.max(1, Math.round(size.vw)), vh = Math.max(1, Math.round(size.vh));
  const ratio = size.vw/size.vh, windowLabel = formatWindowRatio(vw, vh);
  const scale = natural.w && natural.h ? Math.min(size.w/natural.w,size.h/natural.h) : 0;
  const w = natural.w*scale, h = natural.h*scale;
  const box = computeCropRectOnStage(w,h,ratio,draft);
  const fromRect = (r:CropRect) => framingFromCropRect(w,h,ratio,r,draft.mediaKey);
  const zoom = (value:number) => {
    if (!w || !h) return;
    setDraft(previous => {
      const before = computeCropRectOnStage(w,h,ratio,previous);
      const after = computeCropRectOnStage(w,h,ratio,{...previous,zoom:value});
      return fromRect({...after,left:before.left+(before.width-after.width)/2,top:before.top+(before.height-after.height)/2});
    });
  };
  function begin(event:PointerEvent<HTMLDivElement>) {
    if (event.button!==0 || pointers.current.size>=2) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const start = {x:event.clientX,y:event.clientY};
    pointers.current.set(event.pointerId,start);
    gesture.current = {start,rect:box,handle:(event.target as HTMLElement).dataset.cropHandle,
      distance:distance([...pointers.current.values()])};
    setDragging(true);
  }
  function move(event:PointerEvent) {
    const g = gesture.current;
    if (!g || !pointers.current.has(event.pointerId)) return;
    const x=event.clientX,y=event.clientY,dx=x-g.start.x,dy=y-g.start.y;
    pointers.current.set(event.pointerId,{x,y});
    const r=g.rect;
    if (pointers.current.size===2) {
      const factor=g.distance/Math.max(1,distance([...pointers.current.values()]));
      const width=Math.min(Math.min(w,h*ratio),Math.max(Math.min(w,h*ratio)/4,r.width*factor));
      setDraft(fromRect({width,height:width/ratio,left:r.left+(r.width-width)/2,top:r.top+(r.height-width/ratio)/2}));
    } else setDraft(fromRect(g.handle ? resizeCrop(w,h,ratio,r,g.handle,dx,dy) : {...r,left:r.left+dx,top:r.top+dy}));
  }
  function end(event:PointerEvent) {
    if (!pointers.current.delete(event.pointerId)) return;
    const [start] = pointers.current.values();
    gesture.current = start ? {start,rect:box,distance:0} : null;
    setDragging(!!start);
  }
  function apply() {
    try { saveBackgroundFraming(draft); }
    catch {setError('构图未保存，请检查本地存储空间后重试'); return;}
    onSaved?.(draft); onClose();
  }
  const right = box.left+box.width, bottom = box.top+box.height;
  return <dialog ref={dialog} className="bg-crop-modal" data-mobile={mobile} aria-labelledby="crop-heading"
    onCancel={event=>{event.preventDefault();onClose();}} onKeyDown={event=>event.stopPropagation()}>
    <div className="bg-crop-panel">
      <header><div><h2 id="crop-heading">调整背景构图与缩放</h2>
        <small>{media.kind==='video'?'动态视频':'图片'} · 窗口 {windowLabel}</small></div>
        <button type="button" aria-label="关闭构图编辑器" onClick={onClose}><X size={19}/></button>
      </header>
      <div className="bg-crop-stage" ref={stage} onWheel={e=>zoom(draft.zoom*Math.exp(-e.deltaY*.0015))}>
        <div className="bg-crop-surface" style={{width:w,height:h}} onPointerDown={begin} onPointerMove={move}
          onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}>
          {media.kind==='image' ? <img src={media.url} draggable={false} alt="背景原图" onError={()=>setFailed(true)}
            onLoad={({currentTarget:m})=>setNatural({w:m.naturalWidth,h:m.naturalHeight})}/> :
            <video ref={video} src={media.url} autoPlay muted playsInline loop onError={()=>setFailed(true)}
              onPause={()=>setPaused(true)} onPlay={()=>setPaused(false)}
              onLoadedMetadata={({currentTarget:m})=>setNatural({w:m.videoWidth,h:m.videoHeight})}/>}
          {!!w && !failed && <>
            <div className="bg-crop-mask--top" style={{left:0,right:0,top:0,height:box.top}}/>
            <div className="bg-crop-mask--bottom" style={{left:0,right:0,top:bottom,bottom:0}}/>
            <div className="bg-crop-mask--left" style={{left:0,top:box.top,width:box.left,height:box.height}}/>
            <div className="bg-crop-mask--right" style={{right:0,top:box.top,left:right,height:box.height}}/>
            <div className="bg-crop-box" data-dragging={dragging} style={box} data-x={draft.x} data-y={draft.y}
              tabIndex={0} role="group" aria-label="取景框，使用方向键移动"
              onKeyDown={e=>{
                const step=e.shiftKey?10:1;
                if (e.key.startsWith('Arrow')) {
                  e.preventDefault();
                  setDraft(fromRect({...box,left:box.left+step*(Number(e.key==='ArrowRight')-Number(e.key==='ArrowLeft')),
                    top:box.top+step*(Number(e.key==='ArrowDown')-Number(e.key==='ArrowUp'))}));
                }
              }}>
              {['nw','n','ne','e','se','s','sw','w'].map(handle=><i key={handle} data-crop-handle={handle}
                style={{left:handle.includes('w')?0:handle.includes('e')?'100%':'50%',
                  top:handle.includes('n')?0:handle.includes('s')?'100%':'50%',cursor:handle+'-resize'}}/>)}
            </div>
          </>}
        </div>
        {(!w || failed) && <p role="status">{failed?'无法预览此背景，请更换文件':'正在加载背景…'}</p>}
      </div>
      <footer>
        <div className="bg-crop-tools">
          <label>缩放<input type="range" min="1" max="4" step=".01" value={draft.zoom} disabled={!w || failed}
            onChange={e=>zoom(e.target.valueAsNumber)}/><output>{draft.zoom.toFixed(2)}×</output></label>
          {media.kind==='video' && <button type="button" disabled={!w || failed} onClick={()=>{
            const v=video.current!;
            if (v.paused) void v.play().catch(()=>setError('视频无法播放')); else v.pause();
          }}>{paused?<Play size={16}/>:<Pause size={16}/>}{paused?'播放预览':'暂停预览'}</button>}
          <button type="button" onClick={()=>setDraft(clampFraming({},draft.mediaKey))}><RotateCcw size={16}/>重置居中</button>
        </div>
        <div className="bg-crop-actions">
          <button type="button" onClick={onClose}>取消</button>
          <button type="button" className="bg-crop-apply" disabled={failed || !w} onClick={apply}>应用到背景</button>
        </div>
        {error && <p role="alert">{error}</p>}
      </footer>
    </div>
  </dialog>;
}
