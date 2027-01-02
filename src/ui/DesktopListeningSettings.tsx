import {useEffect,useState} from 'react';
import {writeClipboardText} from '../core/clipboard';
import {formatPairingInfo} from '../features/connections/pairingInfo';
import AudioSettingsPanel from './AudioSettingsPanel';
const loadAudio=async()=>(await import('../core/player')).player.audioSettings(),saveAudio=async(value:import('../core/audioSettings').AudioSettings)=>(await import('../core/player')).player.configureAudio(value),devices=async()=>(await import('../core/player')).player.outputDevices();
export function DesktopAudioSettings(){return <AudioSettingsPanel load={loadAudio} save={saveAudio} devices={devices} testOutput={async()=>(await import('../core/player')).player.testOutput()}/>;}
type Shortcut={action:string;key:string;scope:'app'|'global'};
type ShortcutState={shortcuts:Shortcut[];actions:Record<string,string>;error:string};
type RemoteState={listening:boolean;addresses:string[];code?:string;expiresAt:number;clients:{id:string;label:string;approved:boolean}[]};
const SHORTCUT_PRESETS:{id:string;label:string;hint:string;shortcuts:Shortcut[]}[]=[
  {id:'netease',label:'网易云 / 默认方案',hint:'Ctrl+Alt+P / ← / → / ↑ / ↓ / D / S（主流桌面习惯）',shortcuts:[
    {action:'play-pause',key:'Control+Alt+P',scope:'app'},
    {action:'next',key:'Control+Alt+Right',scope:'app'},
    {action:'previous',key:'Control+Alt+Left',scope:'app'},
    {action:'search',key:'Control+F',scope:'app'},
    {action:'lyrics',key:'Control+Alt+D',scope:'app'},
    {action:'show',key:'Control+Alt+S',scope:'app'},
    {action:'volume-up',key:'Control+Alt+Up',scope:'app'},
    {action:'volume-down',key:'Control+Alt+Down',scope:'app'},
  ]},
  {id:'qq',label:'QQ 音乐全局方案',hint:'Ctrl+Alt+F5 / ← / → / ↑ / ↓ / W / M / F（后台全局生效）',shortcuts:[
    {action:'play-pause',key:'Control+Alt+F5',scope:'global'},
    {action:'next',key:'Control+Alt+Right',scope:'global'},
    {action:'previous',key:'Control+Alt+Left',scope:'global'},
    {action:'search',key:'Control+Alt+F',scope:'global'},
    {action:'lyrics',key:'Control+Alt+W',scope:'global'},
    {action:'show',key:'Control+Alt+M',scope:'global'},
    {action:'volume-up',key:'Control+Alt+Up',scope:'global'},
    {action:'volume-down',key:'Control+Alt+Down',scope:'global'},
  ]},
  {id:'spotify',label:'Spotify 极简方案',hint:'Ctrl+Space / ← / → / ↑ / ↓ / L / Shift+L（应用内免冲突）',shortcuts:[
    {action:'play-pause',key:'Control+Space',scope:'app'},
    {action:'next',key:'Control+Right',scope:'app'},
    {action:'previous',key:'Control+Left',scope:'app'},
    {action:'search',key:'Control+L',scope:'app'},
    {action:'lyrics',key:'Control+Shift+L',scope:'app'},
    {action:'show',key:'Control+Shift+W',scope:'app'},
    {action:'volume-up',key:'Control+Up',scope:'app'},
    {action:'volume-down',key:'Control+Down',scope:'app'},
  ]},
];
function formatShortcutDisplay(raw?:string){
  if(!raw)return '';
  return raw.split('+').map(part=>({Control:'Ctrl',Super:'Win',Left:'←',Right:'→',Up:'↑',Down:'↓',Space:'Space'}[part]||part)).join(' + ');
}
export function DesktopDeviceSettings(){
  const [settings,setSettings]=useState<ShortcutState>({shortcuts:[],actions:{},error:''}),[remote,setRemote]=useState<RemoteState>({listening:false,addresses:[],expiresAt:0,clients:[]}),[error,setError]=useState(''),[notice,setNotice]=useState(''),[shortcutNotice,setShortcutNotice]=useState(''),[busy,setBusy]=useState(false);
  const invoke=<T,>(args:Record<string,unknown>)=>{if(!window.yzqxy?.desktop)throw Error('请在桌面应用中使用');return window.yzqxy.desktop.invoke<T>(args);};
  useEffect(()=>{let alive=true;void invoke<ShortcutState>({operation:'state'}).then(value=>{if(alive)setSettings(value);}).catch(e=>setError(String(e)));const refresh=()=>{if(document.hidden)return;void invoke<RemoteState>({operation:'remoteStatus'}).then(value=>{if(alive)setRemote(value);}).catch(e=>{if(alive)setError(String(e));});};refresh();const timer=setInterval(refresh,2000);return()=>{alive=false;clearInterval(timer);};},[]);
  async function remoteAction(operation:string,extra:Record<string,unknown>={}){setBusy(true);setError('');try{setRemote(await invoke<RemoteState>({operation,...extra}));}catch(e){setError(String(e));}finally{setBusy(false);}}
  function key(event:React.KeyboardEvent<HTMLInputElement>,action:string){event.preventDefault();if(event.key==='Escape')return;const last=({' ':'Space',ArrowRight:'Right',ArrowLeft:'Left',ArrowUp:'Up',ArrowDown:'Down'} as Record<string,string>)[event.key]||event.key.toUpperCase();if(['CONTROL','ALT','SHIFT','META'].includes(last))return;const accelerator=[event.ctrlKey?'Control':null,event.altKey?'Alt':null,event.shiftKey?'Shift':null,event.metaKey?'Super':null,last].filter(Boolean).join('+');const old=settings.shortcuts.find(item=>item.action===action);setShortcutNotice('');setSettings({...settings,shortcuts:[...settings.shortcuts.filter(item=>item.action!==action),{action,key:accelerator,scope:old?.scope||'app'}]});}
  async function saveShortcuts(nextList:Shortcut[],successText='快捷键已保存并生效'){
    setBusy(true);setError('');setShortcutNotice('');
    try{const saved=await invoke<ShortcutState>({operation:'shortcutsSave',shortcuts:nextList});setSettings(saved);setShortcutNotice(successText);}
    catch(e){setError(String(e));}
    finally{setBusy(false);}
  }
  const allGlobal=settings.shortcuts.length>0&&settings.shortcuts.every(item=>item.scope==='global');
  return <><section className="listening-panel" data-setting="remote"><h3>手机遥控电脑</h3><p>仅限同一局域网直连（同一 Wi-Fi，或电脑直接连接手机个人热点）。开启后一键复制配对信息，在手机端粘贴即可直连。</p><div className="listening-row"><button disabled={busy} onClick={()=>void remoteAction(remote.listening?'remoteStop':'remoteStart')}>{remote.listening?'关闭遥控并断开全部设备':'开启遥控 · 30 分钟'}</button>{remote.listening&&remote.addresses.length>0&&remote.code&&<button disabled={busy} onClick={()=>void writeClipboardText(formatPairingInfo({addresses:remote.addresses,code:remote.code||'',kind:'collaboration'})).then(()=>{setError('');setNotice('已复制配对信息，在手机端点击「粘贴配对并直连」即可连接。');}).catch(()=>setError('请手动复制地址和配对码'))}>一键复制配对信息</button>}</div>{notice&&<p role="status">{notice}</p>}{remote.listening&&<><p>配对码：<strong>{remote.code}</strong></p>{remote.addresses.map(address=><p key={address}><code>http://{address}</code> <button onClick={()=>void writeClipboardText('http://'+address).then(()=>{setError('');setNotice('已复制地址');}).catch(()=>setError('请手动复制地址'))}>复制地址</button></p>)}{!remote.addresses.length&&<p>没有可用的局域网 IPv4 地址，请连接 Wi-Fi 或有线网络。</p>}{remote.clients.map(client=><div className="listening-row" key={client.id}><span>{client.label} · {client.approved?'已连接':'等待允许'}</span>{!client.approved&&<button disabled={busy} onClick={()=>void remoteAction('remoteApprove',{id:client.id,allow:true})}>允许</button>}<button disabled={busy} onClick={()=>void remoteAction('remoteApprove',{id:client.id,allow:false})}>{client.approved?'断开':'拒绝'}</button></div>)}</>}</section>
    <section className="listening-panel" data-setting="shortcuts"><h3>自定义快捷键</h3><p>默认已适配主流桌面音乐播放器常用键位，也可一键套用成熟产品方案或点击输入框重新录入。内置搜索保留 Ctrl + K；全局快捷键在其他应用前台时也生效。</p><div className="listening-row" style={{flexWrap:'wrap',gap:'8px',marginBottom:'10px'}}>{SHORTCUT_PRESETS.map(preset=><button key={preset.id} type="button" disabled={busy} title={preset.hint} onClick={()=>void saveShortcuts(preset.shortcuts,`已套用「${preset.label}」并生效`)}>{preset.label}</button>)}<button type="button" disabled={busy||!settings.shortcuts.length} onClick={()=>void saveShortcuts(settings.shortcuts.map(item=>({...item,scope:allGlobal?'app':'global'})),allGlobal?'已全部切换为应用内快捷键':'已全部切换为全局快捷键')}>{allGlobal?'全部切回应用内':'全部设为全局'}</button></div><div className="listening-shortcuts">{Object.entries(settings.actions).map(([action,label])=>{const item=settings.shortcuts.find(item=>item.action===action);return <label key={action}>{label}<span className="listening-row"><input aria-label={`${label}快捷键`} value={formatShortcutDisplay(item?.key)} placeholder="点击后按组合键" readOnly onKeyDown={event=>key(event,action)}/><select aria-label={`${label}作用范围`} value={item?.scope||'app'} disabled={!item} onChange={event=>{setShortcutNotice('');setSettings({...settings,shortcuts:settings.shortcuts.map(value=>value.action===action?{...value,scope:event.target.value as 'app'|'global'}:value)});}}><option value="app">应用内</option><option value="global">全局</option></select><button type="button" onClick={()=>{setShortcutNotice('');setSettings({...settings,shortcuts:settings.shortcuts.filter(value=>value.action!==action)});}}>清除</button></span></label>;})}</div><div className="listening-row" style={{marginTop:'10px',gap:'8px'}}><button type="button" disabled={busy} onClick={()=>void saveShortcuts(settings.shortcuts)}>保存快捷键</button><button type="button" disabled={busy} onClick={()=>void saveShortcuts(SHORTCUT_PRESETS[0].shortcuts,'已恢复默认快捷键方案')}>恢复默认</button></div>{shortcutNotice&&<p role="status">{shortcutNotice}</p>}{settings.error&&<p role="alert">{settings.error}</p>}</section>{error&&<p role="alert">{error}</p>}</>;
}
