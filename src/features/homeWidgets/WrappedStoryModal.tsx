import {useEffect,useRef,useState,type CSSProperties} from 'react';
import {createPortal} from 'react-dom';
import {ArrowRight,ChevronLeft,Download,Play,RotateCcw,X} from 'lucide-react';
import {duration,type Habits} from './habitsAnalytics';
import {palette,useHabits,useModal,usePreferences} from './storage';
import {themes,slots,type Theme,type ListeningProps,type Period} from './types';
import HoloMusicCard,{Album,HourClock} from './HoloMusicCard';
import './WrappedStoryModal.css';

const chapters=['序曲','时光与陪伴','听歌生物钟','宿命单曲','歌手星图','音乐人格'];
const percent=(ratio:number)=>Math.round(ratio*100)+'%';
const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches||document.documentElement.dataset.uiMotion==='reduced';
function Count({n}:{n:number}){
  const ref=useRef<HTMLSpanElement>(null);
  useEffect(()=>{
    const el=ref.current!;
    if(reduced())return;
    let frame=0;
    const start=performance.now();
    function tick(t:number){
      const p=Math.min(1,Math.max(0,(t-start)/820));
      el.textContent=String(Math.round(n*(1-(1-p)**3)));
      if(p<1)frame=requestAnimationFrame(tick);
    }
    tick(start);
    return ()=>cancelAnimationFrame(frame);
  },[n]);
  return <span ref={ref}>{n}</span>;
}

function poster(data:Habits,theme:Theme,title:string,signature:string){
  const canvas=document.createElement('canvas');
  canvas.width=1080;canvas.height=1920;
  const ctx=canvas.getContext('2d')!;
  const [,a,b,c]=themes[theme];
  ctx.fillStyle='#0b122b';ctx.fillRect(0,0,1080,1920);
  for(const [x,y,tint] of [[80,380,b],[950,900,a],[180,1620,c]] as const){
    const glow=ctx.createRadialGradient(x,y,1,x,y,840);
    glow.addColorStop(0,tint+'aa');glow.addColorStop(1,tint+'00');
    ctx.fillStyle=glow;ctx.fillRect(0,0,1080,1920);
  }
  for(let i=0;i<290;i++){
    ctx.fillStyle=i%4?'#ffffff55':a;
    ctx.fillRect((i*127)%1080,(i*i*17)%1920,i%4+1,i%4+1);
  }
  const foil=ctx.createLinearGradient(80,300,930,1450);
  [a,b,c,a].forEach((color,i)=>foil.addColorStop(i/3,color));
  ctx.lineWidth=3;ctx.strokeStyle=foil;ctx.fillStyle='#ffffff12';
  ctx.beginPath();ctx.roundRect(68,265,944,1360,70);ctx.fill();ctx.stroke();
  for(let i=0;i<28;i++){
    ctx.beginPath();ctx.ellipse(540,646,294,128,i*Math.PI/28,0,Math.PI*2);ctx.stroke();
  }
  ctx.textAlign='center';ctx.shadowColor='#10132da0';ctx.shadowBlur=13;
  function line(text:string,y:number,size:number,color='#fff'){
    ctx.font='bold '+size+'px sans-serif';ctx.fillStyle=color;ctx.fillText(text,540,y,830);
  }
  line('Z E N I X   /   '+title,166,42,a);
  line(data.name,1070,82);
  line(data.subtitle,1150,38);
  line(duration(data.stats.seconds)+'  ·  '+data.stats.uniqueTracks+' 首',1300,54,a);
  line(data.dominant+'   /   最长连续 '+data.longest+' 天',1390,36);
  line(signature||data.tracks[0]?.title||'下一首，与你相遇',1530,44);
  line(data.note||data.stats.from+' — '+data.stats.to,1740,30);
  line('Z E N I X     ✦     '+themes[theme][0],1820,32,a);
  return canvas.toDataURL('image/png');
}

