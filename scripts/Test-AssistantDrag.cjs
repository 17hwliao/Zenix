const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const load=require('./fixtures/load-assistant-ts.cjs');
test('legacy figures migrate silently and seven schemes persist with the single supported outfit',async t=>{
 const {Assistant}=require('../electron/runtime/assistant.cjs');
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'zenix-figure-migration-'));t.after(()=>fs.rm(folder,{recursive:true,force:true}));
 for(const id of ['whale','xingyin','zenbot']){
  await fs.writeFile(path.join(folder,'assistant-figure.v1.json'),JSON.stringify({schemaVersion:2,id,scale:.8,wandering:false}));
  const migrated=new Assistant({folder});await migrated.loadFigure();assert.equal(migrated.figure.id,'zenbot');assert.equal(migrated.figure.scheme,'aurora');assert.equal(migrated.figure.outfit,'default');assert.equal(migrated.figureError,undefined);assert.equal(migrated.figure.wandering,false);
  assert.equal(JSON.parse(await fs.readFile(path.join(folder,'assistant-figure.v1.json'),'utf8')).id,'zenbot');
 }
 const assistant=new Assistant({folder});await assistant.loadFigure();
 for(const scheme of ['aurora','crimson','claude','qwen','minimax','harness','chatgpt']){
  await assistant.invoke({action:'figure',figure:'zenbot',scheme,outfit:'default',scale:.7,wandering:false});
  const reopened=new Assistant({folder});await reopened.loadFigure();assert.equal(reopened.figure.scheme,scheme);assert.equal(reopened.figure.outfit,'default');
 }
 await assistant.invoke({action:'figure',figure:'xingyin',scheme:'invalid',outfit:'invalid',scale:.7});assert.equal(assistant.figure.id,'zenbot');assert.equal(assistant.figure.scheme,'aurora');assert.equal(assistant.figure.outfit,'default');
 await assert.rejects(assistant.invoke({action:'figure',figure:'whale',scale:.7}),/无效/);
});
test('19-part rig and seven complete skins expose only the 15 supported motions',async()=>{
 const base=path.resolve('public/assistant/zenbot/rig'),manifest=JSON.parse(await fs.readFile(path.join(base,'manifest.json'),'utf8'));
 const expected=['stand','jump','hop','look','turn','nod','shake','spin','sit','walk','run','wave','bow','shiver','flap'];
 assert.equal(manifest.parts.length,19);assert.deepEqual(manifest.parts.find(p=>p.id==='sit_full').box,[12.26,3.52,231.49,253.3]);assert.equal(Object.keys(manifest.expressions).length,19);assert.deepEqual(Object.keys(manifest.motions),expected);assert.equal(manifest.schemes.length,7);
 for(const scheme of manifest.schemes){for(const item of [...manifest.parts,...Object.values(manifest.expressions)])await fs.access(path.join(base,scheme.dir,item.file));}
 await assert.rejects(fs.access(path.resolve('public/assistant/whale')),{code:'ENOENT'});await assert.rejects(fs.access(path.join(base,'_build')),{code:'ENOENT'});
 const {characterMotions,parseCharacterReply,validReaction}=load(path.resolve('src/features/assistant/companion-reactions.ts'));
 assert.deepEqual([...characterMotions],[...expected,'peek','dance']);
 for(const motion of ['dizzy','sleep']){assert.equal(parseCharacterReply(`hello[[zenbot:happy:${motion}]]`).reaction,undefined);assert.equal(validReaction({id:'legacy',expression:'happy',motion,expiresAt:Date.now()+3000}),false);}
 const {companionLandingReaction,companionRestPolicy}=load(path.resolve('src/features/assistant/app-companion.ts'));assert.equal(companionRestPolicy.willSleep,false);assert.deepEqual(companionLandingReaction(700),{expression:'flustered',motion:'shiver'});assert.deepEqual(companionLandingReaction(150),{expression:'happy',motion:'hop'});
});
test('real Electron validates transparent margins, drag threshold, impacts and atomic skins',{skip:process.platform!=='win32'},async t=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'zenix-hitbox-')),{createServer}=await import('vite');
 const http=require('node:http').createServer(),vite=await createServer({cacheDir:path.join(folder,'vite'),optimizeDeps:{entries:['scripts/fixtures/app-companion.html']},server:{middlewareMode:true,hmr:{server:http}},logLevel:'error'});http.on('request',vite.middlewares);await new Promise(r=>http.listen(0,'127.0.0.1',r));
 t.after(async()=>{http.closeAllConnections();await vite.close();await new Promise(r=>http.close(r));await fs.rm(folder,{recursive:true,force:true});});
 const env={...process.env,ZENIX_TEST_USER_DATA:folder,ZENIX_TEST_UI_URL:`http://127.0.0.1:${http.address().port}/scripts/fixtures/app-companion.html`};delete env.ELECTRON_RUN_AS_NODE;
 const {stdout,stderr}=await require('node:util').promisify(require('node:child_process').execFile)(require('electron'),[path.join(__dirname,'fixtures/ElectronZenbotAlignment.cjs')],{env,windowsHide:true,timeout:90000}).catch(e=>{throw Error(`${e.message}\n${e.stdout||''}\n${e.stderr||''}`);});
 assert.match(stdout,/ZENBOT_ALIGNMENT_PASS/,stderr);
});
