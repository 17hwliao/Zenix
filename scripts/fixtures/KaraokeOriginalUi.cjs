const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),{execFile}=require('node:child_process'),{promisify}=require('node:util');

test('production karaoke panel imports and confirms a reference without accompaniment, renders both screen sizes and produces a real DSP score', {skip:process.platform!=='win32'},async t=>{
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'zenix-original-scoring-ui-'));
  t.after(()=>fs.rm(folder,{recursive:true,force:true,maxRetries:3,retryDelay:100}));
  const root=path.resolve(__dirname,'../..');
  await require('esbuild').build({stdin:{contents:`
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import KaraokePanel from './src/features/karaoke/KaraokePanel';
    import KaraokeLanPanel from './src/features/karaoke/KaraokeLanPanel';
    const original={id:'original-fixture',source:'custom',providerId:'fixture',remoteId:'original-fixture',title:'Original Voice',artist:'Fixture Singer',duration:4,path:'',audioUrl:''};
    window.fixture={played:[],capture:undefined};
    Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async()=>{
      const context=new AudioContext(),oscillator=context.createOscillator(),gain=context.createGain(),destination=context.createMediaStreamDestination();
      oscillator.frequency.value=440;gain.gain.value=.3;oscillator.connect(gain).connect(destination);oscillator.start();await context.resume();
      window.fixture.capture={context,oscillator};return destination.stream;
    }},configurable:true});
    createRoot(document.getElementById('root')).render(new URL(location.href).searchParams.has('lan')?<KaraokeLanPanel mobile tracks={[original]} sources={[]} readLyrics={async()=>null} reducedMotion onBack={()=>{}}/>:<KaraokePanel mobile={new URL(location.href).searchParams.get('mobile')!=='false'} track={original} tracks={[original]} sources={[]} playbackWasPlaying={false} readLyrics={async()=>null}/>);
  `,resolveDir:root,loader:'tsx'},bundle:true,platform:'browser',target:'chrome120',jsx:'automatic',define:{'import.meta.env.MODE':'"test"'},outfile:path.join(folder,'bundle.js'),logLevel:'silent',plugins:[{
    name:'audio-boundaries-only',setup(build){
      build.onResolve({filter:/\/(solo-audio|microphone-permission|capture-preflight)$/},args=>({path:args.path,namespace:'audio-fixture'}));
      build.onLoad({filter:/.*/,namespace:'audio-fixture'},args=>({loader:'js',contents:args.path.endsWith('capture-preflight')?'export async function checkCaptureLoop(){return true;}':args.path.endsWith('microphone-permission')
        ?'export async function requestKaraokeMicrophonePermission(){}'
        :`export async function prepareSoloAudio(track){let started=0,playing=false;return{async play(){started=performance.now();playing=true;window.fixture.played.push(track.id);},async pause(){playing=false;},position(){return{ms:playing?performance.now()-started:0,playing};},dispose(){playing=false;}};}`}));
      build.onResolve({filter:/\/mobile\/native$/},args=>args.importer.endsWith('lyric-capture.ts')?{path:args.path,namespace:'lyric-native-fixture'}:args.importer.endsWith('network.ts')?{path:args.path,namespace:'network-native-fixture'}:undefined);
      build.onLoad({filter:/.*/,namespace:'network-native-fixture'},()=>({loader:'js',contents:`export const isAndroid=true;export async function command(action,args){if(action!=='karaokeNetwork')throw Error('Unexpected network action');return window.yzqxy.karaokeNetwork.invoke(args);}export async function observeKaraokeNetwork(callback){const remove=window.yzqxy.karaokeNetwork.observe(callback);return {remove};}`}));
      build.onLoad({filter:/.*/,namespace:'lyric-native-fixture'},()=>({loader:'js',contents:`export async function command(action,args){if(action!=='karaokeLyrics')throw Error('Unexpected native action');const api=window.yzqxy.karaokeLyrics;return args.operation==='prepare'?api.prepare(args.requestId,args.language):args.operation==='cancel'?api.cancel(args.requestId):api.recognize(args.requestId,args.pcmBase64,args.language);}`}));
    }
  }]});
  for(const name of ['karaoke-pitch-worker.js','karaoke-pcm-worklet.js'])await fs.copyFile(path.join(root,'public',name),path.join(folder,name));
  await fs.writeFile(path.join(folder,'preload.cjs'),`const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('yzqxy',{karaokeNetwork:{invoke:args=>ipcRenderer.invoke('network',args),observe:callback=>{const listener=(_event,value)=>callback(value);ipcRenderer.on('network-event',listener);return()=>ipcRenderer.removeListener('network-event',listener);}},karaokeLyrics:{prepare:(id,language)=>ipcRenderer.invoke('lyrics',id,undefined,language,true),recognize:(id,pcm,language)=>ipcRenderer.invoke('lyrics',id,pcm,language,false),cancel:id=>ipcRenderer.invoke('cancel-lyrics',id)}});`);
  await fs.writeFile(path.join(folder,'app.html'),`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'self';script-src 'self';style-src 'self' 'unsafe-inline';worker-src 'self';connect-src 'self'"><link rel="stylesheet" href="bundle.css"><style>html,body{margin:0;background:#03050a;color:#e9f2ff;font:14px system-ui}#root{min-width:0}button,input{font:inherit}</style><div id="root"></div><script defer src="bundle.js"></script>`);
  const chart='#TITLE:Original Voice\n#ARTIST:Fixture Singer\n#BPM:120\n#GAP:0\n: 4 6 9 first\n- 10\n: 10 6 9 second\nE';
  const launch=path.join(folder,'launch.cjs'),output=path.join(root,'release/karaoke-original-scoring');
  await fs.mkdir(output,{recursive:true});
  await fs.writeFile(launch,`
    const {app,BrowserWindow,ipcMain}=require('electron'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
    const {recognizeKaraokeLyrics}=require(${JSON.stringify(path.join(root,'electron/runtime/karaoke-lyrics.cjs'))});
    const requests=new Map();let asrCalls=0;
    const {KaraokeSockets}=require(${JSON.stringify(path.join(root,'electron/runtime/karaoke-sockets.cjs'))});
    let owner;const sockets=new KaraokeSockets(event=>owner?.webContents.send('network-event',event));ipcMain.handle('network',(_event,args)=>sockets.invoke(args));
    ipcMain.handle('lyrics',async(_event,id,pcmBase64,language,prepare)=>{const controller=new AbortController();requests.set(id,controller);if(!prepare)asrCalls++;
      try{return await recognizeKaraokeLyrics({requestId:id,pcmBase64,language,prepare,folder:${JSON.stringify(path.join(root,'android/app/src/main/assets/zenix/karaoke-asr'))},signal:controller.signal});}
      finally{requests.delete(id);}});
    ipcMain.handle('cancel-lyrics',(_event,id)=>requests.get(id)?.abort());
    app.setPath('userData',path.join(__dirname,'profile'));app.disableHardwareAcceleration();
    app.commandLine.appendSwitch('autoplay-policy','no-user-gesture-required');
    const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    app.whenReady().then(async()=>{
      const win=new BrowserWindow({show:false,width:390,height:844,useContentSize:true,webPreferences:{preload:path.join(__dirname,'preload.cjs'),offscreen:true,sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
      owner=win;
      const run=code=>win.webContents.executeJavaScript(code,true);
      const wait=async(code)=>{for(let i=0;i<100;i++){if(await run(code))return;await pause(80);}throw Error('UI condition failed: '+code+'; '+await run('document.body.innerText.slice(-1200)'));};
      const click=async text=>run('([...document.querySelectorAll("button")].find(b=>b.textContent.trim()==='+JSON.stringify(text)+')).click()');
      try{
        await win.loadFile(path.join(__dirname,'app.html'));await wait('!!document.querySelector(".solo-workbench")');
        await wait('!document.querySelector(".solo-resource-body [role=status]")');
        await run('document.querySelector(".solo-preparation").open=true');
        assert(await run('[...document.querySelectorAll("button")].some(b=>b.textContent.includes("导入曲谱")&&!b.disabled)'),'chart import enabled with no accompaniment');
        await run('(()=>{const files=new DataTransfer();files.items.add(new File(['+JSON.stringify(${JSON.stringify(chart)})+'],"original.txt",{type:"text/plain"}));const input=document.querySelector("input[accept*=ultrastar]");input.files=files.files;input.dispatchEvent(new Event("change",{bubbles:true}));})()');
        await wait('!!document.querySelector(".solo-chart-confirm")');await click('确认曲谱与演唱音轨对齐');
        await wait('document.querySelector(".solo-prep-status").textContent.includes("可评分")');
        assert.equal(await run('document.querySelector("[aria-label=人声切换] button").disabled'),true,'no backing was injected');
        const geometry=[];
        for(const width of [430,390,360,320,1100]){
          win.setContentSize(width,844);await pause(100);
          const sample=await run('({width:innerWidth,scroll:document.documentElement.scrollWidth,body:document.body.scrollWidth})');
          assert(sample.scroll<=sample.width+1&&sample.body<=sample.width+1,'no overflow: '+JSON.stringify(sample));geometry.push(sample);
        }
        win.setContentSize(390,844);await run('document.querySelector(".solo-preparation").open=false');await click('开始原声跟唱');
        await wait('document.querySelector(".solo-microphone").textContent.includes("已开启")');
        await pause(2400);await click('结束演唱');await wait('!!document.querySelector(".solo-score-summary")');
        const result=await run('({played:window.fixture.played,score:document.querySelector(".solo-score-summary").textContent,lineScores:[...document.querySelectorAll(".solo-score-lines b")].map(n=>Number(n.textContent)),blocked:document.body.innerText.includes("原声用于对照，不计分")})');
        assert.deepEqual(result.played,['original-fixture']);assert.equal(result.lineScores.length,2);assert(result.lineScores.every(score=>score>=90),'real WebAudio A4 vs reference: '+JSON.stringify(result));assert.equal(result.blocked,false);
        await run('document.querySelector(".solo-results").open=true');await fs.writeFile(${JSON.stringify(path.join(output,'original-score.png'))},(await win.webContents.capturePage()).toPNG());
        await fs.writeFile(${JSON.stringify(path.join(output,'report.json'))},JSON.stringify({geometry,result,signal:'synthetic 440Hz via real WebAudio; playback adapter fixture'},null,2));
        await run('window.fixture.capture.oscillator.stop();window.fixture.capture.context.close()');
        await win.loadFile(path.join(__dirname,'app.html'),{query:{mobile:'false'}});await wait('document.querySelector(".solo-prep-status")?.textContent.includes("可评分")');
        assert(await run('[...document.querySelectorAll("button")].some(b=>b.textContent==="开始原声跟唱"&&!b.disabled)'),'PC restores the same original-only reference');
        await click('加上唱词匹配');await click('开始原声跟唱');
        await wait('document.querySelector(".solo-microphone").textContent.includes("已开启")');await pause(2500);await click('结束演唱');
        await wait('!!document.querySelector(".solo-score-summary")');
        const wordScores=await run('[...document.querySelectorAll(".solo-score-lines b")].map(n=>Number(n.textContent))');
        assert.equal(wordScores.length,2,'real AudioWorklet captures both phrase windows');
        assert(wordScores.every(score=>score>=80&&score<=86),'a hummed A4 gets pitch and coverage, no fabricated expected words: '+JSON.stringify(wordScores));
        assert.equal(asrCalls,2,'independent local model receives microphone clips');
        await fs.writeFile(${JSON.stringify(path.join(output,'lyrics-score.json'))},JSON.stringify({wordScores,asrCalls,expectedLyricsSentToRecognizer:false}));
        await run('window.fixture.capture.oscillator.stop();window.fixture.capture.context.close()');
        await win.loadFile(path.join(__dirname,'app.html'),{query:{lan:'true'}});await wait('!!document.querySelector("[aria-label=局域网房间方式]")');
        await click('创建房间');await run('(()=>{const input=document.querySelector("input[autocomplete=nickname]");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"移动房主长名称测试");input.dispatchEvent(new Event("input",{bubbles:true}));})()');
        await wait('!document.querySelector("button[type=submit]").disabled');await run('document.querySelector("form").requestSubmit()');
        await wait('!!document.querySelector(".zenix-karaoke-team-choice")');
        const hostGeometry=[];
        for(const width of [430,390,360,320]){win.setContentSize(width,844);await pause(100);
          const sample=await run('({width:innerWidth,scroll:document.documentElement.scrollWidth,controls:[...document.querySelectorAll(".zenix-karaoke-score-profile button,.zenix-karaoke-team-choice button")].map(button=>{const r=button.getBoundingClientRect();return {width:r.width,height:r.height,right:r.right};})})');
          assert(Math.abs(sample.width-width)<=2,'observed host viewport');assert(sample.scroll<=width+1,'mobile host overflows: '+JSON.stringify(sample));assert(sample.controls.every(r=>r.height>=43.5&&r.right<=width+1),'host control geometry: '+JSON.stringify(sample));hostGeometry.push(sample);
        }
        await run('document.querySelector(".zenix-karaoke-team-choice button").focus()');assert(await run('document.activeElement.matches(".zenix-karaoke-team-choice button")'));
        assert.equal(await run('getComputedStyle(document.querySelector(".zenix-karaoke-team-choice button")).color'),'rgb(233, 242, 255)','host actions retain the dark-theme foreground');
        win.webContents.debugger.attach('1.3');await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
        assert(await run('matchMedia("(prefers-reduced-motion: reduce)").matches'));assert.equal(await run('getComputedStyle(document.querySelector(".zenix-karaoke-team-choice button")).transitionDuration'),'0s');win.webContents.debugger.detach();
        await fs.writeFile(${JSON.stringify(path.join(output,'mobile-host.png'))},(await win.webContents.capturePage()).toPNG());
        await fs.writeFile(${JSON.stringify(path.join(output,'mobile-host-geometry.json'))},JSON.stringify(hostGeometry,null,2));
        sockets.stop();console.log('KARAOKE_ORIGINAL_UI_PASS');win.destroy();app.quit();
      }catch(error){console.error(error);win.destroy();app.exit(1);}
    });
  `);
  const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
  const result=await promisify(execFile)(require('electron'),[launch],{env,windowsHide:true,timeout:30000});
  assert.match(result.stdout,/KARAOKE_ORIGINAL_UI_PASS/);
});