export default function WrappedStoryModal(props:ListeningProps&{initial?:Period;onClose:()=>void}){
  const {prefs,update}=usePreferences();
  const [theme,choose]=useState(prefs.theme);
  const [period,setPeriod]=useState<Period>(props.initial||'month');
  const [step,setStep]=useState(0), [phase,mask]=useState('');
  const [message,say]=useState(''), [saving,save]=useState(false);
  const timer=useRef(0),busy=useRef(false),revision=useRef(0);
  const dialog=useModal();
  const data=useHabits(props,prefs.goal,period);
  const {stats,tracks,peak,weekdays,weekends}=data;
  const favorite=tracks[0];
  const title=stats.to.slice(0,4)+(period==='month'?' · '+Number(stats.to.slice(5,7))+' 月音乐报告':' 年度音乐宇宙');
  useEffect(()=>()=>{clearTimeout(timer.current);revision.current++;},[]);
  function go(next:number,nextPeriod=period){
    if(next<0||next>=6||phase||busy.current)return;
    function swap(){
      revision.current++;
      setPeriod(nextPeriod);setStep(next);say('');
      dialog.current?.focus({preventScroll:true});
    }
    if(reduced()){swap();return;}
    mask('cover');
    timer.current=window.setTimeout(()=>{
      swap();mask('reveal');
      timer.current=window.setTimeout(()=>mask(''),220);
    },205);
  }
  async function play(row:typeof favorite){
    if(!row.track)return;
    const id=++revision.current;
    try{await props.onPlay(row.track);if(id===revision.current)say('已点播 · '+row.title);}
    catch{if(id===revision.current)say('暂时无法播放这首歌');}
  }
  async function exportImage(){
    if(busy.current)return;
    busy.current=true;save(true);
    try{
      const url=poster(data,theme,title,prefs.signature);
      const bridge=window.yzqxy?.companion;
      if(bridge){
        const saved=await bridge.invoke({operation:'saveImage',base64:url.split(',')[1]});
        say(saved?'已保存回忆卡':'已取消保存');
      }else{
        const link=document.createElement('a');link.href=url;link.download='Zenix-'+title+'.png';link.click();
        say('已请求下载回忆卡');
      }
    }catch{say('导出失败，请重试');}
    finally{busy.current=false;save(false);}
  }
  const keywords=[data.dominant,'偏好 · '+prefs.preferred,'循环 '+percent(data.repeat),'探索 '+percent(data.diversity)];
  return createPortal(<dialog data-ui-sound="off" ref={dialog} tabIndex={-1} className="hw-story" aria-label="沉浸式音乐总结" data-step={step} style={palette(theme)}
    onCancel={props.onClose} onKeyDown={e=>{
      e.stopPropagation();
      if(e.key==='Escape'){e.preventDefault();props.onClose();return;}
      if(e.target instanceof HTMLSelectElement)return;
      if(['ArrowLeft','ArrowRight',' '].includes(e.key)){
        if(e.key===' '&&e.target instanceof HTMLButtonElement&&e.target.matches(':focus-visible')&&!e.target.closest('.hw-tabs,.hw-segments'))return;
        e.preventDefault();go(step+(e.key==='ArrowLeft'?-1:1));
      }
    }}>
    <div className="hw-sky" aria-hidden><div/><i/><b/></div>
    <header>
      <div className="hw-segments">{chapters.map((c,i)=><button key={c} aria-label={c} aria-current={step===i?'step':undefined} data-done={step>i} onClick={()=>go(i)}><i/></button>)}</div>
      <div className="hw-tabs">
        <button aria-label="上一章" disabled={!step} onClick={()=>go(step-1)}><ChevronLeft/></button>
        {(['month','year'] as const).map(p=><button key={p} aria-pressed={period===p} onClick={()=>go(0,p)}>{p==='month'?'月度':'年度'}总结</button>)}
        <button aria-label="关闭总结" onClick={props.onClose}><X/></button>
      </div>
    </header>
    <div className="hw-stage" key={period+step} onClick={e=>{
      if(!(e.target as Element).closest('button,select,.hw-holo'))go(step+(e.clientX<innerWidth*.28?-1:1));
    }}>
      <article aria-live="polite">
        <small className="hw-kicker">ZENIX　/　0{step+1}　{chapters[step]}</small>
        {step===0&&<>
          <div className="hw-portal" aria-hidden>{Array.from({length:18},(_,i)=><i key={i} style={{transform:'rotate('+i*10+'deg)'}}/>)}</div>
          <h1>{title}</h1><p>{prefs.signature||data.subtitle}</p>
        </>}
        {step===1&&<>
          <h2>时光与陪伴</h2>
          {stats.seconds?<h1><Count n={Math.floor(stats.seconds/(stats.seconds>=3600?3600:stats.seconds>=60?60:1))}/>{stats.seconds>=3600?' 小时 '+Math.floor(stats.seconds%3600/60)+' 分':stats.seconds>=60?' 分钟':' 秒'}</h1>:<p>第一段旋律，等你开启</p>}
          <div className="hw-chips"><span><Count n={stats.plays}/> 次{data.estimated?'预估播放':'有效播放'}</span>{stats.activeDays>0&&<><span>{stats.activeDays} 天有音乐</span><span>最长连续 {data.longest} 天</span></>}</div>
          {peak&&<p>最久的一天 · {peak.date}　{duration(peak.seconds)}</p>}
        </>}
        {step===2&&<>
          <h2>24 小时听歌生物钟</h2><HourClock data={data}/>
          <div className="hw-chips">{slots.map((s,i)=><span key={s}>{s} {data.peakHour===null?'—':percent(data.shares[i])}</span>)}</div>
          {weekdays+weekends>0&&<><div className="hw-split"><i style={{width:percent(weekdays/(weekdays+weekends))}}/></div>
          <p>工作日 {duration(weekdays)}　周末 {duration(weekends)}</p></>}
          <p>每日 {prefs.goal} 分钟 · 活跃日达标率 {stats.activeDays?percent(data.goalRate):'待记录'}</p>
          <div className="hw-chips">{keywords.slice(1).map(k=><span key={k}>{k}</span>)}</div>
        </>}
        {step===3&&<>
          <h2>{period==='year'?'年度':'月度'}之歌</h2>
          <div className="hw-vinyl"><Album track={favorite?.track}/></div>
          <h2 title={favorite?.title}>{favorite?.title||'等待你的第一首歌'}</h2>
          {favorite&&<><p>{favorite.artist} · {favorite.plays} 次 · {duration(favorite.seconds)}</p>
          <button className="hw-main" disabled={!favorite.track} onClick={()=>void play(favorite)}><Play size={16}/>{favorite.track?'立即播放这首歌':'曲库中未找到原曲'}</button></>}
        </>}
        {step===4&&<>
          <h2>歌手星图 · TOP 5</h2>
          <div className="hw-ranks">{[stats.topArtists,tracks].map((rows,i)=><div key={i}>
            <strong>{i?'高频单曲':'最爱歌手'}</strong>
            {!rows.length&&<p>听歌后点亮榜单</p>}
            {rows.slice(0,5).map((row,j)=>{
              const song='track' in row?row:null;
              const content=<><i style={{width:percent(row.seconds/Math.max(1,rows[0].seconds)),animationDelay:j*75+'ms'}}/><b>0{j+1}</b><span>{'name' in row?row.name:row.title}</span>{song?.track&&<Play size={14}/>}</>;
              return song?<button key={j} title={song.track?song.title:'曲库中未找到原曲'} disabled={!song.track} onClick={()=>void play(song)}>{content}</button>:<div key={j}>{content}</div>;
            })}
          </div>)}</div>
        </>}
        {step===5&&<>
          <HoloMusicCard prefs={prefs} data={data} track={props.currentTrack}/>
          <div className="hw-chips">{keywords.slice(0,3).map(k=><span key={k}>{k}</span>)}</div>
          <div className="hw-finish"><select aria-label="回忆卡主题" value={theme} onChange={e=>{choose(e.target.value as Theme);say('');}}>{Object.entries(themes).map(([id,[label]])=><option key={id} value={id}>{label}</option>)}</select>
            <button onClick={()=>say(update({theme,enabled:{...prefs.enabled,'holo-card':true}})?'首页透明卡片已更新':'无法保存首页主题')}>设为首页透明卡片主题</button></div>
          <button className="hw-main" disabled={saving} onClick={()=>void exportImage()}><Download size={16}/>{saving?'正在导出…':'导出高清回忆卡 PNG'}</button>
        </>}
      </article>
    </div>
    <footer>
      <small role="status">{message||data.note}</small>
      <button className="hw-main" onClick={()=>go((step+1)%6)}>{step===5?<><RotateCcw size={17}/>重新回看</>:<>{step?'点击继续':'点击开启'}<ArrowRight size={18}/></>}</button>
    </footer>
    {phase&&<div aria-hidden className={'hw-mask '+phase}>{Array.from({length:144},(_,i)=><i key={i} style={{'--d':(i%16+Math.floor(i/16))*3+'ms'} as CSSProperties}/>)}</div>}
  </dialog>,document.body);
}
