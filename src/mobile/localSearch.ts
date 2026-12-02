import type {Track} from '../core/types';

const normalized = new WeakMap<readonly Track[], Map<Track, string>>();

function searchable(track: Track) {
  return `${track.title}\u0000${track.artist}\u0000${track.album || ''}`.toLocaleLowerCase();
}

/**
 * Cache the normalized local-library text by the immutable snapshot array.
 * Search keystrokes then scan short strings without rebuilding title/artist
 * concatenations for every track on each pass.
 */
export function searchLocalTracks(tracks: readonly Track[], keyword: string) {
  const needle = keyword.trim().toLocaleLowerCase();
  if (!needle) return tracks.slice();

  let entries = normalized.get(tracks);
  if (!entries) {
    entries = new Map(tracks.map(track => [track, searchable(track)]));
    normalized.set(tracks, entries);
  }
  return tracks.filter(track => entries!.get(track)?.includes(needle));
}
