import type {Track} from '../../core/types';

export type SuggestionContext = {
  currentTrack?: Track|null;
  playing?: boolean;
  history?: Track[];
  liked?: Track[];
  favorites?: Track[];
  playlists?: {id:string;name:string;tracks:Track[]}[];
  modelConfigured: boolean;
};

export function buildChatSuggestions(context:SuggestionContext) {
  const result:{text:string;instant:boolean}[] = [];
  const add = (text:string,instant=false) => {
    if (result.length<4 && !result.some(item=>item.text===text)) result.push({text,instant});
  };
  const {currentTrack,playing,history=[],liked=[],favorites=[],playlists=[],modelConfigured} = context;
  const tracks = [...history,...liked,...favorites].filter(track=>track?.title?.trim());
  const song = tracks.find(track=>track.id!==currentTrack?.id) ?? tracks[0] ?? currentTrack;
  if (song?.title && (!playing || song.id!==currentTrack?.id)) {
    add(song.artist?.trim() ? '播放 '+song.artist.trim()+' 的 '+song.title.trim() : '继续听 '+song.title.trim());
  }
  const playlist = playlists.find(list=>list.name?.trim());
  if (playlist) add('打开「'+playlist.name.trim()+'」歌单');
  if (modelConfigured) add(tracks.length ? '按我常听的风格推荐几首歌' : '推荐几首适合放松的歌');
  else add('当前怎么让你变得智能',true);
  if (playing) add('20 分钟后停止播放');
  if (tracks.length || playing) add('开启音乐漫游');
  add('介绍一下你自己',true);
  add('搜索一首轻音乐');
  add('打开音乐空间');
  return result;
}

export function buildComposerPlaceholder(context:SuggestionContext) {
  const title = context.currentTrack?.title?.trim();
  if (title && context.playing) return '聊聊《'+title.slice(0,16)+'》或换首歌…';
  if (context.modelConfigured) return '问我音乐、发消息或图片…';
  return context.history?.length ? '点首歌，或聊聊最近在听什么…' : '点首歌，或发图聊聊…';
}
