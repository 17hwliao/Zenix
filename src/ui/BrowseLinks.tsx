import type {TrackView} from './types';
import './ListeningTools.css';

export default function BrowseLinks({track}:{track:TrackView}){
  const open=(kind:'artist'|'album',name:string)=>window.dispatchEvent(new CustomEvent('zenix-browse',{detail:{kind,name}}));
  return <span className="listening-row"><button onClick={event=>{event.stopPropagation();open('artist',track.artist);}}>{track.artist||'未知歌手'}</button>{track.album&&<button onClick={event=>{event.stopPropagation();open('album',track.album!);}}>《{track.album}》</button>}</span>;
}
