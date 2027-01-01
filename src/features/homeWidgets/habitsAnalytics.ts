import type {Stats} from '../../ui/MusicTools';
import type {TrackView} from '../../ui/types';
import {slots, type ListeningProps, type Period} from './types';

const pad = (n:number)=>String(n).padStart(2,'0');
export function localDay(d:Date) {
  return [d.getFullYear(),pad(d.getMonth()+1),pad(d.getDate())].join('-');
}
export function periodRange(period:Period, now=new Date()) {
  return {from:localDay(new Date(now.getFullYear(),period==='month'?now.getMonth():0,1)),to:localDay(now)};
}
export function duration(s:number) {
  if(!s) return '待记录';
  return s<60 ? Math.ceil(s)+' 秒' : s<3600 ? Math.floor(s/60)+' 分钟' : Math.floor(s/3600)+' 小时 '+Math.floor(s%3600/60)+' 分';
}
const key = (song:Pick<TrackView,'title'|'artist'>)=>[song.title,song.artist].map(v=>(v||'').slice(0,300).normalize('NFKC').toLowerCase()).join('\0');
const emptyHours = ()=>Array<number>(24).fill(0);
const weekend = (date:string)=>[0,6].includes(new Date(date).getUTCDay());

export function catalog({personal,currentTrack,tracks,queue}:ListeningProps) {
  const index=new Map<string,TrackView>();
  function add(t:TrackView) {const k=key(t); if(!index.has(k))index.set(k,t);}
  if(currentTrack)add(currentTrack);
  queue?.forEach(add);
  tracks?.forEach(add);
  personal?.history.forEach(({track})=>add(track));
  personal?.liked.forEach(add);
  personal?.favorites.forEach(add);
  personal?.playlists.forEach(list=>list.tracks.forEach(add));
  return index;
}

