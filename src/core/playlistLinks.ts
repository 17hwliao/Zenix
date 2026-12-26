import type { Track } from './types';

export type PlaylistPlatform = 'local';
export const playlistPlatforms: Record<PlaylistPlatform, string> = { local: '本地歌单' };
export type PlaylistResponse = { url: string; status: number; text: string };
export type PlaylistRequest = (args: { url: string; method?: 'GET' | 'POST'; body?: string }) => Promise<PlaylistResponse>;
export type LinkedPlaylist = {
  platform: PlaylistPlatform;
  url: string;
  name: string;
  total: number | null;
  tracks: Track[];
  duplicates: number;
  skipped: number;
  warnings: string[];
  complete: boolean;
};

const DISABLED = 'Zenix 不内置第三方商业音乐平台歌单抓取接口，请使用文本文件、粘贴曲目清单或 .zenixlist / M3U 本地导入';

export function detectPlaylist(_input: string): { platform: PlaylistPlatform; url: string; id: string } {
  throw Error(DISABLED);
}

export function playlistCover(value: unknown): string {
  if (typeof value !== 'string' || value.length > 2048 || !/^https:\/\//i.test(value)) return '';
  try {
    const url = new URL(value);
    if (url.username || url.password) return '';
    return url.href;
  } catch {
    return '';
  }
}

export async function readLinkedPlaylist(
  _input: string,
  _transport: PlaylistRequest,
  _signal?: AbortSignal,
  _progress: (message: string) => void = () => {},
): Promise<LinkedPlaylist> {
  throw Error(DISABLED);
}

const clean = (value: unknown, limit = 300) =>
  String(value ?? '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim()
    .slice(0, limit);

function encodeInfo(info: Record<string, unknown>): string {
  const bytes = new TextEncoder().encode(JSON.stringify(info));
  if (bytes.length > 4096) throw Error('歌曲元数据过长');
  return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

// Metadata-only imports are resolved locally or through the user's own enabled music sources.
export function metadataTrack(title: string, artist = '', album = ''): Track {
  const info = { name: clean(title), singer: clean(artist), albumName: clean(album) };
  if (!info.name) throw Error('歌曲名称不能为空');
  const remoteId = encodeInfo(info);
  return {
    id: `import:${remoteId}`,
    title: info.name,
    artist: info.singer,
    album: info.albumName,
    duration: 0,
    source: 'custom',
    providerId: 'zenix.import:metadata',
    remoteId,
    path: '',
    audioUrl: '',
  };
}

export function matchesImportedMetadata(original: Track, candidate: Track): boolean {
  const normalized = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  return original.providerId === 'zenix.import:metadata'
    && normalized(original.title) === normalized(candidate.title)
    && (!original.artist || normalized(original.artist) === normalized(candidate.artist));
}
