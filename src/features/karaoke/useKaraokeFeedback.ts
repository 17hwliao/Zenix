import {useEffect, type RefObject} from 'react';

/** Scoped CARD_HOVER feedback: no media element or player ownership while singing. */
export function useKaraokeFeedback(ref: RefObject<HTMLElement | null>) {
  useEffect(()=>{
    const root=ref.current;
    if (!root) return;
    let context: AudioContext | undefined, lastHover=-Infinity;
    const voices=new Set<OscillatorNode>();
    const settings=()=>{try{return JSON.parse(localStorage.getItem('zenix.ui-sounds.v1') || '{}');}catch{return {};}};
    const stop=()=>{voices.forEach(voice=>{try{voice.stop();}catch{/* Already stopped. */}});voices.clear();};
    const play=(event: Event, hover=false)=>{
      if (!(event.target instanceof Element) || document.hidden || !root.isConnected) return;
      const button=event.target.closest('button,a[href],[role="button"],summary');
      if (!button || button.matches(':disabled,[aria-disabled="true"],[data-ui-sound="off"]') || button.closest('[inert],[hidden]') || button.closest('details:not([open])') && !button.matches('summary') || !button.checkVisibility({checkVisibilityCSS:true,checkOpacity:true})) return;
      const saved=settings();
      if (saved.enabled===false || saved.volume===0 || hover && saved.hover===false) return;
      if (hover) {
        const pointer=event as PointerEvent;
        if(pointer.pointerType==='touch'||pointer.buttons||pointer.relatedTarget instanceof Node && button.contains(pointer.relatedTarget)||performance.now()-lastHover<90) return;
        lastHover=performance.now();
        if(!context || context.state!=='running') return;
      }
      try {
        context ??= new AudioContext({latencyHint:'interactive'});
        if(context.state==='suspended') void context.resume().catch(()=>{});
        const voice=context.createOscillator(),gain=context.createGain(),time=context.currentTime;
        const volume=Number.isFinite(saved.volume)?Math.max(0,Math.min(1,saved.volume)):.85;
        voice.type='sine';voice.frequency.setValueAtTime(1100,time);voice.frequency.exponentialRampToValueAtTime(500,time+.018);
        gain.gain.setValueAtTime(.12*volume,time);gain.gain.exponentialRampToValueAtTime(.001,time+.018);
        voice.connect(gain);gain.connect(context.destination);voices.add(voice);
        voice.onended=()=>{voices.delete(voice);voice.disconnect();gain.disconnect();};voice.start(time);voice.stop(time+.023);
      }catch{/* Optional feedback never interrupts an action. */}
    };
    const click=(event:Event)=>play(event);
    const hover=(event:Event)=>play(event,true);
    const changed=()=>{const saved=settings();if(document.hidden||saved.enabled===false||saved.volume===0)stop();};
    // Native click covers keyboard and touch without compatibility-event duplicates.
    root.addEventListener('click',click,true);root.addEventListener('pointerover',hover,true);
    document.addEventListener('visibilitychange',changed);window.addEventListener('zenix:sounds-changed',changed);window.addEventListener('storage',changed);
    return ()=>{root.removeEventListener('click',click,true);root.removeEventListener('pointerover',hover,true);document.removeEventListener('visibilitychange',changed);window.removeEventListener('zenix:sounds-changed',changed);window.removeEventListener('storage',changed);stop();void context?.close().catch(()=>{});};
  },[ref]);
}
