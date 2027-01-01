import {useLayoutEffect,useRef,useState,type CSSProperties} from 'react';
import {FlipHorizontal2,RotateCcw,SlidersHorizontal} from 'lucide-react';
import {light,type Card} from './prismCardTypes';
import {paint,type Layer} from './prismCardStorage';
import {BACK_QUAT,IDENTITY_QUAT,cardProjection,cardDragSensitivity,computeCardOpticalVars,isBackFacing,
  isNeutralQuat,quatToMatrix3d,rotateByScreenDelta,slerpQuat,stepAngularInertia} from './card3dMath';
import './PrismFlashCard.css';

function Print({name,card,portrait}:{name:Layer;card:Card;portrait:boolean}){
  const ref=useRef<HTMLCanvasElement>(null);
  const h=portrait&&name!=='vinyl'?1500:1000;
  useLayoutEffect(()=>{
    const ctx=ref.current!.getContext('2d');
    if(!ctx)return;
    ctx.setTransform(.64,0,0,.64,0,0);
    ctx.clearRect(0,0,1000,h);
    paint(ctx,name,h,card);
  },[h,name,card.theme,card.finish,card.effect,card.border,card.backStyle]);
  return <canvas aria-hidden ref={ref} width={640} height={h*.64} className={'pc-'+name}/>;
}

type Props={
  card:Card; context:'grid'|'free'|'story'|'workshop'; editing?:boolean;
  flipped?:boolean; onFlipChange?:(back:boolean)=>void; resetKey?:number;
  onWorkshop?:()=>void; onOpen?:()=>void;
};

type Gesture={
  id:number; target:Element; rect:DOMRect; sensitivity:number;
  x:number; y:number; time:number; vx:number; vy:number; outside:boolean;
};

