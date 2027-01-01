import {useEffect,useState} from 'react';
import {companionScale,normalizeCompanionControl} from './companion-reactions';
import {readZenbotSkin,storeZenbotSkin} from './zenbot-skin';
export {companionScale,normalizeCompanionControl};
export type CompanionControlDetail = {
  action?:string; expression?:string; skin?:string; scale?:number; scaleDelta?:number;
  peek?:'left'|'right'|'exit'; roaming?:boolean; hidden?:boolean; duration?:number;
};
export type AppCompanionSettings={scale:number;wandering:boolean;locked:boolean;hidden:boolean;reduced:boolean};
const scaleKey='zenix.assistant.zenbot-scale.v1', roamingKey='zenix.assistant.zenbot-roaming.v2', uiKey='zenix.assistant.ui.v1';
export function readAppCompanion():AppCompanionSettings {
  try {
    const ui=JSON.parse(localStorage.getItem(uiKey)||'{}');
    return {scale:companionScale(Number(localStorage.getItem(scaleKey)||.7)),wandering:localStorage.getItem(roamingKey)!=='false',
      locked:ui.locked===true,hidden:ui.hidden===true,reduced:ui.reduced===true};
  } catch {return {scale:.7,wandering:true,locked:false,hidden:false,reduced:false};}
}
export function useAppCompanion(){
  const [value,setValue]=useState(readAppCompanion);
  useEffect(()=>{
    const update=()=>setValue(readAppCompanion());
    const events=['zenix-assistant-ui','zenix-assistant-ui-changed','zenix-assistant-figure','storage'];
    events.forEach(event=>window.addEventListener(event,update));
    return ()=>events.forEach(event=>window.removeEventListener(event,update));
  },[]);
  return value;
}

// Both native hosts accept complete figure snapshots. Apply locally before IPC.
export async function storeCompanionControl(detail:CompanionControlDetail,invoke:(args:Record<string,unknown>)=>Promise<unknown>){
  const {scale,scaleDelta,skin,roaming,hidden}=normalizeCompanionControl(detail);
  const figureChanged=scale!==undefined||scaleDelta!==undefined||skin!==undefined||roaming!==undefined;
  if(!figureChanged&&hidden===undefined)return;
  if(hidden!==undefined){
    const previous=JSON.parse(localStorage.getItem(uiKey)||'{}');
    localStorage.setItem(uiKey,JSON.stringify({...previous,hidden}));
  }
  if(scale!==undefined||scaleDelta!==undefined) localStorage.setItem(scaleKey,String(scale??companionScale(readAppCompanion().scale+scaleDelta!)));
  if(roaming!==undefined)localStorage.setItem(roamingKey,String(roaming));
  if(skin)storeZenbotSkin(skin,'default');
  window.dispatchEvent(new Event('zenix-assistant-ui-changed'));
  if(figureChanged){
    const settings=readAppCompanion();
    await invoke({operation:'assistant',action:'figure',figure:'zenbot',...readZenbotSkin(),scale:settings.scale,wandering:settings.wandering});
  }
}
export function companionPeekX(side:'left'|'right',bounds:CompanionBounds){
  const overhang=bounds.bodyWidth*.43;
  return side==='left' ? -overhang : bounds.width-bounds.bodyWidth+overhang;
}
export type CompanionPoint={x:number;y:number;vx:number;vy:number;direction:1|-1;mode:'idle'|'walk'|'falling'|'dragged';restUntil:number};
export type CompanionBounds={width:number;height:number;bodyWidth:number;bodyHeight:number};
export type CompanionPhysicsOptions={walk:boolean;paused:boolean;reduced:boolean};
export const clamp=(value:number,max:number)=>Math.max(0,Math.min(value,Math.max(0,max)));
export function stepAppCompanion(state:CompanionPoint,bounds:CompanionBounds,seconds:number,now:number,options:CompanionPhysicsOptions):CompanionPoint{
  const right=Math.max(0,bounds.width-bounds.bodyWidth),floor=Math.max(0,bounds.height-bounds.bodyHeight),next={...state,x:clamp(state.x,right),y:clamp(state.y,floor)};
  if(next.mode==='dragged')return next;
  const dt=Math.max(0,Math.min(.1,seconds));
  if(options.reduced)return{...next,y:floor,vx:0,vy:0,mode:'idle'};
  if(next.y<floor||next.mode==='falling'){
    const decay=Math.exp(-dt*1.4);
    next.x=clamp(next.x+next.vx*(1-decay)/1.4,right);
    next.y=clamp(next.y+next.vy*dt+725*dt*dt,floor);
    next.vy+=1450*dt;next.vx*=decay;next.mode='falling';
    if(next.y>=floor){next.vx=0;next.vy=0;next.mode='idle';next.restUntil=now+900;}
  }else{next.mode=options.walk&&!options.paused&&now>=next.restUntil?'walk':'idle';if(next.mode==='walk'){next.x=clamp(next.x+next.direction*27*dt,right);if(next.x<=0||next.x>=right)next.direction=next.x<=0?1:-1;}}
  return next;
}
export function companionPhysicsPlan(state:CompanionPoint,bounds:CompanionBounds,now:number,options:CompanionPhysicsOptions):{active:boolean;delayMs:number}{
  const right=Math.max(0,bounds.width-bounds.bodyWidth),floor=Math.max(0,bounds.height-bounds.bodyHeight);
  if(options.reduced)return{active:false,delayMs:0};
  if(state.y<floor||state.mode==='falling')return{active:true,delayMs:0};
  if(state.mode==='dragged'||options.paused||!options.walk||right<=0)return{active:false,delayMs:0};
  if(now<state.restUntil)return{active:false,delayMs:Math.max(16,Math.ceil(state.restUntil-now))};
  return{active:true,delayMs:0};
}
export type CompanionAnchor={left:number;width:number;viewportWidth:number};
export type CompanionGround={element:HTMLElement;kind:string;top:number;bottomOffset:number};
const companionGroundSelector='[data-companion-ground],.mobile-mini,.mobile-nav';
const companionGroundKind=(element:HTMLElement)=>{
  if(element.dataset.companionGround)return element.dataset.companionGround;
  if(element.classList.contains('mobile-nav'))return'navigation';
  return'playback';
};
/**
 * Resolve the visible application surface under the companion's feet. A
 * playback dock outranks navigation, while a mounted mobile mini player
 * outranks the nav that sits beneath it.
 */
