import { useCallback, useEffect, useRef, useState } from 'react';
import './ZenixIntro.css';

type ZenixIntroProps = { onFinish: () => void };

type BootLogEntry = {
  id: number;
  elapsed: string;
  tag: string;
  message: string;
};

const COMMAND_TEXT = 'boot --sound-in-motion';
const SPINNER_FRAMES = ['|', '/', '-', '\\'];
const BOOT_MILESTONES = [
  { delay: 90, message: 'console attached / tty01' },
  { delay: 260, message: 'mounting spatial audio engine & sticker stage' },
  { delay: 460, message: 'lyric sync & desktop overlay channels armed' },
  { delay: 760, message: 'source registry & offline cache verified' },
  { delay: 940, message: 'karaoke studio & zenbot companion standing by' },
  { delay: 1180, message: 'all services ready / entering music space' },
];
const EXIT_MS = 420;

export default function ZenixIntro({ onFinish }: ZenixIntroProps) {
  const [leaving, setLeaving] = useState(false);
  const [typedLength, setTypedLength] = useState(0);
  const [logs, setLogs] = useState<BootLogEntry[]>([]);
  const [spinnerIndex, setSpinnerIndex] = useState(0);
  const [ready, setReady] = useState(false);

  const finishedRef = useRef(false);
  const mountedRef = useRef(false);
  const exitTimer = useRef<number | undefined>(undefined);
  const logBodyRef = useRef<HTMLDivElement>(null);
  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;

  const finish = useCallback(() => {
    if (!mountedRef.current || finishedRef.current) return;
    finishedRef.current = true;
    setLeaving(true);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    exitTimer.current = window.setTimeout(() => onFinishRef.current(), reduced ? 0 : EXIT_MS);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    finishedRef.current = false;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      finish();
      return () => {
        mountedRef.current = false;
        window.clearTimeout(exitTimer.current);
      };
    }

    const timers: number[] = [];
    const schedule = (fn: () => void, ms: number) => {
      const id = window.setTimeout(fn, ms);
      timers.push(id);
    };
    const startedAt = performance.now();

    // Typewriter command sequence
    for (let i = 1; i <= COMMAND_TEXT.length; i += 1) {
      schedule(() => setTypedLength(i), i * 32);
    }

    // Burst-cadence boot milestones (Project Chikage CRT terminal style)
    const commandDoneAt = COMMAND_TEXT.length * 32 + 120;
    BOOT_MILESTONES.forEach((step, index) => {
      schedule(() => {
        const elapsed = ((performance.now() - startedAt) / 1000).toFixed(3).padStart(7, ' ');
        setLogs(prev => [...prev, { id: index, elapsed, tag: '[ OK ]', message: step.message }]);
      }, commandDoneAt + step.delay);
    });

    // Ready state & slide-down exit
    const readyAt = commandDoneAt + BOOT_MILESTONES[BOOT_MILESTONES.length - 1].delay + 180;
    schedule(() => setReady(true), readyAt);
    schedule(finish, readyAt + 340);

    // Spinner ticker
    const spinId = window.setInterval(() => {
      setSpinnerIndex(value => (value + 1) % SPINNER_FRAMES.length);
    }, 110);

    // Escape key skips intro immediately
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing) {
        event.preventDefault();
        finish();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      mountedRef.current = false;
      window.removeEventListener('keydown', onKeyDown);
      window.clearInterval(spinId);
      timers.forEach(id => window.clearTimeout(id));
      window.clearTimeout(exitTimer.current);
    };
  }, [finish]);

  useEffect(() => {
    const node = logBodyRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [logs]);

  const typingDone = typedLength >= COMMAND_TEXT.length;
  const pendingLabel = logs.length < 2
    ? 'attaching audio core'
    : logs.length < 4
      ? 'warming lyric & source channels'
      : 'preparing music space';

  return (
    <div className={`zenix-intro${leaving ? ' is-leaving' : ''}`} role="status" aria-label="Zenix 正在启动">
      <div className="zenix-boot-screen">
        <div className="zenix-boot-header">
          <div className="zenix-boot-header-left">
            <span className="zenix-boot-icon" aria-hidden="true">&gt;_</span>
            <span className="zenix-boot-title">TERMINAL // ZENIX_BOOT_01</span>
          </div>
          <button
            className="zenix-intro-skip"
            type="button"
            title="跳过开场 (Esc)"
            aria-label="跳过开场"
            onClick={finish}
          >
            SKIP INTRO ↓
          </button>
        </div>

        <div className="zenix-boot-viewport">
          <svg
            className="zenix-boot-signature"
            viewBox="0 0 240 240"
            fill="none"
            aria-hidden="true"
          >
            <circle cx="120" cy="120" r="102" stroke="currentColor" strokeWidth="1.6" strokeDasharray="8 6" opacity="0.55" />
            <circle cx="120" cy="120" r="78" stroke="currentColor" strokeWidth="2.2" opacity="0.72" />
            <path d="M74 84H166L74 156H166" stroke="currentColor" strokeWidth="10" strokeLinecap="square" strokeLinejoin="miter" />
            <path d="M40 120H58M182 120H200M120 40V58M120 182V200" stroke="currentColor" strokeWidth="1.5" opacity="0.55" />
          </svg>
          <div className="zenix-boot-veil" aria-hidden="true" />
          <div className="zenix-boot-scanlines" aria-hidden="true" />
          <div className="zenix-boot-vignette" aria-hidden="true" />

          <div className="zenix-boot-body" ref={logBodyRef}>
            <h1 className="zenix-boot-eyebrow">PROJECT: ZENIX / AUDIO TERMINAL</h1>
            <p className="zenix-boot-system">
              spatial music workstation · tty01
              <br />
              ----------------------------------------
            </p>
            <p className="zenix-boot-command">
              <span className="zenix-boot-user">zenix@audio-core</span>:~$ {COMMAND_TEXT.slice(0, typedLength)}
              {!typingDone && <span className="zenix-boot-cursor" aria-hidden="true">█</span>}
            </p>
            <div className="zenix-boot-log" role="log" aria-live="polite" aria-relevant="additions">
              {logs.map(entry => (
                <p key={entry.id}>
                  <span className="zenix-boot-time">[{entry.elapsed}] </span>
                  <span className="zenix-boot-tag">{entry.tag}</span>
                  <span>{entry.message}</span>
                </p>
              ))}
            </div>
            <p className="zenix-boot-prompt" aria-hidden="true">
              {ready ? (
                <span>zenix@audio-core:~$ start-session</span>
              ) : (
                <span>[ {SPINNER_FRAMES[spinnerIndex]} ] {pendingLabel}...</span>
              )}
              <span className="zenix-boot-cursor"> ▌</span>
            </p>
          </div>
        </div>

        <div className="zenix-boot-footer">
          <span>{ready ? 'READY // 启动完成' : 'BOOTING // 正在准备你的音乐空间'}</span>
          <span>ZENIX / AUDIO CORE</span>
        </div>
      </div>
    </div>
  );
}
