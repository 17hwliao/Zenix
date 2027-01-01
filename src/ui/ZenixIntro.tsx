import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { version as appVersion, zenixBuild } from '../../package.json';
import {
  resolveBootConsolePalette,
  useBackgroundTone,
  type BootConsolePalette,
} from '../features/themes/backgroundTone';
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
  platform?: 'desktop' | 'mobile';
};

type LogKind = 'kern' | 'ok' | 'info' | 'exec' | 'section' | 'tree' | 'wait' | 'warn';

type BootLogEntry = {
  id: string;
  elapsed: string;
  tag: string;
  message: string;
  kind: LogKind;
};

type ScriptLine = {
  delayMs: number;
  tag: string;
  message: string;
  kind: LogKind;
};

const COMMAND_TEXT = 'boot --env=prod --theme=neon-noir --modules=all';
const TYPE_INTERVAL_MS = 24;
const BRAILLE_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
const EXIT_MS = 220;
const POLL_INTERVAL_MS = 320;
const FAILSAFE_MS = 11000;

const DEFAULT_STAGES: BootStage[] = [
  { id: 'runtime', label: 'audio-core & runtime bridge', done: true },
  { id: 'storage', label: 'personal library & cache mount', done: true },
  { id: 'workspace', label: 'sticker space & session restore', done: true },
];

function buildBootScript(platform: 'desktop' | 'mobile', palette: BootConsolePalette): ScriptLine[] {
  const isMobile = platform === 'mobile';
  const dpr = typeof window !== 'undefined' ? (window.devicePixelRatio || 1).toFixed(2) : '1.00';
  const vp = typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight}` : '1280x800';
  const runtimeLabel = isMobile ? 'capacitor-android-webview / media3' : 'electron-chromium / wasapi-audio';
  const themeLine =
    palette.source === 'auto'
      ? `├─ theme: adaptive background-tone tokens (#05070c / ${palette.hex} · auto)`
      : palette.source === 'custom'
        ? `├─ theme: custom accent tokens (#05070c / ${palette.hex} · custom)`
        : palette.source === 'mono'
          ? `├─ theme: monochrome tokens (#05070c / ${palette.hex} · mono)`
          : `├─ theme: loading neon-noir tokens (#05070c / ${palette.hex})`;

  return [
    { delayMs: 40, tag: '[KERN]', message: `Initializing Zenix audio-core v${appVersion} (build r${zenixBuild})`, kind: 'kern' },
    { delayMs: 95, tag: '[KERN]', message: `Runtime target: ${runtimeLabel} · viewport ${vp}@${dpr}x`, kind: 'kern' },

    { delayMs: 155, tag: '', message: ':: [1/4] runtime & display probe', kind: 'section' },
    { delayMs: 205, tag: '[INFO]', message: '├─ display: calibrating viewport geometry & safe-area bounds', kind: 'tree' },
    { delayMs: 255, tag: '[INFO]', message: themeLine, kind: 'tree' },
    { delayMs: 305, tag: '[INFO]', message: '├─ keymap: binding transport, search & quick-action shortcuts', kind: 'tree' },
    { delayMs: 355, tag: '[ OK ]', message: '└─ display & input subsystems online', kind: 'ok' },

    { delayMs: 425, tag: '', message: ':: [2/4] local storage & asset mount', kind: 'section' },
    { delayMs: 475, tag: '[EXEC]', message: '├─ mount /var/lib/zenix/personal.json (liked, favorites, playlists)', kind: 'tree' },
    { delayMs: 530, tag: '[EXEC]', message: '├─ mount /var/cache/zenix/audio-pool (self-healing stream cache)', kind: 'tree' },
    { delayMs: 585, tag: '[INFO]', message: '├─ verify: karaoke onnx acoustic models & pitch runtime checksum', kind: 'tree' },
    { delayMs: 640, tag: '[INFO]', message: '├─ verify: release signature anchor & update channel manifest', kind: 'tree' },
    { delayMs: 695, tag: '[ OK ]', message: '└─ local storage & static assets verified', kind: 'ok' },

    { delayMs: 770, tag: '', message: ':: [3/4] core audio & service units', kind: 'section' },
    { delayMs: 820, tag: '[ OK ]', message: '├─ Started zenix-player.service — gapless playback & EQ pipeline', kind: 'ok' },
    { delayMs: 875, tag: '[ OK ]', message: '├─ Started lx-sources.service — multi-source router & cross-platform fallback', kind: 'ok' },
    { delayMs: 930, tag: '[ OK ]', message: '├─ Started karaoke-engine.service — vocal separation & LAN PK sync', kind: 'ok' },
    { delayMs: 985, tag: '[ OK ]', message: '├─ Started zenbot-rig.service — 19-part articulated companion rig', kind: 'ok' },
    { delayMs: 1040, tag: '[ OK ]', message: isMobile
      ? '└─ Started media3-session.service — lockscreen & floating lyric overlay'
      : '└─ Started desktop-lyrics.service — floating lyric bar & lock guard', kind: 'ok' },

    { delayMs: 1120, tag: '', message: ':: [4/4] workspace & session restore', kind: 'section' },
    { delayMs: 1175, tag: '[EXEC]', message: '├─ hydrating sticker-collage music space & camera physics', kind: 'tree' },
    { delayMs: 1235, tag: '[EXEC]', message: '├─ restoring roaming-engine candidate pool & playback queue', kind: 'tree' },
    { delayMs: 1295, tag: '[INFO]', message: '├─ syncing web fonts, iconography & tactile UI sound bank', kind: 'tree' },
    { delayMs: 1355, tag: '[ OK ]', message: '└─ workspace surface primed for graphical handoff', kind: 'ok' },
  ];
}

