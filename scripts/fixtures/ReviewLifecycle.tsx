import React from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import CoverArt from '../../src/ui/CoverArt';
import ZenixIntro from '../../src/ui/ZenixIntro';

let root = createRoot(document.getElementById('root')!);
let finishes = 0;
const fixture = {
  cover() {
    flushSync(() => root.render(<div style={{marginTop:20000,width:120,height:120}}><CoverArt title="Offscreen cover" coverUrl="/review-cover.svg"/></div>));
  },
  intro() {
    flushSync(() => root.render(<React.StrictMode><ZenixIntro onFinish={() => {finishes++;}}/></React.StrictMode>));
  },
  skipAndUnmount() {
    flushSync(() => document.querySelector<HTMLButtonElement>('.zenix-intro-skip')!.click());
    fixture.unmount();
  },
  unmount() {
    flushSync(() => root.unmount());
    root = createRoot(document.getElementById('root')!);
  },
  get finishes() {return finishes;},
};
Object.assign(window,{reviewLifecycle:fixture});
