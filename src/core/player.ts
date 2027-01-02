import {snapshotPhysicalAudioOutputs,detectRemovedAudioOutput} from './audioOutputGuard';
import {markReplacementPlayed} from './desktopReplacement';
import {AudioGraph,defaultAudioSettings,validateAudio,type AudioSettings} from './audioSettings';
import type { MediaCommand, PlayerState, RepeatMode, SourceActivity, SourceProgress, Track } from './types';
import { trackCoverUrl } from './trackCover';

type Listener = (state: PlayerState) => void;
export type PlaybackLifecycle = { type: 'audible' | 'pause' | 'pause-request' | 'waiting' | 'failure' | 'manual' | 'selected' | 'tick' | 'skip' | 'ended'; track?: Track };

function readPreference<T>(key: string, fallback: T): T {
  try {
    const stored = localStorage.getItem(key);
    return stored === null ? fallback : JSON.parse(stored) as T;
  } catch {
    return fallback;
  }
}

function savePreference(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Playback remains usable when storage is unavailable.
  }
}

class PlayerController {
  private audio: HTMLAudioElement;
  private state: PlayerState;
  private audioGraph: AudioGraph;
  private outputSnapshot: ReturnType<typeof snapshotPhysicalAudioOutputs> | null = null;
  private outputRevision = 0;
  private deviceChanged = () => {void this.checkAudioOutputs();};
  private async checkAudioOutputs(){
    const revision=++this.outputRevision;
    if(!navigator.mediaDevices?.enumerateDevices)return;
    try{
      const devices=await navigator.mediaDevices.enumerateDevices();
      if(revision!==this.outputRevision)return;
      const current=snapshotPhysicalAudioOutputs(devices),change=detectRemovedAudioOutput(this.outputSnapshot,current);
      this.outputSnapshot=current;
      if(change.removed){
        const active=this.state.playing||this.playbackRequested||Boolean(this.preview);
        if(active){this.pause(true);void this.stopPreview(false);}
        if(this.sound.output!=='default'&&!devices.some(device=>device.kind==='audiooutput'&&device.deviceId===this.sound.output)){
          this.sound={...this.sound,output:'default'};savePreference('zenix.audio',this.sound);
        }
        if(active)window.dispatchEvent(new CustomEvent('zenix-audio-notice',{detail:'音频输出设备已断开，已自动暂停播放'}));
      }
      await this.restoreOutput();
    }catch{/* Device enumeration failure is not evidence of a disconnect. */}
  }
  private sound: AudioSettings = defaultAudioSettings;
  private listeners = new Set<Listener>();
  private metaListeners = new Set<Listener>();
  private clockListeners = new Set<() => void>();
  private lifecycleListeners = new Set<(event: PlaybackLifecycle) => void>();
  private preloadedNext?: { candidate: Track; resolved: Track; expiresAt: number };
  private preloadAbort?: AbortController;
  private preloadingId?: string;
  private navigation?: (reason: 'next' | 'ended' | 'previous') => Promise<void>;
  private resumeHandler?: () => Promise<boolean>;
  private history: number[] = [];
  private shufflePool = new Set<number>();
  private unlistenMedia?: () => void;
  private unlistenMediaSeek?: () => void;
  private trackResolver?: (track: Track, failedAttempts: readonly string[], report: (progress: SourceProgress) => void, signal: AbortSignal) => Promise<Track>;
  private sourceAbort?: AbortController;
  private mediaWaitTimer?: ReturnType<typeof setTimeout>;
  private sourceProgressTimer?: ReturnType<typeof setTimeout>;
  private pendingSourceActivity?: SourceActivity;
  private lastRetryDetail?: string;
  private failedAttempts = new Set<string>();
  private cancelMetadataWait?: () => void;
  private skippedReplacements = new Set<string>();
  private selectionToken = 0;
  private playbackToken = 0;
  private playbackRequested = false;
  private resolvingSource?: { token: number; pending: Promise<boolean> };
  private pendingSeek?: { token: number; seconds: number };
  private practice?: {trackId:string;start:number;end:number};
  private preview?: {audio:HTMLAudioElement;abort:AbortController;owner:number;resume:boolean;position:number;start:number;end:number};

