import {lazy,Suspense,useEffect,useId,useMemo,useRef,useState} from 'react';
import {Mic2,Search,Users} from 'lucide-react';
import type {InstalledSource,RawLyrics,Track} from '../../core/types';
import {recordingFor,recordingIdentity} from '../recording';
import KaraokeSongSearch from './KaraokeSongSearch';
import GlassSelect from '../../ui/GlassSelect';
import './KaraokeModes.css';

const SoloPanel = lazy(() => import('./KaraokePanel'));
const LanPanel = lazy(() => import('./KaraokeLanPanel'));

export default function KaraokeModes({mobile,initialMode='solo',tracks,sources,readLyrics,reducedMotion,playbackWasPlaying,onBack}: {
  mobile: boolean;
  initialMode?: 'solo'|'lan';
  tracks: readonly Track[];
  sources: readonly InstalledSource[];
  readLyrics(track: Track): Promise<RawLyrics | null>;
  reducedMotion: boolean;
  playbackWasPlaying: boolean;
  onBack(): void;
}) {
  const [mode,setMode] = useState<'solo'|'lan'>(initialMode);
  const [selection,setSelection] = useState<Track>();
  const [searchOpen,setSearchOpen] = useState(false);
  const searchId = useId();
  const searchButton = useRef<HTMLButtonElement>(null);
  const choices = useMemo(() => {
    const list = new Map<string,Track>();
    for (const input of tracks) {
      const track = recordingFor(input);
      if (track.availability === 'unavailable') continue;
      const identity = encodeURIComponent(recordingIdentity(track));
      if (!list.has(identity)) list.set(identity,track);
    }
    if (selection) list.set(encodeURIComponent(recordingIdentity(selection)),selection);
    return list;
  },[tracks,selection]);
  const track = selection ?? choices.values().next().value;
  const selected = track ? encodeURIComponent(recordingIdentity(track)) : undefined;
  useEffect(() => {
    if (!selection && track) setSelection(track);
  },[selection,track]);
  useEffect(() => {
    setMode(initialMode);
    if (initialMode === 'lan') setSearchOpen(false);
  }, [initialMode]);

  return <div className="zenix-karaoke-modes">
    <div className="zenix-karaoke-mode-header">
      <div className="zenix-karaoke-mode-buttons" role="group" aria-label="K 歌模式">
        <button type="button" aria-pressed={mode === 'solo'} onClick={() => setMode('solo')}><Mic2 size={17} aria-hidden="true"/>个人练唱</button>
        <button type="button" aria-pressed={mode === 'lan'} onClick={() => {
          setSearchOpen(false);
          setMode('lan');
        }}><Users size={17} aria-hidden="true"/>歌曲 PK</button>
      </div>
      <div className="zenix-karaoke-song-controls">
        {mode==='solo'&&choices.size > 0 && <div className="zenix-karaoke-solo-picker"><span>练唱歌曲</span><GlassSelect label="练唱歌曲" value={selected || ''} onChange={id => setSelection(choices.get(id))}
          options={[...choices].map(([value,song]) => ({value,label:`${song.title}${song.artist ? ` · ${song.artist}` : ''}`}))}/></div>}
        <button ref={searchButton} type="button" aria-expanded={searchOpen} aria-controls={searchOpen ? searchId : undefined}
          onClick={() => setSearchOpen(open => !open)}><Search size={16} aria-hidden="true"/>{mode==='lan'?'搜索对战歌曲':'搜索歌曲'}</button>
      </div>
    </div>
    {searchOpen && <KaraokeSongSearch id={searchId} mobile={mobile} tracks={[...choices.values()]} sources={sources} onSelect={song => {
      setSelection(recordingFor(song));
      setSearchOpen(false);
      searchButton.current?.focus();
    }}/>}
    <Suspense fallback={<div className="zenix-feature-karaoke-loading" role="status">正在准备 K 歌</div>}>
      {mode === 'solo' ? <SoloPanel key={selected ?? 'empty'} mobile={mobile} track={track} tracks={[...choices.values()]} sources={sources} playbackWasPlaying={playbackWasPlaying} readLyrics={readLyrics}/>
        : <LanPanel mobile={mobile} tracks={[...choices.values()]} sources={sources} readLyrics={readLyrics} reducedMotion={reducedMotion} onBack={onBack}/>}
    </Suspense>
  </div>;
}
