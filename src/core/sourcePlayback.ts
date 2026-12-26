import {resolveReplacement} from './desktopReplacement';
import type { Track, InstalledSource, SourceProgress } from './types';
import { sourceDeadline, sourceRequest } from './sourceDeadline';
import { sameRecordingMetadata } from './searchGroups';
import { matchesImportedMetadata } from './playlistLinks';

type QualityTier = 'lossless24' | 'lossless' | 'high' | 'standard';

// Remember the last winning cross-source candidate per track (LX toggleMusicInfo
// pattern) so replays skip dead original sources immediately.
const rememberedWinners = new Map<string, { providerId: string; track: Track }>();
function rememberWinner(trackId: string, providerId: string, candidate: Track) {
  if (!trackId || !providerId || providerId === 'cache' || !candidate?.remoteId) return;
  rememberedWinners.delete(trackId);
  rememberedWinners.set(trackId, { providerId, track: candidate });
  if (rememberedWinners.size > 64) {
    const oldest = rememberedWinners.keys().next().value;
    if (oldest) rememberedWinners.delete(oldest);
  }
}

function qualityOrder(preference: string): QualityTier[] {
  return preference === 'standard' ? ['standard'] : preference === 'high' ? ['high', 'standard'] : ['lossless24', 'lossless', 'high', 'standard'];
}

function availableQualities(source: InstalledSource, track: Track, preference: string): QualityTier[] {
  const desired = qualityOrder(preference);
  if (source.kind === 'lx') {
    let platform = '';
    let knownFormats: string[] | null = null;
    try {
      const info = JSON.parse(atob((track.remoteId || '').replace(/-/g, '+').replace(/_/g, '/')));
      platform = info.source || '';
      // Only these catalogs expose actual per-song availability, rather than guessed types.
      if (['kg', 'mg'].includes(platform) && Array.isArray(info.types)) knownFormats = info.types.map((item: { type: string }) => item.type);
    } catch {}
    const formats = source.manifest.lxPlatforms?.[platform]?.qualitys || [];
    const formatFor = { lossless24: 'flac24bit', lossless: 'flac', high: '320k', standard: '128k' };
    return desired.filter(tier => formats.includes(formatFor[tier]) && (!knownFormats || knownFormats.includes(formatFor[tier])));
  }
  const supported = source.manifest.qualities;
  return desired.filter(tier => tier !== 'lossless24' && (!supported.length || supported.includes(tier)));
}

/** Optionally require the consumer to start playback before accepting a resolved URL. */
export async function resolveOriginalTrack(track: Track, failedAttempts: readonly string[], report: (progress: SourceProgress) => void, signal: AbortSignal, accept?: (candidate: Track) => Promise<boolean>, exactRecording = false): Promise<Track> {
  signal.throwIfAborted();
  const bounded = new AbortController();
  const abort = () => bounded.abort(signal.reason);
  signal.addEventListener('abort', abort, {once:true});
  const timer = setTimeout(() => bounded.abort(new Error('这首歌加载超过两分钟，已停止等待，请更换歌曲或音源。')), 120000);
  try {
    return await sourceDeadline(() => resolveWithinBudget(track, failedAttempts, report, bounded.signal, accept, exactRecording), bounded.signal, 0);
  } finally {
    clearTimeout(timer);signal.removeEventListener('abort',abort);bounded.abort();
  }
}

