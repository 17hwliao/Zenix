const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
function load(p,extras={}){const module={exports:{}};vm.runInNewContext(ts.transpileModule(read(p),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{module,exports:module.exports,Map,Set,...extras});return module.exports;}
const guard=load('src/core/audioOutputGuard.ts'),output=id=>({kind:'audiooutput',deviceId:id,groupId:id,label:id}),snap=ids=>guard.snapshotPhysicalAudioOutputs(ids.map(output));
test('physical output removal ignores aliases, additions and input devices',()=>{
  assert.equal(guard.detectRemovedAudioOutput(null,snap(['a'])).removed,false);
  assert.equal(guard.detectRemovedAudioOutput(snap(['a']),snap(['a','b'])).removed,false);
  assert.equal(guard.detectRemovedAudioOutput(snap(['default','communications','a']),snap(['default','a'])).removed,false);
  assert.equal(guard.detectRemovedAudioOutput(snap(['a','b']),snap(['a'])).removed,true);
  assert.equal(guard.detectRemovedAudioOutput(snap(['a']),snap(['default'])).removed,true);
  assert.equal(guard.detectRemovedAudioOutput(snap(['default']),snap(['default','b'])).removed,false);
  assert.equal(guard.snapshotPhysicalAudioOutputs([{kind:'audioinput',deviceId:'mic'}]).size,0);
});
test('PlayerController pauses default, selected, muted, buffering, resolving and preview output on removal',async()=>{
  for(const mode of ['default','selected','muted','buffering','resolving','preview','addition']){
    let devices=['a','b'].map(output),callback;const notices=[],audios=[],graphs=[];
    class Audio extends EventTarget{constructor(){super();audios.push(this);this.volume=.7;this.currentTime=0;this.duration=120;this.readyState=3;this.paused=true;}pause(){this.paused=true;this.dispatchEvent(new Event('pause'));}play(){this.paused=false;this.dispatchEvent(new Event('playing'));return Promise.resolve();}load(){}removeAttribute(){this.src='';}setSinkId(id){this.sinkId=id;return Promise.resolve();}}
    class Graph{constructor(){graphs.push(this);this.suspends=0;}suspend(){this.suspends++;}resume(){}close(){}output(){return Promise.resolve();}}
    const module=load('src/core/player.ts',{require:n=>n.includes('audioOutputGuard')?guard:n.includes('audioSettings')?{AudioGraph:Graph,defaultAudioSettings:{output:'default',gains:[]}}:n.includes('trackCover')?{trackCoverUrl:()=>''}:{},Audio,HTMLMediaElement:{HAVE_METADATA:1},Event,AbortController,DOMException,setTimeout,clearTimeout,console,localStorage:{getItem:()=>null,setItem(){}},navigator:{mediaDevices:{enumerateDevices:async()=>devices,addEventListener:(_n,fn)=>callback=fn,removeEventListener(){}}},window:{dispatchEvent:e=>notices.push(e.detail)},CustomEvent:class{constructor(_n,args){this.detail=args.detail;}}});
    const p=module.player;await new Promise(setImmediate);
    const abort=new AbortController();p.sourceAbort=abort;p.playbackRequested=true;p.state={...p.snapshot,playing:!['buffering','resolving','preview'].includes(mode),muted:mode==='muted'};
    p.mediaWaitTimer=setTimeout(()=>{},10000);
    if(mode==='selected')p.sound={...p.sound,output:'b'};
    if(mode==='preview'){p.playbackRequested=false;p.preview={audio:new Audio(),abort:new AbortController()};}
    devices=(mode==='addition'?['a','b','c']:['a']).map(output);callback();await new Promise(setImmediate);
    if(mode==='addition'){assert.equal(abort.signal.aborted,false);assert.equal(notices.length,0);}
    else{assert.equal(abort.signal.aborted,true,mode);assert.equal(p.playbackRequested,false);assert.equal(p.mediaWaitTimer,undefined);assert.equal(p.preview,undefined);assert(graphs[0].suspends>0);assert.equal(notices.length,1);assert.equal(p.sound.output,'default');}
    p.dispose();
  }
});
test('Android device callbacks are paired with lifecycle cleanup and noisy/focus resource guards',()=>{
  for(const name of ['PlaybackService','KaraokeAudio']){const s=read(`android/app/src/main/java/com/zenix/musicplayer/${name}.java`);for(const token of ['onAudioDevicesRemoved','registerAudioDeviceCallback','unregisterAudioDeviceCallback','onPlayWhenReadyChanged','PLAY_WHEN_READY_CHANGE_REASON_AUDIO_BECOMING_NOISY','PLAY_WHEN_READY_CHANGE_REASON_AUDIO_FOCUS_LOSS'])assert(s.includes(token),name+':'+token);}
  const s=read('android/app/src/main/java/com/zenix/musicplayer/PlaybackService.java');assert.match(s,/audition\.setHandleAudioBecomingNoisy\(true\)/);assert.match(s,/roaming\.userPause\(\)/);assert.match(s,/generation\+\+;cancelResolution\(\);player\.stop\(\)/);
  for(const name of ['BLUETOOTH_A2DP','BLUETOOTH_SCO','BLE_HEADSET','BLE_SPEAKER','BLE_BROADCAST','WIRED_HEADSET','WIRED_HEADPHONES','USB_HEADSET','USB_DEVICE'])assert(s.includes('TYPE_'+name));
});
test('small-window and desktop primary actions render and respond to physical pointer input',{timeout:120000},async t=>{
  const fsp=require('node:fs/promises'),os=require('node:os'),http=require('node:http').createServer(),folder=await fsp.mkdtemp(path.join(os.tmpdir(),'zenix-ui-bluetooth-'));
  await new Promise(r=>http.listen(0,'127.0.0.1',r));const {createServer}=await import('vite');const vite=await createServer({configFile:false,cacheDir:path.join(folder,'vite'),optimizeDeps:{entries:['scripts/fixtures/mobile-playback-ui.html','scripts/fixtures/player-ui.html']},plugins:[{name:'native-fixture',enforce:'pre',resolveId(source,importer){if(importer?.includes('/src/mobile/')&&source==='./native')return path.join(__dirname,'fixtures/MobileNative.ts');if(source.endsWith('/ZenixIntro'))return path.join(__dirname,'fixtures/MobileIntro.tsx');}}],server:{middlewareMode:true,hmr:{server:http,clientPort:http.address().port}},logLevel:'error'});
  http.on('request',(req,res)=>{if(req.url?.endsWith('.html')){const entry=req.url.includes('player-ui')&&!req.url.includes('mobile-')?'PlayerUi.tsx':'MobilePlaybackUi.tsx';res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src &apos;self&apos;;script-src &apos;self&apos;;style-src &apos;self&apos; &apos;unsafe-inline&apos;;img-src &apos;self&apos; data: blob:;connect-src &apos;self&apos; ws:;media-src &apos;self&apos; blob:"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body,#root{margin:0;width:100%;height:100%}</style><div id="root"></div><script type="module" src="/scripts/fixtures/'+entry+'"></script>');return;}vite.middlewares(req,res);});t.after(async()=>{await vite.close();await new Promise(r=>http.close(r));await fsp.rm(folder,{recursive:true,force:true});});
  const env={...process.env,ZENIX_TEST_USER_DATA:folder,ZENIX_TEST_UI_URL:`http://127.0.0.1:${http.address().port}`,ZENIX_UI_FIX_OUTPUT:path.join(root,'.orca/tasks/20261221-ui-bluetooth-fix/evidence')};delete env.ELECTRON_RUN_AS_NODE;
  const result=await require('node:util').promisify(require('node:child_process').execFile)(require('electron'),[path.join(__dirname,'fixtures/ElectronUiBluetoothFixes.cjs')],{env,windowsHide:true,timeout:110000});assert.match(result.stdout,/UI_BLUETOOTH_PASS/);
});
