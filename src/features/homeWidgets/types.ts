import type {PersonalState} from '../../core/types';
import type {TrackView} from '../../ui/types';
import type {Stats} from '../../ui/MusicTools';

export type Period = 'month' | 'year';
export const labels = {
  'holo-card': '3D 全息闪卡',
  habits: '听歌习惯与时钟',
  wrapped: '月度 / 年度总结',
  'top-track': '高频常听',
  'now-playing': '正在播放控制',
  'quick-note': '玻璃心情便签',
  'sleep-timer': '睡眠定时',
  'desktop-widget': '桌面小窗',
  'playlist-share': '歌单分享与迁移',
} as const;
export type Widget = keyof typeof labels;
export const defaultOrder: Widget[] = ['holo-card', 'habits', 'wrapped', 'top-track', 'now-playing', 'quick-note', 'sleep-timer', 'desktop-widget', 'playlist-share'];
export const themes = {
  prism: ['棱镜极光', '#79ffe1', '#9486ff', '#ff98c7'],
  nebula: ['星云幻彩', '#ffc3ee', '#c06cff', '#5cafff'],
  obsidian: ['流金黑曜', '#ffe493', '#c67d40', '#ffbfa4'],
  crystal: ['冰晶透光', '#dcffff', '#59bafa', '#9ffff8'],
};
export type Theme = keyof typeof themes;
export const slots = ['黎明', '白昼', '暮色', '深夜'];
export const goals = [30, 60, 90, 120];
export type LayoutMode = 'grid' | 'free';
export type GlassClarity = 'clear' | 'balanced' | 'frosted';
export const clarities: Record<GlassClarity, string> = {
  clear: '极透',
  balanced: '均衡',
  frosted: '柔砂',
};
export type NoteBadge = 'spark' | 'music' | 'moon';
export const noteBadges: Record<NoteBadge, string> = {
  spark: '星芒',
  music: '音符',
  moon: '新月',
};
export type WidgetPlacement = {
  x: number;
  y: number;
  size: number;
  z: number;
};
export type PlacementScope = 'desktop' | 'mobile';
export type Preferences = {
  enabled: Record<Widget, boolean>;
  order: Widget[];
  layoutMode: LayoutMode;
  snapGrid: boolean;
  cardScale: number;
  clarity: GlassClarity;
  goal: number;
  preferred: string;
  signature: string;
  theme: Theme;
  noteTitle: string;
  noteBody: string;
  noteBadge: NoteBadge;
  placements: Record<PlacementScope, Partial<Record<Widget, WidgetPlacement>>>;
};
export type ListeningProps = {
  personal?: PersonalState;
  tracks?: TrackView[];
  queue?: TrackView[];
  currentTrack?: TrackView | null;
  playing?: boolean;
  onTogglePlay?: () => void;
  onPrevious?: () => void;
  onNext?: () => void;
  invokeStats?: (period: Period) => Promise<Stats | null>;
  onPlay: (song: TrackView) => void | Promise<void>;
};
