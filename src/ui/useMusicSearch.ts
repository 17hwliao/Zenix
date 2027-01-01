import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { mergeSearchGroups, normalizeSearchText, rankSearchGroups } from '../core/searchGroups';
import type { InstalledSource } from '../core/types';
import type { TrackView } from './types';
import { sourceRequest } from '../core/sourceDeadline';

type SearchPage = { items: TrackView[]; nextCursor: string | null; loading: boolean; error: string };
type SearchResults = { key: string; pages: Record<string, SearchPage> };

// Keep the search session in the shell: closing its controls preserves the wall
// and lets slower sources complete their current requests.
export function useMusicSearch(query: string, active: boolean, localTracks: TrackView[]) {
  const [sources, setSources] = useState<InstalledSource[]>([]);
  const [sourcesLoaded, setSourcesLoaded] = useState(false);
  const [sourcesRevision, setSourcesRevision] = useState(0);
  const [sourcesError, setSourcesError] = useState('');
  const [selected, setSelected] = useState('all');
  const [searchText, setSearchText] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [results, setResults] = useState<SearchResults>({ key: '', pages: {} });
  const serial = useRef(0);
  const searchAbort = useRef<AbortController | null>(null);
  const paginationLocks = useRef(new Set<string>());
  const keyword = query.trim();
  const enabled = useMemo(() => sources.filter(source => source.enabled && source.manifest.capabilities.includes('search')), [sources]);
  const enabledKey = enabled.map(source => `${source.id}:${source.manifest.version}:${source.catalog || ""}`).join('|');
  const requestKey = `${enabledKey}\0${sourcesRevision}\0${searchText}\0${attempt}`;
  const currentResults = results.key === requestKey && searchText === keyword;
  const pages = currentResults ? results.pages : {};

  useEffect(() => {
    const bridge = window.yzqxy?.sources;
    if (!bridge) { setSourcesLoaded(true); return; }
    let alive = true;
    void bridge.list().then(value => { if (alive) { setSources(value); setSourcesError(''); } })
      .catch(reason => { if (alive) setSourcesError(String(reason)); })
      .finally(() => { if (alive) setSourcesLoaded(true); });
    const unsubscribe = bridge.onChanged(value => { if (alive) { setSources(value); setSourcesRevision(previous => previous + 1); setSourcesError(''); } });
    return () => { alive = false; unsubscribe(); };
  }, []);

  useEffect(() => {
    if (selected !== 'all' && selected !== 'local' && !enabled.some(source => source.id === selected)) setSelected('all');
  }, [enabled, selected]);

  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => setSearchText(keyword), 300);
    return () => window.clearTimeout(timer);
  }, [active, keyword]);

  const submit = useCallback(() => { setSearchText(keyword); setAttempt(value => value + 1); }, [keyword]);

  useEffect(() => {
    if (!active || !sourcesLoaded || searchText !== keyword) return;
    const token = ++serial.current;
    const controller = new AbortController(); searchAbort.current = controller;
    const initial = Object.fromEntries(enabled.map(source => [source.id, { items: [], nextCursor: null, loading: Boolean(searchText), error: '' }])) as Record<string, SearchPage>;
    setResults({ key: requestKey, pages: initial });
    if (searchText && window.yzqxy?.sources) for (const source of enabled) {
      void sourceRequest(id => window.yzqxy!.sources.search(source.id, searchText, null, 25, id), controller.signal).then(page => {
        if (serial.current !== token) return;
        startTransition(() => setResults(previous => previous.key !== requestKey ? previous : ({ ...previous, pages: { ...previous.pages, [source.id]: { items: page.items, nextCursor: page.nextCursor, loading: false, error: '' } } })));
      }).catch(reason => {
        if (serial.current !== token) return;
        setResults(previous => ({ ...previous, pages: { ...previous.pages, [source.id]: { items: [], nextCursor: null, loading: false, error: String(reason) } } }));
      });
    }
    return () => { serial.current++; controller.abort(); if (searchAbort.current === controller) searchAbort.current = null; };
  }, [active, sourcesLoaded, requestKey]);

  const hasKeyword = keyword.length > 0;
  const localIndex = useMemo(() => hasKeyword ? localTracks.map(track => ({ track, text: normalizeSearchText([track.title, track.artist, track.album].join(' ')) })) : [], [localTracks, hasKeyword]);
  const localResults = useMemo(() => {
    if (!keyword) return [];
    const query = normalizeSearchText(keyword);
    if (!query) return [];
    const terms = query.split(' ');
    const matches: TrackView[] = [];
    for (const item of localIndex) {
      if (terms.every(term => item.text.includes(term))) matches.push(item.track);
    }
    return rankSearchGroups(matches, keyword).slice(0, 50);
  }, [localIndex, keyword]);
  const selectedSources = enabled.filter(source => selected === 'all' || selected === source.id);
  const groups = useRef<{key:string;tracks:TrackView[]}>({key:'',tracks:[]});
  const visibleTracks = useMemo(() => {
    if (!keyword) return [];
    const sourceTracks = selected === 'local' || !currentResults ? [] : enabled.filter(source => selected === 'all' || selected === source.id).flatMap(source => results.pages[source.id]?.items ?? []);
    const candidates = selected === 'all' || selected === 'local' ? [...sourceTracks, ...localResults] : sourceTracks;
    const key = `${requestKey}\0${keyword}\0${selected}`;
    const previous = groups.current.key === key ? groups.current.tracks : [];
    groups.current = {key, tracks: mergeSearchGroups(previous, candidates, keyword)};
    return groups.current.tracks;
  }, [keyword, selected, currentResults, enabled, results, localResults]);
  const playableTracks = useMemo(() => visibleTracks.filter(track => track.source !== 'custom' || (track.searchAlternatives || [track]).some(candidate => enabled.some(source => source.id === candidate.providerId && source.manifest.capabilities.includes('resolvePlayback')))), [enabled, visibleTracks]);
  const loading = Boolean(active && keyword && selected !== 'local' && (!sourcesLoaded || searchText !== keyword || selectedSources.some(source => !pages[source.id] || pages[source.id].loading)));
  const searchError = selected === 'local' ? '' : sourcesError || selectedSources.map(source => pages[source.id]?.error).find(Boolean) || '';

  const loadMore = (source: InstalledSource) => {
    const old = pages[source.id];
    const signal = searchAbort.current?.signal;
    if (!old?.nextCursor || old.loading || !window.yzqxy?.sources || !signal || signal.aborted) return;
    const token = serial.current;
    const lock = `${token}\0${source.id}\0${old.nextCursor}`;
    if (paginationLocks.current.has(lock)) return;
    paginationLocks.current.add(lock);
    setResults(previous => ({ ...previous, pages: { ...previous.pages, [source.id]: { ...previous.pages[source.id], loading: true } } }));
    void sourceRequest(id => window.yzqxy!.sources.search(source.id, searchText, old.nextCursor, 25, id), signal).then(page => {
      if (serial.current !== token) return;
      setResults(previous => {
        const current = previous.pages[source.id];
        const ids = new Set(current.items.map(track => track.id));
        return { ...previous, pages: { ...previous.pages, [source.id]: { items: [...current.items, ...page.items.filter(track => !ids.has(track.id))], nextCursor: page.nextCursor, loading: false, error: '' } } };
      });
    }).catch(reason => {
      if (serial.current !== token) return;
      setResults(previous => ({ ...previous, pages: { ...previous.pages, [source.id]: { ...previous.pages[source.id], loading: false, error: String(reason) } } }));
    }).finally(() => paginationLocks.current.delete(lock));
  };

  return { enabled, selected, setSelected, pages, keyword, localResults, visibleTracks, playableTracks, loading, sourcesError, searchError, submit, loadMore };
}

export type MusicSearch = ReturnType<typeof useMusicSearch>;
