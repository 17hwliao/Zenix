const {app,BrowserWindow}=require('electron'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
if(!process.env.ZENIX_TEST_USER_DATA||!process.env.ZENIX_TEST_UI_URL)throw Error('Isolated fixture required');
app.setPath('userData',process.env.ZENIX_TEST_USER_DATA);app.disableHardwareAcceleration();app.commandLine.appendSwitch('force-prefers-no-reduced-motion');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
 const win=new BrowserWindow({show:false,frame:false,width:1280,height:860,useContentSize:true,webPreferences:{offscreen:true,sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}}),page=win.webContents;
 page.setAudioMuted(true);const errors=[];page.on('console-message',event=>{if(event.level==='error'||event.level===3||/Content Security Policy|Refused to/i.test(event.message))errors.push(event.message);});
 const run=code=>page.executeJavaScript(code,true).catch(e=>{throw Error(code+'\n'+e.message);});
 const wait=async code=>{for(let n=0;n<400;n++){if(await run(code))return;await pause(25);}throw Error('Timeout '+code+' '+JSON.stringify({client:await run('({width:innerWidth,height:innerHeight,dpr:devicePixelRatio})'),content:win.getContentSize(),bounds:win.getBounds()}));};
 const out=path.resolve('.orca/reports/zenbot-alignment');await fs.mkdir(out,{recursive:true});
 await win.loadURL(process.env.ZENIX_TEST_UI_URL);await wait('document.querySelector(".assistant-corner-character canvas")?.dataset.renderer==="rig"');
 const geometry=[];
 for(const [width,height] of [[1280,860],[430,844],[390,844],[360,844],[320,844]]){
  win.setContentSize(width,height);page.enableDeviceEmulation({screenPosition:'desktop',screenSize:{width,height},viewPosition:{x:0,y:0},deviceScaleFactor:1,viewSize:{width,height},scale:1});await wait(`innerWidth===${width}&&innerHeight===${height}`);
  await run(`document.querySelector('.assistant-conversation').classList.toggle('is-mobile',${width<600});localStorage.setItem('zenix.assistant.ui.v1',JSON.stringify({reduced:true}));window.dispatchEvent(new Event('zenix-assistant-ui'));window.dispatchEvent(new Event('zenix-companion-configured'));window.dispatchEvent(new Event('resize'));`);
  await wait(`Math.abs(document.querySelector('.assistant-corner-character').getBoundingClientRect().bottom-document.querySelector('[data-companion-ground]').getBoundingClientRect().top)<1`);
  await wait(`document.querySelector('.assistant-corner-character').getBoundingClientRect().right<=innerWidth-11`);
  await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
  const data=await run(`(()=>{
   const outer=document.querySelector('.assistant-corner-character'),hitbox=outer.querySelector('.assistant-corner-hitbox'),r=outer.getBoundingClientRect(),h=hitbox.getBoundingClientRect(),c=outer.querySelector('canvas'),p=c.getContext('2d').getImageData(0,0,c.width,c.height).data,ground=document.querySelector('[data-companion-ground]').getBoundingClientRect();
   let foot=-1;for(let y=c.height-1;y>=0&&foot<0;y--)for(let x=0;x<c.width;x++)if(p[(y*c.width+x)*4+3]>24){foot=y+1;break;}
   const points=[[.1,.1],[.9,.1],[.1,.55],[.9,.55]],margins=[];window.probeClicks=0;
   for(const [i,[x,y]] of points.entries()){
    const px=r.left+r.width*x,py=r.top+r.height*y,b=document.createElement('button');b.id='under-'+i;b.textContent='页面按钮';b.style.cssText='position:fixed;z-index:80;width:10px;height:10px;padding:0;left:'+(px-5)+'px;top:'+(py-5)+'px';b.onclick=()=>window.probeClicks++;document.body.append(b);
    const direct=document.elementFromPoint(px,py)===b;document.elementFromPoint(px,py)?.click();margins.push({point:[px,py],direct});b.remove();
   }
   const rect=e=>({left:e.left,top:e.top,right:e.right,bottom:e.bottom,width:e.width,height:e.height});
   return{viewport:[innerWidth,innerHeight],outer:rect(r),hitbox:rect(h),widthRatio:h.width/r.width,areaRatio:h.width*h.height/(r.width*r.height),core:document.elementFromPoint(h.x+h.width/2,h.y+h.height/2)===hitbox,head:document.elementFromPoint(h.x+h.width/2,h.y+h.height*.2)===hitbox,margins,clicks:window.probeClicks,ground:ground.top,footGap:ground.top-(r.top+foot/c.height*r.height),outerPointer:getComputedStyle(outer).pointerEvents,layerPointer:getComputedStyle(outer.parentElement).pointerEvents};
  })()`);
  assert.equal(data.outerPointer,'none');assert.equal(data.layerPointer,'none');assert(data.margins.every(p=>p.direct),JSON.stringify(data));assert.equal(data.clicks,4);assert(data.core&&data.head,JSON.stringify(data));assert(data.widthRatio<=.52&&data.areaRatio<.4);if(width<600)assert(data.hitbox.width>=44);
  assert(data.hitbox.bottom<data.ground&&data.hitbox.left>=data.outer.left&&data.hitbox.right<=data.outer.right);assert(data.footGap>=-1&&data.footGap<=6,JSON.stringify(data));geometry.push(data);
  await pause(80);await fs.writeFile(path.join(out,`hitbox-${width}.png`),(await page.capturePage()).toPNG());
 }
 await run(`window.dispatchEvent(new CustomEvent('zenix-companion-reaction',{detail:{id:crypto.randomUUID(),expression:'happy',motion:'sit',expiresAt:Date.now()+4000}}));`);
 await wait('document.querySelector(".assistant-corner-character canvas")?.dataset.motion==="sit"');
 const seated=await run(`(()=>{const e=document.querySelector('.assistant-corner-character'),r=e.getBoundingClientRect(),h=e.querySelector('.assistant-corner-hitbox').getBoundingClientRect();return{topRatio:(h.top-r.top)/r.height,bottomRatio:(h.bottom-r.top)/r.height,widthRatio:h.width/r.width,hit:document.elementFromPoint(h.x+h.width/2,h.y+h.height/2)===e.querySelector('.assistant-corner-hitbox')};})()`);
 assert(Math.abs(seated.topRatio-.34)<.002&&Math.abs(seated.bottomRatio-.96)<.002&&seated.widthRatio<=.52&&seated.hit,JSON.stringify(seated));
 await run(`window.dispatchEvent(new Event('zenix-companion-configured'));localStorage.setItem('zenix.assistant.ui.v1','{}');window.dispatchEvent(new Event('zenix-assistant-ui'));`);
 const threshold=await run(`(async()=>{const e=document.querySelector('.assistant-corner-hitbox'),outer=e.parentElement,r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;const pointer=(type,dx)=>new PointerEvent(type,{pointerId:42,pointerType:'mouse',isPrimary:true,button:0,buttons:type==='pointerup'?0:1,clientX:x+dx,clientY:y,bubbles:true});e.dispatchEvent(pointer('pointerdown',0));window.dispatchEvent(pointer('pointermove',6));await new Promise(r=>requestAnimationFrame(r));const jitter=outer.dataset.movement;window.dispatchEvent(pointer('pointermove',12));await new Promise(r=>requestAnimationFrame(r));const dragged=outer.dataset.movement;window.dispatchEvent(pointer('pointerup',12));return{jitter,dragged};})()`);
 assert.notEqual(threshold.jitter,'dragged');assert.equal(threshold.dragged,'dragged');
 await wait('document.querySelector(".assistant-corner-character").dataset.movement==="idle"');
 await run(`window.dispatchEvent(new CustomEvent('zenix-companion-reaction',{detail:{id:crypto.randomUUID(),expression:'happy',motion:'look',expiresAt:Date.now()+3000}}));const hit=document.querySelector('.assistant-corner-hitbox'),r=hit.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;hit.dispatchEvent(new PointerEvent('pointerdown',{pointerId:43,isPrimary:true,button:0,clientX:x,clientY:y,bubbles:true}));window.dispatchEvent(new PointerEvent('pointermove',{pointerId:43,isPrimary:true,clientX:x,clientY:y-350,bubbles:true}));window.dispatchEvent(new PointerEvent('pointerup',{pointerId:43,isPrimary:true,bubbles:true}));`);
 await wait('document.querySelector(".assistant-corner-character canvas")?.dataset.motion==="shiver"&&document.querySelector(".assistant-corner-character canvas")?.dataset.expression==="flustered"');
 const landing=await run(`(()=>{const c=document.querySelector('.assistant-corner-character canvas');return{motion:c.dataset.motion,expression:c.dataset.expression};})()`);
 await run(`window.dispatchEvent(new Event('zenix-companion-configured'));localStorage.setItem('zenix.assistant.ui.v1',JSON.stringify({reduced:true}));window.dispatchEvent(new Event('zenix-assistant-ui'));`);
 const atomic=await run(`(async()=>{
  const c=document.createElement('canvas');c.style.cssText='position:fixed;left:20px;top:20px;width:240px;height:320px;z-index:9999;background:#080d17';document.body.append(c);const renderer=new window.ZenixZenbot.Renderer(c,new URL('/assistant/zenbot',location.href).href,{animated:false,scheme:'aurora',groundAligned:true});await renderer.ready;
  const before=c.toDataURL(),original=window.fetch,delayed=[];window.fetch=(url,...args)=>String(url).includes('/schemes/crimson/')?new Promise((resolve,reject)=>delayed.push(()=>original(url,...args).then(resolve,reject))):original(url,...args);
  try{const switching=renderer.setSkin('crimson','default');await new Promise(r=>setTimeout(r,80));renderer.draw();const during={unchanged:c.toDataURL()===before,scheme:c.dataset.scheme,delayed:delayed.length};delayed.forEach(release=>release());await switching;const after={changed:c.toDataURL()!==before,scheme:c.dataset.scheme,outfit:c.dataset.outfit};
   const schemes=[];for(const scheme of ['aurora','crimson','claude','qwen','minimax','harness','chatgpt']){await renderer.setSkin(scheme,'default');renderer.setState('idle',{motion:'sit',expression:'happy',animated:false});renderer.draw();const data=c.getContext('2d').getImageData(0,0,c.width,c.height).data;schemes.push({scheme:c.dataset.scheme,outfit:c.dataset.outfit,pixels:data.some((value,i)=>i%4===3&&value>24),frame:c.toDataURL()});}
   const variants=new Set(schemes.map(s=>s.frame)).size;schemes.forEach(s=>delete s.frame);window.alignmentRenderer=renderer;window.alignmentCanvas=c;return{during,after,schemes,variants};
  }finally{window.fetch=original;}
 })()`);
 assert(atomic.during.unchanged&&atomic.during.scheme==='aurora'&&atomic.during.delayed>=19,JSON.stringify(atomic));assert(atomic.after.changed&&atomic.after.scheme==='crimson');assert.equal(atomic.variants,7);assert(atomic.schemes.every(s=>s.pixels&&s.outfit==='default'));
 for(const scheme of ['aurora','crimson','claude','qwen','minimax','harness','chatgpt']){
  await run(`window.alignmentRenderer.setState('idle',{motion:'sit',expression:'happy',animated:false});window.alignmentRenderer.setSkin('${scheme}','default')`);await fs.writeFile(path.join(out,`sit-${scheme}.png`),(await page.capturePage({x:20,y:20,width:240,height:320})).toPNG());
 }
 await run('window.alignmentRenderer.dispose();window.alignmentCanvas.remove()');
 const synchronization=await run(`(async()=>{const canvases=[...document.querySelectorAll('.zenix-figure-settings canvas,.assistant-corner-character canvas')],result=[];for(const [i,scheme]of ['aurora','crimson','claude','qwen','minimax','harness','chatgpt'].entries()){document.querySelectorAll('.zenix-scheme-options button')[i].click();for(let n=0;n<400&&!canvases.every(c=>c.dataset.scheme===scheme);n++)await new Promise(r=>setTimeout(r,10));result.push({scheme,all:canvases.every(c=>c.dataset.scheme===scheme&&c.isConnected),stored:localStorage.getItem('zenix.assistant.zenbot-scheme.v1')});}return result;})()`);
 assert(synchronization.every(s=>s.all&&s.stored===s.scheme),JSON.stringify(synchronization));
 page.debugger.attach('1.3');await page.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});await page.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await page.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await pause(40);
 await run(`document.querySelector('.assistant-corner-hitbox').focus()`);const focus=await run(`(()=>{const e=document.querySelector('.assistant-corner-hitbox');return{active:document.activeElement===e,visible:e.matches(':focus-visible'),outline:getComputedStyle(e).outlineStyle};})()`);assert(focus.active&&focus.visible&&focus.outline!=='none',JSON.stringify(focus));
 assert.deepEqual(errors,[]);const evidence={status:'passed',environment:{electron:process.versions.electron,platform:process.platform,isolatedProfile:true},geometry,seated,threshold,landing,atomic,synchronization,consoleErrors:errors,focus};
 await fs.writeFile(path.join(out,'evidence.json'),JSON.stringify(evidence,null,2));console.log('ZENBOT_ALIGNMENT_PASS',JSON.stringify({viewports:geometry.map(g=>g.viewport),threshold,landing}));win.destroy();app.quit();
}).catch(e=>{console.error(e);app.exit(1);});