  constructor() {
    this.audio = new Audio();
    this.audioGraph=new AudioGraph(this.audio);
    try{this.sound=validateAudio(readPreference('zenix.audio',defaultAudioSettings));}catch{}
    this.audio.preload = 'metadata';
    const volume = readPreference<number>('yzqxy.volume', 0.75);
    const muted = readPreference<boolean>('yzqxy.muted', false);
    const shuffle = readPreference<boolean>('yzqxy.shuffle', false);
    const repeat = readPreference<RepeatMode>('yzqxy.repeat', 'all');
    this.audio.volume = typeof volume === 'number' && Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : 0.75;
    this.audio.muted = muted === true;
    this.state = {
      playing: false,
      position: 0,
      duration: 0,
      volume: this.audio.volume,
      muted: muted === true,
      shuffle: shuffle === true,
      repeat: ['off', 'all', 'one'].includes(repeat) ? repeat : 'all',
      queue: [],
      queueIndex: -1,
    };

    this.audio.addEventListener('play', () => this.update({ playing: true, error: undefined }));
    this.audio.addEventListener('playing', () => {
      this.skippedReplacements.clear();
      this.audioGraph.resume();
      if(this.state.track?.replacementPlayback)void markReplacementPlayed(this.state.track).catch(()=>{});
      this.emitLifecycle('audible');
      const attempt = this.state.track?.diagnosticAttemptId;
      if (attempt) void window.yzqxy?.sources?.outcome?.(attempt, true).catch(() => {});
      this.clearMediaWait();
      this.clearPendingSourceProgress();
      this.lastRetryDetail = undefined;
      this.update({ sourceActivity: undefined });
    });
    this.audio.addEventListener('waiting', () => {
      this.emitLifecycle('waiting');
      if (this.state.track?.source === 'custom' && this.playbackRequested && !this.resolvingSource) {
        this.reportSource({ phase: 'buffering', message: this.state.playing ? '正在缓冲音频' : '正在加载音频', detail: '连接仍在运行，无进展时会自动切换' });
        this.armMediaWait(this.playbackToken);
      }
    });
    this.audio.addEventListener('pause', () => { this.emitLifecycle('pause'); this.update({ playing: false }); });
    this.audio.addEventListener('timeupdate', () => this.updateClock());
    this.audio.addEventListener('durationchange', () => { if(!this.rejectShortAudio())this.updateClock(); });
    this.audio.addEventListener('loadedmetadata', () => {
      if(this.rejectShortAudio())return;
      const pending = this.pendingSeek;
      if (pending && pending.token === this.selectionToken) {
        this.audio.currentTime = Math.min(pending.seconds, Number.isFinite(this.audio.duration) ? this.audio.duration : pending.seconds);
        this.pendingSeek = undefined;
      }
      this.updateClock();
    });
    this.audio.addEventListener('ended', () => void this.onEnded());
    this.audio.addEventListener('error', () => {
      if (this.state.track?.source === 'custom' && !this.playbackRequested) return;
      if (this.state.track?.source === 'custom' && !this.state.track.audioUrl) return;
      const attempt = this.state.track?.diagnosticAttemptId;
      if (attempt) void window.yzqxy?.sources?.outcome?.(attempt, false, this.audio.error?.code === 4 ? '音频格式不支持' : '音频连接失败').catch(() => {});
      if (this.retryMediaSource()) return;
      const error = this.audio.error;
      const message = this.state.track?.source === 'custom'
        ? error?.code === 4 ? '音频格式不受支持，请尝试其他品质或音乐源。' : '音频连接失败，请检查网络后重试。'
        : error ? `无法播放此音频（错误 ${error.code}）` : '无法播放此音频';
      this.failSource(message);
    });

    if (typeof window !== 'undefined') {
      this.unlistenMedia = window.yzqxy?.onMediaCommand((command) => this.handleMediaCommand(command));
      this.unlistenMediaSeek = window.yzqxy?.onMediaSeek(({ trackId, seconds }) => {
        if (trackId === this.state.track?.id) this.seek(seconds);
      });
    }
    this.setupMediaSession();
    void this.restoreOutput();
    void this.checkAudioOutputs();
    navigator.mediaDevices?.addEventListener?.('devicechange',this.deviceChanged);
  }

  get currentTimeMs(): number {
    return this.audio.currentTime * 1000;
  }

  get activeAudioUrl(): string {
    return this.audio.currentSrc || this.audio.src || this.state.track?.audioUrl || '';
  }

