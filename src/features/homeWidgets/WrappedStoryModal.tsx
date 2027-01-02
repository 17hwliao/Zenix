import {useEffect,useRef,useState,type CSSProperties} from 'react';
import {createPortal} from 'react-dom';
import {ArrowRight,ChevronLeft,Download,Play,RotateCcw,X} from 'lucide-react';
import {duration,type Habits} from './habitsAnalytics';
import {palette,useHabits,useModal,usePreferences} from './storage';
import {themes,slots,type Theme,type ListeningProps,type Period} from './types';
import HoloMusicCard,{Album,HourClock} from './HoloMusicCard';
import './WrappedStoryModal.css';

const monthChapters=['本月概览','本月听歌时长','24h 听歌分布','本月单曲循环','本月常听榜单','本月听歌名片'];
const yearChapters=['年度序幕','年度时光纪','四季声景钟','年度宿命单曲','年度挚爱星图','年度音乐人格'];
const percent=(ratio:number)=>Math.round(ratio*100)+'%';
const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches||document.documentElement.dataset.uiMotion==='reduced';

function reportSchedule(period:Period,now=new Date()){
  const year=now.getFullYear(),month=now.getMonth(),day=now.getDate();
  if(period==='year'){
    const release=new Date(year,11,20);
    const today=new Date(year,month,day);
    const daysLeft=Math.max(0,Math.ceil((release.getTime()-today.getTime())/86400000));
    const settled=daysLeft===0;
    return {
      settled,
      daysLeft,
      badge:settled?`${year} 年度典藏 · 正式解封`:`未封存预演 · 距 12 月 20 日正式发布还剩 ${daysLeft} 天`,
      stamp:settled?'年度典藏版':'年度抢先预演',
      cta:settled?'启封年度听歌报告':'抢先预演今年足迹',
      footnote:settled?`${year} 年度听歌报告已正式封存`:`未到年末正式解封期（12 月 20 日），当前展示实时足迹预演`,
    };
  }
  const daysInMonth=new Date(year,month+1,0).getDate();
  const daysLeft=Math.max(0,daysInMonth-day);
  const settled=daysLeft<=2;
  return {
    settled,
    daysLeft,
    badge:settled?`${month+1} 月报告 · 已完成结算`:`本月实时统计中 · ${daysLeft} 天后月底归档`,
    stamp:settled?'月度归档版':'月度实时简报',
    cta:settled?'翻开本月音乐简报':'查看本月实时简报',
    footnote:settled?`${year} 年 ${month+1} 月听歌简报已结算`:`本月仍在统计中（月末自动归档），数据随听歌实时更新`,
  };
}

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

