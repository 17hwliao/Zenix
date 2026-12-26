const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),{execFile}=require('node:child_process'),{promisify}=require('node:util');
const rules=require('../src/features/space/model.cjs');
const song=(id,artist='歌手')=>({id,title:'歌曲 '+id,artist,duration:120,source:'custom',providerId:'fixture',remoteId:id,path:'',audioUrl:''});
const empty=()=>({liked:[],favorites:[],history:[],playlists:[]});
test('space bookmarks are bounded references, strip URLs and preserve independent zone membership',()=>{
 const track={...song('a'),audioUrl:'https://secret.test/?token=secret',path:'C:/secret',headers:{Authorization:'secret'}};
 const state=rules.clean({motion:'light',bookmarks:[{id:'b',name:'周末',selectedId:'a',camera:{x:40,y:-90,scale:99},tracks:[track]}],zones:[{id:'z',name:'通勤',trackIds:['a','a']}]});
 assert.equal(state.bookmarks[0].camera.scale,2.5);assert.deepEqual(state.zones[0].trackIds,['a']);assert(!JSON.stringify(state).includes('secret'));assert.equal(track.audioUrl,'https://secret.test/?token=secret');assert.equal(state.motion,'light');assert.equal(rules.clean({bookmarks:Array(50).fill(state.bookmarks[0])}).bookmarks.length,30);
});
test('roam exclusions distinguish exact versions, songs and artists and scope cannot leak into other playlists',()=>{
 const a=song('a'),b={...a,id:'b',remoteId:'b'},other=song('other','其他歌手'),personal={...empty(),playlists:[{id:'one',tracks:[a]},{id:'two',tracks:[other]}]};
 let prefs=rules.clean({roaming:{scope:'playlist',playlistId:'one',excluded:[{kind:'version',key:rules.versionKey(a)}]}}).roaming;
 assert.equal(rules.allows(a,prefs,personal),false);assert.equal(rules.allows(b,prefs,personal),true);assert.equal(rules.allows(other,prefs,personal),false);
 prefs=rules.clean({roaming:{excluded:[{kind:'song',key:rules.songKey(a)}]}}).roaming;assert.equal(rules.allows(b,prefs,personal),false);
 prefs=rules.clean({roaming:{excluded:[{kind:'artist',key:rules.normal('其他歌手')}]}}).roaming;assert.equal(rules.allows(other,prefs,personal),false);assert.equal(rules.allows(a,prefs,personal),true);
 const yonezu=song('y1','米津玄师'),nicholas=song('n1','谢霆锋');
 const focused=rules.clean({roaming:{preferredArtists:['米津玄师','米津玄师']}}).roaming;
 assert.deepEqual(focused.preferredArtists,['米津玄师']);
 assert.equal(rules.allows(yonezu,focused,personal),true);
 assert.equal(rules.allows(nicholas,focused,personal),false,'preferredArtists blocks unrelated stranger artists');
});
test('discovery preference and recent-artist avoidance actually change ordering while defaults are stable',()=>{
 const known=song('known','熟悉歌手'),fresh=song('fresh','新歌手'),personal={...empty(),liked:[known]};
 assert.equal(rules.order([known,fresh],rules.clean({roaming:{discovery:1}}).roaming,personal)[0].id,'fresh');
 assert.equal(rules.order([known,fresh],rules.clean({roaming:{discovery:0}}).roaming,personal)[0].id,'known');const soft=rules.clean({roaming:{excluded:[{kind:'song',effect:'reduce',key:rules.songKey(known)}]}}).roaming;assert.equal(rules.allows(known,soft,personal),true,'less often is not a ban');assert.equal(rules.order([known,fresh],soft,personal)[0].id,'fresh');
 assert.equal(rules.order([known,fresh],rules.clean({roaming:{discovery:0,artistGap:1}}).roaming,personal,[rules.normal(known.artist)])[0].id,'fresh');
});
test('production roaming branch leaves current audio untouched and returns to retained route after heard quota',async()=>{
 const vm=require('node:vm'),ts=require('typescript'),engine=require('../electron/roaming-engine.cjs');
 const historyFile=path.resolve(__dirname,'../src/core/roamingHistory.ts'),historyModule={exports:{}};vm.runInNewContext(ts.transpileModule(await fs.readFile(historyFile,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{module:historyModule,exports:historyModule.exports});
 const lifecycle=new Set(),updates=new Set(),seen=new Set(),searched=[];let navigation;
 const player={snapshot:{repeat:'all',playing:false,position:0,duration:120,queue:[],queueIndex:-1},subscribeLifecycle(fn){lifecycle.add(fn);return()=>lifecycle.delete(fn);},subscribe(fn){updates.add(fn);return()=>updates.delete(fn);},setNavigationHandler(fn){navigation=fn;},setResumeHandler(){},setRepeat(value){this.snapshot.repeat=value;},pause(internal){this.snapshot.playing=false;for(const fn of lifecycle)fn({type:internal?'pause':'pause-request',track:this.snapshot.track});},retainCurrentTrack(){},syncRoamingQueue(){},async playTrack(track,queue){this.snapshot={...this.snapshot,track,queue,playing:true};for(const fn of lifecycle)fn({type:'audible',track});for(const fn of updates)fn(this.snapshot);},async play(){this.snapshot.playing=true;},toggle(){}};
 class Ledger{async load(){return engine.createState();}async save(state){Object.keys(state.seen).forEach(id=>seen.add(id));}async unseen(rows){return rows.filter(track=>!seen.has(engine.identity(track)));}}
 const main={exports:{}},file=path.resolve(__dirname,'../src/core/roaming.ts'),sources={list:async()=>[{id:'fixture',enabled:true,manifest:{capabilities:['search']}}],search:async(_source,keyword)=>{searched.push(keyword);return {items:Array.from({length:15},(_,i)=>song((keyword==='临时艺人'?'branch-':'normal-')+i,keyword==='临时艺人'?'临时艺人':'原艺人')),nextCursor:null};}};
 vm.runInNewContext(ts.transpileModule(await fs.readFile(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{module:main,exports:main.exports,require(name){if(name==='../features/space/state')return {rules,readSpace:()=>rules.clean()};if(name==='./player')return {player};if(name==='./roamingHistory')return historyModule.exports;if(name==='./roamingStore')return {RoamingStore:Ledger};if(name==='./roamingEngine')return engine;if(name==='./sourceDeadline')return {sourceDeadline:async work=>work(),sourceRequest:async work=>work('fixture')};throw Error(name);},window:{yzqxy:{sources}},performance,AbortController,Set,Map,console});
 const roaming=main.exports.roaming,stop=roaming.connect();try{roaming.setPersonal({...empty(),liked:[song('seed','原艺人')]});await roaming.start();await new Promise(resolve=>setImmediate(resolve));const original=player.snapshot.track.id;await roaming.feature({edit:'branch',track:song('seed2','临时艺人'),count:1});assert.equal(player.snapshot.track.id,original,'branch setting cannot interrupt current audio');await navigation('next');await new Promise(resolve=>setImmediate(resolve));assert.match(player.snapshot.track.id,/branch-/);assert(searched.includes('临时艺人'));await navigation('next');await new Promise(resolve=>setImmediate(resolve));assert.match(player.snapshot.track.id,/normal-/,'retained normal candidates resume after one heard branch song');}finally{stop();}
});
test('Android production space settings and filtering execute on JVM',async t=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'zenix-space-'));t.after(()=>fs.rm(folder,{recursive:true,force:true}));
 const home=process.env.JAVA_HOME||'C:/Program Files/Android/Android Studio/jbr',bin=name=>path.join(home,'bin',name+(process.platform==='win32'?'.exe':''));let jar;
 const cache=path.join(process.env.GRADLE_USER_HOME||path.join(os.homedir(),'.gradle'),'caches/modules-2/files-2.1/org.json/json/20250517');const children=await fs.readdir(cache).catch(error=>{if(error.code==='ENOENT')return [];throw error;});for(const child of children){const candidate=path.join(cache,child,'json-20250517.jar');try{await fs.access(candidate);jar=candidate;break;}catch(error){if(error.code!=='ENOENT')throw error;}}
 if(!jar){jar=path.join(folder,'json-20250517.jar');const response=await fetch('https://repo.maven.apache.org/maven2/org/json/json/20250517/json-20250517.jar');assert(response.ok,`fixed JSON runtime download failed: HTTP ${response.status}`);await fs.writeFile(jar,Buffer.from(await response.arrayBuffer()));}
 const source=path.resolve(__dirname,'../android/app/src/main/java/com/zenix/musicplayer');await promisify(execFile)(bin('javac'),['-cp',jar,'-d',folder,path.join(source,'Json.java'),path.join(source,'SpaceFeatureCommands.java'),path.join(source,'SpaceFeatureFormat.java'),path.join(__dirname,'fixtures/SpaceFeaturesCheck.java')],{timeout:30000,windowsHide:true});const result=await promisify(execFile)(bin('java'),['-cp',folder+path.delimiter+jar,'com.zenix.musicplayer.SpaceFeaturesCheck'],{timeout:15000,windowsHide:true});assert.match(result.stdout,/SPACE_FEATURES_PASS/);
});
test('actual desktop and mobile canvases filter zones and restore bookmark geometry without playback',{skip:process.platform!=='win32'},async t=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'zenix-space-ui-'));t.after(()=>fs.rm(folder,{recursive:true,force:true}));const {createServer}=await import('vite'),http=require('node:http').createServer();const server=await createServer({cacheDir:path.join(folder,'vite'),optimizeDeps:{entries:['scripts/fixtures/space-features.html']},server:{middlewareMode:true,hmr:false},logLevel:'error'});http.on('request',server.middlewares);await new Promise(resolve=>http.listen(0,'127.0.0.1',resolve));t.after(async()=>{await server.close();await new Promise(resolve=>http.close(resolve));});const env={...process.env,ZENIX_TEST_USER_DATA:folder,ZENIX_TEST_UI_URL:`http://127.0.0.1:${http.address().port}/scripts/fixtures/space-features.html`};delete env.ELECTRON_RUN_AS_NODE;const {stdout,stderr}=await promisify(execFile)(require('electron'),[path.join(__dirname,'fixtures/ElectronSpaceFeaturesUi.cjs')],{env,timeout:60000,windowsHide:true});assert.match(stdout,/SPACE_FEATURES_UI_PASS/,stderr);
});

test('keyword alternatives match title, artist and album, with one penalty per rule',()=>{
 const prefs=rules.clean({roaming:{excluded:[{kind:'keyword',key:'dj|串烧||-'}]}}).roaming;
 const remix={...song('1'),title:'D.J.',artist:'DJ',album:'热歌串烧'},other=song('2');
 for(const field of ['title','artist','album'])assert.equal(rules.allows({...other,[field]:remix[field]},prefs),false);
 assert.equal(rules.allows(other,prefs),true);
 prefs.excluded[0].effect='reduce';
 assert.equal(rules.allows(remix,prefs),true);
 const ordered=rules.order([remix,...Array.from({length:60},()=>other)],prefs);
 assert.equal(ordered.indexOf(remix),49);
});
test('space settings never open a system select',async()=>{
 for(const file of ['RoamingControls','SpaceFeaturesPanel'])assert.doesNotMatch(await fs.readFile(path.join(__dirname,'../src/features/space',file+'.tsx'),'utf8'),/<select\b/i);
});
