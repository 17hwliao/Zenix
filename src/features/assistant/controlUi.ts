import {useEffect,useRef} from 'react';
import {readDisplayPreference,writeDisplayPreference} from '../space/displayPreference';
import {savePrefs} from '../pureLyrics/storage';
import type {PureLyricsFxId} from '../pureLyrics/types';

export type AssistantView={immersive?:boolean;pure?:boolean;togglePage?:boolean;zone?:string;revision:number};
// player-view controls the expanded player independently of the cover/lyrics page.
// roaming-start/stop only synchronize navigation after the playback command succeeds.
export function applyPlayerView(args:Record<string,unknown>,ui:typeof requestAssistantUi){
 if(args.backgroundCrop){ui('background-crop');return;}
 if(args.spaceMode==='list'||args.spaceMode==='sticker'){
  writeDisplayPreference({mode:args.spaceMode},readDisplayPreference(localStorage).value,localStorage);
  window.dispatchEvent(new Event('zenix-space-presentation'));
 }
 if(args.pureFx||args.mobileLyricsLayout)savePrefs({
  ...(args.pureFx?{fxMode:args.pureFx as PureLyricsFxId}:{}),
  ...(args.mobileLyricsLayout?{mobileFullLyricsLayout:args.mobileLyricsLayout as 'inline'|'swipe'}:{}),
 });
 const page=args.page??(args.pureFx?'pure_lyrics':undefined);
 if(page||args.immersive!==undefined||args.mobileLyricsLayout)ui('player-view',{
  immersive:args.immersive??true,...(page==='toggle'?{togglePage:true}:page?{pure:page==='pure_lyrics'}:args.mobileLyricsLayout?{pure:false}:{}),
 });
 else if(args.spaceMode)ui('space');
}
export function playerViewRequest(action:string,args:Record<string,unknown>,revision:number):AssistantView{
 if(action==='space'||action.startsWith('roaming-'))return {immersive:false,zone:String(args.zone||''),revision};
 if(action==='player-view')return {immersive:args.immersive!==false,pure:typeof args.pure==='boolean'?args.pure:undefined,togglePage:args.togglePage===true,revision};
 return {immersive:true,pure:action==='pure-lyrics'||args.pure===true,revision};
}
type Request={action:string;args:Record<string,unknown>;accept:()=>void;reject?:(error:unknown)=>void};
export function requestAssistantUi(action:string,args:Record<string,unknown>={}){
 let failure:unknown,accepted=false;window.dispatchEvent(new CustomEvent<Request>('zenix-assistant-control',{detail:{action,args,accept:()=>{accepted=true;},reject:error=>{failure=error;}}}));
 if(failure)throw failure;
 if(!accepted)throw Error('当前页面暂时无法执行此操作，请返回播放器后重试。');
 if(action!=='tasks'&&action!=='connections'&&action!=='karaoke')window.dispatchEvent(new CustomEvent('zenix-assistant-navigation-applied'));
}
export function useAssistantUi(handler:(action:string,args:Record<string,unknown>)=>boolean){
 const latest=useRef(handler);latest.current=handler;
 useEffect(()=>{const receive=(event:Event)=>{const request=(event as CustomEvent<Request>).detail;try{if(latest.current(request.action,request.args))request.accept();}catch(error){request.reject?.(error);}};window.addEventListener('zenix-assistant-control',receive);return()=>window.removeEventListener('zenix-assistant-control',receive);},[]);
}
