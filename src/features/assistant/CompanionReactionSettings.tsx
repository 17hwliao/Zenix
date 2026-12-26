import {useState} from 'react';
import {readReactionSettings,reactionSettingsKey} from './companion-reactions';
export default function CompanionReactionSettings(){
  const [value,setValue]=useState(readReactionSettings),[error,setError]=useState('');
  const save=(patch:Partial<typeof value>)=>{try{const next={...readReactionSettings(),...patch};localStorage.setItem(reactionSettingsKey,JSON.stringify(next));setValue(next);setError('');window.dispatchEvent(new Event('zenix-companion-configured'));}catch{setError('互动设置未保存，请重试');}};
  return <fieldset className="zenix-companion-reactions"><legend>人物互动与模型表现</legend>
    <label><input type="checkbox" checked={value.mouse} onChange={e=>save({mouse:e.target.checked})}/>鼠标互动：悬停张望、点击回应、右键招手</label>
    <label><input type="checkbox" checked={value.model} onChange={e=>save({model:e.target.checked})}/>允许模型回复触发表情和动作</label>
    <label>单次动作时长<input aria-label="人物动作时长" type="range" min="1000" max="6000" step="100" value={value.duration} onChange={e=>save({duration:Number(e.target.value)})}/><output>{(value.duration/1000).toFixed(1)} 秒</output></label>
    <p>模型可在回复末尾返回 [[zenbot:happy:wave]]。仅支持面板中的表情与动作，标记不显示为正文，不执行音乐操作。拖动与落地优先；动作到时自动结束。</p>{error&&<p role="alert">{error}</p>}
  </fieldset>;
}
