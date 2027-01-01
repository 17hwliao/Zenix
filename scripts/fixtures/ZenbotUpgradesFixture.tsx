import React from 'react';
import {createRoot} from 'react-dom/client';
import './PlaybackQuickPanelFixture';
import AssistantCornerCharacter from '../../src/features/assistant/AssistantCornerCharacter';
import ZenbotSettings from '../../src/features/assistant/ZenbotSettings';
import '../../src/features/assistant/conversation.css';

localStorage.clear();
localStorage.setItem('zenix.assistant.zenbot-roaming.v2','false');
localStorage.setItem('zenix.assistant.reactions.v1','{"mouse":false}');
const fixture={calls:[] as Record<string,unknown>[],opens:0,errors:[] as string[]};
Object.assign(window,{upgradeFixture:fixture});
document.addEventListener('securitypolicyviolation',e=>fixture.errors.push(e.violatedDirective));
const invoke=async<T,>(args:Record<string,unknown>):Promise<T>=>{
  fixture.calls.push(args);
  if(args.action==='state')return {figure:{id:'zenbot',scale:.7,wandering:false}} as T;
  if(args.action!=='figure')throw Error('Unexpected call');
  return args as T;
};
createRoot(document.getElementById('pet')!).render(<>
  <div data-companion-ground="playback" style={{position:'fixed',left:0,right:0,bottom:0,height:56}}/>
  <aside className="assistant-conversation">
    <AssistantCornerCharacter phase="idle" invoke={invoke} onOpen={()=>fixture.opens++}/>
  </aside>
  <div hidden><div className="zenix-assistant-panel"><ZenbotSettings mobile invoke={invoke}/></div></div>
</>);
