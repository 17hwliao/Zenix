import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Heart, ListMusic, Star } from 'lucide-react';
import '../../src/ui/Zenix.css';
import '../../src/mobile/mobile.css';
import '../../src/mobile/mobile-redesign.css';
import '../../src/mobile/mobile-craft.css';
import PlaybackQuickControl, { type PracticeState } from '../../src/ui/PlaybackQuickPanel';
import TrackVersions from '../../src/ui/TrackVersions';
import type { InstalledSource, RepeatMode } from '../../src/core/types';
import type { TrackView } from '../../src/ui/types';

const fixture = window as any;

const track: TrackView = {
  id: 'song-1',
  path: 'custom:s1:song-1',
  title: '青花瓷',
  artist: '周杰伦',
  album: '我很忙',
  duration: 239,
  source: 'custom',
  providerId: 's1',
  remoteId: 'r1',
  searchAlternatives: [
    { id: 'song-1', path: 'custom:s1:song-1', title: '青花瓷', artist: '周杰伦', duration: 239, source: 'custom', providerId: 's1', remoteId: 'r1' },
    { id: 'song-2', path: 'custom:s2:song-2', title: '青花瓷 (Live)', artist: '周杰伦', duration: 245, source: 'custom', providerId: 's2', remoteId: 'r2' },
  ],
};

const sources: InstalledSource[] = [
  { id: 's1', kind: 'lx', enabled: true, manifest: { id: 's1', name: '源一', version: '1.0', capabilities: ['resolvePlayback'], settings: [], qualities: ['320k'] } } as any,
  { id: 's2', kind: 'lx', enabled: true, manifest: { id: 's2', name: '源二', version: '1.0', capabilities: ['resolvePlayback'], settings: [], qualities: ['flac'] } } as any,
];

function Demo() {
  const [version,setVersion]=useState(track);
  fixture.switchVersion=()=>setVersion({...track,remoteId:'live',duration:12});
  const [mobile, setMobile] = useState(true);
  const [position, setPosition] = useState(42.5);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState<RepeatMode>('all');
  const [volume, setVolume] = useState(0.75);
  const [muted, setMuted] = useState(false);
  const [queueOpened, setQueueOpened] = useState(0);
  const [practice, setPractice] = useState<PracticeState>({ loop: null, rate: 1 });

  fixture.state = { mobile, position, shuffle, repeat, volume, muted, queueOpened, practice };
  fixture.setMobile = setMobile;
  fixture.setPosition = setPosition;

  const readPractice = async () => practice;
  const applyPractice = async (args: { enabled?: boolean; start?: number; end?: number; rate?: number }) => {
    const next: PracticeState = {
      loop: args.enabled === false ? null : args.enabled ? { trackId: track.id, start: args.start ?? 0, end: args.end ?? 20 } : practice.loop,
      rate: args.rate ?? practice.rate,
    };
    setPractice(next);
    return next;
  };

  if (mobile) {
    return (
      <div className="zenix-mobile page-space" style={{ minHeight: '100vh', padding: 16, background: '#11141d' }}>
        <article className="space-sticker is-focused is-expanded is-current" style={{ position: 'relative', width: 'min(340px, 100%)', height: 420, margin: '40px auto', borderRadius: 22, border: '1px solid #d5b485', background: 'linear-gradient(155deg,#2a2117,#141720)' }}>
          <div className="sticker-toolbar">
            <div className="track-actions">
              <button type="button" aria-label="喜欢"><Heart size={16} /></button>
              <button type="button" aria-label="收藏"><Star size={16} /></button>
              <button type="button" aria-label="加入歌单"><ListMusic size={16} /></button>
            </div>
            <div className="sticker-toolbar-right">
              <PlaybackQuickControl
                mobile
                compact
                currentTrack={version}
                position={position}
                duration={version.duration}
                queueCount={12}
                shuffle={shuffle}
                repeat={repeat}
                volume={volume}
                onOpenQueue={() => setQueueOpened(v => v + 1)}
                onSetShuffle={setShuffle}
                onSetRepeat={setRepeat}
                onVolumeChange={setVolume}
                readPractice={readPractice}
                applyPractice={applyPractice}
                getLivePosition={() => position}
              />
              <TrackVersions track={track} selected={track} sources={sources} select={() => {}} load={async () => ({ smoothPriority: false, sources: {} } as any)} />
            </div>
          </div>
        </article>
      </div>
    );
  }

  return (
    <div className="yz-lattice" style={{ position: 'relative', width: '100vw', height: '100vh', background: '#10131c' }}>
      <div className="yz-sticker is-expanded is-current" style={{ position: 'relative', width: 520, height: 340, margin: '80px auto', borderRadius: 18, border: '1px solid rgba(255,255,255,.2)', background: 'linear-gradient(150deg,#252d3d,#111520)' }}>
        <div className="yz-sticker-focus-controls">
          <div className="yz-sticker-focus-bar">
            <PlaybackQuickControl
              compact
              currentTrack={track}
              position={position}
              duration={track.duration}
              queueCount={12}
              shuffle={shuffle}
              repeat={repeat}
              volume={volume}
              muted={muted}
              onOpenQueue={() => setQueueOpened(v => v + 1)}
              onSetShuffle={setShuffle}
              onSetRepeat={setRepeat}
              onVolumeChange={setVolume}
              onToggleMute={() => setMuted(v => !v)}
              readPractice={readPractice}
              applyPractice={applyPractice}
              getLivePosition={() => position}
            />
            <TrackVersions track={track} selected={track} sources={sources} select={() => {}} load={async () => ({ smoothPriority: false, sources: {} } as any)} />
          </div>
        </div>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Demo />);
