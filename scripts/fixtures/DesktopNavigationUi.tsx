import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import DesktopWorkspace from '../../src/ui/DesktopWorkspace';
import ZenixShell from '../../src/ui/ZenixShell';
import {FeatureHost} from '../../src/features/FeatureLauncher';
import type {InstalledSource, LibrarySnapshot, PersonalState, SourceActivity, Track} from '../../src/core/types';

import {useBackgroundToneSync} from '../../src/features/themes/backgroundTone';
import type {AppearanceBackground} from '../../src/core/types';

const island = !!document.querySelector('[data-island]');
const cold = island && location.search === '?cold';
const initialKeys = Object.keys(localStorage);
if (!island) {
  localStorage.clear();
  localStorage.setItem('zenix.desktopLayout.v1', 'classic');
  localStorage.setItem('zenix.ui-sounds.v1', '{"enabled":false}');
  localStorage.setItem('zenix.assistant.figure.v1', 'zenbot');
  localStorage.setItem('zenix.assistant.ui.v1', '{"hidden":true}');
}
const songs: Track[] = Array.from({length: 32}, (_, index) => ({id:`local-${index}`, title: index===0?'夜航 / First Light':`雨后散步 ${index}`, artist:'Zenix 隔离资料', album:'城市的另一面', duration:186, source:'local', path:'', audioUrl:''}));
const initial: PersonalState = {liked:songs.slice(0,12), favorites:[songs[1]], history:songs.map(track=>({id:track.id,track,playedAt:1})), playlists:[{id:'personal-list',name:'慢慢听',tracks:songs.slice(0,3)}]};
let catalog: LibrarySnapshot = {tracks:songs, roots:[], looseFiles:[], playlists:[{id:'disk-list',name:'磁盘歌单',trackIds:[songs[0].id],createdAt:1,updatedAt:1}]};
const subscribe = () => () => {};
const model = {enabled:false,endpoint:'',model:'',keyPresent:false,keyHint:'',revision:'fixture'};
const calls: Record<string,unknown>[] = [];
const searchCalls:{sourceId:string;keyword:string;requestId:string;resolve:(title:string)=>void}[]=[];
const searchSources: InstalledSource[] = ['source-a','source-b','source-c'].map((id,index)=>({
  id,
  kind:'zenix',
  enabled:true,
  origin:{kind:'url',label:'fixture'},
  sha256:'',
  installedAt:index,
  status:'ready',
  lastError:'',
  manifest:{id,name:`测试来源 ${index+1}`,version:'1',capabilities:['search','resolvePlayback'],qualities:['high'],network:{apiHosts:['fixture.invalid'],mediaHosts:['media.fixture.invalid'],artworkHosts:[]},settings:[]},
}));
let updateSourceActivity:(value:SourceActivity|undefined)=>void=()=>{};
const fixture = {
  initialKeys,calls,cancellations:0,plays:[] as string[],toggles:0,failCreate:false,failTasks:false,searchCalls,
  resolveSearch(index:number,title:string){const call=searchCalls[index];if(!call)throw Error(`No pending fixture search ${index}`);call.resolve(title);},
  setSourceActivity(value:SourceActivity|undefined){flushSync(()=>updateSourceActivity(value));},
};
async function invoke(args: Record<string,unknown>) {
  calls.push(args);
  if (args.operation==='assistant') return {enabled:false,skin:null,figure:{id:'zenbot',scale:.7,wandering:false}};
  if (args.operation==='offlineTasks') {if(fixture.failTasks)throw Error('隔离任务服务暂不可用');return {tasks:[],policy:{audio:'always',lyrics:'always',artwork:'always',preload:'always'},network:'unknown',cache:{enabled:true,usedBytes:0,limitMiB:512}};}
  if (args.operation==='collaboration') return args.action==='hostStatus'?{listening:false,addresses:[],clients:[]}:{clients:[],tickets:[]};
  throw Error(`Unexpected fixture operation: ${args.operation}`);
}
Object.defineProperty(window, 'yzqxy', {configurable:true, value:{
  cache:{stats:async()=>null},
  personal:{load:async()=>initial,onChanged:subscribe},
  library:{load:async()=>catalog,onChanged:subscribe,onProgress:subscribe,readLyrics:async()=>null,createPlaylist:async(name:string)=>{catalog={...catalog,playlists:[...catalog.playlists,{id:'new-local',name,trackIds:[],createdAt:1,updatedAt:1}]};return catalog;}},
  sources:{list:async()=>searchSources,onChanged:subscribe,lyrics:async()=>null,diagnostics:async()=>({smooth:false,sources:{}}),
    search:(id:string,keyword:string,_cursor:null,_limit:number,requestId:string)=>new Promise(resolve=>searchCalls.push({
      sourceId:id,keyword,requestId,
      resolve:(title:string)=>resolve({items:[{id:`${id}:${requestId}`,title,artist:'测试歌手',album:'',duration:180,source:'custom',providerId:id,remoteId:requestId,path:'',audioUrl:''}],nextCursor:null}),
    })),
    cancelRequest:async()=>{},
  },
  companion:{invoke},desktop:{invoke,onCommand:subscribe},onMediaCommand:subscribe,onMediaSeek:subscribe,
  assistantModel:{invoke:async(args:Record<string,unknown>)=>args.action==='historyRead'?null:model,onDelta:subscribe},
}});
(window as any).navigationFixture=fixture;
const noop = () => {};
function Fixture() {
  const [personal,setPersonal] = useState<PersonalState>(cold ? {liked:[],favorites:[],history:[],playlists:[]} : initial);
  const [background, setBackground] = useState<AppearanceBackground|null>(null);
  const [playing,setPlaying] = useState(island && !cold);
  const [position,setPosition] = useState(25);
  const [locked,setLocked] = useState(false);
  useBackgroundToneSync(background);
  Object.assign(fixture,{setBackground, setLocked, position});
  const [sourceActivity,setSourceActivity] = useState<SourceActivity>();
  const [selectedTrack,setSelectedTrack]=useState(songs[0]);
  const [playbackError,setPlaybackError]=useState<string>();
  Object.assign(fixture,{setPlaybackError:(value:string|undefined)=>flushSync(()=>setPlaybackError(value))});
  updateSourceActivity = setSourceActivity;
  return <><ZenixShell tracks={cold ? [] : songs} currentTrack={cold ? null : selectedTrack} queue={cold ? [] : songs} personal={personal} playing={playing} position={position}
    {...(island ? {onMinimize:noop,onMaximize:noop,onClose:noop,appearanceBackground:background,interactionLocked:locked,
      onChooseBackground:noop,onClearBackground:()=>setBackground(null),onImportPlaylist:noop,onToggleDesktopLyrics:noop,
      onToggleSaved:noop} : {})} duration={186} volume={.6} playbackError={playbackError}
    sourceActivity={sourceActivity} onCancelSourceRequest={() => {fixture.cancellations++;setSourceActivity(undefined);}}
    onPlayTrack={track=>{fixture.plays.push(track.id);setSelectedTrack(track);setSourceActivity({phase:'resolving',startedAt:Date.now(),message:'正在获取点播音频',detail:'搜索墙主动播放'});}} onTogglePlay={()=>{fixture.toggles++;if(island)setPlaying(value=>!value);}} onPrevious={noop} onNext={noop} onSeek={island?setPosition:noop} onVolumeChange={noop} onImportFolder={async()=>{calls.push({operation:'importFolder'});}} onAddFiles={async()=>{calls.push({operation:'addFiles'});}} onRefreshLibrary={async()=>{calls.push({operation:'refresh'});}}
    onCreatePersonalPlaylist={async name=>{calls.push({operation:'createPersonal',name});if(fixture.failCreate)throw Error('隔离保存失败，名称保留');const id='created-list';setPersonal(value=>({...value,playlists:[...value.playlists,{id,name,tracks:[]}]}));return id;}}
    onRenamePersonalPlaylist={async(id,name)=>{setPersonal(value=>({...value,playlists:value.playlists.map(list=>list.id===id?{...list,name}:list)}));return true;}}
    onDeletePersonalPlaylist={async id=>{setPersonal(value=>({...value,playlists:value.playlists.filter(list=>list.id!==id)}));return true;}}
    onAddToPersonalPlaylist={(id,track)=>setPersonal(value=>({...value,playlists:value.playlists.map(list=>list.id===id?{...list,tracks:[...list.tracks,track as Track]}:list)}))}
    onRemoveSaved={(kind,id)=>setPersonal(value=>({...value,[kind]:value[kind].filter(item=>item.id!==id)}))}
    onStartRoaming={noop}/><FeatureHost/></>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
let probeRoot:ReturnType<typeof createRoot>;
function ProbePanel({fail}:{fail:boolean}){if(fail)throw Error('isolated collection failure');return <p data-probe-recovered>Independent collection available</p>;}
Object.assign(fixture,{probeWorkspace(page:string,fail:boolean){
  if(!probeRoot){const node=document.createElement('div');node.id='workspace-probe';document.body.append(node);probeRoot=createRoot(node,{onCaughtError:()=>{}});}
  flushSync(()=>probeRoot.render(<DesktopWorkspace page={page} title={page} description="" onHome={()=>{}}><ProbePanel fail={fail}/></DesktopWorkspace>));
}});
