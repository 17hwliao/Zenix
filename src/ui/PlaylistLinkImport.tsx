import { useEffect, useRef, useState } from 'react';
import { FileText } from 'lucide-react';
import type { ToolInvoke } from './MusicTools';
import { readPlaylistFile, readTextPlaylist, type FilePlaylistPreview, type TextOrder } from '../core/playlistFiles';
import { startActivity } from '../features/tasks/activities';

export default function PlaylistLinkImport({ invoke, disabled, onPreview, initialInput = '' }: { invoke: ToolInvoke; disabled: boolean; onPreview: (value: any) => void; initialInput?: string }) {
  const [input, setInput] = useState(initialInput), [name, setName] = useState('');
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const [mode, setMode] = useState<'text' | 'file'>(() => (initialInput.trim() ? 'text' : 'file')), [order, setOrder] = useState<TextOrder>('auto');
  const [filePreview, setFilePreview] = useState<FilePlaylistPreview>(), [file, setFile] = useState<{ name: string; bytes: Uint8Array }>();
  const [automatic, setAutomatic] = useState(true);
  const controller = useRef<AbortController | undefined>(undefined), mounting = useRef(true), saving = useRef(false);
  useEffect(() => { mounting.current = true; return () => { mounting.current = false; controller.current?.abort(); }; }, []);

  async function load() {
    if (busy) return;
    const abort = new AbortController(); controller.current = abort;
    setBusy(true); setFilePreview(undefined); setMessage('正在解析本地歌单清单');
    try {
      let selected = file;
      if (mode === 'file' && !selected) {
        const value = await invoke<{ name: string; base64: string } | null>({ operation: 'playlistReadFile' });
        if (!value || abort.signal.aborted) return;
        selected = { name: value.name, bytes: Uint8Array.from(atob(value.base64), c => c.charCodeAt(0)) };
        setFile(selected);
      }
      abort.signal.throwIfAborted();
      const result = mode === 'text' ? readTextPlaylist(input, order) : readPlaylistFile(selected!.bytes, selected!.name, order);
      if (mounting.current) {
        setFilePreview(result);
        setName(result.lists[0].name);
        setAutomatic(true);
        setMessage('请核对歌名与歌手，确认后创建独立歌单');
      }
    } catch (error) {
      if (!abort.signal.aborted && mounting.current) setMessage(error instanceof Error ? error.message : '歌单读取失败，请重试');
    } finally {
      if (mounting.current && controller.current === abort) { setBusy(false); controller.current = undefined; }
    }
  }

  async function save() {
    if (!filePreview || !name.trim() || busy || disabled || saving.current) return;
    saving.current = true; setBusy(true);
    try {
      const lists = filePreview.lists.map((list, index) => ({ ...list, name: index === 0 ? name.trim() : list.name, autoReplacement: automatic }));
      const value = await invoke<{ pending: { token: string } }>({ operation: 'playlistPreview', bundle: { format: 'zenix-playlist', schemaVersion: 1, playlists: lists } });
      if (mounting.current) onPreview(value);
      const saved = await invoke({ operation: 'importConfirm', token: value.pending.token });
      if (mounting.current) { onPreview(saved); setFilePreview(undefined); setMessage('已创建独立歌单；同名歌单会自动区分，原有歌单保持保留'); }
    } catch (error) {
      if (mounting.current) setMessage(error instanceof Error ? error.message : '导入失败，请重试；若已有待确认清单，可在下方继续确认');
    } finally {
      saving.current = false; if (mounting.current) setBusy(false);
    }
  }

  function background() {
    try {
      const text = input, selected = file, format = order, currentMode = mode;
      startActivity('后台解析本地歌单', async (signal, report) => {
        report(0, 1, '正在读取歌曲清单');
        signal.throwIfAborted();
        const value = currentMode === 'text' ? readTextPlaylist(text, format) : readPlaylistFile(selected!.bytes, selected!.name, format);
        const playlists = value.lists.map(list => ({ ...list, autoReplacement: true }));
        signal.throwIfAborted();
        report(1, 1, '已解析，请在工作台预览并确认导入');
        return { playlists };
      });
      setMessage('已移到工作台的后台任务，解析后需明确确认导入');
    } catch (error) {
      setMessage(String(error));
    }
  }

  return <section className="playlist-link-import"><h3><FileText size={17} /> 从文本或本地文件导入歌单</h3>
    <p>完全离线解析 TXT、CSV、TSV、M3U 文本清单。先预览，再确认创建本地歌单。</p>
    <div className="tool-actions" aria-label="歌单导入方式">{([{ id: 'file', label: '本地文本文件' }, { id: 'text', label: '粘贴文本清单' }] as const).map(item => <button key={item.id} disabled={busy} aria-pressed={mode === item.id} onClick={() => { setMode(item.id); setInput(''); setFilePreview(undefined); setFile(undefined); setMessage(''); }}>{item.label}</button>)}</div>
    {mode === 'text' && <label className="tool-field">歌曲清单（每行一首）<textarea value={input} disabled={busy} maxLength={500000} onChange={event => { setInput(event.target.value); setFilePreview(undefined); setMessage(''); }} placeholder={'歌名 - 歌手\n或：歌手《歌名》\n也支持带“歌名、歌手、专辑”表头的 CSV / 制表符文本'} rows={6} /></label>}
    <label className="tool-field">文本识别顺序<select value={order} disabled={busy} onChange={event => { setOrder(event.target.value as TextOrder); setFilePreview(undefined); }}><option value="auto">智能识别（表头优先）</option><option value="title-first">歌名在前，歌手在后</option><option value="artist-first">歌手在前，歌名在后</option></select><small>纯歌名也可导入；未指定歌手时请在本地曲库或已配置音源中核对结果。</small></label>
    {mode === 'file' && <p>{file?.name || '选择 UTF-8 .txt / .csv / .tsv 文件（最大 2 MiB）。'}{file && <button disabled={busy} onClick={() => { setFile(undefined); setFilePreview(undefined); }}>更换文件</button>}</p>}
    <div className="tool-actions"><button disabled={busy || disabled || (mode === 'text' && !input.trim())} onClick={() => void load()}>{filePreview ? '重新解析' : '解析歌单'}</button>{busy && controller.current && <button onClick={() => { controller.current?.abort(); setMessage('已取消，不会保存歌单'); setBusy(false); }}>取消解析</button>}</div>
    {filePreview && <div className="playlist-link-preview"><strong>{filePreview.lists.length} 个歌单 · {filePreview.lists.reduce((sum, list) => sum + list.tracks.length, 0)} 首可导入</strong>{filePreview.warnings.map((warning, index) => <p role="note" key={index}>{warning}</p>)}<label className="tool-field">{filePreview.lists.length > 1 ? '第一个歌单名称' : '新歌单名称'}<input value={name} maxLength={100} onChange={event => setName(event.target.value)} /></label>{filePreview.lists.map((list, index) => <div key={index}><b>{index === 0 ? name : list.name} · {list.tracks.length} 首</b><ol>{list.tracks.slice(0, 30).map(track => <li key={track.id}><b>{track.title}</b><small>{track.artist || '未指定歌手'}</small></li>)}</ol>{list.tracks.length > 30 && <small>预览前 30 首，确认后导入全部 {list.tracks.length} 首。</small>}</div>)}<label className="playlist-partial"><input type="checkbox" checked={automatic} onChange={event => setAutomatic(event.target.checked)} />播放此歌单时自动在本地曲库或已安装音乐源中匹配可播放版本</label><button disabled={busy || disabled || !name.trim()} onClick={() => void save()}>导入为新歌单</button></div>}
    <button disabled={busy || disabled || (mode === 'file' ? !file : !input.trim())} onClick={background}>在后台解析，稍后确认导入</button>
    {message && <p role="status" aria-live="polite">{message}</p>}
    <small>仅在本机解析曲目文本清单，不抓取任何第三方音乐平台链接，也不迁移音频、账号或会员权限。</small>
  </section>;
}
