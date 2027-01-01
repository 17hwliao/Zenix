const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {promisify} = require('node:util');
const {execFile} = require('node:child_process');
const load = require('./fixtures/load-assistant-ts.cjs');
const pet = load(path.resolve('src/features/assistant/companion-reactions.ts'));
const {normalizeCompanionControl,companionPeekX} = load(path.resolve('src/features/assistant/app-companion.ts'));

test('Zenbot directives are streamed invisibly and normalized without side effects',()=>{
  assert.equal(pet.characterExpressions.length,19);
  assert.equal(pet.characterMotions.length,17);
  assert.equal(Object.keys(pet.skinLabels).length,7);
  const tags='[[action:dance,expression:happy]][[expression:excited]][[control:skin=qwen,scale=1.66,peek=right]]';
  for(let i=0;i<=tags.length;i++)assert.equal(pet.visibleCharacterReply('你好'+tags.slice(0,i)),'你好');
  const {reaction,text,control}=pet.parseCharacterReply('你好'+tags);
  assert.equal(text,'你好');
  assert.equal(reaction.motion,'dance');
  assert.equal(reaction.expression,'excited');
  assert.deepEqual(control,{skin:'qwen',scale:1.4,peek:'right'});
  assert.equal(pet.parseCharacterReply('[[zenbot:happy:peek]]').reaction.motion,'peek');
  assert.equal(pet.parseCharacterReply('[[action:constructor]][[expression:__proto__]]').reaction,undefined);
  assert.deepEqual(normalizeCompanionControl({skin:'constructor',scale:NaN,hidden:'false',roaming:1,peek:'top'}),{});
  assert.equal(normalizeCompanionControl({scale:.01}).scale,.4);
  assert.equal(normalizeCompanionControl({scale:.854}).scale,.85);
  const box={width:390,bodyWidth:100};
  assert.equal(companionPeekX('left',box),-43);
  assert.equal(companionPeekX('right',box),333);
});

test('both scale endpoints survive native figure writes and reloads',async t=>{
  const {Assistant}=require('../electron/runtime/assistant.cjs');
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'zenbot-scale-'));
  t.after(()=>fs.rm(folder,{recursive:true,force:true}));
  const host=new Assistant({folder});
  t.after(()=>host.close());
  for(const scale of [.4,1.4]){
    await host.invoke({action:'figure',figure:'zenbot',scale,wandering:false,scheme:'qwen'});
    const restored=new Assistant({folder});
    await restored.load();
    assert.equal(restored.figure.scale,scale);
    assert.equal(restored.figure.wandering,false);
    restored.close();
  }
  await assert.rejects(host.invoke({action:'figure',figure:'zenbot',scale:1.41}));
});

test('Electron local menu, long press, controls, rig playback and five mobile buttons',async t=>{
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'zenbot-controls-'));
  const {createServer}=await import('vite');
  const entry='scripts/fixtures/ZenbotUpgradesFixture.tsx';
  const vite=await createServer({cacheDir:path.join(folder,'vite'),optimizeDeps:{entries:[entry]},
    server:{middlewareMode:true,watch:null,hmr:false,ws:false},logLevel:'error'});
  const http=require('node:http').createServer(async(req,res)=>{
    if(req.url!=='/') return vite.middlewares(req,res);
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'");
    res.end(await vite.transformIndexHtml('/','<!doctype html><html lang="zh"><body><div id="root"></div><div id="pet"></div><script type="module" src="/'+entry+'"></script></body></html>'));
  });
  t.after(async()=>{
    await vite.close();
    await new Promise(resolve=>http.close(resolve));
    await fs.rm(folder,{recursive:true,force:true,maxRetries:5});
  });
  await new Promise(resolve=>http.listen(0,'127.0.0.1',resolve));
  const env={...process.env,ZENBOT_PROFILE:folder,ZENBOT_URL:'http://127.0.0.1:'+http.address().port+'/'};
  delete env.ELECTRON_RUN_AS_NODE;
  const {stdout}=await promisify(execFile)(require('electron'),[path.resolve('scripts/fixtures/ElectronZenbotUpgrades.cjs')],
    {env,windowsHide:true,timeout:90000}).catch(e=>{throw Error([e.message,e.stdout,e.stderr].join('\n'));});
  assert.match(stdout,/ZENBOT_UPGRADES_PASS/);
  t.diagnostic(stdout.trim());
});