function useCardMotion({editing,flipped,resetKey,onFlipChange,onOpen}:Props){
  const root=useRef<HTMLDivElement>(null);
  const orientation=useRef(flipped?BACK_QUAT:IDENTITY_QUAT);
  const moved=useRef(false);
  const notify=useRef(onFlipChange);
  const animate=useRef<(back:boolean)=>void>(()=>{});
  const destination=useRef<boolean|null>(null);
  const previousReset=useRef(resetKey);
  const canReset=!onOpen;
  useLayoutEffect(()=>{notify.current=onFlipChange;},[onFlipChange]);

  useLayoutEffect(()=>{
    const el=root.current!;
    const turn=el.querySelector<HTMLElement>('.pc-turn')!;
    const front=el.querySelector('.pc-front')!,reverse=el.querySelector('.pc-reverse')!;
    const flipButton=el.querySelector('[aria-label="翻转闪卡"]');
    const resetButton=el.querySelector<HTMLButtonElement>('[aria-label="重置视角"]');
    const media=matchMedia('(prefers-reduced-motion: reduce)');
    const reduced=()=>media.matches || !!el.closest('[data-ui-motion=reduced],.yz-reduce-motion');
    let gesture:Gesture|null=null;
    const scene=el.querySelector<HTMLElement>('.pc-scene')!;
    function fit(width:number,height:number){
      const {fit,az,bz}=cardProjection(orientation.current,width,height);
      scene.style.transform='scale('+fit+')';
      scene.style.setProperty('--rim-x',az*43.8+'%');
      scene.style.setProperty('--rim-y',bz*43.8+'%');
    }
    let {width,height}=el.getBoundingClientRect();
    const observer=new ResizeObserver(([entry])=>{
      ({width,height}=entry.contentRect);
      fit(width,height);
    });
    let frame=0;
    let lastTap: {x:number;y:number;time:number}|undefined;
    let back=el.dataset.flipped==='true';
    flipButton?.setAttribute('aria-pressed',String(back));
    function paint(){
      frame=0;
      const q=orientation.current;
      turn.style.transform=quatToMatrix3d(q);
      fit(width,height);
      const {mx,my,bmx,bmy,vx,vy,edgeShade}=computeCardOpticalVars(q);
      const style=el.style;
      style.setProperty('--mx',mx+'%');
      style.setProperty('--my',my+'%');
      style.setProperty('--bmx',bmx+'%');
      style.setProperty('--bmy',bmy+'%');
      style.setProperty('--vx',String(vx));
      style.setProperty('--vy',String(vy));
      style.setProperty('--edge-shade',String(edgeShade));
      const next=isBackFacing(q);
      if(next!==back){
        back=next;
        el.dataset.flipped=String(back);
        front.setAttribute('aria-hidden',String(back));
        reverse.setAttribute('aria-hidden',String(!back));
        flipButton?.setAttribute('aria-pressed',String(back));
        notify.current?.(back);
      }
      if(resetButton){
        const neutral=isNeutralQuat(q);
        if(neutral!==resetButton.hidden){
          if(neutral && document.activeElement===resetButton)
            (flipButton instanceof HTMLElement?flipButton:el).focus({preventScroll:true});
          resetButton.hidden=neutral;
        }
      }
    }
    function clearTilt(){
      el.style.removeProperty('--rx');
      el.style.removeProperty('--ry');
    }
    function stop(){
      destination.current=null;
      cancelAnimationFrame(frame);
      frame=0;
      const g=gesture;
      gesture=null;
      if(g?.target.hasPointerCapture?.(g.id)){try{g.target.releasePointerCapture(g.id);}catch{/* ignore */}}
      delete el.dataset.dragging;
      clearTilt();
    }
    function go(toBack:boolean){
      if(editing)return;
      stop();
      destination.current=toBack;
      const start=performance.now(),from=orientation.current,to=toBack?BACK_QUAT:IDENTITY_QUAT;
      function tween(now:number){
        const t=reduced()?1:Math.min(1,Math.max(0,(now-start)/420));
        orientation.current=t===1?to:slerpQuat(from,to,1-(1-t)**3);
        paint();
        if(t<1)frame=requestAnimationFrame(tween);
        else destination.current=null;
      }
      tween(start);
    }
    animate.current=go;
    function down(e:PointerEvent){
      if(gesture || !e.isPrimary || e.button!==0 || !(e.target instanceof Element) || e.target.closest('.pc-tools'))return;
      const rect=el.getBoundingClientRect(),x=e.clientX,y=e.clientY;
      if(x<rect.left||x>rect.right||y<rect.top||y>rect.bottom)return;
      if(destination.current!==null && destination.current!==back)notify.current?.(back);
      stop();
      moved.current=false;
      // Capture on the original button so a tap still produces its native click.
      if(e.isTrusted){try{e.target.setPointerCapture(e.pointerId);}catch{/* ignore */}}
      gesture={id:e.pointerId,target:e.target,rect,x,y,time:e.timeStamp,vx:0,vy:0,outside:false,
        sensitivity:cardDragSensitivity(rect.width,rect.height)};
      paint();
    }
    function move(e:PointerEvent){
      const g=gesture;
      const x=e.clientX,y=e.clientY;
      if(!g){
        if(e.buttons||e.pointerType==='touch'||(!e.isPrimary&&e.pointerType)||frame||reduced())return;
        const r=el.getBoundingClientRect(),u=(x-r.left)/r.width,v=(y-r.top)/r.height;
        el.style.setProperty('--rx',(.5-v)*20+'deg');
        el.style.setProperty('--ry',(u-.5)*24+'deg');
        el.style.setProperty('--mx',u*100+'%');
        el.style.setProperty('--my',v*100+'%');
        el.style.setProperty('--bmx',(1-u)*100+'%');
        el.style.setProperty('--bmy',v*100+'%');
        return;
      }
      if(g.id!==e.pointerId)return;
      const {left,right,top,bottom}=g.rect;
      if(!moved.current && Math.hypot(x-g.x,y-g.y)<=6)return;
      moved.current=true;
      const outside=x<left||x>right||y<top||y>bottom;
      // Integrate up to the first boundary only. Sliding along the outside
      // or returning from another edge must not rotate the card.
      if(outside||g.outside){
        g.vx=g.vy=0;
        if(g.outside){
          g.outside=outside;
          g.x=x;g.y=y;g.time=e.timeStamp;
          return;
        }
      }
      g.outside=outside;
      const cx=Math.min(right,Math.max(left,x)),cy=Math.min(bottom,Math.max(top,y));
      const dx=cx-g.x,dy=cy-g.y,dt=Math.max(8,e.timeStamp-g.time);
      if(!outside){
        g.vx=dx/dt;g.vy=dy/dt;
      }
      g.x=cx;g.y=cy;g.time=e.timeStamp;
      orientation.current=rotateByScreenDelta(orientation.current,dx,dy,g.sensitivity);
      el.dataset.dragging='true';
      if(!frame)frame=requestAnimationFrame(paint);
    }
    function finish(e:PointerEvent){
      const g=gesture;
      if(!g || e.pointerId!==g.id)return;
      const released=e.type==='pointerup';
      if(released&&(e.clientX!==g.x||e.clientY!==g.y))move(e);
      stop();
      paint();
      if(!released)return;
      if(!moved.current && canReset && e.pointerType==='touch'){
        if(lastTap && e.timeStamp-lastTap.time<350 && Math.hypot(g.x-lastTap.x,g.y-lastTap.y)<24){
          lastTap=undefined;
          go(false);
        }else lastTap={x:g.x,y:g.y,time:e.timeStamp};
        return;
      }
      lastTap=undefined;
      if(!moved.current || reduced() || e.timeStamp-g.time>80 || g.outside)return;
      const {sensitivity}=g;
      const limit=Math.min(1,.024/(Math.hypot(g.vx,g.vy)*sensitivity));
      let vx=g.vx*limit,vy=g.vy*limit,then=performance.now();
      function coast(now:number){
        const step=stepAngularInertia(orientation.current,vx,vy,now-then,sensitivity);
        then=now;vx=step.velX;vy=step.velY;
        orientation.current=step.q;
        paint();
        if(step.active&&!reduced())frame=requestAnimationFrame(coast);
      }
      frame=requestAnimationFrame(coast);
    }
    function leave(){
      if(gesture)return;
      clearTilt();
      if(!frame)paint();
    }
    paint();
    if(editing)return;
    observer.observe(el);
    const controller=new AbortController();
    const options={signal:controller.signal};
    el.addEventListener('pointerdown',down,options);
    el.addEventListener('pointermove',move,options);
    el.addEventListener('pointerleave',leave,options);
    el.addEventListener('pointerup',finish,options);
    el.addEventListener('pointercancel',finish,options);
    el.addEventListener('lostpointercapture',finish,options);
    return ()=>{observer.disconnect();controller.abort();stop();};
  },[editing,canReset]);

  useLayoutEffect(()=>{
    if(previousReset.current!==resetKey){
      previousReset.current=resetKey;
      animate.current(false);
    }else if(flipped!==undefined && flipped!==(destination.current??isBackFacing(orientation.current))){
      animate.current(flipped);
    }
  },[flipped,resetKey,editing]);
  return {root,moved,reset:()=>animate.current(false),flip:()=>animate.current(!(destination.current??isBackFacing(orientation.current)))};
}

