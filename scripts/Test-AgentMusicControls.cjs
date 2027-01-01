const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const sleep = require('node:timers/promises').setTimeout;

if (process.versions.electron) {
  const {app, BrowserWindow} = require('electron');
  if (!process.env.ZENIX_AGENT_PROFILE || !process.env.ZENIX_AGENT_URL) throw Error('Missing isolated profile');
  app.disableHardwareAcceleration();
  app.setPath('userData',process.env.ZENIX_AGENT_PROFILE);
  app.commandLine.appendSwitch('force-device-scale-factor','1');
  app.whenReady().then(async()=>{
    const win = new BrowserWindow({show:false,skipTaskbar:true,frame:false,width:1200,height:800,webPreferences:{offscreen:true,backgroundThrottling:false}});
    const web = win.webContents;
    const js = code=>web.executeJavaScript(code);
    const wait = async code=>{
      for(let i=0;i<180;i++){ if(await js('Boolean('+code+')'))return; await sleep(70); }
      throw Error('Timed out '+code+' '+await js('document.body.innerText.slice(0,180)'));
    };
    const events = [];
    const send = async (action,args={})=>{
      events.push([action,args]);
      await js('(async()=>{const {requestAssistantUi}=await import("/src/features/assistant/controlUi.ts");requestAssistantUi('+JSON.stringify(action)+','+JSON.stringify(args)+')})()');
    };
    const record = async (name,selector)=>{
      await sleep(500);
      const rect=await js('('+function(selector){
        const node=document.querySelector(selector),r=node.getBoundingClientRect();
        node.focus();
        return {width:innerWidth,height:innerHeight,x:r.left,y:r.top,w:r.width,h:r.height,
          focus:document.activeElement===node,hit:node.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)),
          hints:document.querySelectorAll('.song-gesture-hint').length,reduced:matchMedia('(prefers-reduced-motion:reduce)').matches};
      }+')('+JSON.stringify(selector)+')');
      const output=process.env.ZENIX_AGENT_EVIDENCE;
      web.invalidate();
      await sleep(180);
      await fs.writeFile(path.join(output,name+'.png'),await require('./fixtures/captureOffscreen.cjs')(web));
      await fs.writeFile(path.join(output,name+'.json'),JSON.stringify({events,selector,rect},null,2));
      assert(rect.x>=-1&&rect.y>=-1&&rect.x+rect.w<=rect.width+1&&rect.y+rect.h<=rect.height+1&&rect.w>0&&rect.h>0&&rect.focus&&rect.hit&&!rect.hints,name+JSON.stringify(rect));
    };
    const page=async(mobile)=>{
      const player=mobile?'.mobile-full-player':'.yz-lattice.is-immersive';
      await send('player-view',{immersive:true,pure:true});
      await wait('document.querySelector("'+player+'.is-pure-lyrics")');
      await sleep(480);
      await send('player-view',{immersive:true,pure:false});
      await wait('document.querySelector("'+player+':not(.is-pure-lyrics)")');
      await record(mobile?'mobile-cover':'desktop-cover',player+' button[aria-label="歌词纯净模式"]');
      await send('player-view',{togglePage:true});
      await wait('document.querySelector("'+player+'.is-pure-lyrics")');
      await send('player-view',{immersive:false});
      await wait('!document.querySelector("'+player+'")');
    };
    await win.loadURL(process.env.ZENIX_AGENT_URL+'/scripts/fixtures/player-ui.html');
    await wait('document.querySelector(".yz-playerbar-track")');
    await js('localStorage.setItem("zenix.space.presentation.v2",JSON.stringify({schema:2,mode:"sticker",cardScale:1}))');
    await page(false);
    win.setContentSize(430,800);
    web.debugger.attach('1.3');
    await web.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    await win.loadURL(process.env.ZENIX_AGENT_URL+'/scripts/fixtures/mobile-playback-ui.html');
    await wait('window.fixture&&document.querySelector(".mobile-mini")&&!document.querySelector(".mobile-boot")');
    await page(true);
    await send('queue');
    await wait('document.querySelector(".swipe-delete")');
    for(const width of [430,390,360,320]){
      win.setContentSize(width,800);
      await wait('innerWidth==='+width);
      await record('mobile-queue-'+width,'.swipe-track-shell:nth-of-type(2) .swipe-delete, .swipe-track-shell[data-swipe-track-id="fixture-1"] .swipe-delete');
    }
    await js('window.dispatchEvent(new CustomEvent("zenix-assistant-navigate",{detail:{page:"playlist",id:"list-fixture",accept(){}}}))');
    await wait('!document.querySelector(".swipe-delete")&&document.querySelector("[aria-label=管理歌单歌曲]")');
    await sleep(450);
    await js('document.querySelector("[aria-label=管理歌单歌曲]").click()');
    await wait('document.querySelector(".swipe-delete")');
    await wait('!document.body.innerText.includes("整理队列")');
    await record('mobile-songs-320','.swipe-delete');
    await send('background-crop');
    await wait('document.querySelector(".bg-crop-modal[open]")');
    web.debugger.detach();win.destroy();app.exit(0);
  }).catch(error=>{console.error(error);app.exit(1);});
} else {
const test=require('node:test');
const load=name=>require('./fixtures/load-assistant-ts.cjs')(path.resolve('src/features/assistant/'+name+'.ts'));
const {understand}=load('intent');
const {controlCommand}=load('controlCommands');
const {validateToolCall,requiresConfirmation}=load('remote/validation');
const {SessionReferences}=load('remote/references');
const {AssistantCoordinator}=load('remote/coordinator');
const {createMemoryOperationJournal}=load('remote/journal');
const phrases={
  volume:'音量调到60% 音量50 声音大一点 调高音量 声音小一点 静音 取消静音',
  mode:'顺序播放 列表循环 开启随机播放 关闭随机播放 播放速度调到1.25倍 1.5倍速 恢复原速',
  'repeat-one':'单曲循环','ab-loop':'循环30秒到60秒 关闭片段循环 结束AB循环',
  queue:'打开播放列表 打开播放队列 清空播放队列 移除队列第2首 把队列第2首移到第1首 把历史第1首加入队列',
  view:'切换到列表模式 切换到贴纸模式 放大当前歌曲 退出全屏 退出纯净模式 切换到封面 右滑界面 左滑界面 切换水墨特效 切换斩击特效 打开音游模式 切回经典纯净歌词 切换滑动歌词 切换内嵌歌词 调整背景构图',
  'pure-lyrics':'打开纯净歌词','overlay-on':'打开桌面歌词 打开悬浮歌词','overlay-off':'关闭悬浮歌词',
  roaming:'开始音乐漫游 停止音乐漫游',navigate:'打开设置 打开搜索',
  pet:'跳支舞 挥挥手 转个圈 跳一下 坐下 点点头 摇摇头 鞠个躬 害羞一下 开心一下 眨眨眼 换绯红皮肤 换极光蓝皮肤 放大一点 缩小一点 去左边探头 去右边探头 回到桌面 开启漫步 停止漫步',
};
test('offline recognition retains decimals, confirmation and bounded actions',()=>{
  for(const [action,text] of Object.entries(phrases))for(const input of text.split(' ')){
    assert.equal(understand(input).action,action,input);
    assert.equal(understand(input,.25).kind,'confirm',input);
  }
  assert.equal(understand('播放速度调到1.25倍').args.rate,1.25);
  assert.deepEqual(understand('循环30秒到60秒').args,{enabled:true,start:30,end:60});
  for(const input of ['不要静音','关闭随机播放然后清空队列','播放速度调到2倍','循环30秒到30.2秒','取消清空播放队列'])assert(!understand(input).action,input);
  const names='经典 粒子 斩击 故障 未来 雷电 水墨 音游 碎裂 漫画'.split(' ');
  assert.deepEqual(names.map(name=>understand('开启'+name+'特效').args.pureFx),'classic particle slash glitch mirai thunder ink rhythm shatter manga'.split(' '));
  assert.deepEqual(understand('给我点一首陈奕迅').args,{query:'陈奕迅',autoPlay:true});
  assert.equal(understand('给我点一首陈奕迅').action,'search');
  assert.deepEqual(understand('来一首晴天').args,{query:'晴天',autoPlay:true});
  assert.deepEqual(understand('放周杰伦的歌').args,{query:'周杰伦',autoPlay:true});
  assert.deepEqual(understand('陈奕迅的歌').args,{query:'陈奕迅',autoPlay:true});
  assert.equal(understand('进入音乐空间').action,'space-open');
  assert.equal(understand('去音乐空间').action,'space-open');
  assert.equal(understand('去首页').action,'home');
  assert.equal(understand('进入设置').action,'navigate');
  assert.equal(understand('打开K歌').args.page,'karaoke');
  assert.equal(understand('进入设备协作').args.page,'connections');
  assert.equal(understand('20 分钟后停止播放').action,'sleep');
  assert.equal(understand('20 分钟后停止播放').args.minutes,20);
  assert.equal(understand('声音大点').action,'volume');
  assert.equal(understand('音量调到一半').args.value,.5);
  assert.equal(understand('开启单曲循环').action,'repeat-one');
});
test('strict closed schemas, reference requirements and action-dependent confirmation',()=>{
  const validate=(name,args)=>validateToolCall(name,args,{platform:'android'});
  for(const [name,args] of [
    ['playback_set_volume',{}],['playback_set_volume',{value:.5,delta:.2}],['playback_set_volume',{delta:2}],
    ['playback_set_mode',{rate:.4}],['playback_ab_loop',{enabled:true,start:0,end:.4}],['playback_ab_loop',{enabled:false,end:10}],
    ['queue_manage',{action:'move',from:1}],['queue_manage',{action:'remove',from:-1}],['queue_manage',{action:'clear',confirmed:true}],
    ['queue_manage',{action:'enqueue'}],['player_view_mode',{pureFx:'other'}],['player_view_mode',{immersive:false,page:'toggle'}],
    ['pet_control',{action:'execute'}],['pet_control',{skin:'invalid'}],['pet_control',{expression:'sleep'}],['pet_control',{scale:1.41}],
    ['pet_control',{scale:.9,scaleDelta:.1}],['pet_control',{peek:'top'}],
  ])assert.throws(()=>validate(name,args),name);
  assert(requiresConfirmation(validate('queue_manage',{action:'clear'})));
  assert(!requiresConfirmation(validate('queue_manage',{action:'remove',from:0})));
  assert(requiresConfirmation(validate('roaming_configure',{action:'stop'})));
});
test('music, view and pet requests provide negotiated tools, chat stays tool-free',async()=>{
  const requests=[];
  const config={enabled:true,model:'fixture',keyPresent:true,revision:'1'};
  const business={capabilities:async()=>['context.read','pet.control','playback.ab_loop','queue.manage','player.view_mode'],readContext:async()=>({status:'completed',message:'ok'})};
  const transport={read:async()=>config,complete:async req=>{requests.push(req.tools.map(t=>t.function.name));return {content:'ok',toolCalls:[]};}};
  const agent=new AssistantCoordinator({platform:'pc',journal:createMemoryOperationJournal(),business,transport});
  for(const phrase of [...Object.values(phrases).join(' ').split(' '),'雷电特效','站起来','比心','帮我写一段散文']){
    await agent.submit(phrase);
    assert.deepEqual(requests.pop(),phrase==='帮我写一段散文'?[]:['context_read','playback_ab_loop','queue_manage','player_view_mode','pet_control'],phrase);
  }
});
function fixture(t,platform){
  const original=[global.window,global.localStorage];
  t.after(()=>{[global.window,global.localStorage]=original;});
  global.window=new EventTarget();
  const data=new Map(),ui=[],pets=[];
  global.localStorage={getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value)};
  window.addEventListener('zenix-assistant-control',event=>{ui.push(event.detail);event.detail.accept();});
  window.addEventListener('zenix-companion-control',event=>pets.push(event.detail));
  const songs=['a','b','c'].map(id=>({id,title:id,artist:'artist',source:'local',duration:90}));
  const state={playback:{queue:songs.slice(0,2),track:songs[0],volume:.72,muted:false,repeat:'all',shuffle:false,queueIndex:0},
    personal:{playlists:[],history:[{track:songs[2]}],favorites:[],liked:[]},overlay:{enabled:false},sources:[{id:'s',enabled:true,manifest:{capabilities:['search']}}]};
  const practice={rate:1,loop:null},edits=[],roaming={snapshot:{active:false},start(){this.snapshot.active=true;},stop(){this.snapshot.active=false;}};
  const player={snapshot:state.playback,setVolume:value=>state.playback.volume=value,setMuted:value=>state.playback.muted=value,
    setRepeat:value=>state.playback.repeat=value,setShuffle:value=>state.playback.shuffle=value,practiceState:()=>practice,
    configurePractice:args=>{
      if(args.rate)practice.rate=args.rate;
      if(args.enabled!==undefined)practice.loop=args.enabled?{start:args.start,end:args.end,trackId:'private'}:null;
      return practice;
    },
    editQueue:(operation,args)=>edits.push([operation,args]),clearQueue:()=>state.playback.queue=[]};
  window.yzqxy={personal:{load:async()=>state.personal},sources:{list:async()=>state.sources,search:async()=>({items:[songs[2]]})},
    desktopLyrics:{isVisible:async()=>state.overlay.enabled,toggle:async()=>state.overlay.enabled=!state.overlay.enabled}};
  const command=async(action,args)=>{
    if(action==='snapshot')return structuredClone(state);
    if(action==='volume')return player.setVolume(args.value);
    if(action==='mode')return Object.assign(state.playback,args);
    if(action==='playbackFeature')return args.operation==='state'?practice:player.configurePractice(args);
    if(action==='search')return {items:[songs[2]]};
    if(action==='overlayEnable'){state.overlay.enabled=args.enabled;return {permitted:true,enabled:args.enabled};}
    if(action==='queueEdit'){
      if(args.operation==='restore'){assert.deepEqual(args.tracks,[]);return player.clearQueue();}
      return player.editQueue(args.operation,args);
    }
    if(action==='roamingStart')return roaming.start();
    if(action==='roamingStop')return roaming.stop();
    if(action==='collaboration')return {phase:'idle'};
    throw Error('Unexpected '+action);
  };
  const {createBusinessAdapter}=require('./fixtures/load-remote-business-default.cjs')({
    'mobile/native':{command},'core/player':{player},'core/roaming':{roaming},'core/updates':{},
    'features/space/state':{},'features/featureHost':{},'features/connections/handoffCoordinator':{},
  });
  const adapter=createBusinessAdapter(platform),ctx={refs:new SessionReferences(),signal:new AbortController().signal};
  return {state,ui,pets,edits,run:(name,args)=>adapter.execute({name,args},ctx)};
}
for(const platform of ['pc','android'])test(platform+' default business host, context, edits, guarded clear and UI events',async t=>{
  const {run,state,ui,pets,edits}=fixture(t,platform);
  await run('playback.set_volume',{muted:true});
  assert.equal((await run('context.read',{})).data.playback.muted,true);
  await run('playback.set_volume',{toggleMute:true});
  assert.equal(state.playback.volume,.72);
  await run('playback.set_volume',{delta:.5});assert.equal(state.playback.volume,1);
  await run('playback.set_mode',{rate:1.25,shuffle:true});
  await run('playback.ab_loop',{enabled:true,start:1,end:2});
  await run('lyrics.configure',{overlay:true});
  await run('player.view_mode',{spaceMode:'list'});
  await run('player.view_mode',{pureFx:'ink'});
  assert.deepEqual(ui.at(-1).args,{immersive:true,pure:true});
  if(platform==='android')await run('player.view_mode',{mobileLyricsLayout:'inline'});
  const {playback,ui:view}=(await run('context.read',{})).data;
  assert.equal(playback.rate,1.25);assert.deepEqual(playback.abLoop,{start:1,end:2});
  assert.equal(view.pureFx,'ink');assert.equal(view.spaceMode,'list');assert(view.overlayVisible);
  if(platform==='android')assert.equal(view.mobileLyricsLayout,'inline');
  await run('playback.ab_loop',{enabled:false});
  assert.equal((await run('context.read',{})).data.playback.abLoop,null);
  await run('player.view_mode',{page:'toggle'});assert(ui.at(-1).args.togglePage);
  await run('player.view_mode',{backgroundCrop:true});assert.equal(ui.at(-1).action,'background-crop');
  await run('pet.control',{action:'dance',skin:'crimson'});assert.deepEqual(pets.pop(),{action:'dance',skin:'crimson'});
  for(const input of phrases.pet.split(' ')){
    const {action,args}=understand(input);
    assert((await controlCommand(action,args,{})).reply);
    assert.deepEqual(pets.pop(),args);
  }
  for(const action of ['start','stop']){
    const plan=await run('roaming.configure',{action});await plan.commit();assert.equal(ui.at(-1).action,'roaming-'+action);
  }
  const queue=args=>run('queue.manage',args);
  await queue({action:'open'});assert.equal(ui.at(-1).action,'queue');
  const search=await run('music.search',{query:'c'}),trackRef=search.candidates[0].ref;
  await queue({action:'play_next',trackRef});assert.equal(edits.pop()[0],'next');
  await run('music.search',{query:'d'});await assert.rejects(queue({action:'enqueue',trackRef}),/失效/);
  const history=await run('music.query',{scope:'history',count:1});
  await queue({action:'enqueue',trackRef:history.data.songs[0].ref});assert.equal(edits.pop()[1].track.id,'c');
  await queue({action:'move',from:0,to:1});assert.equal(edits.pop()[1].to,1);
  await queue({action:'remove',from:1});assert.deepEqual(edits.pop()[1].ids,['b']);
  await assert.rejects(queue({action:'remove',from:2}),/无效/);
  const clear=await queue({action:'clear'});assert.equal(clear.kind,'confirmation');assert.equal(state.playback.queue.length,2);
  state.playback.queue.reverse();await assert.rejects(clear.commit(),/变化/);
  await (await queue({action:'clear'})).commit();assert.equal(state.playback.queue.length,0);
});
test('automatic context keeps playlist tracks private until explicitly requested',async()=>{
  const {createBusinessAdapter}=load('remote/business');
  const track={id:'private-id',title:'explicit song',artist:'artist',path:'private/path'};
  const state={context:{playlistId:'p'},personal:{playlists:[{id:'p',name:'list',tracks:[track]}]},playback:{queue:[]}};
  let edit;
  const adapter=createBusinessAdapter('pc',{snapshot:async()=>state,selection:async()=>[],control:async(_,args)=>{edit=args;}});
  const ctx={refs:new SessionReferences(),signal:new AbortController().signal};
  assert.equal((await adapter.readContext(ctx)).data.playlist.tracks,undefined);
  const reply=await adapter.execute({name:'context.read',args:{include:['playlist']}},ctx);
  assert(!JSON.stringify(reply).includes('private'));
  await adapter.execute({name:'queue.manage',args:{action:'enqueue',trackRef:reply.data.playlist.tracks[0].ref}},ctx);
  assert.equal(edit.track.id,track.id);
});
test('local clear pins order and cannot silently clear a changed queue',async()=>{
  const playback={queue:[{id:'one',title:'一'}]};
  let cleared=false;
  const host={library:{snapshot:async()=>({playback})},queue:async()=>{cleared=true;}};
  const plan=await controlCommand('queue',{action:'clear'},host);
  assert(!cleared);playback.queue.push({id:'two',title:'二'});await assert.rejects(plan.commit(),/变化/);
  await (await controlCommand('queue',{action:'clear'},host)).commit();assert(cleared);
});

