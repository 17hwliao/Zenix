import {installAppearance,readAppearance,saveAppearance,defaults,appearanceKey} from './appearance.js';

document.documentElement.classList.add('zenix-native-appearance');
const soundKey = 'zenix.ui-sounds.v1';
const soundDefaults = {enabled: true, hover: true, volume: .45, enter: 1, cancel: 1, slide: 1};
const readSounds = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(soundKey) || '{}');
    return {
      enabled: saved.enabled !== false,
      hover: saved.hover !== false,
      volume: Number.isFinite(Number(saved.volume)) ? Math.max(0, Math.min(1, Number(saved.volume))) : soundDefaults.volume,
      enter: 1,
      cancel: 1,
      slide: 1,
    };
  } catch { return {...soundDefaults}; }
};
const saveSounds = value => {
  localStorage.setItem(soundKey, JSON.stringify(value));
  window.dispatchEvent(new Event('zenix:sounds-changed'));
};
let context, voice, dispose, lastHover = -Infinity, refreshControls = () => {};
const silence = () => {try {voice?.stop();} catch {} voice = undefined;};
// Auxiliary windows have no React player. A bounded Web Audio tick supplies
// optional feedback without a second media player or a remote resource.
const playCue = (config, frequency = 1240, intensity = 1) => {
  if (document.hidden || !config.enabled || !config.volume) return;
  context ??= new AudioContext({latencyHint:'interactive'});void context.resume().catch(()=>{});silence();
  const oscillator = context.createOscillator(), gain = context.createGain(), now = context.currentTime;
  oscillator.type = 'sine';
  oscillator.frequency.setValueAtTime(frequency, now);
  oscillator.frequency.exponentialRampToValueAtTime(frequency * .695, now + .012);
  gain.gain.setValueAtTime(0, now);
  gain.gain.linearRampToValueAtTime(config.volume * intensity * .22, now + .0004);
  gain.gain.exponentialRampToValueAtTime(.0001, now + .014);
  gain.gain.linearRampToValueAtTime(0, now + .018);
  oscillator.connect(gain);gain.connect(context.destination);voice=oscillator;
  oscillator.onended=()=>{oscillator.disconnect();gain.disconnect();if(voice===oscillator)voice=undefined;};
  oscillator.start(now);oscillator.stop(now+.018);
};
const soundControl = event => {
  if (!(event.target instanceof Element)) return;
  const control = event.target.closest('button,summary,select,input[type=checkbox],input[type=radio]');
  if (!control || control.matches(':disabled,[aria-disabled=true],#voice') || control.closest('[data-ui-sound=off]')) return;
  return control;
};
const click = event => {
  const button = soundControl(event);
  if (!button || event.defaultPrevented) return;
  try {
    const cancel = /关闭|取消|返回|收起/.test(button.getAttribute('aria-label')||button.textContent||'');
    playCue(readSounds(),cancel ? 920 : 1240);
  } catch { /* Optional feedback cannot prevent the action. */ }
};
const hover = event => {
  if (event.pointerType==='touch' || event.buttons) return;
  const control = soundControl(event);
  if (!control || event.relatedTarget instanceof Node && control.contains(event.relatedTarget)) return;
  const config = readSounds(), now = performance.now();
  if (!config.hover || now-lastHover<140) return;
  lastHover = now;
  try {playCue(config,1240,.32);} catch { /* Optional feedback cannot prevent the action. */ }
};
const storage = event => {
  if (event.key === soundKey || event.key === null) silence();
  if (event.key === appearanceKey || event.key === soundKey || event.key === null) refreshControls();
};
const start = () => {
  if (dispose) return;
  dispose = installAppearance(document);
  document.addEventListener('click',click);document.addEventListener('pointerover',hover);window.addEventListener('storage',storage);
  refreshControls();
};
const stop = () => {
  dispose?.();dispose = undefined;
  document.removeEventListener('click',click);document.removeEventListener('pointerover',hover);window.removeEventListener('storage',storage);silence();
  const previous = context;context = undefined;
  if(previous)void previous.close().catch(()=>{});
};
start();
window.addEventListener('pagehide',stop);
window.addEventListener('pageshow',event=>{if(event.persisted)start();});

