import type { SourceImportProgress as Progress } from './useSourceImportProgress';
import './SourceImportProgress.css';

export default function SourceImportProgress({ progress, elapsed, cancel, reducedMotion = false }: {
  progress: Progress; elapsed: number; cancel(): void; reducedMotion?: boolean;
}) {
  return <section className="zenix-source-progress" aria-label="音乐源导入进度" data-reduced-motion={reducedMotion || undefined}>
    <div className="zenix-source-progress-description" role="status" aria-live="polite" aria-atomic="true">
      <strong>{progress.target}</strong><p>{progress.message}</p>
    </div>
    <progress aria-label={progress.installing ? '正在安装音乐源' : '正在获取音乐源'} />
    <div className="zenix-source-progress-track" aria-hidden="true"><span /></div>
    <div className="zenix-source-progress-footer"><small aria-live="off">已等待 {elapsed} 秒</small>
      <button type="button" className="zx-btn zx-btn--secondary" onClick={cancel}>{progress.installing ? '取消等待' : '取消获取'}</button>
    </div>
  </section>;
}