export default function PrismFlashCard(props:Props){
  const {card:c,context,editing,onOpen,onWorkshop}=props;
  const {root,moved,reset,flip}=useCardMotion(props);
  const [failed,fail]=useState('');
  const [bgFailed,failBg]=useState('');
  const [back]=useState(!!props.flipped); // Initial DOM only; motion writes subsequent frames.
  const portrait=c.cardAspect==='2:3'||(c.cardAspect==='auto'&&(context==='workshop'||context==='free'));
  const print=(name:Layer)=><Print name={name} card={c} portrait={portrait}/>;
  const showSubject=c.subject&&c.subject!==failed;
  const style={
    '--pc-tone':light[c.theme],'--pc-depth':c.subjectDepth+'px','--pc-foil':c.foilIntensity/100,
    '--pc-glint':c.holoDepth*.42+'px','--pc-scatter':c.diffraction/100,
    '--pc-subject':'translate('+c.subjectX+'%,'+c.subjectY+'%) scale('+c.subjectScale+')',
    '--pc-bg':'translate('+c.bgX+'%,'+c.bgY+'%) scale('+c.bgScale+')','--pc-blur':c.bgBlur+'px',
  } as CSSProperties;
  return <div ref={root} className="hw-holo pc-card" tabIndex={!onOpen&&!editing?-1:undefined} data-widget="holo-card" data-aspect={portrait?'portrait':'square'}
    data-context={context} data-flipped={back} data-effect={c.effect} data-finish={c.finish}
    data-theme-color={c.theme} data-border={c.border} data-back-style={c.backStyle} style={style}
    onDoubleClick={!editing&&!onOpen?e=>{if(!moved.current&&!(e.target as Element).closest('.pc-tools'))reset();}:undefined}>
    <div className="pc-scene"><div className="pc-tilt"><div className="pc-turn">
      {[-.42,-.252,-.084,.084,.252,.42].map(z=><div key={z} className="pc-edge" style={{'--pc-z':z} as CSSProperties}/>)}
      <div className="pc-front" aria-hidden={back}>
        <div className="pc-background">
          <div className="pc-background-art">
            {print('sky')}
            {c.bg&&c.bg!==bgFailed&&<img key={c.bg} alt="" src={c.bg} onError={()=>failBg(c.bg)}/>}
          </div>
        </div>
        <div className="pc-subject"><div>
          {showSubject?<img key={c.subject} className={c.subjectImage?'pc-cutout':'pc-cover'} alt="" src={c.subject} onError={()=>fail(c.subject)}/>:print('vinyl')}
        </div></div>
        {c.finish!=='original'&&<div className="pc-lustre">{print('foil')}</div>}
        {c.effect!=='none'&&<div className="pc-particles">{print('effect')}</div>}
        <div className="pc-ink">
          {c.border!=='none'&&print('frame')}
          {c.collection.trim()&&<span className="pc-collection">{c.collection}</span>}
          <div className="pc-copy">
            {c.technique.trim()&&<span>{c.technique}</span>}
            {c.title.trim()&&<strong>{c.title}</strong>}
            {c.subtitle.trim()&&<span>{c.subtitle}</span>}
            {c.tagline.trim()&&<span>{c.tagline}</span>}
            {c.edition.trim()&&<small>{c.edition}</small>}
          </div>
        </div>
      </div>
      <div className="pc-reverse" aria-hidden={!back}>{print('back')}<div className="pc-back-sheen"/></div>
    </div></div></div>
    {onOpen&&!editing&&<button type="button" className="pc-open" aria-label="查看音乐总结" onClick={e=>{if(!e.detail||!moved.current)onOpen();}}/>}
    <div className="pc-tools hw-item-chrome">
      {!editing&&onWorkshop&&<button type="button" aria-label="翻转闪卡" aria-pressed={back} onClick={flip}><FlipHorizontal2 size={15}/></button>}
      {!editing&&<button type="button" hidden={!back} aria-label="重置视角" title="重置视角" onClick={reset}><RotateCcw size={15}/></button>}
      {onWorkshop&&<button type="button" aria-label="定制闪卡" title="定制闪卡" onClick={onWorkshop}><SlidersHorizontal size={15}/></button>}
    </div>
  </div>;
}
