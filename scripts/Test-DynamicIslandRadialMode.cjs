const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const {promisify} = require('node:util');
const {execFile} = require('node:child_process');

const modes = [
  ['order','顺序播放',false,'off'],
  ['list','列表循环',false,'all'],
  ['single','单曲循环',false,'one'],
  ['shuffle','随机播放',true,'all'],
];

if (!process.versions.electron) {
  const test = require('node:test');
  test('island mode mapping, including legacy shuffle precedence', () => {
    const code = require('esbuild').buildSync({
      entryPoints:['src/ui/RadialPlayModeButton.tsx'], bundle:true, packages:'external', platform:'node',
      format:'cjs', write:false, loader:{'.css':'empty'},
    }).outputFiles[0].text;
    const mod = {exports:{}};
    new Function('module','require',code)(mod,require);
    const {resolvePlaybackModeKey,playbackModePayload} = mod.exports;
    for (const [key,,shuffle,repeat] of modes) {
      assert.equal(resolvePlaybackModeKey(shuffle,repeat),key);
      assert.equal(resolvePlaybackModeKey(true,repeat),'shuffle');
      assert.deepEqual(playbackModePayload(key),{shuffle,repeat});
    }
  });

  test('desktop and mobile islands: real clicks, touch, keyboard, mode callbacks and arc geometry',
    {timeout:120000}, async t => {
      const dir = await fs.mkdtemp(path.join(process.cwd(),'.radial-mode-'));
      t.after(() => fs.rm(dir,{recursive:true,force:true,maxRetries:6}));
      const {createServer} = await import('vite');
      const http = require('node:http').createServer();
      const vite = await createServer({
        cacheDir:path.join(dir,'vite'), logLevel:'error',
        optimizeDeps:{entries:['scripts/fixtures/dynamic-island.html','scripts/fixtures/mobile-playback-ui.html']},
        server:{middlewareMode:true,watch:null,hmr:false},
        plugins:[{name:'island-mode-fixtures',enforce:'pre',
          resolveId(id,importer) {
            if (importer?.includes('/src/mobile/') && id==='./native') return path.resolve(__dirname,'fixtures/MobileNative.ts');
            if (id.endsWith('/ZenixIntro')) return path.resolve(__dirname,'fixtures/MobileIntro.tsx');
          },
          transform(code,id) {
            if (!id.endsWith('/DesktopNavigationUi.tsx')) return;
            // The navigation fixture omits player controls. Supply stateful callbacks
            // in memory so the real ZenixShell and hub receive the same props as App.
            return code.replace('function Fixture() {',`function Fixture() {
              const [shuffle,setShuffle]=useState(false);
              const [repeat,setRepeat]=useState('all');
            `).replace('<ZenixShell tracks=',`<ZenixShell shuffle={shuffle} repeat={repeat}
              onSetPlaybackMode={(shuffle,repeat)=>{window.modeLog.push({shuffle,repeat});setShuffle(shuffle);setRepeat(repeat)}} tracks=`);
          },
        }],
      });
      http.on('request',(req,res) => {
        if (!req.url.startsWith('/mode-test/')) return vite.middlewares(req,res);
        res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self' ws://127.0.0.1:* data: blob:; worker-src 'self' blob:");
        res.setHeader('Content-Type','text/html; charset=utf-8');
        const fixture = req.url.includes('mobile') ? 'MobilePlaybackUi' : 'DesktopNavigationUi';
        res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
          <div id="root" data-island></div>
          <script>
            localStorage.clear();window.modeLog=[];
            localStorage.setItem('zenix.ui-sounds.v1','{"enabled":false}');
            for(const key of ['desktopLayout.v1','mobileLayout.v1'])localStorage.setItem('zenix.'+key,'island');
            for(const key of ['islandTour.v1','mobileIslandTour.v2'])localStorage.setItem('zenix.'+key,'done');
          </script>
          <script type="module" src="/scripts/fixtures/${fixture}.tsx"></script>`);
      });
      await new Promise(resolve=>http.listen(0,'127.0.0.1',resolve));
      t.after(async()=>{await vite.close();http.closeAllConnections();http.close();});
      const env = {...process.env, RADIAL_DIR:dir, RADIAL_URL:'http://127.0.0.1:'+http.address().port+'/mode-test/'};
      delete env.ELECTRON_RUN_AS_NODE;
      const result = await promisify(execFile)(require('electron'),[__filename],
        {env,windowsHide:true,timeout:105000,maxBuffer:4e6}).catch(e=>{throw Error([e.message,e.stdout,e.stderr].join('\n'));});
      t.diagnostic(result.stdout);
      assert.match(result.stdout,/RADIAL_MODE_PASS/);
    });
} else {
  const {app,BrowserWindow} = require('electron');
  app.disableHardwareAcceleration();
  app.setPath('userData',process.env.RADIAL_DIR);
  app.commandLine.appendSwitch('force-device-scale-factor','1');
  app.commandLine.appendSwitch('mute-audio');
  app.on('window-all-closed',()=>{});
  const sleep = ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const errors=[];
  app.whenReady().then(async()=>{
    for (const [width,height] of [[1280,800],[320,660],[430,900],[390,844],[360,760]]) {
      const mobile=width<600;
      const win=new BrowserWindow({width,height,show:false,skipTaskbar:true,frame:false,useContentSize:true,
        webPreferences:{offscreen:true,backgroundThrottling:false,contextIsolation:true,nodeIntegration:false}});
      const web=win.webContents;
      web.on('console-message',e=>{if(e.level==='error'){errors.push(e.message); console.error(e.message);}});
      web.setWindowOpenHandler(()=>({action:'deny'}));
      const js=code=>web.executeJavaScript(code,true);
      const el=sel=>'document.querySelector('+JSON.stringify(sel)+')';
      async function wait(condition) {
        for(let i=0;i<150;i++){if(await js(condition))return;await sleep(60);}
        throw Error(width+' '+condition+' '+await js('document.body.innerText.slice(0,400)'));
      }
      async function click(selector,touch=false) {
        await wait('!!'+el(selector));
        const {x,y,hit}=await js(`(()=>{const b=${el(selector)},r=b.getBoundingClientRect(),x=Math.round(r.x+r.width/2),y=Math.round(r.y+r.height/2);
          const target=document.elementFromPoint(x,y);return {x,y,hit:b.contains(target)?'ok':target?.outerHTML.slice(0,130)};})()`);
        assert.equal(hit,'ok',width+' '+selector+' '+hit);
        if(touch){
          for(const type of ['touchStart','touchEnd']) await web.debugger.sendCommand('Input.dispatchTouchEvent',
            {type,touchPoints:type==='touchStart'?[{x,y,id:1}]:[]});
        } else {
          for(const type of ['mouseDown','mouseUp'])web.sendInputEvent({type,x,y,button:'left',clickCount:1});
        }
        await sleep(70);
      }
      async function key(keyCode,modifiers=[]){
        web.sendInputEvent({type:'keyDown',keyCode,modifiers});
        if(keyCode==='Enter')web.sendInputEvent({type:'char',keyCode:'\r'});
        web.sendInputEvent({type:'keyUp',keyCode,modifiers});
        await sleep(65);
      }
      await win.loadURL('about:blank');
      web.debugger.attach('1.3');
      const setViewport = async (w, h) => {
        win.setContentSize(w, h);
        const [aw, ah] = win.getContentSize();
        if (aw !== w || ah !== h) {
          await web.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {width: w, height: h, deviceScaleFactor: 1, mobile});
        }
      };
      await setViewport(width, height);
      const motion = value=>web.debugger.sendCommand('Emulation.setEmulatedMedia',
        {features:[{name:'prefers-reduced-motion',value}]});
      await motion('no-preference');
      await win.loadURL(process.env.RADIAL_URL+(mobile?'mobile':'desktop'));
      const hub=mobile?'#mobile-island-hub':'#island-hub';
      const expand=mobile?'.m-island-trigger':'.island-title';
      const trigger=mobile?'.m-island-sub-actions > :nth-child(4).radial-mode-trigger':'.island-now .island-actions > :last-child.radial-mode-trigger';
      const menu='.radial-mode-menu[data-phase=open]';
      const option=id=>menu+' [data-mode='+id+']';
      const closed=()=>wait('!'+el('.radial-mode-layer'));
      const open=async(touch=false)=>{
        await click(trigger,touch); await wait('!!'+el(menu)); await sleep(320);
      };
      await wait('!!'+el(expand)); await sleep(380);
      if(width===390)await js(`(()=>{
        const {personal,playback}=window.fixture.state;
        const history=playback.queue.slice(0,4).map((track,i)=>({id:'recent-'+i,track,playedAt:i+1}));
        window.fixture.setSnapshot({personal:{...personal,history}});
      })()`);
      await click(expand);await wait('!!'+el(trigger));await sleep(520);
      if(width===390)assert.ok(await js("!!document.querySelector('.m-island-recent-chip')"));
      assert.equal(await js(el(trigger)+'.dataset.mode'),'list');
      assert.ok(await js('!'+el(hub+' [aria-label="进入音乐空间"]')));
      await open(mobile);
      const metrics = await js(`(()=>{
        const rect=el=>{const r=el.getBoundingClientRect();return [r.x,r.y,r.width,r.height]};
        const buttons=[...${el(menu)}.querySelectorAll('button')];
        return {viewport:[innerWidth,innerHeight],trigger:rect(${el(trigger)}),
          blocked:[...document.querySelectorAll('${hub} [role=tabpanel] button, ${hub} [role=tabpanel] input')].map(rect),
          checked:buttons.filter(b=>b.ariaChecked==='true').map(b=>b.dataset.mode),
          items:buttons.map(b=>{
            const [x,y,w,h]=rect(b),label=b.querySelector('span'),s=getComputedStyle(label);
            return {rect:[x,y,w,h],hit:b.contains(document.elementFromPoint(x+w/2,y+h/2)),
              animation:s.animationName,label:b.ariaLabel,clip:label.scrollWidth>label.clientWidth||label.scrollHeight>label.clientHeight};
          })};
      })()`);
      console.log(width,JSON.stringify({...metrics,blocked:undefined}));
      if (process.env.RADIAL_CAPTURE) console.log('SHOT '+width+' '+(await web.capturePage()).toJPEG(88).toString('base64'));
      assert.deepEqual(metrics.viewport,[width,height]);
      assert.deepEqual(metrics.checked,['list']);
      assert.deepEqual(metrics.items.map(item=>item.label),modes.map(m=>m[1]));
      if(mobile)assert.ok(metrics.trigger.slice(2).every(v=>v>=43.99));
      assert.ok(metrics.items.every(item=>item.animation==='radial-arrive'));
      let minDistance=Infinity;
      for(const [i,{rect:[x,y,w,h],hit,clip}] of metrics.items.entries()){
        assert.ok(hit&&!clip&&w>=40&&h>=40&&x>=8&&y>=8&&x+w<=width-8&&y+h<=height-8,'hit, text and safe bounds');
        for(const [l,t,a,b] of metrics.blocked) {
          assert.ok(x+w<=l||l+a<=x||y+h<=t||t+b<=y,'underlying action '+JSON.stringify({width,x,y,l,t,a,b}));
        }
        for(const [l,t,a,b] of [metrics.trigger,...metrics.items.slice(0,i).map(item=>item.rect)]){
          const distance=Math.hypot(x+w/2-l-a/2,y+h/2-t-b/2);
          minDistance=Math.min(minDistance,distance);
          assert.ok(distance>=46&&(x+w<=l||l+a<=x||y+h<=t||t+b<=y),'no overlap');
        }
      }
      console.log(width,'minimum distance',minDistance.toFixed(2));
      await key('Escape');await closed();
      assert.ok(await js('document.activeElement==='+el(trigger)),'Escape restores mode trigger');
      await click(trigger);await click(trigger);await closed();
      for (const reverse of [false,true]) {
        await open();
        await key('Tab',reverse?['shift']:[]);
        await closed();
        assert.ok(await js(el(hub)+'.contains(document.activeElement) && document.activeElement!=='+el(trigger)), 'Tab advances inside the island');
      }
      await open();
      await js(el(trigger)+'.style.translate="14px 5px"');
      await sleep(120);
      assert.ok(await js('(()=>{const a='+el(trigger)+'.getBoundingClientRect(),p='+el(menu)+'.getBoundingClientRect();return Math.abs(a.x+a.width/2-p.x)<1 && Math.abs(a.y+a.height/2-p.y)<1})()'));
      await js(el(trigger)+'.style.removeProperty("translate")');
      await key('Escape');await closed();
      await open();await click(hub+' [role=tab]');await closed();
      await open();await js("window.dispatchEvent(new Event('scroll'));true");await closed();
      await open();await setViewport(width,height+10);await closed();
      await setViewport(width,height);await sleep(220);

      // Navigate through every change, checking the actual host calls and displayed snapshot.
      const log=[];

      for(const [id,,shuffle,repeat] of [modes[2],modes[3],modes[1],modes[0]]){
        if(id==='single'){
          await js(el(trigger)+'.focus()');await key('Enter');await wait('!!'+el(menu));
          await key('Right');
          assert.equal(await js('document.activeElement.dataset.mode'),id);
          await key('Enter');
        }else{
          await open(mobile);await click(option(id),mobile);
        }
        await closed();
        await wait(el(trigger)+'.dataset.mode==='+JSON.stringify(id));
        if(mobile){
          log.push({shuffle,repeat});
          assert.deepEqual(await js("window.fixture.calls.filter(c=>c.action==='mode').map(c=>c.payload)"),log);
        } else {
          log.push({shuffle,repeat});
          assert.deepEqual(await js('window.modeLog'),log);
        }

      }
      await motion('reduce');
      await click(trigger);
      assert.ok(await js(`[...${el(menu)}.querySelectorAll('button')].every(b=>getComputedStyle(b.querySelector('span')).animationName==='none')`));
      assert.ok(await js(el(option('order'))+".ariaChecked==='true'"));
      await click(hub+' [role=tab]:nth-child(2)');await closed();
      await wait(el(hub)+".innerText.includes('音乐空间')");
      await click(hub+' [role=tab]:first-child');await sleep(220);
      await click(trigger);await key('Escape');await closed();
      assert.ok(await js('!!'+el(trigger)));
      await key('Escape'); await wait('!!'+el(expand));
      console.log(width,'modes',JSON.stringify(log),'dismissal, focus, keyboard and reduced motion OK');
      win.destroy();
    }
    assert.deepEqual(errors,[]);
    console.log('RADIAL_MODE_PASS');
    app.exit(0);
  }).catch(error=>{console.error(error.stack);app.exit(1);});
}
