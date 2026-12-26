// Explicit local acceptance: clone two complete real caches, never write the active profile.
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),{execFile}=require('node:child_process'),{promisify}=require('node:util');
(async()=>{
 const root=path.resolve(__dirname,'..'),profile=process.argv[2]||path.join(process.env.APPDATA,'Zenix Music Player'),folder=await fs.mkdtemp(path.join(os.tmpdir(),'zenix-real-player-'));
 try{
  const index=JSON.parse(await fs.readFile(path.join(profile,'audio-cache/index.json'),'utf8')),personal=JSON.parse(await fs.readFile(path.join(profile,'personal-library.json'),'utf8'));
  const entries=[],tracks=[],hash=(id,q)=>crypto.createHash('sha256').update(id+'\0'+q).digest('hex');await fs.mkdir(path.join(folder,'audio-cache'));
  for(const title of ['冰河时代','Butter-Fly']){
   const entry=index.entries.find(e=>e.recording?.title===title&&e.quality==='lossless');if(!entry)throw Error('Real complete cache unavailable: '+title);
   const song=personal.history.map(e=>e.track).find(t=>{const key=hash(t.id,'lossless');return key===entry.key||index.aliases[key]===entry.key;});if(!song)throw Error('Real playlist identity unavailable');
   entries.push(entry);tracks.push(song);await fs.copyFile(path.join(profile,'audio-cache',entry.key+'.bin'),path.join(folder,'audio-cache',entry.key+'.bin'));
  }
  const keys=new Set(entries.map(e=>e.key));await fs.writeFile(path.join(folder,'audio-cache/index.json'),JSON.stringify({...index,entries,aliases:Object.fromEntries(Object.entries(index.aliases).filter(([,key])=>keys.has(key))),pins:{}}));
  await require('esbuild').build({stdin:{contents:`import {player} from './src/core/player';import {resolveCustomTrack} from './src/core/sourcePlayback';localStorage.setItem('zenix.onlineQuality','high');player.setTrackResolver(resolveCustomTrack);window.realPlayer=player;window.realTracks=${JSON.stringify(tracks)};`,resolveDir:root,loader:'ts'},bundle:true,platform:'browser',target:'chrome120',outfile:path.join(folder,'player.js'),logLevel:'silent'});
  await fs.writeFile(path.join(folder,'app.html'),'<!doctype html><meta charset="utf-8"><script defer src="player.js"></script>');
  await fs.writeFile(path.join(folder,'preload.cjs'),`const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('yzqxy',{sources:{cachedBest:(...args)=>ipcRenderer.invoke('cache',...args),list:()=>ipcRenderer.invoke('forbidden-network','list'),resolve:()=>ipcRenderer.invoke('forbidden-network','resolve'),search:()=>ipcRenderer.invoke('forbidden-network','search'),cancelRequest:async()=>{},outcome:async()=>{}},onMediaCommand:()=>()=>{},onMediaSeek:()=>()=>{}});`);
  const env={...process.env,ZENIX_REAL_CACHE_PROFILE:folder,ZENIX_REAL_CACHE_OUTPUT:path.join(root,'release/normal-playback-real-player.json')};delete env.ELECTRON_RUN_AS_NODE;
  const result=await promisify(execFile)(require('electron'),[path.join(__dirname,'fixtures/ElectronRealPlaybackCache.cjs')],{env,windowsHide:true,timeout:45000});console.log(result.stdout);
 }finally{
  if(path.dirname(folder)!==os.tmpdir()||!path.basename(folder).startsWith('zenix-real-player-'))throw Error('Temporary profile boundary');
  await fs.rm(folder,{recursive:true,force:true,maxRetries:3,retryDelay:100});
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