test('Electron production view event bridge and mobile removal hit targets',{skip:process.platform!=='win32'},async t=>{
  const profile=await fs.mkdtemp(path.join(require('node:os').tmpdir(),'zenix-agent-'));
  const output=path.resolve('release/regression/agent-music-controls');
  await fs.mkdir(output,{recursive:true});
  t.after(()=>fs.rm(profile,{recursive:true,force:true}));
  const http=require('node:http').createServer();
  const {createServer}=await import('vite');
  const server=await createServer({cacheDir:path.join(profile,'vite-cache'),
    optimizeDeps:{entries:['scripts/fixtures/player-ui.html','scripts/fixtures/mobile-playback-ui.html']},
    plugins:[{name:'agent-mobile-fixture',enforce:'pre',resolveId(source,importer){
      if(importer?.includes('/src/mobile/')&&source==='./native')return path.resolve(__dirname,'fixtures/MobileNative.ts');
      if(source.endsWith('/ZenixIntro'))return path.resolve(__dirname,'fixtures/MobileIntro.tsx');
    }}],server:{middlewareMode:true,hmr:false},logLevel:'error'});
  http.on('request',(req,res)=>{
    res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; media-src 'self' blob: data:");
    server.middlewares(req,res);
  });
  await new Promise(resolve=>http.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await server.close();http.close();});
  const env={...process.env,ZENIX_AGENT_PROFILE:profile,ZENIX_AGENT_EVIDENCE:output,ZENIX_AGENT_URL:'http://127.0.0.1:'+http.address().port};
  delete env.ELECTRON_RUN_AS_NODE;
  await require('node:util').promisify(require('node:child_process').execFile)(require('electron'),[__filename],{env,timeout:90000,windowsHide:true});
});
}
