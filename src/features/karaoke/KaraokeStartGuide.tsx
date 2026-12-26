import {useEffect, useState, type ReactNode} from 'react';
import {Check, FileMusic, Headphones, LoaderCircle, Music2} from 'lucide-react';

export default function KaraokeStartGuide({selected, ready, working, failed, message, progress = null, mobile = false, modeLabel, active, onCancel, onRetry, onView, generationSlot, children}: {
  selected:boolean;ready:boolean;working:boolean;failed:boolean;message:string;progress?:number|null;mobile?:boolean;modeLabel?:string;active:boolean;
  onCancel():void;onRetry():void;onView():void;generationSlot?:ReactNode;children:ReactNode;
}) {
  const [elapsedSec,setElapsedSec] = useState(0);
  useEffect(()=>{
    setElapsedSec(0);
    if (!working) return;
    const started = Date.now();
    const timer = window.setInterval(()=>setElapsedSec(Math.floor((Date.now()-started)/1000)),1000);
    return ()=>window.clearInterval(timer);
  },[working]);
  const current = !selected ? 0 : !ready ? 1 : 2;
  const determinate = typeof progress === 'number' && Number.isFinite(progress) && progress > 0;
  const percent = determinate ? Math.max(4, Math.min(100, Math.round(progress))) : 0;
  const etaCopy = mobile
    ? `手机端离线分析${modeLabel ? `（${modeLabel}）` : ''}，首次生成约需 15–45 秒，完成后会缓存在本机复用，无需重复分析。`
    : '首次生成约需 10–25 秒，完成后会缓存在本机，下次无需重新分析。';
  return <section className="solo-start-guide" aria-label="K 歌新手指引" data-state={working?'working':failed?'failed':ready?'ready':'waiting'}>
    {!active && <>
      <div className="solo-start-guide-heading"><div><small>开唱前，准备好这三步</small><h3>{working?'正在准备这首歌的音高表':ready?'音高表已就绪，可以开唱了':'先准备音高表，唱完才有评分'}</h3></div>
        {working?<LoaderCircle className="solo-guide-spinner" aria-hidden="true"/>:ready?<Check aria-hidden="true"/>:<Headphones aria-hidden="true"/>}</div>
      <ol className="solo-start-steps">{[
        {icon:Music2,title:'选择歌曲',text:'原声或伴奏都可以'},
        {icon:FileMusic,title:'准备音高表',text:ready?'这版歌曲的评分参照已就绪':'首次分析一次，之后复用缓存'},
        {icon:Headphones,title:'戴耳机开唱',text:'允许麦克风，唱完查看得分'},
      ].map(({icon:Icon,title,text},index)=><li key={title} data-complete={index<current} aria-current={index===current?'step':undefined}><span className="solo-start-step-icon">{index<current?<Check aria-hidden="true"/>:<Icon aria-hidden="true"/>}</span><div><strong>{title}</strong><small>{text}</small></div></li>)}</ol>
      <p className="solo-hint" id="karaoke-start-help">{ready?'戴上耳机后点击开唱；系统会先检查收音，再开始本轮评分。':'点击“开始原声跟唱”或“开始演唱”会先生成音高表。准备好后，再点击开唱并开启麦克风。'}</p>
      {working && <div className="solo-reference-progress">
        <div className="solo-reference-progress-head">
          <p role="status">{message || '正在准备音高分析'}</p>
          <small aria-live="off">{determinate ? `${percent}% · ` : ''}已耗时 {elapsedSec}s</small>
        </div>
        <progress className="solo-progress-native" aria-label="音高表准备进度" value={determinate ? percent : undefined} max={100}/>
        <div className={`solo-progress-track ${determinate ? 'is-determinate' : 'is-indeterminate'}`} aria-hidden="true">
          <span className="solo-progress-fill" style={determinate ? {width:`${percent}%`} : undefined}/>
        </div>
        <small className="solo-progress-eta">{etaCopy}</small>
        <div className="solo-reference-progress-actions">
          <button type="button" data-variant="secondary" onClick={onCancel}>取消分析</button>
        </div>
      </div>}
      {message && !working && <p className="solo-reference-message" role={failed?'alert':'status'}>{message}</p>}
      {failed && <button type="button" data-variant="secondary" onClick={onRetry}>重试生成音高表</button>}
      {ready && <button type="button" data-variant="ghost" onClick={onView}>查看音高表</button>}
      {generationSlot}
    </>}
    {children}
  </section>;
}
