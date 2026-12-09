import { useGlassConfirm } from './useGlassConfirm';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { FilePlus2, FolderOpen, Globe2, Power, Trash2 } from 'lucide-react';
import type { AudioCacheStats, InstalledSource, SourcePreview } from '../core/types';
import { LX_PRESETS, getPresetUrls, presetMatchesOrigin, type LxPreset } from './lxPresets';
import './SourceSettings.css';
import SourceBundleImport from './SourceBundleImport';
import SourceDiagnosticsPanel from './SourceDiagnosticsPanel';
const loadDiagnostics = () => window.yzqxy!.sources.diagnostics();
const configureDiagnostics = (smooth: boolean) => window.yzqxy!.sources.configureDiagnostics(smooth);
import SourceBundleExport from './SourceBundleExport';
import SourceSetupGuide from './SourceSetupGuide';
import { SourceNetworkOptions, DEFAULT_SOURCE_POLICY, type SourceNetworkPolicy } from './SourceNetworkOptions';
import SourceImportProgress from './SourceImportProgress';
import { useSourceImportProgress } from './useSourceImportProgress';
import { useSpaceSettings } from '../features/space/state';

export default function SourceSettings() {
  const { confirm, dialog } = useGlassConfirm();
  const [sources, setSources] = useState<InstalledSource[]>([]);
  const [cache, setCache] = useState<AudioCacheStats | null>(null);
  const [quality, setQuality] = useState(() => localStorage.getItem('zenix.onlineQuality') || 'auto');
  const [url, setUrl] = useState('');
  const [preview, setPreview] = useState<SourcePreview | null>(null);
  const [permission, setPermission] = useState<SourceNetworkPolicy>(DEFAULT_SOURCE_POLICY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const { importProgress, elapsed, beginImport, updateImport, isCurrentImport, finishImport, cancelActiveImport } = useSourceImportProgress(setBusy);
  const previewRef = useRef<HTMLDivElement>(null), progressRef = useRef<HTMLDivElement>(null);
  const reducedMotion = useSpaceSettings().motion === 'reduced' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  useEffect(() => {
    if (!preview && !importProgress) return;
    const frame = requestAnimationFrame(() => (preview ? previewRef : progressRef).current?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'nearest' }));
    return () => cancelAnimationFrame(frame);
  }, [preview?.token, Boolean(importProgress), reducedMotion]);
  const discardPreview = async (token: string) => { try { await window.yzqxy?.sources.cancelImport(token); } catch { /* Best-effort cleanup must not block cancellation. */ } };
  useEffect(() => {
    const bridge = window.yzqxy?.sources;
    if (!bridge) return;
    void bridge.list().then(setSources).catch(reason => setError(String(reason)));
    return bridge.onChanged(setSources);
  }, []);
  useEffect(() => { void window.yzqxy?.cache.stats().then(setCache).catch(() => {}); }, []);
  const configureCache = async (options: { enabled?: boolean; limitMiB?: number }) => {
    try { setCache(await window.yzqxy!.cache.configure(options)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  };
  const clearCache = async () => {
    if (!(await confirm({title:'清理音频缓存',message:'清除自动缓存的音频？近期播放记录、收藏、歌单和本地音乐文件都会保留。',confirmLabel:'清理缓存',danger:true}))) return;
    try { setCache(await window.yzqxy!.cache.clear()); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  };
  useEffect(() => () => { if (preview) void discardPreview(preview.token); }, [preview]);
  const run = async (action: () => Promise<InstalledSource[] | null>) => {
    setBusy(true); setError('');
    try { const next = await action(); if (next) setSources(next); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  };
  const importUrl = (event: FormEvent) => {
    event.preventDefault();
    const address = url.trim(); if (!address) return;
    void loadPreview(() => window.yzqxy!.sources.importUrl(address), '链接音乐源');
  };
  const loadPreview = async (action: () => Promise<SourcePreview | null>, target = '本地音乐源') => {
    if (busy) return;
    const epoch = beginImport({ target, message: '正在下载并初始化音乐源脚本…本地导入时请先选择文件或文件夹。' });
    if (epoch === null) return;
    setError('');
    let token = '';
    try {
      const next = await action(); token = next?.token || '';
      if (!isCurrentImport(epoch)) { if (token) void discardPreview(token); return; }
      if (next) {
        if (preview) await discardPreview(preview.token);
        if (!isCurrentImport(epoch)) { void discardPreview(next.token); return; }
        setPreview(next);
        setPermission(sources.find(source => source.id === next.manifest.id)?.networkPolicy || { allowHttp: next.kind === 'lx', hosts: null });
      }
    } catch (reason) {
      if (token) void discardPreview(token);
      if (isCurrentImport(epoch)) setError(reason instanceof Error ? reason.message : String(reason));
    } finally { finishImport(epoch); }
  };
  const cancelPreview = () => { if (preview) void discardPreview(preview.token); setPreview(null); };
  const cancelImport = () => { const installing = importProgress?.installing; cancelActiveImport(); if (installing) cancelPreview(); };
  const installPreview = async () => {
    if (!preview || busy) return;
    const epoch = beginImport({ target: preview.manifest.name, message: '正在验证并安装音乐源…取消等待不会撤销已经完成的安装。', installing: true });
    if (epoch === null) return;
    const token = preview.token; setError('');
    try {
      const next = await window.yzqxy!.sources.confirmImport(token, permission);
      if (!isCurrentImport(epoch)) return;
      setSources(next); setPreview(null); setUrl('');
    } catch (reason) { if (isCurrentImport(epoch)) setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { finishImport(epoch); }
  };
  const installPreset = async (preset: LxPreset) => {
    if (busy || !preset.url || !window.yzqxy?.sources) return;
    const urls = [...new Set([presetInstalled(preset)?.origin.label || preset.url, ...getPresetUrls(preset)])];
    const epoch = beginImport({ target: preset.name, presetKey: preset.key, message: `正在获取 ${preset.name}（线路 1/${urls.length} · ${new URL(urls[0]).hostname}）` });
    if (epoch === null) return;
    setError('');
    let lastError = '';
    for (const [index, address] of urls.entries()) {
      if (!isCurrentImport(epoch)) return;
      if (index) updateImport(epoch, { target: preset.name, presetKey: preset.key, message: `线路 ${index} 获取失败，正在切换备用线路（${index + 1}/${urls.length} · ${new URL(address).hostname}）` });
      let token = '';
      try {
        const next = await window.yzqxy.sources.importUrl(address);
        token = next.token;
        if (!isCurrentImport(epoch)) { void discardPreview(token); return; }
        if (preview) await discardPreview(preview.token);
        if (!isCurrentImport(epoch)) { void discardPreview(token); return; }
        setPreview(next);
        setPermission(
          sources.find(source => source.id === next.manifest.id)?.networkPolicy
          || presetInstalled(preset)?.networkPolicy
          || { allowHttp: next.kind === 'lx', hosts: null },
        );
        finishImport(epoch);
        return;
      } catch (reason) {
        if (token) void discardPreview(token);
        if (!isCurrentImport(epoch)) return;
        lastError = reason instanceof Error ? reason.message : String(reason);
      }
    }
    if (isCurrentImport(epoch)) setError(`${preset.name}添加失败：${lastError}`);
    finishImport(epoch);
  };
  const presetInstalled = (preset: LxPreset) => sources.find(source => presetMatchesOrigin(preset, source.origin.label));
  const openSettings = async (source: InstalledSource) => {
    if (editing === source.id) { setEditing(null); return; }
    try { setValues(await window.yzqxy!.sources.getSettings(source.id)); setEditing(source.id); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  };
  const saveSettings = async (event: FormEvent, id: string) => {
    event.preventDefault(); setBusy(true); setError('');
    try { await window.yzqxy!.sources.configure(id, values); setEditing(null); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  };
  return <div className="zenix-source-settings">{dialog}
    <div className="yz-settings-intro"><h2>音乐源</h2><p>按首次接入时间依次尝试。每个源先获取所选音质，再逐级降低；该源仍不可播放时才切换到下一个。更新脚本不会改变顺序。</p></div>
    {importProgress && !importProgress.installing && <div ref={progressRef}><SourceImportProgress progress={importProgress} elapsed={elapsed} cancel={cancelImport} reducedMotion={reducedMotion} /></div>}
    <SourceSetupGuide sources={sources} configure={async (id, platform) => {
      const bridge = window.yzqxy!.sources;
      const current = await bridge.getSettings(id);
      await bridge.configure(id, { ...current, lxCatalog: platform });
    }} search={(keyword, id) => window.dispatchEvent(new CustomEvent('zenix-source-search', { detail: { keyword, id } }))}/>
    <label className="zenix-source-quality">播放音质<select value={quality} onChange={event => { setQuality(event.target.value); localStorage.setItem('zenix.onlineQuality', event.target.value); }}><option value="auto">自动 · 优先最高可用</option><option value="standard">标准</option><option value="high">最高高音质</option><option value="lossless">最高无损</option></select></label>
    {cache && <section className="zenix-audio-cache" aria-label="自动缓存">
      <div><strong>自动缓存</strong><small>播放过的在线歌曲会缓存在本机，再次播放优先读取缓存。近期播放记录、收藏与歌单独立保存。</small></div>
      <label>启用<input type="checkbox" checked={cache.enabled} onChange={event => void configureCache({ enabled: event.target.checked })} /></label>
      <label>容量上限<select value={cache.limitMiB} onChange={event => void configureCache({ limitMiB: Number(event.target.value) })}><option value={512}>512 MB</option><option value={1024}>1 GB</option><option value={2048}>2 GB</option><option value={5120}>5 GB</option></select></label>
      <small>已缓存 {cache.trackCount} 首 · {(cache.usedBytes / 1024 / 1024).toFixed(1)} MB；超过容量时先清理最久未使用的歌曲，30 天未使用的缓存会过期。</small>
      <small>封面与歌词缓存 {((cache.metadataBytes || 0) / 1024 / 1024).toFixed(1)} MB / {cache.metadataLimitMiB || 64} MB，30 天过期。</small>
      {cache.metadataError && <small role="status">{cache.metadataError}</small>}
      <button type="button" onClick={() => void clearCache()}>清除自动缓存</button>
    </section>}
    <section className="zenix-source-presets" aria-label="音乐源快捷添加">
      <div className="zenix-source-presets-head"><strong>快捷添加音乐源</strong><small>从上游获取脚本；第三方源服务状态以实际试听为准。</small></div>
      <div className="zenix-source-preset-list">{LX_PRESETS.map(preset => {
        const installed = presetInstalled(preset);
        return <div className="zenix-source-preset" key={preset.key}><div><strong>{preset.name}</strong><small>{preset.description}</small></div><button type="button" aria-busy={importProgress?.presetKey === preset.key || undefined} disabled={busy || Boolean(preview) || !preset.url} onClick={() => void installPreset(preset)}>{importProgress?.presetKey === preset.key ? '获取中…' : !preset.url ? '链接失效' : installed ? '重新获取' : '获取脚本'}</button></div>;
      })}</div>
    </section>
    <SourceBundleExport count={sources.length} disabled={busy || Boolean(preview) || !window.yzqxy?.sources?.exportBundle} onBusy={setBusy} save={() => window.yzqxy!.sources.exportBundle()}/>
    <SourceDiagnosticsPanel sources={sources} load={loadDiagnostics} configure={configureDiagnostics}/><SourceBundleImport localScripts importNotice="确认添加将允许新兼容脚本访问公网 HTTP / HTTPS（HTTP 不加密）；已有音源保持原网络权限。添加完成后仍需搜索试听。" disabled={busy || Boolean(preview) || !window.yzqxy?.sources} onBusy={setBusy} install={async entry => {
      const bridge = window.yzqxy!.sources;
      let token = '';
      try {
        const next = entry.script !== undefined ? await bridge.importText(entry.script, entry.local ? entry.name : entry.url, entry.local ? 'file' : 'url') : await bridge.importUrl(entry.url);
        token = next.token;
        setSources(await bridge.confirmImport(token, sources.find(source => source.id === next.manifest.id)?.networkPolicy || { allowHttp: next.kind === 'lx', hosts: null }));
      } finally { if (token) await bridge.cancelImport(token).catch(() => {}); }
    }} />
    <div className="zenix-source-import">
      <button type="button" onClick={() => void loadPreview(() => window.yzqxy!.sources.importFile(), '本地音乐源文件')} disabled={busy || !window.yzqxy?.sources}><FilePlus2 size={16} />导入源包 / 脚本</button>
      <button type="button" onClick={() => void loadPreview(() => window.yzqxy!.sources.importFolder(), '音乐源文件夹')} disabled={busy || !window.yzqxy?.sources}><FolderOpen size={16} />源文件夹</button>
      <form onSubmit={importUrl}><Globe2 size={16} /><input type="url" value={url} onChange={event => setUrl(event.target.value)} placeholder="粘贴 HTTP / HTTPS 源包或 .js 脚本地址" aria-label="音乐源地址" /><button type="submit" disabled={busy || !url.trim()}>导入</button></form>
    </div>
    {preview && <div ref={previewRef} className="zenix-source-preview">{importProgress?.installing && <SourceImportProgress progress={importProgress} elapsed={elapsed} cancel={cancelImport} reducedMotion={reducedMotion} />}<strong>{preview.previousVersion ? `更新 ${preview.manifest.name} · ${preview.previousVersion} → ${preview.manifest.version}` : `安装 ${preview.manifest.name} · ${preview.manifest.version}`}</strong><small>{preview.origin.label}</small>{preview.kind === 'lx' ? <><p>支持的 搜索平台将在安装时检测。</p><p>音乐源脚本会在运行时请求公开网络地址。请只导入你信任的脚本；播放是否成功取决于脚本自己的服务。</p></> : <><p>能力：{preview.manifest.capabilities.filter(capability => capability !== 'resolveDownload').join(' · ')}</p><p>接口域名：{preview.manifest.network.apiHosts.join(' · ') || '无'}</p><p>媒体域名：{preview.manifest.network.mediaHosts.join(' · ') || '无'}</p><p>封面域名：{preview.manifest.network.artworkHosts.join(' · ') || '无'}</p></>}<p>添加只验证脚本初始化，不保证能取得或播放音频。{permission.allowHttp ? '确认后允许此脚本使用公网 HTTP / HTTPS，HTTP 不加密。' : '当前仅允许 HTTPS。'}</p><SourceNetworkOptions compatible={preview.kind === 'lx'} policy={permission} onChange={setPermission} /><small>SHA-256 {preview.sha256.slice(0, 16)}…</small><div><button onClick={cancelPreview} disabled={busy}>取消</button><button onClick={installPreview} disabled={busy}>确认安装并启用</button></div></div>}
    <p className="zenix-source-hint">支持 .zenixsource JSON、自定义 .js 脚本及其 HTTPS 地址。搜索平台可在安装后的“源选项”中切换。<button className="zenix-source-folder-link" onClick={() => void window.yzqxy?.sources.openFolder()}>打开已安装源目录</button></p>
    {error && <p className="zenix-source-error" role="alert">{error}</p>}
    <div className="zenix-source-list">
      {sources.length === 0 && <div className="zenix-source-empty">还没有音乐源。添加后即可搜索在线歌曲。</div>}
      {sources.map((source, index) => <section key={source.id} className={`zenix-source-card${source.enabled ? '' : ' is-disabled'}`}>
        <div className="zenix-source-card-head"><span className="zenix-source-rank">{String(index + 1).padStart(2, '0')}</span><span className="zenix-source-dot" /><div><strong>{source.manifest.name}</strong><small>{source.kind === 'lx' ? '音乐源脚本' : 'Zenix 源'} · {source.manifest.version.startsWith('v') ? source.manifest.version : `v${source.manifest.version}`} · 接入于 {new Date(source.installedAt).toLocaleString()}</small></div><button title={source.enabled ? '停用音乐源' : '启用音乐源'} aria-label={source.enabled ? '停用音乐源' : '启用音乐源'} onClick={() => void run(() => window.yzqxy!.sources.setEnabled(source.id, !source.enabled))} disabled={busy}><Power size={16} /></button></div>
        <p>{source.manifest.capabilities.filter(capability => capability !== 'resolveDownload').map(capability => ({ search: '搜索', resolvePlayback: '播放', lyrics: '歌词', artwork: '封面' })[capability as 'search' | 'resolvePlayback' | 'lyrics' | 'artwork'] || capability).join(' · ')}</p>
        <small className="zenix-source-domains">{source.kind === 'lx' ? `搜索平台：${Object.keys(source.manifest.lxPlatforms || {}).join(' · ')} · 音乐源脚本运行时连接网络` : [...source.manifest.network.apiHosts, ...source.manifest.network.mediaHosts].join(' · ')}</small>
        {source.lastError && <small className="zenix-source-error">最近错误：{source.lastError}</small>}
        <div className="zenix-source-actions">
          <button disabled={busy||index===0} aria-label={`上移 ${source.manifest.name}`} onClick={()=>void run(()=>window.yzqxy!.sources.move(source.id,-1))}>↑ 上移</button>
          <button disabled={busy||index===sources.length-1} aria-label={`下移 ${source.manifest.name}`} onClick={()=>void run(()=>window.yzqxy!.sources.move(source.id,1))}>↓ 下移</button>
          {<button onClick={() => void openSettings(source)} disabled={busy}>{editing === source.id ? '收起选项' : '源选项'}</button>}
          <button title="移除" aria-label={`移除 ${source.manifest.name}`} onClick={async () => { if (await confirm({title:"移除音乐源",message:`移除音乐源“${source.manifest.name}”？已收藏的歌曲记录会保留。`,confirmLabel:"移除",danger:true})) void run(() => window.yzqxy!.sources.remove(source.id)); }} disabled={busy}><Trash2 size={14} /></button>
        </div>
        {editing === source.id && <form className="zenix-source-options" onSubmit={event => void saveSettings(event, source.id)}>
          {source.manifest.settings.map(field => <label key={field.key}>{field.key === 'lxCatalog' ? '搜索平台' : field.label}{field.type === 'select'
            ? <select value={values[field.key] ?? field.default} onChange={event => setValues(previous => ({ ...previous, [field.key]: event.target.value }))}>{field.options.map(option => <option key={option} value={option}>{source.kind === 'lx' ? source.manifest.lxPlatforms?.[option]?.name || option : option}</option>)}</select>
            : <input value={values[field.key] ?? field.default} onChange={event => setValues(previous => ({ ...previous, [field.key]: event.target.value }))} />}</label>)}
          <SourceNetworkOptions compatible={source.kind === 'lx'} policy={{ allowHttp: values.__allowHttp === 'true', hosts: values.__allowedHosts ? values.__allowedHosts.split(',').map(host => host.trim()) : null }} onChange={policy => setValues(previous => ({ ...previous, __allowHttp: String(policy.allowHttp), __allowedHosts: policy.hosts?.join(',') || '' }))} />
          <button type="submit" disabled={busy}>保存源选项</button>
        </form>}
      </section>)}
    </div>
  </div>;
}