function poster(data:Habits,theme:Theme,title:string,signature:string,period:Period,stamp:string){
  const canvas=document.createElement('canvas');
  canvas.width=1080;canvas.height=1920;
  const ctx=canvas.getContext('2d')!;
  const [,a,b,c]=themes[theme];
  ctx.textAlign='center';

  if(period==='year'){
    // Flagship NetEase-inspired gilded theater annual poster
    const bg=ctx.createLinearGradient(0,0,1080,1920);
    bg.addColorStop(0,'#090612');bg.addColorStop(.5,'#190b1d');bg.addColorStop(1,'#0b0816');
    ctx.fillStyle=bg;ctx.fillRect(0,0,1080,1920);
    for(const [x,y,r,tint] of [[160,360,820,'#d9384e88'],[920,760,780,'#f4c57a66'],[540,1580,860,b+'55']] as const){
      const glow=ctx.createRadialGradient(x,y,1,x,y,r);
      glow.addColorStop(0,tint);glow.addColorStop(1,'#00000000');
      ctx.fillStyle=glow;ctx.fillRect(0,0,1080,1920);
    }
    for(let i=0;i<320;i++){
      ctx.fillStyle=i%5===0?'#f7d794cc':i%3===0?'#ff8ea388':'#ffffff4d';
      const s=i%7===0?3.5:i%3+1;
      ctx.fillRect((i*139)%1080,(i*i*23)%1920,s,s);
    }
    const gold=ctx.createLinearGradient(80,220,980,1680);
    gold.addColorStop(0,'#fbe2a8');gold.addColorStop(.45,'#e7a55c');gold.addColorStop(.75,'#ff7f8f');gold.addColorStop(1,'#f8d994');
    ctx.lineWidth=3.5;ctx.strokeStyle=gold;ctx.fillStyle='#ffffff0c';
    ctx.beginPath();ctx.roundRect(64,230,952,1450,58);ctx.fill();ctx.stroke();
    ctx.lineWidth=1.2;ctx.strokeStyle='#f8d99455';
    ctx.beginPath();ctx.roundRect(84,250,912,1410,44);ctx.stroke();
    // Astrolabe emblem
    ctx.lineWidth=2;ctx.strokeStyle=gold;
    for(let i=0;i<24;i++){
      ctx.beginPath();ctx.ellipse(540,640,305,120,i*Math.PI/24,0,Math.PI*2);ctx.stroke();
    }
    ctx.beginPath();ctx.arc(540,640,140,0,Math.PI*2);ctx.strokeStyle='#fbe2a888';ctx.stroke();
    ctx.shadowColor='#0d0514b0';ctx.shadowBlur=16;
    const draw=(text:string,y:number,size:number,color='#fff8ee')=>{
      ctx.font='bold '+size+'px serif';ctx.fillStyle=color;ctx.fillText(text,540,y,830);
    };
    draw('✦  Z E N I X   A N N U A L   /   '+title+'  ✦',158,34,'#f8d994');
    draw(stamp,298,28,'#ff9aa8');
    draw(data.name,1065,84,'#fff7e8');
    draw(data.subtitle,1148,38,'#f3d5a5');
    draw(duration(data.stats.seconds)+'  ·  '+data.stats.uniqueTracks+' 首',1296,54,'#fbe2a8');
    draw(data.dominant+'   /   最长连续 '+data.longest+' 天',1388,36,'#ffffffd8');
    draw('「 '+(signature||data.tracks[0]?.title||'下一首，与你相遇')+' 」',1522,42,'#ffcfd7');
    draw(data.note||data.stats.from+' — '+data.stats.to,1738,28,'#ffffffaa');
    draw('Z E N I X   ✦   年度音乐盛典 · '+themes[theme][0],1824,30,'#f8d994');
    return canvas.toDataURL('image/png');
  }

  // Restrained, clean editorial monthly bulletin poster
  ctx.fillStyle='#101722';ctx.fillRect(0,0,1080,1920);
  const softGlow=ctx.createRadialGradient(540,420,20,540,420,760);
  softGlow.addColorStop(0,'#26385288');softGlow.addColorStop(1,'#10172200');
  ctx.fillStyle=softGlow;ctx.fillRect(0,0,1080,1920);
  ctx.strokeStyle='#ffffff1c';ctx.lineWidth=2;ctx.fillStyle='#ffffff08';
  ctx.beginPath();ctx.roundRect(76,240,928,1420,36);ctx.fill();ctx.stroke();
  for(let r=90;r<=260;r+=56){
    ctx.beginPath();ctx.arc(540,620,r,0,Math.PI*2);
    ctx.strokeStyle=r===202?a+'88':'#ffffff22';ctx.lineWidth=2;ctx.stroke();
  }
  ctx.beginPath();ctx.moveTo(148,960);ctx.lineTo(932,960);ctx.strokeStyle='#ffffff1f';ctx.stroke();
  ctx.beginPath();ctx.moveTo(148,1440);ctx.lineTo(932,1440);ctx.stroke();
  const draw=(text:string,y:number,size:number,color='#e8f0fa')=>{
    ctx.font='600 '+size+'px sans-serif';ctx.fillStyle=color;ctx.fillText(text,540,y,820);
  };
  draw('ZENIX MONTHLY  /  '+title,168,36,'#8fbdf5');
  draw(stamp,304,28,'#9cb2cc');
  draw(data.name,1065,72,'#f4f8ff');
  draw(data.subtitle,1142,34,'#b7c7db');
  draw(duration(data.stats.seconds)+'  ·  '+data.stats.uniqueTracks+' 首',1285,48,'#8fbdf5');
  draw(data.dominant+'  ·  最长连续 '+data.longest+' 天',1368,34,'#cbd7e6');
  draw(signature||data.tracks[0]?.title||'记录这个月的声音轨迹',1540,38,'#dce6f2');
  draw(data.note||data.stats.from+' — '+data.stats.to,1738,28,'#8fa3bd');
  draw('ZENIX  ·  月度听歌简报  ·  '+themes[theme][0],1818,28,'#8fbdf5');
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
  const isYear=period==='year';
  const chapters=isYear?yearChapters:monthChapters;
  const schedule=reportSchedule(period);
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
    const toYear=nextPeriod==='year';
    mask('cover');
    timer.current=window.setTimeout(()=>{
      swap();mask('reveal');
      timer.current=window.setTimeout(()=>mask(''),toYear?220:160);
    },toYear?205:140);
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
      const url=poster(data,theme,title,prefs.signature,period,schedule.stamp);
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
  return createPortal(<dialog data-ui-sound="off" ref={dialog} tabIndex={-1} className="hw-story" aria-label="沉浸式音乐总结" data-period={period} data-settled={String(schedule.settled)} data-step={step} style={palette(theme)}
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
        <small className="hw-kicker">{isYear?'✦ ANNUAL GALA':'MONTHLY LOG'}　/　0{step+1}　{chapters[step]}</small>
        {step===0&&<>
          <span className={'hw-seal '+(schedule.settled?'is-settled':'is-preview')}>{schedule.badge}</span>
          <div className="hw-portal" aria-hidden>{Array.from({length:isYear?18:6},(_,i)=><i key={i} style={{transform:'rotate('+i*(isYear?10:30)+'deg)'}}/>)}</div>
          <h1>{title}</h1><p>{prefs.signature||data.subtitle}</p>
        </>}
        {step===1&&<>
          <h2>{isYear?'这一年，旋律陪你走过':'本月听歌时长'}</h2>
          {stats.seconds?<h1><Count n={Math.floor(stats.seconds/(stats.seconds>=3600?3600:stats.seconds>=60?60:1))}/>{stats.seconds>=3600?' 小时 '+Math.floor(stats.seconds%3600/60)+' 分':stats.seconds>=60?' 分钟':' 秒'}</h1>:<p>第一段旋律，等你开启</p>}
          <div className="hw-chips"><span><Count n={stats.plays}/> 次{data.estimated?'预估播放':'有效播放'}</span>{stats.activeDays>0&&<><span>{stats.activeDays} 天有音乐</span><span>最长连续 {data.longest} 天</span></>}</div>
          {peak&&<p>最久的一天 · {peak.date}　{duration(peak.seconds)}</p>}
        </>}
        {step===2&&<>
          <h2>{isYear?'四季昼夜 · 24 小时声景钟':'24 小时听歌分布'}</h2><HourClock data={data}/>
          <div className="hw-chips">{slots.map((s,i)=><span key={s}>{s} {data.peakHour===null?'—':percent(data.shares[i])}</span>)}</div>
          {weekdays+weekends>0&&<><div className="hw-split"><i style={{width:percent(weekdays/(weekdays+weekends))}}/></div>
          <p>工作日 {duration(weekdays)}　周末 {duration(weekends)}</p></>}
          <p>每日 {prefs.goal} 分钟 · 活跃日达标率 {stats.activeDays?percent(data.goalRate):'待记录'}</p>
          <div className="hw-chips">{keywords.slice(1).map(k=><span key={k}>{k}</span>)}</div>
        </>}
        {step===3&&<>
          <h2>{isYear?'年度宿命单曲':'本月单曲循环'}</h2>
          <div className="hw-vinyl"><Album track={favorite?.track}/></div>
          <h2 title={favorite?.title}>{favorite?.title||'等待你的第一首歌'}</h2>
          {favorite&&<><p>{favorite.artist} · {favorite.plays} 次 · {duration(favorite.seconds)}</p>
          <button className="hw-main" disabled={!favorite.track} onClick={()=>void play(favorite)}><Play size={16}/>{favorite.track?'立即播放这首歌':'曲库中未找到原曲'}</button></>}
        </>}
        {step===4&&<>
          <h2>{isYear?'年度挚爱星图 · TOP 5':'本月常听榜单 · TOP 5'}</h2>
          <div className="hw-ranks">{[stats.topArtists,tracks].map((rows,i)=><div key={i}>
            <strong>{i?'高频单曲':'最爱歌手'}</strong>
            {!rows.length&&<p>听歌后点亮榜单</p>}
            {rows.slice(0,5).map((row,j)=>{
              const song='track' in row?row:null;
              const content=<><i style={{width:percent(row.seconds/Math.max(1,rows[0].seconds)),animationDelay:j*(isYear?85:45)+'ms'}}/><b>0{j+1}</b><span>{'name' in row?row.name:row.title}</span>{song?.track&&<Play size={14}/>}</>;
              return song?<button key={j} title={song.track?song.title:'曲库中未找到原曲'} disabled={!song.track} onClick={()=>void play(song)}>{content}</button>:<div key={j}>{content}</div>;
            })}
          </div>)}</div>
        </>}
        {step===5&&<>
          <HoloMusicCard prefs={prefs} data={data} track={props.currentTrack}/>
          <div className="hw-chips">{keywords.slice(0,3).map(k=><span key={k}>{k}</span>)}</div>
          <div className="hw-finish"><select aria-label="回忆卡主题" value={theme} onChange={e=>{choose(e.target.value as Theme);say('');}}>{Object.entries(themes).map(([id,[label]])=><option key={id} value={id}>{label}</option>)}</select>
            <button onClick={()=>say(update({theme,enabled:{...prefs.enabled,'holo-card':true}})?'首页透明卡片已更新':'无法保存首页主题')}>设为首页透明卡片主题</button></div>
          <button className="hw-main" disabled={saving} onClick={()=>void exportImage()}><Download size={16}/>{saving?'正在导出…':isYear?'导出年度典藏海报 PNG':'导出月度简报卡 PNG'}</button>
        </>}
      </article>
    </div>
    <footer>
      <small role="status">{message||(step===0?schedule.footnote:data.note)||schedule.footnote}</small>
      <button className="hw-main" onClick={()=>go((step+1)%6)}>{step===5?<><RotateCcw size={17}/>重新回看</>:<>{step?(isYear?'下一幕':'下一项'):schedule.cta}<ArrowRight size={18}/></>}</button>
    </footer>
    {phase&&<div aria-hidden className={'hw-mask '+phase+(isYear?' is-year':' is-month')}>{isYear
      ?Array.from({length:144},(_,i)=>{
        const cx=Math.abs((i%16)-7.5),cy=Math.abs(Math.floor(i/16)-4);
        return <i key={i} style={{'--d':Math.round((cx+cy)*5)+'ms'} as CSSProperties}/>;
      })
      :<span className="hw-wipe"/>}</div>}
  </dialog>,document.body);
}
