import {readSpace,rules,type RoamPreferences} from '../features/space/state';
import type { PersonalState, RoamingStatus, Track, InstalledSource, RoamingPrepareProgress } from './types';
import { player, type PlaybackLifecycle } from './player';
import { RoamingStore } from './roamingStore';
import {RoamingHistory} from './roamingHistory';
import { sourceRequest, sourceDeadline } from './sourceDeadline';
import { createState, queries, rank, consume, identity, feedback, prune, type RoamingState, type RoamingReason } from './roamingEngine';

const emptyPersonal: PersonalState = { liked: [], favorites: [], history: [], playlists: [] };
const PREFETCH_BUDGET_MS=90_000;
const PREFETCH_CANDIDATE_MS=60_000;
const PREFETCH_YIELD_RETRY_MS=3_000;
/** Small candidate pool and a persistent recording ledger; no recommendation service. */
class RoamingController {
  private learning = createState();
  private ledger = new RoamingStore();
  private ready?: Promise<void>;
  private ensureLoaded(): Promise<void> {
    return this.ready ??= this.ledger.load().then(state => { this.learning = state; }).catch(error => { this.ready = undefined; throw error; });
  }
  private personal: PersonalState = emptyPersonal;
  private status: RoamingStatus = { active: false, phase: 'idle', message: '', discovered: 0, tracks: [] };
  private listeners = new Set<(status: RoamingStatus) => void>();
  private pending: Track[] = [];
  private viewed: Track[] = [];
  private replay=new RoamingHistory();
  private generation = 0;
  private abort?: AbortController;
  private advancing = false;
  private resumeAdvance = false;
  private filling?: Promise<void>;
  private foregroundRequested = false;
  private failureQueued = false;
  private consecutiveFailures = 0;
  private searchFailures = 0;
  private successfulSearches = 0;
  private sources: InstalledSource[] = [];
  private cursors = new Map<string, string | null>();
  private completed = new Set<string>();
  private session?: { track: Track; seconds: number; clock: number; audible: boolean };
  private previousRepeat = player.snapshot.repeat;
  private preparedNext?:Track;
  private preparingNext?:AbortController;
  private preparingTrack?:Track;
  private prefetchJob?:Promise<void>;
  private prefetchRetry?:ReturnType<typeof setTimeout>;
  private completedCurrent=false;
  private prefetchGeneration=-1;
  private waitingNext=false;
  private activePrepareRequestId='';
  private stopRoamingProgress?:()=>void;
  private resetPreload(){this.preparingNext?.abort();this.preparingNext=undefined;this.preparingTrack=undefined;this.preparedNext=undefined;this.prefetchJob=undefined;this.activePrepareRequestId='';if(this.prefetchRetry!==undefined)clearTimeout(this.prefetchRetry);this.prefetchRetry=undefined;this.waitingNext=false;this.completedCurrent=false;}
  private handoffIfReady(){
    if(this.status.active&&this.waitingNext&&this.completedCurrent&&this.preparedNext&&!this.advancing&&player.snapshot.playing&&player.snapshot.repeat!=='one')void this.advance('ended');
  }
  private progressMessage(progress:RoamingPrepareProgress):string{
    if(progress.phase==='cache')return '正在检查下一首的完整本地缓存';
    if(progress.phase==='search')return '正在查找下一首的同一录音';
    if(progress.phase==='resolve')return '正在解析下一首的可用音频';
    if(progress.phase==='verify')return '正在校验下一首的完整缓存';
    if(progress.total&&progress.total>0){
      const percent=Math.max(1,Math.min(99,Math.round((progress.received||0)/progress.total*100)));
      return `正在准备下一首音频 ${percent}%`;
    }
    return '正在准备下一首音频';
  }
  private prefetchNext():void{
    const prepare=window.yzqxy?.sources.prepareRoaming;
    if(!prepare||!this.status.active||this.prefetchJob||this.preparedNext||this.prefetchRetry!==undefined)return;
    clearTimeout(this.prefetchRetry);this.prefetchRetry=undefined;
    const generation=this.generation,controller=new AbortController();this.preparingNext=controller;
    const parent=this.abort?.signal,abort=()=>controller.abort();parent?.addEventListener('abort',abort,{once:true});
    if(parent?.aborted)controller.abort();
    let loaded=false,yielded=false;
    const startedAt=performance.now();
    const remaining=()=>Math.max(1,PREFETCH_BUDGET_MS-(performance.now()-startedAt));
    const task=(async()=>{
      while(this.status.active&&generation===this.generation&&!controller.signal.aborted){
        if(!this.pending.length&&!this.replay.next(player.snapshot.track?.id))await this.fill(true);
        controller.signal.throwIfAborted();if(generation!==this.generation)return;
        this.pending=this.rankCandidates(this.pending);
        const candidate=this.replay.next(player.snapshot.track?.id)||this.pending.shift();if(!candidate)return;
        this.preparingTrack=candidate;
        const key=identity(candidate),previousSeen=this.learning.seen[key];
        consume(this.learning,candidate,'played',0,candidate.duration);
        if(!await this.persist())throw Error('无法保存漫游去重记录');
        controller.signal.throwIfAborted();
        try{
          const prepared=candidate.source==='local'?candidate:await sourceRequest(id=>{
            this.activePrepareRequestId=id;
            return prepare(candidate,id);
          },controller.signal,Math.min(PREFETCH_CANDIDATE_MS,remaining()));
          if(this.preparingNext===controller)this.activePrepareRequestId='';
          controller.signal.throwIfAborted();if(generation!==this.generation)return;
          if(!prepared.audioUrl)throw Error('下一首完整缓存不可用');
          loaded=true;this.preparedNext=prepared;this.wall();this.handoffIfReady();return;
        }catch(error){
          if(this.preparingNext===controller)this.activePrepareRequestId='';
          controller.signal.throwIfAborted();if(generation!==this.generation)return;
          const errorMessage=error&&typeof error==='object'&&'message' in error?String(error.message):'';
          if(errorMessage.includes('BACKGROUND_YIELD:')){
            if(previousSeen)this.learning.seen[key]=previousSeen;else delete this.learning.seen[key];
            this.pending.unshift(candidate);await this.persist();yielded=true;
            this.update({message:'前台搜索或播放优先，下一首预载稍后继续'});
            return;
          }
          if(errorMessage.includes('ROAMING_PRELOAD_BLOCKED:')){
            if(previousSeen)this.learning.seen[key]=previousSeen;else delete this.learning.seen[key];
            this.pending.unshift(candidate);await this.persist();this.update({message:'预载暂不可用，请检查网络权限与音频缓存设置'});return;
          }
          consume(this.learning,candidate,'failed',0,candidate.duration);await this.persist();
          if(remaining()<=1){
            this.update({message:'下一首未能在限定时间内准备完成，稍后重试并优先重播当前歌曲'});
            return;
          }
          this.update({message:'这个候选暂不可用，正在准备另一首'});
        }
      }
    })();
    this.prefetchJob=task;
    void task.catch(error=>{if(generation===this.generation&&!controller.signal.aborted)this.update({message:error instanceof Error?error.message:'下一首预载暂不可用'});}).finally(()=>{
      parent?.removeEventListener('abort',abort);
      if(this.prefetchJob!==task)return;this.prefetchJob=undefined;this.preparingNext=undefined;this.preparingTrack=undefined;this.activePrepareRequestId='';
      this.handoffIfReady();
      if(this.status.active&&generation===this.generation&&!controller.signal.aborted&&!this.preparedNext){
        if(loaded)this.prefetchNext();else this.prefetchRetry=setTimeout(()=>{this.prefetchRetry=undefined;this.completed.clear();this.prefetchNext();},yielded?PREFETCH_YIELD_RETRY_MS:15000);
      }
    });
  }
  private branch?:{track:Track;keyword?:string;remaining:number;pending:Track[];cursors:Map<string,string|null>;completed:Set<string>;counted:Set<string>};
  private preferences():RoamPreferences{try{return readSpace().roaming;}catch{return rules.clean().roaming;}}
  private applyPreferenceRefresh(clearAll: boolean): void {
    const prefs = this.preferences();
    // A late response from the old query must never refill the new pool.
    if (this.status.active) {
      this.abort?.abort();
      this.abort = new AbortController();
    }
    this.cursors.clear();
    this.completed.clear();
    this.filling = undefined;
    if (clearAll) {
      this.resetPreload();
      this.pending = [];
      const current = player.snapshot.track;
      this.viewed = current ? [current] : [];
    } else {
      this.pending = this.rankCandidates(this.pending);
      this.viewed = this.viewed.filter(track => track.id === player.snapshot.track?.id || rules.allows(track, prefs, this.personal));
      if (this.preparedNext && !rules.allows(this.preparedNext, prefs, this.personal)) this.resetPreload();
      else if (this.preparingTrack && !rules.allows(this.preparingTrack, prefs, this.personal)) this.resetPreload();
    }
    if (this.status.active) {
      this.wall();
      if (this.pending.length < 5) void this.fill().catch(() => {});
    }
  }
  async feature(args:Record<string,unknown>){
    if(args.edit==='refresh'){this.applyPreferenceRefresh(false);return {refreshed:true};}
    if(args.edit==='reset'){this.applyPreferenceRefresh(true);return {reset:true};}
    if(args.edit==='return'){if(!this.branch)throw Error('当前没有临时漫游路线');this.returnBranch();return {branch:false};}
    if(args.edit!=='branch'||(!args.track&&!args.keyword))throw Error('未知漫游设置');
    if(!this.status.active)throw Error('请先开始音乐漫游，再进入临时探索');
    const keyword=typeof args.keyword==='string'?args.keyword.trim().slice(0,120):'';const track=(args.track||{id:'temporary-keyword',artist:keyword}) as Track;if(!track.artist?.trim())throw Error('当前歌曲没有歌手信息');
    this.returnBranch();this.generation++;this.abort?.abort();this.abort=new AbortController();this.filling=undefined;this.advancing=false;
    this.branch={track,keyword,remaining:Math.max(1,Math.min(5,Math.floor(Number(args.count)||3))),pending:this.pending,cursors:this.cursors,completed:this.completed,counted:new Set(player.snapshot.track?[player.snapshot.track.id]:[])};
    this.pending=[];this.cursors=new Map();this.completed=new Set();this.wall();return {branch:true,remaining:this.branch.remaining};
  }
  private returnBranch(){if(!this.branch)return;const branch=this.branch;this.branch=undefined;this.generation++;this.abort?.abort();this.abort=new AbortController();this.filling=undefined;this.advancing=false;this.pending=branch.pending;this.cursors=branch.cursors;this.completed=branch.completed;this.wall();}
  private rankCandidates(tracks:Track[]){const p=this.preferences();const candidates=rank(this.learning,this.personal,tracks);return rules.order(candidates,p,this.personal,this.learning.recentArtists);}
  private unlisten?: () => void;
  private unlistenPlayer?: () => void;

