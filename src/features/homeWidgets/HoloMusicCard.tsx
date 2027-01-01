import {Disc3} from 'lucide-react';
import type {TrackView} from '../../ui/types';
import {trackCoverUrl} from '../../core/trackCover';
import {duration,type Habits} from './habitsAnalytics';
import PrismFlashCard from './PrismFlashCard';
import {resolveCard,type MusicContext} from './prismCardTypes';
import {usePrismCard} from './prismCardStorage';
import './HoloMusicCard.css';

export function Album({track}:{track?:TrackView|null}){
  const url=trackCoverUrl(track);
  return <span className="hw-album"><Disc3 aria-hidden/>{url&&<img key={url} alt="" src={url} onError={e=>e.currentTarget.hidden=true}/>}</span>;
}

export function HourClock({data}:{data:Habits}){
  const max=Math.max(1,...data.hours);
  return <svg className="hw-clock" viewBox="-60 -60 120 120" role="img" aria-label={data.peakHour===null?'尚无小时记录':'最常听 '+data.peakHour+' 点'}>
    <circle r="29" fill="none" stroke="currentColor" opacity=".22"/>
    {data.hours.map((s,i)=><line key={i} transform={'rotate('+i*15+')'} y1="-34" y2={-38-s/max*18} stroke={i===data.peakHour?'var(--hw-c)':'var(--hw-a)'} strokeOpacity={s?1:.36} strokeLinecap="round" strokeWidth={i===data.peakHour?6:3.5}><title>{i} 点 · {duration(s)}</title></line>)}
    <text textAnchor="middle" y="6" fill="currentColor" fontSize="17" fontWeight="700">{data.peakHour===null?'24h':data.peakHour+' 时'}</text>
  </svg>;
}
export default function HoloMusicCard(props:MusicContext & {onOpen?:()=>void}){
  const config=usePrismCard(props.prefs.theme);
  return <PrismFlashCard card={resolveCard(config,props)} context="story" onOpen={props.onOpen}/>;
}
