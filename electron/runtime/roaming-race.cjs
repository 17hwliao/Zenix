const { runWithDeadline } = require('./operation-deadline.cjs');
const { sameRecordingMetadata } = require('../../src/core/searchGroups.cjs');
const { redact } = require('../../src/core/sourceDiagnostics.cjs');

const ROAMING_RACE_POLICY = Object.freeze({
  maxActiveTracks: 2,
  maxCandidates: 3,
  fallbackSearchDelayMs: 3_000,
  foregroundFallbackSearchDelayMs: 1_750,
  backupResolveDelayMs: 4_000,
  searchDeadlineMs: 8_000,
  resolveDeadlineMs: 12_000,
  connectDeadlineMs: 5_000,
  streamIdleMs: 20_000,
  healthFailureThreshold: 3,
  healthCooldownMs: 120_000,
});

class SourceHealthLedger {
  constructor(policy = ROAMING_RACE_POLICY, clock = Date.now) {
    this.policy = policy;
    this.clock = clock;
    this.sources = new Map();
  }

  value(id) {
    return this.sources.get(id) || { failures: 0, cooldownUntil: 0, lastReason: '' };
  }

  success(id) {
    this.sources.set(id, { failures: 0, cooldownUntil: 0, lastReason: '' });
  }

  failure(id, reason = '') {
    const current = this.value(id);
    const failures = current.failures + 1;
    const cooling = failures >= this.policy.healthFailureThreshold;
    this.sources.set(id, {
      failures,
      cooldownUntil: cooling ? this.clock() + this.policy.healthCooldownMs : 0,
      lastReason: String(reason || '').slice(0, 200),
    });
  }

  rank(records, preferredId = '') {
    return records.map((record, index) => ({
      record,
      index,
      health: this.value(record.id),
    })).sort((left, right) => {
      if (left.record.id === preferredId) return -1;
      if (right.record.id === preferredId) return 1;
      const leftCooling = left.health.cooldownUntil > this.clock();
      const rightCooling = right.health.cooldownUntil > this.clock();
      if (leftCooling !== rightCooling) return leftCooling ? 1 : -1;
      if (left.health.failures !== right.health.failures) return left.health.failures - right.health.failures;
      return left.index - right.index;
    }).map(item => item.record);
  }
}

function linkedSignal(parent, controller) {
  const abort = () => controller.abort(parent.reason);
  if (parent.aborted) abort();
  else parent.addEventListener('abort', abort, { once: true });
  return () => parent.removeEventListener('abort', abort);
}

function candidateKey(candidate) {
  return `${candidate.providerId}\0${candidate.remoteId}`;
}

/**
 * Starts one trusted recording path first. A fallback path is added only when
 * the first path fails or remains without address/progress for the configured
 * delay. At most two candidate paths run, with a source-aware recording budget
 * unless the caller explicitly supplies one. Cached bytes are committed through
 * commitCandidate after the race has claimed a single winner.
 */
