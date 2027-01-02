import { useGlassConfirm } from './useGlassConfirm';
import { useEffect, useRef, useState } from 'react';
import { RefreshCw, ArrowDownToLine, ExternalLink, Pause, Play } from 'lucide-react';
import { formatUpdateBytes, invokeUpdate, updateIsIOS, updatePreferences, saveUpdatePreferences, updateSupported, type UpdateState } from '../core/updates';
import { version } from '../../package.json';
import './UpdateSettings.css';
export default function UpdateSettings() {
  const { confirm, dialog: confirmationDialog } = useGlassConfirm();
  const [state, setState] = useState<UpdateState>({ status: 'idle', currentVersion: version, progress: 0, message: '尚未检查更新' });
  const [preferences, setPreferences] = useState(updatePreferences), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const revision = useRef(0);
  const supported = updateSupported(), ios = updateIsIOS();
  useEffect(() => {
    if (!supported) return;
    let disposed = false, timer: number | undefined;
    async function refresh() { const token = ++revision.current; try { const next = await invokeUpdate({ operation: 'state' }); if (disposed || token !== revision.current) return; setState(next); clearTimeout(timer); if (busy || next.status === 'downloading' || next.status === 'checking') timer = window.setTimeout(() => void refresh(), 800); } catch { /* The action surfaces its own error. */ } }
    void refresh(); window.addEventListener('zenix-update-state', refresh);
    return () => { disposed = true; clearTimeout(timer); window.removeEventListener('zenix-update-state', refresh); };
  }, [supported, busy]);
  async function action(operation: 'check' | 'download' | 'pause' | 'cancel' | 'install', channel = preferences.channel) {
    if (operation === 'install' && !ios && !(await confirm({title:'安装更新',message:'安装更新会重启应用，正在播放的音乐将暂停。现在安装？',confirmLabel:'安装并重启'}))) return;
    setBusy(true); setError('');
    try {
      const next = await invokeUpdate({ operation, channel });
      revision.current++;
      setState(next);
    }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  }
  const save = (change: Partial<typeof preferences>) => { const next = { ...preferences, ...change }; setPreferences(next); saveUpdatePreferences(next); if (change.channel) { localStorage.removeItem('zenix.updates.lastCheck'); if (supported) void action('check', next.channel); } };
  const hasProgress = state.status === 'downloading' || state.status === 'paused' || Boolean(state.resumable && (state.downloadedBytes || 0) > 0) || Boolean(state.status === 'ready' && state.totalBytes);
  const badgeText = state.cached
    ? '已缓存 · 免重复下载'
    : state.status === 'paused'
      ? '已暂停 · 支持续传'
      : state.resumable || (state.resumedBytes || 0) > 0
        ? '分片断点续传'
        : (state.segmentCount || 0) > 1 && state.status === 'downloading'
          ? '后台分片下载'
          : '';
  return <>{confirmationDialog}<section className="zenix-updates glass"><h3>应用更新 <small>v{state.currentVersion}{state.currentBuild ? ` · r${state.currentBuild}` : ''}</small></h3>
    <label>自动检查更新<input type="checkbox" checked={preferences.automatic} onChange={event => save({ automatic: event.target.checked })} /></label>
    {!ios && <label>后台自动分片下载，安装前确认<input type="checkbox" checked={preferences.autoDownload} onChange={event => save({ autoDownload: event.target.checked })} /></label>}
    {!ios && <small className="zenix-update-hint">后台按分片静默下载，中断或重启后自动续传；同一版本已缓存的安装包直接复用，避免重复下载。</small>}
    <label>更新通道<select value={preferences.channel} disabled={busy || state.status === 'downloading'} onChange={event => save({ channel: event.target.value as 'stable' | 'preview' })}><option value="stable">正式版</option><option value="preview">预览版</option></select></label>
    <p role="status">{supported ? state.message : '浏览器预览不执行应用安装'}</p>
    {hasProgress && <div className="zenix-update-progress">
      <div className="zenix-update-progress-bar"><progress max={100} value={state.progress} aria-label="更新下载进度" /><span>{state.progress}%</span></div>
      <div className="zenix-update-progress-meta">
        {state.totalBytes ? <span>{formatUpdateBytes(state.downloadedBytes || 0)} / {formatUpdateBytes(state.totalBytes)}</span> : null}
        {(state.segmentCount || 0) > 1 ? <span>第 {Math.max(1, state.segmentIndex || 1)}/{state.segmentCount} 片</span> : null}
        {badgeText ? <span className="zenix-update-chip">{badgeText}</span> : null}
      </div>
    </div>}
    {state.notes && <p className="zenix-update-notes">{state.notes}</p>}
    {error && <p role="alert">{error}</p>}
    <footer><button type="button" disabled={!supported || busy || state.status === 'downloading'} onClick={() => void action('check')}><RefreshCw size={15} />检查更新</button>
      {state.status === 'available' && <button disabled={busy} onClick={() => void action(ios ? 'install' : 'download')}>{ios ? <ExternalLink size={15} /> : state.resumable ? <Play size={15} /> : <ArrowDownToLine size={15} />}{ios ? '打开发行渠道' : state.resumable ? '继续下载' : '下载更新'}</button>}
      {state.status === 'paused' && !ios && <button disabled={busy} onClick={() => void action('download')}><Play size={15} />继续下载</button>}
      {state.status === 'ready' && <button disabled={busy} onClick={() => void action('install')}>安装并重启</button>}
      {state.status === 'downloading' && <><button onClick={() => void action('pause')}><Pause size={15} />暂停下载</button><button onClick={() => void action('cancel')}>取消下载</button></>}
      {state.status === 'error' && state.version && !ios && <button disabled={busy} onClick={() => void action('download')}>{state.resumable ? '继续下载' : '重试下载'}</button>}
    </footer>{ios && <small>由 TestFlight 或 App Store 安装更新，保留个人资料。</small>}
  </section></>;
}
