const {app,BrowserWindow,protocol}=require('electron'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {KaraokeRecordings}=require('../../electron/runtime/karaoke-recordings.cjs');
const {registerMediaProtocol}=require('../../electron/runtime/media-protocol.cjs');
protocol.registerSchemesAsPrivileged([{scheme:'yzqxy',privileges:{standard:true,secure:true,stream:true,supportFetchAPI:true}}]);
app.setPath('userData',path.join(os.tmpdir(),'zenix-snapshot-profile-'+process.pid));app.disableHardwareAcceleration();
app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{
  let folder,win;const store=new KaraokeRecordings();
  try{
    folder=await fs.mkdtemp(path.join(os.tmpdir(),'zenix-snapshot-audio-'));
    const data=Buffer.alloc(44+16000*2);data.write('RIFF',0);data.writeUInt32LE(data.length-8,4);data.write('WAVEfmt ',8);data.writeUInt32LE(16,16);data.writeUInt16LE(1,20);data.writeUInt16LE(1,22);data.writeUInt32LE(16000,24);data.writeUInt32LE(32000,28);data.writeUInt16LE(2,32);data.writeUInt16LE(16,34);data.write('data',36);data.writeUInt32LE(32000,40);
    for(let i=0;i<16000;i++)data.writeInt16LE(Math.round(3000*Math.sin(2*Math.PI*440*i/16000)),44+i*2);
    const input=path.join(folder,'original.wav');await fs.writeFile(input,data);
    const asset=await store.prepare(1,input,crypto.createHash('sha256').update(data).digest('hex'),new AbortController().signal);
    await fs.writeFile(input,'source replaced after reference preparation');
    registerMediaProtocol({protocol,karaokeRecordings:store});
    win=new BrowserWindow({show:false,width:320,height:640,webPreferences:{offscreen:true,contextIsolation:true,sandbox:true,backgroundThrottling:false}});win.webContents.setAudioMuted(true);
    await win.loadURL('data:text/html,<meta charset=utf-8><meta http-equiv="Content-Security-Policy" content="default-src %27none%27;media-src yzqxy:">');
    const result=await win.webContents.executeJavaScript(`(async()=>{const audio=new Audio(${JSON.stringify(asset.url)});audio.muted=true;window.audio=audio;await audio.play();await new Promise(resolve=>setTimeout(resolve,300));return {duration:audio.duration,position:audio.currentTime};})()`,true);
    assert(Math.abs(result.duration-1)<.02);assert(result.position>.15);await win.webContents.executeJavaScript('window.audio.pause();window.audio.removeAttribute("src");window.audio.load()');win.destroy();win=null;
    await store.releaseOwner(1);await fs.writeFile(process.env.ZENIX_SNAPSHOT_REPORT,JSON.stringify({passed:true,...result}));console.log('KARAOKE_SNAPSHOT_PLAYBACK_PASS',JSON.stringify(result));
  }catch(error){console.error(error);process.exitCode=1;}
  finally{win?.destroy();await store.releaseOwner(1);if(folder){assert.equal(path.dirname(folder),os.tmpdir());await fs.rm(folder,{recursive:true,force:true});}app.exit(process.exitCode||0);}
});
