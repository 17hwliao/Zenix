import type {ControlHost} from './controlCommands';
import {libraryHost} from './libraryHost';
import {command} from '../../mobile/native';
import {readSpace,writeSpace,commitSpace,captureSpace,type SpaceState} from '../space/state';
import {readLocal,writeLocal} from '../../core/listening';
import {updatePreferences,invokeUpdate} from '../../core/updates';
import {requestAssistantUi} from './controlUi';
import {followHandoff} from '../connections/handoffCoordinator';
import {pauseHost} from '../featureHost';
// Android exposes a gain only. Keep the last audible gain across host instances.
let previousGain:number|undefined;
export function controlHost(mobile:boolean):ControlHost{
 const library=libraryHost(mobile);
 const invoke=async<T,>(args:Record<string,unknown>):Promise<T>=>{
  if(args.operation==='collaboration')return mobile?command<T>('collaboration',args):window.yzqxy!.desktop.invoke<T>(args);
  if(args.operation==='spaceFeatures'&&!mobile)return (await import('../space/desktop')).desktopSpaceFeature<T>(args);
  return mobile?command<T>('features',args):window.yzqxy!.companion!.invoke(args) as Promise<T>;
 };
 const playback:ControlHost['playback']=async(kind,args)=>{
  const player=mobile?undefined:(await import('../../core/player')).player;
  if(kind==='volume'){
   const current=player?.snapshot??(await library.snapshot()).playback;
   const mute=args.toggleMute?!(mobile?current.volume===0:current.muted):args.muted;
   if(mobile&&current.volume>0)previousGain=current.volume;
   const value=typeof mute==='boolean'
    ?mute?0:current.volume||previousGain||.5
    :Math.min(1,Math.max(0,Number(args.value??current.volume+Number(args.delta))));
   if(player){
    if(typeof mute==='boolean')player.setMuted(mute);
    else{player.setVolume(value);if(value>0&&player.snapshot.muted)player.setMuted(false);}
   }else await command('volume',{value});
   return;
  }
  const {rate,repeat,shuffle}=args;
  if(kind==='practice'||rate!==undefined){
   const practice=kind==='practice'?args:{rate:Number(rate)};
   if(player)player.configurePractice(practice);
   else await command('playbackFeature',{operation:'practice',...practice});
  }
  if(kind==='mode'&&(repeat!==undefined||shuffle!==undefined)){
   if(player){
    if(repeat!==undefined)player.setRepeat(repeat as 'one'|'all'|'off');
    if(typeof shuffle==='boolean'&&player.snapshot.shuffle!==shuffle)player.setShuffle(shuffle);
   }else await command('mode',{...(repeat!==undefined?{repeat}:{}),...(shuffle!==undefined?{shuffle}:{})});
  }
 };
 const overlay=async(enabled:boolean)=>{
  if(mobile){
   const state=await command<{permitted:boolean;enabled:boolean}>('overlayEnable',{enabled});
   if(enabled&&!state.permitted)throw Error('请先授予悬浮歌词权限。');
   if(state.enabled!==enabled)throw Error('未能确认悬浮歌词已切换。');
  }else{
   const lyrics=window.yzqxy!.desktopLyrics;
   if(await lyrics.isVisible()!==enabled)await lyrics.toggle();
   if(await lyrics.isVisible()!==enabled)throw Error('未能确认桌面歌词已切换。');
  }
 };
 return {mobile,playback,library,invoke,ui:requestAssistantUi,capture:captureSpace,
  space:()=>mobile?command('features',{operation:'spaceFeatures',action:'read'}):Promise.resolve(readSpace()),
  saveSpace:async(value:SpaceState)=>{if(!mobile)return commitSpace(value);const saved=await invoke<SpaceState>({operation:'spaceFeatures',action:'save',value});writeSpace(saved);return saved;},
  mode:()=>playback('mode',{repeat:'one',shuffle:false}),
  volume:value=>playback('volume',{value}),
  queue:async(action,edit)=>{
   const operation=action==='play_next'?'next':action;
   if(mobile){
    await command('queueEdit',action==='clear'?{operation:'restore',tracks:[],expected:edit.expected}:{operation,...edit});
    return;
   }
   const [{player},{roaming}]=await Promise.all([import('../../core/player'),import('../../core/roaming')]);
   if(roaming.snapshot.active)throw Error('请先结束音乐漫游，再整理普通队列。');
   if(action==='clear'){
    if(JSON.stringify(player.snapshot.queue.map(track=>track.id))!==JSON.stringify(edit.expected))throw Error('队列已变化，请重新确认。');
    player.clearQueue();
   }else player.editQueue(operation,edit);
  },
  roaming:async start=>{
   if(mobile)await command(start?'roamingStart':'roamingStop');
   else{
    const {roaming}=await import('../../core/roaming');
    if(!start)roaming.stop();
    else if(!roaming.snapshot.active||roaming.snapshot.phase!=='playing')await roaming.start();
   }
   requestAssistantUi(start?'roaming-start':'roaming-stop');
  },
  offset:async(id,delta)=>{const key=`zenix.lyric.${id}`,raw=readLocal<Record<string,unknown>>(key,{}),offset=Math.max(-30,Math.min(30,(typeof raw.offset==='number'&&Number.isFinite(raw.offset)?raw.offset:0)+delta));writeLocal(key,{...raw,offset});if(localStorage.getItem(key)!==JSON.stringify({...raw,offset}))throw Error('歌词设置未能保存。');if(mobile)await command('lyricsConfigure',{id,offset});return offset;},
  overlayOn:()=>overlay(true),overlayOff:()=>overlay(false),
  updates:()=>invokeUpdate({operation:'check',channel:updatePreferences().channel}),
  transfer:async(kind,signal)=>{
   if(!mobile)throw Error('当前已经在电脑上，请从已配对手机发起这条指令。');
   const status=await invoke<{phase:string}>({operation:'collaboration',action:'status'});signal?.throwIfAborted();
   if(status.phase!=='connected'){requestAssistantUi('connections');throw Error('尚未连接电脑，请先完成局域网配对。');}
   const state=await invoke<{permissions?:{handoff:boolean;submission:boolean}}>({operation:'collaboration',action:'state'});signal?.throwIfAborted();
   if(!state.permissions?.[kind])throw Error('电脑尚未授予这项协作权限，请在电脑的设备协作中允许。');
   const {playback}=await library.snapshot();signal?.throwIfAborted();
   if(!playback.track)throw Error('请先选择歌曲。');if(playback.track.source==='local')throw Error('本地音频无法通过歌曲清单接力，请先在电脑导入原文件。');
   const ticket=await invoke<{id:string}>({operation:'collaboration',action:'send',payload:{kind,track:playback.track,...(kind==='handoff'?{queue:playback.queue,position:playback.position,playing:playback.playWhenReady??playback.playing}:{})}});
   if(kind==='handoff'&&(playback.playWhenReady??playback.playing))followHandoff(invoke,ticket.id,{id:playback.track.id,selection:playback.selectionRevision},expected=>pauseHost(true,expected));
   return {reply:'请求已发送，等待电脑确认；手机继续保留当前播放。可在设备协作中查看或取消尚未处理的请求。'};
  },
 };
}
