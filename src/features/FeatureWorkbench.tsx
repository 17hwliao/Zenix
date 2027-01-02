import {lazy,Suspense,useCallback,useEffect,useMemo,useState,useRef} from 'react';
import type {AppearanceBackground,InstalledSource,PersonalState,PlayerState,Track,RawLyrics} from '../core/types';
import {command,observe,type MobileSnapshot} from '../mobile/native';
import {desktopTool} from '../ui/MusicTools';
import {useDialogFocus} from '../ui/useDialogFocus';
import PersonalFeaturesPanel from './personal/PersonalFeaturesPanel';
import PlaybackFeaturesPanel from './playback/PlaybackFeaturesPanel';
import LyricPractice from './playback/LyricPractice';
import TasksPanel from './tasks/TasksPanel';
import ActivitiesPanel from './tasks/ActivitiesPanel';
import SpaceFeaturesPanel from './space/SpaceFeaturesPanel';
import ConnectionsPanel from './connections/ConnectionsPanel';
import AssistantPanel from './assistant/AssistantPanel';
import {receiveTransfer,executeAssistant,pauseHost} from './featureHost';
import {useSpaceSettings} from './space/state';
import {versionPreferences} from './playback/preferences';
import {recordingFor} from './recording';
import {openRecording} from './openRecording';
import './FeatureWorkbench.css';
import {useApplicationExperience} from '../ui/useApplicationExperience';

