import {useEffect,useRef,useState} from 'react';
import type {InstalledSource,RawLyrics,Track} from '../../core/types';
import {findKaraokeTrack} from './round-track';
import {analyzeReference} from './reference-analysis';
import {recordingKey} from './reference';
import {compatibleReference} from './reference-compatibility';
import {prepareLyrics} from './lyric-capture';
import {lyricLanguage} from './lyrics-score';
import type {KaraokeRoomTransport} from './lan/transport';
import {bindReferenceRecording,type BoundRecording} from './playback-recording';

/** Preparation precedes countdown. The host requires every singer's reference acknowledgement. */
export function useRoomReferences(transport:KaraokeRoomTransport,mobile:boolean,tracks:readonly Track[],sources:readonly InstalledSource[],
  readLyrics:(track:Track)=>Promise<RawLyrics|null>){
  const live=useRef({tracks,sources,readLyrics});live.current={tracks,sources,readLyrics};
  const forceRetry=useRef(false);
  const activeRoomId=useRef('');
  const [message,setMessage]=useState('');
  const [progress,setProgress]=useState<number|null>(null);
  const [working,setWorking]=useState(false);
  const [failed,setFailed]=useState(false);
  const [songTitle,setSongTitle]=useState('');
  const [playbackTracks,setPlaybackTracks]=useState<Readonly<Record<string,Track>>>({});
  const [retryRevision,setRetryRevision]=useState(0);
  useEffect(()=>{
    let roomId='',alive=true;
    const tasks=new Map<string,AbortController>(),done=new Set<string>(),selfPublished=new Set<string>();
    const assets=new Map<string,BoundRecording&{referenceId:string}>();
    const releaseAssets=()=>{for(const asset of assets.values())asset.release();assets.clear();};
    let tail=Promise.resolve();
    const stop=transport.subscribe(state=>{
      if(!alive)return;
      const nextRoomId=state.room?.roomId??'';
      if(activeRoomId.current!==nextRoomId){
        forceRetry.current=false;
        activeRoomId.current=nextRoomId;
      }
      if(roomId!==nextRoomId){
        for(const task of tasks.values())task.abort();tasks.clear();done.clear();selfPublished.clear();releaseAssets();setPlaybackTracks({});setWorking(false);setFailed(false);setProgress(null);setSongTitle('');roomId=nextRoomId;
      }
      if(!state.room||state.phase!=='connected')return;
      let removed=false;
      for(const [id,asset] of assets){
        const item=state.room.queue.find(item=>item.id===id);
        if(!item||(item.state!=='queued'&&id!==state.room.currentItemId)||asset.referenceId!==state.references?.[id]?.id){asset.release();assets.delete(id);removed=true;}
      }
      if(removed)setPlaybackTracks(Object.fromEntries([...assets].map(([id,asset])=>[id,asset.track])));
      for(const [key,task] of tasks)if(!state.room.queue.some(item=>key.startsWith(item.id+':')))task.abort();
      if(!['lobby','results'].includes(state.room.status))return;
      if((state.room.battle.settlingUntilMs??0)>Date.now()+state.clockOffsetMs)return;
      const member=state.room.members.find(m=>m.id===state.memberId);
      if(!member)return;
      const host=member.role==='host';
      for(const item of state.room.queue.filter(item=>item.state==='queued').slice(0,1)){
        const shared=state.references?.[item.id];
        if(!host&&!shared)continue;
        const key=item.id+':'+(shared?.id??'prepare');
        if(done.has(key)||tasks.has(key))continue;
        const controller=new AbortController();tasks.set(key,controller);
        tail=tail.then(async()=>{
          const signal=controller.signal;signal.throwIfAborted();
          const reportProgress=(nextMessage:string,nextPercent?:number|null)=>{
            if(!alive||signal.aborted)return;
            setMessage(nextMessage);
            setProgress(typeof nextPercent==='number'&&Number.isFinite(nextPercent)?nextPercent:null);
          };
          if(alive){setWorking(true);setFailed(false);setProgress(null);setSongTitle(item.song?.title||'');setMessage('正在查找对战歌曲并准备音高表');}
          const track=await findKaraokeTrack(item,live.current.tracks,live.current.sources,mobile,signal);
          signal.throwIfAborted();if(!track)throw Error('本机找不到对战歌曲，请导入相同录音或启用音乐源');
          if(host&&!shared){
            // Consume retry force once so the host does not immediately re-run ONNX after publishing.
            const force=forceRetry.current;
            forceRetry.current=false;
            const reference=await analyzeReference(track,mobile,live.current.readLyrics,signal,reportProgress,force);
            signal.throwIfAborted();
            selfPublished.add(item.id+':'+reference.id);
            await transport.publishReference(item.id,reference);
          }else if(shared){
            transport.send({type:'reference.ready',itemId:item.id,referenceId:shared.id,recordingKey:shared.recordingKey,ready:false});
            if(member.role!=='listener'&&shared.profile==='lyrics-v2')await prepareLyrics(mobile,lyricLanguage(shared.lines.map(line=>line.text).join(' ')),signal);
            let localReference=shared;
            if(shared.contentSha256||await recordingKey(track)!==shared.recordingKey){
              const force=!selfPublished.has(key)&&forceRetry.current;
              if(force)forceRetry.current=false;
              const local=await analyzeReference(track,mobile,live.current.readLyrics,signal,reportProgress,force);
              signal.throwIfAborted();
              if(!compatibleReference(shared,local))throw Error('本机歌曲录音与房主不同，请选择同一版本');
              localReference=local;
            }
            const asset=await bindReferenceRecording(track,mobile,localReference,signal);
            if(signal.aborted||!alive){asset.release();signal.throwIfAborted();return;}
            assets.get(item.id)?.release();assets.set(item.id,{...asset,referenceId:shared.id});
            setPlaybackTracks(Object.fromEntries([...assets].map(([id,asset])=>[id,asset.track])));
            transport.send({type:'reference.ready',itemId:item.id,referenceId:shared.id,recordingKey:shared.recordingKey});
          }
          signal.throwIfAborted();done.add(key);setFailed(false);setProgress(null);setMessage('音高表已核对，可以准备演唱');
        }).catch(error=>{if(!controller.signal.aborted&&alive){done.add(key);setFailed(true);setProgress(null);setMessage(error instanceof Error?error.message:'音高参考准备失败');}})
          .finally(()=>{if(tasks.get(key)===controller)tasks.delete(key);if(alive&&tasks.size===0)setWorking(false);});
      }
    });
    return()=>{alive=false;stop();for(const task of tasks.values())task.abort();
      if(transport.state.room?.roomId===roomId)for(const id of assets.keys()){
        const reference=transport.state.references?.[id];if(reference)transport.send({type:'reference.ready',itemId:id,referenceId:reference.id,recordingKey:reference.recordingKey,ready:false});
      }
      releaseAssets();};
  },[transport,mobile,retryRevision]);
  return {message,progress,working,failed,songTitle,playbackTracks,retry:()=>{forceRetry.current=true;setRetryRevision(value=>value+1);}};
}