async function raceRoamingCandidates({
  track,
  sources,
  directCandidate,
  prepareCandidate,
  commitCandidate,
  cleanupCandidate,
  search,
  progress,
  signal = new AbortController().signal,
  policy,
  foreground = false,
}) {
  const settings = { ...ROAMING_RACE_POLICY, ...(policy || {}) };
  if (policy?.maxCandidates === undefined) {
    settings.maxCandidates = Math.max(ROAMING_RACE_POLICY.maxCandidates, (sources?.length || 0) + 2);
  }
  const raceController = new AbortController();
  const unlinkParent = linkedSignal(signal, raceController);
  const raceSignal = raceController.signal;
  const candidates = [];
  const queued = [];
  const active = new Set();
  const activeTasks = new Set();
  const seen = new Set();
  let settled = false;
  let winnerClaimed = false;
  let discoveryStarted = false;
  let discoveryDone = false;
  let discoveryTask;
  let fallbackAllowed = !directCandidate;
  let meaningfulProgress = false;
  let lastError;
  let wakeResolve;
  let fallbackTimer;
  let resolveTimer;

  const wake = () => {
    const resolve = wakeResolve;
    wakeResolve = undefined;
    resolve?.();
  };
  const waitForChange = () => new Promise(resolve => {
    wakeResolve = resolve;
    const timer = setTimeout(() => {
      if (wakeResolve === resolve) wakeResolve = undefined;
      resolve();
    }, 50);
    timer.unref?.();
  });
  const addCandidate = candidate => {
    if (!candidate || seen.has(candidateKey(candidate)) || candidates.length >= settings.maxCandidates) return false;
    seen.add(candidateKey(candidate));
    candidates.push(candidate);
    queued.push(candidate);
    wake();
    return true;
  };
  const markProgress = () => {
    meaningfulProgress = true;
    if (fallbackTimer) {
      clearTimeout(fallbackTimer);
      fallbackTimer = undefined;
    }
  };
  const startDiscovery = () => {
    if (discoveryStarted || discoveryDone || settled || raceSignal.aborted) return discoveryTask;
    discoveryStarted = true;
    discoveryTask = (async () => {
      for (const source of sources) {
        if (settled || raceSignal.aborted || candidates.length >= settings.maxCandidates) break;
        if (!source.manifest?.capabilities?.includes('search')) continue;
        progress?.('search', { source: source.id, candidates: candidates.length });
        try {
          const page = await runWithDeadline(
            raceSignal,
            settings.searchDeadlineMs,
            '同一录音搜索',
            abortable => search(source, track, abortable),
          );
          raceSignal.throwIfAborted();
          const matches = (page?.items || [])
            .filter(candidate => sameRecordingMetadata(track, candidate))
            .sort((left, right) => Math.abs(left.duration - track.duration) - Math.abs(right.duration - track.duration));
          for (const candidate of matches) {
            addCandidate(candidate);
            if (candidates.length >= settings.maxCandidates) break;
          }
        } catch (error) {
          if (raceSignal.aborted) break;
          lastError = error;
        }
      }
      discoveryDone = true;
      wake();
    })().catch(error => {
      if (!raceSignal.aborted) lastError = error;
      discoveryDone = true;
      wake();
    });
    return discoveryTask;
  };
  const cleanup = candidate => {
    if (!cleanupCandidate) return;
    Promise.resolve().then(() => cleanupCandidate(candidate)).catch(() => {});
  };
  const launch = candidate => {
    const controller = new AbortController();
    const unlinkRace = linkedSignal(raceSignal, controller);
    active.add(candidate);
    const context = {
      signal: controller.signal,
      noteResolved() {
        if (candidate === directCandidate && resolveTimer) {
          clearTimeout(resolveTimer);
          resolveTimer = undefined;
        }
        meaningfulProgress = true;
      },
      noteProgress() {
        markProgress();
      },
      isCancelled() {
        return controller.signal.aborted;
      },
    };
    const task = (async () => {
      try {
        const result = await prepareCandidate(candidate, context);
        controller.signal.throwIfAborted();
        if (settled || winnerClaimed) {
          cleanup(result);
          return;
        }
        winnerClaimed = true;
        try {
          await commitCandidate(candidate, result);
        } catch (error) {
          winnerClaimed = false;
          cleanup(result);
          throw error;
        }
        settled = true;
        raceController.abort(new Error('ROAMING_RACE_WINNER'));
        wake();
      } catch (error) {
        if (!settled && !controller.signal.aborted) lastError = error;
        if (!settled) {
          fallbackAllowed = true;
          startDiscovery();
        }
        wake();
      } finally {
        unlinkRace();
        active.delete(candidate);
        wake();
      }
    })();
    activeTasks.add(task);
    void task.finally(() => activeTasks.delete(task)).catch(() => {});
    return task;
  };

  addCandidate(directCandidate);
  const fallbackDelay = foreground
    ? settings.foregroundFallbackSearchDelayMs
    : settings.fallbackSearchDelayMs;
  fallbackTimer = setTimeout(() => {
    fallbackTimer = undefined;
    if (!meaningfulProgress && !settled) {
      fallbackAllowed = true;
      startDiscovery();
      wake();
    }
  }, fallbackDelay);
  fallbackTimer.unref?.();
  if (directCandidate) {
    resolveTimer = setTimeout(() => {
      resolveTimer = undefined;
      if (!meaningfulProgress && !settled) {
        fallbackAllowed = true;
        startDiscovery();
        wake();
      }
    }, settings.backupResolveDelayMs);
    resolveTimer.unref?.();
  } else {
    startDiscovery();
  }

  try {
    while (!settled) {
      raceSignal.throwIfAborted();
      while (active.size < settings.maxActiveTracks && queued.length && (active.size === 0 || fallbackAllowed)) {
        launch(queued.shift());
      }
      if (!active.size && !queued.length && discoveryDone) {
        const reason = redact(lastError?.message || '没有同名、同歌手且录音信息一致的候选');
        throw new Error(`离线准备失败：已尝试 ${candidates.length}/${settings.maxCandidates} 个不同候选。${reason}`);
      }
      await waitForChange();
    }
    await Promise.allSettled([...activeTasks]);
    return true;
  } finally {
    if (fallbackTimer) clearTimeout(fallbackTimer);
    if (resolveTimer) clearTimeout(resolveTimer);
    unlinkParent();
    await Promise.allSettled([discoveryTask].filter(Boolean));
  }
}

module.exports = {
  ROAMING_RACE_POLICY,
  SourceHealthLedger,
  raceRoamingCandidates,
};