const KaraokeModes=lazy(()=>import('./karaoke/KaraokeModes'));
const emptyPersonal:PersonalState={liked:[],favorites:[],history:[],playlists:[]};
const emptyPlayback:PlayerState={playing:false,position:0,duration:0,volume:.75,muted:false,shuffle:false,repeat:'all',queue:[],queueIndex:-1};
const workbenchTab=(value:string)=>value==='karaoke-pk'?'karaoke':value;
const karaokeMode=(tab:string,requested?:'solo'|'lan')=>requested??(tab==='karaoke-pk'?'lan':'solo');
const workbenchTitles:Record<string,string>={personal:'片段书签与歌词',playback:'播放与版本',karaoke:'K 歌',tasks:'缓存与任务',space:'空间与漫游',connections:'设备协作',assistant:'音乐助手'};
export default function FeatureWorkbench({mobile,initialMobile,initialTab='personal',initialKaraokeMode,focused=false,requestRevision,close,embedded=false,onNavigate}:{mobile:boolean;initialMobile?:MobileSnapshot;initialTab?:string;initialKaraokeMode?:'solo'|'lan';focused?:boolean;requestRevision?:number;close:()=>void;embedded?:boolean;onNavigate?:(tab:string)=>void}){
  useApplicationExperience(mobile);
  const [tab,setTab]=useState(workbenchTab(initialTab)),[karaokeEntry,setKaraokeEntry]=useState<'solo'|'lan'>(karaokeMode(initialTab,initialKaraokeMode)),[personal,setPersonal]=useState(initialMobile?.personal||emptyPersonal),[playback,setPlayback]=useState(initialMobile?.playback||emptyPlayback),[sources,setSources]=useState<InstalledSource[]>(initialMobile?.sources||[]),[background,setBackground]=useState<AppearanceBackground|null>(initialMobile?.appearance?.background||null),[error,setError]=useState('');
  const [localTracks,setLocalTracks]=useState<Track[]>(initialMobile?.localTracks||[]);
  const [loadRevision,reload]=useState(0);
  useEffect(()=>{setTab(workbenchTab(initialTab));setKaraokeEntry(karaokeMode(initialTab,initialKaraokeMode));},[initialTab,initialKaraokeMode,requestRevision]);
  const focus=useDialogFocus(!embedded,close);
  const navigate=(next:string)=>{const normalized=workbenchTab(next);setTab(normalized);if(normalized==='karaoke')setKaraokeEntry(karaokeMode(next));onNavigate?.(normalized);};
  const opening=useRef<AbortController|null>(null);
  useEffect(()=>()=>opening.current?.abort(),[]);
  const space=useSpaceSettings();
  const invoke=useCallback(async<T,>(args:Record<string,unknown>):Promise<T>=>{
    if(args.operation==='collaboration')return mobile?command<T>('collaboration',args):window.yzqxy!.desktop.invoke<T>(args);
    if(args.operation==='spaceFeatures'&&!mobile)return (await import('./space/desktop')).desktopSpaceFeature<T>(args);
    return mobile?command<T>('features',args):desktopTool<T>(args);
  },[mobile]);
  const playbackInvoke=useCallback(async<T,>(action:string,args:Record<string,unknown>={}):Promise<T>=>{const value=mobile?await command<T>('playbackFeature',{operation:action,...args}):await(await import('./playback/desktop')).desktopPlaybackFeature<T>(action,args);if(mobile&&['preferences','preferencesSave'].includes(action))versionPreferences.write(versionPreferences.clean(value));return value;},[mobile]);
  useEffect(()=>{let alive=true;const stops:(()=>void)[]=[];setError('');
    const accept=(value:Partial<MobileSnapshot>)=>{if(!alive)return;if(value.personal)setPersonal(value.personal);if(value.playback)setPlayback(value.playback);if(value.sources)setSources(value.sources);if(value.localTracks)setLocalTracks(value.localTracks);if(value.appearance!==undefined)setBackground(value.appearance?.background||null);};
    void(async()=>{try{if(mobile){accept(await command<MobileSnapshot>('snapshot'));versionPreferences.write(versionPreferences.clean(await command('playbackFeature',{operation:'preferences'})));const listener=await observe(value=>{if(!alive)return;if(value.personal)setPersonal(value.personal);if(value.sources)setSources(value.sources);if(value.localTracks)setLocalTracks(value.localTracks);if(value.appearance!==undefined)setBackground(value.appearance?.background||null);if(value.playback)setPlayback(previous=>'queue' in value.playback! ? value.playback as PlayerState : {...previous,...value.playback});});if(!alive)await listener.remove();else stops.push(()=>{void listener.remove();});}else{const bridge=window.yzqxy;if(!bridge)throw Error('请在安装版中使用音乐工作台');const {player}=await import('../core/player');if(!alive)return;stops.push(player.subscribe(setPlayback),bridge.personal.onChanged(setPersonal),bridge.sources.onChanged(setSources));if(bridge.appearance?.onChanged)stops.push(bridge.appearance.onChanged(state=>setBackground(state?.background||null)));const [p,s,l,a]=await Promise.all([bridge.personal.load(),bridge.sources.list(),bridge.library.load(),bridge.appearance?.load?.().catch(()=>null)??Promise.resolve(null)]);if(alive){setPersonal(p);setSources(s);setLocalTracks(l.tracks);if(a)setBackground(a.background||null);}}}catch(e){if(alive)setError(e instanceof Error?e.message:String(e));}})();
    return()=>{alive=false;stops.forEach(stop=>stop());};
  },[mobile,loadRevision]);
  const lyrics=useCallback((track:Track):Promise<RawLyrics|null>=>mobile?command<RawLyrics|null>('lyrics',{track}):track.source==='local'?window.yzqxy!.library.readLyrics(track.id):window.yzqxy!.sources.lyrics(track),[mobile]);
  const readKaraokeLyrics=useCallback((track:Track)=>lyrics(recordingFor(track,personal)),[lyrics,personal]);
  const karaokeTracks=useMemo(()=>[...(playback.track?[playback.track]:[]),...localTracks,...playback.queue,
    ...personal.liked,...personal.favorites,...personal.history.map(entry=>entry.track),...personal.playlists.flatMap(list=>list.tracks)], [playback.track,localTracks,playback.queue,personal]);
  const open=async(reference:Partial<Track>&{id:string},seconds:number|null)=>{
    const all=[...localTracks,...playback.queue,...personal.liked,...personal.favorites,...personal.history.map(row=>row.track),...personal.playlists.flatMap(list=>list.tracks)];
    if(reference.source==='local'&&!all.some(track=>track.id===reference.id&&track.path))throw Error('本机尚未找到此书签对应的音频，请先导入原文件');
    const song=all.find(track=>track.id===reference.id&&(!reference.providerId||track.providerId===reference.providerId)&&(!reference.remoteId||track.remoteId===reference.remoteId))||{...reference,path:'',audioUrl:'',title:reference.title||'',artist:reference.artist||'',duration:reference.duration||0} as Track;
    const queue=playback.queue.some(track=>track.id===song.id)?playback.queue.map(track=>track.id===song.id?song:track):[song];
    opening.current?.abort();const controller=new AbortController();opening.current=controller;
    await openRecording(mobile,song,queue,seconds,controller.signal);
  };
  return <div className={embedded?'zenix-feature-inline':'zenix-feature-backdrop'} onPointerDown={event=>{if(!embedded&&event.target===event.currentTarget)close();}}><section className="zenix-feature-workbench" ref={focus} role={embedded?'region':'dialog'} aria-modal={embedded?undefined:true} aria-label="音乐工作台" tabIndex={-1}>
    {!embedded&&<><header><h2>{focused?(workbenchTitles[tab]||'音乐工具'):'音乐工作台'}</h2><button aria-label="关闭音乐工作台" onClick={close}>关闭</button></header>
    {!focused&&<nav aria-label="音乐工作台分类">{[['personal','私人资料'],['playback','播放与版本'],['karaoke','K歌'],['tasks','缓存与任务'],['space','空间与漫游'],['connections','设备协作'],['assistant','音乐助手']].map(([key,label])=><button key={key} aria-pressed={tab===key} onClick={()=>navigate(key)}>{label}</button>)}</nav>}</>}
    <div className={`zenix-feature-content${tab==='karaoke'?' is-karaoke':''}`}>{error&&<p role="alert">{error}<button onClick={()=>reload(value=>value+1)}>重新读取</button><button onClick={()=>setError('')}>关闭提示</button></p>}
      {tab==='personal'&&<PersonalFeaturesPanel personal={personal} playback={playback} invoke={invoke} onOpen={open} readLyrics={lyrics} saveText={async(name,text)=>{const result=await invoke<{saved:boolean}>({operation:'featureTextSave',name,text});if(!result.saved)throw Error('已取消保存');}}/>}
      {tab==='playback'&&<><PlaybackFeaturesPanel playback={playback} sources={sources} invoke={playbackInvoke} diagnostics={mobile?()=>command('sourceDiagnostics'):()=>window.yzqxy!.sources.diagnostics()}/><LyricPractice track={playback.track} readLyrics={track=>lyrics(recordingFor(track,personal))} invoke={playbackInvoke}/></>}
      {tab==='karaoke'&&<Suspense fallback={<div className="zenix-feature-karaoke-loading" role="status">正在准备 K 歌</div>}><KaraokeModes mobile={mobile} initialMode={karaokeEntry} tracks={karaokeTracks} sources={sources} readLyrics={readKaraokeLyrics} reducedMotion={space.motion==='reduced'} playbackWasPlaying={playback.playing} onBack={()=>embedded||focused?close():navigate('personal')}/></Suspense>}
      {tab==='tasks'&&<><TasksPanel invoke={invoke} personal={personal} current={playback.track}/><ActivitiesPanel invoke={invoke}/></>}
      {tab==='space'&&<SpaceFeaturesPanel mobile={mobile} playback={playback} personal={personal} invoke={invoke}/>}
      {tab==='connections'&&<ConnectionsPanel mobile={mobile} playback={playback} personal={personal} background={background} invoke={invoke} onReceive={(payload,clientMode)=>receiveTransfer(mobile,payload,clientMode)} onPause={expected=>pauseHost(mobile,expected)} preferences={{version:versionPreferences.read(),roaming:space.roaming}}/>}
      {tab==='assistant'&&<AssistantPanel mobile={mobile} playback={playback} invoke={invoke} execute={(action,args)=>executeAssistant(mobile,action,args,invoke,()=>navigate('tasks'))}/>}
    </div>
  </section></div>;
}
