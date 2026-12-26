const {app,BrowserWindow,ipcMain,protocol,session}=require('electron'),fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const {AudioCache}=require('../../electron/audio-cache.cjs'),{SourceManager}=require('../../electron/sources.cjs'),{serveFile}=require('../../electron/runtime/media-protocol.cjs');
const folder=process.env.ZENIX_REAL_CACHE_PROFILE;app.setPath('userData',path.join(folder,'chromium'));app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([{scheme:'yzqxy',privileges:{standard:true,secure:true,stream:true,supportFetchAPI:true,corsEnabled:true}}]);
app.whenReady().then(async()=>{
 const cache=new AudioCache(folder);await cache.load();const manager=Object.create(SourceManager.prototype);manager.audioCache=cache;manager.makeCoverUrl=()=>'';
 let resolutions=0,network=0;const lookups=[],plays=[];
 ipcMain.handle('cache',async(_event,track,tiers)=>{const hit=await manager.cachedBest(track,tiers);lookups.push({title:track.title,quality:hit?.playbackQuality,hit:!!hit});return hit;});
 ipcMain.handle('forbidden-network',()=>{resolutions++;throw Error('A complete cache must not request a source');});
 protocol.handle('yzqxy',async request=>{const key=new URL(request.url).pathname.slice(1),entry=await cache.byKey(key);if(!entry)return new Response('',{status:404});return serveFile(entry.path,request,entry.contentType);});
 session.defaultSession.webRequest.onBeforeRequest((details,callback)=>{if(/^https?:/.test(details.url)){network++;callback({cancel:true});}else callback({});});
 const win=new BrowserWindow({show:false,width:800,height:600,webPreferences:{preload:path.join(folder,'preload.cjs'),offscreen:true,sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});win.webContents.setAudioMuted(true);
 const run=code=>win.webContents.executeJavaScript(code,true),pause=ms=>new Promise(r=>setTimeout(r,ms));
 async function wait(code){for(let n=0;n<150;n++){if(await run(code))return;await pause(40);}throw Error('Real playback timed out: '+code+' '+await run('JSON.stringify(window.realPlayer?.snapshot)'));}
 try{
  await win.loadFile(path.join(folder,'app.html'));await wait('!!window.realPlayer');
  for(const index of [0,1,0]){
   await run(`window.realPlayer.playTrack(window.realTracks[${index}],window.realTracks)`);await wait('window.realPlayer.snapshot.playing&&window.realPlayer.snapshot.position>0.3');
   const state=await run('({title:window.realPlayer.snapshot.track.title,position:window.realPlayer.snapshot.position,quality:window.realPlayer.snapshot.track.playbackQuality,provider:window.realPlayer.snapshot.track.playbackProviderId})');assert.equal(state.provider,'cache');assert.equal(state.quality,'lossless');plays.push(state);
  }
  assert.equal(resolutions,0);assert.equal(network,0);assert(lookups.every(e=>e.hit));
  const report={passed:true,sourceProfileModified:false,realAudio:true,offscreen:true,muted:true,sequence:plays,lookups,sourceResolutions:resolutions,externalRequests:network};
  await fs.writeFile(process.env.ZENIX_REAL_CACHE_OUTPUT,JSON.stringify(report,null,2));console.log('REAL_PLAYBACK_CACHE_PASS '+JSON.stringify(report));
 }finally{await run('window.realPlayer?.destroy()').catch(()=>{});clearTimeout(cache.touchTimer);await cache.pendingSave;win.destroy();}
 app.quit();
}).catch(error=>{console.error(error);app.exit(1);});
