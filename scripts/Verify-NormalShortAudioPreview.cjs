// Explicit acceptance against this checkout's isolated managed preview only.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {estimateAudioDurationSeconds}=require('../electron/runtime/audio-probe.cjs');
const home=path.resolve(__dirname,'../release/managed-desktop-preview'),output=path.resolve(process.argv[2]||'release/regression/short-audio-real-preview.json');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function main(){
  const index=JSON.parse(fs.readFileSync(path.join(home,'profile/audio-cache/index.json'),'utf8'));
  const personal=JSON.parse(fs.readFileSync(path.join(home,'profile/personal-library.json'),'utf8'));
  const legacy=[];
  for(const entry of index.entries){
    if(!['青花瓷','起风了'].includes(entry.recording?.title))continue;
    const duration=await estimateAudioDurationSeconds(path.join(home,'profile/audio-cache',entry.key+'.bin'));
    if(duration>0&&duration<Math.min(35,Number(entry.recording.duration)*.35))legacy.push({key:entry.key,title:entry.recording.title,expected:entry.recording.duration,duration,quality:entry.quality,recording:entry.recording});
  }
  const previous=process.argv.includes('--replay')&&fs.existsSync(output)?JSON.parse(fs.readFileSync(output,'utf8')):null;
  const target=legacy.find(entry=>entry.title==='青花瓷')||legacy[0]||previous?.legacy?.[0];assert(target,'Acceptance requires an existing real short cache or an explicit replay of its saved audit; no fabricated cache is seeded');
  const track=personal.history.map(entry=>entry.track).find(track=>track.title===target.title&&track.remoteId===target.recording.remoteId&&track.duration>=60);assert(track,'Matching preview history track missing');
  const port=[...fs.readFileSync(path.join(home,'preview.log'),'utf8').matchAll(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//g)].at(-1)?.[1];
  const pages=await fetch(`http://127.0.0.1:${port}/json/list`).then(reply=>reply.json()),page=pages.find(page=>page.type==='page'&&page.url.includes('/dist/index.html'));assert(page);
  const socket=new WebSocket(page.webSocketDebuggerUrl),pending=new Map();let id=0;
  socket.onmessage=event=>{const reply=JSON.parse(String(event.data)),task=pending.get(reply.id);if(!task)return;pending.delete(reply.id);reply.error?task.reject(Error(reply.error.message)):task.resolve(reply.result);};
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
  const send=(method,params={})=>new Promise((resolve,reject)=>{const next=++id;pending.set(next,{resolve,reject});socket.send(JSON.stringify({id:next,method,params}));});
  const evaluate=async expression=>{const result=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);return result.result.value;};
  const wait=async(expression,timeout=20000)=>{const end=Date.now()+timeout;while(Date.now()<end){const result=await evaluate(expression);if(result)return result;await sleep(80);}throw Error('Preview timeout: '+expression);};
  const evidence={capturedAt:new Date().toISOString(),legacy:legacy.length?legacy:previous.legacy,priorAudit:previous?.capturedAt,track,callouts:[],audioSamples:[]};
  const write=()=>{fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(evidence,null,2));};
  try{
    evidence.cacheLookup=await evaluate(`window.yzqxy.sources.cachedBest(${JSON.stringify(track)},${JSON.stringify([target.quality])})`);
    evidence.legacyRemoved=!fs.existsSync(path.join(home,'profile/audio-cache',target.key+'.bin'));
    assert(evidence.legacyRemoved,'Real 11-second cache must be discarded before playback');
    await evaluate(`window.__shortAudioPlays=[];window.__shortAudioOriginalPlay=HTMLMediaElement.prototype.play;HTMLMediaElement.prototype.play=function(){if(this.currentSrc.startsWith('yzqxy:'))window.__shortAudioPlays.push({url:this.currentSrc,duration:Number.isFinite(this.duration)?this.duration:null,time:this.currentTime});return window.__shortAudioOriginalPlay.call(this);};window.dispatchEvent(new Event('zenix-open-search'));`);
    await wait(`!!document.querySelector('.yz-search-overlay input[aria-label="搜索音乐"]')`);
    await evaluate(`(()=>{const input=document.querySelector('.yz-search-overlay input[aria-label="搜索音乐"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(process.argv[3]||target.title)});input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await sleep(300);await evaluate(`document.querySelector('.yz-search-overlay input[aria-label="搜索音乐"]').closest('form').requestSubmit()`);
    await wait(`!document.querySelector('.yz-search-layer')&&!!document.querySelector('.yz-sticker')`);await sleep(600);
    evidence.beforeClick=await evaluate(`({callout:!!document.querySelector('.zenix-source-callout'),viewport:{width:innerWidth,height:innerHeight}})`);
    assert.equal(evidence.beforeClick.callout,false,'Unselected search wall must hide old progress');
    await evaluate(`(()=>{const exact=[...document.querySelectorAll('.yz-sticker')].find(node=>node.querySelector('.yz-sticker-caption strong')?.textContent.trim()===${JSON.stringify(target.title)});(exact||document.querySelector('.yz-sticker')).click();})()`);
    await wait(`!!document.querySelector('.yz-sticker.is-expanded [aria-label^="播放"]')`);
    evidence.clickedLabel=await evaluate(`document.querySelector('.yz-sticker.is-expanded [aria-label^="播放"]').getAttribute('aria-label')`);
    await evaluate(`document.querySelector('.yz-sticker.is-expanded [aria-label^="播放"]').click()`);
    const prototype=await send('Runtime.evaluate',{expression:'HTMLAudioElement.prototype'}),objects=await send('Runtime.queryObjects',{prototypeObjectId:prototype.result.objectId});
    const started=Date.now();let firstTime;
    while(Date.now()-started<100000){
      const callout=await evaluate(`(()=>{const node=document.querySelector('.zenix-source-callout');if(!node)return null;const r=node.getBoundingClientRect(),s=getComputedStyle(node);return {text:node.innerText,x:r.x,y:r.y,width:r.width,height:r.height,visible:s.visibility!=='hidden'&&s.display!=='none'&&Number(s.opacity)>0,viewport:[innerWidth,innerHeight]};})()`);
      if(callout?.visible){evidence.callouts.push({at:Date.now()-started,...callout});if(evidence.callouts.length===1){const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(output.replace(/\.json$/,'-loading.png'),Buffer.from(shot.data,'base64'));}}
      const samples=await send('Runtime.callFunctionOn',{objectId:objects.objects.objectId,functionDeclaration:`function(){return Array.from(this).filter(a=>a.currentSrc.startsWith('yzqxy:')).map(a=>({url:a.currentSrc,paused:a.paused,time:a.currentTime,duration:Number.isFinite(a.duration)?a.duration:null,readyState:a.readyState,error:a.error?.message||''}));}`,returnByValue:true});
      const audio=samples.result.value||[];evidence.audioSamples.push({at:Date.now()-started,audio});
      assert(!audio.some(a=>!a.paused&&a.duration>0&&a.duration<35),'Short error audio entered playback');
      const full=audio.find(a=>!a.paused&&a.duration>=35);
      if(full){if(firstTime===undefined)firstTime=full.time;else if(full.time-firstTime>=2){evidence.playing=full;break;}}
      const failed=await evaluate(`document.querySelector('.yz-playback-error')?.innerText||''`);if(failed){evidence.error=failed;break;}
      await sleep(180);
    }
    evidence.playCalls=await evaluate('window.__shortAudioPlays');
    assert(evidence.callouts.length>0,'Active search-wall playback must display loading feedback');
    assert(evidence.playCalls.every(call=>!call.duration||call.duration>=35),'No known short audio may reach play');
    assert(evidence.playing,'A full recording must reach real playback and advance at least two seconds');
    const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(output.replace(/\.json$/,'.png'),Buffer.from(shot.data,'base64'));
    evidence.passed=true;console.log(JSON.stringify({passed:true,output,legacyRemoved:evidence.legacyRemoved,clicked:evidence.clickedLabel,loadingSamples:evidence.callouts.length,playing:evidence.playing}));
  }finally{await evaluate(`if(window.__shortAudioOriginalPlay){HTMLMediaElement.prototype.play=window.__shortAudioOriginalPlay;delete window.__shortAudioOriginalPlay;delete window.__shortAudioPlays;}`).catch(()=>{});write();socket.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
