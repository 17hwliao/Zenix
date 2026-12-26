// Runtime evidence from this checkout's managed Electron preview. --ui opens
// settings/search to inspect source rows, then closes them without saving.
const fs = require('node:fs');
const path = require('node:path');
const output = path.resolve(process.argv[2] || 'release/regression/source-gpu-preview.json');

async function connect(url) {
  const socket = new WebSocket(url), pending = new Map();
  let next = 0;
  socket.addEventListener('message', event => {
    const message = JSON.parse(String(event.data)), task = pending.get(message.id);
    if (!task) return;
    pending.delete(message.id);
    if (message.error) task.reject(Error(message.error.message)); else task.resolve(message.result);
  });
  await new Promise((resolve, reject) => {socket.addEventListener('open', resolve, {once:true});socket.addEventListener('error', reject, {once:true});});
  return {close:()=>socket.close(),send:(method,params={})=>new Promise((resolve,reject)=>{
    const id=++next;pending.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params}));
  })};
}

async function main() {
  const log=fs.readFileSync('release/managed-desktop-preview/preview.log','utf8');
  const browserUrl=[...log.matchAll(/DevTools listening on (ws:\/\/127\.0\.0\.1:(\d+)\/\S+)/g)].at(-1);
  if(!browserUrl)throw Error('Managed preview CDP endpoint missing');
  const pages=await fetch(`http://127.0.0.1:${browserUrl[2]}/json/list`).then(r=>r.json());
  const page=pages.find(p=>p.type==='page'&&p.url.includes('/dist/index.html'));
  if(!page)throw Error('Managed preview renderer missing');
  const browser=await connect(browserUrl[1]), renderer=await connect(page.webSocketDebuggerUrl);
  try {
    const gpu=await browser.send('SystemInfo.getInfo');
    const evaluate=async expression=>{
      const result=await renderer.send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});
      if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||'Runtime evaluation failed');
      return result.result.value;
    };
    const result=await renderer.send('Runtime.evaluate',{awaitPromise:true,returnByValue:true,userGesture:true,expression:`(async()=>{
      const sources=await window.yzqxy.sources.list();
      const canvas=document.querySelector('.zx-route-transition'),style=canvas?getComputedStyle(canvas):null;
      return {sources:sources.map(s=>({id:s.id,name:s.manifest.name,enabled:s.enabled,status:s.status,catalog:s.catalog,platforms:Object.keys(s.manifest.lxPlatforms||{}),capabilities:s.manifest.capabilities})),
        viewport:{width:innerWidth,height:innerHeight},transition:style?{opacity:style.opacity,contain:style.contain,willChange:style.willChange,width:canvas.width,height:canvas.height}:null,
        buttons:[...document.querySelectorAll('button')].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0;}).map(e=>({aria:e.getAttribute('aria-label'),text:e.innerText.slice(0,50)}))};
    })()`});
    if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||'Runtime evaluation failed');
    const evidence={capturedAt:new Date().toISOString(),cdpPort:Number(browserUrl[2]),gpu,...result.result.value};
    fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(evidence,null,2));
    if(process.argv.includes('--ui')){
      evidence.ui=await evaluate(`(async()=>{
        const sleep=ms=>new Promise(r=>setTimeout(r,ms));
        const wait=async fn=>{for(let i=0;i<160;i++){const v=fn();if(v)return v;await sleep(50);}throw Error('Source UI wait timed out');};
        [...document.querySelectorAll('button')].find(b=>b.innerText.trim()==='跳过开场')?.click();
        await sleep(200);
        const button=[...document.querySelectorAll('button')].find(b=>b.innerText.trim()==='设置');
        if(!button)throw Error('Settings entry missing');button.click();
        (await wait(()=>document.querySelector('#settings-tab-sources'))).click();
        await wait(()=>document.querySelectorAll('.zenix-source-card').length===${evidence.sources.length});
        const settings=[...document.querySelectorAll('.zenix-source-card')].map(e=>({name:e.querySelector('strong').textContent,enabled:!!e.querySelector('[aria-label="停用音乐源"]')}));
        const last=document.querySelector('.zenix-source-card:last-child');last.scrollIntoView({block:'center'});await sleep(150);
        const r=last.getBoundingClientRect(),settingsLastRect={x:r.x,y:r.y,width:r.width,height:r.height};
        return {settings,settingsLastRect};
      })()`);
      const settingsShot=await renderer.send('Page.captureScreenshot',{format:'png'});
      fs.writeFileSync(output.replace(/\.json$/, '-settings.png'),Buffer.from(settingsShot.data,'base64'));
      Object.assign(evidence.ui,await evaluate(`(async()=>{
        const sleep=ms=>new Promise(r=>setTimeout(r,ms));document.querySelector('[aria-label="关闭设置"]').click();
        window.dispatchEvent(new Event('zenix-open-search'));
        for(let i=0;i<100&&!document.querySelector('.yz-search-sources');i++)await sleep(50);
        const row=document.querySelector('.yz-search-sources');
        if(!row)throw Error('Search source row missing');
        return {searchTabs:[...row.querySelectorAll('[role="tab"]')].map(e=>e.innerText),searchWidth:{client:row.clientWidth,scroll:row.scrollWidth}};
      })()`));
      const searchShot=await renderer.send('Page.captureScreenshot',{format:'png'});
      fs.writeFileSync(output.replace(/\.json$/, '-search.png'),Buffer.from(searchShot.data,'base64'));
      if(process.argv.includes('--matrix')){
        evidence.ui.sourceWidths=[];
        try{
          for(const width of [evidence.viewport.width,430,390,360,320]){
            await renderer.send('Emulation.setDeviceMetricsOverride',{width,height:902,deviceScaleFactor:1,mobile:false});
            const result=await evaluate(`(async()=>{
              await new Promise(r=>setTimeout(r,100));
              const row=document.querySelector('.yz-search-sources'),tabs=[...row.querySelectorAll('[role="tab"]')],results=[];
              for(const e of tabs){e.scrollIntoView({block:'nearest',inline:'center'});const r=e.getBoundingClientRect(),owner=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);results.push({name:e.innerText,nowrap:getComputedStyle(e).whiteSpace==='nowrap',fits:e.scrollWidth<=e.clientWidth+2,hit:owner===e||e.contains(owner)});}
              row.scrollLeft=0;return {width:innerWidth,client:row.clientWidth,scroll:row.scrollWidth,tabs:results};
            })()`);
            evidence.ui.sourceWidths.push(result);
            if(result.tabs.length!==evidence.sources.filter(s=>s.enabled&&s.capabilities.includes('search')).length+2||result.tabs.some(t=>!t.nowrap||!t.fits||!t.hit))throw Error('Source tab geometry failed at '+width);
          }
          const shot=await renderer.send('Page.captureScreenshot',{format:'png'});
          fs.writeFileSync(output.replace(/\.json$/, '-320.png'),Buffer.from(shot.data,'base64'));
        }finally{await renderer.send('Emulation.clearDeviceMetricsOverride');}
        await evaluate(`document.querySelector('.yz-search-sources [role="tab"]').focus()`);
        await renderer.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
        await renderer.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
        evidence.ui.keyboard=await evaluate(`({focused:document.activeElement.innerText,inSources:!!document.activeElement.closest('.yz-search-sources')})`);
        await renderer.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
        evidence.ui.reducedMotion=await evaluate(`getComputedStyle(document.querySelector('.zx-route-transition')).display==='none'`);
        await renderer.send('Emulation.setEmulatedMedia',{features:[]});
        evidence.ui.csp=await evaluate(`document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content||''`);
        if(!evidence.ui.keyboard.inSources||!evidence.ui.reducedMotion)throw Error('Source keyboard or reduced-motion check failed');
      }
      await evaluate(`document.querySelector('.yz-search-close')?.click()`);
      if(process.argv.includes('--profile')){await renderer.send('Profiler.enable');await renderer.send('Profiler.start');}
      evidence.ui.transitionCheck=await evaluate(`(async()=>{
        const target=document.querySelector('[data-destination="home"]');
        if(!target)return {checked:false,reason:'home navigation missing'};
        const sleep=ms=>new Promise(r=>setTimeout(r,ms));
        target.click();await sleep(900);
        const canvas=document.querySelector('.zx-route-transition'),frames=[],opacity=[],idle=[];
        await new Promise(resolve=>{const start=performance.now();let previous=start;const tick=now=>{idle.push(now-previous);previous=now;if(now-start<500)requestAnimationFrame(tick);else resolve();};requestAnimationFrame(tick);});
        let last=performance.now(),running=true;
        const tick=now=>{frames.push(now-last);last=now;opacity.push(getComputedStyle(canvas).opacity);if(running)requestAnimationFrame(tick);};
        requestAnimationFrame(tick);
        const space=document.querySelector('[data-destination="space"]');
        if(!space)return {checked:false,reason:'space navigation missing'};
        space.click();await sleep(1100);running=false;
        const sorted=frames.slice().sort((a,b)=>a-b),style=getComputedStyle(canvas),r=canvas.getBoundingClientRect();
        return {checked:true,visible:document.visibilityState,focused:document.hasFocus(),idleFrames:idle.length,idleMaxMs:Math.max(...idle),frameSamples:frames.length,p95Ms:sorted[Math.floor(sorted.length*.95)],maxMs:Math.max(...frames),over50Ms:frames.filter(t=>t>50).length,gridWasVisible:opacity.includes('1'),finalOpacity:style.opacity,contain:style.contain,willChange:style.willChange,canvas:{width:canvas.width,height:canvas.height,rect:{x:r.x,y:r.y,width:r.width,height:r.height}}};
      })()`);
      if(process.argv.includes('--profile')){
        const {profile}=await renderer.send('Profiler.stop');
        const counts=new Map();
        for(let i=0;i<(profile.samples||[]).length;i++)counts.set(profile.samples[i],(counts.get(profile.samples[i])||0)+(profile.timeDeltas?.[i]||0));
        evidence.ui.cpuTop=profile.nodes.map(n=>({function:n.callFrame.functionName,url:n.callFrame.url,line:n.callFrame.lineNumber+1,selfMs:(counts.get(n.id)||0)/1000})).sort((a,b)=>b.selfMs-a.selfMs).slice(0,12);
        fs.writeFileSync(output.replace(/\.json$/, '.cpuprofile'),JSON.stringify(profile));
      }
      fs.writeFileSync(output,JSON.stringify(evidence,null,2));
    }
    console.log(JSON.stringify({output,sources:evidence.sources,gpu:evidence.gpu.gpu.featureStatus,devices:evidence.gpu.gpu.devices,transition:evidence.transition,ui:evidence.ui},null,2));
  }finally{browser.close();renderer.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
