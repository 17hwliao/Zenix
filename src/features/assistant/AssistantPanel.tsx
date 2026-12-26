import {useEffect, useMemo, useRef, useState} from 'react';
import type {PlayerState} from '../../core/types';
import ModelSettings from './remote/ModelSettings';
import {createNativeTransport} from './remote/transport';
import {getAssistantRuntime} from './remote/runtime';
import ZenbotSettings from './ZenbotSettings';
import {ASSISTANT_VOICE_PRESETS, readPreferredVoice, subscribePreferredVoice, voicePresetById, writePreferredVoice, type AssistantVoiceId} from './voicePresets';
import {speakReply} from './replyVoice';
import {isAndroid, isNativeMobile} from '../../mobile/native';
import {Hand, MessageCircle, MousePointer2, Move, Sparkles, Volume2} from 'lucide-react';

type Invoke = <T = unknown>(args: Record<string, unknown>) => Promise<T>;
const defaults = {locked: false, hidden: false, reduced: false};
const quickActions = [
  {id: 'play', label: '播放'},
  {id: 'pause', label: '暂停'},
  {id: 'next', label: '下一首'},
  {id: 'previous', label: '上一首'},
  {id: 'bookmark', label: '标记当前片段'},
  {id: 'tasks', label: '打开缓存任务'},
] as const;

export default function AssistantPanel({mobile, invoke}: {mobile: boolean; playback: PlayerState; invoke: Invoke; execute: (action: string, args: Record<string, unknown>) => Promise<unknown>}) {
  const transport = useMemo(() => createNativeTransport(mobile), [mobile]);
  const [settings, setSettings] = useState(() => {
    try {const saved = JSON.parse(localStorage.getItem('zenix.assistant.ui.v1') || '{}'); return {locked: saved.locked === true, hidden: saved.hidden === true, reduced: saved.reduced === true};}
    catch {return defaults;}
  });
  const [error, setError] = useState('');
  const [spoken, setSpoken] = useState(() => {
    try { return localStorage.getItem('zenix.assistant.spoken.v1') !== 'false'; }
    catch { return true; }
  });
  const [voiceId, setVoiceId] = useState<AssistantVoiceId>(() => readPreferredVoice());
  const previewAbort = useRef<AbortController | null>(null);
  const nativeMobile = mobile && isAndroid && isNativeMobile;
  useEffect(() => subscribePreferredVoice(setVoiceId), []);
  useEffect(() => {
    const syncSpoken = () => {
      try { setSpoken(localStorage.getItem('zenix.assistant.spoken.v1') !== 'false'); } catch {}
    };
    window.addEventListener('zenix-assistant-spoken-changed', syncSpoken);
    return () => {
      window.removeEventListener('zenix-assistant-spoken-changed', syncSpoken);
      previewAbort.current?.abort();
    };
  }, []);
  const toggleSpoken = (enabled: boolean) => {
    setSpoken(enabled);
    try { localStorage.setItem('zenix.assistant.spoken.v1', String(enabled)); } catch {}
    window.dispatchEvent(new Event('zenix-assistant-spoken-changed'));
    if (!enabled) {
      previewAbort.current?.abort();
      if (nativeMobile) void invoke({operation: 'assistant', action: 'speechSilence'}).catch(() => {});
      else if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
    }
  };
  const selectVoice = (id: AssistantVoiceId) => {
    writePreferredVoice(id);
    setVoiceId(id);
    const preset = voicePresetById(id);
    previewAbort.current?.abort();
    const controller = new AbortController();
    previewAbort.current = controller;
    if (nativeMobile) {
      void invoke({operation: 'assistant', action: 'speechSpeak', text: preset.preview, voice: id}).catch(() => {});
    } else {
      void speakReply(preset.preview, invoke, controller.signal, {online: !mobile, voice: id}).catch(() => {});
    }
  };
  const change = (key: keyof typeof defaults, value: boolean) => {
    const next = {...settings, [key]: value};
    try {localStorage.setItem('zenix.assistant.ui.v1', JSON.stringify(next)); setSettings(next); window.dispatchEvent(new Event('zenix-assistant-ui'));}
    catch {setError('助手设置未能保存');}
  };
  return <div className="zenix-assistant-panel">
    <ZenbotSettings mobile={mobile} invoke={invoke}/>
    <section className="zenix-interaction-settings"><header className="zenix-design-heading"><div><span className="zenix-design-eyebrow">相处方式</span><h3>一点互动，一点回应</h3></div><Sparkles size={19}/></header>
      <div className="zenix-interaction-guide">{(mobile ? ([[MousePointer2, '轻触', '打开对话'], [Move, '拖动', '放到顺手的位置']] as const) : ([[MousePointer2, '点击人物', '展开或收起会话'], [Hand, '悬停陪伴', '自动停下漫步等你'], [Move, '拎起 / 松手', '即时拖动与自然贴底']] as const)).map(([Icon, title, description]) => <div key={title}><Icon size={18}/><strong>{title}</strong><span>{description}</span></div>)}</div>
      <div className="assistant-controls">{([['locked', '锁定位置'], ['hidden', '隐藏形象'], ['reduced', '减少动效']] as const).map(([key, label]) => <label className="zenix-setting-toggle" key={key}><span>{label}</span><input type="checkbox" role="switch" checked={settings[key]} onChange={event => change(key, event.target.checked)}/></label>)}
      <label className="zenix-setting-toggle"><span>语音回复</span><input type="checkbox" role="switch" checked={spoken} onChange={event => toggleSpoken(event.target.checked)}/></label></div>
      <div className="zenix-voice-settings" role="group" aria-label="播报音色选择">
        <div className="zenix-voice-head"><Volume2 size={15} aria-hidden="true"/><span>播报音色</span><small>点击切换并试听</small></div>
        <div className="zenix-voice-chips">{ASSISTANT_VOICE_PRESETS.map(item => (
          <button key={item.id} type="button" data-selected={voiceId === item.id || undefined} aria-pressed={voiceId === item.id} onClick={() => selectVoice(item.id)}>
            <strong>{item.name}</strong><span>{item.tag}</span>
          </button>
        ))}</div>
      </div>
      <div className="zenix-interaction-actions">{!mobile && <button className="zenix-design-primary" onClick={() => change('hidden', !settings.hidden)}>{settings.hidden ? '显示应用内人物' : '隐藏应用内人物'}</button>}
      <button onClick={() => window.dispatchEvent(new Event('zenix-assistant-conversation'))}><MessageCircle size={15}/>打开对话与语音</button></div>
      <div className="assistant-shortcuts">{quickActions.map(action => <button key={action.id} onClick={() => {window.dispatchEvent(new Event('zenix-assistant-conversation')); window.dispatchEvent(new CustomEvent('zenix-assistant-input', {detail: {text: action.label}}));}}>{action.label}</button>)}</div>
      <p className="zenix-setting-hint">人物只在 Zenix 窗口内活动。拖动改变位置，大小仅通过上方尺寸控件调整。</p>
    </section>
    <ModelSettings focusTarget transport={transport} mobile={mobile} onConfigurationChanged={() => getAssistantRuntime(mobile).session.configurationChanged()}/>
    {error && <p role="alert">{error}</p>}
  </div>;
}
