import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {useReducedMotion} from 'framer-motion';
import {useDocumentVisible} from '../../core/useDocumentVisible';
import SkinCharacter from './SkinCharacter';
import {createCharacterReaction,readReactionSettings,validReaction,type CharacterReaction} from './companion-reactions';
import {useSpaceSettings} from '../space/state';
import {clamp,companionLandingReaction,companionPhysicsPlan,findCompanionGround,stepAppCompanion,useAppCompanion,type CompanionAnchor,type CompanionPoint} from './app-companion';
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
  const anchorCallback=useRef(onAnchor);anchorCallback.current=onAnchor;
  const reportAnchor=(point=current.current)=>{const m=measured.current;anchorCallback.current?.(invisible||!m.bodyWidth?null:{left:m.layerLeft+point.x,width:m.bodyWidth,viewportWidth:m.viewportWidth});};
  const latest=useRef({settings,reduced,busy:busy||!!reaction,chatOpen});latest.current={settings,reduced,busy:busy||!!reaction,chatOpen};
  const bounds=()=>measured.current;
  // Pointer motion and physics own only this transform. React updates the
  // character's expression/direction on transitions, never on every movement.
  const apply=(value:CompanionPoint)=>{const b=bounds(),before=current.current;value={...value,x:clamp(value.x,b.width-b.bodyWidth),y:clamp(value.y,b.height-b.bodyHeight)};current.current=value;if(character.current)character.current.style.transform=`translate3d(${value.x}px,${value.y}px,0)`;if(value.mode!==before.mode||value.direction!==before.direction)setPresentation({mode:value.mode,direction:value.direction});};
  const finish=(id:number,cancel=false)=>{const gesture=drag.current;if(!gesture||gesture.id!==id)return;gesture.events.abort();drag.current=null;const body=hitbox.current;if(body?.hasPointerCapture(id))body.releasePointerCapture(id);apply({...current.current,mode:moved.current?'falling':'idle',vx:cancel||!moved.current?0:current.current.vx,vy:cancel||!moved.current?0:current.current.vy,restUntil:performance.now()+1500});wakePhysics.current();reportAnchor();};
  useLayoutEffect(()=>{
    if(invisible||!layer.current||!character.current){anchorCallback.current?.(null);return;}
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
    return()=>{observer.disconnect();surfaceObserver.disconnect();mutations.disconnect();window.removeEventListener('resize',scheduleGround);if(groundFrame)cancelAnimationFrame(groundFrame);if(drag.current)finish(drag.current.id,true);};
  },[invisible]);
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
      if(document.hidden||drag.current)return;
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
  useEffect(()=>{wakePhysics.current();},[settings.wandering,settings.locked,reduced,chatOpen,busy,reaction,invisible]);
  useEffect(()=>{if(settings.locked&&drag.current)finish(drag.current.id,true);},[settings.locked]);
  const width=Math.round(160*settings.scale),height=Math.round(width*4/3),moving=presentation.mode;
  const renderedMotion=moving==='dragged'||moving==='falling'?undefined:reaction?.motion||(!busy&&moving==='walk'?'walk':undefined);
  return <div className="assistant-corner-layer" ref={layer} hidden={invisible} data-scope="application"><div ref={character} className="assistant-corner-character" data-state={phase} data-chat-open={chatOpen} data-movement={moving} data-dragging={moving==='dragged'} data-motion={renderedMotion||'stand'} style={{width,height}}>
      {!invisible&&<SkinCharacter state={moving==='dragged'?'dragged':moving==='falling'?'falling':phase} expression={moving==='dragged'||moving==='falling'?undefined:reaction?.expression} motion={renderedMotion} direction={presentation.direction} reduced={reduced} groundAligned invoke={invoke}/>}
      <button ref={hitbox} type="button" className="assistant-corner-hitbox" data-chat-open={chatOpen} data-dragging={moving==='dragged'} aria-expanded={chatOpen} aria-label={chatOpen?'收起助手对话':'打开助手对话'} title={chatOpen?'应用内助手：点击收起聊天，拖动移动':'应用内助手：点击聊天，拖动移动，松手回到底部'}
    onPointerEnter={event=>{if(event.pointerType!=='mouse')return;hovered.current=true;wakePhysics.current();if(readReactionSettings().mouse&&!busy&&!drag.current)setReaction(createCharacterReaction('happy','look'));}} onPointerLeave={()=>{hovered.current=false;wakePhysics.current();}}
    onPointerDown={event=>{if(event.button!==0||!event.isPrimary||drag.current)return;moved.current=false;if(settings.locked)return;event.preventDefault();const id=event.pointerId,events=new AbortController(),gesture={id,events,x:event.clientX,y:event.clientY,origin:{...current.current},lastX:event.clientX,lastY:event.clientY,lastAt:performance.now()};drag.current=gesture;const options={capture:true,signal:events.signal};window.addEventListener('pointermove',e=>{if(e.pointerId!==id)return;if(e.pointerType==='mouse'&&!(e.buttons&1)){finish(id,true);return;}const dx=e.clientX-gesture.x,dy=e.clientY-gesture.y;if(!moved.current&&Math.hypot(dx,dy)<10)return;moved.current=true;const at=performance.now(),dt=Math.max(.016,(at-gesture.lastAt)/1000);apply({...current.current,x:gesture.origin.x+dx,y:gesture.origin.y+dy,vx:Math.max(-700,Math.min(700,(e.clientX-gesture.lastX)/dt)),vy:Math.max(-700,Math.min(700,(e.clientY-gesture.lastY)/dt)),mode:'dragged'});gesture.lastAt=at;gesture.lastX=e.clientX;gesture.lastY=e.clientY;},options);window.addEventListener('pointerup',e=>finish(e.pointerId),options);window.addEventListener('pointercancel',e=>finish(e.pointerId,true),options);window.addEventListener('blur',()=>finish(id,true),options);if(event.nativeEvent.isTrusted)event.currentTarget.setPointerCapture(id);}}
    onLostPointerCapture={e=>{if(!e.buttons)finish(e.pointerId,true);}}
    onKeyDown={event=>{const offset=arrows[event.key];if(!offset||event.altKey||event.ctrlKey||event.metaKey||settings.locked)return;event.preventDefault();const next={...current.current,x:current.current.x+offset.x,y:current.current.y+offset.y,vx:0,vy:0,mode:'falling' as const,restUntil:performance.now()+1600};apply(next);wakePhysics.current();reportAnchor(next);}}
    onContextMenu={event=>{event.preventDefault();if(readReactionSettings().mouse)setReaction(createCharacterReaction('love','wave'));}}
    onClick={event=>{if(event.detail>0&&moved.current)return;if(readReactionSettings().mouse)setReaction(createCharacterReaction('shy','nod'));onOpen();}}>
    </button></div></div>;
}
