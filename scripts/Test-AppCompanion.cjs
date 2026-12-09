const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs/promises'),os=require('node:os'),{execFile}=require('node:child_process'),{promisify}=require('node:util');
const load=require('./fixtures/load-assistant-ts.cjs');
require('./Test-BlogTurntable.cjs');
test('native visual visibility shares one subscription and rejects stale initial reads across remounts', async () => {
 const vm=require('node:vm'),ts=require('typescript');
 const document=Object.assign(new EventTarget(),{visibilityState:'visible',documentElement:{dataset:{}}});
  const reads=[],handlers=new Set(),timers=[],cleared=[];
  const window=Object.assign(new EventTarget(),{setTimeout:callback=>{timers.push(callback);return timers.length;},clearTimeout:id=>{cleared.push(id);},
    yzqxy:{window:{isVisible:()=>new Promise(resolve=>reads.push(resolve)),onVisibilityChanged:callback=>{handlers.add(callback);return()=>handlers.delete(callback);}}}});
 const exports={};
 vm.runInNewContext(ts.transpileModule(await fs.readFile(path.resolve('src/core/useDocumentVisible.ts'),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,{
  exports,document,window,Event,require:()=>({useSyncExternalStore:(subscribe,read)=>({subscribe,read})}),
 });
 const probe=exports.useDocumentVisible();
 let notices=0;
 const first=probe.subscribe(()=>notices++);
 first();
 const stop=probe.subscribe(()=>notices++),second=probe.subscribe(()=>notices++);
 assert.equal(handlers.size,1);
 reads[0](false);await Promise.resolve();await Promise.resolve();
 assert.equal(probe.read(),true,'unmounted initial reply cannot hide the new surface');
 for(const notify of handlers)notify(false);
 assert.equal(probe.read(),false,'native hide pauses visuals while document remains visible');
 assert.equal(document.visibilityState,'visible');
 assert.equal(document.documentElement.dataset.zenixWindowHidden,'true');
 reads[1](true);await Promise.resolve();await Promise.resolve();
 assert.equal(probe.read(),false,'initial read cannot overwrite a newer native hide');
 for(const notify of handlers)notify(true);
 assert.equal(probe.read(),true);
 assert(notices>=4);
 window.dispatchEvent(new Event('focus'));await Promise.resolve();await Promise.resolve();
  const focusRead=reads.length-1;
  assert(reads.length>2,'window focus rechecks native visibility after missed restore events');
  reads[focusRead](false);await Promise.resolve();await Promise.resolve();
 assert.equal(probe.read(),false,'focus recheck restores the hidden state');
  for(const notify of handlers)notify(true);
  const beforeFallback=reads.length;
  timers[0]();await Promise.resolve();await Promise.resolve();
  assert.equal(reads.length,beforeFallback+1,'the fallback timer rechecks once for a host without visibility events');
  for(const notify of handlers)notify(false);
  reads[beforeFallback](true);await Promise.resolve();await Promise.resolve();
  assert.equal(probe.read(),false,'a fallback read started before a newer native hide cannot reveal it');
 for(const notify of handlers)notify(true);
 assert.equal(probe.read(),true);
 const olderRead=reads.length;
 window.dispatchEvent(new Event('focus'));
 window.dispatchEvent(new Event('focus'));
 reads[olderRead+1](true);await Promise.resolve();await Promise.resolve();
 reads[olderRead](false);await Promise.resolve();await Promise.resolve();
 assert.equal(probe.read(),true,'an older visibility read cannot overwrite a newer focus read');
 stop();assert.equal(handlers.size,1);
 second();assert.equal(handlers.size,0);
   assert.equal(cleared.length,2,'each unmounted subscription clears its fallback timer');
});
test('model reaction metadata is whitelisted, isolated from visible streaming text and bounded by user settings',()=>{
 const {parseCharacterReply,visibleCharacterReply,validReaction}=load(path.resolve('src/features/assistant/companion-reactions.ts'));
 const reply=parseCharacterReply('你好！[[zenbot:happy:wave]]');assert.equal(reply.text,'你好！');assert.equal(reply.reaction.expression,'happy');assert.equal(reply.reaction.motion,'wave');assert(validReaction(reply.reaction));
 assert.equal(parseCharacterReply('正常回复[[zenbot:evil:delete_all]]').reaction,undefined);
 assert.equal(parseCharacterReply('正常回复[[zenbot:happy:wave:extra]]').text,'正常回复');
 assert(!validReaction({...reply.reaction,expiresAt:Date.now()+100000}));
 const chunks=['回复[','[ze','nbot:happy:', 'wave]]后续'];let text='';for(const chunk of chunks){text+=chunk;assert(!visibleCharacterReply(text).includes('zenbot'));}assert.equal(visibleCharacterReply(text),'回复后续');
});
test('completed model replies trigger presentation once; cancellation and disabled configuration cannot animate',async()=>{
 const {AssistantCoordinator}=load(path.resolve('src/features/assistant/remote/coordinator.ts'));
 const descriptor=Object.getOwnPropertyDescriptor(globalThis,'localStorage');let enabled=true,release,held=false;
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:key=>key==='zenix.assistant.reactions.v1'?JSON.stringify({model:enabled}):null}});
 const config={enabled:true,keyPresent:true,revision:'visual-r1',endpoint:'https://fixture.example',model:'fixture'};
 const coordinator=new AssistantCoordinator({platform:'pc',business:{capabilities:async()=>new Set(),readContext:async()=>({status:'completed',message:''}),execute:async()=>{throw Error('visual cues must not execute music tools');}},transport:{read:async()=>config,cancel:async()=>{},complete:async(request,_signal,delta)=>{const text='你好[[zenbot:love:wave]]';delta?.('你好[[zen');delta?.('bot:love:wave]]');if(held)await new Promise(r=>release=r);return{requestId:request.requestId,revision:request.revision,content:text,toolCalls:[]};}}});
 try{
  await coordinator.submitChat('你好');assert.equal(coordinator.getSnapshot().reaction.expression,'love');assert.equal(coordinator.getSnapshot().chat.messages.at(-1).text,'你好');
  enabled=false;await coordinator.submitChat('再聊一句');assert.equal(coordinator.getSnapshot().reaction,undefined);
  enabled=true;held=true;const pending=coordinator.submitChat('稍等');while(!release)await new Promise(r=>setImmediate(r));coordinator.cancel();release();await pending;assert.equal(coordinator.getSnapshot().reaction,undefined);
 }finally{coordinator.dispose();if(descriptor)Object.defineProperty(globalThis,'localStorage',descriptor);else delete globalThis.localStorage;}
});
test('application companion physics stays in client coordinates, pauses, turns and settles without changing size',()=>{
 const {stepAppCompanion,companionPhysicsPlan,companionChatRight,findCompanionGround}=load(path.resolve('src/features/assistant/app-companion.ts'));
 const bounds={width:700,height:500,bodyWidth:112,bodyHeight:149};let state={x:585,y:351,vx:0,vy:0,mode:'idle',direction:1,restUntil:0};
 for(let n=0;n<200;n++)state=stepAppCompanion(state,bounds,.032,n*32,{walk:true,paused:false,reduced:false});
 assert(state.x>=0&&state.x<=588);assert.equal(state.y,351);assert.equal(state.direction,-1);
 const frozen=stepAppCompanion(state,bounds,.032,10000,{walk:true,paused:true,reduced:false});assert.equal(frozen.x,state.x);
 assert.deepEqual(companionPhysicsPlan({...state,restUntil:15000},bounds,10000,{walk:true,paused:false,reduced:false}),{active:false,delayMs:5000});
 assert.deepEqual(companionPhysicsPlan({...state,restUntil:0},bounds,10000,{walk:true,paused:true,reduced:false}),{active:false,delayMs:0});
 assert.deepEqual(companionPhysicsPlan({...state,restUntil:0},bounds,10000,{walk:true,paused:false,reduced:false}),{active:true,delayMs:0});
 assert.deepEqual(companionPhysicsPlan({...state,mode:'dragged'},bounds,10000,{walk:true,paused:false,reduced:false}),{active:false,delayMs:0});
 state={...state,y:50,vx:700,vy:-400,mode:'falling'};
 assert.deepEqual(companionPhysicsPlan(state,bounds,10000,{walk:false,paused:true,reduced:false}),{active:true,delayMs:0});
 for(let n=0;n<150;n++)state=stepAppCompanion(state,bounds,.032,10000+n*32,{walk:false,paused:false,reduced:false});
 assert.equal(state.y,351);assert.equal(state.mode,'idle');assert(state.x<=588);
 const resized=stepAppCompanion({...state,x:999,y:999},{width:200,height:230,bodyWidth:112,bodyHeight:149},.032,20000,{walk:false,paused:false,reduced:true});assert.equal(resized.x,88);assert.equal(resized.y,81);
 assert.equal(companionChatRight({left:1146,width:112,viewportWidth:1280}),146);
 assert.equal(companionChatRight({left:24,width:112,viewportWidth:1280}),766);
 assert.equal(companionChatRight({left:190,width:112,viewportWidth:320}),12);
 assert.equal(companionChatRight(null),22);
 const surface=(top,kind,priority,hidden=false)=>({dataset:{companionGround:kind,companionGroundPriority:String(priority)},classList:{contains:value=>kind==='navigation'&&value==='mobile-nav'},closest:query=>hidden?{}:null,getBoundingClientRect:()=>({top,bottom:top+72,left:0,right:320,width:320,height:72})});
 const playback=surface(640,'playback',30),navigation=surface(720,'navigation',20);
 const ground=findCompanionGround({querySelectorAll:()=>[navigation,playback],defaultView:{innerHeight:800,getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1'})}});
 assert.equal(ground.element,playback);assert.equal(ground.top,640);assert.equal(ground.bottomOffset,160);
 const fallback=findCompanionGround({querySelectorAll:()=>[surface(700,'playback',30,true),navigation],defaultView:{innerHeight:800,getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1'})}});
 assert.equal(fallback.element,navigation);assert.equal(fallback.kind,'navigation');assert.equal(fallback.top,720);assert.equal(fallback.bottomOffset,80);
});
test('companion movement integrates elapsed time consistently at 10, 60, 120 and 165 Hz',()=>{
 const {stepAppCompanion}=load(path.resolve('src/features/assistant/app-companion.ts'));
 const bounds={width:3000,height:2000,bodyWidth:112,bodyHeight:149};
 const options={walk:true,paused:false,reduced:false};
 for(const refreshHz of [10,60,120,165]){
  let falling={x:200,y:200,vx:300,vy:-50,mode:'falling',direction:1,restUntil:0};
  let walking={x:200,y:1851,vx:0,vy:0,mode:'walk',direction:1,restUntil:0};
  for(let frame=1;frame<=refreshHz;frame++){
   falling=stepAppCompanion(falling,bounds,1/refreshHz,frame*1000/refreshHz,options);
   walking=stepAppCompanion(walking,bounds,1/refreshHz,frame*1000/refreshHz,options);
  }
  assert(Math.abs(falling.y-875)<.00001,`falling position drift at ${refreshHz} Hz: ${falling.y}`);
  assert(Math.abs(falling.x-(200+300*(1-Math.exp(-1.4))/1.4))<.00001);
  assert(Math.abs(walking.x-227)<.00001,`walking speed drift at ${refreshHz} Hz`);
 }
});

test('actual in-app renderer keeps size through repeated drags, normal wheels, explicit sizing and window changes',{skip:process.platform!=='win32'},async t=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'zenix-app-companion-')),{createServer}=await import('vite');
 const vite=await createServer({cacheDir:path.join(folder,'vite'),optimizeDeps:{entries:['scripts/fixtures/app-companion.html']},server:{middlewareMode:true,hmr:false,ws:false},logLevel:'error'}),http=require('node:http').createServer(vite.middlewares);await new Promise(r=>http.listen(0,'127.0.0.1',r));
 t.after(async()=>{await vite.close();await new Promise(r=>http.close(r));await fs.rm(folder,{recursive:true,force:true});});
 const env={...process.env,ZENIX_TEST_USER_DATA:folder,ZENIX_TEST_UI_URL:`http://127.0.0.1:${http.address().port}/scripts/fixtures/app-companion.html`};delete env.ELECTRON_RUN_AS_NODE;
 const{stdout,stderr}=await promisify(execFile)(require('electron'),[path.join(__dirname,'fixtures/ElectronAppCompanion.cjs')],{env,windowsHide:true,timeout:60000}).catch(e=>{throw Error(`${e.message}\n${e.stdout||''}\n${e.stderr||''}`);});assert.match(stdout,/APP_COMPANION_PASS/,stderr);
});

test('production renderer sleeps between painting deadlines and cancels hidden or disposed work', async t => {
  const vm = require('node:vm');
  const source = await fs.readFile(path.resolve('public/assistant/zenbot/renderer.js'), 'utf8');
  for (const refreshHz of [60, 120, 165]) for (const [motion, maximum] of [['stand', 30], ['walk', 60]]) {
    let now = 0;
    let nextId = 0;
    const callbacks = new Map();
    const timers = new Map();
    const listeners = new Map();
    const document = {hidden: false, addEventListener(name, callback) {listeners.set(name, callback);}, removeEventListener(name) {listeners.delete(name);}};
    let frameCallbacks = 0;
    let timerCallbacks = 0;
    const window = {fetch() {}};
    vm.runInNewContext(source, {
      window,
      document,
      performance: {now: () => now},
      devicePixelRatio: 1,
      requestAnimationFrame(callback) {callbacks.set(++nextId, callback); return nextId;},
      cancelAnimationFrame(id) {callbacks.delete(id);},
      setTimeout(callback, delay) {timers.set(++nextId, {callback, due: now + Math.max(1, Math.floor(delay))}); return nextId;},
      clearTimeout(id) {timers.delete(id);},
      matchMedia: () => ({matches: false, addEventListener() {}, removeEventListener() {}}),
      ResizeObserver: class {observe() {} disconnect() {}},
    });
    const context = {};
    for (const method of ['setTransform', 'clearRect', 'translate', 'scale', 'rotate', 'drawImage']) {
      context[method] = () => {};
    }
    window.ZenixZenbot.Renderer.prototype.load = async () => {};
    const renderer = new window.ZenixZenbot.Renderer({dataset: {}, clientWidth: 160, clientHeight: 220, getContext: () => context}, '', {animated: true, motion});
    Object.assign(renderer, {
      loaded: true, disposed: false,
      bounds: {width: 160, height: 220}, state: 'idle',
      frameInterval: 1000 / 30, lastPaintAt: 0, started: 0,
      fallback: {width: 100, height: 100},
      metrics: {paintedFrames: 0, skippedFrames: 0},
    });
    renderer.draw();
    for (let frame = 1; frame <= refreshHz * 3; frame++) {
      const frameAt = frame * 1000 / refreshHz;
      for (const [id, timer] of [...timers]) if (timer.due <= frameAt) {
        now = timer.due;
        timers.delete(id);
        timerCallbacks++;
        timer.callback();
      }
      now = frameAt;
      const pending = [...callbacks.values()];
      callbacks.clear();
      pending.forEach(callback => {frameCallbacks++; callback(now);});
    }
    const frequency = (renderer.metrics.paintedFrames - 1) / 3;
    assert(frequency <= maximum, `${motion} exceeded ${maximum} Hz at ${frequency}`);
    assert(frequency >= maximum - 1, `${motion} lost its target cadence at ${frequency}`);
    if (refreshHz === 165) assert(frameCallbacks < refreshHz * 3 * .65, `${motion} still wakes at the display cadence: ${frameCallbacks}`);
    document.hidden = true;
    listeners.get('visibilitychange')();
    assert.equal(callbacks.size + timers.size, 0, 'hidden documents cannot schedule or paint');
    const beforeRestore = renderer.metrics.paintedFrames;
    document.hidden = false;
    listeners.get('visibilitychange')();
    assert.equal(renderer.metrics.paintedFrames, beforeRestore + 1, 'restoring visibility presents immediately');
    renderer.options.animated = false;
    renderer.draw();
    assert.equal(callbacks.size + timers.size, 0, 'reduced motion paints once and stops scheduling');
    renderer.dispose();
    renderer.scheduleDraw(0);
    assert.equal(callbacks.size + timers.size, 0, 'disposed renderer cannot schedule');
    assert.equal(listeners.size, 0, 'disposed renderer releases visibility subscription');
    t.diagnostic(JSON.stringify({refreshHz, motion, paintsPerSecond: frequency, frameCallbacksPerSecond: frameCallbacks / 3, timerCallbacksPerSecond: timerCallbacks / 3}));
  }
});
