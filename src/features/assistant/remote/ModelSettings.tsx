import {useEffect, useId, useRef, useState, type FormEvent} from 'react';
import {Check, ExternalLink} from 'lucide-react';
import {MODEL_PROVIDER_PRESETS, matchModelProviderPreset, normalizeEndpointForMatch, openExternalHttpsUrl, type ModelProviderPreset} from './providerPresets';
import {consumePendingModelFocus} from './modelFocus';
import type {MaskedModelConfig, NativeTransport} from './contracts';
import './remoteAssistant.css';

type Props = {
  transport: NativeTransport;
  onConfigurationChanged?: () => void;
  mobile?: boolean;
  focusTarget?: boolean;
};

function KeyGuide({preset, mobile}: {preset: ModelProviderPreset; mobile: boolean}) {
  const [failed, setFailed] = useState(false);
  const open = async () => setFailed(!await openExternalHttpsUrl(preset.keyUrl, mobile));
  return <div className="remote-model-key-guide">
    <button type="button" data-provider-key-link={preset.id} aria-label={`前往${preset.name}获取 API Key`} onClick={() => void open()}>
      去获取 {preset.name} API Key <ExternalLink size={15} aria-hidden="true"/>
    </button>
    <p>{preset.keyGuide}</p>
    {failed && <p role="alert">未能打开浏览器，请复制网址访问 <span>{preset.keyUrl}</span></p>}
  </div>;
}

