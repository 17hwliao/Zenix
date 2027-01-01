import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import '../../src/ui/Zenix.css';
import '../../src/ui/DesktopCraft.css';
import '../../src/features/assistant/assistant-design.css';
import AssistantConversation from '../../src/features/assistant/AssistantConversation';
import PersonalBackdrop from '../../src/ui/PersonalBackdrop';
import SearchAssist from '../../src/ui/SearchAssist';
import BackgroundCropModal from '../../src/features/themes/BackgroundCropModal';
import type {AppearanceBackground} from '../../src/core/types';

const fixture = window as any;
fixture.nativeDialogs=0;
window.confirm=()=>{fixture.nativeDialogs++;return false;};
const track={id:'sample',artist:'小川',title:'沿河散步'};
let savedHistory:any=null;
fixture.yzqxy={
  personal:{load:async()=>({history:[{track}],liked:[],favorites:[],playlists:[{id:'list',name:'雨后散步',tracks:[track]}]})},
  companion:{invoke:async()=>({})},
  assistantModel:{invoke:async({action,value}:any)=>{
    if(action==='read')return {enabled:!!fixture.key,keyPresent:!!fixture.key,endpoint:'',model:'',replyStyle:'concise',persona:'companion',toolsEnabled:true,streamMode:true};
    if(action==='historyRead')return savedHistory;
    if(action==='historySave'){savedHistory=value;return true;}
    return null;
  }}
};

function Demo() {
  const [background,setBackground]=useState<AppearanceBackground|null>(null);
  const [open,setOpen]=useState(false);
  const [chat,setChat]=useState(0);
  fixture.show=(value:AppearanceBackground)=>{setBackground(value); setOpen(true);};
  fixture.edit=()=>setOpen(true);
  fixture.chat=()=>setChat(v=>v+1);
  return <>
    <PersonalBackdrop background={background} scene="home"/>
    <BackgroundCropModal open={open} background={background} mobile={innerWidth<500} onClose={()=>setOpen(false)}/>
    <div id="empty"><SearchAssist keyword="" tracks={[]} choose={()=>{}}/></div>
    {!!chat && <AssistantConversation openRequest={chat}/>}
  </>;
}
createRoot(document.getElementById('root')!).render(<Demo/>);
