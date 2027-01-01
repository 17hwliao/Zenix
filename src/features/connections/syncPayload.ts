import type {PersonalState,Track} from '../../core/types';
import type {SyncWallpaperMeta,TransferPayload} from './ConnectionsPanel';

function song({id,title,artist,album,providerId,remoteId,source,duration}:Track) {
  if(source==='local') throw Error('本地歌曲不能直接同步，请先选择在线版本');
  return {id,title,artist,album,providerId,remoteId,source,duration};
}

export function syncPayload(sections:string[],personal:PersonalState,preferences?:Record<string,unknown>,wallpaper?:SyncWallpaperMeta) {
  const selected = {
    ...(sections.includes('liked') ? {liked:personal.liked.map(song)} : {}),
    ...(sections.includes('favorites') ? {favorites:personal.favorites.map(song)} : {}),
    ...(sections.includes('playlists') ? {playlists:personal.playlists.map(({name,tracks})=>({name,tracks:tracks.map(song)}))} : {}),
  };
  return {
    kind:'sync' as const,sections,
    ...(Object.keys(selected).length ? {personal:selected} : {}),
    ...(sections.includes('preferences') && preferences ? {preferences:{version:preferences.version,roaming:preferences.roaming}} : {}),
    ...(sections.includes('wallpaper') && wallpaper ? {wallpaper} : {}),
  };
}

export function claimedPayload(id:string,claim?:{id:string;status:string;payload:TransferPayload}) {
  if(!claim || claim.id!==id || claim.status!=='processing'||!claim.payload) throw Error('未能领取当前请求，请刷新后重试');
  return claim.payload;
}
