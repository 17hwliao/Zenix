import React from 'react';
import {requestAssistantUi} from '../../src/features/assistant/controlUi';
import {createRoot} from 'react-dom/client';
import ZenixShell from '../../src/ui/ZenixShell';
import AssistantCornerCharacter from '../../src/features/assistant/AssistantCornerCharacter';
import '../../src/features/assistant/conversation.css';
import LatticePlayer from '../../src/ui/LatticePlayer';

const noop = () => {};
const root = createRoot(document.getElementById('root')!);
const personal = {liked: [], favorites: [], history: [], playlists: []};
const track = (id: string) => ({id, title: `Fixture ${id}`, artist: 'Regression Artist', album: 'Fixture', source: 'local' as const, path: '', audioUrl: '', duration: 120});
const songs = [{...track('A'),coverUrl:'/scripts/fixtures/local-cover.svg'}, track('B')];
const versionCandidates = Array.from({length: 4}, (_, index) => ({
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
const versionTracks = versionCandidates.map((candidate, index) => ({
  ...candidate,
  searchAlternatives: versionCandidates,
  ...(index === 0 ? {} : {title: `Fixture version ${index}`, artist: 'Regression Artist'}),
}));

const fixture = {
  assistantUi: requestAssistantUi,
  lyricSeeks: [] as number[],
  renderLyrics: () => root.render(<><LatticePlayer
    track={songs[0]}
    expandRequest={1}
    hasPlayback
    displayTracks={songs}
    queue={songs}
    queueIndex={0}
    personal={personal}
    playing={false}
    position={30}
    duration={120}
    volume={.5}
    muted={false}
    shuffle={false}
    repeat="all"
    lyrics={[
      {time: 0, text: '第一句歌词'},
      {time: 20, text: '当前播放歌词'},
      {time: 60, text: '下一句歌词'},
      ...Array.from({length:15}, (_, i) => ({time:64+i*3, text:'测试歌词 '+(i+4)})),
    ]}
    onPlayTrack={item => fixture.plays.push(item.id)}
    onBack={noop}
    onTogglePlay={() => fixture.toggles++}
    onPrevious={noop}
    onNext={noop}
    onSeek={seconds => fixture.lyricSeeks.push(seconds)}
    onVolumeChange={noop}
    onOpenQueue={noop}
    onExpandPlayer={noop}
    onOpenSettings={noop}
    onOpenSearch={noop}
  /><aside className="assistant-conversation" data-open="false" data-phase="idle">
    <AssistantCornerCharacter phase="idle" invoke={async () => { throw Error('unexpected assistant invocation'); }} onOpen={noop}/>
  </aside></>),
  toggles: 0,
  replays: 0,
  plays: [] as string[],
  renderWall: (count: number) => {
    const wall = Array.from({length: count}, (_, index) => track(String(index)));
    root.render(<LatticePlayer
      track={wall[0]}
      hasPlayback={false}
      displayTracks={wall}
      queue={[]}
      queueIndex={-1}
      personal={personal}
      playing={false}
      position={0}
      duration={120}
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
    />);
  },
  renderVersionStress: (current: boolean) => root.render(<LatticePlayer
    track={versionTracks[0]}
    hasPlayback={current}
    displayTracks={versionTracks}
    queue={current ? versionTracks : []}
    queueIndex={current ? 0 : -1}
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
  />),
};

(window as any).fixture = fixture;
localStorage.clear();
localStorage.setItem('zenix.desktopLayout.v1', 'classic');
localStorage.setItem('zenix.ui-sounds.v1', '{"enabled":false}');

root.render(<ZenixShell
  tracks={songs}
  queue={songs}
  currentTrack={songs[0]}
  appearanceBackground={{kind: 'image', url: 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%221600%22 height=%22900%22%3E%3Crect width=%221600%22 height=%22900%22 fill=%22%23152135%22/%3E%3Ccircle cx=%221250%22 cy=%22260%22 r=%22320%22 fill=%22%23c84b31%22/%3E%3C/svg%3E', name: 'fixture-background.svg'}}
  personal={{
    liked: [songs[1]],
    favorites: [],
    history: songs.map(item => ({id: item.id, track: item, playedAt: 1})),
    playlists: [{id: 'test-library-list', name: '测试歌单', tracks: [songs[1], songs[0]]}],
  }}
  playing={false}
  position={30}
  duration={120}
  volume={.5}
  lyrics={[
    {time: 0, text: 'Fixture first line'},
    {time: 20, text: '当前播放的歌词'},
    {time: 60, text: 'Fixture final line'},
  ]}
  onPlayTrack={item => fixture.plays.push(item.id)}
  onTogglePlay={() => fixture.toggles++}
  onPrevious={noop}
  onNext={noop}
  onSeek={noop}
  onVolumeChange={noop}
  onImportFolder={noop}
  onMinimize={noop}
  onMaximize={noop}
  onClose={noop}
  onReplayIntro={() => { fixture.replays += 1; }}
  onStartRoaming={noop}
/>);
