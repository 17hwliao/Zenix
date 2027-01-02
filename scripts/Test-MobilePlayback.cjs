const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),fsp=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {execFile}=require('node:child_process'),{promisify}=require('node:util');
async function temporary(t){const folder=await fsp.mkdtemp(path.join(os.tmpdir(),'zenix-mobile-playback-'));t.after(()=>fsp.rm(folder,{recursive:true,force:true}));return folder;}
test('Android production source lanes, state-driven completion, priority, cache decisions and idempotent saves on JVM',async t=>{
  const nativeRoot=path.resolve(__dirname,'../android/app/src/main/java/com/zenix/musicplayer');
  const runtimeSource=fs.readFileSync(path.join(nativeRoot,'ZenixRuntime.java'),'utf8');
  const pluginSource=fs.readFileSync(path.join(nativeRoot,'ZenixNativePlugin.java'),'utf8');
  const sourceSource=fs.readFileSync(path.join(nativeRoot,'MusicSources.java'),'utf8');
  assert.match(runtimeSource,/observer\.publishProgress\(progress\)/);
  assert.doesNotMatch(runtimeSource,/private final Runnable tick[\s\S]*observer\.publish\(Json\.obj\("storageError"[\s\S]*main\.postDelayed\(this,750\)/);
  assert.match(pluginSource,/notifyListeners\("playbackProgress"/);
  assert.match(sourceSource,/JSONObject searchForUi\(/);
  assert.match(sourceSource,/SearchResultCache searchCache/);
  assert.match(sourceSource,/putIfCurrent\(cacheKey,result/);
  assert.match(sourceSource,/boundedArtwork\(data\)/);
  assert.doesNotMatch(sourceSource,/normalize\(keyword\.trim\(\),java\.text\.Normalizer\.Form\.NFKC\)\.toLowerCase/,'search cache keys preserve provider-sensitive letter case');
  assert.match(sourceSource,/artworkValidation/);
  const mobilePlayer=fs.readFileSync(path.resolve(__dirname,'../src/mobile/Player.tsx'),'utf8');
  assert.match(mobilePlayer,/track\.coverHint/,'mobile bridge in-flight coalescing includes the remote cover identity');
  assert.match(mobilePlayer,/data-track-id=\{track\?\.id\}/,'seek ownership is observable at the rendered control');
  assert.match(mobilePlayer,/\['Home','End','PageUp','PageDown'\]\.includes\(event\.key\)/,'all native range keys commit their selected value');
  assert.match(mobilePlayer,/progress\.trackId === track\.id[\s\S]*progress\.selectionRevision === selectionRevision/,'the live clock and seek owner require matching track and selection revision');
  assert.match(mobilePlayer,/<div className="full-song" aria-hidden=\{pureLyrics\} inert=\{pureLyrics \|\| undefined\}/,'pure lyrics removes the visually hidden song block from focus');
  const focus=fs.readFileSync(path.resolve(__dirname,'../src/ui/useDialogFocus.ts'),'utf8');
  assert.match(focus,/node\.getClientRects\(\)\.length > 0/,'focus traps exclude display-hidden controls');
  assert.match(focus,/node\.closest\('\[inert\],\[aria-hidden="true"\]'\)/,'focus traps exclude inert and aria-hidden descendants');
  assert.match(focus,/document\.activeElement as HTMLElement \| null/,'a lazily mounted dialog captures its trigger before autofocus runs');
  assert.match(focus,/previous\?\.isConnected[\s\S]*previous\.focus/,'closing a dialog restores the captured trigger');
  const featureHost=fs.readFileSync(path.resolve(__dirname,'../src/features/featureHost.ts'),'utf8');
  assert.match(featureHost,/await command\('play',\{tracks:queue,index\}\);\s*const selected=await command<MobileSnapshot>\('snapshot'\);/,'handoff reads the authoritative snapshot after the lightweight play response');
  const openRecording=fs.readFileSync(path.resolve(__dirname,'../src/features/openRecording.ts'),'utf8');
  assert.match(openRecording,/await command\('play',\{tracks:queue,index:queue\.findIndex/,'bookmark playback still selects the requested recording');
  assert.match(openRecording,/selected=current&&recordingIdentity\(current\)===recordingIdentity\(song\)\?initial:await command<MobileSnapshot>\('snapshot'\)/,'bookmark playback reads selection revision from a snapshot');
  const mobileApp=fs.readFileSync(path.resolve(__dirname,'../src/mobile/MobileApp.tsx'),'utf8');
  assert.match(mobileApp,/pendingCursors: Record<string, string> = Object\.fromEntries\(candidates\.map\(source => \[source\.id, ''\]\)\)/,'an initial source failure leaves an empty cursor retry owner');
  assert.match(mobileApp,/Object\.hasOwn\(more, source\.id\)/,'append search retries every source key, including a failed initial request');
  assert.match(mobileApp,/playlistSource: string \| undefined = page === 'space' && modal !== 'catalog' \? collectionId : undefined/,'catalog playback outside the music space or opened from the full player cannot inherit a stale playlist source');
  assert.match(mobileApp,/play=\{\(song,tracks\)=>void play\(song,tracks,undefined\)\}/,'settings playback explicitly clears playlist ownership');
  assert.match(mobileApp,/playlistSource !== undefined\) return track;[\s\S]*delete clean\.playlistId/,'catalog queues remove historical playlist ownership carried by reused track objects');
  const folder=await temporary(t),javaHome=process.env.JAVA_HOME||'C:/Program Files/Android/Android Studio/jbr',bin=name=>path.join(javaHome,'bin',name+(process.platform==='win32'?'.exe':''));
  const cached=path.join(os.homedir(),'.gradle/caches/modules-2/files-2.1/org.json/json/20250517');let jar;
  if(fs.existsSync(cached))for(const child of fs.readdirSync(cached)){const candidate=path.join(cached,child,'json-20250517.jar');if(fs.existsSync(candidate)){jar=candidate;break;}}
  if(!jar){jar=path.join(folder,'json.jar');const response=await fetch('https://repo.maven.apache.org/maven2/org/json/json/20250517/json-20250517.jar');if(!response.ok)throw Error('JSON test runtime unavailable');await fsp.writeFile(jar,Buffer.from(await response.arrayBuffer()));}
  const jars=[jar];
  for(const [group,name,version]of [['com.squareup.okhttp3','okhttp','4.12.0'],['com.squareup.okio','okio-jvm','3.6.0'],['org.jetbrains.kotlin','kotlin-stdlib','2.2.10']]){
    const cache=path.join(os.homedir(),'.gradle/caches/modules-2/files-2.1',group,name,version);let found;
    if(fs.existsSync(cache))for(const child of fs.readdirSync(cache)){const candidate=path.join(cache,child,`${name}-${version}.jar`);if(fs.existsSync(candidate)){found=candidate;break;}}
    if(!found){found=path.join(folder,name+'.jar');const reply=await fetch(`https://repo.maven.apache.org/maven2/${group.replaceAll('.','/')}/${name}/${version}/${name}-${version}.jar`);assert(reply.ok);await fsp.writeFile(found,Buffer.from(await reply.arrayBuffer()));}jars.push(found);
  }
  const classpath=jars.join(path.delimiter);
  const root=nativeRoot;
  const service=await fsp.readFile(path.join(root,'PlaybackService.java'),'utf8'),signature='private void select(int at,boolean autoPlay)';
  const begin=service.indexOf(signature);assert(begin>=0,'production selection method missing');
  assert.match(service,/void remove\(String id\)[\s\S]*player\.clearMediaItems\(\)/,'removing the last queue item clears the stale decoder timeline');
  const open=service.indexOf('{',begin);let depth=1,end=open+1;
  // Ignore strings/comments while finding the method boundary; execute its body verbatim.
  const scan=service.slice(end).replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,value=>' '.repeat(value.length));
  for(let index=0;index<scan.length&&depth;index++,end++){if(scan[index]==='{')depth++;else if(scan[index]==='}')depth--;}
  assert.equal(depth,0,'production selection method is unbalanced');
  const template=await fsp.readFile(path.join(__dirname,'fixtures/PlaybackSelectionCheck.java'),'utf8');
  const selection=path.join(folder,'PlaybackSelectionCheck.java');await fsp.writeFile(selection,template.replace('/* PRODUCTION_SELECT_METHOD */',service.slice(begin,end)).replace('/* PRODUCTION_SKIP_METHOD */',productionMethod('private boolean skipUnavailableReplacement()')).replace('/* PRODUCTION_POLICY_METHOD */',productionMethod('void refreshReplacementPolicy(')));
  function productionMethod(signature,text=service){const begin=text.indexOf(signature);assert(begin>=0,'production method missing: '+signature);const open=text.indexOf('{',begin);let depth=1,end=open+1;const scan=text.slice(end).replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,value=>' '.repeat(value.length));for(let i=0;i<scan.length&&depth;i++,end++){if(scan[i]==='{')depth++;else if(scan[i]==='}')depth--;}assert.equal(depth,0);return text.slice(begin,end);}
  let loading=await fsp.readFile(path.join(__dirname,'fixtures/PlaybackLoadingCheck.java'),'utf8');
  for(const [marker,signature]of [['PLAYER_ERROR','public void onPlayerError(PlaybackException failure)'],['RECOVERY','private void beginRecovery()'],['SHORT_AUDIO','private boolean rejectShortAudio()']])loading=loading.replace('/* PRODUCTION_'+marker+'_METHOD */',productionMethod(signature));
  const loadingFile=path.join(folder,'PlaybackLoadingCheck.java');await fsp.writeFile(loadingFile,loading);
  const sources=['Json','SourceShare','SourceEngineLane','PlaybackSourcePlan','AudioCachePlan','PersonalCollections','SourceDiagnostics','SearchResultCache','MusicSources','BackgroundFiles','QueueEdits','PlaylistBatch','ReplacementRules','PlaylistReplacement','PlaybackPreferences','RoamingHistory','BackupFormat','PersonalFeatureFormat','FeatureSettingsFormat','SpaceFeatureFormat','NetworkPreferences'].map(name=>path.join(root,name+'.java'));
  sources.push(path.join(__dirname,'fixtures/RoamingReplayCheck.java'));
  sources.push(path.join(root,'OfflineTaskIdentity.java'));
  sources.push(path.join(__dirname,'fixtures/MobileRuntimeContractCheck.java'));
  const privateStore=await fsp.readFile(path.join(root,'PrivateStore.java'),'utf8');
  assert.match(fs.readFileSync(path.resolve(__dirname,'../src/mobile/native.ts'),'utf8'),/cache:\s*\{[^}]*enabled:\s*true/,'bridge initial cache state defaults enabled');
  const preemptionFile=path.join(folder,'PlaybackPreemptionCheck.java');
  let preemption=await fsp.readFile(path.join(__dirname,'fixtures/PlaybackPreemptionCheck.java'),'utf8');
  preemption=preemption.replace('/* RESOLUTION_EXECUTORS */',productionMethod('private static ExecutorService newResolutionExecutor()')+'\n'+service.match(/private final ExecutorService resolver=[^;]+;/)[0]+'\n'+service.match(/private final ExecutorService cacheExecutor=[^;]+;/)[0]);
  preemption=preemption.replace('/* CACHE_DEFAULTS */','private boolean cacheEnabled='+service.match(/cacheEnabled=([^;,]+)/)[1]+';\n'+productionMethod('private static JSONObject defaults()',privateStore)+'\nstatic boolean savedCacheEnabled(JSONObject saved){boolean cacheEnabled=false;'+service.match(/cacheEnabled=saved\.optBoolean\("cacheEnabled",[^;]+;/)[0]+'return cacheEnabled;}');
  for(const [marker,signature]of [['SELECT','private void select(int at,boolean autoPlay)'],['RESOLVE_NEXT','private void resolveNext(long token)'],['CANCEL_RESOLUTION','private void cancelResolution()']])preemption=preemption.replace('/* '+marker+' */',productionMethod(signature));
  await fsp.writeFile(preemptionFile,preemption);sources.push(preemptionFile);
  const contract=path.join(folder,'MobilePlaybackContractCheck.java');await fsp.writeFile(contract,(await fsp.readFile(path.join(__dirname,'fixtures/MobilePlaybackContractCheck.java'),'utf8')).replace('/* PRODUCTION_TRACK_CLEANING */',productionMethod('static JSONObject cleanTrack(',privateStore)+'\n'+productionMethod('static JSONObject queueTrack(',privateStore)+'\n'+productionMethod('synchronized boolean offlinePinned(',privateStore)+'\n'+productionMethod('synchronized JSONObject offlineNetworkPolicy(',privateStore)));
  const replacement=path.join(folder,'ReplacementContractCheck.java');await fsp.writeFile(replacement,(await fsp.readFile(path.join(__dirname,'fixtures/ReplacementContractCheck.java'),'utf8')).replace('/* PRODUCTION_CACHE_METHODS */',productionMethod('private JSONObject reusableCache(')+'\n'+productionMethod('boolean completeCachedForInspection(')+'\n'+productionMethod('private JSONObject completePreviewCache(')+'\n'+productionMethod('JSONObject completeKaraokeCache(')).replace('/* PRODUCTION_PERSONAL_METHODS */',productionMethod('JSONObject personal(String action,JSONObject args,java.util.function.BooleanSupplier cancel)',privateStore)+'\n'+productionMethod('private JSONObject mutatePersonal(',privateStore)));
  const tick=path.join(folder,'PracticeTickCheck.java');await fsp.writeFile(tick,`package com.zenix.musicplayer;public class PracticeTickCheck{static class Decoder{boolean playing;boolean isPlaying(){return playing;}}Decoder player=new Decoder(),previewPlayer;double practiceStart=-1;${productionMethod('private boolean practiceTickNeeded()')}public static void main(String[]args){PracticeTickCheck t=new PracticeTickCheck();if(t.practiceTickNeeded())throw new AssertionError("idle must not tick");t.practiceStart=0;if(t.practiceTickNeeded())throw new AssertionError("paused practice must not tick");t.player.playing=true;if(!t.practiceTickNeeded())throw new AssertionError("playing practice must tick");t.player.playing=false;t.previewPlayer=new Decoder();if(t.practiceTickNeeded())throw new AssertionError("loading preview must not tick");t.previewPlayer.playing=true;if(!t.practiceTickNeeded())throw new AssertionError("playing preview must tick");System.out.println("PRACTICE_TICK_PASS");}}`);sources.push(tick);
  const seekCheck=path.join(folder,'SeekOwnershipCheck.java');await fsp.writeFile(seekCheck,`package com.zenix.musicplayer;import org.json.*;public class SeekOwnershipCheck{JSONObject track;long generation=4,resumePosition;Decoder player=new Decoder();Runtime runtime=new Runtime();void stopPreview(boolean restore){}JSONObject state(){return Json.obj("duration",200);}static class Decoder{long position;int getMediaItemCount(){return 1;}void seekTo(long value){position=value;}}static class Runtime{void emit(){}}${productionMethod('static String recordingIdentity(')}${productionMethod('void seek(double seconds){')}${productionMethod('void seek(double seconds,JSONObject expected)')}public static void main(String[]args)throws Exception{SeekOwnershipCheck test=new SeekOwnershipCheck();test.track=Json.obj("id","song","source","custom","providerId","source","remoteId","recording");JSONObject expected=Json.obj("id","song","selectionRevision",4,"recordingIdentity",recordingIdentity(test.track));test.seek(30,expected);if(test.player.position!=30000)throw new AssertionError("current owner may seek");test.generation++;boolean rejected=false;try{test.seek(90,expected);}catch(Exception failure){rejected=true;}if(!rejected||test.player.position!=30000)throw new AssertionError("old owner changed new selection");test.generation=4;Json.put(test.track,"playbackRecording",Json.obj("id","other","source","custom","providerId","other-provider","remoteId","recording"));rejected=false;try{test.seek(90,expected);}catch(Exception failure){rejected=true;}if(!rejected||test.player.position!=30000)throw new AssertionError("other recording was changed");System.out.println("SEEK_OWNERSHIP_PASS");}}`);sources.push(seekCheck);
  const progressCheck=path.join(folder,'ProgressIdentityCheck.java');await fsp.writeFile(progressCheck,`package com.zenix.musicplayer;import org.json.*;public class ProgressIdentityCheck{JSONObject track=Json.obj("id","song-b","duration",180);long generation=7,resumePosition;int index=2;String quality="high";boolean wanted=true;Decoder player=new Decoder();static class Player{static final int STATE_BUFFERING=2;}static class Decoder{boolean isPlaying(){return true;}int getPlaybackState(){return Player.STATE_BUFFERING;}int getMediaItemCount(){return 1;}long getCurrentPosition(){return 24000;}long getDuration(){return 180000;}}String cacheStatus(){return "complete";}${productionMethod('static String recordingIdentity(')}${productionMethod('JSONObject progress(){')}public static void main(String[]args){ProgressIdentityCheck test=new ProgressIdentityCheck();JSONObject value=test.progress();if(!value.optString("trackId").equals("song-b")||value.optInt("queueIndex")!=2||value.optLong("selectionRevision")!=7||!value.optString("recordingIdentity").equals(recordingIdentity(test.track))||!value.optBoolean("buffering")||Math.abs(value.optDouble("position")-24)>.001)throw new AssertionError("progress event must carry current ownership and buffering state");test.track=null;test.index=9;value=test.progress();if(!value.optString("trackId").isEmpty()||value.optInt("queueIndex")!=-1||!value.optString("recordingIdentity").isEmpty())throw new AssertionError("empty playback must not publish stale track ownership");System.out.println("PROGRESS_IDENTITY_PASS");}}`);sources.push(progressCheck);
  sources.push(replacement);
  sources.push(selection,loadingFile);
  sources.push(contract);
  for(const name of ['android/net/Network.java','android/net/NetworkCapabilities.java','android/net/ConnectivityManager.java','android/content/Context.java','android/os/SystemClock.java','android/util/Base64.java','android/util/AtomicFile.java','android/graphics/Bitmap.java','android/graphics/BitmapFactory.java'])sources.push(path.join(__dirname,'fixtures/mobile-playback-stubs',name));
  await promisify(execFile)(bin('javac'),['-cp',classpath,'-d',folder,...sources],{timeout:30000,windowsHide:true});
  const runtime=folder+path.delimiter+classpath;
  const {stdout}=await promisify(execFile)(bin('java'),['-cp',runtime,'com.zenix.musicplayer.MobilePlaybackContractCheck',folder],{timeout:15000,windowsHide:true});assert.match(stdout,/MOBILE_PLAYBACK_CONTRACT_PASS/);
  const selected=await promisify(execFile)(bin('java'),['-cp',runtime,'com.zenix.musicplayer.PlaybackSelectionCheck'],{timeout:15000,windowsHide:true});assert.match(selected.stdout,/PLAYBACK_SELECTION_PASS/);
  const preempted=await promisify(execFile)(bin('java'),['-cp',runtime,'com.zenix.musicplayer.PlaybackPreemptionCheck',folder],{timeout:15000,windowsHide:true});assert.match(preempted.stdout,/PLAYBACK_PREEMPTION_PASS/);t.diagnostic(preempted.stdout.trim());
  const bounded=await promisify(execFile)(bin('java'),['-cp',runtime,'com.zenix.musicplayer.PlaybackLoadingCheck'],{timeout:15000,windowsHide:true});assert.match(bounded.stdout,/PLAYBACK_LOADING_PASS/);
  const replaced=await promisify(execFile)(bin('java'),['-cp',runtime,'com.zenix.musicplayer.ReplacementContractCheck',folder],{timeout:15000,windowsHide:true});assert.match(replaced.stdout,/REPLACEMENT_CONTRACT_PASS/);
  const replayed=await promisify(execFile)(bin('java'),['-cp',runtime,'com.zenix.musicplayer.RoamingReplayCheck'],{timeout:15000,windowsHide:true});assert.match(replayed.stdout,/ROAMING_REPLAY_PASS/);
  const ticked=await promisify(execFile)(bin('java'),['-cp',runtime,'com.zenix.musicplayer.PracticeTickCheck'],{timeout:15000,windowsHide:true});assert.match(ticked.stdout,/PRACTICE_TICK_PASS/);
  const sought=await promisify(execFile)(bin('java'),['-cp',runtime,'com.zenix.musicplayer.SeekOwnershipCheck'],{timeout:15000,windowsHide:true});assert.match(sought.stdout,/SEEK_OWNERSHIP_PASS/);
  const progressed=await promisify(execFile)(bin('java'),['-cp',runtime,'com.zenix.musicplayer.ProgressIdentityCheck'],{timeout:15000,windowsHide:true});assert.match(progressed.stdout,/PROGRESS_IDENTITY_PASS/);
  const runtimeContract=await promisify(execFile)(bin('java'),['-cp',runtime,'com.zenix.musicplayer.MobileRuntimeContractCheck'],{timeout:15000,windowsHide:true});assert.match(runtimeContract.stdout,/MOBILE_RUNTIME_CONTRACT_PASS/);
});
test('real React mobile UI: queue management, poster search and animated focus/enlargement, saves, sources and cache',{skip:process.platform!=='win32'},async t=>{
  const folder=await temporary(t);const {createServer}=await import('vite'),httpServer=require('node:http').createServer();
  // Acceptance drives one fixed page. Development reloads (including dependency
  // rediscovery or unrelated generated HTML) must not reset its fixture data.
  const server=await createServer({cacheDir:path.join(folder,'vite-cache'),optimizeDeps:{entries:['scripts/fixtures/mobile-playback-ui.html']},plugins:[{name:'mobile-native-fixture',enforce:'pre',resolveId(source,importer){if((importer?.includes('/src/mobile/')&&source==='./native')||source.endsWith('/mobile/native'))return path.resolve(__dirname,'fixtures/MobileNative.ts');if(source.endsWith('/ZenixIntro'))return path.resolve(__dirname,'fixtures/MobileIntro.tsx');}}],server:{middlewareMode:true,hmr:false},logLevel:'error'});
  // Serve one plain fixture document so Vite never injects its development HMR
  // client. This acceptance test owns all DOM state and must not reset itself
  // when a detached WebSocket retries.
  const fixtureHtml='<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/MobilePlaybackUi.tsx"></script></body></html>';
  httpServer.on('request',(request,response)=>{
    if(request.url==='/fixture.html'){
      response.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
      response.end(fixtureHtml);
      return;
    }
    server.middlewares(request,response,()=>{response.statusCode=404;response.end('Not found');});
  });await new Promise(resolve=>httpServer.listen(0,'127.0.0.1',resolve));t.after(async()=>{await server.close();await new Promise(resolve=>httpServer.close(resolve));});
  const env={...process.env,ZENIX_TEST_USER_DATA:folder,ZENIX_TEST_UI_URL:`http://127.0.0.1:${httpServer.address().port}/fixture.html`};delete env.ELECTRON_RUN_AS_NODE;
  const {stdout,stderr}=await promisify(execFile)(require('electron'),[path.join(__dirname,'fixtures/ElectronMobilePlaybackUi.cjs')],{env,timeout:150000,windowsHide:true});assert.match(stdout,/MOBILE_PLAYBACK_UI_PASS/,stderr);
  const transition=stdout.match(/DETAIL_TRANSITION (.+)/);if(transition)t.diagnostic('Chromium fixture detail transition: '+transition[1]);
const output=path.resolve(__dirname,'../release/regression');await fsp.mkdir(output,{recursive:true});for(const name of ['mobile-neon-home-320.png','mobile-neon-home-360.png','mobile-neon-home-390.png','mobile-neon-home-430.png','mobile-remote-connected.png','mobile-ui-sounds.png','mobile-settings-search.png','mobile-playlist-links-preview.png','mobile-playlist-links.png','mobile-settings-playback.png','mobile-settings-devices.png','mobile-swipe-playlist.png','mobile-quick-save.png','mobile-save-animation.png','mobile-glass-confirm.png','mobile-source-status-above-companion.png','mobile-sticker-focus-expand.png','mobile-search-keyboard.png','mobile-search-results.png','mobile-sticker-restored-style.png','mobile-sticker-restored-expanded.png','mobile-sticker-restored-focus.png','mobile-version-controls-320-not-current.png','mobile-version-controls-320-current.png','mobile-version-controls-360-not-current.png','mobile-version-controls-360-current.png'])await fsp.copyFile(path.join(folder,name),path.join(output,name));
});
