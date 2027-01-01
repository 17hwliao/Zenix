import {useEffect,useRef,useState,type ClipboardEvent} from 'react';
import {Capacitor} from '@capacitor/core';
import type {AppearanceBackground,PersonalState,PlayerState,Track} from '../../core/types';
import {readClipboardText,writeClipboardText} from '../../core/clipboard';
import {followHandoff} from './handoffCoordinator';
import {syncPayload,claimedPayload} from './syncPayload';
import {pairCandidates,type NetworkFailure,formatPairingInfo,parsePairingInfo,rankLanAddresses} from './pairingInfo';
import type {SyncResult} from './syncTransfer';
import './connections.css';
import {
  AlertCircle, ArrowUpRight, Check, ClipboardPaste, Copy, Film, Heart, Image as ImageIcon,
  Link2, ListMusic, LoaderCircle, MonitorSmartphone, Radio, Repeat2, SlidersHorizontal, Star, Wifi,
} from 'lucide-react';

export type SyncWallpaperMeta={mediaId:string;kind:'image'|'video';name:string;extension:string;size:number};
export type TransferPayload={
  kind:'submission'|'handoff'|'sync';
  track?:Track;queue?:Track[];position?:number;playing?:boolean;
  sections?:string[];personal?:Partial<PersonalState>;preferences?:Record<string,unknown>;
  wallpaper?:SyncWallpaperMeta;
};
type Ticket={id:string;direction:'host'|'client';payload:TransferPayload;status:string;createdAt:number;label:string;error?:string};
type Permissions={submission:boolean;handoff:boolean;sync:boolean};
type State={connectionId?:string;clients:{id:string;label:string;permissions:Permissions}[];permissions?:Permissions;tickets:Ticket[];phase?:string;address?:string};
type Host={listening:boolean;addresses:string[];code?:string;clients:{id:string;label:string;approved:boolean}[]};
type Invoke=<T>(args:Record<string,unknown>)=>Promise<T>;

const SECTION_LABELS:Record<string,string>={
  playlists:'歌单',
  liked:'喜欢',
  favorites:'收藏',
  preferences:'音乐偏好',
  wallpaper:'壁纸',
};

function formatBytes(bytes:number):string{
  if(!Number.isFinite(bytes)||bytes<=0)return '';
  if(bytes>=1024*1024)return `${(bytes/(1024*1024)).toFixed(1)} MB`;
  if(bytes>=1024)return `${Math.round(bytes/1024)} KB`;
  return `${bytes} B`;
}

function resolvePreviewUrl(background:AppearanceBackground|null|undefined,mobile:boolean):string{
  if(!background?.url)return '';
  if(mobile&&!background.url.startsWith('http')&&!background.url.startsWith('data:')&&!background.url.startsWith('blob:')&&!background.url.startsWith('yzqxy:')){
    return Capacitor.convertFileSrc(background.url);
  }
  return background.url;
}

type PanelProps={
  mobile:boolean;
  playback:PlayerState;
  personal:PersonalState;
  background?:AppearanceBackground|null;
  invoke:Invoke;
  onReceive:(payload:TransferPayload,isClient?:boolean)=>Promise<void|SyncResult>;
  onPause:(expected?:{id:string;selection?:number})=>Promise<void>|void;
  preferences?:Record<string,unknown>;
};
type Role='host'|'client';
export default function ConnectionsPanel(props:PanelProps){
  const [role,setRole]=useState<Role>(props.mobile?'client':'host');
  return <ConnectionSession key={role} role={role} setRole={setRole} {...props}/>;
}

