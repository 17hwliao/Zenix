import {Component,lazy,Suspense,useEffect,useRef,useState,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import type {MobileSnapshot} from '../mobile/native';
import {command,observeAssistantOpen,isNativeMobile} from '../mobile/native';
import './FeatureLauncher.css';
import AssistantConversation from './assistant/AssistantConversation';
import FeatureLauncherButton from './FeatureLauncherButton';

const Workbench = lazy(() => import('./FeatureWorkbench'));
const MusicTools = lazy(() => import('../ui/MusicTools'));
function AssistantStatsHost({mobile,close}:{mobile:boolean;close:()=>void}){
 const invoke=async<T,>(args:Record<string,unknown>):Promise<T>=>{
  if(mobile)return command<T>('features',args);
  if(!window.yzqxy?.companion)throw Error('请在客户端查看听歌统计');
  return window.yzqxy.companion.invoke(args) as Promise<T>;
 };
 return createPortal(<FeatureBoundary close={close}><Suspense fallback={<div className="zenix-feature-loading" role="status">正在打开听歌统计<button onClick={close}>关闭</button></div>}><MusicTools singleTool initial="stats" platform={mobile?'Android':'Windows'} invoke={invoke} close={close}/></Suspense></FeatureBoundary>,document.body);
}
function useFallbackDismiss(open:boolean,close:()=>void){const current=useRef(close);current.current=close;useEffect(()=>{if(!open)return;const key=(event:KeyboardEvent)=>{if(event.defaultPrevented||document.activeElement instanceof Element&&document.activeElement.closest('dialog[open],[role="dialog"][aria-modal="true"]'))return;if(event.key==='Escape'&&document.querySelector('.zenix-feature-loading')&&!document.querySelector('.zenix-feature-workbench')){event.preventDefault();event.stopImmediatePropagation();current.current();}};window.addEventListener('keydown',key,true);return()=>window.removeEventListener('keydown',key,true);},[open]);}

/** Load optional tools only on demand; playback stays in its original host. */
export default function FeatureLauncher({tab, focused, children}: {mobileSnapshot?: MobileSnapshot; tab?: string; focused?: boolean; children?: ReactNode}) {
  return <FeatureLauncherButton tab={tab} focused={focused}>{children}</FeatureLauncherButton>;
}
class FeatureBoundary extends Component<{children:ReactNode;close:()=>void},{failed:boolean}>{state={failed:false};static getDerivedStateFromError(){return{failed:true};}render(){return this.state.failed?<div className="zenix-feature-loading" role="alert">音乐工作台暂时无法打开，当前播放和资料保留。<button onClick={this.props.close}>关闭</button></div>:this.props.children;}}
export function FeatureHost({mobile=false,initialTab,openKaraokeMode,openConversation=false,openStats=false,suppressed=false}:{mobile?:boolean;initialTab?:string;openKaraokeMode?:'solo'|'lan';openConversation?:boolean;openStats?:boolean;suppressed?:boolean}){
 const [request,setRequest]=useState<{tab:string;karaokeMode?:'solo'|'lan';focused?:boolean;revision:number}|undefined>(()=>initialTab?{tab:initialTab,karaokeMode:openKaraokeMode,revision:1}:undefined);
 const [assistantRequest,setAssistantRequest]=useState(openConversation?1:0);
 const [statsOpen,setStatsOpen]=useState(openStats);
 const conversationBack=useRef<(() => void) | undefined>(undefined);
 const tab=request?.tab;
 const setTab=(value:string|undefined,karaokeMode?:'solo'|'lan',focused?:boolean)=>setRequest(previous=>value?{tab:value,karaokeMode,focused,revision:(previous?.revision||0)+1}:undefined);
 useFallbackDismiss(Boolean(tab),()=>setTab(undefined));
 useEffect(() => {
  if (!mobile) return;
  const onBack = (event: Event) => {
   // The native top-layer confirm owns its own capture listener.
   if (document.querySelector('dialog.zenix-glass-dialog[open]')) return;
   const dialog = document.querySelector<HTMLDialogElement>('dialog[open]');
   if (dialog) {
    if (dialog.dispatchEvent(new Event('cancel',{cancelable:true}))) dialog.close();
   } else if (statsOpen) setStatsOpen(false);
   else if (tab) setRequest(undefined);
   else if (conversationBack.current) conversationBack.current();
   else return;
   event.stopImmediatePropagation();
  };
  document.addEventListener('zenix-back', onBack, true);
  return () => document.removeEventListener('zenix-back', onBack, true);
 }, [mobile, statsOpen, tab]);
 useEffect(()=>{const close=()=>setTab(undefined);window.addEventListener('zenix-assistant-navigation-applied',close);return()=>window.removeEventListener('zenix-assistant-navigation-applied',close);},[]);
 useEffect(()=>{if(mobile)return;const update=(event?:Event)=>{try{const motion=event?(event as CustomEvent).detail?.motion:JSON.parse(localStorage.getItem('zenix.space.features.v1')||'{}').motion;void window.yzqxy?.companion?.invoke({operation:'assistant',action:'configure',motion:motion||'full'}).catch(()=>{});}catch{}};update();window.addEventListener('zenix-space-settings',update);return()=>window.removeEventListener('zenix-space-settings',update);},[mobile]);
 useEffect(()=>{const conversation=()=>setAssistantRequest(value=>value+1);const stats=()=>setStatsOpen(true);window.addEventListener('zenix-assistant-conversation',conversation);window.addEventListener('zenix-open-assistant-stats',stats);return()=>{window.removeEventListener('zenix-assistant-conversation',conversation);window.removeEventListener('zenix-open-assistant-stats',stats);};},[]);
 useEffect(()=>{if(!mobile||!isNativeMobile)return;let alive=true,stop:(()=>void)|undefined;void observeAssistantOpen(()=>{if(alive){setAssistantRequest(value=>value+1);setTab(undefined);}}).then(handle=>{if(!alive)void handle.remove();else stop=()=>{void handle.remove();};}).catch(()=>{});return()=>{alive=false;stop?.();};},[mobile]);
 useEffect(()=>{const open=(event:Event)=>{const detail=(event as CustomEvent<{tab?:string;karaokeMode?:'solo'|'lan';focused?:boolean}>).detail;setTab(String(detail?.tab||'personal'),detail?.karaokeMode,Boolean(detail?.focused));};window.addEventListener('zenix-open-workbench',open);return()=>window.removeEventListener('zenix-open-workbench',open);},[]);
 return <>{statsOpen && <AssistantStatsHost mobile={mobile} close={()=>setStatsOpen(false)}/>}<AssistantConversation mobile={mobile} backHandler={mobile ? conversationBack : undefined} openRequest={assistantRequest} suppressed={suppressed || Boolean(tab)}/>{tab?createPortal(<FeatureBoundary close={()=>setTab(undefined)}><Suspense fallback={<div role="status" className="zenix-feature-loading"><span>正在打开音乐工作台</span><button onClick={()=>setTab(undefined)}>关闭</button></div>}><Workbench mobile={mobile} initialTab={tab} initialKaraokeMode={request?.karaokeMode} focused={request?.focused} requestRevision={request?.revision} close={()=>setTab(undefined)}/></Suspense></FeatureBoundary>,document.body):null}</>;
}
