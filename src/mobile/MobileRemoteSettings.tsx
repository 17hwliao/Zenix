import {useEffect,useRef,useState,type ClipboardEvent} from 'react';
import {ClipboardPaste,Pause,Play,SkipBack,SkipForward,MonitorSmartphone} from 'lucide-react';
import {readClipboardText} from '../core/clipboard';
import {pairCandidates,type NetworkFailure,parsePairingInfo,rankLanAddresses} from '../features/connections/pairingInfo';
import {command} from './native';
type RemoteState={phase:'idle'|'waiting'|'connected';address?:string;title?:string;artist?:string;playing?:boolean;position?:number;duration?:number;volume?:number};
export default function MobileRemoteSettings(){
  const [address,setAddress]=useState(''),[code,setCode]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[state,setState]=useState<RemoteState>({phase:'idle'}),[stalled,setStalled]=useState(false);
  const mounted=useRef(true),polling=useRef(false),mutating=useRef(false),errors=useRef(0),phase=useRef(state.phase);phase.current=state.phase;
  const panel=useRef<HTMLElement>(null);
  useEffect(()=>{if(state.phase==='connected'&&!document.hidden&&panel.current?.getClientRects().length)panel.current.scrollIntoView({block:'start',behavior:'auto'});},[state.phase]);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;void command('remote',{operation:'disconnect'}).catch(()=>{});};},[]);
  async function refresh(){if(polling.current||mutating.current||document.hidden||phase.current==='idle')return;polling.current=true;try{const value=await command<RemoteState>('remote',{operation:'status'});if(mounted.current){setState(value);setError('');errors.current=0;setStalled(false);}}catch(e){if(mounted.current){setError(e instanceof Error?e.message:'遥控连接中断');if(++errors.current>=3)setStalled(true);}}finally{polling.current=false;}}
  useEffect(()=>{if(state.phase==='idle'||stalled)return;const timer=setInterval(()=>void refresh(),1500);const visible=()=>{if(!document.hidden)void refresh();};document.addEventListener('visibilitychange',visible);return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',visible);};},[state.phase,stalled]);
  async function act(operation:string,extra:Record<string,unknown>={}){if(mutating.current)return;mutating.current=true;setBusy(true);setError('');try{const value=await command<RemoteState>('remote',{operation,...extra});if(mounted.current){setState(value);setStalled(false);errors.current=0;}}catch(e){if(mounted.current)setError(e instanceof Error?e.message:'连接失败，请检查电脑地址和网络');}finally{mutating.current=false;if(mounted.current)setBusy(false);}}
  async function pasteAndConnect(){
    if(mutating.current)return;
    mutating.current=true;setBusy(true);setError('');
    try{
      const raw=await readClipboardText();
      const parsed=parsePairingInfo(raw,'collaboration');
      if(!parsed)throw new Error('剪贴板中未识别到 Zenix 配对信息，请先在电脑点击「一键复制配对信息」。');
      setAddress(parsed.address);setCode(parsed.code);
      const candidates=rankLanAddresses(parsed.addresses);
      const {address:candidate,result}=await pairCandidates<RemoteState>(candidates,address=>{
        if(!mounted.current)throw Error('连接已取消');
        return command<RemoteState|NetworkFailure>('remote',{operation:'connect',address,code:parsed.code,probe:true});
      });
      if(mounted.current){setAddress(candidate);setState(result);setStalled(false);errors.current=0;}
    }catch(e){
      if(mounted.current)setError(e instanceof Error?e.message:'粘贴连接失败');
    }finally{
      mutating.current=false;if(mounted.current)setBusy(false);
    }
  }
  function handleSmartPaste(event:ClipboardEvent<HTMLInputElement>){
    const parsed=parsePairingInfo(event.clipboardData?.getData('text')||'','collaboration');
    if(!parsed)return;
    event.preventDefault();
    setAddress(parsed.address);setCode(parsed.code);setError('');
  }
  const [seek,setSeek]=useState<number|null>(null),[volume,setVolume]=useState<number|null>(null);
  const time=(value=0)=>`${Math.floor(value/60)}:${String(Math.floor(value%60)).padStart(2,'0')}`;
  return <section ref={panel} className="listening-panel mobile-remote" data-mobile-setting="remote"><h3><MonitorSmartphone size={20}/>遥控电脑播放</h3><p>仅限同一局域网直连（两端须连同一 Wi-Fi 或电脑连手机热点，手机仅走 4G/5G 流量或校园网隔离时无法直连）。在电脑复制配对信息后，点击下方按钮即可粘贴直连。</p>
    {state.phase==='idle'?<form onSubmit={event=>{event.preventDefault();void act('connect',{address:address.trim(),code});}}><div className="listening-row"><button type="button" className="pill" disabled={busy} onClick={()=>void pasteAndConnect()}><ClipboardPaste size={15}/>粘贴配对并直连</button></div><label>电脑地址<input aria-label="电脑遥控地址" autoCapitalize="none" autoCorrect="off" value={address} maxLength={160} onPaste={handleSmartPaste} onChange={event=>setAddress(event.target.value)} placeholder="192.168.1.10:12345"/></label><label>六位配对码<input aria-label="电脑配对码" inputMode="numeric" autoComplete="off" value={code} maxLength={6} onPaste={handleSmartPaste} onChange={event=>setCode(event.target.value.replace(/\D/g,''))} placeholder="电脑显示的六位数字"/></label><button className="pill" disabled={busy||!address.trim()||code.length!==6}>配对电脑</button></form>:<><p className="mobile-remote-status" role="status">{state.phase==='waiting'?'等待电脑确认配对…':`已连接 ${state.address}`}</p>{state.phase==='connected'&&<div className="mobile-remote-player"><strong>{state.title||'电脑尚未播放歌曲'}</strong><small>{state.artist}</small><div className="mobile-remote-transport"><button aria-label="遥控上一首" disabled={busy||stalled} onClick={()=>void act('previous')}><SkipBack/></button><button className="pill" aria-label={state.playing?'遥控暂停':'遥控播放'} disabled={busy||stalled} onClick={()=>void act('play-pause')}>{state.playing?<Pause/>:<Play/>}</button><button aria-label="遥控下一首" disabled={busy||stalled} onClick={()=>void act('next')}><SkipForward/></button></div><label>播放进度<input aria-label="电脑播放进度" type="range" min={0} max={Math.max(1,state.duration||0)} value={seek??state.position??0} disabled={busy||stalled||!state.duration} onChange={event=>setSeek(+event.target.value)} onPointerUp={()=>{if(seek!==null){void act('seek',{seconds:seek});setSeek(null);}}} onPointerCancel={()=>setSeek(null)} onKeyUp={event=>{if(seek!==null&&['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){void act('seek',{seconds:seek});setSeek(null);}}}/></label><small>{time(seek??state.position)} / {time(state.duration)}</small><label>电脑音量<input aria-label="电脑音量" type="range" min={0} max={1} step={.05} value={volume??state.volume??.75} disabled={busy||stalled} onChange={event=>setVolume(+event.target.value)} onPointerUp={()=>{if(volume!==null){void act('volume',{volume});setVolume(null);}}} onPointerCancel={()=>setVolume(null)} onKeyUp={event=>{if(volume!==null&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key)){void act('volume',{volume});setVolume(null);}}}/></label></div>}<div className="listening-row"><button disabled={busy} onClick={()=>void act('status')}>刷新连接</button><button disabled={busy} onClick={()=>void act('disconnect')}>断开连接</button></div></>}
    {error&&<p role="alert">{error}</p>}<small>声音由电脑播放，不会替换手机的播放队列。切换设置分类或页面时会尝试断开连接；电脑也可以随时撤销授权。</small>
  </section>;
}