export function findCompanionGround(doc:Document=document):CompanionGround|null{
  const viewportHeight=doc.defaultView?.innerHeight||window.innerHeight;
  const candidates:[HTMLElement,DOMRect,number][] = [];
  for(const element of doc.querySelectorAll<HTMLElement>(companionGroundSelector)){
    if(element.closest('[inert],[hidden],[aria-hidden="true"]'))continue;
    const style=doc.defaultView?.getComputedStyle(element);
    if(!style||style.display==='none'||style.visibility==='hidden'||style.visibility==='collapse'||Number(style.opacity)===0)continue;
    const rect=element.getBoundingClientRect();
    if(rect.width<1||rect.height<1||rect.bottom<=0||rect.top>=viewportHeight)continue;
    const kind=companionGroundKind(element);
    const declared=Number(element.dataset.companionGroundPriority);
    const priority=Number.isFinite(declared)?declared:kind==='playback'?30:kind==='navigation'?20:10;
    candidates.push([element,rect,priority]);
  }
  candidates.sort((left,right)=>right[2]-left[2]||left[1].top-right[1].top);
  const [element,rect]=candidates[0]||[];
  if(!element||!rect)return null;
  return{
    element,
    kind:companionGroundKind(element),
    top:Math.max(0,Math.min(viewportHeight,rect.top)),
    bottomOffset:Math.max(0,Math.min(viewportHeight,viewportHeight-rect.top)),
  };
}
export function companionChatRight(anchor:CompanionAnchor|null|undefined,panelWidth=366,margin=12,gap=12):number{
  if(!anchor||anchor.viewportWidth<=0||anchor.width<=0)return 22;
  const vw=anchor.viewportWidth,actualWidth=Math.min(panelWidth,Math.max(0,vw-margin*2));
  const leftSide=anchor.left-gap-actualWidth,rightSide=anchor.left+anchor.width+gap;
  const x=anchor.left+anchor.width/2>=vw/2
    ?(leftSide>=margin?leftSide:rightSide+actualWidth<=vw-margin?rightSide:vw-margin-actualWidth)
    :(rightSide+actualWidth<=vw-margin?rightSide:leftSide>=margin?leftSide:margin);
  const clamped=Math.max(margin,Math.min(x,Math.max(margin,vw-margin-actualWidth)));
  return Math.round(vw-(clamped+actualWidth));
}

/** Idle/rest never escalates into sleeping; impact cues use only supported actions. */
export const companionRestPolicy={willSleep:false} as const;
export function companionLandingReaction(impact:number){return impact>=520?{expression:'flustered',motion:'shiver'}:{expression:'happy',motion:'hop'};}