/** Only the native vault returns persisted configuration. API keys remain write-only here. */
export default function ModelSettings({transport, onConfigurationChanged, mobile = false, focusTarget = false}: Props) {
  const prefix = useId();
  const sectionRef = useRef<HTMLElement>(null);
  const [focusHighlight, setFocusHighlight] = useState(false);
  const [config, setConfig] = useState<MaskedModelConfig>();
  const [enabled, setEnabled] = useState(false);
  const [endpoint, setEndpoint] = useState('');
  const [model, setModel] = useState('');
  const [customSelected, setCustomSelected] = useState(false);
  const preset = customSelected ? undefined : matchModelProviderPreset(endpoint);
  const keyField = useRef<HTMLInputElement>(null);
  const [hasDraftKey, setHasDraftKey] = useState(false);
  const discardDraftKey = () => {
    if (keyField.current) keyField.current.value = '';
    setHasDraftKey(false);
  };
  const [replyStyle, setReplyStyle] = useState<'concise' | 'detailed'>('concise');
  const [persona, setPersona] = useState('');
  const [toolsEnabled, setToolsEnabled] = useState(true);
  const [streamMode, setStreamMode] = useState<'stream' | 'json'>('stream');
  const [clearKey, setClearKey] = useState(false);
  const [busy, setBusy] = useState<'read' | 'save' | 'test' | undefined>('read');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const epoch = useRef(0);
  const pending = useRef<AbortController | undefined>(undefined);
  const alive = useRef(false);
  const locked = useRef(false);

  const apply = (value: MaskedModelConfig) => {
    setConfig(value);
    setCustomSelected(false);
    discardDraftKey();
    setEndpoint(value.endpoint);
    setModel(value.model);
    setEnabled(value.enabled);
    setClearKey(false);
    setReplyStyle(value.replyStyle || 'concise');
    setPersona(value.persona || '');
    setToolsEnabled(value.toolsEnabled !== false);
    setStreamMode(value.streamMode || 'stream');
  };
  const showError = (reason: unknown, suppliedKey = '') => {
    const text = reason instanceof Error ? reason.message : '模型服务暂时不可用，请稍后重试。';
    setError(suppliedKey ? text.split(suppliedKey).join('[已隐藏]') : text);
  };
  const read = async () => {
    if (locked.current) return;
    locked.current = true;
    const token = ++epoch.current;
    setBusy('read');
    setError('');
    try {
      const value = await transport.read();
      if (alive.current && token === epoch.current) apply(value);
    } catch (reason) {
      if (alive.current && token === epoch.current) showError(reason);
    } finally {
      if (token === epoch.current) {
        locked.current = false;
        if (alive.current) setBusy(undefined);
      }
    }
  };
  useEffect(() => {
    alive.current = true;
    void read();
    return () => {
      alive.current = false;
      epoch.current++;
      locked.current = false;
      pending.current?.abort();
    };
  }, [transport]);

  useEffect(() => {
    if (!focusTarget) return;
    let timer: number | undefined;
    let settleTimer: number | undefined;
    const focusSection = () => {
      const scroll = () => sectionRef.current?.scrollIntoView({behavior: 'smooth', block: 'start'});
      requestAnimationFrame(() => {
        scroll();
        setFocusHighlight(true);
        window.clearTimeout(settleTimer);
        settleTimer = window.setTimeout(scroll, 220);
        window.clearTimeout(timer);
        timer = window.setTimeout(() => setFocusHighlight(false), 2400);
      });
    };
    if (consumePendingModelFocus()) focusSection();
    const onFocus = () => {
      consumePendingModelFocus();
      focusSection();
    };
    window.addEventListener('zenix-focus-model-settings', onFocus);
    return () => {
      window.removeEventListener('zenix-focus-model-settings', onFocus);
      window.clearTimeout(timer);
      window.clearTimeout(settleTimer);
    };
  }, [focusTarget]);

  const changeEndpoint = (next: string) => {
    const discard = hasDraftKey && endpoint.trim() !== next.trim();
    if (discard) discardDraftKey();
    setCustomSelected(false);
    setEndpoint(next);
    setError('');
    setMessage(discard ? '服务地址已更改，请重新填写 API Key。' : '');
  };
  const selectPreset = (next: ModelProviderPreset) => {
    changeEndpoint(next.endpoint);
    setModel(next.defaultModel);
    setMessage(`已填入${next.name}的服务地址和默认模型。${config?.keyPresent && matchModelProviderPreset(config.endpoint) === next ? '' : '请填写该平台的 API Key 后保存。'}`);
  };
  const changedAddress = Boolean(config && normalizeEndpointForMatch(endpoint) !== normalizeEndpointForMatch(config.endpoint));
  const dirty = Boolean(config && (changedAddress || model.trim() !== config.model
    || enabled !== config.enabled || hasDraftKey || clearKey || replyStyle !== (config.replyStyle || 'concise') || persona !== (config.persona || '') || toolsEnabled !== (config.toolsEnabled !== false) || streamMode !== (config.streamMode || 'stream')));
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (locked.current || !config) return;
    const key = keyField.current?.value.trim() ?? '';
    if (changedAddress && config.keyPresent && !key && !clearKey) {
      setMessage('');
      setError('服务地址已改变，请填写这个地址的 API Key，或勾选清除原凭据。');
      return;
    }
    if (endpoint.trim()) {
      try {
        const url = new URL(endpoint.trim());
        if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw Error();
      } catch {
        setError('请填写不含凭据和查询参数的 HTTPS 服务地址。');
        return;
      }
    }
    if (enabled && (!endpoint.trim() || !model.trim())) {
      setError('启用远程助手前，请填写服务地址和模型名称。');
      return;
    }
    locked.current = true;
    const token = ++epoch.current;
    setBusy('save');
    setError('');
    setMessage('');
    // Keep secret text out of React state and clear the field before native work.
    discardDraftKey();
    try {
      onConfigurationChanged?.();
      const value = await transport.configure({
        enabled, endpoint: endpoint.trim(), model: model.trim(), replyStyle, persona, toolsEnabled, streamMode,
        ...(key ? {apiKey: key} : {}), ...(clearKey ? {clearKey: true} : {}),
      });
      if (!alive.current || token !== epoch.current) return;
      apply(value);
      setMessage(value.enabled && value.keyPresent ? '模型配置已保存。' : '配置已保存，本地音乐指令可继续使用。');
    } catch (reason) {
      if (alive.current && token === epoch.current) {
        showError(reason, key);
        if (key) setMessage('API Key 输入已清空，请重新填写后保存。');
      }
    } finally {
      if (token === epoch.current) {
        locked.current = false;
        if (alive.current) setBusy(undefined);
      }
    }
  };
  const test = async (capability: 'text' | 'image' | 'tools' = 'text') => {
    if (locked.current || dirty || !config?.keyPresent || !config.enabled) return;
    locked.current = true;
    const token = ++epoch.current;
    const controller = new AbortController();
    pending.current = controller;
    setBusy('test');
    setError('');
    setMessage(capability === 'tools' ? '正在验证工具能力…' : capability === 'image' ? '正在发送固定测试图片…' : '正在验证文字连接…');
    try {
      const value = await transport.test(controller.signal, capability);
      if (!alive.current || token !== epoch.current || controller.signal.aborted) return;
      if (value.revision !== config.revision) {
        setError('配置已经变化，请重新读取后测试。');
        setMessage('');
      } else if (!value.ok) {
        setError(value.message || '该模型尚未确认支持工具调用。');
        setMessage('');
      } else setMessage(value.message);
    } catch (reason) {
      if (alive.current && token === epoch.current && !controller.signal.aborted) {
        showError(reason);
        setMessage('');
      }
    } finally {
      if (token === epoch.current) {
        pending.current = undefined;
        locked.current = false;
        if (alive.current) setBusy(undefined);
      }
    }
  };
  const cancelTest = () => {
    epoch.current++;
    pending.current?.abort();
    pending.current = undefined;
    locked.current = false;
    setBusy(undefined);
    setMessage('已取消连接测试。');
    setError('');
  };

  return <section ref={sectionRef} className={`remote-model-settings${mobile ? ' is-mobile' : ''}`} aria-label="远程模型设置" data-configured={!!config?.enabled && config.keyPresent} data-focus-highlight={focusHighlight || undefined}>
    <header><div><span className="zenix-model-eyebrow">连接你的模型</span><h3>模型连接</h3></div><span className="zenix-model-state"><i/>{config?.enabled && config.keyPresent ? '已配置' : '本地指令可用'}</span></header>
    <form onSubmit={event => void save(event)}>
      <fieldset disabled={Boolean(busy) || !config}>
        <label className="remote-model-switch"><input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)}/>使用模型进行图文问答与音乐操作</label>
        <div className="remote-model-providers" role="group" aria-label="快捷选择模型平台">
          <span>快捷选择模型平台</span>
          <div className="remote-provider-grid">
            {MODEL_PROVIDER_PRESETS.map(provider => <button type="button" key={provider.id}
              data-provider={provider.id} aria-pressed={preset === provider} onClick={() => selectPreset(provider)}>
              <strong>{provider.name}</strong><small>{provider.subtitle}</small>
              {preset === provider && <Check size={14} aria-hidden="true"/>}
            </button>)}
            <button type="button" data-provider="custom" aria-pressed={!preset}
              onClick={() => {setCustomSelected(true);setMessage('');setError('');}}>
              <strong>自定义</strong><small>兼容服务</small>{!preset && <Check size={14} aria-hidden="true"/>}
            </button>
          </div>
        </div>
        <label htmlFor={`${prefix}-endpoint`}>服务地址<input id={`${prefix}-endpoint`} aria-label="模型服务地址" type="url" inputMode="url" autoComplete="off" spellCheck={false} maxLength={2000} value={endpoint} placeholder="https://服务地址/v1" onChange={event => changeEndpoint(event.target.value)}/></label>
        <label htmlFor={`${prefix}-model`}>模型名称<input id={`${prefix}-model`} aria-label="模型名称" autoComplete="off" spellCheck={false} maxLength={200} value={model} placeholder="服务商提供的模型名称" onChange={event => {setModel(event.target.value);setMessage('');}}/></label>
        {preset && <div className="remote-model-choices" role="group" aria-label="常用模型">
          {preset.models.map(name => <button type="button" key={name} aria-pressed={model === name}
            onClick={() => {setModel(name);setMessage('');}}>{name}</button>)}
        </div>}
        {preset ? <KeyGuide key={preset.id} preset={preset} mobile={mobile}/>
          : <p className="remote-model-note">请在服务商的控制台创建 API Key，并确认服务地址与密钥来自同一平台。</p>}
        <label htmlFor={`${prefix}-key`}>API Key<input id={`${prefix}-key`} aria-label="模型 API Key" type="password" autoComplete="new-password" spellCheck={false} maxLength={4096} ref={keyField} placeholder={config?.keyPresent && !changedAddress && !clearKey ? '已安全保存，留空保留' : '填写自己的 API Key'} onChange={event => {setHasDraftKey(Boolean(event.target.value));setMessage('');if (event.target.value) setClearKey(false);}}/></label>
        {config?.keyPresent && <div className="remote-model-key-state"><span>凭据 {config.keyHint}</span><label><input type="checkbox" checked={clearKey} onChange={event => {setClearKey(event.target.checked);if (event.target.checked) discardDraftKey();}}/>清除已保存凭据</label></div>}
        {changedAddress && config?.keyPresent && <p className="remote-model-note">更换服务地址时需要提供新凭据，或明确清除原凭据。</p>}
        <label>回复长度<select value={replyStyle} onChange={event => setReplyStyle(event.target.value as 'concise' | 'detailed')}><option value="concise">简洁</option><option value="detailed">详细</option></select></label>
        <label>角色说明<textarea maxLength={2000} rows={3} value={persona} onChange={event => setPersona(event.target.value)} placeholder="可选，仅影响回答语气"/></label>
        <label><input type="checkbox" checked={toolsEnabled} onChange={event => setToolsEnabled(event.target.checked)}/>允许模型使用音乐工具</label>
        <label>回复方式<select value={streamMode} onChange={event => setStreamMode(event.target.value as 'stream' | 'json')}><option value="stream">流式回复</option><option value="json">完整 JSON（兼容服务）</option></select></label>
      </fieldset>
      <p className="remote-model-note">兼容 Chat Completions。文字、图片与工具能力可分别测试。API Key 由{mobile ? '安卓系统' : '本机系统'}加密保管。</p>
      <div className="remote-model-actions">
        <button type="submit" disabled={Boolean(busy) || !config || !dirty}>{busy === 'save' ? '保存中…' : '保存配置'}</button>
        {busy === 'test'
          ? <button type="button" onClick={cancelTest}>取消测试</button>
          : <button type="button" disabled={Boolean(busy) || !config?.enabled || !config.keyPresent || dirty} onClick={() => void test('text')}>测试连接</button>}
        {busy !== 'test' && <><button type="button" disabled={Boolean(busy) || !config?.enabled || !config.keyPresent || dirty} onClick={() => void test('image')}>测试图片</button><button type="button" disabled={Boolean(busy) || !config?.enabled || !config.keyPresent || dirty} onClick={() => void test('tools')}>测试工具</button></>}
        {!config && !busy && <button type="button" onClick={() => void read()}>重新读取配置</button>}
      </div>
    </form>
    <p className="remote-model-note">各项测试会向模型服务发送固定文字或样例图片，服务商可能计费。图片能力未验证时，可主动添加图片尝试；不支持工具的模型可关闭音乐工具后继续问答。</p>
    {message && <p role="status" className="remote-model-message">{message}</p>}
    {error && <div className="remote-model-error" role="alert"><span>{error}</span><button type="button" aria-label="关闭模型设置错误" onClick={() => setError('')}>×</button></div>}
  </section>;
}