  get snapshot(): RoamingStatus { return this.status; }
  subscribe(listener: (status: RoamingStatus) => void): () => void {
    this.listeners.add(listener); listener(this.status);
    return () => { this.listeners.delete(listener); };
  }
  connect(): () => void {
    this.unlisten?.(); this.unlistenPlayer?.(); this.stopRoamingProgress?.();
    this.stopRoamingProgress = window.yzqxy?.sources.onRoamingProgress?.(progress => {
      if(!this.status.active||progress.requestId!==this.activePrepareRequestId)return;
      this.update({message:this.progressMessage(progress)});
    });
    this.unlisten = player.subscribeLifecycle(event => this.lifecycle(event));
    this.unlistenPlayer = player.subscribe(state => {
      this.handoffIfReady();
      if (!this.status.active || this.advancing || state.sourceActivity || this.status.phase === 'failed' || this.status.phase === 'exhausted') return;
      const phase = state.playing ? 'playing' : 'paused';
      if (this.status.phase !== phase) this.update({ phase, message: state.playing ? this.waitingNext?'重播当前歌曲，等待下一首预载完成':'正在漫游，继续发现新音乐' : '漫游已暂停，播放后继续' });
    });
    const onSettings = () => this.applyPreferenceRefresh(false);
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('zenix-space-settings', onSettings);
    }
    return () => {
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('zenix-space-settings', onSettings);
      }
      this.unlisten?.(); this.unlistenPlayer?.();
      this.unlisten = undefined; this.unlistenPlayer = undefined;
      this.stopRoamingProgress?.(); this.stopRoamingProgress = undefined;
      this.stop();
    };
  }
  setPersonal(personal: PersonalState): void { this.personal = personal; }
  noteSaved(track: Track, kind: 'liked' | 'favorites' | 'playlist'): void {
    void this.ensureLoaded().then(() => { feedback(this.learning, track, kind); return this.persist(); }).catch(() => { this.update({ message: '无法保存漫游偏好，请检查本地存储' }); });
  }
  private update(patch: Partial<RoamingStatus>): void {
    this.status = { ...this.status, ...patch };
    this.listeners.forEach(listener => listener(this.status));
  }
  private async persist(): Promise<boolean> {
    try { await this.ensureLoaded(); await this.ledger.save(this.learning); return true; }
    catch { return false; }
  }
  private elapsed(): void {
    const session = this.session;
    if (!session) return;
    const now = performance.now();
    if (session.audible) session.seconds += Math.max(0, (now - session.clock) / 1000);
    session.clock = now;
  }
  private finish(reason: RoamingReason): void {
    if (!this.session) return;
    this.elapsed();
    // Cancelling a still-loading selection is not a taste signal.
    const observedReason = reason === 'skip' && this.session.seconds === 0 ? 'failed' : reason;
    const track = this.session.track, seconds = this.session.seconds, duration = track.duration || player.snapshot.duration;
    this.session = undefined;
    void this.ensureLoaded().then(() => { consume(this.learning, track, observedReason, seconds, duration); return this.persist(); }).catch(() => {
      this.update({ message: '无法保存漫游偏好，请检查本地存储' });
    });
  }
  private lifecycle(event: PlaybackLifecycle): void {
    if (event.type === 'pause-request' && this.status.active && this.advancing) {
      this.resumeAdvance = true;
      this.generation += 1; this.abort?.abort(); this.abort = new AbortController();
      this.advancing = false; this.filling = undefined; this.failureQueued = false;
      this.update({ phase: 'paused', message: '漫游已暂停，点击继续漫游恢复' });
      return;
    }
    if (event.type === 'manual') { this.finish('skip'); if (this.status.active) this.stop(true); return; }
    if (event.type === 'skip' || event.type === 'ended') { this.finish(event.type === 'ended' ? 'played' : 'skip'); return; }
    if (event.type === 'failure') {
      this.finish('failed');
      if (!this.status.active) return;
      this.consecutiveFailures += 1;
      if (this.consecutiveFailures >= 4) {
        this.abort?.abort();
        this.update({ phase: 'failed', message: '连续多首歌曲无法播放，漫游已暂停。请检查网络或音乐源后重试。' });
      } else {
        this.update({ phase: 'searching', message: '这首暂不可用，正在探索下一首' });
        if (this.advancing) this.failureQueued = true;
        else void this.advance('failure');
      }
      return;
    }
    if (event.type === 'audible' && event.track) {
      if (this.session?.track.id !== event.track.id) {
        this.finish('played');
        this.session = { track: event.track, seconds: 0, clock: performance.now(), audible: false };
      }
      this.elapsed(); this.session!.audible = true;
      if (this.status.active) {
        if(this.branch&&!this.branch.counted.has(event.track.id)){this.branch.counted.add(event.track.id);if(--this.branch.remaining<=0)this.returnBranch();}
        this.replay.record(event.track);this.wall();
        this.consecutiveFailures = 0;
        this.update({ phase: 'playing', message: this.waitingNext?'重播当前歌曲，等待下一首预载完成':'正在漫游，继续发现新音乐' });
        if (this.pending.length < 5) void this.fill().catch(() => {});
        this.prefetchNext();this.handoffIfReady();
      }
      return;
    }
    this.elapsed();
    if ((event.type === 'waiting' || event.type === 'pause') && this.session) this.session.audible = false;
  }
  async start(): Promise<void> {
    await this.ensureLoaded();
    if (!window.yzqxy?.sources) throw new Error('音乐漫游需要在安装版中使用已配置的音乐源');
    const prefs = this.preferences();
    if (!prefs.preferredArtists?.length && !this.personal.history.length && !this.personal.liked.length && !this.personal.favorites.length) {
      throw new Error('先搜索并听一首歌曲，或在漫游偏好中指定想听的歌手');
    }
    if (this.status.active && this.status.phase === 'playing') return;
    if (this.status.active && this.status.phase === 'paused' && !this.resumeAdvance && player.snapshot.track && this.viewed.some(track => track.id === player.snapshot.track?.id) && !player.snapshot.error) {
      await player.play(); return;
    }
    this.finish('played');
    this.resetPreload();
    this.generation += 1;
    this.abort?.abort(); this.abort = new AbortController();
    this.advancing = false; this.filling = undefined; this.failureQueued = false;
    this.resumeAdvance = false;
    this.consecutiveFailures = 0;
    this.cursors.clear(); this.completed.clear();
    this.searchFailures = 0; this.successfulSearches = 0;
    if (!this.status.active) { this.previousRepeat = player.snapshot.repeat; this.pending = []; this.viewed = [];this.replay.clear(); }
    this.update({ active: true, phase: 'searching', message: '正在根据你的收听习惯寻找新歌曲', tracks: [] });
    player.setNavigationHandler(async reason => {
      if (reason === 'previous') {const previous=this.replay.previous(player.snapshot.track?.id);if(previous)await this.playAgain(previous);return;}
      await this.advance(reason);
    });
    player.setResumeHandler(async () => {
      if (!this.status.active) return false;
      if (this.advancing) { player.pause(); return true; }
      if (this.status.phase === 'failed' || this.status.phase === 'exhausted'
        || this.status.phase === 'paused' && (this.resumeAdvance || !this.viewed.some(track => track.id === player.snapshot.track?.id))) {
        await this.start(); return true;
      }
      return false;
    });
    const generation = this.generation;
    try {
      const sources = await sourceDeadline(() => window.yzqxy!.sources.list(), this.abort.signal, 6000);
      if (generation !== this.generation) return;
      this.sources = sources.filter(source => source.enabled && source.manifest.capabilities.includes('search'));
      if (!this.sources.length) throw new Error('请先添加并启用支持搜索的音乐源');
      await this.advance('start');
    } catch (error) {
      if (generation !== this.generation) return;
      this.update({ phase: 'failed', message: error instanceof Error ? error.message : '暂时无法开始漫游，请检查音乐源' });
    }
  }
  stop(manual = false): void {
    this.resetPreload();
    this.generation += 1; this.abort?.abort(); this.abort = undefined;
    this.filling = undefined; this.advancing = false; this.failureQueued = false;
    this.resumeAdvance = false;
    player.setNavigationHandler(undefined);
    player.setResumeHandler(undefined);
    if (this.status.active) {
      player.retainCurrentTrack();
      player.setRepeat(manual ? this.previousRepeat : 'off');
    }
    this.branch=undefined;this.pending = []; this.viewed = [];this.replay.clear();
    this.update({ active: false, phase: 'idle', message: '' });
    this.persist();
  }
  private wall(): void {
    if(this.prefetchGeneration!==this.generation){this.resetPreload();this.prefetchGeneration=this.generation;}
    const current = player.snapshot.track;
    const tracks = [...new Map([...this.viewed,...(this.preparedNext?[this.preparedNext]:[]), ...this.pending].map(track=>[identity(track),track])).values()];
    if (current && !tracks.some(track => track.id === current.id)) tracks.unshift(current);
    this.update({ tracks: tracks.slice(-45) });
    player.syncRoamingQueue([...new Map([...this.replay.after(current?.id),...(this.preparedNext?[this.preparedNext]:[]),...this.pending].map(track=>[track.id,track])).values()],this.replay.before(current?.id));
    if(this.status.active&&player.snapshot.playing)void Promise.resolve().then(()=>this.prefetchNext());
  }
  private preemptSelection():void{
    this.generation+=1;this.abort?.abort();this.abort=new AbortController();
    this.resetPreload();this.prefetchGeneration=this.generation;
    this.advancing=false;this.filling=undefined;this.failureQueued=false;this.resumeAdvance=false;
    player.pause(true);
  }
  async playCandidate(track: Track): Promise<void> {
    if (!this.status.active) { await player.playTrack(track); return; }
    if (track.id === player.snapshot.track?.id) { player.toggle(); return; }
    // Explicitly revisiting a visible poster is allowed; automatic delivery remains unique.
    const allowed = this.replay.get(track.id)||this.pending.find(item => item.id === track.id) || this.viewed.find(item => item.id === track.id);
    if (!allowed) return;
    if(this.advancing)this.preemptSelection();
    if(this.replay.has(allowed.id)){await this.playAgain(allowed);return;}
    this.resetPreload();
    this.finish('skip');
    this.pending = this.pending.filter(item => identity(item) !== identity(allowed));
    await this.advance('selection', allowed);
  }
  private async advance(reason: 'start' | 'next' | 'ended' | 'failure' | 'selection', chosen?: Track): Promise<void> {
    if (!this.status.active || this.status.phase === 'failed' && reason === 'failure') return;
    if(this.advancing){
      if(reason==='next'||reason==='selection')this.preemptSelection();else return;
    }
    if(!chosen&&(reason==='next'||reason==='ended'&&!window.yzqxy?.sources.prepareRoaming)){const next=this.replay.next(player.snapshot.track?.id);if(next){await this.playAgain(next);return;}}
    if(window.yzqxy?.sources.prepareRoaming&&!chosen&&(reason==='ended'||reason==='next')){
      if(this.preparedNext){
        chosen=this.preparedNext;this.preparedNext=undefined;this.waitingNext=false;
      }else if(reason==='ended'){
        this.completedCurrent=true;this.waitingNext=true;
        this.prefetchNext();
        this.update({message:'正在预载下一首，等待期间重播当前歌曲'});
        player.seek(0);await player.play(false,true);
        return;
      }else{
        chosen=this.preparingTrack;
        this.resetPreload();
      }
    }
    this.advancing = true;
    const generation = this.generation;
    if (reason === 'next' || reason === 'ended') this.finish(reason === 'ended' ? 'played' : 'skip');
    this.pending = this.rankCandidates(this.pending).slice(0,30);
    player.pause(true);
    this.update({ phase: 'searching', message: reason === 'failure' ? '这首暂不可用，正在探索下一首' : '正在寻找下一首新歌曲' });
    try {
      if (!chosen && !this.pending.length) await this.fill(true);
      if (generation !== this.generation) return;
      const next = chosen || this.pending.shift();
      if (!next&&this.branch){this.returnBranch();await this.advance(reason);return;}
      if (!next) {
        this.update({ phase: this.successfulSearches ? 'exhausted' : 'failed', message: this.successfulSearches ? '当前能找到的新歌曲已探索完毕。听听其他歌曲后，可以继续漫游。' : '暂时无法检索新歌曲，请检查网络和音乐源后重试。' });
        return;
      }
      consume(this.learning, next, 'played', 0, next.duration);
      if (!await this.persist()) {
        this.update({ phase: 'failed', message: '无法保存漫游去重记录，已暂停推荐。请检查本地存储空间。' });
        return;
      }
      if (generation !== this.generation) return;
      this.viewed = [...this.viewed.filter(item => identity(item) !== identity(next)), next].slice(-10);
      this.session = { track: next, seconds: 0, clock: performance.now(), audible: false };
      this.completedCurrent=false;this.waitingNext=false;
      this.update({ discovered: this.status.discovered + 1 });
      await player.playTrack(next, [next, ...this.pending], 'roaming');
      if (generation !== this.generation) return;
      this.wall();
      if (!player.snapshot.error) this.update({ phase: player.snapshot.playing ? 'playing' : 'paused', message: player.snapshot.playing ? '正在漫游，继续发现新音乐' : '漫游已暂停，播放后继续' });
    } catch (error) {
      if (generation === this.generation) this.update({ phase: 'failed', message: error instanceof Error ? error.message : '漫游暂时无法继续，请重试' });
    } finally {
      if (generation === this.generation) {
        this.advancing = false;
        this.prefetchNext();this.handoffIfReady();
        if (this.failureQueued && this.status.phase !== 'failed') { this.failureQueued = false; void this.advance('failure'); }
      }
    }
  }
  private async playAgain(track:Track):Promise<void>{
    if(!this.status.active)return;
    this.resetPreload();this.finish('played');this.generation++;this.abort?.abort();this.abort=new AbortController();
    this.filling=undefined;this.failureQueued=false;this.advancing=true;this.resumeAdvance=false;
    const generation=this.generation;player.pause(true);
    this.session={track,seconds:0,clock:performance.now(),audible:false};
    this.update({phase:'searching',message:'正在重听最近的漫游歌曲'});
    try{const queue=[...this.replay.before(track.id),track,...this.replay.after(track.id),...this.pending];await player.playTrack(track,queue,'roaming');if(generation===this.generation)this.wall();}
    catch(error){if(generation===this.generation)this.update({phase:'failed',message:error instanceof Error?error.message:'这首歌曲暂时无法重新播放'});}
    finally{if(generation===this.generation){this.advancing=false;if(this.failureQueued&&this.status.phase!=='failed'){this.failureQueued=false;void this.advance('failure');}}}
  }
  private fill(foreground = false): Promise<void> {
    if (foreground) this.foregroundRequested = true;
    if (this.filling) return this.filling;
    const generation = this.generation;
    const signal = this.abort?.signal;
    if (!signal || signal.aborted || !this.status.active) return Promise.resolve();
    const task = (async () => {
      const prefs=this.preferences();
      if(prefs.scope!=='all'){const refs=prefs.scope==='playlist'?this.personal.playlists.filter(v=>v.id===prefs.playlistId).flatMap(v=>v.tracks):[...this.personal.liked,...this.personal.favorites,...this.personal.playlists.flatMap(v=>v.tracks)];const unseen=await this.ledger.unseen(refs);if(signal.aborted||generation!==this.generation)return;this.pending=this.rankCandidates(unseen).slice(0,30);this.wall();return;}
      const hasPreferred = Array.isArray(prefs.preferredArtists) && prefs.preferredArtists.length > 0;
      const plans = this.branch
        ? [{key:'branch:'+this.branch.track.id,keyword:this.branch.keyword||this.branch.track.artist}]
        : hasPreferred
          ? prefs.preferredArtists.map(artist => ({key: 'preferred:' + rules.normal(artist), keyword: artist}))
          : queries(this.learning, this.personal);
      const trusted = new Set<string>([
        ...(prefs.preferredArtists || []).map(a => rules.normal(a)),
        ...[...this.personal.liked, ...this.personal.favorites, ...this.personal.history.map(h => h.track), ...this.personal.playlists.flatMap(l => l.tracks)]
          .flatMap(t => String(t?.artist || '').split(/\s*(?:[/、&＋+]|\b(?:feat\.?|ft\.?|featuring)\b|\s[xX]\s)\s*/i).map(rules.normal)),
      ].filter(Boolean));
      const relevant = (track: Track, keyword: string) => {
        if (!rules.allows(track, prefs, this.personal)) return false;
        if (hasPreferred) return true;
        const key = rules.normal(keyword);
        const parts = String(track.artist || '').split(/\s*(?:[/、&＋+]|\b(?:feat\.?|ft\.?|featuring)\b|\s[xX]\s)\s*/i).map(rules.normal).filter(Boolean);
        if (parts.some(a => trusted.has(a) || (key && (a.includes(key) || key.includes(a))))) return true;
        if (this.branch && key) return rules.normal(track.title).includes(key) || rules.normal(track.album).includes(key);
        return false;
      };
      this.persist();
      const candidates = [...this.pending];
      const searchedPlans = new Set<string>();
      let attempts = 0;
      for (const plan of plans) {
        for (const source of this.sources) {
          if (generation !== this.generation || signal.aborted || attempts >= 16) return;
          const key = `${source.id}:${plan.key}`;
          if (this.completed.has(key)) continue;
          attempts += 1;
          try {
            const page = await sourceRequest(id => window.yzqxy!.sources.search(source.id, plan.keyword, this.cursors.get(key), 30, id), signal, 12000);
            if (signal.aborted || generation !== this.generation) return;
            this.successfulSearches += 1;
            searchedPlans.add(plan.key);
            this.cursors.set(key, page.nextCursor);
            if (!page.nextCursor) this.completed.add(key);
            const unseen = (await this.ledger.unseen(page.items.filter(track => track.source === 'custom')))
              .filter(track => relevant(track, plan.keyword));
            if (signal.aborted || generation !== this.generation) return;
            candidates.push(...unseen);
            this.pending = this.rankCandidates(candidates).slice(0,this.foregroundRequested?5:30);
            candidates.splice(0, candidates.length, ...this.pending);
            this.wall();
            if (this.pending.length && this.foregroundRequested) { this.foregroundRequested = false; return; }
            if (this.pending.length >= 20 && searchedPlans.size >= Math.min(3, plans.length)) return;
            if (this.pending.length) break;
          } catch {
            if (signal.aborted || generation !== this.generation) return;
            this.searchFailures += 1;
            if (this.searchFailures >= 6 && !this.successfulSearches) return;
          }
        }
      }
    })();
    this.filling = task;
    void task.finally(() => { if (this.filling === task) { this.filling = undefined; this.foregroundRequested = false; } }).catch(() => {});
    return task;
  }
}

export const roaming = new RoamingController();
