/* Device-only tests: actual WebView, bridge, native decoders and installed music sources. */
(() => {
  const state=window.__zenixMobileFixes={};
  const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const call=async(action,payload={})=>(await window.Capacitor.nativePromise('ZenixNative','invoke',{action,payload})).value;
  const assert=(value,message)=>{if(!value)throw Error(message);};
  const wait=async(read,predicate,ms=45000)=>{const until=Date.now()+ms;let value;do{value=await read();if(predicate(value))return value;await delay(300);}while(Date.now()<until);const detail=value?.playback?{track:value.playback.track?.title,playing:value.playback.playing,wanted:value.playback.playWhenReady,phase:value.playback.sourceActivity?.phase,message:value.playback.sourceActivity?.message,error:value.playback.error?.message}:typeof value==='string'?value.slice(0,300):null;throw Error('Condition timed out: '+JSON.stringify(detail).replace(/https?:\/\/\S+/g,'[URL]'));};
  const rect=element=>{const r=element.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,bottom:r.bottom,right:r.right};};
  const clickText=text=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===text&&b.getClientRects().length);assert(b,'Missing button: '+text);b.click();};
  const snapshot=()=>call('snapshot');
  const awaitPlaying=id=>wait(snapshot,s=>s.playback.track?.id===id&&s.playback.playing);
  const report={ok:false,scenario:window.__zenixFixScenario,viewport:{width:innerWidth,height:innerHeight},checks:[]};
  (async()=>{
    const before=await snapshot();
    const scenario=window.__zenixFixScenario;
    if(scenario==='assistant'){
      const ui=JSON.parse(localStorage.getItem('zenix.assistant.ui.v1')||'{}');report.previousPositionLocked=ui.locked===true;
      if(ui.locked){localStorage.setItem('zenix.assistant.ui.v1',JSON.stringify({...ui,locked:false}));window.dispatchEvent(new Event('zenix-assistant-ui'));}
      document.querySelector('.mobile-nav button')?.click();await delay(1000);
      const character=await wait(()=>document.querySelector('.assistant-corner-character'),Boolean,8000);
      const first=rect(character);await delay(6500);const last=rect(character),ground=rect(document.querySelector('.mobile-mini')||document.querySelector('.mobile-nav'));
      report.character={first,last,ground,movement:character.dataset.movement,reduced:matchMedia('(prefers-reduced-motion: reduce)').matches,phase:character.dataset.state,visibility:document.visibilityState,nativeVisible:document.documentElement.dataset,settings:{ui:localStorage.getItem('zenix.assistant.ui.v1'),walk:localStorage.getItem('zenix.assistant.zenbot-roaming.v2'),space:localStorage.getItem('zenix.space.settings.v1')}};
      assert(Math.abs(last.bottom-ground.y)<1.5,'Character feet do not meet the playback lane');
      assert(Math.abs(last.x-first.x)>4||report.character.reduced,'Character does not walk');
      character.click();await delay(500);const panel=document.querySelector('.assistant-chat');assert(panel,'Chat did not open');
      const r=rect(panel);report.panel=r;
      assert(r.x>=0&&r.right<=innerWidth&&r.y>=0&&r.height<=381,'Chat pocket overflows or is oversized');
      assert(r.bottom<=rect(character).y+1,'Chat covers walking character');
      assert(document.activeElement?.tagName!=='TEXTAREA','Opening chat summoned keyboard');
      assert(!panel.querySelector('.assistant-preferences'),'Mobile chat exposes model settings');
      assert(!document.querySelector('.orbit-cards,.orbit-profile-card'),'Removed personal card is still present');
      report.checks.push('walking','feet-on-player','compact-chat','keyboard-not-forced','no-card-shell');
    }else if(scenario==='overlay'){
      const previous=await call('features',{operation:'assistant',action:'state'});report.previouslyEnabled=previous.enabled;
      try{const enabled=await call('features',{operation:'assistant',action:'overlay',enabled:true});assert(enabled.permitted,'System overlay permission unavailable');await wait(()=>document.querySelector('.assistant-chat'),Boolean,15000);report.checks.push('trusted-overlay-touch-opens-chat');}
      finally{if(!previous.enabled)await call('features',{operation:'assistant',action:'overlay',enabled:false});}
    }else if(scenario==='playback'){
      const tracks=before.personal.history.map(h=>h.track).filter((t,i,a)=>t.availability!=='unavailable'&&a.findIndex(x=>x.id===t.id)===i).slice(0,3);
      assert(tracks.length>=2,'Two recent songs required');report.songs=[];
      try{for(let index=0;index<tracks.length;index++){await call('play',{tracks,index});const s=await awaitPlaying(tracks[index].id);const position=s.playback.position;await delay(1500);const end=await snapshot();assert(end.playback.position>position+.5,'Decoder progress stalled');report.songs.push({title:tracks[index].title,cache:s.playback.cacheStatus,progress:end.playback.position-position});}}
      finally{await call('play',{tracks:before.playback.queue,index:before.playback.queueIndex});if(!before.playback.playWhenReady)await call('toggle');}
      report.checks.push('three-song-switch','native-progress');
    }else if(scenario==='roaming'){
      try{
        await call('roamingStart');const started=await wait(snapshot,s=>s.roaming.active&&s.playback.playing,90000);const id=started.playback.track.id;
        report.first={title:started.playback.track.title,discovered:started.roaming.discovered,cache:started.playback.cacheStatus};
        assert(started.playback.duration>3,'No decoded duration');await call('seek',{seconds:started.playback.duration-1});
        const next=await wait(snapshot,s=>s.playback.track?.id!==id&&s.playback.playing,60000);
        report.next={title:next.playback.track.title,discovered:next.roaming.discovered,cache:next.playback.cacheStatus};
        const previous=next.playback.track.id;await call('next');const manual=await wait(snapshot,s=>s.playback.track?.id!==previous&&s.playback.playing,60000);
        report.manualNext={title:manual.playback.track.title,cache:manual.playback.cacheStatus};report.checks.push('discovery','natural-ended-next','manual-next');
      }finally{await call('roamingStop');await call('play',{tracks:before.playback.queue,index:before.playback.queueIndex});if(!before.playback.playWhenReady)await call('toggle');}
    }else if(scenario==='offline'){
      const args={operation:'offlineTasks',action:'state'};
      const current=await call('features',args),task=current.tasks.find(t=>t.status==='complete');assert(task,'Complete offline task required');
      const input={operation:'offlineTasks',action:'prepare',tracks:task.items.map(i=>i.track),name:task.name,group:task.group,quality:task.quality,pin:task.pin};
      await call('features',input);await call('features',input);const after=await call('features',args);
      report.tasks={before:current.tasks.length,after:after.tasks.length};assert(after.tasks.length===current.tasks.length,'Repeated prepare creates duplicates');report.checks.push('repeated-prepare-idempotent');
    }else if(scenario==='compare'){
      const track=before.playback.track?.playbackRecording||before.playback.track;assert(track,'Current song required');
      report.title=track.title;
      try{
        await call('play',{tracks:[track],index:0});const playing=await awaitPlaying(track.id);report.normal={playing:playing.playback.playing,cache:playing.playback.cacheStatus};
        await delay(2000);await call('toggle');
        const round='solo:acceptance-compare';
        try{await call('karaokeAudio',{operation:'play',round,track,syncElapsed:false,exactRecording:false});await delay(1200);report.karaoke=await call('karaokeAudio',{operation:'status',round});assert(report.karaoke.playing&&report.karaoke.positionMs>500,'Native singing audio stalled');}
        finally{await call('karaokeAudio',{operation:'stop',round});}
      }finally{await call('play',{tracks:before.playback.queue,index:before.playback.queueIndex});if(!before.playback.playWhenReady)await call('toggle');}
      report.checks.push('ordinary-and-karaoke-same-recording');
    }else if(scenario==='originalScore'){
      if(before.playback.playWhenReady)await call('toggle');
      const getUserMedia=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices),put=IDBObjectStore.prototype.put;
      let context,oscillator;
      // Synthetic reference and microphone are explicit fixtures. Do not save
      // their chart or scores into the user's real reference/practice stores.
      IDBObjectStore.prototype.put=function(value,...args){if(this.name==='verified'||this.name==='rounds')return this.get('__acceptance_no_write__');return put.call(this,value,...args);};
      navigator.mediaDevices.getUserMedia=async()=>{context=new AudioContext();oscillator=context.createOscillator();const gain=context.createGain(),destination=context.createMediaStreamDestination();oscillator.frequency.value=440;gain.gain.value=.3;oscillator.connect(gain).connect(destination);oscillator.start();await context.resume();return destination.stream;};
      try{
        window.dispatchEvent(new CustomEvent('zenix-open-workbench',{detail:{tab:'karaoke'}}));await wait(()=>document.querySelector('.solo-workbench'),Boolean,12000);
        await wait(()=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='导入曲谱'&&!b.disabled),Boolean,12000);
        assert(document.querySelector('.solo-vocal-switch button').disabled,'Expected an original-only song without accompaniment');
        const title=document.querySelector('.solo-title h2').textContent,artist=document.querySelector('.solo-title p')?.textContent||'';
        report.title=title;
        const chart=`#TITLE:${title}\n#ARTIST:${artist}\n#BPM:120\n#GAP:0\n: 4 6 9 first\n- 10\n: 10 6 9 second\nE`;
        document.querySelector('.solo-preparation').open=true;
        const files=new DataTransfer();files.items.add(new File([chart],'acceptance-original.txt',{type:'text/plain'}));const input=document.querySelector('input[accept*=ultrastar]');input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}));
        await wait(()=>document.querySelector('.solo-chart-confirm'),Boolean,12000);clickText('确认曲谱与演唱音轨对齐');
        await wait(()=>document.querySelector('.solo-prep-status')?.textContent,t=>t?.includes('可评分'));
        document.querySelector('.solo-preparation').open=false;clickText('开始原声跟唱');
        await wait(()=>document.querySelector('.karaoke-adapter-controls')?.textContent,t=>t?.includes('暂停'),60000);
        await wait(()=>document.querySelector('.solo-line-score')?.textContent,t=>t?.includes('第 2 句'),12000);
        clickText('结束演唱');await wait(()=>document.querySelector('.solo-score-summary'),Boolean,5000);
        document.querySelector('.solo-results').open=true;document.querySelector('.solo-results').scrollIntoView({block:'center'});
        report.score=document.querySelector('.solo-score-summary').textContent;report.lines=[...document.querySelectorAll('.solo-score-lines b')].map(n=>Number(n.textContent));
        assert(report.lines.length===2&&report.lines.every(score=>score>=80),'Synthetic A4 should match the A4 fixture reference');
        report.signal='synthetic 440Hz microphone/reference; actual installed UI and native song decoder';
        report.checks.push('original-without-accompaniment','reference-import-confirm','native-audio-clock','per-line-score');
      }finally{
        const stop=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='结束演唱'&&!b.disabled);stop?.click();
        oscillator?.stop();await context?.close();navigator.mediaDevices.getUserMedia=getUserMedia;IDBObjectStore.prototype.put=put;
      }
    }else if(scenario==='karaoke'){
      if(before.playback.playWhenReady)await call('toggle');
      window.dispatchEvent(new CustomEvent('zenix-open-workbench',{detail:{tab:'karaoke'}}));
      await wait(()=>document.querySelector('.solo-workbench'),Boolean,12000);
      const picker=document.querySelector('[aria-label="练唱歌曲"]');assert(picker&&picker.tagName==='BUTTON','Song picker is a native select');picker.click();await delay(200);
      const menu=document.querySelector('.zenix-select-menu');assert(menu,'Song list did not open');report.picker=rect(menu);assert(report.picker.x>=0&&report.picker.right<=innerWidth,'Song menu overflows');
      menu.querySelector('[role="option"]').click();await delay(800);
      const start=document.querySelector('.karaoke-adapter-controls .is-primary');assert(start&&!start.disabled,'Singing entry disabled');start.click();
      await wait(()=>document.querySelector('.karaoke-adapter-controls')?.textContent,t=>t?.includes('暂停'),90000);
      await delay(1800);report.microphone=document.querySelector('.solo-microphone')?.textContent;
      report.progress=document.querySelector('.solo-position')?.textContent;report.errors=[...document.querySelectorAll('.karaoke-error-notice')].map(n=>n.textContent);
      assert(report.microphone?.includes('已开启'),'Karaoke microphone did not open: '+report.microphone);
      assert(!report.progress?.startsWith('0:00'),'Karaoke audio did not advance');
      clickText('结束演唱');report.checks.push('styled-song-picker','native-karaoke-playing','microphone-open','karaoke-progress');
    }else throw Error('Unknown scenario');
    report.ok=true;
  })().catch(error=>{report.error=String(error.message).replace(/https?:\/\/\S+/g,'[URL]');if(window.__zenixFixScenario==='karaoke'){report.selected=document.querySelector('.solo-title h2')?.textContent;report.screenErrors=[...document.querySelectorAll('[role="alert"]')].map(n=>n.textContent);}}).finally(()=>{state.report=report;});
})();
