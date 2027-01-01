import {normalizeSearchText, rankSearchGroups} from '../core/searchGroups';
import type {Track} from '../core/types';

const normalized = new WeakMap<readonly Track[], Map<Track, string>>();

function searchable(track: Track) {
  return normalizeSearchText([track.title, track.artist, track.album].join(' '));
}

/**
 * Cache the normalized local-library text by the immutable snapshot array.
 * Search keystrokes then scan short strings without rebuilding title/artist
 * concatenations for every track on each pass.
 */
export function searchLocalTracks(tracks: readonly Track[], keyword: string) {
  const needle = normalizeSearchText(keyword);
  if (!needle) return tracks.slice();

  let entries = normalized.get(tracks);
  if (!entries) {
    entries = new Map(tracks.map(track => [track, searchable(track)]));
    normalized.set(tracks, entries);
  }
  const terms = needle.split(' ');
  return rankSearchGroups(tracks.filter(track => {
    const text = entries!.get(track)!;
    return terms.every(term => text.includes(term));
  }), keyword);
}
