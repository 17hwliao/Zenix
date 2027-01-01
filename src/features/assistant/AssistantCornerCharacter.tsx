import {createPortal} from 'react-dom';
import {MessageCircle, Minus, Plus, X} from 'lucide-react';
import {useZenbotSkin,zenbotSchemes} from './zenbot-skin';
import {characterMotions,characterExpressions,motionLabels,expressionLabels,skinLabels} from './companion-reactions';
import {normalizeCompanionControl,storeCompanionControl,companionPeekX,type CompanionControlDetail,type AppCompanionSettings} from './app-companion';
import {useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {useReducedMotion} from 'framer-motion';
import {useDocumentVisible} from '../../core/useDocumentVisible';
import SkinCharacter from './SkinCharacter';
import {createCharacterReaction,readReactionSettings,validReaction,type CharacterReaction} from './companion-reactions';
import {useSpaceSettings} from '../space/state';
import {clamp,companionLandingReaction,companionPhysicsPlan,findCompanionGround,stepAppCompanion,useAppCompanion,type CompanionAnchor,type CompanionPoint} from './app-companion';
type Edge = 'left'|'right';
type MenuProps = {
  target:HTMLElement; settings:AppCompanionSettings; edge?:Edge; reaction?:CharacterReaction; error:string;
  control:(detail:CompanionControlDetail)=>void; close:()=>void; open:()=>void;
};

function CompanionMenu({target,settings,edge,reaction,error,control,close,open}:MenuProps){
  const panel=useRef<HTMLDivElement>(null);
  const [section,setSection]=useState<'动作'|'表情'|'配色'>('动作');
  const {scheme}=useZenbotSkin();
  const {scale,wandering}=settings;
  useLayoutEffect(()=>{
    const node=panel.current!;
    const place=()=>{
      const r=(target.parentElement||target).getBoundingClientRect(), w=node.offsetWidth, margin=10;
      const left=r.left-w-margin, right=r.right+margin;
      const beside=left>=margin||right+w<=innerWidth-margin;
      const x=left>=margin?left:beside?right:(innerWidth-w)/2;
      const ceiling=beside?innerHeight:Math.max(180,r.top);
      node.style.maxHeight=Math.max(0,Math.min(innerHeight,ceiling)-margin*2)+'px';
      node.style.left=Math.max(margin,Math.min(x,innerWidth-w-margin))+'px';
      node.style.top=Math.max(margin,Math.min(beside?r.bottom:ceiling,innerHeight-margin)-node.offsetHeight-margin)+'px';
    };
    const outside=(event:Event)=>{if(!node.contains(event.target as Node))close();};
    const escape=(event:KeyboardEvent)=>{
      if(event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();close();target.focus({preventScroll:true});}
    };
    const observer=new ResizeObserver(place);
    observer.observe(node);observer.observe(target);
    place();
    node.focus({preventScroll:true});
    window.addEventListener('resize',place);
    window.addEventListener('keydown',escape,true);
    window.addEventListener('pointerdown',outside,true);
    window.addEventListener('focusin',outside,true);
    return ()=>{
      observer.disconnect();
      window.removeEventListener('resize',place);
      window.removeEventListener('keydown',escape,true);
      window.removeEventListener('pointerdown',outside,true);
      window.removeEventListener('focusin',outside,true);
    };
  },[target,close,edge]);
  return createPortal(<div className="zenbot-menu" role="dialog" aria-label="Zenbot 互动" tabIndex={-1} ref={panel}>
    <header><strong>Zenbot</strong>
      <button onClick={open}><MessageCircle size={15}/>唤醒对话</button>
      <button aria-label="关闭菜单" onClick={()=>{close();target.focus({preventScroll:true});}}><X size={16}/></button>
    </header>
    <div className="zenbot-scale">
      <button aria-label="缩小 10%" disabled={scale<=.4} onClick={()=>control({scaleDelta:-.1})}><Minus size={15}/></button>
      <input type="range" aria-label="人物大小" min="40" max="140" step="1" value={Math.round(scale*100)} onChange={e=>control({scale:Number(e.target.value)/100})}/>
      <button aria-label="放大 10%" disabled={scale>=1.4} onClick={()=>control({scaleDelta:.1})}><Plus size={15}/></button>
      <output>{Math.round(scale*100)}%</output>
      <button onClick={()=>control({scale:.7})}>重置 70%</button>
    </div>
    <div className="zenbot-edge">
      <button aria-pressed={edge==='left'} onClick={()=>control({peek:'left'})}>左边缘</button>
      <button aria-pressed={edge==='right'} onClick={()=>control({peek:'right'})}>右边缘</button>
      <button onClick={()=>control({peek:'exit'})}>回到桌面</button>
      <button role="switch" aria-checked={wandering} onClick={()=>control({roaming:!wandering})}>底部漫步</button>
    </div>
    {error&&<small role="alert">{error}</small>}
    <div className="zenbot-sections" role="group" aria-label="互动类别">
      {(['动作','表情','配色'] as const).map(name=><button key={name} aria-pressed={section===name} onClick={()=>setSection(name)}>{name}</button>)}
    </div>
    <div className="zenbot-choices" role="group" aria-label={section}>
      {section==='动作'&&characterMotions.map(action=><button key={action} data-action={action} aria-pressed={reaction?.motion===action} onClick={()=>control({action})}>{motionLabels[action]}</button>)}
      {section==='表情'&&characterExpressions.map(expression=><button key={expression} data-expression={expression} aria-pressed={reaction?.expression===expression} onClick={()=>control({expression})}>{expressionLabels[expression]}</button>)}
      {section==='配色'&&zenbotSchemes.map(({id,accent})=><button key={id} data-skin={id} aria-pressed={scheme===id} onClick={()=>control({skin:id})}><i style={{background:accent}}/>{skinLabels[id]}</button>)}
    </div>
  </div>,document.body);
}

type Drag={id:number;x:number;y:number;origin:CompanionPoint;events:AbortController;lastX:number;lastY:number;lastAt:number};
const arrows:Record<string,{x:number;y:number}>={ArrowLeft:{x:-16,y:0},ArrowRight:{x:16,y:0},ArrowUp:{x:0,y:-16},ArrowDown:{x:0,y:16}};
export default function AssistantCornerCharacter({hidden=false,chatOpen=false,phase,invoke,onOpen,onAnchor,reaction:modelReaction}:{hidden?:boolean;chatOpen?:boolean;phase:string;invoke:<T=unknown>(args:Record<string,unknown>)=>Promise<T>;onOpen:()=>void;onAnchor?:(anchor:CompanionAnchor|null)=>void;reaction?:CharacterReaction}){
  const layer=useRef<HTMLDivElement>(null),character=useRef<HTMLDivElement>(null),hitbox=useRef<HTMLButtonElement>(null),drag=useRef<Drag|null>(null),moved=useRef(false),hovered=useRef(false),wakePhysics=useRef<()=>void>(()=>{});
  const current=useRef<CompanionPoint>({x:0,y:0,vx:0,vy:0,direction:-1,mode:'idle',restUntil:performance.now()+2200});
  const[presentation,setPresentation]=useState({mode:'idle' as CompanionPoint['mode'],direction:-1 as 1|-1});
  const measured=useRef({width:0,height:0,bodyWidth:0,bodyHeight:0,layerLeft:12,viewportWidth:0});
  const initialized=useRef(false);
  const [reaction,setReaction]=useState<CharacterReaction>();
  useEffect(()=>{if(!modelReaction)setReaction(undefined);else if(readReactionSettings().model&&validReaction(modelReaction))setReaction(modelReaction);},[modelReaction]);
  useEffect(()=>{const show=(event:Event)=>{const next=(event as CustomEvent).detail;if(validReaction(next))setReaction(next);};const reset=()=>setReaction(undefined);window.addEventListener('zenix-companion-reaction',show);window.addEventListener('zenix-companion-configured',reset);return()=>{window.removeEventListener('zenix-companion-reaction',show);window.removeEventListener('zenix-companion-configured',reset);};},[]);
  useEffect(()=>{if(!reaction)return;const timer=setTimeout(()=>setReaction(undefined),Math.max(0,reaction.expiresAt-Date.now()));return()=>clearTimeout(timer);},[reaction]);
  const settings=useAppCompanion(),space=useSpaceSettings(),systemReduced=useReducedMotion();
  const visible=useDocumentVisible();
  const reduced=settings.reduced||space.motion==='reduced'||Boolean(systemReduced),invisible=hidden||settings.hidden||!visible,busy=['listening','thinking','executing','talking','preparing'].includes(phase);
  const [menu,setMenu]=useState(false),[edge,setEdge]=useState<Edge>();
  const [error,setError]=useState(''),[tilt,setTilt]=useState(0);
  const gaze=useRef({x:0,y:0}),saveRevision=useRef(0);
  const close=useCallback(()=>setMenu(false),[]);
  const control=useCallback((input:CompanionControlDetail)=>{
    const detail=normalizeCompanionControl(input);
    if(detail.peek){
      setEdge(detail.peek==='exit'?undefined:detail.peek);
      setReaction(undefined);
    }
    if(detail.action||detail.expression){
      const cue=createCharacterReaction(detail.expression||'neutral',detail.action||'stand',detail.duration);
      setReaction(previous=>({...cue,
        expression:detail.expression||previous?.expression||'neutral',
        motion:detail.action||previous?.motion||'stand',
      }));
    }
    if(detail.skin||detail.scale!==undefined||detail.scaleDelta!==undefined||detail.roaming!==undefined||detail.hidden!==undefined){
      const token=++saveRevision.current;
      setError('');
      void storeCompanionControl(detail,invoke).catch(()=>{
        if(token===saveRevision.current)setError('形象设置未能同步，请重新调整。');
      });
    }
  },[invoke]);
  useEffect(()=>{
    const receive=(event:Event)=>control((event as CustomEvent).detail);
    window.addEventListener('zenix-companion-control',receive);
    return ()=>{window.removeEventListener('zenix-companion-control',receive);};
  },[control]);
  useEffect(()=>{
    if(invisible){close();return;}
    if(reduced){gaze.current.x=gaze.current.y=0;return;}
    const follow=(event:PointerEvent)=>{
      const b=measured.current,point=current.current;
      gaze.current.x=(event.clientX-b.layerLeft-point.x-b.bodyWidth/2)/180;
      gaze.current.y=(event.clientY-(layer.current?.offsetTop||0)-point.y-b.bodyHeight*.4)/160;
    };
    const reset=()=>{gaze.current.x=gaze.current.y=0;};
    window.addEventListener('pointermove',follow,{passive:true});
    window.addEventListener('blur',reset);
    window.addEventListener('pointercancel',reset);
    return ()=>{window.removeEventListener('pointermove',follow);window.removeEventListener('blur',reset);window.removeEventListener('pointercancel',reset);};
  },[invisible,reduced,close]);
  const anchorCallback=useRef(onAnchor);anchorCallback.current=onAnchor;
  const reportAnchor=(point=current.current)=>{const m=measured.current;anchorCallback.current?.(invisible||!m.bodyWidth?null:{left:m.layerLeft+point.x,width:m.bodyWidth,viewportWidth:m.viewportWidth});};
  const latest=useRef({settings,reduced,busy:busy||!!reaction||menu,chatOpen,edge});latest.current={settings,reduced,busy:busy||!!reaction||menu,chatOpen,edge};
  const bounds=()=>measured.current;
  // Pointer motion and physics own only this transform. React updates the
  // character's expression/direction on transitions, never on every movement.
  const apply=(value:CompanionPoint)=>{const b=bounds(),before=current.current;const side=latest.current.edge;
    value=side?{...value,x:companionPeekX(side,b),y:Math.max(0,b.height-b.bodyHeight),vx:0,vy:0,mode:'idle',direction:side==='left'?1:-1}
      :{...value,x:clamp(value.x,b.width-b.bodyWidth),y:clamp(value.y,b.height-b.bodyHeight)};current.current=value;if(character.current)character.current.style.transform=`translate3d(${value.x}px,${value.y}px,0)`;if(value.mode!==before.mode||value.direction!==before.direction)setPresentation({mode:value.mode,direction:value.direction});};
  const finish=(id:number,cancel=false)=>{const gesture=drag.current;if(!gesture||gesture.id!==id)return;gesture.events.abort();drag.current=null;setTilt(0);const body=hitbox.current;if(body?.hasPointerCapture(id))body.releasePointerCapture(id);apply({...current.current,mode:moved.current?'falling':'idle',vx:cancel||!moved.current?0:current.current.vx,vy:cancel||!moved.current?0:current.current.vy,restUntil:performance.now()+1500});wakePhysics.current();reportAnchor();};
  useLayoutEffect(()=>{
    if(invisible||!layer.current||!character.current){if(drag.current)finish(drag.current.id,true);anchorCallback.current?.(null);return;}
    const area=layer.current,body=character.current;
    let groundElement:HTMLElement|null=null,groundFrame=0;
    const resize=()=>{const previous=bounds(),point=current.current,grounded=initialized.current&&!drag.current&&point.mode!=='falling'&&point.y>=Math.max(0,previous.height-previous.bodyHeight)-.5,rect=area.getBoundingClientRect();measured.current={width:area.clientWidth,height:area.clientHeight,bodyWidth:body.offsetWidth,bodyHeight:body.offsetHeight,layerLeft:rect.left,viewportWidth:document.documentElement.clientWidth||window.innerWidth};const b=bounds(),floor=Math.max(0,b.height-b.bodyHeight);apply(initialized.current?{...point,y:grounded?floor:Math.min(point.y,floor)}:{...point,x:b.width-b.bodyWidth-10,y:floor});initialized.current=true;reportAnchor();};
    const surfaceObserver=new ResizeObserver(()=>scheduleGround());
    const syncGround=()=>{
      groundFrame=0;
      const ground=findCompanionGround();
      if(groundElement!==ground?.element){
        surfaceObserver.disconnect();
        groundElement=ground?.element||null;
        if(groundElement)surfaceObserver.observe(groundElement);
      }
      const nextBottom=ground?.bottomOffset??0;
      const currentBottom=Number.parseFloat(area.style.getPropertyValue('--assistant-ground-bottom'))||0;
      if(Math.abs(nextBottom-currentBottom)>.25)area.style.setProperty('--assistant-ground-bottom',`${nextBottom}px`);
      area.closest<HTMLElement>('.assistant-conversation')?.style.setProperty('--assistant-ground-bottom',`${nextBottom}px`);
      area.closest<HTMLElement>('.assistant-conversation')?.style.setProperty('--assistant-body-height',`${body.offsetHeight}px`);
      resize();
    };
    const scheduleGround=()=>{if(!groundFrame)groundFrame=requestAnimationFrame(syncGround);};
    const observer=new ResizeObserver(()=>{resize();wakePhysics.current();});
    observer.observe(area);
    observer.observe(body);
    const mutations=new MutationObserver(scheduleGround);
    mutations.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden','aria-hidden','inert','data-companion-ground','data-companion-ground-priority']});
    window.addEventListener('resize',scheduleGround);
    resize();
    scheduleGround();
    return()=>{observer.disconnect();surfaceObserver.disconnect();mutations.disconnect();window.removeEventListener('resize',scheduleGround);if(groundFrame)cancelAnimationFrame(groundFrame);};
  },[invisible,edge]);
  useLayoutEffect(()=>{if(invisible)return;reportAnchor();if(!chatOpen||drag.current)return;const m=measured.current,point=current.current;if(!m.viewportWidth||!m.bodyWidth)return;const face:(1|-1)=m.layerLeft+point.x+m.bodyWidth/2>=m.viewportWidth/2?-1:1;const nextMode=point.mode==='walk'?'idle':point.mode;if(point.direction!==face||point.mode!==nextMode)apply({...point,direction:face,mode:nextMode});},[chatOpen,invisible]);
  useEffect(()=>{
    if(invisible)return;
    let frame=0,timer:number|undefined,last=performance.now(),dead=false;
    const stopTimer=()=>{if(timer!==undefined){window.clearTimeout(timer);timer=undefined;}};
    const schedule=()=>{if(dead||frame||timer!==undefined||document.hidden)return;frame=window.requestAnimationFrame(tick);};
    const tick=(now:number)=>{
      frame=0;
      if(dead)return;
      const dt=Math.min(.1,Math.max(0,(now-last)/1000));last=now;
      const options=latest.current;
      if(document.hidden||drag.current||options.edge)return;
      const area=bounds(),physicsOptions={walk:options.settings.wandering,paused:hovered.current||options.chatOpen||options.settings.locked||options.busy,reduced:options.reduced};
      const next=stepAppCompanion(current.current,area,dt,now,physicsOptions),before=current.current;
      if(next.x!==before.x||next.y!==before.y||next.mode!==before.mode||next.direction!==before.direction){apply(next);if(before.mode==='falling'&&next.mode==='idle'){reportAnchor(next);if(!options.reduced){const cue=companionLandingReaction(before.vy+1450*dt);setReaction(createCharacterReaction(cue.expression,cue.motion));}}}else current.current=next;
      const plan=companionPhysicsPlan(next,area,now,physicsOptions);
      if(plan.active)schedule();
      else if(plan.delayMs>0)timer=window.setTimeout(()=>{timer=undefined;schedule();},plan.delayMs);
    };
    const wake=()=>{last=performance.now();stopTimer();schedule();};
    const visibility=()=>{if(document.hidden){cancelAnimationFrame(frame);frame=0;stopTimer();}else wake();};
    wakePhysics.current=wake;
    document.addEventListener('visibilitychange',visibility);
    wake();
    return()=>{
      dead=true;cancelAnimationFrame(frame);stopTimer();document.removeEventListener('visibilitychange',visibility);
      if(wakePhysics.current===wake)wakePhysics.current=()=>{};
    };
  },[invisible]);
  useEffect(()=>{wakePhysics.current();},[settings.wandering,settings.locked,reduced,chatOpen,busy,reaction,invisible,edge,menu]);
  useEffect(()=>()=>{saveRevision.current++;drag.current?.events.abort();},[]);
  useEffect(()=>{if(settings.locked&&drag.current)finish(drag.current.id,true);},[settings.locked]);
  const width=Math.round(160*settings.scale),height=Math.round(width*4/3),moving=presentation.mode;
  const renderedMotion=moving==='dragged'||moving==='falling'?undefined:reaction?.motion||(edge?'peek':undefined)||(!busy&&moving==='walk'?'walk':undefined);
  return <>
    {menu&&!invisible&&hitbox.current&&<CompanionMenu target={hitbox.current} settings={settings} edge={edge} reaction={reaction}
      error={error} control={control} close={close} open={()=>{close();if(!chatOpen)onOpen();}}/>}
    <div className="assistant-corner-layer" data-peek={edge} ref={layer} hidden={invisible} data-scope="application"><div ref={character} className="assistant-corner-character" data-peek={edge} data-state={phase} data-chat-open={chatOpen} data-movement={moving} data-dragging={moving==='dragged'} data-motion={renderedMotion||'stand'} style={{width,height}}>
      {!invisible&&<SkinCharacter state={moving==='dragged'?'dragged':moving==='falling'?'falling':phase} expression={moving==='dragged'||moving==='falling'?undefined:reaction?.expression||(edge?'wink':undefined)} tilt={tilt} gaze={gaze.current} motion={renderedMotion} direction={presentation.direction} reduced={reduced} groundAligned invoke={invoke}/>}
      <button ref={hitbox} type="button" className="assistant-corner-hitbox" data-chat-open={chatOpen} data-dragging={moving==='dragged'} aria-haspopup="dialog" aria-expanded={menu||chatOpen} aria-label={chatOpen?'收起助手对话':'打开助手对话'} title={chatOpen?'应用内助手：点击收起聊天，拖动移动':'应用内助手：点击聊天，拖动移动，松手回到底部'}
    onPointerEnter={event=>{if(event.pointerType!=='mouse')return;hovered.current=true;wakePhysics.current();if(readReactionSettings().mouse&&!busy&&!drag.current&&!menu&&!edge)setReaction(createCharacterReaction('happy','look'));}} onPointerLeave={()=>{hovered.current=false;wakePhysics.current();}}
    onPointerDown={event=>{if(event.button!==0||!event.isPrimary||drag.current)return;moved.current=false;event.preventDefault();const id=event.pointerId,events=new AbortController(),gesture={id,events,x:event.clientX,y:event.clientY,origin:{...current.current},lastX:event.clientX,lastY:event.clientY,lastAt:performance.now()};drag.current=gesture;const options={capture:true,signal:events.signal};
      if(event.pointerType==='touch'){
        const timer=window.setTimeout(()=>{
          if(drag.current!==gesture||moved.current)return;
          finish(id,true);
          moved.current=true;
          setMenu(true);
        },480);
        events.signal.addEventListener('abort',()=>clearTimeout(timer),{once:true});
      }
      window.addEventListener('pointermove',e=>{if(e.pointerId!==id)return;if(e.pointerType==='mouse'&&!(e.buttons&1)){finish(id,true);return;}const dx=e.clientX-gesture.x,dy=e.clientY-gesture.y;if(!moved.current&&Math.hypot(dx,dy)<10)return;moved.current=true;
        if(settings.locked)return;
        if(latest.current.edge){latest.current.edge=undefined;setEdge(undefined);}
        const at=performance.now(),dt=Math.max(.016,(at-gesture.lastAt)/1000);apply({...current.current,x:gesture.origin.x+dx,y:gesture.origin.y+dy,vx:Math.max(-700,Math.min(700,(e.clientX-gesture.lastX)/dt)),vy:Math.max(-700,Math.min(700,(e.clientY-gesture.lastY)/dt)),mode:'dragged'});setTilt(current.current.vx/60);gesture.lastAt=at;gesture.lastX=e.clientX;gesture.lastY=e.clientY;},options);window.addEventListener('pointerup',e=>finish(e.pointerId),options);window.addEventListener('pointercancel',e=>finish(e.pointerId,true),options);window.addEventListener('blur',()=>finish(id,true),options);if(event.nativeEvent.isTrusted)event.currentTarget.setPointerCapture(id);}}
    onLostPointerCapture={e=>{if(!e.buttons)finish(e.pointerId,true);}}
    onKeyDown={event=>{const offset=arrows[event.key];if(!offset||event.altKey||event.ctrlKey||event.metaKey||settings.locked)return;event.preventDefault();if(edge){latest.current.edge=undefined;setEdge(undefined);}const next={...current.current,x:current.current.x+offset.x,y:current.current.y+offset.y,vx:0,vy:0,mode:'falling' as const,restUntil:performance.now()+1600};apply(next);wakePhysics.current();reportAnchor(next);}}
    onContextMenu={event=>{event.preventDefault();if(!drag.current&&(event.nativeEvent as PointerEvent).pointerType!=='touch')setMenu(true);}}
    onClick={event=>{if(menu||event.detail>0&&moved.current)return;if(readReactionSettings().mouse)setReaction(createCharacterReaction('shy','nod'));onOpen();}}>
    </button></div></div></>;
}
