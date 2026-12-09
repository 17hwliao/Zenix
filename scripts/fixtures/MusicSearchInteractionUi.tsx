import React,{useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {useMusicSearch} from '../../src/ui/useMusicSearch';
import {resolveOriginalTrack} from '../../src/core/sourcePlayback';

const calls:{id:string;keyword:string;requestId:string;resolve(row:string):void}[]=[];
const cancelled:string[]=[];
const playbackCalls:{requestId:string;resolve(value:unknown):void}[]=[];
let playbackTask:ReturnType<typeof resolveOriginalTrack>|undefined;
let setQuery:(value:string)=>void=()=>{};
let setActive:(value:boolean)=>void=()=>{};
let submitSearch:()=>void=()=>{};
let latestSearch:ReturnType<typeof useMusicSearch>|undefined;

const source={id:'fixture',enabled:true,kind:'zenix' as const,manifest:{id:'fixture',name:'测试音乐源',version:'1',entry:'index.js',capabilities:['search','resolvePlayback'],qualities:['high'],network:{apiHosts:['fixture.invalid'],mediaHosts:['media.fixture.invalid'],artworkHosts:[]},settings:[]},origin:{kind:'url' as const,label:'fixture'},sha256:'',installedAt:0,status:'ready',lastError:''};
Object.defineProperty(window,'yzqxy',{configurable:true,value:{
  sources:{
    list:async()=>[source],
    onChanged:()=>()=>{},
    search:(id:string,keyword:string,_cursor:null,_pageSize:number,requestId:string)=>new Promise(resolve=>{
      calls.push({id,keyword,requestId,resolve(row){resolve({items:[{id:row,source:'custom',providerId:id,remoteId:row,title:row,artist:'测试歌手',duration:180,path:'',audioUrl:''}],nextCursor:null});}});
    }),
    cancelRequest:async(requestId:string)=>{cancelled.push(requestId);},
    cachedBest:async()=>null,
    diagnostics:async()=>null,
    resolve:(_track:unknown,_quality:unknown,_cacheAsId:unknown,_skipCache:unknown,requestId:string)=>new Promise(resolve=>playbackCalls.push({requestId,resolve})),
  },
}});

function Harness(){
  const [query,updateQuery]=useState('');
  const [active,updateActive]=useState(false);
  const search=useMusicSearch(query,active,[]);
  useEffect(()=>{
    setQuery=updateQuery;setActive=updateActive;submitSearch=search.submit;latestSearch=search;
  },[search,query]);
  return <main data-active={active} data-query={query} data-keyword={search.keyword}>
    <output data-loading={search.loading?'true':'false'}>{search.loading?'loading':'idle'}</output>
    <ol>{search.visibleTracks.map(track=><li key={track.id} data-track={track.id}>{track.title}</li>)}</ol>
  </main>;
}

const fixture={
  calls,cancelled,playbackCalls,
  startPlayback(){
    playbackTask=resolveOriginalTrack({id:'playing',source:'custom',providerId:'fixture',remoteId:'playing',title:'playing',artist:'测试歌手',duration:180,path:'',audioUrl:''},[],()=>{},new AbortController().signal);
  },
  async finishPlayback(){
    playbackCalls[0].resolve({audioUrl:'yzqxy://stream/fixture',playbackProviderId:'fixture'});
    return (await playbackTask!).audioUrl;
  },
  set(props:{query?:string;active?:boolean}){
    flushSync(()=>{
      if(props.query!==undefined)setQuery(props.query);
      if(props.active!==undefined)setActive(props.active);
    });
  },
  submit(){flushSync(()=>submitSearch());},
  resolve(index:number,row:string){
    const call=calls[index];
    if(!call||(call as typeof call & {resolved?:boolean}).resolved)throw Error(`No pending search at ${index}`);
    (call as typeof call & {resolved?:boolean}).resolved=true;
    call.resolve(row);
  },
  state(){return {loading:latestSearch?.loading,keyword:latestSearch?.keyword,tracks:latestSearch?.visibleTracks.map(track=>track.id)||[]};},
};
(window as typeof window & {musicSearchFixture:typeof fixture}).musicSearchFixture=fixture;
createRoot(document.getElementById('root')!).render(<Harness/>);