function clearPendingBootAttr() {
  try {
    document.documentElement.removeAttribute('data-boot-pending');
  } catch { /* ignore */ }
}

export default function ZenixIntro({
  onFinish,
  ready = true,
  stages,
  platform,
}: ZenixIntroProps) {
  const effectivePlatform: 'desktop' | 'mobile' = platform
    || (typeof window !== 'undefined' && !window.yzqxy && window.innerWidth <= 900 ? 'mobile' : 'desktop');
  const effectiveStages = stages && stages.length ? stages : DEFAULT_STAGES;
  const { settings: toneSettings, extractedColor } = useBackgroundTone();
  const bootPalette = useMemo(
    () => resolveBootConsolePalette(toneSettings, extractedColor),
    [toneSettings, extractedColor],
  );
  const initialPaletteRef = useRef(bootPalette);
  const scriptLines = useMemo(
    () => buildBootScript(effectivePlatform, initialPaletteRef.current),
    [effectivePlatform],
  );

  const [leaving, setLeaving] = useState(false);
  const [typedLength, setTypedLength] = useState(0);
  const [logs, setLogs] = useState<BootLogEntry[]>([]);
  const [scriptComplete, setScriptComplete] = useState(false);
  const [spinnerIndex, setSpinnerIndex] = useState(0);
  const [phase, setPhase] = useState<'initializing' | 'awaiting' | 'ready'>('initializing');
  const [timedOut, setTimedOut] = useState(false);

  const startedAtRef = useRef<number>(performance.now());
  const loggedIdsRef = useRef<Set<string>>(new Set());
  const finishedRef = useRef(false);
  const mountedRef = useRef(false);
  const exitTimerRef = useRef<number | undefined>(undefined);
  const scriptTimersRef = useRef<number[]>([]);
  const logBodyRef = useRef<HTMLDivElement>(null);
  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;
  const stagesRef = useRef(effectiveStages);
  stagesRef.current = effectiveStages;
  const readyRef = useRef(ready);
  readyRef.current = ready;

  const formatElapsed = useCallback(() => {
    return ((performance.now() - startedAtRef.current) / 1000).toFixed(3).padStart(7, ' ');
  }, []);

  const appendLog = useCallback((id: string, tag: string, message: string, kind: LogKind) => {
    if (loggedIdsRef.current.has(id)) return;
    loggedIdsRef.current.add(id);
    const elapsed = formatElapsed();
    setLogs(prev => [...prev, { id, elapsed, tag, message, kind }]);
  }, [formatElapsed]);

  const finish = useCallback((immediate = false) => {
    if (!mountedRef.current || finishedRef.current) return;
    finishedRef.current = true;
    clearPendingBootAttr();
    const reduced = typeof window !== 'undefined'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || immediate) {
      setLeaving(true);
      exitTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) onFinishRef.current();
      }, reduced ? 0 : EXIT_MS);
      return;
    }
    setLeaving(true);
    exitTimerRef.current = window.setTimeout(() => {
      if (mountedRef.current) onFinishRef.current();
    }, EXIT_MS);
  }, []);

  const handleSkip = useCallback(() => {
    if (finishedRef.current) return;
    appendLog('skip', '[INFO]', 'User interrupt received — skipping remaining checks', 'info');
    setPhase('ready');
    finish(true);
  }, [appendLog, finish]);

  // Main boot sequence: typewriter command + staggered Linux dmesg/systemd lines + failsafe
  useEffect(() => {
    mountedRef.current = true;
    finishedRef.current = false;
    startedAtRef.current = performance.now();
    loggedIdsRef.current.clear();

    // Remove pre-mount static curtain once this fixed z-500 splash is painted
    const rafId = window.requestAnimationFrame(() => clearPendingBootAttr());

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      clearPendingBootAttr();
      finishedRef.current = true;
      onFinishRef.current();
      return () => {
        mountedRef.current = false;
        window.cancelAnimationFrame(rafId);
      };
    }

    const timers: number[] = [];
    scriptTimersRef.current = timers;
    const commandEndMs = COMMAND_TEXT.length * TYPE_INTERVAL_MS;

    for (let i = 1; i <= COMMAND_TEXT.length; i += 1) {
      timers.push(window.setTimeout(() => {
        if (mountedRef.current && !finishedRef.current) setTypedLength(i);
      }, i * TYPE_INTERVAL_MS));
    }

    scriptLines.forEach((line, index) => {
      timers.push(window.setTimeout(() => {
        if (!mountedRef.current || finishedRef.current) return;
        appendLog(`script:${index}`, line.tag, line.message, line.kind);
      }, commandEndMs + line.delayMs));
    });

    const scriptDoneAt = commandEndMs + (scriptLines[scriptLines.length - 1]?.delayMs || 1200) + 90;
    timers.push(window.setTimeout(() => {
      if (!mountedRef.current || finishedRef.current) return;
      setScriptComplete(true);
      if (!readyRef.current) setPhase('awaiting');
    }, scriptDoneAt));

    const spinId = window.setInterval(() => {
      if (mountedRef.current && !finishedRef.current) {
        setSpinnerIndex(value => (value + 1) % BRAILLE_FRAMES.length);
      }
    }, 85);

    const failsafeId = window.setTimeout(() => {
      if (!mountedRef.current || finishedRef.current) return;
      setTimedOut(true);
      appendLog('failsafe', '[WARN]', 'Boot deadline reached — continuing with available units', 'warn');
      appendLog('target-session', '[ OK ]', 'Reached target Graphical Session.', 'ok');
      setPhase('ready');
      finish(false);
    }, FAILSAFE_MS);
    timers.push(failsafeId);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        handleSkip();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      mountedRef.current = false;
      clearPendingBootAttr();
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKeyDown);
      window.clearInterval(spinId);
      timers.forEach(id => window.clearTimeout(id));
      scriptTimersRef.current = [];
      window.clearTimeout(exitTimerRef.current);
    };
  }, [appendLog, finish, handleSkip, scriptLines]);

  // Real readiness stage echo: immediately log [ OK ] the moment each real stage finishes
  useEffect(() => {
    for (const stage of effectiveStages) {
      if (stage.done) {
        appendLog(`stage-ok:${stage.id}`, '[ OK ]', `Unit ready: ${stage.label}`, 'ok');
      }
    }
  }, [effectiveStages, appendLog]);

  // Slow startup diagnostic ticker: while script is done but real ready is still false, stream live poll lines
  useEffect(() => {
    if (!scriptComplete || ready || finishedRef.current) return;
    setPhase('awaiting');
    let tick = 0;
    const pollTags: Array<{ tag: string; kind: LogKind }> = [
      { tag: '[SYNC]', kind: 'wait' },
      { tag: '[WAIT]', kind: 'wait' },
      { tag: '[POLL]', kind: 'info' },
    ];
    const pollId = window.setInterval(() => {
      if (!mountedRef.current || finishedRef.current || readyRef.current) return;
      const pending = stagesRef.current.filter(s => !s.done);
      if (!pending.length) return;
      const target = pending[tick % pending.length];
      const badge = pollTags[tick % pollTags.length];
      tick += 1;
      appendLog(
        `poll:${tick}`,
        badge.tag,
        `awaiting ${target.id}.service (${target.label}) · ${pending.length} unit(s) pending`,
        badge.kind,
      );
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(pollId);
  }, [scriptComplete, ready, appendLog]);

  // Final handoff the instant real readiness completes — zero artificial minimum wait
  useEffect(() => {
    if (!ready || finishedRef.current) return;
    scriptTimersRef.current.forEach(id => window.clearTimeout(id));
    scriptTimersRef.current = [];
    setTypedLength(COMMAND_TEXT.length);
    for (const stage of effectiveStages) {
      if (stage.done) {
        appendLog(`stage-ok:${stage.id}`, '[ OK ]', `Unit ready: ${stage.label}`, 'ok');
      }
    }
    appendLog('target-session', '[ OK ]', 'Reached target Graphical Session.', 'ok');
    setPhase('ready');
    finish(false);
  }, [ready, effectiveStages, appendLog, finish]);

  // Smooth auto-scroll to latest log line
  useEffect(() => {
    const node = logBodyRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [logs, typedLength]);

  const typingDone = typedLength >= COMMAND_TEXT.length;
  const doneStages = effectiveStages.filter(stage => stage.done).length;
  const pendingStage = effectiveStages.find(stage => !stage.done);
  const scriptRatio = scriptLines.length ? Math.min(1, logs.length / scriptLines.length) : 1;
  const stageRatio = effectiveStages.length ? doneStages / effectiveStages.length : 1;
  const progressPct = phase === 'ready'
    ? 100
    : Math.min(99, Math.round(stageRatio * 85 + scriptRatio * 14));

  const statusText = phase === 'ready'
    ? timedOut ? 'READY (DEGRADED)' : 'READY'
    : phase === 'awaiting'
      ? 'AWAITING MODULES'
      : 'INITIALIZING';

  return (
    <div
      className={`zenix-intro${leaving ? ' is-leaving' : ''}`}
      data-boot-tone={bootPalette.source}
      style={bootPalette.vars as CSSProperties}
      role="status"
      aria-label="Zenix 正在启动"
      onClick={handleSkip}
    >
      <div className="zenix-boot-screen">
        <header className="zenix-boot-header">
          <div className="zenix-boot-header-left">
            <span className="zenix-boot-dot" aria-hidden="true" />
            <span className="zenix-boot-title">ZENIX :: BOOTSTRAP CONSOLE · TTY1</span>
          </div>
          <button
            type="button"
            className="zenix-intro-skip"
            onClick={event => {
              event.stopPropagation();
              handleSkip();
            }}
          >
            SKIP [ESC]
          </button>
        </header>

        <div className="zenix-boot-viewport">
          <div className="zenix-boot-scanlines" aria-hidden="true" />

          <div className="zenix-boot-body" ref={logBodyRef}>
            <p className="zenix-boot-kernel-head">
              ZenixOS {appVersion} (audio-core {effectivePlatform}) #r{zenixBuild} SMP PREEMPT_DYNAMIC · tty1
            </p>
            <p className="zenix-boot-command">
              <span className="zenix-boot-user">zenix@audio-core</span>
              <span className="zenix-boot-sep">:~$ </span>
              <span className="zenix-boot-cmd-text">{COMMAND_TEXT.slice(0, typedLength)}</span>
              {!typingDone && <span className="zenix-boot-cursor" aria-hidden="true">█</span>}
            </p>

            <div className="zenix-boot-log" role="log" aria-live="polite" aria-relevant="additions">
              {logs.map(entry => (
                <p key={entry.id} className={`zenix-boot-line is-${entry.kind}`}>
                  {entry.kind === 'section' ? (
                    <span className="zenix-boot-section">{entry.message}</span>
                  ) : (
                    <>
                      <span className="zenix-boot-time">[{entry.elapsed}]</span>
                      {entry.tag && <span className={`zenix-boot-tag is-${entry.kind}`}>{entry.tag}</span>}
                      <span className="zenix-boot-msg">{entry.message}</span>
                    </>
                  )}
                </p>
              ))}
            </div>

            <p className="zenix-boot-prompt" aria-hidden="true">
              {phase === 'ready' ? (
                <>
                  <span className="zenix-boot-user">zenix@audio-core</span>
                  <span className="zenix-boot-sep">:~$ </span>
                  <span className="zenix-boot-cmd-text">exec zenix-session --graphical</span>
                </>
              ) : (
                <>
                  <span className="zenix-boot-spinner">{BRAILLE_FRAMES[spinnerIndex]}</span>
                  <span>
                    {pendingStage
                      ? `waiting for ${pendingStage.id}.service (${pendingStage.label})...`
                      : 'starting graphical music space...'}
                  </span>
                </>
              )}
              <span className="zenix-boot-cursor"> ▌</span>
            </p>
          </div>
        </div>

        <footer className="zenix-boot-footer">
          <span className={`zenix-boot-status is-${phase}`}>
            {statusText} · {doneStages}/{effectiveStages.length} UNITS
          </span>
          <span className="zenix-boot-meta">
            {progressPct}% · CLICK / ESC TO SKIP
          </span>
        </footer>
      </div>
    </div>
  );
}
