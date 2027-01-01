import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Check,Download,FlipHorizontal2,RotateCcw,Upload,X} from 'lucide-react';
import {useModal} from './storage';
import {compressAsset,controls,defaults,fields,options,resolveCard,type Caption,type Choice,type MusicContext,type PrismConfig,type Slider} from './prismCardTypes';
import {exportPrism,saveCard} from './prismCardStorage';
import PrismFlashCard from './PrismFlashCard';
import './PrismCardWorkshopModal.css';

type Props=MusicContext & {initial:PrismConfig;close:()=>void;enable:()=>boolean};
const composition=(Object.keys(controls) as Slider[]).filter(k=>/^(subject|bg)/.test(k));
export default function PrismCardWorkshopModal({initial,close,enable,...music}:Props){
  const dialog=useModal();
  const [draft,set]=useState(initial);
  const [back,flip]=useState(false);
  const [view,reset]=useState(0);
  const [message,say]=useState('');
  const [busy,pending]=useState(false);
  const task=useRef<AbortController|null>(null);
  useEffect(()=>()=>task.current?.abort(),[]);
  const patch=(p:Partial<PrismConfig>)=>{set(old=>({...old,...p}));say('');};
  const card=resolveCard(draft,music);
  async function run(work:(signal:AbortSignal)=>Promise<string>){
    if(task.current)return;
    const job=task.current=new AbortController();
    pending(true);say('处理中…');
    try{
      const text=await work(job.signal);
      if(!job.signal.aborted)say(text);
    }catch(e){
      if(!job.signal.aborted)say(e instanceof Error&&!(e instanceof DOMException)?e.message:'操作失败，请检查图片后重试');
    }finally{
      task.current=null;
      if(!job.signal.aborted)pending(false);
    }
  }
  function apply(){
    if(task.current)return;
    try{
      saveCard(draft,music.prefs.theme);
      if(!enable()){say('闪卡已保存，首页开关未能写入，请检查本地空间');return;}
      close();
    }catch(e){say(e instanceof Error?e.message:'保存失败，请重试');}
  }
  function choices(key:Choice,label:string){
    const asset=key==='subjectSource'?'subjectImage':key==='bgSource'?'bgImage':null;
    return <div className="pw-group" role="group" aria-label={label} data-group={key}>
      <b>{label}</b>
      {Object.entries(options[key]).map(([value,name])=><button key={value} type="button" data-choice={value}
        aria-pressed={draft[key]===value&&(!asset||!draft[asset])} disabled={busy&&!!asset}
        onClick={()=>patch({[key]:value,...(asset?{[asset]:''}:{})})}>{name}</button>)}
    </div>;
  }
  function slider(k:Slider){
    const [label,min,max,step]=controls[k],scale=k.endsWith('Scale');
    const unit=k.endsWith('Blur')||k==='subjectDepth'?'px':'%';
    return <label key={k} className="pw-slider">
      {label}<input type="range" aria-label={label} min={min} max={max} step={step} value={draft[k]} onChange={e=>patch({[k]:e.target.valueAsNumber})}/>
      <output>{Math.round(draft[k]*(scale?100:1))}{unit}</output>
    </label>;
  }
  function upload(k:'subjectImage'|'bgImage',label:string){
    return <div className="pw-upload">
      <input type="file" hidden accept="image/*" data-upload={k} onChange={e=>{
        const file=e.target.files?.[0];e.target.value='';
        if(file)void run(async signal=>{
          const value=await compressAsset(file,k==='subjectImage');
          if(!signal.aborted)patch({[k]:value});
          return label+'已载入';
        });
      }}/>
      <button type="button" data-variant="secondary" disabled={busy} onClick={e=>(e.currentTarget.previousElementSibling as HTMLInputElement).click()}>
        {draft[k]?<img alt="" src={draft[k]}/>:<Upload size={15}/>}上传{label}
      </button>
      <button type="button" data-variant="danger" disabled={!draft[k]||busy} aria-label={'清除'+label} onClick={()=>patch({[k]:''})}>清除</button>
    </div>;
  }
  return createPortal(<dialog className="pw-dialog" ref={dialog} aria-label="闪卡定制工坊" data-ui-sound="off" onCancel={close}>
    <header><strong>闪卡定制工坊</strong><button type="button" data-variant="icon" aria-label="关闭工坊" onClick={close}><X size={18}/></button></header>
    <div className="pw-stage">
      <div className="pw-display"><PrismFlashCard context="workshop" card={card} resetKey={view} flipped={back} onFlipChange={flip}/></div>
      <div className="pw-actions">
        <button type="button" data-action="flip-card" aria-pressed={back} onClick={()=>flip(!back)}><FlipHorizontal2 size={15}/>{back?'看正面':'看背面'}</button>
        <button type="button" data-variant="ghost" onClick={()=>{flip(false);reset(v=>v+1);}}><RotateCcw size={15}/>重置视角</button>
        <button type="button" data-action="export-card" disabled={busy} aria-label="导出高清闪卡 PNG" onClick={()=>void run(signal=>exportPrism(card,back,signal))}><Download size={15}/>导出 PNG</button>
        <button type="button" data-action="apply-card" data-variant="primary" disabled={busy} onClick={apply}><Check size={15}/>应用到首页</button>
      </div>
      <small role="status">{message||'卡面内拖动可 360° 自由旋转 · 双击复位'}</small>
    </div>
    <div className="pw-panel">
      <section><h3>图层素材</h3>
        {upload('subjectImage','前景主体')}{choices('subjectSource','主体来源')}
        {upload('bgImage','背景图')}{choices('bgSource','背景来源')}
        <button type="button" disabled={busy||!music.track} onClick={()=>patch({subjectImage:'',bgImage:'',subjectSource:'current',bgSource:'current'})}>使用当前歌曲封面</button>
      </section>
      <section><h3>构图与 3D 景深</h3>{composition.map(slider)}
        <button type="button" onClick={()=>patch(Object.fromEntries(composition.map(k=>[k,defaults[k]])))}>复位构图</button>
      </section>
      <section><h3>工艺与特效</h3>{choices('finish','表面工艺')}{choices('effect','氛围特效')}
        {slider('foilIntensity')}{slider('holoDepth')}{slider('diffraction')}
      </section>
      <section><h3>典藏装帧</h3>{choices('border','边框')}{choices('theme','主题光色')}{choices('backStyle','卡背')}{choices('cardAspect','卡面比例')}</section>
      <section><h3>卡面文字</h3>
        <label className="pw-bind"><input type="checkbox" role="switch" checked={draft.bindMusicPersona} onChange={e=>patch({bindMusicPersona:e.target.checked})}/>跟随音乐人格与统计</label>
        {(Object.keys(fields) as Caption[]).map(k=><label className="pw-text" key={k}>{fields[k]}
          <input type="text" data-caption={k} maxLength={42} placeholder="留空隐藏" disabled={draft.bindMusicPersona&&k!=='edition'} value={card[k]} onChange={e=>patch({[k]:e.target.value})}/>
        </label>)}
      </section>
    </div>
  </dialog>,document.body);
}