async function resolveWithinBudget(track: Track, failedAttempts: readonly string[], report: (progress: SourceProgress) => void, signal: AbortSignal, accept?: (candidate: Track) => Promise<boolean>, exactRecording = false): Promise<Track> {
  const bridge = window.yzqxy?.sources;
  if (!bridge) throw new Error('音乐源只在桌面版中可用');
  const preference = localStorage.getItem('zenix.onlineQuality') || 'auto';
  const failures: string[] = [];
  let lastIssue = failedAttempts.includes('short-audio')
    ? '上一来源仅返回试听或错误提示音频，已跳过并切换其他音乐源'
    : '';
  const notify = (phase: SourceProgress['phase'], message: string, detail = lastIssue || undefined) => {
    signal.throwIfAborted();
    report({ phase, message, detail });
  };
  const failed = (reason: unknown) => {
    signal.throwIfAborted();
    if (accept && reason instanceof DOMException && reason.name === 'NotAllowedError') throw reason;
    lastIssue = /timeout|timed out|超时/i.test(reason instanceof Error ? `${reason.name} ${reason.message}` : String(reason))
      ? '刚才的连接超时，正在自动尝试备用方案'
      : '刚才的资源未能播放，正在自动尝试备用方案';
    notify('retrying', '本次尝试未成功，正在继续');
  };
  if (!failedAttempts.length) {
    notify('cache', '正在查找本地缓存', '有缓存时直接播放，无需重新连接');
    const local = await sourceDeadline(() => bridge.cachedBest(track, qualityOrder(preference)), signal, 5000).catch(() => { signal.throwIfAborted(); return null; });
    if (local && (!exactRecording || (local.playbackRecording?.providerId === track.providerId && local.playbackRecording?.remoteId === track.remoteId && !!local.playbackRecording))) {
      const cached = { ...track, ...local, coverUrl: track.coverUrl || local.coverUrl };
      if (!accept || await accept(cached)) return cached;
      failed('本地缓存无法播放');
    }
  }
  notify('resolving', '正在查找可用资源');
  const sources = (await sourceDeadline(() => bridge.list(), signal, 5000)).filter(source => source.enabled && source.manifest.capabilities.includes('resolvePlayback'));
  const diagnostics = await sourceDeadline(() => bridge.diagnostics?.() || Promise.resolve(null), signal, 3000)
    .catch(() => { signal.throwIfAborted(); return null; });
  if (diagnostics?.smooth) sources.sort((a, b) => (diagnostics.sources[b.id]?.lastPlayedAt || 0) - (diagnostics.sources[a.id]?.lastPlayedAt || 0));
  if (track.preferredPlaybackProviderId) sources.sort((a,b)=>Number(b.id === track.preferredPlaybackProviderId)-Number(a.id === track.preferredPlaybackProviderId));
  if (!sources.length) throw new Error('没有启用可播放的音乐源；请在音乐源设置中启用至少一个源。');
  let lxPlatform = '';
  try { lxPlatform = JSON.parse(atob((track.remoteId || '').replace(/-/g, '+').replace(/_/g, '/'))).source || ''; } catch {}
  const attempted = new Map<string,string>();
  const MAX_ACTIVE = 2;
  // Every enabled source gets a direct attempt; retain a separate bounded
  // allowance for new recordings found after those direct paths fail.
  const maxCandidates = Math.max(sources.length + 4, 8);
  const race = new AbortController();
  const abortRace = () => race.abort(signal.reason);
  if (signal.aborted) abortRace();
  else signal.addEventListener('abort', abortRace, {once:true});
  type Candidate = {source:InstalledSource;track:Track};
  const candidates: Candidate[] = [];
  const queued: Candidate[] = [];
  const seen = new Set<string>();
  const activeTasks = new Set<Promise<void>>();
  let active = 0;
  let directIndex = 0;
  let searchIndex = 0;
  let fallbackAllowed = !sources.length;
  let discoveryTask:Promise<void>|undefined;
  let settled = false;
  let winner:Track|undefined;
  let wake: (()=>void)|undefined;
  let changePending = false;
  let acceptQueue: Promise<unknown> = Promise.resolve();
  const wakeScheduler = () => {
    const resolve = wake;
    wake = undefined;
    if (resolve) resolve(); else changePending = true;
  };
  const waitForChange = () => {
    if (changePending) { changePending = false; return Promise.resolve(); }
    return new Promise<void>(resolve => { wake = resolve; });
  };
  const directFor = (source:InstalledSource):Track|null => source.id === track.providerId
    ? track
    : source.kind === 'lx' && lxPlatform && source.manifest.lxPlatforms?.[lxPlatform]
      ? { ...track, id: `source:${encodeURIComponent(source.id)}:${encodeURIComponent(track.remoteId || '')}`, providerId: source.id, audioUrl: '' }
      : null;
  const addCandidate = (source:InstalledSource, candidate:Track|null) => {
    if (!candidate?.remoteId || candidates.length >= maxCandidates) return false;
    const key = `${source.id}\0${candidate.remoteId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    const value = {source,track:candidate};
    candidates.push(value);
    queued.push(value);
    wakeScheduler();
    return true;
  };
  const discover = async () => {
    while (directIndex < sources.length && !settled) {
      const source = sources[directIndex++];
      if (addCandidate(source,directFor(source))) return;
    }
    if (exactRecording) return;
    const platformOf = (candidate:Track) => {
      try { return JSON.parse(atob((candidate.remoteId || '').replace(/-/g,'+').replace(/_/g,'/'))).source || ''; }
      catch { return ''; }
    };
    const platformRank = (candidate:Track) => {
      const platform = platformOf(candidate);
      return platform && platform !== lxPlatform ? (platform === 'tx' || platform === 'kw' ? 0 : 1) : 2;
    };
    while (searchIndex < sources.length && candidates.length < maxCandidates && !settled) {
      const source = sources[searchIndex++];
      if (!source.manifest.capabilities.includes('search')) continue;
      notify('switching', '主连接暂无进展，正在查找同一录音的备用来源', '最多同时验证两个候选，无数据时自动切换');
      try {
        const page = await sourceRequest(requestId => bridge.search(source.id, track.title, null, 50, requestId,true), race.signal, 5500);
        const matches = page.items.filter(candidate => sameRecordingMetadata(track, candidate) || matchesImportedMetadata(track, candidate))
          .sort((left, right) => platformRank(left) - platformRank(right) || Math.abs(left.duration - track.duration) - Math.abs(right.duration - track.duration));
        let added = 0;
        for (const candidate of matches) {
          if (addCandidate(source, candidate)) added += 1;
          if (added >= 2) break;
        }
        if (queued.length) return;
        if (!matches.length) failures.push(`${source.manifest.name}没有匹配的歌曲`);
      } catch (reason) {
        race.signal.throwIfAborted();
        failed(reason);
        failures.push(`${source.manifest.name}搜索失败：${reason instanceof Error ? reason.message : String(reason)}`);
      }
    }
  };
  const startDiscovery = () => {
    if (discoveryTask || settled || candidates.length >= maxCandidates ||
      (directIndex >= sources.length && (exactRecording || searchIndex >= sources.length))) return;
    const task = discover();
    discoveryTask = task;
    void task.finally(()=>{
      if (discoveryTask === task) discoveryTask = undefined;
      wakeScheduler();
    }).catch(()=>{});
  };
  const acceptExclusive = async (playable:Track,candidateSignal:AbortSignal) => {
    if (!accept) return true;
    const task = acceptQueue.then(async()=>{
      candidateSignal.throwIfAborted();
      if (settled) throw race.signal.reason || new Error('已有可用播放连接');
      return accept(playable);
    });
    acceptQueue = task.catch(()=>{});
    return task;
  };
  const runCandidate = async (value:Candidate,candidateSignal:AbortSignal):Promise<Track> => {
    attempted.set(value.source.id,value.source.manifest.name);
    if (failedAttempts.includes(value.source.id)) {
      throw new Error(`${value.source.manifest.name}本轮已跳过`);
    }
    const sourceLabel = `${value.source.manifest.name} · 候选 ${candidates.indexOf(value)+1} · 已尝试 ${attempted.size}/${sources.length} 个音乐源`;
    const allTiers = availableQualities(value.source,value.track,preference)
      .filter(tier => !failedAttempts.includes(`${value.source.id}:${tier}`));
    // LX Music getPlayQuality pattern: pick the single best supported tier per
    // source (with at most one downgrade to standard), never hammering 4 tiers
    // on a dead or short-audio source.
    const tiers = allTiers.length > 1 && allTiers[0] !== 'standard' && allTiers.includes('standard')
      ? [allTiers[0], 'standard' as QualityTier]
      : allTiers.slice(0, 1);
    let unavailable = false;
    for (const tier of tiers) {
      if (unavailable) break;
      try {
        const qualityName = {lossless24:'高解析无损',lossless:'无损',high:'高品质',standard:'标准'}[tier];
        notify('resolving', `正在获取${qualityName}音频 · ${sourceLabel}`, lastIssue || '无进展时自动验证备用；单个候选最多等待12秒');
        const resolved = await sourceRequest(requestId => bridge.resolve(value.track,tier,track.id,true,requestId,false,!!accept),candidateSignal,12000);
        if (resolved.audioUrl) {
          notify('connecting',`地址已取得，正在连接音频 · ${sourceLabel}`, lastIssue || undefined);
          const playable = {...track,...resolved,coverUrl:track.coverUrl||resolved.coverUrl,
            playbackProviderId:resolved.playbackProviderId||value.source.id,playbackQuality:tier,
            playbackRecording:resolved.playbackRecording||(resolved.playbackProviderId==='cache'?undefined:{
              id:value.track.id,title:value.track.title,artist:value.track.artist,album:value.track.album,
              source:value.track.source,providerId:value.source.id,remoteId:value.track.remoteId,duration:value.track.duration,
            })};
          if (await acceptExclusive(playable,candidateSignal)) {
            if (!exactRecording) rememberWinner(track.id, value.source.id, value.track);
            return playable;
          }
        }
        failures.push(`${value.source.manifest.name}的${tier}音质无法播放`);
        failed('音频不可播放');
      } catch (reason) {
        if (candidateSignal.aborted) throw candidateSignal.reason;
        failed(reason);
        unavailable = /param error|unknow error|timeout|超时|ECONN|ENOTFOUND|DNS|network|fetch failed|HTTP [45]\d\d|网络请求失败/i.test(String(reason));
        failures.push(`${value.source.manifest.name}的${tier}音质：${reason instanceof Error?reason.message:String(reason)}`);
      }
    }
    throw new Error(`${value.source.manifest.name}暂未提供可播放音频`);
  };
  const launch = (value:Candidate) => {
    const controller = new AbortController();
    const abort = () => controller.abort(race.signal.reason);
    if (race.signal.aborted) abort();
    else race.signal.addEventListener('abort',abort,{once:true});
    active += 1;
    const task = (async()=>{
      try {
        const playable = await runCandidate(value,controller.signal);
        controller.signal.throwIfAborted();
        if (!settled) {
          settled = true;winner = playable;
          race.abort(new Error('已有可用播放连接'));
          wakeScheduler();
        }
      } catch (reason) {
        if (!settled && !controller.signal.aborted) {
          fallbackAllowed = true;
          lastIssue = reason instanceof Error?reason.message:String(reason);
        }
      } finally {
        race.signal.removeEventListener('abort',abort);
        active -= 1;
        wakeScheduler();
      }
    })();
    activeTasks.add(task);
    void task.finally(()=>activeTasks.delete(task)).catch(()=>{});
  };
  const fallbackTimer = setTimeout(()=>{
    if (settled) return;
    fallbackAllowed = true;
    startDiscovery();
    wakeScheduler();
  },1750);
  const remembered = !exactRecording && !track.preferredPlaybackProviderId ? rememberedWinners.get(track.id) : undefined;
  if (remembered) {
    if (failedAttempts.includes(remembered.providerId)) {
      rememberedWinners.delete(track.id);
    } else {
      const rememberedSource = sources.find(source => source.id === remembered.providerId);
      if (rememberedSource && addCandidate(rememberedSource, remembered.track)) {
        launch(queued.shift()!);
      }
    }
  }
  if (!active && sources[0]) {
    directIndex = 1;
    if (addCandidate(sources[0],directFor(sources[0]))) {
      launch(queued.shift()!);
    } else {
      fallbackAllowed = true;
      startDiscovery();
    }
  }
  try {
    while (!settled) {
      race.signal.throwIfAborted();
      while (active < MAX_ACTIVE && queued.length && (active === 0 || fallbackAllowed)) launch(queued.shift()!);
      if (active < MAX_ACTIVE && !queued.length && fallbackAllowed) startDiscovery();
      if (!active && !queued.length && !discoveryTask && directIndex >= sources.length &&
        (exactRecording || searchIndex >= sources.length || candidates.length >= maxCandidates)) {
        const last = failures.at(-1)?.replace(/^Error invoking remote method '[^']+': Error:\s*/, '') || lastIssue || '没有匹配资源';
        throw new Error(`${failedAttempts.includes('short-audio')?'未找到完整音频；已拒收试听或错误提示音频，请更换歌曲或音源。':''}已尝试 ${attempted.size}/${sources.length} 个音乐源（${candidates.length} 个录音候选）：${[...attempted.values()].join(' → ')}，仍未找到可播放音频。${last}`);
      }
      await waitForChange();
    }
    await Promise.allSettled([...activeTasks]);
    if (!winner) throw race.signal.reason || new Error('没有取得可播放连接');
    return winner;
  } finally {
    clearTimeout(fallbackTimer);
    signal.removeEventListener('abort',abortRace);
    race.abort();
  }
}

export function resolveCustomTrack(track:Track,failed:readonly string[],report:(progress:SourceProgress)=>void,signal:AbortSignal):Promise<Track>{return resolveReplacement(track,failed,report,signal,()=>resolveOriginalTrack(track,failed,report,signal));}
