import PlaybackDetails from '../ui/PlaybackDetails';
import '../ui/ReliabilityTools.css';
import { useEffect, useState } from 'react';
import { EyeOff, LoaderCircle, X } from 'lucide-react';
import type { PlayerState } from '../core/types';

export default function PlaybackStatus({ activity, onHide, stop, retry, sources,replace,inert = false }: {
  activity: NonNullable<PlayerState['sourceActivity']>;
  onHide?: () => void;
  stop: () => void; retry: () => void; sources: () => void;
  replace?:()=>void;
  inert?: boolean;
}) {
  const failed = activity.phase === 'failed';
  const [now,setNow] = useState(Date.now());
  const [dismissed, setDismissed] = useState('');
  const failureKey = String(activity.startedAt);
  useEffect(() => {
    setNow(Date.now());
    if(failed)return;
    setDismissed('');
    const timer=setInterval(()=>setNow(Date.now()),1000);
    return()=>clearInterval(timer);
  },[failed,activity.startedAt]);
  const seconds=Math.max(0,Math.floor((now-activity.startedAt)/1000));

  if (failed && dismissed === failureKey) return null;
  return <div className={`mobile-source-status glass phase-${activity.phase}`} role="status" inert={inert || undefined}>
    {failed?<button type="button" className="source-status-close" aria-label="关闭播放错误" onClick={() => setDismissed(failureKey)}><X/></button>:<LoaderCircle className="spin"/>}
    <div className="source-status-copy"><span>{activity.message}</span>
      {!failed && <small>正在等待当前阶段完成 · 可随时停止</small>}<PlaybackDetails activity={activity} seconds={seconds}/>
    </div>
    <div className="source-status-actions">{failed?<><button onClick={retry}>重试</button><button onClick={sources}>换源</button>{replace&&<button onClick={replace}>寻找替代版本</button>}</>:<>
      <button onClick={stop}>停止</button>
      {onHide && <button type="button" aria-label="隐藏加载进度" title="隐藏加载进度，后台继续加载" onClick={onHide}><EyeOff size={16}/>隐藏</button>}
    </>}</div>
  </div>;
}