// Deduplicated history cannot reconstruct actual repeats. Estimate one track
// length per dated entry and never invent dates for undated library items.
function estimate({personal}:ListeningProps, period:Period, now:Date):Stats {
  const {from,to}=periodRange(period,now), hours=emptyHours();
  const days=new Map<string,Stats['days'][number]>(), songs=new Map<string,Stats['topTracks'][number]>();
  const artists=new Map<string,Stats['topArtists'][number]>();
  let seconds=0, plays=0;
  function include(track:TrackView,d?:Date) {
    const id=key(track);
    if(!d && songs.has(id))return;
    const length=track.duration>0 ? Math.min(3600,track.duration) : 180;
    const {title,artist}=track;
    const song=songs.get(id) || {title,artist,seconds:0,plays:0};
    const singer=artists.get(artist) || {name:artist||'未知歌手',seconds:0,plays:0};
    song.seconds+=length; song.plays++; songs.set(id,song);
    singer.seconds+=length; singer.plays++; artists.set(artist,singer);
    seconds+=length; plays++;
    if(d){
      const date=localDay(d), day=days.get(date)||{date,seconds:0,plays:0};
      day.seconds+=length; day.plays++; days.set(date,day);
      hours[d.getHours()]+=length;
    }
  }
  personal?.history.forEach(({track,playedAt})=>{
    const d=new Date(playedAt), day=localDay(d);
    if(day>=from && day<=to)include(track,d);
  });
  if(!plays){
    personal?.liked.forEach(t=>include(t));
    personal?.favorites.forEach(t=>include(t));
    personal?.playlists.forEach(list=>list.tracks.forEach(t=>include(t)));
    if(!plays)personal?.history.forEach(({track})=>include(track));
  }
  const ranked=<T extends {seconds:number}>(items:Iterable<T>)=>Array.from(items).sort((a,b)=>b.seconds-a.seconds).slice(0,10);
  return {startedAt:0,from,to,seconds,plays,hours,uniqueTracks:songs.size,activeDays:days.size,
    days:[...days.values()].sort((a,b)=>a.date.localeCompare(b.date)),topTracks:ranked(songs.values()),topArtists:ranked(artists.values())};
}
export const archetypes = {
  repeat:['单曲循环收藏家','把每个细节，听成熟悉的风景','#ffa6cd'],
  night:['深夜星轨漫游者','城市入睡，耳机里升起银河','#a5acff'],
  dawn:['晨光旋律捕手','第一束光，落在你的节拍上','#ffdb91'],
  weekend:['周末声浪旅人','把空闲时光，交给远方的浪','#6bf3ed'],
  explorer:['星际声音探险家','下一首，总会遇见新的坐标','#9af7c0'],
  steady:['日常节拍守护者','用旋律，串起平凡的日子','#fcb59a'],
  starter:['初遇旋律旅人','每段旅程，都从第一首歌开始','#a0ebff'],
};
export function analyzeHabits(raw:Stats|null, props:ListeningProps, goal:number, period:Period, now=new Date(), index=catalog(props)){
  const estimated=!raw || !(raw.seconds>0);
  const stats=estimated?estimate(props,period,now):raw;
  const hours=emptyHours().map((_,i)=>Math.max(0,stats.hours?.[i]||0));
  const bands=[0,0,0,0];
  hours.forEach((s,h)=>bands[h<5||h===23?3:h<9?0:h<18?1:2]+=s);
  const known=bands.reduce((a,b)=>a+b,0);
  const shares=bands.map(v=>known?v/known:0);
  const dominant=known?slots[bands.indexOf(Math.max(...bands))]:'等待时段记录';
  const peakHour=known?hours.indexOf(Math.max(...hours)):null;
  const active=stats.days.filter(d=>d.seconds>0);
  let current=0,longest=0,last=NaN,weekdays=0,weekends=0,met=0;
  let peak:Stats['peakDay']=null;
  for(const day of active){
    const date=Date.parse(day.date);
    current=date-last===86400000?current+1:1; last=date;
    longest=Math.max(current,longest);
    if(!peak||day.seconds>peak.seconds)peak=day;
    if(weekend(day.date))weekends+=day.seconds;else weekdays+=day.seconds;
    if(day.seconds>=goal*60)met++;
  }
  weekdays=stats.weekdaySeconds??weekdays; weekends=stats.weekendSeconds??weekends;
  const repeat=stats.plays?Math.min(1,Math.max(...stats.topTracks.map(t=>t.plays),0)/stats.plays):0;
  const diversity=stats.plays?Math.min(1,stats.uniqueTracks/stats.plays):0;
  const artistDiversity=stats.topTracks.length?new Set(stats.topTracks.map(t=>t.artist)).size/stats.topTracks.length:0;
  const persona=stats.plays>=3&&repeat>=.5?'repeat':shares[3]>=.45?'night':shares[0]>=.45?'dawn':
    weekends>weekdays?'weekend':stats.uniqueTracks>=5&&diversity>=.6&&artistDiversity>=.5?'explorer':
    stats.activeDays>=2?'steady':'starter';
  const [name,subtitle,color]=archetypes[persona];
  const today=active.find(d=>d.date===localDay(now))?.seconds||0;
  const tracks=stats.topTracks.map(song=>({...song,track:index.get(key(song))}));
  const note=estimated?(stats.seconds?'基于你的曲库与历史推算'+(!active.length?' · 曲库试听预估':''):'播放一首歌，开启你的记录'):known<stats.seconds-1?'时钟仅含已记录的小时':'';
  return {stats,tracks,note,estimated,hours,shares,dominant,peakHour,weekdays,weekends,repeat,diversity,artistDiversity,
    longest:stats.longestStreak??longest,current:stats.currentStreak??current,peak:stats.peakDay??peak,
    name,subtitle,color,persona,goal,today,progress:Math.min(1,today/(goal*60)),goalRate:active.length?met/active.length:0};
}
export type Habits=ReturnType<typeof analyzeHabits>;