function ConnectionSession({mobile,playback,personal,background=null,invoke,onReceive,onPause,preferences,role,setRole}:
  PanelProps & {role:Role;setRole:(role:Role)=>void}){
  const connection=useRef(''),revision=useRef(0);
  const [state,setState]=useState<State>({clients:[],tickets:[]});
  const [host,setHost]=useState<Host>({listening:false,addresses:[],clients:[]});
  const [phase,setPhase]=useState('idle');
  const [connectedAddress,setConnectedAddress]=useState('');
  const [address,setAddress]=useState('');
  const [code,setCode]=useState('');
  const [target,setTarget]=useState('');
  const [message,setMessage]=useState('');
  const [messageKind,setMessageKind]=useState<'info'|'error'|'success'>('info');
  const [connectingText,setConnectingText]=useState('');
  const [copied,setCopied]=useState(false);
  const [busy,setBusy]=useState(false);
  const [sections,setSections]=useState<string[]>(['playlists']);
  const pending=useRef(false),mounted=useRef(true),acting=useRef(false),copyTimer=useRef<number|null>(null);
  const isClient=mobile||role==='client';

  useEffect(()=>()=>{if(copyTimer.current!==null)window.clearTimeout(copyTimer.current);},[]);

  const call=async<T,>(action:string,args:Record<string,unknown>={})=>{
    const owner=revision.current;
    if(!mounted.current)throw Error('页面已切换');
    const scoped=isClient&&connection.current&&!['connect','clientConnect','status','clientStatus'].includes(action);
    const result=await invoke<T>({operation:'collaboration',action,...args,...(scoped?{connectionId:connection.current}:{})});
    if(!mounted.current||revision.current!==owner)throw Error('连接已变化');
    return result;
  };
  function resetConnection(id=''){
    connection.current=id;
    setState({clients:[],tickets:[],connectionId:id});
    setConnectedAddress('');
    setPhase('idle');
  }
  const clientAction=(name:'connect'|'status'|'disconnect'|'state'|'send'|'claim'|'ack'|'cancel')=>
    mobile?name:`client${name[0].toUpperCase()}${name.slice(1)}`;

  async function refresh(){
    if(pending.current||acting.current||document.hidden)return;
    const owner=revision.current;
    pending.current=true;
    try{
      if(isClient){
        if(!connection.current){
          const status=await call<State>(clientAction('status'));
          if(!status.connectionId||status.phase==='idle')return;
          resetConnection(status.connectionId);
          setConnectedAddress(status.address||'');
          setPhase(status.phase||'waiting');
        }
        const value=await call<State>(clientAction('state'));
        if(!mounted.current)return;
        if(value.phase==='idle'){
          resetConnection();
          return;
        }
        if(value.connectionId!==connection.current){resetConnection();return;}
        if(value.phase==='waiting'){
          setPhase('waiting');
          if(value.address)setConnectedAddress(value.address);
          return;
        }
        if(value.tickets||value.permissions){
          if(phase!=='connected')showStatus('已成功连接到对方设备。','success');
          setPhase('connected');
          setState({connectionId:value.connectionId,clients:value.clients||[],permissions:value.permissions,tickets:value.tickets||[]});
        }
      }else{
        const [nextState,nextHost]=await Promise.all([call<State>('state'),call<Host>('hostStatus')]);
        if(!mounted.current)return;
        if(nextState.tickets)setState(nextState);
        setHost(nextHost);
        if(!target&&nextState.clients?.length===1)setTarget(nextState.clients[0].id);
        else if(target&&!nextState.clients?.some(item=>item.id===target))setTarget(nextState.clients?.[0]?.id||'');
      }
    }catch(error){
      if(mounted.current && revision.current===owner)setMessage(error instanceof Error?error.message:String(error));
    }finally{
      pending.current=false;
    }
  }

  useEffect(()=>{
    mounted.current=true;
    void refresh();
    const timer=setInterval(()=>void refresh(),1500);
    return()=>{mounted.current=false;clearInterval(timer);};
  },[invoke,mobile,role,phase,target]);

  useEffect(()=>{
    const notice=(event:Event)=>setMessage(String((event as CustomEvent).detail));
    window.addEventListener('zenix-handoff-status',notice);
    return()=>window.removeEventListener('zenix-handoff-status',notice);
  },[]);

  const showStatus=(text:string,kind:'info'|'error'|'success'='info')=>{setMessage(text);setMessageKind(kind);};

  async function act(work:()=>Promise<void>){
    if(acting.current)return;
    revision.current++;
    acting.current=true;
    setBusy(true);
    setMessage('');
    try{
      await work();
    }catch(error){
      if(mounted.current)showStatus(error instanceof Error?error.message:String(error),'error');
    }finally{
      acting.current=false;
      if(mounted.current){setConnectingText('');setBusy(false);void refresh();}
    }
  }

  async function connectToCandidates(candidates:string[],pairCode:string){
    const ordered=rankLanAddresses(candidates);
    const list=ordered.length?ordered:[address.trim()].filter(Boolean);
    if(!list.length||pairCode.length!==6)throw new Error('请填写有效的局域网地址与六位配对码');
    resetConnection();
    type Pair={phase:string;address?:string;connectionId:string};
    const {address:candidate,result}=await pairCandidates<Pair>(list,address=>{
      setConnectingText(`正在尝试连接 ${address}…`);
      return call<Pair|NetworkFailure>(clientAction('connect'),{address,code:pairCode,probe:true});
    });
    if(!result.connectionId)throw Error('配对状态无效');
    resetConnection(result.connectionId);
    setAddress(candidate);
    setCode(pairCode);
    setConnectedAddress(result.address||candidate);
    setPhase(result.phase);
    showStatus(result.phase==='connected'
      ?`已直连到 ${result.address||candidate}。`
      :`已向 ${result.address||candidate} 发起直连，请在对方设备点击「允许配对」并按需开启协作权限。`,'success');
  }

  async function copyHostPairing(){
    const payload=formatPairingInfo({addresses:host.addresses,code:host.code||'',kind:'collaboration'});
    if(!payload){setMessage('当前没有可用的局域网地址或配对码，请先检查网络连接。');return;}
    try{
      await writeClipboardText(payload);
      if(!mounted.current)return;
      setCopied(true);
      if(copyTimer.current!==null)window.clearTimeout(copyTimer.current);
      copyTimer.current=window.setTimeout(()=>setCopied(false),2400);
      showStatus('已复制配对信息，在另一台设备点击「粘贴并直接连接」即可一键配对。','success');
    }catch(error){
      showStatus(error instanceof Error?error.message:'无法写入剪贴板，请手动复制下方地址与配对码。','error');
    }
  }

  async function pasteAndConnect(){
    const raw=await readClipboardText();
    const parsed=parsePairingInfo(raw,'collaboration');
    if(!parsed){
      throw new Error('剪贴板中未识别到 Zenix 配对信息，请先在对方设备点击「一键复制配对信息」。');
    }
    setAddress(parsed.address);
    setCode(parsed.code);
    await connectToCandidates(parsed.addresses,parsed.code);
  }

  function handleSmartPaste(event:ClipboardEvent<HTMLInputElement>){
    const pasted=event.clipboardData?.getData('text')||'';
    const parsed=parsePairingInfo(pasted,'collaboration');
    if(!parsed)return;
    event.preventDefault();
    setAddress(parsed.address);
    setCode(parsed.code);
    showStatus(`已识别配对信息（${parsed.address}），点击「配对连接」即可直连。`,'info');
  }

  async function send(payload:TransferPayload|ReturnType<typeof syncPayload>){
    const ticket=await call<Ticket>(isClient?clientAction('send'):'send',isClient?{payload}:{id:target,payload});
    if(!ticket?.id)throw Error('请求未送达，请检查连接');
    if(payload.kind==='handoff'&&playback.track&&playback.playing)followHandoff(invoke,ticket.id,{id:playback.track.id,selection:playback.selectionRevision},onPause,isClient?clientAction('state'):'state',connection.current);
    showStatus('已送达，等待接收设备确认；原资料与播放保留。','success');
  }

  async function sendSync(){
    const selectedSections=[...sections];
    const payload=syncPayload(selectedSections,personal,preferences);
    if(selectedSections.includes('wallpaper')){
      if(!background)throw new Error('本机尚未设置自定义图片或视频壁纸，请先选择壁纸或取消勾选「壁纸」。');
      setMessage(background.kind==='video'?'正在准备并传输动态视频壁纸…':'正在准备并传输图片壁纸…');
      const action=mobile?'uploadWallpaper':isClient?'clientUploadWallpaper':'stageWallpaper';
      payload.wallpaper=await call<SyncWallpaperMeta>(action);
    }
    await send(payload);
  }

  async function accept(ticket:Ticket){
    if(isClient && (phase!=='connected'||state.connectionId!==connection.current)) throw Error('连接已变化，请刷新');
    const claim=await call<Ticket>(isClient?clientAction('claim'):'claim',{id:ticket.id});
    const payload=claimedPayload(ticket.id,claim);
    let result:void|SyncResult;
    try{result=await onReceive(payload,isClient);}catch(error){
      const text=error instanceof Error?error.message:'接收未完成';
      try{await call(isClient?clientAction('ack'):'ack',{id:ticket.id,accepted:false,error:text});}catch{
        setMessage(`${text}；处理结果回执尚未确认，请先核对本机资料。`);
        return;
      }
      throw error;
    }
    const partial=result?.status==='partial';
    try{await call(isClient?clientAction('ack'):'ack',{id:ticket.id,accepted:!partial,...(partial?{error:result!.message}:{})});}catch{
      setMessage(`${result?.message||'本机已执行。'}回执尚未确认，请先核对资料；不会反向删除已经保存的内容。`);
      return;
    }
    showStatus(result?.message||'已执行并确认接收。','success');
  }

  const rankedAddresses=rankLanAddresses(host.addresses);
  const tickets=!isClient||phase==='connected'&&connection.current===state.connectionId?state.tickets:[];
  const incoming=tickets.filter(row=>row.status==='pending'&&row.direction===(isClient?'host':'client'));
  const outgoing=tickets.filter(row=>row.direction===(isClient?'client':'host'));
  const previewUrl=resolvePreviewUrl(background,mobile);
  function toggle(section:string){setSections(values=>values.includes(section)?values.filter(value=>value!==section):[...values,section]);}

  const syncOptions=[
    {key:'playlists',label:'歌单',meta:`${personal.playlists.length} 个`,icon:ListMusic,disabled:false},
    {key:'liked',label:'喜欢',meta:`${personal.liked.length} 首`,icon:Heart,disabled:false},
    {key:'favorites',label:'收藏',meta:`${personal.favorites.length} 首`,icon:Star,disabled:false},
    ...(preferences?[{key:'preferences',label:'音乐偏好',meta:'版本与漫游',icon:SlidersHorizontal,disabled:false}]:[]),
    {
      key:'wallpaper',
      label:'壁纸',
      meta:background?(background.kind==='video'?'视频壁纸':'图片壁纸'):'未设置',
      icon:background?.kind==='video'?Film:ImageIcon,
      disabled:!background,
    },
  ];

  const permissionItems=[
    {key:'submission' as const,label:'一起排下一首'},
    {key:'handoff' as const,label:'播放接力'},
    {key:'sync' as const,label:'选择同步'},
  ];

  const canSendSync=!busy&&sections.length>0&&(isClient?phase==='connected':!!target)&&(!sections.includes('wallpaper')||!!background);

  return <div className="zenix-connections">
    <section className="zenix-connection-pair">
      <header className="zenix-native-section-heading">
        <span className="zenix-native-section-icon"><MonitorSmartphone size={21}/></span>
        <div><h3>设备连接</h3><p>局域网一键复制配对，在另一台设备粘贴即可直连。</p></div>
        <span className="zenix-native-state" data-active={isClient?phase==='connected':host.listening}>
          <i/>{isClient?(phase==='connected'?'已连接':phase==='waiting'?'等待确认':'尚未连接'):(host.listening?'等待配对':'尚未开启')}
        </span>
      </header>
      <div className="connections-lan-notice" role="note" aria-label="局域网连接说明">
        <span className="connections-lan-notice-icon" aria-hidden="true"><Wifi size={15}/></span>
        <div className="connections-lan-notice-body">
          <strong>仅限同一局域网直连（不经过云端）</strong>
          <span>两端须连入同一 Wi-Fi，或由电脑连接手机个人热点（手机仅用 4G/5G 流量无法直连）；校园网 / 公共 Wi-Fi 若存在设备隔离导致超时，建议电脑直接连手机热点。</span>
        </div>
      </div>
      {!mobile&&<div className="connections-role-tabs" role="tablist" aria-label="设备连接方式">
        <button type="button" role="tab" disabled={busy} aria-selected={role==='host'} onClick={()=>setRole('host')}>本机共享（生成配对）</button>
        <button type="button" role="tab" disabled={busy} aria-selected={role==='client'} onClick={()=>setRole('client')}>连接其他设备（粘贴直连）</button>
      </div>}
      {isClient?<>
        <div className="connections-quick-connect">
          <button type="button" className="zenix-workspace-primary connections-paste-btn" disabled={busy} onClick={()=>void act(pasteAndConnect)}>
            {connectingText?<><LoaderCircle size={16} className="connections-spin"/>{connectingText}</>:<><ClipboardPaste size={16}/>粘贴配对信息并直接连接</>}
          </button>
          <small>自动读取剪贴板中的地址与配对码并直接发起连接</small>
        </div>
        {message&&<div role="status" className={`connections-inline-feedback is-${messageKind}`}>
          {messageKind==='error'&&<AlertCircle size={16}/>}
          <span>{message}</span>
          <button type="button" onClick={()=>setMessage('')} aria-label="关闭连接提示">关闭</button>
        </div>}
        <div className="connections-field-grid">
          <label>对方设备 IP:端口<input autoCapitalize="none" value={address} maxLength={160} onPaste={handleSmartPaste} onChange={event=>setAddress(event.target.value)} placeholder="192.168.1.10:12345（也可直接粘贴整段）"/></label>
          <label>六位配对码<input inputMode="numeric" value={code} maxLength={6} onPaste={handleSmartPaste} onChange={event=>setCode(event.target.value.replace(/\D/g,''))} placeholder="六位数字"/></label>
        </div>
        <div className="connections-actions">
          <button type="button" disabled={busy||!address.trim()||code.length!==6} onClick={()=>void act(()=>connectToCandidates([address.trim()],code))}><Link2 size={15}/>配对连接</button>
          <button type="button" disabled={busy||phase==='idle'} onClick={()=>void act(async()=>{const result=await call<State>(clientAction('status'));if(result.connectionId!==connection.current)resetConnection(result.connectionId);setPhase(result.phase||'idle');if(result.address)setConnectedAddress(result.address);setMessage(result.phase==='connected'?'已连接对方设备。':'等待对方确认配对。');})}>刷新状态</button>
          <button type="button" disabled={busy||phase==='idle'} onClick={()=>void act(async()=>{await call(clientAction('disconnect'));resetConnection();setMessage('已断开连接。');})}>断开连接</button>
        </div>
        {connectedAddress&&phase!=='idle'&&<div className="connections-live-pill" data-connected={phase==='connected'}>
          <i/><span>{phase==='connected'?`已直连 ${connectedAddress}`:`等待 ${connectedAddress} 确认配对…`}</span>
        </div>}
        {state.permissions&&<div className="connections-perm-summary">
          {permissionItems.map(item=><span key={item.key} className="connections-perm-badge" data-on={state.permissions![item.key]}>{item.label}：{state.permissions![item.key]?'已授权':'未授权'}</span>)}
        </div>}
      </>:<>
        <div className="connections-actions">
          <button type="button" className={host.listening?undefined:'zenix-workspace-primary'} disabled={busy} onClick={()=>void act(async()=>setHost(await call<Host>(host.listening?'stop':'start')))}>
            {host.listening?'结束连接并撤销权限':'开启设备连接'}
          </button>
          {host.listening&&<button type="button" className="zenix-workspace-primary connections-copy-btn" disabled={busy||!rankedAddresses.length||!host.code} onClick={()=>void copyHostPairing()}>
            {copied?<><Check size={16}/>已复制配对信息</>:<><Copy size={16}/>一键复制配对信息</>}
          </button>}
        </div>
        {message&&<div role="status" className={`connections-inline-feedback is-${messageKind}`}>
          {messageKind==='error'&&<AlertCircle size={16}/>}
          <span>{message}</span>
          <button type="button" onClick={()=>setMessage('')} aria-label="关闭连接提示">关闭</button>
        </div>}
        {host.listening&&<div className="connections-pair-card">
          <div className="connections-pair-meta">
            <div><small>六位配对码</small><strong className="connections-pair-code">{host.code}</strong></div>
            <div><small>推荐局域网地址</small><span className="connections-addr-pill">{rankedAddresses[0]||'未检测到可用局域网 IPv4 地址'}</span></div>
          </div>
          {rankedAddresses.length>1&&<div className="connections-extra-addrs">
            <small>复制时已自动附带其他网卡地址用于直连兜底</small>
            <div className="connections-addr-chips">{rankedAddresses.slice(1).map(value=><span key={value} className="connections-addr-chip">{value}</span>)}</div>
          </div>}
          {host.clients.filter(client=>!client.approved).map(client=><div className="connections-client is-pending" key={client.id}>
            <span className="connections-client-title">{client.label} 请求连接</span>
            <div className="connections-actions">
              <button type="button" className="zenix-workspace-primary" disabled={busy} onClick={()=>void act(async()=>{setHost(await call<Host>('approve',{id:client.id,allow:true}));setMessage(`已允许 ${client.label} 连接，请在下方按需开启协作权限。`);})}>允许配对</button>
              <button type="button" disabled={busy} onClick={()=>void act(async()=>setHost(await call<Host>('approve',{id:client.id,allow:false})))}>拒绝</button>
            </div>
          </div>)}
        </div>}
        {state.clients.map(client=><div className="connections-client" key={client.id}>
          <strong className="connections-client-title">{client.label}</strong>
          <div className="connections-perm-pills" role="group" aria-label={`${client.label} 协作权限`}>
            {permissionItems.map(({key,label})=>{
              const active=client.permissions[key];
              return <button key={key} type="button" className="connections-perm-pill" aria-pressed={active} disabled={busy}
                onClick={()=>void act(async()=>setState(await call<State>('permissions',{id:client.id,permissions:{...client.permissions,[key]:!active}})))}>
                <i/><span>{label}</span>
              </button>;
            })}
          </div>
        </div>)}
      </>}
    </section>

    <section className="zenix-connection-handoff">
      <header className="zenix-native-section-heading">
        <span className="zenix-native-section-icon"><Radio size={20}/></span>
        <div><h3>播放接力与一起排下一首</h3><p>接收端确认并启动播放后，发送端才会自动暂停。</p></div>
      </header>
      {!isClient&&<div className="connections-target-picker">
        <small>接收设备</small>
        {state.clients.length?<div className="connections-device-chips" role="radiogroup" aria-label="接收设备">
          {state.clients.map(client=><button key={client.id} type="button" role="radio" aria-checked={target===client.id} className="connections-device-chip" onClick={()=>setTarget(client.id)}>
            <i/><span>{client.label}</span>
          </button>)}
        </div>:<span className="connections-empty-hint">开启连接并允许设备配对后，将自动出现在这里</span>}
      </div>}
      <p className="zenix-handoff-now">{playback.track?`当前：${playback.track.title} · ${playback.track.artist}`:'先选择一首可在线解析的歌曲。'}</p>
      <div className="connections-actions">
        <button type="button" className="zenix-workspace-primary" disabled={busy||!playback.track||(isClient?phase!=='connected':!target)} onClick={()=>void act(()=>send({kind:'handoff',track:playback.track,queue:playback.queue,position:playback.position,playing:playback.playing}))}>将当前播放接力过去<ArrowUpRight size={15}/></button>
        {isClient&&<button type="button" disabled={busy||!playback.track||phase!=='connected'} onClick={()=>void act(()=>send({kind:'submission',track:playback.track}))}>向对方投稿当前歌曲</button>}
      </div>
    </section>

    <section className="zenix-connection-sync">
      <header className="zenix-native-section-heading">
        <span className="zenix-native-section-icon"><Repeat2 size={20}/></span>
        <div><h3>选择同步</h3><p>支持歌单、喜欢、收藏、音乐偏好以及图片/动态视频壁纸高速互传。</p></div>
      </header>
      <div className="connections-sync-grid" role="group" aria-label="选择同步内容">
        {syncOptions.map(({key,label,meta,icon:Icon,disabled})=>{
          const selected=sections.includes(key);
          return <button key={key} type="button" role="checkbox" aria-checked={selected} disabled={disabled}
            className={`connections-sync-tile${selected?' is-selected':''}`}
            onClick={()=>toggle(key)}>
            <span className="connections-sync-tile-icon"><Icon size={17}/></span>
            <span className="connections-sync-tile-copy"><strong>{label}</strong><small>{meta}</small></span>
            <span className="connections-sync-tile-check" aria-hidden="true">{selected&&<Check size={13}/>}</span>
          </button>;
        })}
      </div>
      <div className="connections-wallpaper-strip" data-selected={sections.includes('wallpaper')}>
        <div className="connections-wallpaper-thumb">
          {previewUrl?(background?.kind==='video'
            ?<video src={previewUrl} muted loop autoPlay playsInline/>
            :<img src={previewUrl} alt=""/>)
            :<ImageIcon size={18}/>}
        </div>
        <div className="connections-wallpaper-info">
          <strong>{background?background.name:'当前未设置自定义壁纸'}</strong>
          <small>{background?`${background.kind==='video'?'动态视频壁纸':'静态图片壁纸'} · 支持局域网原画无损互传（上限 200 MB）`:'在外观设置中选择图片或视频壁纸后，即可勾选壁纸同步到另一台设备'}</small>
        </div>
      </div>
      <div className="connections-sync-foot">
        <small>设备输出、缓存路径、权限、密钥和来源认证不参与同步。</small>
        <button type="button" className="zenix-workspace-primary" disabled={!canSendSync} onClick={()=>void act(sendSync)}>
          发送所选内容供对方预览<ArrowUpRight size={15}/>
        </button>
      </div>
    </section>

    <section>
      <h3>等待我处理</h3>
      {!incoming.length&&<p className="connections-empty-hint">暂无待处理请求。</p>}
      {incoming.map(ticket=><article key={ticket.id} className="connections-ticket-card">
        <div className="connections-ticket-head">
          <strong>{ticket.label}</strong>
          <span className="connections-ticket-tag">{ticket.payload.kind==='handoff'?'播放接力':ticket.payload.kind==='submission'?'队列投稿':'资料同步'}</span>
        </div>
        {ticket.payload.kind==='sync'?<div className="connections-ticket-body">
          <div className="connections-ticket-chips">
            {(ticket.payload.sections||[]).map(key=><span key={key} className="connections-ticket-chip">{SECTION_LABELS[key]||key}</span>)}
          </div>
          <p>
            歌单 {ticket.payload.personal?.playlists?.length||0} 个 · 喜欢 {ticket.payload.personal?.liked?.length||0} 首 · 收藏 {ticket.payload.personal?.favorites?.length||0} 首
            {ticket.payload.wallpaper?` · ${ticket.payload.wallpaper.kind==='video'?'动态视频壁纸':'图片壁纸'}「${ticket.payload.wallpaper.name}」${formatBytes(ticket.payload.wallpaper.size)?`（${formatBytes(ticket.payload.wallpaper.size)}）`:''}`:''}
          </p>
        </div>:<p>{ticket.payload.track?.title} · {ticket.payload.track?.artist}{ticket.payload.kind==='handoff'?` · 从 ${Math.floor(ticket.payload.position||0)} 秒接续`:''}</p>}
        <div className="connections-actions">
          <button type="button" className="zenix-workspace-primary" disabled={busy} onClick={()=>void act(()=>accept(ticket))}>{ticket.payload.kind==='submission'?'批准加入队列':ticket.payload.kind==='sync'?'确认合并并应用':'接受并接续播放'}</button>
          <button type="button" disabled={busy} onClick={()=>void act(async()=>{await call(isClient?clientAction('ack'):'ack',{id:ticket.id,accepted:false});})}>拒绝</button>
        </div>
      </article>)}
    </section>

    <section>
      <h3>我发出的请求</h3>
      {!outgoing.length&&<p className="connections-empty-hint">暂无发出记录。</p>}
      {outgoing.slice().reverse().map(ticket=><article key={ticket.id} className="connections-ticket-card">
        <div className="connections-ticket-head">
          <strong>{ticket.payload.track?.title||(ticket.payload.wallpaper?`同步：${(ticket.payload.sections||[]).map(k=>SECTION_LABELS[k]||k).join(' + ')}`:'资料同步')}</strong>
          <span className="connections-ticket-tag" data-status={ticket.status}>{ticket.status==='pending'?'等待对方确认':ticket.status==='processing'?'对方执行中':ticket.status==='accepted'?'对方已应用':ticket.error||'已取消／拒绝'}</span>
        </div>
        {ticket.status==='pending'&&<div className="connections-actions"><button type="button" disabled={busy} onClick={()=>void act(async()=>{await call(isClient?clientAction('cancel'):'cancel',{id:ticket.id});})}>取消请求</button></div>}
      </article>)}
    </section>

    {message&&<div role="status" className="connections-message"><span>{message}</span><button type="button" onClick={()=>setMessage('')} aria-label="关闭连接提示">关闭</button></div>}
  </div>;
}
