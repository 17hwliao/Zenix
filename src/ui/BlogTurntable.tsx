import { useEffect, useRef, useState } from 'react';
import { RotateCw } from 'lucide-react';
import { blogTurntable, mountBlogTurntable } from './blog-turntable';
import './BlogTurntable.css';

const assetBase = new URL('assistant/zenbot/spin/', import.meta.env.DEV ? new URL('/', location.href) : new URL(import.meta.env.BASE_URL, document.baseURI)).href;
const atlas = assetBase + 'turntable.webp';
const poster = assetBase + 'front.webp';

export default function BlogTurntable({ reduced = false }: { reduced?: boolean }) {
  const area = useRef<HTMLDivElement>(null), sprite = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!area.current || !sprite.current) return;
    return mountBlogTurntable(area.current, sprite.current, atlas, {
      reduced: () => reduced || document.documentElement.dataset.uiMotion === 'reduced',
      ready: () => setStatus('ready'),
      failed: () => setStatus('error'),
    });
  }, [attempt, reduced]);
  return <div ref={area} className="zx-blog-turntable" tabIndex={0} role="group" data-ui-sound="off"
    aria-label="Zenbot 多视角人物，左右移动鼠标或拖动旋转，方向键切换角度，Home 回到正面">
    <div ref={sprite} className="zx-blog-turntable-sprite" role="img" aria-label="博客 Zenbot 旋转人物"
      style={{ backgroundImage: `url("${status === 'ready' ? atlas : poster}")`, backgroundSize: status === 'ready' ? `${blogTurntable.cols * 100}% ${blogTurntable.rows * 100}%` : '100% 100%' }} />
    <span className="zx-blog-turntable-hint" aria-hidden="true"><RotateCw size={15} />拖动旋转</span>
    {status === 'error' && <div className="zx-blog-turntable-error" role="status"><span>旋转人物暂不可用</span>
      <button type="button" onPointerDown={event => event.stopPropagation()} onClick={() => { setStatus('loading'); setAttempt(value => value + 1); }}>重试</button>
    </div>}
  </div>;
}
