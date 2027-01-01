export const PURE_LYRICS_FX_LIST = [
  ['classic', '经典极简'],
  ['particle', '星尘粒子'],
  ['slash', '连招刀光'],
  ['glitch', '霓虹激光'],
  ['mirai', '未来舞台'],
  ['thunder', '雷霆破屏'],
  ['ink', '水墨飞白'],
  ['rhythm', '音游轨道'],
  ['shatter', '玻璃碎裂'],
  ['manga', '漫画分镜'],
] as const;
export type PureLyricsFxId = (typeof PURE_LYRICS_FX_LIST)[number][0];
export type RhythmDifficulty = 'easy' | 'normal' | 'hard';
export type MedalTier = 'bronze' | 'silver' | 'gold' | 'prism' | 'mythic';
export type RhythmJudgement = 'perfect' | 'great' | 'good' | 'miss';
export type RhythmAudioOnset = {
  timeMs: number; strength: number; energy: number; band: 'low' | 'mid' | 'high'; accent?: boolean;
};
export type RhythmSection = {
  startMs: number; endMs: number; energy: number; chorus: boolean; speedMultiplier: number;
};
export type RhythmAudioAnalysis = {
  version: 1; durationMs: number; bpm: number; frameMs: number; energy: number[];
  onsets: RhythmAudioOnset[]; sections: RhythmSection[];
};
export type RhythmNote = {timeMs: number; lane: number; accent?: boolean; energy?: number};
export type RhythmChart = {
  lanes: number; notes: RhythmNote[]; bpm?: number; source?: 'audio' | 'lyric' | 'imported';
  sections?: RhythmSection[]; speedCurve?: Array<{timeMs: number; multiplier: number}>;
};
export type PureLyricsPrefs = {
  mobileFullLyricsLayout: 'swipe' | 'inline';
  fxMode: PureLyricsFxId;
  difficulty: RhythmDifficulty;
  keys: Record<RhythmDifficulty, string[]>;
  speed: number;
  offsetMs: number;
};
export type RhythmCounts = Record<RhythmJudgement, number> & {maxCombo: number; totalNotes: number};
export type RhythmLiveState = RhythmCounts & {
  combo: number;
  score: number;
  scoreRatio: number;
  accuracy: number;
  fullCombo: boolean;
};
export type RhythmRecord = RhythmLiveState & {
  trackIdentity: string;
  title: string;
  artist: string;
  difficulty: RhythmDifficulty;
  tier: MedalTier;
  pinnedToHome: boolean;
};

export const DIFFICULTY_META = {
  easy: {lanes: 3, name: '简单', density: 1.12, travel: 2350},
  normal: {lanes: 4, name: '普通', density: 1.96, travel: 1770},
  hard: {lanes: 6, name: '困难', density: 2.88, travel: 1390},
} as const;
