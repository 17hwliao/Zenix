import {useEffect, useState} from 'react';

export type BackgroundFraming = {mediaKey:string; zoom:number; x:number; y:number};
export type CropRect = {left:number; top:number; width:number; height:number};
export const BACKGROUND_FRAMING_KEY = 'zenix.background-framing.v1';
const changed = 'zenix:background-framing-changed';
const limit = (v:number, min:number, max:number) => Math.max(min, Math.min(max, v));
const finite = (v:unknown, fallback:number) => typeof v === 'number' && Number.isFinite(v) ? v : fallback;

export function normalizeMediaKey(url?:string|null) {
  if (!url) return '';
  if (/^(blob|data):/i.test(url)) {
    let hash = 0;
    for (let i=0; i<url.length; i+=Math.max(1,Math.floor(url.length/128))) hash = Math.imul(hash,31)+url.charCodeAt(i)|0;
    return url.slice(0,32)+':'+url.length+':'+hash;
  }
  const [path, query] = url.split('#')[0].split('?');
  const params = new URLSearchParams(query);
  params.delete('v');
  return path + (params.size ? '?'+params.toString() : '');
}

export function isDefaultFraming(f?:BackgroundFraming|null) {
  return !f || (Math.abs(f.zoom-1)<.005 && Math.abs(f.x-.5)<.002 && Math.abs(f.y-.5)<.002);
}

export function clampFraming(input:Partial<BackgroundFraming>, mediaKey:string):BackgroundFraming {
  return {mediaKey, zoom:limit(finite(input.zoom,1),1,4),
    x:limit(finite(input.x,.5),0,1), y:limit(finite(input.y,.5),0,1)};
}

export function computeCoverMetrics(w:number,h:number,mw:number,mh:number,framing:BackgroundFraming) {
  const {zoom,x,y} = clampFraming(framing,framing.mediaKey);
  const coverScale = Math.max(w/mw,h/mh);
  const renderedW = mw*coverScale*zoom, renderedH = mh*coverScale*zoom;
  const slackX = Math.max(0,renderedW-w), slackY = Math.max(0,renderedH-h);
  return {coverScale,renderedW,renderedH,slackX,slackY,left:-slackX*x,top:-slackY*y};
}

export function computeCropRectOnStage(w:number,h:number,aspect:number,framing:BackgroundFraming):CropRect {
  const {zoom,x,y} = clampFraming(framing,framing.mediaKey);
  const width = Math.min(w,h*aspect)/zoom, height = width/aspect;
  return {width,height,left:Math.max(0,w-width)*x,top:Math.max(0,h-height)*y};
}

export function framingFromCropRect(w:number,h:number,aspect:number,rect:CropRect,mediaKey:string) {
  const max = Math.min(w,h*aspect);
  const width = limit(rect.width,max/4,max), height = width/aspect;
  // At full coverage there is no meaningful position on the constrained axis.
  return clampFraming({zoom:max/width, x:w-width>1e-7 ? rect.left/(w-width) : .5,
    y:h-height>1e-7 ? rect.top/(h-height) : .5},mediaKey);
}

// Edges anchor the opposite midpoint. Corners anchor the diagonally opposite corner.
export function resizeCrop(w:number,h:number,aspect:number,r:CropRect,handle:string,dx:number,dy:number):CropRect {
  const sx = handle.includes('w') ? -1 : handle.includes('e') ? 1 : 0;
  const sy = handle.includes('n') ? -1 : handle.includes('s') ? 1 : 0;
  const ax = r.left+r.width*(1-sx)/2, ay = r.top+r.height*(1-sy)/2;
  const room = (size:number,a:number,s:number) => s ? (s>0 ? size-a : a) : 2*Math.min(a,size-a);
  const max = Math.min(room(w,ax,sx),room(h,ay,sy)*aspect);
  const delta = (sx*dx+sy*dy/aspect)/(sx*sx+sy*sy/(aspect*aspect));
  const width = limit(r.width+delta,Math.min(w,h*aspect)/4,max);
  return {width,height:width/aspect,left:ax-width*(1-sx)/2,top:ay-width*(1-sy)/(2*aspect)};
}

export function readBackgroundFraming(url?:string|null) {
  const key = normalizeMediaKey(url);
  try {
    const f = JSON.parse(localStorage.getItem(BACKGROUND_FRAMING_KEY) || 'null');
    if (key && f?.mediaKey===key) return clampFraming(f,key);
  } catch { /* Missing, blocked or invalid settings use cover. */ }
  return clampFraming({},key);
}
export function saveBackgroundFraming(f:BackgroundFraming) {
  localStorage.setItem(BACKGROUND_FRAMING_KEY, JSON.stringify(clampFraming(f,f.mediaKey)));
  window.dispatchEvent(new Event(changed));
}
export function clearBackgroundFraming() {
  localStorage.removeItem(BACKGROUND_FRAMING_KEY);
  window.dispatchEvent(new Event(changed));
}
export function useBackgroundFraming(url?:string|null) {
  const [value,setValue] = useState(() => readBackgroundFraming(url));
  useEffect(() => {
    const update = () => setValue(readBackgroundFraming(url));
    update();
    window.addEventListener(changed,update);
    window.addEventListener('storage',update);
    return () => {window.removeEventListener(changed,update); window.removeEventListener('storage',update);};
  }, [url]);
  return value.mediaKey===normalizeMediaKey(url) ? value : readBackgroundFraming(url);
}
