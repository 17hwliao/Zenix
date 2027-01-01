function normalized(value) { return String(value || '').normalize('NFKC').toLowerCase().replace(/[\u200b-\u200d\ufeff]/g, '').trim().replace(/\s+/g, ' '); }
function sameRecordingMetadata(a, b) {
  // Keep version qualifiers in the full title. Missing timing/artist is ambiguous.
  return normalized(a.title) !== '' && normalized(a.artist) !== ''
    && normalized(a.title) === normalized(b.title) && normalized(a.artist) === normalized(b.artist)
    && (!a.album || !b.album || normalized(a.album) === normalized(b.album))
    && Number.isFinite(a.duration) && Number.isFinite(b.duration) && a.duration > 0 && b.duration > 0
    && Math.abs(a.duration - b.duration) <= 3;
}
function sameRecording(a, b) {
  return a.source === 'custom' && b.source === 'custom' && a.providerId !== b.providerId && sameRecordingMetadata(a, b);
}
function plain(track) { const { searchAlternatives, ...result } = track; return result; }
function variants(track) { return track.searchAlternatives?.length ? track.searchAlternatives : [track]; }
function containsTrack(group, id) { return group.id === id || variants(group).some(track => track.id === id); }
function recordingKey(track) { return track.source === 'custom' && track.duration > 0 && normalized(track.title) && normalized(track.artist) ? `${normalized(track.title)}\0${normalized(track.artist)}` : ''; }

function cleanText(value) {
  return normalized(value).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

// Optimal string alignment distance. Only short Latin words reach this matrix.
function distance(a, b) {
  let older, prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + Number(a[i - 1] !== b[j - 1]));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        row[j] = Math.min(row[j], older[j - 2] + 1);
      }
    }
    older = prev;
    prev = row;
  }
  return prev[b.length];
}

// Scan stacked version suffixes once without backtracking on long titles.
function coreTitle(title) {
  let end = title.length;
  while (end && ')]】'.includes(title[end - 1])) {
    let start = end - 2;
    while (start >= 0 && !'()[]【】'.includes(title[start])) start--;
    if (start < 0 || !'([【'.includes(title[start])) break;
    end = start;
    while (end && title[end - 1] === ' ') end--;
  }
  return end === title.length ? '' : cleanText(title.slice(0, end));
}

function queryScorer(query) {
  const tokens = [...new Set(query.split(' '))].slice(0, 64);
  const fuzzy = /^[a-z]{3,32}$/.test(query);
  const boundary = text => text.startsWith(query) || (' ' + text + ' ').includes(' ' + query + ' ');
  function relevance(track) {
    const rawTitle = normalized(track.title);
    const title = cleanText(rawTitle);
    if (title === query || coreTitle(rawTitle) === query) return 1200;
    const artist = cleanText(track.artist);
    if (artist === query || normalized(track.artist).split(/[、/,&;]+/).some(name => cleanText(name) === query)) return 1100;
    if (boundary(title)) return 960;
    if (boundary(artist)) return 900;
    if (title.includes(query)) return 700;
    if (artist.includes(query)) return 650;
    const album = cleanText(track.album);
    if (album.includes(query)) return 560;
    if (tokens.length > 1) {
      const text = [title, artist, album].join(' ');
      const hits = tokens.filter(token => text.includes(token)).length;
      if (hits === tokens.length) return 780;
      if (hits) return 360 + Math.round(220 * hits / tokens.length);
    }
    if (!fuzzy) return 0;
    let best = 0;
    for (const word of (title + ' ' + artist).split(' ')) {
      if (!/^[a-z]{3,32}$/.test(word) || Math.abs(query.length - word.length) > 2) continue;
      const edits = distance(query, word);
      if (edits > (query.length >= 5 ? 2 : 1)) continue;
      // First-letter substitutions are frequent upstream corrections, even at distance one.
      best = Math.max(best, word[0] === query[0] ? 360 - 80 * edits : 15);
    }
    return best;
  }
  return track => relevance(track) + Math.min(25, (variants(track).length - 1) * 8);
}

function scoreSearchTrack(track, keyword) {
  const query = cleanText(keyword);
  return query ? queryScorer(query)(track) : 0;
}

function rankSearchGroups(groups, keyword) {
  const query = cleanText(keyword);
  if (!query) return groups.slice();
  const score = queryScorer(query);
  return groups.map((track, index) => ({ track, index, score: score(track) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(entry => entry.track);
}

function mergeSearchGroups(previous, incoming, keyword) {
  const groups = previous.slice(), byId = new Map(), recordings = new Map();
  const indexGroup = (group, index) => { const key = recordingKey(group); if (key) { const indexes = recordings.get(key) || []; indexes.push(index); recordings.set(key, indexes); } };
  groups.forEach((group, index) => { variants(group).forEach(track => byId.set(track.id, index)); indexGroup(group, index); });
  for (const raw of incoming) for (const candidate of variants(raw)) {
    const track = plain(candidate); if (byId.has(track.id)) continue;
    // All alternatives must agree, avoiding transitive merges through uncertain metadata.
    const index = (recordings.get(recordingKey(track)) || []).find(index => variants(groups[index]).every(other => sameRecording(other, track))) ?? -1;
    if (index < 0) { byId.set(track.id, groups.length); indexGroup(track, groups.length); groups.push(track); }
    else { const group = groups[index]; groups[index] = { ...group, searchAlternatives: [...variants(group).map(plain), track] }; byId.set(track.id, index); }
  }
  return keyword ? rankSearchGroups(groups, keyword) : groups;
}
function queueForSelection(groups, selected) {
  const at = groups.findIndex(group => containsTrack(group, selected.id));
  if (at < 0) return [plain(selected), ...groups.map(plain)];
  return groups.map((group, index) => plain(index === at ? selected : group));
}
const api = { normalized, sameRecordingMetadata, sameRecording, variants, containsTrack, scoreSearchTrack, rankSearchGroups, mergeSearchGroups, queueForSelection };

if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.zenixSearchGroups = api;
