import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { PlayerState, PersonalState, Track, RawLyrics, InstalledSource } from '../core/types';

export type MobileSnapshot = {
  storageError?: string;
  roaming?: { active: boolean; phase: 'idle' | 'searching' | 'playing' | 'paused' | 'exhausted' | 'failed'; message: string; discovered: number; tracks: Track[] };
  playback: PlayerState;
  personal: PersonalState;
  sources: InstalledSource[];
  cache: { usedBytes: number; limitMiB: number; enabled: boolean; metadataBytes?: number; metadataLimitMiB?: number };
  profile?: { name: string; bio: string; email?: string; lyricSize?: number; lyricColor?: string; cardTransparency?: number };
  appearance?: { completed: boolean; background: { kind: 'image' | 'video'; name: string; url: string } | null };
  localTracks?: Track[];
  overlay?: { enabled: boolean; permitted: boolean; locked: boolean; compact: boolean; vertical?: boolean; orientation?: 'horizontal' | 'vertical'; fontSize: number; color: string; font?: string };
};
export type KaraokeAudioStatus = {
  round: string;
  state: 'playing' | 'paused' | 'ended' | 'stopped' | 'error';
  message: string;
  positionMs: number;
};
export type KaraokeAudioPosition = {positionMs: number; playing: boolean; buffering: boolean};
export type KaraokeReferenceProgress = {
  requestId: string;
  stage: 'downloading' | 'decoding' | 'loading' | 'analyzing' | 'finalizing';
  progress: number;
  completedChunks?: number;
  totalChunks?: number;
  mode?: 'fast' | 'accurate' | 'powersave';
};
export type MobilePlaybackProgress = {
  trackId?: string;
  selectionRevision?: number;
  recordingIdentity?: string;
  position: number;
  duration: number;
  playing: boolean;
  buffering?: boolean;
  playWhenReady?: boolean;
  queueIndex?: number;
  quality?: string;
  cacheStatus?: PlayerState['cacheStatus'];
};
interface NativePlugin {
  invoke(options: { action: string; payload: Record<string, unknown> }): Promise<{ value: unknown }>;
  addListener(event: 'rhythmAnalysisProgress', callback: (event: RhythmAnalysisProgress) => void): Promise<PluginListenerHandle>;
  addListener(event: 'karaokeNetwork', callback: (event: unknown) => void): Promise<PluginListenerHandle>;
  addListener(event: 'karaokeAudioStatus', callback: (event: KaraokeAudioStatus) => void): Promise<PluginListenerHandle>;
  addListener(event: 'karaokeReferenceProgress', callback: (event: KaraokeReferenceProgress) => void): Promise<PluginListenerHandle>;
  addListener(event: 'snapshot', callback: (event: MobileUpdate) => void): Promise<PluginListenerHandle>;
  addListener(event: 'playbackProgress', callback: (event: MobilePlaybackProgress) => void): Promise<PluginListenerHandle>;
  addListener(event:'assistantVoiceStatus',callback:(value:{token:string;phase:string})=>void):Promise<PluginListenerHandle>;
  addListener(event:'assistantOpen',callback:()=>void):Promise<PluginListenerHandle>;
  addListener(event:'assistantModelDelta',callback:(value:{requestId:string;revision:string;text:string})=>void):Promise<PluginListenerHandle>;
}
export type MobileUpdate = Omit<Partial<MobileSnapshot>, 'playback'> & { playback?: Partial<PlayerState> };
const plugin = registerPlugin<NativePlugin>('ZenixNative');
export const isAndroid = Capacitor.getPlatform() === 'android';
export const isIOS = Capacitor.getPlatform() === 'ios';
export const isNativeMobile = isAndroid || isIOS;
export const mobilePlatform = isIOS || import.meta.env.MODE === 'ios' ? 'iOS' : 'Android';
export const supportsOverlay = isAndroid || (!Capacitor.isNativePlatform() && mobilePlatform === 'Android');
export const supportsAndroidKaraoke = isAndroid || (!Capacitor.isNativePlatform() && mobilePlatform === 'Android');
export async function command<T>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  if (!isNativeMobile) throw new Error(`此操作需要安装 ${mobilePlatform} 应用；浏览器只提供界面预览。`);
  return (await plugin.invoke({ action, payload })).value as T;
}
export type RhythmAnalysisProgress = {
  requestId: string; stage: 'caching' | 'decoding' | 'analyzing' | 'ready'; progress: number;
};
export const observeRhythmAnalysis = (callback: (event: RhythmAnalysisProgress) => void) =>
  plugin.addListener('rhythmAnalysisProgress', callback);
export const observeKaraokeNetwork = (callback: (event: unknown) => void) => plugin.addListener("karaokeNetwork", callback);
export const observeKaraokeAudio = (callback: (event: KaraokeAudioStatus) => void) => plugin.addListener('karaokeAudioStatus', callback);
export const observeKaraokeReferenceProgress = (callback: (event: KaraokeReferenceProgress) => void) => plugin.addListener('karaokeReferenceProgress', callback);
export const observe = (callback: (state: MobileUpdate) => void) => plugin.addListener('snapshot', callback);
export const observePlaybackProgress = (callback: (progress: MobilePlaybackProgress) => void) => plugin.addListener('playbackProgress', callback);
export const observeAssistantVoice=(callback:(value:{token:string;phase:string})=>void)=>plugin.addListener('assistantVoiceStatus',callback);
export const observeAssistantOpen=(callback:()=>void)=>plugin.addListener('assistantOpen',callback);
export const observeAssistantModelDelta=(callback:(value:{requestId:string;revision:string;text:string})=>void)=>plugin.addListener('assistantModelDelta',callback);
export type MobileSearchPage = { items: Track[]; nextCursor: string | null };
export const readLyrics = (track: Track) => command<RawLyrics | null>('lyrics', { track });
export const initialSnapshot: MobileSnapshot = {
  playback: { playing: false, position: 0, duration: 0, volume: .75, muted: false, shuffle: false, repeat: 'all', queue: [], queueIndex: -1 },
  personal: { liked: [], favorites: [], history: [], playlists: [] }, sources: [],
  cache: { usedBytes: 0, limitMiB: 512, enabled: true },
};
