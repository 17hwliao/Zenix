import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './ZenixIntro.css';

export type BootStage = {
  id: string;
  label: string;
  done: boolean;
};

type ZenixIntroProps = {
  onFinish: () => void;
  ready?: boolean;
  stages?: BootStage[];
};

type BootLogEntry = {
  id: string;
  elapsed: string;
  tag: string;
  message: string;
  warning?: boolean;
};

const COMMAND_TEXT = 'boot --sound-in-motion';
const SPINNER_FRAMES = ['|', '/', '-', '\\'];
const DEFAULT_STAGES: BootStage[] = [
  { id: 'console', label: 'console attached / tty01', done: true },
  { id: 'audio', label: 'spatial audio engine & playback core ready', done: true },
  { id: 'space', label: 'music space & lyric overlay channels armed', done: true },
];
const EXIT_MS = 400;
const FAILSAFE_MS = 15000;

export default function ZenixIntro({ onFinish, ready = true, stages }: ZenixIntroProps) {
  const effectiveStages = stages && stages.length ? stages : DEFAULT_STAGES;
  const [leaving, setLeaving] = useState(false);
  const [typedLength, setTypedLength] = useState(0);
  const [logs, setLogs] = useState<BootLogEntry[]>([]);
  const [spinnerIndex, setSpinnerIndex] = useState(0);
  const [allReady, setAllReady] = useState(false);
  const [timedOut, setTimedOut] = useState(false);

  const startedAtRef = useRef<number>(performance.now());
  const loggedIdsRef = useRef<Set<string>>(new Set());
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

  const appendLog = useCallback((id: string, message: string, warning = false) => {
    if (loggedIdsRef.current.has(id)) return;
    loggedIdsRef.current.add(id);
    const elapsed = ((performance.now() - startedAtRef.current) / 1000).toFixed(3).padStart(7, ' ');
    setLogs(prev => [...prev, { id, elapsed, tag: warning ? '[WARN]' : '[ OK ]', message, warning }]);
  }, []);

  // Typewriter command, spinner, and hard failsafe (never trap user if a bridge stalls)
  useEffect(() => {
    mountedRef.current = true;
    finishedRef.current = false;
    startedAtRef.current = performance.now();
    loggedIdsRef.current.clear();

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timers: number[] = [];

    if (reduced) {
      setTypedLength(COMMAND_TEXT.length);
      appendLog('console', 'console attached / tty01');
    } else {
      appendLog('console', 'console attached / tty01');
      for (let i = 1; i <= COMMAND_TEXT.length; i += 1) {
        timers.push(window.setTimeout(() => setTypedLength(i), i * 26));
      }
    }

    const spinId = window.setInterval(() => {
      setSpinnerIndex(value => (value + 1) % SPINNER_FRAMES.length);
    }, 110);

    const failsafeId = window.setTimeout(() => {
      if (!mountedRef.current || finishedRef.current) return;
      setTimedOut(true);
      appendLog('failsafe', 'boot deadline reached / entering with available services', true);
      setAllReady(true);
      timers.push(window.setTimeout(finish, reduced ? 0 : 280));
    }, FAILSAFE_MS);
    timers.push(failsafeId);

    return () => {
      mountedRef.current = false;
      window.clearInterval(spinId);
      timers.forEach(id => window.clearTimeout(id));
      window.clearTimeout(exitTimer.current);
    };
  }, [appendLog, finish]);

  // Append each real boot stage as soon as it genuinely finishes
  useEffect(() => {
    for (const stage of effectiveStages) {
      if (stage.done) appendLog(`stage:${stage.id}`, stage.label);
    }
  }, [effectiveStages, appendLog]);

  // Gate completion strictly on real readiness (plus brief readability floor after command finishes)
  useEffect(() => {
    if (!ready || finishedRef.current) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      appendLog('session', 'all services ready / entering music space');
      setAllReady(true);
      finish();
      return;
    }
    const minVisualMs = COMMAND_TEXT.length * 26 + 320;
    const waitMs = Math.max(120, minVisualMs - (performance.now() - startedAtRef.current));
    let exitTriggerId: number | undefined;
    const readyTimerId = window.setTimeout(() => {
      if (!mountedRef.current || finishedRef.current) return;
      appendLog('session', 'all services ready / entering music space');
      setAllReady(true);
      exitTriggerId = window.setTimeout(finish, 280);
    }, waitMs);
    return () => {
      window.clearTimeout(readyTimerId);
      if (exitTriggerId !== undefined) window.clearTimeout(exitTriggerId);
    };
  }, [ready, appendLog, finish]);

  useEffect(() => {
    const node = logBodyRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [logs]);

  const typingDone = typedLength >= COMMAND_TEXT.length;
  const pendingStage = useMemo(() => effectiveStages.find(stage => !stage.done), [effectiveStages]);
  const doneCount = effectiveStages.filter(stage => stage.done).length;

  return (
    <div className={`zenix-intro${leaving ? ' is-leaving' : ''}`} role="status" aria-label="Zenix 正在启动">
      <div className="zenix-boot-screen">
        <div className="zenix-boot-header">
          <div className="zenix-boot-header-left">
            <span className="zenix-boot-icon" aria-hidden="true">&gt;_</span>
            <span className="zenix-boot-title">TERMINAL // ZENIX_BOOT_01</span>
          </div>
          <span className={`zenix-boot-badge${allReady ? ' is-ready' : ''}`}>
            {allReady ? 'READY // OK' : `LOADING ${doneCount}/${effectiveStages.length}`}
          </span>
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
                <p key={entry.id} className={entry.warning ? 'is-warning' : undefined}>
                  <span className="zenix-boot-time">[{entry.elapsed}] </span>
                  <span className="zenix-boot-tag">{entry.tag}</span>
                  <span>{entry.message}</span>
                </p>
              ))}
            </div>
            <p className="zenix-boot-prompt" aria-hidden="true">
              {allReady ? (
                <span>zenix@audio-core:~$ start-session</span>
              ) : (
                <span>[ {SPINNER_FRAMES[spinnerIndex]} ] {pendingStage ? pendingStage.label : 'finalizing music space'}...</span>
              )}
              <span className="zenix-boot-cursor"> ▌</span>
            </p>
          </div>
        </div>

        <div className="zenix-boot-footer">
          <span>
            {allReady
              ? timedOut
                ? 'CONTINUE // 部分资源仍在后台就绪'
                : 'READY // 启动完成'
              : 'BOOTING // 正在加载核心服务与曲库'}
          </span>
          <span>ZENIX / AUDIO CORE</span>
        </div>
      </div>
    </div>
  );
}
