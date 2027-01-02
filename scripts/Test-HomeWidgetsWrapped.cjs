const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs/promises');
const {promisify}=require('node:util');
const {execFile}=require('node:child_process');
const {ListeningStore}=require('../electron/runtime/listening-store.cjs');

if(!process.versions.electron){
  const test=require('node:test');
  const mathCode=require('esbuild').buildSync({entryPoints:['src/features/homeWidgets/card3dMath.ts'],write:false,bundle:true,platform:'node',format:'cjs'}).outputFiles[0].text;
  const mathModule={exports:{}};
  new Function('module',mathCode)(mathModule);
  const {IDENTITY_QUAT:I,BACK_QUAT:B,cardDragSensitivity,rotateByScreenDelta:rotate,frontNormal,
    isBackFacing,isNeutralQuat,normalizeQuat,fromAxisAngle,quatToMatrix3d,slerpQuat,
    stepAngularInertia:step,computeCardOpticalVars:optics}=mathModule.exports;
  const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,a+' != '+b);
  test('360° screen-space quaternion arcs, matrix normals, singularities and optics',()=>{
    for(const [x,y] of [[1,0],[0,-1],[.6,.8]]){
      let q=I;
      for(let i=1;i<=360;i++){
        q=rotate(q,x,y,Math.PI/180);
        near(Math.hypot(...q),1);
        const n=frontNormal(q),m=quatToMatrix3d(q).slice(9,-1).split(',').map(Number);
        [n.x,n.y,n.z].forEach((v,j)=>near(m[j+8],v));
        near(n.z,Math.cos(i*Math.PI/180));
        if(i===90){near(n.x,x);near(n.y,y);near(optics(q).edgeShade,1);near(optics(q).vx,0);near(optics(q).vy,0);}
        if(i===180)assert.ok(isBackFacing(q));
        const {mx,my,bmx,bmy}=optics(q);
        assert.ok([mx,my,bmx,bmy].every(v=>v>=0&&v<=100));
      }
      assert.ok(isNeutralQuat(q)&&!isBackFacing(q));
    }
    near(frontNormal(rotate(B,0,1,Math.PI/2)).y,-1);
    near(frontNormal(rotate(rotate(I,1,0,Math.PI/2),1,0,Math.PI/2)).z,-1);
    near(cardDragSensitivity(180,120)*120,1.45*Math.PI);
    near(cardDragSensitivity(0,0)*112,1.45*Math.PI);
    assert.deepEqual(normalizeQuat([0,0,0,0]),I);
    assert.deepEqual(fromAxisAngle(0,0,0,1),I);
    assert.deepEqual(rotate(B,0,0,1),B);
  });
  test('SLERP follows shortest arc and inertia converges independently of frame rate',()=>{
    near(frontNormal(slerpQuat(I,B,.5)).x,1);
    near(frontNormal(slerpQuat(I,B,2)).z,-1);
    assert.ok(isNeutralQuat(slerpQuat(I,[0,0,0,-1],.5)));
    const sensitivity=cardDragSensitivity(160,240);
    const coast=dt=>{
      let s={q:I,velX:1,velY:-.4,active:true};
      for(let i=0;s.active&&i<300;i++){
        const next=step(s.q,s.velX,s.velY,dt,sensitivity);
        assert.ok(Math.abs(next.velX)<Math.abs(s.velX));
        s=next;
      }
      assert.ok(!s.active&&s.velX===0&&s.velY===0);
      return s.q;
    };
    const fast=coast(8),slow=coast(33);
    fast.forEach((v,i)=>near(v,slow[i]));
    assert.deepEqual(step(B,0,0,10,sensitivity).q,B);
    near(step(I,1,1,-5,sensitivity).velY,1);
  });
  async function folder(t){
    const dir=await fs.mkdtemp(path.join(process.cwd(),'.home-widgets-'));
    t.after(()=>fs.rm(dir,{recursive:true,force:true,maxRetries:6}));
    return dir;
  }
  test('legacy JSON, local buckets, sparse dates, streaks and range boundaries',async t=>{
    const dir=await folder(t),store=new ListeningStore(dir);
    const day={date:'2026-12-04',seconds:12,plays:1,tracks:{old:{seconds:12,plays:1}}};
    await fs.writeFile(store.file,JSON.stringify({startedAt:1,days:{[day.date]:day},tracks:{old:{title:'old',artist:'A'}}}));
    await store.load();
    const first=await store.query(day.date,day.date);
    assert.equal(first.peakHour,null);assert.deepEqual(first.hours,Array(24).fill(0));
    assert.equal(first.topTracks[0].title,'old');
    for(const [d,h,s] of [[5,3,15],[5,3,19],[6,11,8],[8,22,10],[9,22,9]])
      await store.record({title:'new',artist:'B'},s,1,new Date(2026,11,d,h).getTime());
    const next=new ListeningStore(dir);await next.load();
    const all=await next.query(day.date,'2026-12-09');
    assert.equal(all.hours.length,24);assert.equal(all.hours[3],34);assert.equal(all.hours[22],19);
    assert.equal(all.peakHour,3);assert.equal(all.weekdaySeconds,31);assert.equal(all.weekendSeconds,42);
    assert.equal(all.longestStreak,3);assert.equal(all.currentStreak,2);
    assert.deepEqual(all.peakDay,{date:'2026-12-05',seconds:34,plays:2});
    assert.deepEqual(next.data.days[day.date],day);
    assert.equal((await next.query('2026-12-07','2026-12-07')).peakDay,null);
  });
  test('real listening, history estimates, six listening archetypes, goals and time bands',()=>{
    const code=require('esbuild').buildSync({entryPoints:['src/features/homeWidgets/habitsAnalytics.ts'],write:false,bundle:true,platform:'node',format:'cjs'}).outputFiles[0].text;
    const m={exports:{}};new Function('module',code)(m);
    const {analyzeHabits,periodRange}=m.exports;
    const now=new Date(2026,11,9,7);
    const songs=Array.from({length:6},(_,i)=>({title:'track'+i,artist:'artist'+i,plays:1,seconds:600,duration:180}));
    const props={personal:{liked:songs,history:[{playedAt:+now,track:songs[1]}],favorites:[],playlists:[]}};
    const stats={...periodRange('month',now),seconds:3700,plays:6,uniqueTracks:6,topTracks:songs,topArtists:[],activeDays:2,
      days:[{date:'2026-12-08',seconds:100},{date:'2026-12-09',seconds:3600}]};
    const analyze=patch=>analyzeHabits({...stats,...patch},props,60,'month',now);
    const hours=(...list)=>Array.from({length:24},(_,i)=>list.includes(i)?60:0);
    const actual=analyze({hours:hours(5,8,9,17,18,22,23,4)});
    assert.deepEqual(actual.shares,[.25,.25,.25,.25]);assert.equal(actual.progress,1);assert.equal(actual.goalRate,.5);
    assert.equal(actual.estimated,false);assert.equal(actual.current,2);assert.equal(actual.persona,'explorer');
    assert.equal(analyze({hours:hours(0)}).persona,'night');assert.equal(analyze({hours:hours(6)}).persona,'dawn');
    assert.equal(analyze({weekendSeconds:3600,weekdaySeconds:100}).persona,'weekend');
    assert.equal(analyze({uniqueTracks:2}).persona,'steady');
    assert.equal(analyze({topTracks:[{...songs[0],plays:4}]}).persona,'repeat');
    const preview=analyze({seconds:0});assert.equal(preview.hours[7],180);assert.match(preview.note,/推算/);
    assert.equal(preview.tracks[0].track.title,'track1');
    assert.equal(periodRange('year',now).from,'2026-01-01');
  });
  test('offscreen Electron, real desktop and mobile shells, clicks and stories',{timeout:300000},async t=>{
    const dir=await folder(t);
    const env=await require('./fixtures/homeReviewServer.cjs')(t,dir,true);
    const result=await promisify(execFile)(require('electron'),[__filename],{windowsHide:true,env,timeout:270000,maxBuffer:5e6})
      .catch(e=>{throw Error(e.stdout+'\n'+e.stderr);});
    t.diagnostic(result.stdout);assert.match(result.stdout,/HOME_WIDGETS_PASS/);
  });
}else{
  const {app,BrowserWindow}=require('electron');
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('force-device-scale-factor','1');
  app.commandLine.appendSwitch('mute-audio');
  app.setPath('userData',process.env.HOME_TEST_DIR);
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  const errors=[];
  app.whenReady().then(async()=>{
    for(const [width,height,mode='island'] of [[1280,800],[390,844],[320,660],[360,760],[430,900],[1280,800,'classic'],[320,660,'classic'],[390,844,'classic'],[360,760,'classic'],[430,900,'classic']]){
      const mobile=width<600;
      const win=new BrowserWindow({width,height,show:false,skipTaskbar:true,frame:false,useContentSize:true,webPreferences:{offscreen:true,backgroundThrottling:false,contextIsolation:true,nodeIntegration:false}});
      const web=win.webContents;
      web.setWindowOpenHandler(()=>({action:'deny'}));
      web.session.on('will-download',event=>event.preventDefault());
      web.on('console-message',message=>{if(message.level==='error'){errors.push(message.message);console.error(message.message);}});
      const js=code=>web.executeJavaScript(code,true);
      const wait=async condition=>{
        for(let i=0;i<160;i++){if(await js(condition))return;await sleep(65);}
        throw Error(condition+' '+await js('document.body.innerText.slice(0,350)'));
      };
      async function click(selector){
        const sel=JSON.stringify(selector);
        await wait('!!document.querySelector('+sel+')');
        // In the horizontal snapping grid scroll the whole tile into view before
        // targeting its quick button. Scrolling only that button can snap back.
        await js(`(()=>{
          const el=document.querySelector(${sel});
          const tile=el.closest('.hw-grid>.hw-shortcut,.hw-grid>.hw-share');
          (tile||el).scrollIntoView({block:'nearest',inline:tile?'center':'nearest',behavior:'instant'});
        })()`);
        await sleep(70);
        const {x,y,hit}=await js(`(()=>{const el=document.querySelector(${sel}),r=el.getBoundingClientRect(),x=Math.round(r.x+r.width/2),y=Math.round(r.y+r.height/2);return {x,y,hit:el.contains(document.elementFromPoint(x,y))}})()`);
        assert.ok(hit,selector+' at '+x+','+y+' blocked by '+await js('document.elementFromPoint('+x+','+y+')?.outerHTML.slice(0,150)'));
        for(const type of ['mouseDown','mouseUp'])web.sendInputEvent({type,x,y,button:'left',clickCount:1});
        await sleep(75);
      }
      async function exerciseTools() {
        const widgets=['sleep-timer','desktop-widget','playlist-share'];
        const titles=['睡眠定时','桌面音乐组件','歌单分享与迁移','听歌统计与回忆'];
        const pin='.zenix-tools .tool-pin';
        const config='.hw-toolbar [aria-label="插件配置"]';
        const closeConfig='.hw-config [aria-label="关闭配置"]';
        const prefKey='zenix.homeWidgets.v1';
        const scrollLeft=await js("document.querySelector('.hw-grid').scrollLeft");
        const before=await js("localStorage.getItem('zenix.homeWidgets.v1')");
        const card=id=>'[data-widget="'+id+'"]';
        const countPoll=()=>js("window.calls.filter(x=>x.operation==='timerState').length");
        await js(`(()=>{
          window.calls=[];
          let until=0;
          const invoke=async args=>{
            const {operation,minutes}=args;
            window.calls.push(args);
            if(operation==='timerSet')until=Date.now()+minutes*60000;
            if(operation==='timerCancel')until=0;
            if(operation.startsWith('timer'))return {endsAt:until};
            if(operation==='lanStatus')return {listening:false,addresses:[]};
            if(operation==='stats')return {...args,seconds:0,plays:0,uniqueTracks:0,activeDays:0,hours:[],days:[],topTracks:[],topArtists:[]};
            return true;
          };
          if(${mobile}){
            window.featureCall=invoke;
          }else{
            const previous=window.yzqxy.companion.invoke;
            window.restoreCompanion=()=>window.yzqxy.companion.invoke=previous;
            window.yzqxy.companion.invoke=args=>/^(timer|widget|lanStatus)/.test(args.operation)?invoke(args):previous(args);
          }
          window.visibility=hidden=>{
            Object.defineProperty(document,'hidden',{configurable:true,value:hidden});
            document.dispatchEvent(new Event('visibilitychange'));
          };
          window.visibility(false);
        })()`);
        async function capture(name){
          if(process.env.HW_TOOLS_CAPTURE && (width===320||!mobile)){
            const path=require('node:path');
            require('node:fs').writeFileSync(path.join(process.env.HW_TOOLS_CAPTURE,width+'-'+mode+'-'+name+'.png'),(await web.capturePage()).toPNG());
          }
        }
        async function panel(index,toggle) {
          await wait('!!document.querySelector(".tool-focused")');
          const info=await js(`(()=>{
            const el=document.querySelector('.zenix-tools'),h=el.querySelector('header'),r=h.getBoundingClientRect();
            return {title:h.querySelector('strong').innerText,nav:!!el.querySelector('nav'),
              focus:el.contains(document.activeElement),
              fits:[...h.children].every(c=>{const b=c.getBoundingClientRect();return b.left>=r.left-1&&b.right<=r.right+1&&b.bottom<=r.bottom+1&&b.right<=innerWidth})};
          })()`);
          assert.deepEqual(info,{title:titles[index],nav:false,focus:true,fits:true});
          if(toggle){
            const id=widgets[index]||'wrapped';
            for(const enabled of [false,true]){
              await click(pin);
              assert.equal(await js(`document.querySelector('.tool-pin').innerText.trim()`),enabled?'已在首页插件':'添加到首页插件');
              assert.equal(await js(`JSON.parse(localStorage.getItem('${prefKey}')).enabled['${id}']`),enabled);
              assert.equal(await js(`!!document.querySelector('${card(id)}')`),enabled);
            }
            if(index===1)await capture('widget-panel');
          }
          await click('.zenix-tools [aria-label="关闭音乐工具"]');
          await wait('!document.querySelector(".zenix-tools")');
        }
        async function geometry(layout){
          const result=await js(`[...document.querySelectorAll('.hw-host :is(.hw-shortcut,.hw-share)')].map(el=>{
            const style=getComputedStyle(el), r=el.getBoundingClientRect();
            const overflow=Math.max(0,...Array.from(el.querySelectorAll('*'),c=>{
              const b=c.getBoundingClientRect();
              return Math.max(b.bottom-r.bottom,b.right-r.right,r.left-b.left,r.top-b.top);
            }));
            const overlap=[...document.querySelectorAll('.hw-host [data-widget]')].some(other=>{
              if(other===el)return false;
              const b=other.getBoundingClientRect();
              return b.top<r.bottom-1&&b.bottom>r.top+1&&b.left<r.right-1&&b.right>r.left+1;
            });
            return {id:el.dataset.widget,size:Math.round(r.width),overflow,overlap,
              glass:el.matches('.hw-glass')&&style.backgroundImage.includes('gradient')&&style.backgroundColor==='rgba(0, 0, 0, 0)'&&style.borderRadius==='22px',
              nested:!!el.querySelector('button button'),square:Math.abs(r.height-r.width)<2};
          })`);
          assert.deepEqual(result.map(x=>x.id),widgets);
          assert.ok(result.every(v=>v.glass&&v.square&&v.overflow<=2&&!v.overlap&&!v.nested),JSON.stringify(result));
          console.log('TOOLS',width,mode,layout,result.map(x=>x.size).join('/'),'overflow',Math.max(...result.map(x=>x.overflow)));
        }
        await click(config);
        assert.equal(await countPoll(),0);
        for(const id of widgets)await click('.hw-config [data-cfg-widget="'+id+'"] input');
        await click(closeConfig);
        await wait('window.calls.some(c=>c.operation==="timerState")');
        assert.match(await js("document.querySelector('.hw-share').innerText"),/\d+ 个歌单/);
        await geometry('grid');
        if(width===320||!mobile){
          await js("window.previousTheme=document.documentElement.getAttribute('data-theme');document.documentElement.dataset.theme='light'");
          await geometry('light');
          await js("if(window.previousTheme===null)document.documentElement.removeAttribute('data-theme');else document.documentElement.dataset.theme=window.previousTheme");
        }
        const quick=card('sleep-timer')+' .hw-tool-actions button';
        for(const minutes of [15,30]){
          await click(quick+'[aria-label="'+minutes+' 分钟"]');
          assert.ok(await js(`window.calls.some(c=>c.operation==='timerSet'&&c.minutes===${minutes})`));
          assert.match(await js("document.querySelector('.hw-shortcut .hw-tool-value').innerText"),/^\d\d:\d\d$/);
          await click(quick);
          await wait("document.querySelector('.hw-shortcut .hw-tool-value').innerText==='未开启'");
        }
        await click(card('desktop-widget')+' .hw-tool-actions button');
        assert.ok(await js(`window.calls.some(c=>c.operation==='${mobile?'widgetPin':'widgetOpen'}'&&c.size==='3x3')`));
        await capture('grid');
        const testPanels=async toggle=>{
          for(const [i,id] of widgets.entries()){
            await click(card(id)+(i===2?'':' .hw-tool-open'));
            await panel(i,toggle);
          }
        };
        await testPanels(true);
        await click(config);
        await click('.hw-config [data-action="open-stats"]');
        await panel(3,true);
        if(mode==='island'){
          await click(config);
          await click('.hw-config [data-layout-mode="free"]');
          await click(closeConfig);
          await wait('document.querySelectorAll(".hw-free-item").length===7');
          await geometry('free');
          await js("document.querySelector('.hw-share').scrollIntoView({block:'end',behavior:'instant'})");
          await sleep(90);
          await capture('free');
          await testPanels(false);
          if(width===320||!mobile){
            // Exercise both size limits in a real persisted free layout.
            await js(`(()=>{
              const key='zenix.homeWidgets.v1', prefs=JSON.parse(localStorage.getItem(key));
              window.originalLayout=JSON.stringify(prefs);
              for(const id in prefs.enabled)prefs.enabled[id]=${JSON.stringify(widgets)}.includes(id);
              const positions=prefs.placements[${mobile?"'mobile'":"'desktop'"}];
              window.setToolSize=size=>{
                ${JSON.stringify(widgets)}.forEach((id,i)=>positions[id]={x:${mobile?'100*(i%2)':'50*i'},y:${mobile?'100*Math.floor(i/2)':'50'},size,z:i+1});
                localStorage.setItem(key,JSON.stringify(prefs));
                window.dispatchEvent(new Event(key));
              };
            })()`);
            for(const size of (mobile?[112]:[112,260])){
              await js('window.setToolSize('+size+')');
              await wait('document.querySelector(".hw-share").offsetWidth==='+size);
              await geometry('size-'+size);
            }
            await js("localStorage.setItem('zenix.homeWidgets.v1',window.originalLayout);window.dispatchEvent(new Event('zenix.homeWidgets.v1'))");
            await wait('document.querySelectorAll(".hw-free-item").length===7');
            await js("window.visibility(true)");
            const hidden=await countPoll();
            await sleep(1120);
            assert.equal(await countPoll(),hidden);
            await js('window.visibility(false)');
            await wait("window.calls.filter(x=>x.operation==='timerState').length>"+hidden);
          }
        }
        await js(`(()=>{
          const old=${JSON.stringify(before)};
          if(old===null)localStorage.removeItem('${prefKey}');else localStorage.setItem('${prefKey}',old);
          window.dispatchEvent(new Event('${prefKey}'));
          delete document.hidden;
        })()`);
        await wait('document.querySelectorAll(".hw-grid>[data-widget]").length===4');
        // Restore the classic mobile carousel as well as the saved preferences.
        await js(`document.querySelector('.hw-grid').scrollTo({left:${scrollLeft},behavior:'instant'})`);
        const stopped=await countPoll();
        await sleep(1100);
        assert.equal(await countPoll(),stopped);
        await js('delete window.featureCall;void window.restoreCompanion?.()');
      }
      async function drag(x1,y1,x2,y2,steps=10){
        web.sendInputEvent({type:'mouseMove',x:Math.round(x1),y:Math.round(y1)});
        await sleep(30);
        web.sendInputEvent({type:'mouseDown',x:Math.round(x1),y:Math.round(y1),button:'left',clickCount:1});
        await sleep(40);
        for(let i=1;i<=steps;i++){
          const mx=Math.round(x1+(x2-x1)*(i/steps)),my=Math.round(y1+(y2-y1)*(i/steps));
          web.sendInputEvent({type:'mouseMove',x:mx,y:my,modifiers:['leftButtonDown']});
          await sleep(18);
        }
        web.sendInputEvent({type:'mouseUp',x:Math.round(x2),y:Math.round(y2),button:'left',clickCount:1});
        await sleep(110);
      }
      // CSS pixels recorded from the pre-rotation fixture in these exact viewports.
      const baseline={
        grid:mode==='classic'?{1280:166.390625,430:162,390:162,360:159,320:139}:{1280:166.390625,430:162,390:162,360:162,320:120},
        story:{1280:312,390:286.953125,320:224.390625},
        workshop:{1280:319.65625,390:206.4375,320:147.8125},
        free:{1280:192,390:192,320:176},
      };
      async function exerciseCard(context){
        const selector='.pc-card[data-context='+context+']',card='document.querySelector("'+selector+'")';
        const state=()=>js(`(()=>{
          const c=${card},r=c.getBoundingClientRect(),turn=c.querySelector('.pc-turn');
          const m=new DOMMatrix(getComputedStyle(turn).transform),back=c.dataset.flipped==='true';
          const tools=[...c.querySelectorAll('.pc-tools button:not([hidden])')];
          return {x:r.x,y:r.y,w:r.width,h:r.height,back,nz:m.m33,transform:turn.style.transform,
            aria:c.querySelector('.pc-front').ariaHidden===String(back)&&c.querySelector('.pc-reverse').ariaHidden===String(!back),
            inside:tools.every(b=>{const a=b.getBoundingClientRect();return a.left>=r.left&&a.right<=r.right&&a.bottom<=r.bottom&&a.top>=r.top&&b.contains(document.elementFromPoint(a.x+a.width/2,a.y+a.height/2))}),
            isolated:[...c.querySelectorAll('.pc-scene,.pc-scene *')].every(n=>getComputedStyle(n).pointerEvents==='none'),
            contained:[...turn.children].every(face=>{
              const a=face.getBoundingClientRect();
              return a.left>=r.left-.1&&a.top>=r.top-.1&&a.right<=r.right+.1&&a.bottom<=r.bottom+.1;
            }),
            outside:[r.left-2,r.right+2].every(x=>!c.contains(document.elementFromPoint(x,r.y+r.height/2))),
            touch:getComputedStyle(c).touchAction,edges:c.querySelectorAll('.pc-edge').length,
            overflow:document.documentElement.scrollWidth-innerWidth,
            label:document.querySelector('[data-action=flip-card]')?.innerText};
        })()`);
        const start=await state(),size=baseline[context][width];
        const ratio=context==='grid'||context==='story'?1:1.5;
        function check(s){
          assert.ok(Math.abs(s.w-size)<.1&&Math.abs(s.h-size*ratio)<.1&&s.x===start.x&&s.y===start.y&&s.overflow<=0,JSON.stringify(s));
          assert.ok(s.contained&&s.aria&&s.isolated&&s.inside&&s.outside&&s.touch==='none'&&s.edges===6,JSON.stringify(s));
          assert.ok(s.transform.startsWith('matrix3d(')&&Number.isFinite(s.nz));
          if(context==='workshop')assert.equal(s.label,s.back?'看正面':'看背面');
        }
        check(start);
        if(mode==='classic')return;
        if(process.env.PRISM_CAPTURE&&width===320){
          const img=await web.capturePage();
          console.log('PRISM_SHOT '+(600+Object.keys(baseline).indexOf(context))+' '+img.toJPEG(88).toString('base64'));
        }
        const x=Math.round(start.x+size*.12),y=Math.round(start.y+start.h/2),out=Math.ceil(start.x+size)+3;
        const mouse=async(type,px,py=y,clickCount=1)=>{
          web.sendInputEvent({type,x:Math.round(px),y:Math.round(py),button:'left',clickCount,
            modifiers:type==='mouseMove'?['leftButtonDown']:[]});
          await sleep(45);
        };
        const capture=async angle=>{
          if(!process.env.PRISM_CAPTURE||context!=='workshop'||mobile)return;
          await sleep(130);
          const image=await web.capturePage({x:Math.floor(start.x)-28,y:Math.floor(start.y)-50,
            width:Math.ceil(size)+56,height:Math.ceil(start.h)+100});
          console.log('PRISM_SHOT '+angle+' '+image.toJPEG(96).toString('base64'));
        };
        await capture(0);
        await mouse('mouseDown',out);
        await mouse('mouseMove',out,y+16);
        // End a free-canvas drag over the card, so an adjacent widget does not receive a click.
        await mouse('mouseUp',context==='free'?x:out,y+16);
        assert.equal((await state()).transform,start.transform);
        const touch=mobile&&context==='grid';
        const input=async(type,px,py=y)=>{
          if(!touch)return mouse({Start:'mouseDown',Move:'mouseMove',End:'mouseUp'}[type],px,py);
          await web.debugger.sendCommand('Input.dispatchTouchEvent',{type:'touch'+type,
            touchPoints:type==='End'?[]:[{x:px,y:py,id:7}]});
          await sleep(48);
        };
        const half=Math.round(size/1.45);
        const normals=[start.nz];
        for(let pass=0;pass<2;pass++){
          await input('Start',x);
          await sleep(55);
          if(!pass&&context==='workshop'&&!mobile){
            // Keep the real mouse captured, sample precise intermediate angles.
            for(const angle of [45,90]){
              await mouse('mouseMove',x+size*angle/261);
              await sleep(70);
              const sample=await state();
              check(sample);
              assert.ok(Math.abs(sample.nz-Math.cos(angle*Math.PI/180))<.012,JSON.stringify(sample));
              console.log('Prism angle',angle,'normal',sample.nz);
              await capture(angle);
            }
          }
          await input('Move',x+half);
          await sleep(135); // hold at this angle to remove fling velocity
          await input('End',x+half);
          const s=await state();
          check(s);
          assert.ok(s.back===!pass&&(pass?s.nz>.995:s.nz<-.995),context+' '+JSON.stringify(s));
          normals.push(s.nz);
          if(!pass)await capture(180);
          if(!pass&&context==='workshop'&&!mobile){
            await js(`window.saved=null;window.saveBridge=window.yzqxy.companion.invoke;
              window.yzqxy.companion.invoke=async a=>{if(a.operation==='saveImage')window.prismBack=a.base64;return window.saveBridge(a)};true`);
            await click('[data-action=export-card]');await wait('!!window.prismBack');
            await js('window.yzqxy.companion.invoke=window.saveBridge;true');
          }
        }
        assert.equal(await js('!!document.querySelector(".hw-story")'),context==='story');
        await input('Start',x);
        await sleep(55);
        await input('Move',out);
        await wait(card+'.dataset.dragging==="true"&&'+card+'.dataset.flipped==="true"');
        const edge=await state();
        await input('Move',out+2,y+25);
        await sleep(100);
        assert.equal((await state()).transform,edge.transform,'outside motion');
        await input('End',out+2,y+25);
        assert.ok(edge.back&&edge.nz>-.95,JSON.stringify(edge));
        check(edge);
        const reset=selector+' [aria-label="重置视角"]';
        if(context==='story'){
          for(const count of [1,2]){
            await mouse('mouseDown',x,y,count);await mouse('mouseUp',x,y,count);
          }
        }else{
          await js(`document.querySelector('${reset}').focus()`);
          assert.ok(await js(`document.activeElement===document.querySelector('${reset}')`));
          await click(reset);
        }
        await sleep(500);
        const end=await state();
        check(end);assert.equal(end.transform,start.transform,'reset '+context);
        console.log('Prism',width,context,touch?'touch':'mouse',start.w,start.h,'nz',normals.join('/'),'outside frozen, reset OK');
        if(context==='workshop'&&!mobile){
          // Two activations within the 420ms interpolation must cancel cleanly.
          await js("document.querySelector('[data-action=flip-card]').click()");
          await sleep(32);
          await js("document.querySelector('[data-action=flip-card]').click()");
          await sleep(490);
          // Offscreen rendering may deliver the last frame late under CPU load.
          // Require the exact initial matrix, including after a double flip.
          for(let frame=0;frame<12&&(await state()).transform!==start.transform;frame++)await sleep(32);
          assert.equal((await state()).transform,start.transform);
          await js(`window.yzqxy.companion.invoke=async a=>{if(a.operation==='saveImage')window.exported=a.base64;return window.saveBridge(a)};true`);
          await click('[data-action=export-card]');await wait('!!window.exported');
          assert.ok(await js('window.exported!==window.prismBack'));
          await js('window.exported=null');
          await click('[data-action=flip-card]');await sleep(480);
          await click('[data-action=export-card]');await wait('!!window.exported');
          assert.ok(await js('window.exported===window.prismBack'),'drag and button export identical reverse PNG');
          await js('window.yzqxy.companion.invoke=window.saveBridge;window.saved=null');
          await click('.pw-actions [data-variant=ghost]');await sleep(500);
          assert.equal((await state()).transform,start.transform);
          console.log('PNG reverse matched, front distinct, workshop reset OK');
        }
        if(context==='grid'||context==='free'){
          if(!mobile&&context==='grid'){
            // Release a diagonal flick without a hold; the matrix must coast and settle.
            await mouse('mouseDown',x,y);
            const px=x+58,py=y+38;
            web.sendInputEvent({type:'mouseMove',x:px,y:py,modifiers:['leftButtonDown']});
            await mouse('mouseUp',px,py);
            const fling=await state();
            await sleep(160);
            const coasting=await state();
            assert.notEqual(coasting.transform,fling.transform);
            check(coasting);
            await sleep(880);
            const stopped=await state();
            await sleep(100);
            assert.equal((await state()).transform,stopped.transform);
            console.log('Inertia diagonal nz',fling.nz,coasting.nz,stopped.nz);
            await click(reset);await sleep(480);
          }
          if(!mobile){
            await click(selector+' [aria-label="翻转闪卡"]');
            await sleep(480);
            assert.equal((await state()).nz,-1);
            await click(reset);await sleep(460);
          }
          await click(selector+' .pc-open');
          await wait('!!document.querySelector(".hw-story[open]")');
          await click('.hw-story [aria-label="关闭总结"]');
          await wait('!document.querySelector(".hw-story")');
        }
      }
      await win.loadURL('about:blank');
      web.debugger.attach('1.3');
      win.setContentSize(width,height);
      await web.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
      // The shell fixture already stubs ./native. Cover the lazy import from
      // homeWidgets at the same command boundary, leaving other calls intact.
      if(mobile){
        const url=new URL('/src/mobile/native.ts',process.env.HOME_TEST_URL).href;
        await web.debugger.sendCommand('Fetch.enable',{patterns:[{urlPattern:url}]});
        web.debugger.on('message',(_event,method,{requestId})=>{
          if(method!=='Fetch.requestPaused')return;
          const body=Buffer.from(`
            export * from '/src/mobile/native.ts?original';
            import {command as original} from '/src/mobile/native.ts?original';
            export function command(action,args){
              if(action==='features' && window.featureCall)return window.featureCall(args);
              return original(action,args);
            }
          `).toString('base64');
          void web.debugger.sendCommand('Fetch.fulfillRequest',{requestId,responseCode:200,
            responseHeaders:[{name:'Content-Type',value:'application/javascript'}],body});
        });
      }
      await win.loadURL(process.env.HOME_TEST_URL+(mobile?'mobile':'desktop')+mode);
      await wait('document.querySelectorAll(".hw-grid>[data-widget]").length===4');
      await sleep(600);
      assert.equal(win.isVisible(),false);
      const layout=await js(`(()=>{
        const rect=el=>{const r=el.getBoundingClientRect();return [r.left,r.top,r.width,r.height].map(Math.round)};
        const blocked=[...document.querySelectorAll('.zenix-dynamic-island,.zenix-island-ambient,.m-island,.m-island-ambient,.fx-shelf,.mobile-nav,.mobile-mini,.assistant-corner-character')].filter(el=>el.offsetWidth&&getComputedStyle(el).visibility!=='hidden');
        return {width:innerWidth,overflow:document.documentElement.scrollWidth-innerWidth,
          cards:[...document.querySelectorAll('.hw-grid>[data-widget]')].map(rect),
          port:rect(document.querySelector('.hw-port')),blocked:blocked.map(el=>[el.classList[0],...rect(el)])};
      })()`);
      console.log(width,mode,JSON.stringify(layout));
      const visuals=await js(`[...document.querySelectorAll('.hw-grid .hw-glass')].map(el=>{
        const style=getComputedStyle(el),r=el.getBoundingClientRect();
        return {color:style.backgroundColor,radius:style.borderTopLeftRadius,glass:style.backgroundImage.includes('gradient'),
          overflow:Math.round(Math.max(...[...el.children].map(c=>c.getBoundingClientRect().bottom-r.bottom))),
          clock:el.querySelector('.hw-clock')?.getBoundingClientRect().height};
      })`);
      for(const v of visuals)assert.ok(v.glass&&v.color==='rgba(0, 0, 0, 0)'&&v.radius==='22px'&&v.overflow<=2&&(v.clock===undefined||v.clock>40),JSON.stringify(visuals));
      if(process.env.HW_CAPTURE&&(width===320||!mobile))console.log('CAPTURE '+(await web.capturePage()).resize({width:mobile?320:800}).toJPEG(84).toString('base64'));
      assert.equal(layout.width,width);assert.ok(layout.overflow<=0);
      for(const [x,y,w,h] of layout.cards){
        assert.ok(w>100&&Math.abs(w-h)<=4,'square');
        if(mode==='classic'&&mobile&&height<=810){
          assert.ok(await js("getComputedStyle(document.querySelector('.hw-grid')).overflowX==='auto'"));
        }else assert.ok(x>=0&&x+w<=width,'in bounds');
        if(mode==='island'){
          assert.ok(y>=80&&y+h<height,'island safe band');
        }
        for(const [name,l,t,b,d] of layout.blocked)assert.ok(x+w<=l||l+b<=x||y+h<=t||t+d<=y,'overlap '+name);
      }
      assert.ok(layout.blocked.some(([name])=>name==='fx-shelf'));
      if(mode==='island'||width===320||!mobile){
        await web.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
        await exerciseTools();
        await web.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
      }
      await exerciseCard('grid');
      if(mode==='classic'||width===360||width===430){
        await web.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
        const gridFlip='.hw-grid .pc-card [aria-label="翻转闪卡"]';
        await click(gridFlip);
        assert.ok(await js("document.querySelector('.hw-grid .pc-card').dataset.flipped==='true'"));
        await click('.hw-grid .pc-card [aria-label="重置视角"]');
        assert.ok(await js("document.querySelector('.hw-grid .pc-card').dataset.flipped==='false'"));
        await click('.hw-toolbar button');await wait('!!document.querySelector(".hw-config[open]")');
        await click('.hw-config button');
        assert.ok(await js("document.activeElement.matches('.hw-toolbar button')"));
        await click('[data-widget=wrapped]');await click('.hw-story footer button');
        assert.ok(await js("!document.querySelector('.hw-mask')&&document.querySelector('.hw-story').dataset.step==='1'"));
        win.destroy();continue;
      }
      await click('.hw-toolbar button');await wait('!!document.querySelector(".hw-config[open]")');
      await click('.hw-config label:nth-of-type(4) input');
      await js(`for(const [i,v] of [[0,'90'],[2,'nebula']]){let el=document.querySelectorAll('.hw-config select')[i];el.value=v;el.dispatchEvent(new Event('change',{bubbles:true}))}`);
      await click('.hw-config button');
      assert.ok(await js(`(()=>{let p=JSON.parse(localStorage.getItem('zenix.homeWidgets.v1'));return p.goal===90&&p.theme==='nebula'&&!p.enabled['top-track']&&document.querySelector('.hw-host').dataset.themeId==='nebula'&&document.querySelector('[data-widget=habits]').innerText.includes('90')&&!document.querySelector('[data-widget=top-track]')})()`));
      assert.ok(await js(`(()=>{const el=document.querySelector('.hw-holo'),r=el.getBoundingClientRect();el.dispatchEvent(new PointerEvent('pointermove',{clientX:r.x+10,clientY:r.y+12,bubbles:true}));return parseFloat(el.style.getPropertyValue('--rx'))>0})()`));
      await click('[data-widget=wrapped]');
      const ready=i=>wait('!!document.querySelector(\'.hw-story[open][data-step="'+i+'"]\')&&!document.querySelector(".hw-mask")');
      for(const [i,part] of ['.hw-portal','h1','.hw-clock line:nth-of-type(24)','.hw-vinyl','.hw-ranks button','.hw-holo'].entries()){
        await ready(i);await sleep(110);
        const check=await js(`(()=>{let s=document.querySelector('.hw-stage');return [!!s.querySelector('${part}'),s.scrollWidth-s.clientWidth,s.scrollHeight-s.clientHeight,s.innerText.slice(0,90)]})()`);
        assert.ok(check[0]&&check[1]<=1&&check[2]<=1,width+' chapter '+i+' '+JSON.stringify(check));
        if(process.env.HW_CAPTURE&&width===320&&(i===5||i===2)){await sleep(550);console.log('CAPTURE '+(await web.capturePage()).toJPEG(85).toString('base64'));}
        if(i===3&&!mobile){
          await click('.hw-stage .hw-main');
          await wait('window.navigationFixture.plays.length===1');
        }
        if(i===4&&!mobile){
          await sleep(500);

          await click('.hw-ranks button:nth-of-type(2)');

          assert.deepEqual(await js('window.navigationFixture.plays'),['local-0','local-1']);
        }
        if(i===5){await sleep(600);await exerciseCard('story');}
        if(i<5)await click('.hw-story footer button');
      }
      if(!mobile){
        await click('.hw-finish + button');await wait('!!window.saved');
        const image=Buffer.from(await js('window.saved'),'base64');
        assert.equal(image.readUInt32BE(16),1080);assert.equal(image.readUInt32BE(20),1920);
      }
      await click('.hw-tabs button:nth-child(3)');await ready(0);
      assert.match(await js('document.querySelector(".hw-story h1").innerText'),/年度/);
      await click('.hw-tabs button:nth-child(2)');await ready(0);
      assert.match(await js('document.querySelector(".hw-story h1").innerText'),/月音乐报告/);
      await click('.hw-tabs button:last-child');
      await wait('!document.querySelector(".hw-story")');

      await click('[data-widget=holo-card] [aria-label="定制闪卡"]');
      await wait('!!document.querySelector(".pw-dialog[open]")');
      const geometry=await js(`(()=>{
        const dialog=document.querySelector('.pw-dialog'),panel=dialog.querySelector('.pw-panel');
        const card=dialog.querySelector('.pc-card').getBoundingClientRect();
        const actions=dialog.querySelector('.pw-actions').getBoundingClientRect();
        return {viewport:innerWidth,focus:dialog.contains(document.activeElement),
          overflow:Math.max(dialog.scrollWidth-dialog.clientWidth,dialog.scrollHeight-dialog.clientHeight,panel.scrollWidth-panel.clientWidth),
          card:[card.x,card.y,card.width,card.height],clear:card.bottom<=actions.top&&card.top>=dialog.querySelector('header').getBoundingClientRect().bottom&&card.left>=0&&card.right<=innerWidth,
          controls:[...dialog.querySelectorAll('.pw-actions button')].every(el=>{
            const r=el.getBoundingClientRect();
            return r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
          })};
      })()`);
      console.log('Workshop',JSON.stringify(geometry));
      assert.ok(geometry.focus&&geometry.clear&&geometry.controls&&geometry.overflow<=1&&Math.abs(geometry.card[2]*1.5-geometry.card[3])<2,JSON.stringify(geometry));
      await exerciseCard('workshop');
      if(process.env.HW_CAPTURE)console.log('WORKSHOT '+(await web.capturePage()).resize({width:mobile?width:820}).toJPEG(85).toString('base64'));
      if(!mobile){
        for(const key of ['subjectImage','bgImage']){
          await js(`(()=>{
            const canvas=document.createElement('canvas');canvas.width=960;canvas.height=900;
            const ctx=canvas.getContext('2d');ctx.fillStyle='#658aff';ctx.fillRect(240,270,400,400);
            return new Promise(resolve=>canvas.toBlob(blob=>{
              const data=new DataTransfer();data.items.add(new File([blob],'art.png',{type:'image/png'}));
              const input=document.querySelector('[data-upload=${key}]');
              input.files=data.files;input.dispatchEvent(new Event('change',{bubbles:true}));resolve(true);
            }));
          })()`);
          await wait('!!document.querySelector("[data-upload='+key+'] + button img")');
        }
      }
      for(const [group,value] of [['finish','gold'],['effect','water_ripple'],['border','cyber'],['theme','silver'],['backStyle','obsidian']])
        await click('.pw-panel [data-group='+group+'] [data-choice='+value+']');
      await click('.pw-bind input');
      await js(`(()=>{
        const el=document.querySelector('[data-caption=title]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'深夜回声与星光'.repeat(5));
        el.dispatchEvent(new Event('input',{bubbles:true}));
      })()`);
      await click('[data-action=flip-card]');
      await sleep(600);
      assert.ok(await js(`document.querySelector('.pw-display .pc-card[data-flipped=true][data-back-style=obsidian]')!==null && getComputedStyle(document.querySelector('.pw-display .pc-turn')).transform!=='none'`));
      await click('[data-action=flip-card]');
      if(!mobile){
        await js('window.saved=null');
        await click('[data-action=export-card]');await wait('!!window.saved');
        const png=Buffer.from(await js('window.saved'),'base64');
        assert.equal(png.readUInt32BE(16),1024);assert.equal(png.readUInt32BE(20),1536);
        await js(`window.originalSet=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){
          if(k==='zenix.prismCard.v1')throw new DOMException('quota','QuotaExceededError');return window.originalSet.call(this,k,v)
        };true`);
        await click('[data-action=apply-card]');
        assert.match(await js("document.querySelector('.pw-stage [role=status]').innerText"),/空间/);
        await js('Storage.prototype.setItem=window.originalSet;true');
      }
      await click('[data-action=apply-card]');
      await wait('!document.querySelector(".pw-dialog")');
      assert.ok(await js(`(()=>{
        const p=JSON.parse(localStorage.getItem('zenix.prismCard.v1'));
        return p.finish==='gold'&&p.effect==='water_ripple'&&p.border==='cyber'&&p.theme==='silver'&&p.backStyle==='obsidian'&&
          p.title==='深夜回声与星光'.repeat(5)&&document.querySelector('.hw-grid .pc-copy strong').textContent===p.title&&
          (${mobile}||(p.subjectImage.startsWith('data:image/webp')&&p.bgImage.startsWith('data:image/jpeg')&&document.querySelector('.pc-cutout').naturalWidth===640));
      })()`));
      // Exercise free-canvas drag, resize, snap toggle, custom widgets, clarity, and reset on 1280/390/320 island shells.
      if(mode==='island'&&(width===1280||width===390||width===320)){
        const scope=mobile?'mobile':'desktop';
        // Enable now-playing & quick-note, customize note title/body & clarity, and reorder in Config.
        await click('.hw-toolbar [aria-label="插件配置"]');
        await wait('!!document.querySelector(".hw-config[open]")');
        await click('.hw-config [data-cfg-widget="now-playing"] input');
        await click('.hw-config [data-cfg-widget="quick-note"] input');
        await wait('!!document.querySelector(\'.hw-config [data-cfg-field="note-title"]\')');
        await js(`(()=>{
          const set=(sel,val)=>{const el=document.querySelector(sel);const desc=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value');desc.set.call(el,val);el.dispatchEvent(new Event('input',{bubbles:true}));};
          set('.hw-config [data-cfg-field="note-title"]','深夜歌单');
          set('.hw-config [data-cfg-field="note-body"]','把最爱的旋律贴在壁纸角落');
        })()`);
        await click('.hw-config [data-clarity-option="clear"]');
        await click('.hw-config [aria-label="关闭配置"]');
        await wait('!document.querySelector(".hw-config")');
        await wait('!!document.querySelector("[data-widget=now-playing]")&&!!document.querySelector("[data-widget=quick-note]")');
        assert.ok(await js(`document.querySelector('.hw-host').dataset.clarity==='clear'&&document.querySelector('[data-widget=quick-note]').innerText.includes('深夜歌单')`));

        // Switch to free canvas edit mode via toolbar button.
        await click('.hw-toolbar [data-action="edit-layout"]');
        await wait('document.querySelector(".hw-host").dataset.layoutMode==="free"&&document.querySelector(".hw-host").dataset.editing==="true"');
        await sleep(160);

        // Auto switches to portrait in free mode and remains square in the grid.
        const freeBefore=await js(`(()=>{
          const el=document.querySelector('[data-free-widget="holo-card"]');
          const r=el.getBoundingClientRect();
          return {x:r.left,y:r.top,w:r.width,h:r.height,overflow:document.documentElement.scrollWidth-innerWidth};
        })()`);
        assert.ok(freeBefore.overflow<=0&&Math.abs(freeBefore.w*1.5-freeBefore.h)<=2,'free initial bounds '+JSON.stringify(freeBefore));

        // Real pointer drag to move holo-card across canvas.
        const targetDx=mobile?48:110, targetDy=mobile?44:56;
        await drag(freeBefore.x+freeBefore.w/2,freeBefore.y+freeBefore.h/2,freeBefore.x+freeBefore.w/2+targetDx,freeBefore.y+freeBefore.h/2+targetDy);
        const freeMoved=await js(`(()=>{
          const el=document.querySelector('[data-free-widget="holo-card"]');
          const r=el.getBoundingClientRect();
          const p=JSON.parse(localStorage.getItem('zenix.homeWidgets.v1')).placements['${scope}']['holo-card'];
          return {x:r.left,y:r.top,w:r.width,h:r.height,p,overflow:document.documentElement.scrollWidth-innerWidth};
        })()`);
        assert.ok(freeMoved.p&&freeMoved.overflow<=0&&(Math.abs(freeMoved.x-freeBefore.x)>=12||Math.abs(freeMoved.y-freeBefore.y)>=12),'free drag persisted '+JSON.stringify({freeBefore,freeMoved}));

        // Real pointer drag on bottom-right resize handle to resize holo-card.
        const handle=await js(`(()=>{const r=document.querySelector('[data-resize-handle="holo-card"]').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()`);
        const resizeDelta=freeMoved.w<168?32:-32;
        await drag(handle.x,handle.y,handle.x+resizeDelta,handle.y+resizeDelta);
        const freeResized=await js(`(()=>{
          const el=document.querySelector('[data-free-widget="holo-card"]');
          const r=el.getBoundingClientRect();
          const p=JSON.parse(localStorage.getItem('zenix.homeWidgets.v1')).placements['${scope}']['holo-card'];
          return {w:r.width,h:r.height,size:p.size,overflow:document.documentElement.scrollWidth-innerWidth};
        })()`);
        assert.ok(Math.abs(freeResized.w*1.5-freeResized.h)<=2&&Math.abs(freeResized.size-freeMoved.w)>=8&&freeResized.overflow<=0,'free resize '+JSON.stringify({freeMoved,freeResized}));

        // Toggle snap grid and verify persistence.
        await click('.hw-toolbar [data-action="toggle-snap"]');
        assert.equal(await js(`JSON.parse(localStorage.getItem('zenix.homeWidgets.v1')).snapGrid`),false);

        const bounds=await js("document.querySelector('.hw-canvas').getBoundingClientRect().toJSON()");
        assert.equal(bounds.width,width-(mobile?16:24));
        assert.ok(bounds.top>=58&&bounds.top<=64&&bounds.bottom===height-16,JSON.stringify(bounds));
        if(!mobile){
          for(const [x,y] of [[0,0],[width-1,0],[width-1,height-1],[0,height-1]]){
            const rect=()=>js("document.querySelector('[data-free-widget=holo-card]').getBoundingClientRect().toJSON()");
            const before=await rect();
            await drag(before.x+before.width/2,before.y+before.height/2,x,y);
            const after=await rect();
            console.log('Corner',after.x,after.y);
            assert.ok((x?after.x>1050&&after.right===bounds.right:after.x<40&&after.left===bounds.left)&&
              (y?after.bottom===bounds.bottom:after.top===bounds.top),JSON.stringify(after));
          }
          win.setContentSize(720,460);await sleep(280);
          assert.ok(await js("(()=>{const r=document.querySelector('[data-free-widget=holo-card]').getBoundingClientRect();return innerWidth===720&&r.right<=innerWidth&&r.bottom<=innerHeight})()"));
          win.setContentSize(width,height);await sleep(280);
        }
        await click('[data-free-widget=holo-card] [aria-label="定制闪卡"]');
        await wait('!!document.querySelector(".pw-dialog[open] [data-choice=cyber][aria-pressed=true]")');
        await click('.pw-dialog [aria-label="关闭工坊"]');
        // Finish layout edit: cards stay in custom positions and remain interactive; empty canvas passes pointer events through.
        await click('.hw-toolbar [data-action="finish-edit"]');
        await wait('document.querySelector(".hw-host").dataset.editing==="false"');
        assert.equal(await js(`getComputedStyle(document.querySelector('.hw-canvas')).pointerEvents`),'none');
        assert.ok(await js(`(()=>{
          const cards=[...document.querySelectorAll('.hw-free-item')].map(el=>[el.dataset.freeWidget,el.getBoundingClientRect()]);
          return document.documentElement.scrollWidth-innerWidth<=0 && cards.every(([id,r])=>r.left>=-1&&r.top>=58&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1&&Math.abs(r.width*(id==='holo-card'?1.5:1)-r.height)<=2);
        })()`),'free cards in viewport bounds');

        await exerciseCard('free');
        // Re-enter edit mode and reset positions.
        await click('.hw-toolbar [data-action="edit-layout"]');
        await wait('document.querySelector(".hw-host").dataset.editing==="true"');
        await click('.hw-toolbar [data-action="reset-layout"]');
        await sleep(120);
        assert.deepEqual(await js(`JSON.parse(localStorage.getItem('zenix.homeWidgets.v1')).placements['${scope}']`),{});
        await click('.hw-toolbar [data-action="grid-layout"]');
        await wait('!!document.querySelector(".hw-grid .pc-card[data-aspect=square]")');
      }
      win.destroy();
    }
    assert.deepEqual(errors,[]);console.log('HOME_WIDGETS_PASS');app.exit(0);
  }).catch(e=>{console.error(e.stack);app.exit(1);});
  app.on('window-all-closed',()=>{});
}

