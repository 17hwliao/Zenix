import React from 'react';
import {createRoot} from 'react-dom/client';
import {createPortal} from 'react-dom';
import {useApplicationExperience} from '../../src/ui/useApplicationExperience';
import {getSoundSettings, playUiSound, setSoundSettings} from '../../src/core/sounds';
import UiSoundSettings from '../../src/ui/UiSoundSettings';
import PersonalHome from '../../src/ui/PersonalHome';
import ShaderBackdrop from '../../src/ui/ShaderBackdrop';
import {useMusicSearch} from '../../src/ui/useMusicSearch';
const played: {url:string;volume:number}[]=[];
const nativePlayed: number[] = [];
let holdDecode = false, finishDecode: (()=>void)|undefined, contexts=0, closedContexts=0;
class FakeAudioContext {
  state='running'; destination={};
  constructor(){contexts++;}
  resume(){return Promise.resolve();}
  close(){this.state='closed';closedContexts++;return Promise.resolve();}
  decodeAudioData(){return holdDecode?new Promise(resolve=>{finishDecode=()=>resolve({duration:.1});}):Promise.resolve({duration:.1});}
  createGain(){return {gain:{value:0},connect(){},disconnect(){}};}
  createBufferSource(){const source={buffer:null,onended:null as (()=>void)|null,connect(gain:any){(source as any).gain=gain;},disconnect(){},stop(){source.onended?.();},start(){nativePlayed.push((source as any).gain.gain.value);}};return source;}
}
(window as any).AudioContext=FakeAudioContext;
class FakeAudio {
  paused=true; ended=false; currentTime=0; volume=1; preload='';
  constructor(public src:string) {}
  pause() {this.paused=true;}
  play() {this.paused=false;played.push({url:this.src,volume:this.volume});return Promise.resolve();}
  removeAttribute() {this.src='';} load() {}
}
(window as any).Audio=FakeAudio;
localStorage.setItem('zenix.ui-sounds.v1',JSON.stringify({enabled:true,volume:.8,enter:1,cancel:1,slide:1}));
const mobile=new URLSearchParams(location.search).has('mobile');
function Owner(){useApplicationExperience(mobile);return null;}
function Fixture(){useApplicationExperience(mobile);return <main style={{padding:24}}>
  <button id="plain">普通按钮</button><button id="explicit" onClick={()=>playUiSound('cancel')}>显式返回音效</button>
  <button id="nested" onClick={()=>{playUiSound('enter');playUiSound('enter');}}>嵌套处理</button>
  <button id="disabled" disabled>不可操作</button><div role="button" id="aria-disabled" aria-disabled="true">暂不可操作</div>
  <label id="toggle-label">开关<input type="checkbox" id="checkbox"/></label><input id="typing"/><input id="range" type="range"/>
  <div data-ui-sound="off"><button id="silent">静音区域</button></div>
  <div className="zenix-karaoke-modes"><button id="microphone">K 歌录制控制</button></div>
  <button className="assistant-hold-voice" id="voice-microphone">按住说话</button>
  <UiSoundSettings/>
  {createPortal(<section className="zenix-glass-dialog-card"><h2>确认操作</h2><p>同一套配色与声音反馈</p><button id="portal">弹层操作</button></section>,document.body)}
  <section className="yz-settings-modal yz-settings-redesign" id="settings-surface">设置</section>
  <section className="zenix-pocket-chat"><header className="zenix-pocket-header">袖珍聊天</header><div className="zenix-chat-workspace" id="chat-palette">聊天</div></section>
</main>;}
const first=createRoot(document.getElementById('root')!),second=createRoot(document.getElementById('second')!);
first.render(<React.StrictMode><Fixture/></React.StrictMode>);second.render(<Owner/>);
const motionHost=document.createElement('div');
motionHost.id='motion-probe';
Object.assign(motionHost.style,{position:'fixed',inset:'0',width:'1100px',height:'760px',pointerEvents:'none'});
document.body.append(motionHost);
const shaderHost=document.createElement('div');
shaderHost.id='shader-probe';
Object.assign(shaderHost.style,{position:'fixed',left:'0',top:'0',width:'320px',height:'240px',opacity:'0',pointerEvents:'none',zIndex:'-1'});
document.body.append(shaderHost);
const motionMetrics={rafRequests:0,styleWrites:0};
const nativeRequestAnimationFrame=window.requestAnimationFrame.bind(window);
window.requestAnimationFrame=callback=>{motionMetrics.rafRequests++;return nativeRequestAnimationFrame(callback);};
let motionRoot:ReturnType<typeof createRoot>|undefined;
let shaderRoot:ReturnType<typeof createRoot>|undefined;
let motionObserver:MutationObserver|undefined;
const emptyPersonal={liked:[],favorites:[],history:[],playlists:[]};
const motionFixture={
  mount(){
    motionRoot?.unmount();
    motionRoot=createRoot(motionHost);
    motionRoot.render(<PersonalHome personal={emptyPersonal} tracks={[]} onPlayTrack={()=>{}} onOpenManager={()=>{}} onOpenSettings={()=>{}} onImportFolder={()=>{}} libraryLayout={false} onSearch={()=>{}}/>);
    motionObserver?.disconnect();
    motionObserver=new MutationObserver(records=>{motionMetrics.styleWrites+=records.length;});
    motionObserver.observe(motionHost,{subtree:true,attributes:true,attributeFilter:['style']});
  },
  reset(){
    motionObserver?.takeRecords();
    motionMetrics.rafRequests=0;
    motionMetrics.styleWrites=0;
  },
  async pointerMove(){
    const stage=motionHost.querySelector<HTMLElement>('.zenix-space-stage');
    if(!stage)throw Error('Motion probe is not mounted');
    const box=stage.getBoundingClientRect();
    stage.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerId:1,pointerType:'mouse',isPrimary:true,buttons:0,clientX:box.left+box.width/2,clientY:box.top+box.height/2}));
    await new Promise<void>(resolve=>nativeRequestAnimationFrame(()=>resolve()));
  },
  snapshot(){
    const stage=motionHost.querySelector<HTMLElement>('.zenix-space-stage');
    const ring=motionHost.querySelector<HTMLElement>('.zenix-orbit-ring');
    const animationState=(selector:string)=>{
      const element=motionHost.querySelector<HTMLElement>(selector);
      if(!element)return null;
      const style=getComputedStyle(element);
      return {name:style.animationName,state:style.animationPlayState};
    };
    return {
      rafRequests:motionMetrics.rafRequests,
      styleWrites:motionMetrics.styleWrites,
      active:stage?.classList.contains('is-orbit-active')||false,
      transform:ring?.style.transform||'',
      aura:animationState('.zenix-stage-aura'),
      sheen:animationState('.zenix-orbit-sheen'),
      holo:animationState('.zenix-holo-card'),
    };
  },
  unmount(){
    motionObserver?.disconnect();
    motionObserver=undefined;
    motionRoot?.unmount();
    motionRoot=undefined;
  }
};
const shaderFixture={
  mount(surface:'home'|'player',playing:boolean){
    shaderRoot?.unmount();
    shaderRoot=createRoot(shaderHost);
    shaderRoot.render(<ShaderBackdrop surface={surface} playing={playing} reduceMotion={false}/>);
  },
  snapshot(){
    return Array.from(shaderHost.querySelectorAll<HTMLElement>('[data-paper-shader]')).map(element=>{
      const mount=(element as HTMLElement&{paperShaderMount?:{currentSpeed?:number;rafId?:number|null}}).paperShaderMount;
      return {currentSpeed:mount?.currentSpeed??null,rafId:mount?.rafId??null};
    });
  },
  unmount(){
    shaderRoot?.unmount();
    shaderRoot=undefined;
    shaderHost.replaceChildren();
  }
};
const searchRequests: {source:string;query:string;resolve:(value:unknown)=>void}[] = [];
let searchChanged: (value:any)=>void = ()=>{};
let searchState: ReturnType<typeof useMusicSearch>;
let queryChange: (value:string)=>void = ()=>{};
let searchRoot: ReturnType<typeof createRoot> | undefined;
const searchHost = document.createElement('div');
document.body.append(searchHost);
const sourceRows = ['fast','slow'].map(id=>({id,enabled:true,manifest:{name:id,version:'1',capabilities:['search','resolvePlayback']}}));
const probeTracks = Array.from({length:20000},(_,index)=>({id:'local-'+index,source:'local' as const,title:'Local '+index,artist:'Fixture',album:'',duration:90,path:'',audioUrl:''}));
function SearchProbe(){
  const [query,setQuery] = React.useState('');
  const state = useMusicSearch(query,true,probeTracks);
  React.useEffect(()=>{searchState=state;queryChange=setQuery;});
  return <input aria-label="性能测试搜索" value={query} onChange={event=>setQuery(event.target.value)}/>;
}
const searchFixture = {
  mount(){
    (window as any).yzqxy={sources:{list:async()=>sourceRows,onChanged:(callback:any)=>{searchChanged=callback;return()=>{};},cancelRequest:async()=>{},search:(source:string,query:string)=>new Promise(resolve=>searchRequests.push({source,query,resolve}))}};
    searchRoot=createRoot(searchHost);searchRoot.render(<SearchProbe/>);
  },
  query(value:string){queryChange(value);},
  requests:searchRequests,
  reply(index:number){const request=searchRequests[index];request.resolve({items:[{id:request.source+':'+request.query,source:'custom',providerId:request.source,title:request.query,artist:request.source,duration:90,path:'',audioUrl:''}],nextCursor:null});},
  configure(){searchChanged(sourceRows);},
  snapshot(){return searchState?{keyword:searchState.keyword,loading:searchState.loading,ids:searchState.visibleTracks.map(track=>track.id),localCount:searchState.localResults.length}:null;},
  unmount(){searchRoot?.unmount();delete (window as any).yzqxy;searchHost.remove();},
};
(window as any).feedbackFixture={played,nativePlayed,motion:motionFixture,shader:shaderFixture,search:searchFixture,get contexts(){return contexts;},get closedContexts(){return closedContexts;},get pendingDecode(){return Boolean(finishDecode);},holdDecode:()=>{holdDecode=true;},finishDecode:()=>finishDecode?.(),settings:getSoundSettings,configure:(patch:object)=>setSoundSettings({...getSoundSettings(),...patch}),unmountFirst:()=>first.unmount(),unmountSecond:()=>second.unmount()};