  get snapshot(): PlayerState {
    return this.state;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  subscribeMeta(listener: Listener): () => void {
    this.metaListeners.add(listener);
    listener(this.state);
    return () => this.metaListeners.delete(listener);
  }

  subscribeClock = (listener: () => void): (() => void) => {
    this.clockListeners.add(listener);
    return () => { this.clockListeners.delete(listener); };
  };

  subscribeLifecycle(listener: (event: PlaybackLifecycle) => void): () => void {
    this.lifecycleListeners.add(listener);
    return () => { this.lifecycleListeners.delete(listener); };
  }

  setNavigationHandler(handler?: (reason: 'next' | 'ended' | 'previous') => Promise<void>): void { this.navigation = handler; }
  setResumeHandler(handler?: () => Promise<boolean>): void { this.resumeHandler = handler; }

  private emitLifecycle(type: PlaybackLifecycle['type']): void {
    this.lifecycleListeners.forEach(listener => listener({ type, track: this.state.track }));
  }

  retainCurrentTrack(): void {
    const track = this.state.track;
    this.update({ queue: track ? [track] : [], queueIndex: track ? 0 : -1 });
    this.history = [];
    this.shufflePool.clear();
    this.persistQueue();
  }

  syncRoamingQueue(upcoming: Track[],previous:Track[]=[]): void {
    const track = this.state.track;
    const past=previous.filter(item=>item.id!==track?.id).slice(-3),used=new Set([...past.map(song=>song.id),track?.id]);
    this.update({ queue: track ? [...past,track, ...upcoming.filter(item => !used.has(item.id))] : upcoming, queueIndex: track ? past.length : -1 });
    this.persistQueue();
  }

  setTrackResolver<T extends Track>(resolver: ((track: T, failedAttempts: readonly string[], report: (progress: SourceProgress) => void, signal: AbortSignal) => Promise<T>) | undefined): void {
    this.invalidatePreload();
    this.trackResolver = resolver ? (track, failedAttempts, report, signal) => resolver(track as T, failedAttempts, report, signal) : undefined;
  }

  invalidatePreload(): void {
    this.preloadAbort?.abort();
    this.preloadAbort = undefined;
    this.preloadingId = undefined;
    this.preloadedNext = undefined;
  }

  private flushSourceProgress(): void {
    this.sourceProgressTimer = undefined;
    const activity = this.pendingSourceActivity;
    this.pendingSourceActivity = undefined;
    if (!activity) return;
    const current = this.state.sourceActivity;
    if (current?.phase === activity.phase && current.message === activity.message && current.detail === activity.detail) return;
    this.update({ sourceActivity: activity });
  }

  private clearPendingSourceProgress(): void {
    if (this.sourceProgressTimer !== undefined) clearTimeout(this.sourceProgressTimer);
    this.sourceProgressTimer = undefined;
    this.pendingSourceActivity = undefined;
  }

  private reportSource(progress: SourceProgress): void {
    const activity: SourceActivity = {
      ...progress,
      startedAt: this.state.sourceActivity?.startedAt ?? this.pendingSourceActivity?.startedAt ?? Date.now(),
    };
    this.pendingSourceActivity = activity;
    if (progress.phase === 'failed' || !this.state.sourceActivity) {
      if (this.sourceProgressTimer !== undefined) clearTimeout(this.sourceProgressTimer);
      this.flushSourceProgress();
      return;
    }
    if (this.sourceProgressTimer !== undefined) return;
    this.sourceProgressTimer = setTimeout(() => this.flushSourceProgress(), 120);
  }

  private invalidateSelection(keepSourceActivity = false): void {
    this.cancelMetadataWait?.();
    this.selectionToken += 1;
    this.update({selectionRevision:this.selectionToken});
    this.sourceAbort?.abort();
    this.sourceAbort = undefined;
    this.clearMediaWait();
    if (!keepSourceActivity) {
      this.playbackRequested = false;
      this.lastRetryDetail = undefined;
      this.clearPendingSourceProgress();
      this.update({ sourceActivity: undefined });
    }
  }

  private failSource(message: string): void {
    this.cancelMetadataWait?.();
    this.playbackRequested = false;
    this.clearMediaWait();
    if (this.state.track?.source === 'custom') this.reportSource({ phase: 'failed', message: /超时|timeout/i.test(message) ? '连接超时，暂时无法播放' : '暂时没有可播放的资源', detail: /没有启用/.test(message) ? '请先添加或启用音乐源，再重新播放' : message });
    this.update({ playing: false, error: message });
    this.emitLifecycle('failure');
  }

  private clearMediaWait(): void {
    clearTimeout(this.mediaWaitTimer);this.mediaWaitTimer=undefined;
  }

  private armMediaWait(request: number): void {
    // Repeated waiting events must not postpone the same stalled candidate forever.
    if(this.mediaWaitTimer!==undefined)return;
    const bufferedEnd=()=>{try{const ranges=this.audio.buffered;return ranges.length?ranges.end(ranges.length-1):0;}catch{return 0;}};
    const mark=bufferedEnd(),readyState=this.audio.readyState;
    this.mediaWaitTimer=setTimeout(()=>{
      this.mediaWaitTimer=undefined;
      if(request!==this.playbackToken||!this.playbackRequested||this.state.track?.source!=='custom')return;
      // Bytes or readyState advancing means the stream is slow rather than stalled:
      // re-arm one window per observed progress. The two-minute resolve budget
      // still bounds the whole attempt.
      if(bufferedEnd()>mark||this.audio.readyState>readyState){this.armMediaWait(request);return;}
      if(this.retryMediaSource('音频等待超过18秒，已跳过，正在尝试备用连接'))return;
      this.audio.pause();this.failSource('音频连接超时，暂时无法播放，请更换歌曲或音源。');
    },18000);
  }

  private update(patch: Partial<PlayerState>): void {
    const previous = this.state;
    if (patch.queue && patch.queue !== previous.queue) {
      const cached = this.preloadedNext;
      if (cached && !patch.queue.includes(cached.candidate)) this.invalidatePreload();
      else if (this.preloadAbort && !cached) this.invalidatePreload();
    }
    const keys = Object.keys(patch) as (keyof PlayerState)[];
    const metaChanged = keys.some(key => key !== 'position' && patch[key] !== previous[key]);
    const clockChanged = ('position' in patch && patch.position !== previous.position)
      || ('duration' in patch && patch.duration !== previous.duration);
    this.state = { ...previous, ...patch };
    this.listeners.forEach((listener) => listener(this.state));
    if (metaChanged) this.metaListeners.forEach((listener) => listener(this.state));
    if (clockChanged || metaChanged) this.clockListeners.forEach((listener) => listener());
    this.updateMediaPosition();
  }

  private maybePreloadNext(position: number, duration: number): void {
    if (!this.state.playing || this.state.shuffle || this.navigation || !this.trackResolver) return;
    if (!Number.isFinite(duration) || duration <= 20 || duration - position > 15 || duration - position < 0.4) return;
    if (this.state.repeat === 'one' || this.state.queue.length < 2) return;
    const nextIndex = this.state.queueIndex + 1 < this.state.queue.length
      ? this.state.queueIndex + 1
      : this.state.repeat === 'all' ? 0 : -1;
    if (nextIndex < 0) return;
    const candidate = this.state.queue[nextIndex];
    if (!candidate || candidate.source !== 'custom' || candidate.audioUrl) return;
    if (this.preloadingId === candidate.id || (this.preloadedNext?.candidate === candidate && Date.now() < this.preloadedNext.expiresAt)) return;
    this.preloadAbort?.abort();
    const controller = new AbortController();
    this.preloadAbort = controller;
    this.preloadingId = candidate.id;
    void this.trackResolver(candidate, [], () => {}, controller.signal).then(resolved => {
      if (!controller.signal.aborted && resolved.audioUrl) {
        this.preloadedNext = { candidate, resolved, expiresAt: Date.now() + 90_000 };
      }
    }).catch(() => {}).finally(() => {
      if (this.preloadAbort === controller) { this.preloadingId = undefined; this.preloadAbort = undefined; }
    });
  }

  private updateClock(): void {
    if(this.practice&&this.practice.trackId===this.state.track?.id&&this.audio.currentTime>=this.practice.end&&this.audio.readyState>=2){this.audio.currentTime=this.practice.start;}
    this.emitLifecycle('tick');
    if (this.pendingSeek?.token === this.selectionToken && this.audio.readyState >= HTMLMediaElement.HAVE_METADATA && Math.abs(this.audio.currentTime - this.pendingSeek.seconds) < 0.15) this.pendingSeek = undefined;
    const pending = this.pendingSeek?.token === this.selectionToken ? this.pendingSeek : undefined;
    const position = pending?.seconds ?? (Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : 0);
    const duration = Number.isFinite(this.audio.duration) ? this.audio.duration : this.state.track?.duration ?? 0;
    if (Math.abs(position - this.state.position) > 0.1 || duration !== this.state.duration) {
      this.update({ position, duration });
      this.maybePreloadNext(position, duration);
    }
  }

  private persistQueue(): void {
    savePreference('yzqxy.queue', {
      ids: this.state.queue.map((track) => track.id),
      index: this.state.queueIndex,
      online: this.state.queue
        .filter((track) => track.source === 'online' || track.source === 'custom')
        .map((track) => ({ ...track, audioUrl: '', playbackProviderId: undefined, playbackQuality: undefined })),
    });
  }

  restoreQueue(tracks: Track[]): void {
    const saved = readPreference<{ ids: string[]; index: number; online?: Track[] } | null>('yzqxy.queue', null);
    if (!saved || !Array.isArray(saved.ids)) return;
    const byId = new Map(tracks.map((track) => [track.id, track]));
    for (const online of Array.isArray(saved.online) ? saved.online : []) {
      if ((online?.source === 'online' || online?.source === 'custom') && typeof online.id === 'string'
        && typeof online.title === 'string' && typeof online.artist === 'string') {
        byId.set(online.id, { ...online, audioUrl: '', playbackProviderId: undefined, playbackQuality: undefined });
      }
    }
    const queue = saved.ids.map((id) => byId.get(id)).filter((track): track is Track => Boolean(track));
    if (queue.length === 0) return;
    const queueIndex = Math.max(0, Math.min(queue.length - 1, Number.isInteger(saved.index) ? saved.index : 0));
    const track = queue[queueIndex];
    this.playbackToken += 1;
    this.invalidateSelection();
    this.failedAttempts.clear();
    this.pendingSeek = undefined;
    this.setAudioSource(track.audioUrl);
    this.update({ queue, queueIndex, track, position: 0, duration: track.duration, playing: false, error: undefined });
    this.updateMediaMetadata();
  }

  setQueue(queue: Track[], startIndex = 0): void {
    this.stopPreview(false);this.practice=undefined;this.audio.playbackRate=1;
    this.skippedReplacements.clear();
    const entries = queue.map(track => track.source === 'custom' ? { ...track, audioUrl: '', playbackProviderId: undefined, playbackQuality: undefined } : track);
    this.history = [];
    this.shufflePool.clear();
    this.playbackToken += 1;
    this.invalidateSelection();
    this.failedAttempts.clear();
    this.pendingSeek = undefined;
    if (entries.length === 0) {
      this.audio.pause();
      this.setAudioSource('');
      this.update({ queue: [], queueIndex: -1, track: undefined, position: 0, duration: 0, error: undefined });
    } else {
      const queueIndex = Math.max(0, Math.min(entries.length - 1, startIndex));
      const track = entries[queueIndex];
      this.audio.pause();
      this.setAudioSource(track.audioUrl);
      this.update({ queue: entries, queueIndex, track, position: 0, duration: track.duration, playing: false, error: undefined });
      this.updateMediaMetadata();
    }
    this.persistQueue();
  }

  async playTrack(track: Track, queue?: Track[], origin: 'manual' | 'roaming' = 'manual'): Promise<void> {
    if (track.availability === 'unavailable' && track.source === 'local') throw new Error('这是对方的本地歌曲。请先导入同名、同歌手的音频，再重新导入歌单进行匹配。');
    if (origin === 'manual') this.emitLifecycle('manual');
    if (queue) {
      const index = queue.findIndex((item) => item.id === track.id);
      const nextQueue = index >= 0
        ? queue.map((item, itemIndex) => itemIndex === index && track.audioUrl ? track : item)
        : [track, ...queue];
      this.setQueue(nextQueue, index >= 0 ? index : 0);
    } else {
      const index = this.state.queue.findIndex((item) => item.id === track.id);
      if (index < 0) {
        const nextQueue = [...this.state.queue, track];
        this.setQueue(nextQueue, nextQueue.length - 1);
      } else if (index !== this.state.queueIndex || this.state.track?.id !== track.id) {
        this.select(index);
      }
    }
    this.emitLifecycle('selected');
    await this.play(false, origin === 'roaming');
  }

  private select(index: number): void {
    this.stopPreview(false);this.practice=undefined;this.audio.playbackRate=1;
    const selected = this.state.queue[index];
    const track = selected?.source === 'custom' ? { ...selected, audioUrl: '', playbackProviderId: undefined, playbackQuality: undefined } : selected;
    if (!track) return;
    this.playbackToken += 1;
    this.audio.pause();
    this.invalidateSelection();
    this.failedAttempts.clear();
    this.setAudioSource(track.audioUrl);
    this.update({ track, queueIndex: index, position: 0, duration: track.duration, playing: false, error: undefined });
    this.persistQueue();
    this.updateMediaMetadata();
  }

  async play(isRetry = false, bypassResume = false): Promise<void> {
    void this.stopPreview(false);
    if (!isRetry && !bypassResume && this.resumeHandler && await this.resumeHandler()) return;
    if (!this.state.track) return;
    if(this.state.track.source==='local'&&this.state.track.availability==='unavailable'){this.update({playing:false,error:'这是对方的本地歌曲，请先导入同名、同歌手的音频，再重新导入歌单进行匹配。'});return;}
    if (!isRetry && this.state.error && this.state.track.source === 'custom') {
      const resumeAt=this.state.position;
      this.failedAttempts.clear();
      this.invalidateSelection();
      this.pendingSeek=resumeAt>0?{token:this.selectionToken,seconds:resumeAt}:undefined;
      const track = { ...this.state.track, audioUrl: '', playbackProviderId: undefined, playbackQuality: undefined };
      this.setAudioSource('');
      this.update({ track });
    }
    const request = ++this.playbackToken;
    this.playbackRequested = true;
    this.update({ error: undefined });
    if (this.state.track.source === 'custom') this.reportSource({ phase: isRetry ? 'switching' : 'connecting', message: isRetry ? '正在尝试备用连接' : '正在准备播放', detail: isRetry ? (this.lastRetryDetail || this.state.sourceActivity?.detail) : '优先读取缓存，再连接可用资源' });
    try {
      if (!(await this.ensureAudioSource())) return;
      if (request !== this.playbackToken) return;
      if (this.state.track?.source === 'custom') {
        this.reportSource({ phase: 'buffering', message: '资源已就绪，正在加载音频' });
        this.armMediaWait(request);
      }
      if(!(await this.waitForAudioMetadata(request))||request!==this.playbackToken)return;
      if(this.rejectShortAudio())return;
      await this.audio.play();
      if (request === this.playbackToken) {
        this.clearMediaWait();
        this.update({ sourceActivity: undefined });
      }
    } catch (error) {
      if (request !== this.playbackToken) return;
      if(error&&typeof error==='object'&&'code'in error&&error.code==='AUTOMATIC_REPLACEMENT_UNAVAILABLE'){
        this.skippedReplacements.add(this.state.track?.id||'');
        const queue=this.state.queue,start=this.state.queueIndex;
        for(let step=1;step<queue.length;step++){
          const next=start+step;if(next>=queue.length&&this.state.repeat==='off')break;
          const at=next%queue.length;if(this.skippedReplacements.has(queue[at].id))continue;
          this.select(at);void this.play();return;
        }
        this.failSource('当前队列没有可播放的歌曲；每首最多尝试3个结果，可更换音乐源后重试');return;
      }
      if (this.retryMediaSource()) return;
      const message = this.state.track?.source === 'custom' && error instanceof DOMException && error.name === 'NotSupportedError'
        ? '音乐源返回的音频无法加载。请重试或更换音乐源。'
        : error instanceof Error ? error.message : '无法开始播放';
      this.failSource(message);
    }
  }

  private waitForAudioMetadata(request:number):Promise<boolean>{
    if(this.state.track?.source!=='custom'||!(Number(this.state.track.duration)>=60)||this.audio.readyState>=HTMLMediaElement.HAVE_METADATA)return Promise.resolve(true);
    this.cancelMetadataWait?.();
    return new Promise(resolve=>{
      const finish=(ready:boolean)=>{this.audio.removeEventListener('loadedmetadata',readyMetadata);this.audio.removeEventListener('durationchange',readyMetadata);this.audio.removeEventListener('error',failed);if(this.cancelMetadataWait===cancel)this.cancelMetadataWait=undefined;resolve(ready&&request===this.playbackToken);};
      const readyMetadata=()=>{if(this.audio.readyState>=HTMLMediaElement.HAVE_METADATA)finish(true);};
      const failed=()=>finish(false),cancel=()=>finish(false);
      this.cancelMetadataWait=cancel;this.audio.addEventListener('loadedmetadata',readyMetadata);this.audio.addEventListener('durationchange',readyMetadata);this.audio.addEventListener('error',failed);
    });
  }

  private rejectShortAudio():boolean{
    const track=this.state.track,actual=this.audio.duration,expected=Number(track?.duration);
    if(!this.playbackRequested||track?.source!=='custom'||!track.audioUrl||!(expected>=60)||this.audio.readyState<HTMLMediaElement.HAVE_METADATA||!Number.isFinite(actual)||actual<=0||actual>=Math.min(35,expected*.35))return false;
    this.audio.pause();this.failedAttempts.add('short-audio');
    const detail=`上一来源仅返回约 ${Math.round(actual)} 秒试听或错误音频，已跳过并切换其他音乐源`;
    if(!this.retryMediaSource(detail,true))this.failSource('未找到完整音频；已拒收试听或错误提示音频，请更换歌曲或音源');
    return true;
  }

  private retryMediaSource(detail = '刚才的音频未能加载，正在自动尝试备用方案', wholeProvider = false): boolean {
    const track = this.state.track;
    const provider = track?.playbackProviderId;
    const attempt = track?.replacementPlayback?`replacement:${track.replacementPlayback}`:track?.playbackQuality ? `${provider}:${track.playbackQuality}` : provider;
    if (track?.source !== 'custom' || !attempt || this.failedAttempts.has(attempt)) return false;
    this.failedAttempts.add(attempt);
    if (wholeProvider && provider && !track?.replacementPlayback) this.failedAttempts.add(provider);
    this.lastRetryDetail = detail;
    this.playbackToken += 1;
    this.invalidateSelection(true);
    this.reportSource({ phase: 'switching', message: '正在尝试备用连接', detail });
    const position = this.state.position;
    this.pendingSeek = position > 0 ? { token: this.selectionToken, seconds: position } : undefined;
    this.setAudioSource('');
    this.update({ track: { ...track, audioUrl: '', playbackProviderId: undefined, playbackQuality: undefined }, playing: false, error: undefined });
    void this.play(true);
    return true;
  }

  private setAudioSource(audioUrl: string): void {
    if (audioUrl) {
      if(this.sound.enabled&&/^(yzqxy:|blob:)/.test(audioUrl)){this.audio.crossOrigin='anonymous';void this.audioGraph.apply(this.sound).catch(()=>{});}
      this.audio.src=audioUrl;
    }
    else this.audio.removeAttribute('src');
    this.audio.load();
  }

  private ensureAudioSource(): Promise<boolean> {
    const selected = this.state.track;
    if (!selected) return Promise.resolve(false);
    if (selected.audioUrl) return Promise.resolve(true);
    if (this.preloadedNext && this.preloadedNext.candidate === this.state.queue[this.state.queueIndex] && Date.now() < this.preloadedNext.expiresAt && this.failedAttempts.size === 0) {
      const resolved = this.preloadedNext.resolved;
      this.preloadedNext = undefined;
      const index = this.state.queueIndex;
      const queue = [...this.state.queue];
      if (index >= 0 && queue[index]?.id === selected.id) queue[index] = resolved;
      this.setAudioSource(resolved.audioUrl);
      this.update({ track: resolved, queue, duration: resolved.duration || selected.duration, error: undefined });
      this.persistQueue();
      this.updateMediaMetadata();
      return Promise.resolve(true);
    }
    if (!this.trackResolver) {
      this.failSource('无法取得这首歌的播放地址');
      return Promise.resolve(false);
    }
    const token = this.selectionToken;
    if (this.resolvingSource?.token === token) return this.resolvingSource.pending;
    const index = this.state.queueIndex;
    const controller = new AbortController();
    this.sourceAbort = controller;
    const pending = (async () => {
      const resolved = await this.trackResolver!(selected, [...this.failedAttempts], progress => {
        if (token === this.selectionToken && this.state.track?.id === selected.id && !controller.signal.aborted) this.reportSource(progress);
      }, controller.signal);
      if (token !== this.selectionToken || this.state.track?.id !== selected.id) return false;
      if (!resolved.audioUrl) {
        this.failSource('这首歌暂时无法播放');
        return false;
      }
      if(this.practice&&(String(selected.replacementPlayback||'')!==String(resolved.replacementPlayback||'')||String(selected.playbackProviderId||'')!==String(resolved.playbackProviderId||''))){this.practice=undefined;this.audio.playbackRate=1;}
      const queue = [...this.state.queue];
      if (index >= 0 && queue[index]?.id === selected.id) queue[index] = resolved;
      this.setAudioSource(resolved.audioUrl);
      this.update({ track: resolved, queue, duration: resolved.duration || selected.duration, error: undefined });
      this.persistQueue();
      this.updateMediaMetadata();
      return true;
    })();
    this.resolvingSource = { token, pending };
    void pending.then(
      () => { if (this.resolvingSource?.pending === pending) { this.resolvingSource = undefined; this.sourceAbort = undefined; } },
      () => { if (this.resolvingSource?.pending === pending) { this.resolvingSource = undefined; this.sourceAbort = undefined; } },
    );
    return pending;
  }

  pause(internal = false): void {
    void this.stopPreview(false);
    this.skippedReplacements.clear();
    if (!internal) this.emitLifecycle('pause-request');
    this.playbackToken += 1;
    this.invalidateSelection();
    this.audio.pause();
    this.audioGraph.suspend?.();
  }

  toggle(): void {
    if (this.state.playing || this.playbackRequested) this.pause();
    else void this.play();
  }

  private refillShufflePool(): void {
    this.shufflePool.clear();
    this.state.queue.forEach((_track, index) => {
      if (index !== this.state.queueIndex) this.shufflePool.add(index);
    });
  }

  async next(fromEnded = false): Promise<void> {
    if(fromEnded&&this.state.repeat==='one'){this.seek(0);await this.play();return;}
    if (this.navigation) { await this.navigation(fromEnded ? 'ended' : 'next'); return; }
    this.emitLifecycle(fromEnded ? 'ended' : 'skip');
    if (this.state.queue.length === 0) return;
    let nextIndex = -1;
    if (this.state.shuffle && this.state.queue.length > 1) {
      if (this.shufflePool.size === 0) {
        if (fromEnded && this.state.repeat === 'off') {
          this.update({ playing: false });
          return;
        }
        this.refillShufflePool();
      }
      const choices = [...this.shufflePool];
      nextIndex = choices[Math.floor(Math.random() * choices.length)];
      this.shufflePool.delete(nextIndex);
      this.history.push(this.state.queueIndex);
      if (this.history.length > 300) this.history.shift();
    } else {
      nextIndex = this.state.queueIndex + 1;
      if (nextIndex >= this.state.queue.length) {
        if (this.state.repeat === 'off' && fromEnded) {
          this.update({ playing: false });
          return;
        }
        nextIndex = 0;
      }
    }
    this.select(nextIndex);
    await this.play();
  }

  async previous(): Promise<void> {
    if (this.navigation) { await this.navigation('previous'); return; }
    if (this.state.queue.length === 0) return;
    if (this.state.position > 3) {
      this.seek(0);
      return;
    }
    let index: number;
    if (this.state.shuffle && this.history.length > 0) {
      this.shufflePool.add(this.state.queueIndex);
      index = this.history.pop()!;
    } else {
      index = this.state.queueIndex <= 0 ? this.state.queue.length - 1 : this.state.queueIndex - 1;
    }
    this.select(index);
    await this.play();
  }

  private async onEnded(): Promise<void> {
    if(this.practice&&this.practice.trackId===this.state.track?.id){this.seek(this.practice.start);await this.play();return;}
    await this.next(true);
  }

  practiceState(){return {loop:this.practice?{...this.practice}:null,rate:this.audio.playbackRate,preview:!!this.preview};}
  configurePractice(args:{enabled?:boolean;start?:number;end?:number;rate?:number;expected?:Partial<Track>&{recordingId?:string;recordingIdentity?:string}}){
    if(args.expected&&(['id','remoteId','replacementPlayback','playbackProviderId'] as const).some(key=>String(args.expected?.[key]||'')!==String(this.state.track?.[key]||'')))throw Error('歌曲版本已变化，请重新选择练习片段');
    if(args.expected?.recordingId!==undefined&&args.expected.recordingId!==String(this.state.track?.playbackRecording?.remoteId||''))throw Error('歌曲版本已变化，请重新选择练习片段');
    if(args.expected?.recordingIdentity!==undefined&&args.expected.recordingIdentity!==this.currentRecordingIdentity())throw Error('歌曲版本已变化，请重新选择练习片段');
    if(args.rate!==undefined&&(!Number.isFinite(args.rate)||args.rate<.5||args.rate>1.5))throw Error('练习速度范围为 0.5–1.5 倍');
    if(args.enabled===false)this.practice=undefined;
    else if(args.enabled){const {start,end}=args;if(!this.state.track||!Number.isFinite(start)||!Number.isFinite(end)||start!<0||end!-start!<.5||this.state.duration>0&&end!>this.state.duration)throw Error('请选择有效的 A–B 区间（至少半秒）');this.practice={trackId:this.state.track.id,start:start!,end:end!};if(this.state.position<start!||this.state.position>=end!)this.seek(start!);}
    if(args.rate!==undefined)this.audio.playbackRate=args.rate;return this.practiceState();
  }
  async previewVersion(track:Track,start=0,length=20){
    if(this.navigation)throw Error('请先暂停并结束漫游，再进行版本试听');
    if(!this.trackResolver&&track.source==='custom')throw Error('播放解析尚未就绪');
    if(!Number.isFinite(start)||start<0||!Number.isFinite(length)||length<1||length>30)throw Error('试听片段无效');
    const resume=this.preview?.resume??(this.state.playing||this.playbackRequested),position=this.preview?.position??this.state.position;await this.stopPreview(false);this.pause(true);
    const audio=new Audio();audio.volume=this.state.volume;audio.muted=this.state.muted;
    const session={audio,abort:new AbortController(),owner:this.selectionToken,resume,position,start,end:start+length};this.preview=session;
    const finish=()=>{if(this.preview===session)void this.stopPreview(true);};audio.addEventListener('ended',finish);audio.addEventListener('timeupdate',()=>{if(audio.currentTime>=session.end)finish();});audio.addEventListener('error',finish);
    try{const candidate={...track,playlistId:undefined,replacement:undefined,replacementPlayback:undefined};const resolved=candidate.source==='custom'?await this.trackResolver!(candidate,[],()=>{},session.abort.signal):candidate;if(this.preview!==session||session.abort.signal.aborted)return this.practiceState();if(!resolved.audioUrl)throw Error('此版本没有可播放地址');audio.src=resolved.audioUrl;audio.addEventListener('loadedmetadata',()=>{if(this.preview===session)audio.currentTime=Math.min(session.start,Number.isFinite(audio.duration)?Math.max(0,audio.duration-.1):session.start);},{once:true});await audio.play();return this.practiceState();}catch(error){if(this.preview===session)await this.stopPreview(true);throw error;}
  }
  async stopPreview(restore=true){const session=this.preview;if(!session)return this.practiceState();this.preview=undefined;session.abort.abort();session.audio.pause();session.audio.removeAttribute('src');session.audio.load();if(restore&&session.owner===this.selectionToken){if(session.position>0)this.pendingSeek={token:this.selectionToken,seconds:session.position};if(session.resume)await this.play(false,true);}return this.practiceState();}

  private currentRecordingIdentity():string {const track=this.state.track?.playbackRecording||this.state.track;return `${track?.source||'custom'}\0${track?.providerId||''}\0${track?.remoteId||track?.id||''}`;}
  seek(seconds: number,expected?:{selectionRevision?:number;id:string;recordingIdentity:string}): void {
    if(expected&&(expected.selectionRevision!==this.state.selectionRevision||expected.id!==this.state.track?.id||expected.recordingIdentity!==this.currentRecordingIdentity()))throw Error('当前歌曲已变化，未修改新歌曲的进度');
    void this.stopPreview(false);
    if (!this.state.track || !Number.isFinite(seconds)) return;
    const maximum = Number.isFinite(this.audio.duration) ? this.audio.duration : this.state.duration;
    const target = Math.max(0, Math.min(seconds, maximum || seconds));
    if (!this.audio.currentSrc && !this.state.track.audioUrl) {
      const token = this.selectionToken;
      this.pendingSeek = { token, seconds: target };
      this.update({ position: target });
      void this.ensureAudioSource().then(ok => {
        if (!ok && this.pendingSeek?.token === token) { this.pendingSeek = undefined; this.updateClock(); }
      }).catch(() => {
        if (this.pendingSeek?.token === token) { this.pendingSeek = undefined; this.updateClock(); }
      });
      return;
    }
    this.pendingSeek = { token: this.selectionToken, seconds: target };
    try { this.audio.currentTime = target; } catch { /* Apply after metadata arrives. */ }
    this.updateClock();
  }

  setVolume(value: number): void {
    const volume = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
    this.audio.volume = volume;
    this.update({ volume });
    savePreference('yzqxy.volume', volume);
  }

  setMuted(muted: boolean): void {
    this.audio.muted = muted;
    this.update({ muted });
    savePreference('yzqxy.muted', muted);
  }

  toggleMute(): void {
    this.setMuted(!this.state.muted);
  }

  setPlaybackMode(shuffle: boolean, repeat: RepeatMode): void {
    if (this.state.shuffle === shuffle && this.state.repeat === repeat) return;
    if (this.state.shuffle !== shuffle) {
      this.history = [];
      this.shufflePool.clear();
      savePreference('yzqxy.shuffle', shuffle);
    }
    if (this.state.repeat !== repeat) savePreference('yzqxy.repeat', repeat);
    this.update({ shuffle, repeat });
  }

  setShuffle(shuffle: boolean): void {
    this.history = [];
    this.shufflePool.clear();
    this.update({ shuffle });
    savePreference('yzqxy.shuffle', shuffle);
  }

  setRepeat(repeat: RepeatMode): void {
    this.update({ repeat });
    savePreference('yzqxy.repeat', repeat);
  }

  cycleRepeat(): void {
    const next: Record<RepeatMode, RepeatMode> = { off: 'all', all: 'one', one: 'off' };
    this.setRepeat(next[this.state.repeat]);
  }

  editQueue(operation: string, args: { expected?: string[]; track?: Track; tracks?: Track[]; ids?: string[]; from?: number; to?: number }): void {
    const previous=this.state.queue, current=this.state.track;
    if(args.expected && JSON.stringify(args.expected)!==JSON.stringify(previous.map(song=>song.id)))throw Error('队列已变化，请重新操作');
    let queue=[...previous];
    if(operation==='next'||operation==='enqueue'){
      const track=args.track;if(!track?.id)throw Error('歌曲无效');
      if(track.id===current?.id)return;
      queue=queue.filter(song=>song.id!==track.id);
      const at=operation==='next'?Math.max(0,queue.findIndex(song=>song.id===current?.id)+1):queue.length;
      queue.splice(at,0,track);
    }else if(operation==='move'){
      const from=args.from!,to=args.to!;if(!Number.isInteger(from)||!Number.isInteger(to)||from<0||to<0||from>=queue.length||to>=queue.length)throw Error('队列位置无效');
      queue.splice(to,0,...queue.splice(from,1));
    }else if(operation==='remove')queue=queue.filter(song=>!args.ids?.includes(song.id));
    else if(operation==='restore'){if(!Array.isArray(args.tracks))throw Error('队列无效');queue=args.tracks;}
    else throw Error('未知队列操作');
    if(new Set(queue.map(song=>song.id)).size!==queue.length)throw Error('队列包含重复歌曲');
    const at=queue.findIndex(song=>song.id===current?.id);
    if(current&&at<0){const resume=this.state.playing||this.playbackRequested;this.setQueue(queue,Math.min(this.state.queueIndex,queue.length-1));if(resume&&queue.length)void this.play();return;}
    this.update({queue,queueIndex:at});this.history=[];this.shufflePool.clear();this.persistQueue();
  }
  private async restoreOutput(check=false){
    const audio=this.audio as HTMLAudioElement & {setSinkId?:(id:string)=>Promise<void>};if(!audio.setSinkId)return;
    try{if(check&&this.sound.output!=='default'&&!(await this.outputDevices()).some(device=>device.deviceId===this.sound.output)){this.sound={...this.sound,output:'default'};savePreference('zenix.audio',this.sound);window.dispatchEvent(new CustomEvent('zenix-audio-notice',{detail:'音频设备已断开，已跟随系统默认输出'}));}await audio.setSinkId(this.sound.output==='default'?'':this.sound.output);await this.audioGraph.output(this.sound.output);}catch{this.sound={...this.sound,output:'default'};await audio.setSinkId('').catch(()=>{});await this.audioGraph.output('default').catch(()=>{});}
  }
  audioSettings(): AudioSettings { return {...this.sound,gains:[...this.sound.gains]}; }
  async testOutput(){
    const context=new AudioContext();try{const output=this.sound.output;if(output!=='default'){const target=context as AudioContext&{setSinkId?:(id:string)=>Promise<void>};if(!target.setSinkId)throw Error('当前环境无法测试指定设备');await target.setSinkId(output);}await context.resume();const tone=context.createOscillator(),gain=context.createGain();gain.gain.value=.08;tone.frequency.value=440;tone.connect(gain);gain.connect(context.destination);await new Promise<void>(resolve=>{tone.onended=()=>resolve();tone.start();tone.stop(context.currentTime+.25);});}finally{await context.close();}
  }
  async outputDevices(){if(!navigator.mediaDevices?.enumerateDevices)throw Error('当前环境不支持输出设备选择');return (await navigator.mediaDevices.enumerateDevices()).filter(item=>item.kind==='audiooutput').map(({deviceId,label})=>({deviceId,label}));}
  async configureAudio(value:AudioSettings):Promise<AudioSettings>{
    const next=validateAudio(value),previous=this.sound;
    const audio=this.audio as HTMLAudioElement & {setSinkId?:(id:string)=>Promise<void>};
    if(next.enabled&&audio.src&&!/^(yzqxy:|blob:)/.test(audio.src))throw Error('此直接链接不支持安全接入均衡器，请使用已导入的音乐源或本地音频');
    if(next.output!==previous.output){if(!audio.setSinkId)throw Error('当前系统不支持应用内选择输出设备');await audio.setSinkId(next.output==='default'?'':next.output);}
    if(next.enabled&&audio.src&&audio.crossOrigin!=='anonymous'){
      const position=audio.currentTime,resume=!audio.paused;audio.crossOrigin='anonymous';this.pendingSeek={token:this.selectionToken,seconds:position};audio.load();if(resume)await audio.play();
    }
    try{await this.audioGraph.apply(next);}catch(error){if(next.output!==previous.output)await audio.setSinkId?.(previous.output==='default'?'':previous.output).catch(()=>{});await this.audioGraph.apply(previous).catch(()=>{});throw error;}
    this.sound=next;savePreference('zenix.audio',next);return this.audioSettings();
  }
  enqueue(track: Track): void { this.editQueue('enqueue',{track}); }
  playNext(track: Track): void { this.editQueue('next',{track});if(!this.state.track)void this.playTrack(track); }

  removeFromQueue(index: number): void {
    if (index < 0 || index >= this.state.queue.length) return;
    const queue = [...this.state.queue];
    queue.splice(index, 1);
    if (index === this.state.queueIndex) {
      const resume = this.state.playing || this.playbackRequested;
      if (queue.length === 0) this.setQueue([]);
      else {
        this.setQueue(queue, Math.min(index, queue.length - 1));
        if (resume) void this.play();
      }
      return;
    }
    const queueIndex = index < this.state.queueIndex ? this.state.queueIndex - 1 : this.state.queueIndex;
    this.update({ queue, queueIndex });
    this.shufflePool.clear();
    this.history = [];
    this.persistQueue();
  }

  clearQueue(): void {
    this.setQueue([]);
  }

  private setupMediaSession(): void {
    if (!('mediaSession' in navigator)) return;
    const session = navigator.mediaSession;
    session.setActionHandler('play', () => void this.play());
    session.setActionHandler('pause', () => this.pause());
    session.setActionHandler('previoustrack', () => void this.previous());
    session.setActionHandler('nexttrack', () => void this.next());
    session.setActionHandler('seekto', (details) => {
      if (typeof details.seekTime === 'number') this.seek(details.seekTime);
    });
    session.setActionHandler('seekbackward', (details) => this.seek(this.state.position - (details.seekOffset ?? 10)));
    session.setActionHandler('seekforward', (details) => this.seek(this.state.position + (details.seekOffset ?? 10)));
  }

  private updateMediaMetadata(): void {
    if (!('mediaSession' in navigator) || !this.state.track) return;
    const track = this.state.track;
    const metadata = { title: track.title, artist: track.artist, album: track.album ?? '' };
    try {
      const cover = trackCoverUrl(track);
      navigator.mediaSession.metadata = new MediaMetadata({ ...metadata, artwork: cover ? [{ src: cover }] : [] });
    } catch {
      // Optional OS artwork support must never interrupt selecting/playing audio.
      try { navigator.mediaSession.metadata = new MediaMetadata(metadata); } catch {}
    }
  }

  private updateMediaPosition(): void {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.playbackState = this.state.playing ? 'playing' : 'paused';
    if (this.state.duration > 0 && Number.isFinite(this.state.duration)) {
      try {
        navigator.mediaSession.setPositionState({
          duration: this.state.duration,
          position: Math.min(this.state.position, this.state.duration),
          playbackRate: this.audio.playbackRate,
        });
      } catch {
        // Some media backends reject position updates before metadata is ready.
      }
    }
  }

  private handleMediaCommand(command: MediaCommand): void {
    switch (command) {
      case 'play-pause': this.toggle(); break;
      case 'play': void this.play(); break;
      case 'pause': this.pause(); break;
      case 'next': void this.next(); break;
      case 'previous': void this.previous(); break;
    }
  }

  dispose(): void {
    void this.stopPreview(false);
    this.playbackToken += 1;
    this.invalidateSelection();
    this.unlistenMedia?.();
    this.unlistenMediaSeek?.();
    this.outputRevision++;navigator.mediaDevices?.removeEventListener?.('devicechange',this.deviceChanged);
    this.audioGraph.close();
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
    this.preloadAbort?.abort();
    this.preloadAbort = undefined;
    this.preloadingId = undefined;
    this.preloadedNext = undefined;
    this.clearPendingSourceProgress();
    this.listeners.clear();
    this.metaListeners.clear();
    this.clockListeners.clear();
    this.lifecycleListeners.clear();
  }
}

export const player = new PlayerController();
