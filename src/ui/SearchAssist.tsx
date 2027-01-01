import { useMemo, useState } from 'react';
import type { Track } from '../core/types';
import { rememberSearch, searchHistory, suggestedSearches, writeLocal } from '../core/listening';
import './ListeningTools.css';
export default function SearchAssist({keyword, tracks, choose}: { keyword: string; tracks: Pick<Track, 'title' | 'artist' | 'album'>[]; choose: (value: string) => void }) {
  const [revision, setRevision] = useState(0);
  const suggestions = useMemo(() => suggestedSearches(keyword, tracks), [keyword, tracks, revision]);
  // Only render when there is something actionable; no placeholder hint cards.
  if (!suggestions.length) return null;
  return <section className="listening-search-assist" aria-label={keyword ? '输入建议' : '最近搜索'}>
    {!keyword && <div><strong>最近搜索</strong><button type="button" onClick={() => { writeLocal('zenix.searchHistory', []); setRevision(value => value + 1); }}>清空记录</button></div>}
    <div>{suggestions.map(value => <button type="button" key={value} onClick={() => { rememberSearch(value); choose(value); }}>{value}</button>)}</div>
  </section>;
}
