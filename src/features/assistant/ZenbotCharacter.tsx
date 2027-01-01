import {useEffect, useRef, useState} from 'react';
import {useZenbotSkin, type ZenbotScheme} from './zenbot-skin';

type Renderer = {ready: Promise<void>; setState(state: string, options: Record<string, unknown>): void; dispose(): void};
type ZenbotApi = {Renderer: new (canvas: HTMLCanvasElement, base: string, options?: Record<string, unknown>) => Renderer; expressions: string[]; motions: string[]};
declare global {interface Window {ZenixZenbot?: ZenbotApi}}

export const zenbotBase = new URL('assistant/zenbot', import.meta.env.DEV ? new URL('/', location.href) : new URL(import.meta.env.BASE_URL, document.baseURI)).href;
let loading: Promise<ZenbotApi> | undefined;

function loadRenderer() {
  loading ||= new Promise<ZenbotApi>((resolve, reject) => {
    if (window.ZenixZenbot) {resolve(window.ZenixZenbot); return;}
    const script = document.createElement('script');
    script.src = zenbotBase + '/renderer.js';
    script.onload = () => window.ZenixZenbot ? resolve(window.ZenixZenbot) : reject(Error('人物渲染器未就绪'));
    script.onerror = () => {loading = undefined; script.remove(); reject(Error('人物渲染器无法读取'));};
    document.head.append(script);
  });
  return loading;
}

export default function ZenbotCharacter({state, motion, expression,direction=1,tilt=0,gaze, reduced = false,groundAligned=false,scheme:chosenScheme,outfit:chosenOutfit}: {state: string; motion?: string; expression?: string;direction?:number;tilt?:number;gaze?:{x:number;y:number}; reduced?: boolean;groundAligned?:boolean;scheme?:ZenbotScheme;outfit?:'default'}) {
  const skin=useZenbotSkin(),scheme=chosenScheme||skin.scheme,outfit=chosenOutfit||skin.outfit;
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<Renderer | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const latest = useRef({state, motion, expression, reduced,direction,tilt,gaze,scheme,outfit});
  latest.current = {state, motion, expression, reduced,direction,tilt,gaze,scheme,outfit};
  useEffect(() => {
    let alive = true;
    void loadRenderer().then(api => {
      if (!alive || !canvas.current) return;
      const value = new api.Renderer(canvas.current, zenbotBase, {groundAligned,scheme:latest.current.scheme,outfit:latest.current.outfit});
      renderer.current = value;
      void value.ready.then(() => {
        if (alive) value.setState(latest.current.state, {...latest.current, animated: !latest.current.reduced});
      }).catch(() => {if (alive) setFailed(true);});
    }).catch(() => {if (alive) setFailed(true);});
    return () => {alive = false; renderer.current?.dispose(); renderer.current = undefined;};
  }, [groundAligned]);
  useEffect(() => {renderer.current?.setState(state, {motion, expression,direction,tilt,gaze,scheme,outfit, animated: !reduced});}, [state, motion, expression,direction,tilt,gaze,scheme,outfit, reduced]);
  return <span className="pet-body pet-portrait zenix-zenbot" role="img" aria-label="Zenbot 助手" style={{display: 'block', width: '100%', height: '100%'}}>
    {failed ? <img src={zenbotBase + '/expressions/neutral.png'} alt="助手形象"/> : <canvas ref={canvas} style={{width: '100%', height: '100%', display: 'block'}}/>}
  </span>;
}

export function useAssistantFigure() {
  useEffect(() => {
    // Retire legacy whale/xingyin choices without breaking older consumers.
    const migrate=()=>{try{if(localStorage.getItem('zenix.assistant.figure.v1')!=='zenbot')localStorage.setItem('zenix.assistant.figure.v1','zenbot');}catch{/* Optional preference storage. */}};
    migrate();window.addEventListener('zenix-assistant-figure',migrate);window.addEventListener('storage',migrate);
    return()=>{window.removeEventListener('zenix-assistant-figure',migrate);window.removeEventListener('storage',migrate);};
  },[]);
  return 'zenbot' as const;
}
