import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import LatticePlayer from '../../src/ui/LatticePlayer';
import StickerSpace from '../../src/mobile/StickerSpace';
import '../../src/ui/Zenix.css';
import '../../src/mobile/mobile.css';
import '../../src/mobile/mobile-redesign.css';

const noop = () => {};
const versions = Array.from({length: 4}, (_, index) => ({
  id: `version-${index}`,
  title: 'IRIS OUT · 超长标题用于验证版本来源按钮不会挤压贴纸底部控制区',
  artist: `测试艺术家 ${index + 1}`,
  album: '测试专辑',
  duration: 205,
  source: 'custom' as const,
  providerId: `fixture-source-${index}`,
  remoteId: `remote-${index}`,
  path: '',
  audioUrl: '',
}));
const songs = versions.map((candidate, index) => ({
  ...candidate,
  title: index === 0 ? candidate.title : `Fixture version ${index}`,
  artist: index === 0 ? candidate.artist : 'Regression Artist',
  searchAlternatives: versions,
}));
const personal = {liked: [], favorites: [], history: [], playlists: []};
const playback = (current: boolean) => ({
  track: current ? songs[0] : undefined,
  playing: false,
  position: 30,
  duration: 205,
  volume: .5,
  muted: false,
  shuffle: false,
  repeat: 'all' as const,
  queue: songs,
  queueIndex: current ? 0 : -1,
});
const fixture = {
  current: false,
  setCurrent(value: boolean) {
    fixture.current = value;
    render();
  },
};
(window as any).versionLayoutFixture = fixture;
(window as any).yzqxy = {
  sources: {
    diagnostics: async () => ({smooth: false, sources: {}}),
  },
};

function actions() {
  return <>
    <button type="button" aria-label="喜欢歌曲">♥</button>
    <button type="button" aria-label="收藏歌曲">☆</button>
    <button type="button" aria-label="加入播放队列">≡</button>
  </>;
}

function App() {
  const [, update] = useState(0);
  const mode = new URLSearchParams(location.search).get('mode') || 'desktop';
  fixture.setCurrent = (value: boolean) => {
    fixture.current = value;
    update(value => value + 1);
  };
  if (mode === 'mobile') {
    return <div className="zenix-mobile page-space" style={{width:'100vw',height:'100dvh'}}>
      <StickerSpace
        songs={songs}
        state={{
          playback: playback(fixture.current),
          personal,
          sources: [],
          cache: {usedBytes: 0, limitMiB: 512, enabled: true},
        }}
        label="版本布局压力测试"
        focusRequest={0}
        play={noop}
        full={noop}
        actions={actions}
        seek={noop}
      />
    </div>;
  }
  return <div className="yz-shell yz-shell--player">
    <LatticePlayer
      track={songs[0]}
      hasPlayback={fixture.current}
      displayTracks={songs}
      queue={songs}
      queueIndex={0}
      personal={personal}
      playing={false}
      position={30}
      duration={205}
      volume={.5}
      muted={false}
      shuffle={false}
      repeat="all"
      lyrics={[]}
      onPlayTrack={noop}
      onBack={noop}
      onTogglePlay={noop}
      onPrevious={noop}
      onNext={noop}
      onSeek={noop}
      onVolumeChange={noop}
      onOpenQueue={noop}
      onExpandPlayer={noop}
      onOpenSettings={noop}
      onOpenSearch={noop}
    />
  </div>;
}

localStorage.clear();
localStorage.setItem('zenix.space.presentation.v2', JSON.stringify({schema:2, mode:'sticker', cardScale:1}));
localStorage.setItem('zenix.ui-sounds.v1', '{"enabled":false}');
const root = createRoot(document.getElementById('root')!);
function render() {
  root.render(<App />);
}
render();
