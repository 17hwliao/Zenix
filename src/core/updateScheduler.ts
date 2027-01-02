type Preferences = { automatic: boolean; autoDownload: boolean; channel: string };
type State = { status: string; build?: number; channel?: string; resumable?: boolean; hasPendingPartial?: boolean };
type Dependencies = {
  now: () => number;
  allowed: () => boolean;
  busy: () => boolean;
  preferences: () => Preferences;
  lastCheck: (channel: string) => number;
  check: (channel: string) => Promise<State>;
  download: () => Promise<State>;
  state: () => Promise<State>;
  canDownload: () => boolean;
  setTimer: (callback: () => void, delay: number) => number;
  clearTimer: (timer: number) => void;
};
const INTERVAL = 12 * 60 * 60 * 1000, RETRY = 15 * 60 * 1000;
/** Keep a single timer. Foreground/network recovery may bypass only the interrupted-transfer cooldown. */
export function automaticUpdateScheduler(deps: Dependencies) {
  let stopped = false, active = false, timer: number | undefined, hydratedCache = false;
  let transferring = false, wakeAfterTransfer = false;
  const attempts = new Map<string, number>();
  const resumeAttempts = new Map<string, number>();
  const clear = () => { if (timer !== undefined) deps.clearTimer(timer); timer = undefined; };
  const enabled = () => !stopped && deps.allowed() && deps.preferences().automatic;
  const schedule = (delay: number, forceResume = false) => {
    clear();
    if (enabled()) timer = deps.setTimer(() => {
      timer = undefined;
      void run(forceResume);
    }, Math.max(1000, delay));
  };
  const remaining = (at: number | undefined, interval: number) => {
    const now = deps.now();
    return at && at > 0 && at <= now ? Math.max(0, interval - (now - at)) : 0;
  };
  async function run(forceResume = false, applyPreferences = false) {
    clear();
    if (!enabled() || active) return;
    if (deps.busy()) { schedule(15000, forceResume); return; }
    const { channel } = deps.preferences();
    const current = () => enabled() && deps.preferences().channel === channel && !deps.busy();
    const canDownload = () => deps.preferences().autoDownload && deps.canDownload();
    const untilCheck = () => Math.max(remaining(deps.lastCheck(channel), INTERVAL), remaining(attempts.get(channel), RETRY));
    let next = RETRY;
    active = true;
    try {
      const before = await deps.state();
      if (!current()) return;
      const same = before.channel === channel;
      const interrupted = same && before.status === 'error' && before.resumable === true;
      const hydrate = !hydratedCache && !remaining(attempts.get(channel), RETRY) &&
        before.status === 'idle' && before.hasPendingPartial && canDownload();
      const due = untilCheck();
      if (same && before.status === 'paused') {
        // A wake or a change in preferences is never an instruction to resume.
        if (forceResume || applyPreferences || due) { next = due || RETRY; return; }
      }
      let candidate = before;
      if ((!due || hydrate) && !(forceResume && interrupted && canDownload())) {
        hydratedCache = true;
        attempts.set(channel, deps.now());
        candidate = await deps.check(channel);
        if (!current()) return;
      } else if (!(interrupted || (applyPreferences && same && before.status === 'available'))) {
        next = due || RETRY;
        return;
      }
      next = untilCheck() || RETRY;
      if (!canDownload() || candidate.channel !== channel) return;
      if (same && before.status === 'paused' && before.build === candidate.build) return;
      if (candidate.status === 'error' && candidate.resumable === true) {
        const cooldown = remaining(resumeAttempts.get(channel), RETRY);
        if (!forceResume && cooldown) { next = Math.min(next, cooldown); return; }
      } else if (candidate.status !== 'available') return;
      resumeAttempts.set(channel, deps.now());
      next = RETRY;
      transferring = true;
      const result = await deps.download();
      if (result?.status === 'ready' || result?.status === 'paused') next = untilCheck() || RETRY;
    } catch { /* Keep the signed native state and retry on one bounded timer. */ }
    finally {
      active = transferring = false;
      if (wakeAfterTransfer) {
        wakeAfterTransfer = false;
        void run(true);
      } else schedule(deps.preferences().channel === channel ? next : 1000);
    }
  }
  schedule(15000);
  return {
    wake: (forceResume = false) => {
      if (forceResume && transferring && enabled()) wakeAfterTransfer = true;
      else void run(forceResume);
    },
    preferencesChanged: () => { void run(false, true); },
    stop: () => { stopped = true; clear(); },
  };
}
