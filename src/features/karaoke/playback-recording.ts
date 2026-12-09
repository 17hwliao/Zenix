import type {Track} from '../../core/types';
import type {ReferencePackage} from './reference';
import {command} from '../../mobile/native';

export interface BoundRecording{track:Track;release():void;}
/** The returned track can play only the verified copy, never re-resolve a mutable source URL. */
export async function bindReferenceRecording(track:Track,mobile:boolean,reference:ReferencePackage|undefined,signal:AbortSignal):Promise<BoundRecording>{
  signal.throwIfAborted();
  if(!reference?.contentSha256)return {track,release(){}};
  const api=window.yzqxy?.karaokeSeparation,requestId=crypto.randomUUID();
  const cancel=()=>{if(mobile)void command('karaokeReference',{operation:'cancel',requestId}).catch(()=>{});else void api?.cancel(requestId).catch(()=>{});};
  signal.addEventListener('abort',cancel,{once:true});
  let token:string|undefined,released=false;
  const release=()=>{if(!token||released)return;released=true;
    if(mobile)void command('karaokeReference',{operation:'release-recording',token}).catch(()=>{});
    else void api?.releaseRecording?.(token).catch(()=>{});
  };
  try{
    if(!mobile&&(!api?.prepareRecording||!api.releaseRecording))throw Error('当前客户端缺少录音版本校验，请更新本地客户端');
    const result=mobile?await command<{token:string}>('karaokeReference',{operation:'recording',track,requestId,contentSha256:reference.contentSha256})
      :await api!.prepareRecording!(track,requestId,reference.contentSha256);
    token=result.token;if(!/^[a-f0-9-]{36}$/u.test(token))throw Error('录音快照返回无效');
    signal.throwIfAborted();
    const bound=mobile?{...track,karaokeRecordingToken:token}:{...track,source:'local' as const,path:'',audioUrl:'yzqxy://karaoke-recording/'+token};
    return {track:bound,release};
  }catch(error){release();throw error;}
  finally{signal.removeEventListener('abort',cancel);}
}
