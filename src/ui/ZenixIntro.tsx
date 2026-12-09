import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './ZenixIntro.css';

type ZenixIntroProps = { onFinish: () => void };

const COLS = 16;
const ROWS = 10;
const REVEAL_MS = 280;

function cellDelay(index: number) {
  const x = index % COLS;
  const y = Math.floor(index / COLS);
  const level = Math.min(8, Math.round(((x + y * 1.35) * 2.4) / 8));
  return level * 8;
}

export default function ZenixIntro({ onFinish }: ZenixIntroProps) {
  const animationRef = useRef<HTMLDivElement>(null);
  const [leaving, setLeaving] = useState(false);
  const finishedRef = useRef(false);
  const mountedRef = useRef(false);
  const exitTimer = useRef<number | undefined>(undefined);
  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;

  const finish = useCallback(() => {
    if (!mountedRef.current || finishedRef.current) return;
    finishedRef.current = true;
    setLeaving(true);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    exitTimer.current = window.setTimeout(() => onFinishRef.current(), reduced ? 0 : REVEAL_MS);
  }, []);

  useEffect(() => {
    let disposed = false;
    mountedRef.current = true;
    finishedRef.current = false;
    let animation: {
      addEventListener: (name: 'complete', fn: () => void) => void;
      removeEventListener: (name: 'complete', fn: () => void) => void;
      destroy: () => void;
    } | null = null;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      finish();
      return () => {
        disposed = true;
        mountedRef.current = false;
        window.clearTimeout(exitTimer.current);
      };
    }
    const fallback = window.setTimeout(finish, 3600);
    void Promise.all([
      import('lottie-web/build/player/lottie_light'),
      import('./zenixIntroAnimation'),
    ]).then(([lottieMod, animMod]) => {
      if (disposed || finishedRef.current || !animationRef.current) return;
      const lottie = lottieMod.default ?? lottieMod;
      animation = lottie.loadAnimation({
        container: animationRef.current,
        renderer: 'svg',
        loop: false,
        autoplay: true,
        animationData: animMod.zenixIntroAnimation,
        rendererSettings: { preserveAspectRatio: 'xMidYMid meet', progressiveLoad: true },
      });
      animation.addEventListener('complete', finish);
    }).catch(() => { if (!disposed) finish(); });
    return () => {
      disposed = true;
      mountedRef.current = false;
      window.clearTimeout(exitTimer.current);
      window.clearTimeout(fallback);
      animation?.removeEventListener('complete', finish);
      animation?.destroy();
    };
  }, [finish]);

  const cells = useMemo(() => Array.from({ length: COLS * ROWS }, (_, index) => index), []);

  return <div className={`zenix-intro${leaving ? ' is-leaving' : ''}`} role="status" aria-label="Zenix 正在启动">
    <div className="zenix-intro-grid" aria-hidden="true">
      {cells.map(index => <span key={index} className="zenix-intro-cell" style={{ transitionDelay: `${cellDelay(index)}ms` }} />)}
    </div>
    <div className="zenix-intro-content">
      <div className="zenix-intro-emblem" ref={animationRef} aria-hidden="true" />
      <div className="zenix-intro-wordmark">Zenix</div>
      <div className="zenix-intro-caption"><span />SOUND IN MOTION<span /></div>
    </div>
    <button className="zenix-intro-skip" type="button" onClick={finish}>跳过开场</button>
  </div>;
}
