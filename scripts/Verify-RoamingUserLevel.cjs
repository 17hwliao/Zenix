const fs=require('node:fs');
const path=require('node:path');

const root=path.resolve(__dirname,'..');
const profile=path.join(root,'release/managed-desktop-preview/profile');
const corpus=require(path.join(root,'release/pitch-acquisition-24-20261205/corpus.json'));
const output=path.join(root,'release/regression/roaming-user-level-20261206.json');
const selected=[0,1,2,3,4,7,9,10,11,12,14,16];

async function target(){
  const port=fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').trim().split(/\r?\n/)[0];
  const pages=await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page=pages.find(item=>item.type==='page'&&/\/dist\/index\.html(?:$|[?#])/.test(item.url));
  if(!page)throw Error('未找到本机验收窗口');
  return page.webSocketDebuggerUrl;
}

async function connect(){
  const socket=new WebSocket(await target());
  let id=0;
  const pending=new Map();
  socket.onmessage=event=>{
    const message=JSON.parse(event.data),request=pending.get(message.id);
    if(!request)return;
    pending.delete(message.id);
    message.error?request.reject(Error(message.error.message)):request.resolve(message.result);
  };
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
  const send=(method,params={})=>new Promise((resolve,reject)=>{
    const requestId=++id;
    pending.set(requestId,{resolve,reject});
    socket.send(JSON.stringify({id:requestId,method,params}));
  });
  return {socket,send};
}

async function main(){
  const {socket,send}=await connect();
  const tracks=selected.map(index=>corpus.songs[index].track);
  const expression=`(async()=>{
    const tracks=${JSON.stringify(tracks)};
    const uuid=()=>{const bytes=crypto.getRandomValues(new Uint8Array(16));bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
      const hex=[...bytes].map(value=>value.toString(16).padStart(2,'0')).join('');
      return hex.slice(0,8)+'-'+hex.slice(8,12)+'-'+hex.slice(12,16)+'-'+hex.slice(16,20)+'-'+hex.slice(20);};
    const playback=async audioUrl=>{
      const audio=new Audio(audioUrl);audio.muted=true;audio.preload='auto';
      try{
        await new Promise((resolve,reject)=>{
          const timer=setTimeout(()=>reject(Error('播放元数据超时')),15000);
          audio.addEventListener('loadedmetadata',()=>{clearTimeout(timer);resolve();},{once:true});
          audio.addEventListener('error',()=>{clearTimeout(timer);reject(Error(audio.error?.message||'音频加载失败'));},{once:true});
        });
        await audio.play();
        await new Promise((resolve,reject)=>{
          const timer=setTimeout(()=>reject(Error('播放起步超时')),10000);
          const done=()=>{if(audio.currentTime>0){clearTimeout(timer);resolve();}};
          audio.addEventListener('timeupdate',done);
          done();
        });
        const duration=audio.duration,currentTime=audio.currentTime;
        audio.pause();audio.removeAttribute('src');audio.load();
        return {ok:true,duration,currentTime};
      }catch(error){
        audio.pause();audio.removeAttribute('src');audio.load();
        return {ok:false,error:String(error?.message||error)};
      }
    };
    const rows=[];
    for(const track of tracks){
      const start=performance.now();
      const before=await window.yzqxy.sources.cachedBest(track,['high','standard','lossless','lossless24']);
      const progress=[];
      let prepared,error,yields=0;
      for(let attempt=0;attempt<5&&!prepared;attempt++){
        const requestId=uuid();
        const listener=value=>{if(value.requestId===requestId)progress.push({at:Math.round(performance.now()-start),...value});};
        const remove=window.yzqxy.sources.onRoamingProgress(listener);
        try{
          prepared=await Promise.race([
            window.yzqxy.sources.prepareRoaming(track,requestId),
            new Promise((_,reject)=>setTimeout(()=>reject(Error('用户级预载超过 35 秒')),35000)),
          ]);
        }catch(value){
          const message=String(value?.message||value);
          if(message.includes('BACKGROUND_YIELD:')&&attempt<4){
            yields++;await new Promise(resolve=>setTimeout(resolve,3000));
          }else error=message;
        }finally{remove();}
      }
      const after=await window.yzqxy.sources.cachedBest(track,['high','standard','lossless','lossless24']);
      const hitStarted=performance.now();
      let hit;
      try{hit=await window.yzqxy.sources.prepareRoaming(track,uuid());}
      catch(value){hit={error:String(value?.message||value)};}
      const hitMs=Math.round(performance.now()-hitStarted);
      const playbackProbe=after?.audioUrl?await playback(after.audioUrl):null;
      rows.push({
        title:track.title,artist:track.artist,duration:track.duration,providerId:track.providerId,
        beforeCache:Boolean(before),ok:Boolean(prepared&&after),ms:Math.round(performance.now()-start),backgroundYields:yields,
        error:error||'',prepared:{audioUrl:prepared?.audioUrl||'',playbackQuality:prepared?.playbackQuality||'',recording:prepared?.playbackRecording||null},
        afterCache:after?{audioUrl:after.audioUrl,playbackQuality:after.playbackQuality,recording:after.playbackRecording}:null,
        cacheReplay:{ok:Boolean(hit?.audioUrl),ms:hitMs,error:hit?.error||''},playback:playbackProbe,progress,
      });
    }
    const cache=await window.yzqxy.cache.stats();
    return {profile:${JSON.stringify(profile)},usedFormalProfile:false,complete:true,requested:rows.length,
      successful:rows.filter(row=>row.ok).length,failed:rows.filter(row=>!row.ok).length,
      playbackPassed:rows.filter(row=>row.playback?.ok).length,cacheReplayPassed:rows.filter(row=>row.cacheReplay.ok).length,
      cache,rows};
  })()`;
  const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true,timeout:1_500_000});
  socket.close();
  if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);
  fs.writeFileSync(output,JSON.stringify(result.result.value,null,2));
  console.log(JSON.stringify({output,successful:result.result.value.successful,failed:result.result.value.failed,
    playbackPassed:result.result.value.playbackPassed,cacheReplayPassed:result.result.value.cacheReplayPassed,
    cache:result.result.value.cache},null,2));
}

main().catch(error=>{console.error(error.stack||error);process.exitCode=1;});
