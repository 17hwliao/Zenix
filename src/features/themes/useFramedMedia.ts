import {useLayoutEffect, useState, type SyntheticEvent, type CSSProperties} from 'react';
import {computeCoverMetrics, isDefaultFraming, useBackgroundFraming} from './backgroundFraming';

export function useFramedMedia(url?:string|null) {
  const framing = useBackgroundFraming(url);
  const [loaded,setLoaded] = useState<{url?:string|null; width:number; height:number; parent:HTMLElement}>();
  const [size,setSize] = useState({width:0,height:0});
  const measure = ({currentTarget:media}:SyntheticEvent<HTMLImageElement|HTMLVideoElement>) => {
    const width = media instanceof HTMLImageElement ? media.naturalWidth : media.videoWidth;
    const height = media instanceof HTMLImageElement ? media.naturalHeight : media.videoHeight;
    if (width && height && media.parentElement) setLoaded({url,width,height,parent:media.parentElement});
  };
  const custom = !isDefaultFraming(framing) && loaded?.url===url;
  useLayoutEffect(() => {
    if (!custom || !loaded) return;
    const update = () => setSize({width:loaded.parent.clientWidth,height:loaded.parent.clientHeight});
    const observer = new ResizeObserver(update);
    observer.observe(loaded.parent);
    update();
    return () => observer.disconnect();
  },[loaded,custom]);
  const events = {onLoadCapture:measure,onLoadedMetadataCapture:measure};
  if (!custom || !loaded || !size.width || !size.height) return events;
  const m = computeCoverMetrics(size.width,size.height,loaded.width,loaded.height,framing);
  const style:CSSProperties = {position:'absolute',right:'auto',bottom:'auto',left:m.left,top:m.top,
    width:m.renderedW,height:m.renderedH,maxWidth:'none',maxHeight:'none',objectFit:'fill',transform:'none',transition:'none'};
  return {...events,style,'data-custom-framed':'true'};
}