// Remote browser clients own their preferences. They can adjust them without
// gaining any new desktop or library permission.
if (location.protocol === 'http:' || location.protocol === 'https:') {
  const open = document.createElement('button');open.textContent='外观';open.className='zx-native-style-open';open.type='button';open.setAttribute('aria-label','调整界面外观');
  const dialog=document.createElement('dialog');dialog.className='zx-native-style-dialog';
  dialog.setAttribute('aria-labelledby','zx-native-style-title');dialog.setAttribute('aria-describedby','zx-native-style-description');
  dialog.innerHTML='<form method="dialog"><div><small>个性化设置</small><h2 id="zx-native-style-title">界面外观</h2></div><button type="submit" aria-label="关闭外观设置">关闭</button></form><p id="zx-native-style-description">选择适合你的配色与整体风格，并应用到当前浏览器界面。</p><label>明暗模式<select data-appearance-key="mode"><option value="dark">黑色</option><option value="light">浅色</option><option value="system">跟随系统</option></select></label><label>外观风格<select data-appearance-key="style"><option value="default">经典</option><option value="glass">玻璃</option><option value="neon">霓虹</option><option value="paper">纸质</option><option value="sharp">锐利</option></select></label><label>强调色<select data-appearance-key="accent"><option value="cyan">冰青</option><option value="red">绯红</option><option value="orange">暖橙</option><option value="blue">深海蓝</option><option value="purple">极光紫</option><option value="green">苔针绿</option></select></label><label>页面切换动效<input data-appearance-key="motion" type="checkbox"></label><div class="zx-native-sound-settings"><h3>界面音效</h3><p>按钮、触摸和键盘操作的轻声反馈，不改变音乐音量。</p><label>开启界面音效<input data-sound-key="enabled" type="checkbox"></label><label>鼠标悬停音效<input data-sound-key="hover" type="checkbox"></label><div data-sound-volume><label>音量<input aria-label="界面音效音量" data-sound-key="volume" type="range" min="0" max="1" step="0.05"><output></output></label><button data-ui-sound="off" data-sound-preview type="button">试听按键音效</button></div></div><p class="zx-native-style-error" role="alert"></p><button class="zx-native-style-reset" type="button">恢复默认外观</button>';
  document.body.append(open,dialog);
  const alert=dialog.querySelector('[role=alert]');
  const refreshAppearance=()=>{const {value,error}=readAppearance();for(const control of dialog.querySelectorAll('[data-appearance-key]')){const key=control.dataset.appearanceKey;if(control.type==='checkbox')control.checked=Boolean(value[key]);else control.value=value[key];}return error;};
  const refreshSounds=()=>{const settings=readSounds();for(const control of dialog.querySelectorAll('[data-sound-key]')){const key=control.dataset.soundKey;if(control.type==='checkbox')control.checked=Boolean(settings[key]);else control.value=settings[key];}dialog.querySelector('[data-sound-volume]').hidden=!settings.enabled;for(const control of dialog.querySelectorAll('[data-sound-key]:not([data-sound-key=enabled])'))control.disabled=!settings.enabled;dialog.querySelector('[data-sound-key=volume]').nextElementSibling.textContent=Math.round(settings.volume*100)+'%';};
  const refresh=()=>{const error=refreshAppearance();refreshSounds();alert.textContent=error;};
  refreshControls=()=>{if(dialog.open)refresh();};
  const playPreview=()=>{
    const settings=readSounds();if(!settings.enabled||!settings.volume)return;
    try{playCue(settings);}catch{}
  };
  open.addEventListener('click',()=>{refresh();dialog.showModal();});
  dialog.addEventListener('close',()=>open.focus());
  dialog.addEventListener('change',event=>{const control=event.target;if(control.dataset.appearanceKey){try{saveAppearance({...readAppearance().value,[control.dataset.appearanceKey]:control.type==='checkbox'?control.checked:control.value});alert.textContent='';refresh();}catch{alert.textContent='外观未能保存，请重试。';}}else if(control.dataset.soundKey){try{const key=control.dataset.soundKey,value=key==='volume'?Number(control.value):control.checked;saveSounds({...readSounds(),[key]:value});alert.textContent='';refreshSounds();}catch{alert.textContent='音效设置未能保存，请重试。';}}});
  dialog.querySelector('[data-sound-preview]').addEventListener('click',playPreview);
  dialog.querySelector('.zx-native-style-reset').addEventListener('click',()=>{try{saveAppearance({...defaults},{reset:true});alert.textContent='';refresh();}catch{alert.textContent='外观未能保存，请重试。';}});
}
