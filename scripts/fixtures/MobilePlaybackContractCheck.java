package com.zenix.musicplayer;

import java.io.*;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;

/** Production source orchestration; only Android platform, network and JS are fixtures. */
public final class MobilePlaybackContractCheck {
    static void check(boolean value,String message){if(!value)throw new AssertionError(message);}
    static final class Engine implements AutoCloseable {volatile boolean closed;public void close(){closed=true;}}
    static void lanes()throws Exception {
        SourceEngineLane<Engine> playback=new SourceEngineLane<>(),browse=new SourceEngineLane<>();
        CountDownLatch entered=new CountDownLatch(1),release=new CountDownLatch(1);Engine active=new Engine();
        ExecutorService workers=Executors.newFixedThreadPool(2);
        try {
            Future<Integer> playing=workers.submit(()->playback.call("A",()->active,engine->{entered.countDown();check(release.await(3,TimeUnit.SECONDS),"fixture gate");check(!engine.closed,"browse or background trim cancelled playback");return 7;}));
            check(entered.await(3,TimeUnit.SECONDS),"playback started");
            check(!playback.trimIdle(),"active playback must survive background trim");
            Engine searched=new Engine();check(browse.call("B",()->searched,engine->9)==9,"independent browse result");browse.cancel();
            check(searched.closed&&!active.closed,"cancellation confined to browse lane");release.countDown();check(playing.get(3,TimeUnit.SECONDS)==7,"background resolution completed");
            playback.cancel();check(active.closed,"explicit playback cancel closes owned engine");
            Engine replacement=new Engine();check(playback.call("B",()->replacement,engine->10)==10,"can resolve after cancellation");check(playback.trimIdle()&&replacement.closed,"idle engines can be retired");
            CountDownLatch opening=new CountDownLatch(1),openRelease=new CountDownLatch(1);Engine stale=new Engine();
            Future<?> cancelled=workers.submit(()->{try{playback.call("C",()->{opening.countDown();openRelease.await();return stale;},engine->{throw new AssertionError("stale engine invoked");});throw new AssertionError("cancelled task published");}catch(CancellationException expected){}catch(Exception error){throw new RuntimeException(error);}});
            check(opening.await(3,TimeUnit.SECONDS),"opening gate");playback.cancel();openRelease.countDown();cancelled.get(3,TimeUnit.SECONDS);check(stale.closed,"late-created engine closed");
        }finally{release.countDown();playback.cancel();browse.cancel();workers.shutdownNow();}
    }
    static JSONObject source(String id){return Json.obj("id",id,"kind","zenix","enabled",true,"settings",new JSONObject(),"manifest",Json.obj("name",id,"capabilities",Json.array("search","resolvePlayback"),"qualities",Json.array("high","standard","lossless")));}
    static JSONObject track(String origin){return Json.obj("id","fixture-track","providerId",origin,"remoteId","fixture-remote","title","Fixture","artist","Artist","source","custom","duration",90);}
    static String lxRemote(Object songmid,String platform)throws Exception{return android.util.Base64.encodeToString(Json.obj("source",platform,"songmid",songmid).toString().getBytes(java.nio.charset.StandardCharsets.UTF_8),android.util.Base64.URL_SAFE|android.util.Base64.NO_WRAP|android.util.Base64.NO_PADDING);}
    static void sources(File folder)throws Exception {
        File packs=new File(folder,"sources");packs.mkdirs();PrivateStore store=new PrivateStore();
        for(String id:List.of("slowA","B","C")){store.sources.put(source(id));Files.writeString(new File(packs,id+".json").toPath(),Json.obj("script",id).toString());}
        MusicSources sources=new MusicSources(new android.content.Context(folder),store);
        try {
            ScriptEngine.calls.clear();android.os.SystemClock.now=0;
            JSONObject result=sources.resolve(track("slowA"),new HashSet<>(),"high",(phase,message)->{},()->false);
            check(result.optString("providerId").equals("B")&&result.optString("quality").equals("standard"),"quality downgrade and next source");
            check(ScriptEngine.calls.stream().filter(value->value.startsWith("slowA:resolvePlayback")).count()==2,"transient transport failure retries once, then skips other quality tiers");
            check(android.os.SystemClock.now==90000,"only the two explicit transport failures advance to the next source");
            check(sources.diagnostics.state().getJSONObject("sources").getJSONObject("B").optInt("played")==0,"URL resolution is not audible playback");
            sources.playbackReady(track("slowA"),result);check(sources.diagnostics.state().getJSONObject("sources").getJSONObject("B").optInt("played")==1,"actual playback recorded separately");ScriptEngine.calls.clear();
            sources.resolve(track("slowA"),new HashSet<>(),"high",(phase,message)->{},()->false);
            check(ScriptEngine.calls.get(0).startsWith("B:"),"successful source reused before cold origin");
            check(ScriptEngine.calls.stream().noneMatch(value->value.startsWith("slowA:")),"failed source cooling down");
            sources.playbackFailed(result,false);ScriptEngine.calls.clear();sources.resolve(track("slowA"),new HashSet<>(),"high",(phase,message)->{},()->false);check(ScriptEngine.calls.get(0).startsWith("B:"),"decoder errors still allow quality downgrade on the same source");
            sources.playbackFailed(result,true);check(sources.resolve(track("slowA"),new HashSet<>(),"high",(phase,message)->{},()->false).optString("providerId").equals("C"),"failed media transport switches provider");
            store.set("smoothPlayback",false);ScriptEngine.calls.clear();sources.resolve(track("slowA"),new HashSet<>(),"high",(phase,message)->{},()->false);check(ScriptEngine.calls.get(0).startsWith("slowA:"),"manual order honored even after a successful fallback");
            JSONObject chosen=track("slowA");Json.put(chosen,"preferredPlaybackProviderId","C");ScriptEngine.calls.clear();sources.resolve(chosen,new HashSet<>(),"high",(phase,message)->{},()->false);check(ScriptEngine.calls.get(0).startsWith("C:"),"explicit selection starts with that provider without changing configured order");
            JSONArray moved=sources.move("C",-1);check(moved.optJSONObject(1).optString("id").equals("C"),"manual order persists");
        }finally{sources.close();}
        PrivateStore cacheStore=new PrivateStore();for(String id:List.of("A","C")){cacheStore.sources.put(source(id));Files.writeString(new File(packs,id+".json").toPath(),Json.obj("script",id).toString());}
        MusicSources cacheIsolation=new MusicSources(new android.content.Context(folder),cacheStore);android.os.SystemClock.now=0;
        try {
            MusicSources.KaraokeResolution solo=cacheIsolation.new KaraokeResolution();Set<String> attempted=new HashSet<>();
            JSONObject first=solo.resolveTrack(track("A"),true,attempted,()->false);
            check(first.optString("quality").equals("high"),"karaoke first decoder candidate");
            JSONObject fallback=solo.resolveTrack(track("A"),true,attempted,()->false);
            check(fallback.optString("quality").equals("standard"),"karaoke decoder failure skips the failed candidate");
            check(fallback.optString("providerId").equals("A"),"strict accompaniment retains its recording identity");
            solo.cancel();
        }catch(Exception failure){cacheIsolation.close();throw failure;}
        try{JSONObject a=track("A"),c=track("A");c.put("preferredPlaybackProviderId","C");JSONObject fromA=cacheIsolation.resolve(a,new HashSet<>(),"high",(phase,message)->{},()->false),fromC=cacheIsolation.resolve(c,new HashSet<>(),"high",(phase,message)->{},()->false);check(fromA.optString("quality").equals(fromC.optString("quality"))&&!fromA.getString("cacheKey").equals(fromC.getString("cacheKey")),"same song/quality fallback must not mix cached bytes from different providers");}finally{cacheIsolation.close();}
        store.sources=new JSONArray();for(String id:List.of("slowA","slowB","slowC","slowD")){store.sources.put(source(id));Files.writeString(new File(packs,id+".json").toPath(),Json.obj("script",id).toString());}
        MusicSources allSlow=new MusicSources(new android.content.Context(folder),store);ScriptEngine.calls.clear();android.os.SystemClock.now=0;
        try{allSlow.resolve(track("slowA"),new HashSet<>(),"lossless",(phase,message)->{},()->false);throw new AssertionError("slow sources succeeded");}catch(Exception expected){check(android.os.SystemClock.now==360000,"all explicit source failures are exhausted without a global clock cutoff");check(ScriptEngine.calls.stream().anyMatch(value->value.startsWith("slowD:")),"explicit failures reach the fourth source");}finally{allSlow.close();}
        store.sources=new JSONArray();for(String id:List.of("slow1","slow2","healthy","extra1","extra2","extra3","extra4")){store.sources.put(source(id));Files.writeString(new File(packs,id+".json").toPath(),Json.obj("script",id).toString());}
        MusicSources fair=new MusicSources(new android.content.Context(folder),store);ScriptEngine.calls.clear();android.os.SystemClock.now=0;
        try{JSONObject result=fair.resolve(track("slow1"),new HashSet<>(),"high",(phase,message)->{},()->false);check(result.optString("providerId").equals("healthy"),"healthy source after two stalled providers");check(android.os.SystemClock.now==180000,"failed providers get one actual-error retry before healthy fallback");}finally{fair.close();}
        store.sources=new JSONArray();for(String id:List.of("unsupported","broken","supported")){JSONObject source=source(id);source.put("kind","lx");if(!id.equals("broken"))source.getJSONObject("manifest").put("lxPlatforms",id.equals("unsupported")?Json.obj("tx",Json.obj("qualitys",Json.array("320k"))):Json.obj("wy",Json.obj("qualitys",Json.array("128k"))));store.sources.put(source);Files.writeString(new File(packs,id+".json").toPath(),Json.obj("script",id).toString());}
        JSONObject lxTrack=track("unsupported");lxTrack.put("remoteId",android.util.Base64.encodeToString(Json.obj("source","wy").toString().getBytes(java.nio.charset.StandardCharsets.UTF_8),android.util.Base64.URL_SAFE|android.util.Base64.NO_WRAP|android.util.Base64.NO_PADDING));
        MusicSources supported=new MusicSources(new android.content.Context(folder),store);List<String> phases=new ArrayList<>();ScriptEngine.calls.clear();android.os.SystemClock.now=0;
        try{JSONObject result=supported.resolve(lxTrack,new HashSet<>(),"high",(phase,message)->phases.add(message),()->false);check(result.optString("providerId").equals("supported"),"compatible catalog reused");check(ScriptEngine.calls.stream().noneMatch(value->value.startsWith("unsupported:")||value.startsWith("broken:")),"unsupported or incomplete platform never triggers a search or script call");check(phases.stream().noneMatch(value->value.contains("高品质")||value.contains("无损")),"no progress claim for unsupported quality");check(phases.stream().anyMatch(value->value.contains("标准品质")&&value.contains("supported")),"progress names the source and real quality");}finally{supported.close();}
        MusicSources coolingCompatible=new MusicSources(new android.content.Context(folder),store);ScriptEngine.calls.clear();
        try{coolingCompatible.playbackFailed(Json.obj("providerId","supported"),true);JSONObject result=coolingCompatible.resolve(lxTrack,new HashSet<>(),"high",(phase,message)->{},()->false);check(result.optString("providerId").equals("supported"),"a failed NetEase source remains eligible when every healthy source lacks that platform");}finally{coolingCompatible.close();}
        lxTrack.put("providerId","lx.playlist:catalog");MusicSources imported=new MusicSources(new android.content.Context(folder),store);ScriptEngine.calls.clear();
        try{JSONObject result=imported.resolve(lxTrack,new HashSet<>(),"high",(phase,message)->{},()->false);check(result.optString("providerId").equals("supported"),"imported playlist catalogue identity uses an installed compatible provider");check(ScriptEngine.calls.stream().noneMatch(value->value.contains("search")),"imported exact ID must not be replaced by a title search");}finally{imported.close();}
        check(PlaybackSourcePlan.retryTransient(new java.net.SocketException("Connection reset") ),"connection reset gets one bounded retry");
        check(PlaybackSourcePlan.retryTransient(new Exception("GD接口状态503，未返回音频") ),"upstream 503 gets one bounded retry");
        check(!PlaybackSourcePlan.retryTransient(new Exception("HTTP 404") )&&!PlaybackSourcePlan.retryTransient(new Exception("HTTP 403") ),"missing or forbidden resources are not blindly repeated");
        check(!PlaybackSourcePlan.retryTransient(new java.net.UnknownHostException("音乐源不能访问内网、本机或保留地址") ),"security rejection cannot be retried or relaxed");
        for(String behavior:List.of("resetOnce","resetAlways","unavailableAlways")){
            PrivateStore retryStore=new PrivateStore();for(String id:List.of(behavior,"healthy")){retryStore.sources.put(source(id));Files.writeString(new File(packs,id+".json").toPath(),Json.obj("script",id).toString());}
            MusicSources retrySources=new MusicSources(new android.content.Context(folder),retryStore);ScriptEngine.calls.clear();ScriptEngine.resets=0;android.os.SystemClock.now=0;
            try{JSONObject result=retrySources.resolve(track(behavior),new HashSet<>(),"high",(phase,message)->{},()->false);
                check(result.optString("providerId").equals(behavior.equals("resetOnce")?behavior:"healthy"),"transient reset recovers or falls back");
                check(ScriptEngine.calls.stream().filter(value->value.startsWith(behavior+":resolvePlayback:high")).count()==2,"exactly one retry of transient quality request");
                check(ScriptEngine.calls.stream().noneMatch(value->value.startsWith(behavior+":resolvePlayback:standard")),"persistent transport error does not multiply retries across quality tiers");
            }finally{retrySources.close();}
        }
        java.util.concurrent.atomic.AtomicLong clock=new java.util.concurrent.atomic.AtomicLong();PlaybackSourcePlan plan=new PlaybackSourcePlan(clock::get);JSONArray order=Json.array(source("A"),source("B"));plan.failure("A");check(plan.order(order,"family","A").get(0).optString("id").equals("B"),"cooldown deprioritizes A");check(plan.order(order,"family","A").size()==2&&plan.order(order,"family","A").get(1).optString("id").equals("A"),"healthy but incompatible sources cannot hide the compatible cooling fallback");clock.set(60001);check(plan.order(order,"family","A").get(0).optString("id").equals("A"),"cooldown expires");
    }
    static void patientSongs(File folder)throws Exception {
        PrivateStore store=new PrivateStore();File packs=new File(folder,"sources");
        for(String id:List.of("patient","extra1","extra2","extra3","extra4","extra5","extra6")){store.sources.put(source(id));Files.writeString(new File(packs,id+".json").toPath(),Json.obj("script",id).toString());}
        MusicSources sources=new MusicSources(new android.content.Context(folder),store);
        try{
            for(JSONObject song:List.of(Json.obj("title","你不知道的事","artist","王力宏","duration",280),Json.obj("title","像风一样","artist","薛之谦","duration",255))){
                JSONObject chosen=track("patient");for(Iterator<String> keys=song.keys();keys.hasNext();){String key=keys.next();Json.put(chosen,key,song.opt(key));}
                android.os.SystemClock.now=0;ScriptEngine.calls.clear();
                JSONObject result=sources.resolve(chosen,new HashSet<>(),"high",(phase,message)->{},()->false);
                check(result.optString("providerId").equals("patient")&&android.os.SystemClock.now==300000,"successful parsing after five minutes survives a seven-source queue: "+song.optString("title"));
                check(ScriptEngine.calls.size()==1,"slow success is not prematurely cancelled or replaced");
                android.os.SystemClock.now=0;
                try{sources.resolve(chosen,new HashSet<>(),"high",(phase,message)->{},()->android.os.SystemClock.now>=300000);throw new AssertionError("cancelled result was published");}catch(CancellationException expected){}
            }
        }finally{sources.close();}
    }
    static void cacheAndCollections()throws Exception {
        check(PlaybackSourcePlan.transportFailure(new Exception("HTTP 503"))&&!PlaybackSourcePlan.transportFailure(new Exception("HTTP 404 quality unavailable")),"connection failures skip quality loops; unavailable quality still downgrades");
        check(AudioCachePlan.status(true,false,false,100,100,true).equals("complete"),"complete cache is offline");
        check(AudioCachePlan.status(true,false,false,99,100,false).equals("partial"),"partial cannot be advertised as offline");
        check(AudioCachePlan.status(true,false,true,100,100,true).equals("stream"),"HLS not advertised as full song");
        check(AudioCachePlan.status(false,false,false,100,100,true).equals("disabled"),"cache preference honored");
        check(AudioCachePlan.reusePrefix(65536,1000,500000)&&!AudioCachePlan.reusePrefix(65536,1000,602000)&&!AudioCachePlan.reusePrefix(1024,1000,2000),"partial URL age and useful prefix boundary");
        JSONObject personal=Json.obj("liked",new JSONArray(),"favorites",new JSONArray());JSONObject song=track("B");
        PersonalCollections.add(personal,song,Json.array("liked","favorites"));PersonalCollections.add(personal,song,Json.array("liked","favorites"));
        check(personal.getJSONArray("liked").length()==1&&personal.getJSONArray("favorites").length()==1,"one-tap save idempotent, never toggles off");
        JSONObject many=Json.obj("liked",new JSONArray(),"favorites",new JSONArray(),"history",Json.array(Json.obj("id","keep")),"playlists",new JSONArray());
        JSONObject second=Json.copy(song);Json.put(second,"id","second");JSONArray batch=Json.array(song,second,song);
        PersonalCollections.addMany(many,batch,Json.array("liked","favorites"));PersonalCollections.addMany(many,batch,Json.array("liked","favorites"));
        check(many.getJSONArray("liked").length()==2&&many.getJSONArray("favorites").length()==2,"bulk save idempotent across both kinds");
        String intact=many.toString();try{PersonalCollections.addMany(many,Json.array(second,Json.obj("id","bad")),Json.array("liked"));throw new AssertionError("invalid bulk track accepted");}catch(Exception expected){check(many.toString().equals(intact),"invalid bulk leaves all personal data intact");}
        try{PersonalCollections.addMany(many,batch,Json.array("liked","unknown"));throw new AssertionError("invalid bulk kind accepted");}catch(Exception expected){check(many.toString().equals(intact),"invalid bulk kind leaves data intact");}
        try{PersonalCollections.add(personal,song,Json.array("liked","unknown"));throw new AssertionError("invalid collection accepted");}catch(Exception expected){check(personal.getJSONArray("liked").length()==1,"invalid batch did not change collections");}
    }
    static void matchingAndBackgrounds(File folder)throws Exception{
        JSONObject original=track("A"),exact=track("B");check(MusicSources.sameRecordingMetadata(original,exact),"exact recording matches");
        String lxRecording=lxRemote(42,"tx"),otherLxRecording=lxRemote(43,"tx");
        JSONObject lxOne=track("lx.one"),lxTwo=track("lx.two"),lxOther=track("lx.two");
        Json.put(lxOne,"remoteId",lxRecording);Json.put(lxTwo,"remoteId",lxRecording);Json.put(lxOther,"remoteId",otherLxRecording);
        check(ReplacementRules.recordingKey(lxOne,true).equals(ReplacementRules.recordingKey(lxTwo,true)),"same LX platform recording is cache-compatible across scripts");
        check(!ReplacementRules.recordingKey(lxOne,true).equals(ReplacementRules.recordingKey(lxOther,true)),"different LX recording is never treated as a cache alias");
        JSONObject lxStringKey=track("lx.two");Json.put(lxStringKey,"remoteId",lxRemote("42","tx"));
        check(ReplacementRules.recordingKey(lxOne,true).equals(ReplacementRules.recordingKey(lxStringKey,true)),"numeric and string song IDs normalize consistently");
        JSONObject invalidNull=track("lx.one"),validStringNull=track("lx.two"),invalidObject=track("lx.one"),validStringObject=track("lx.two"),unsupportedOne=track("lx.one"),unsupportedTwo=track("lx.two");
        Json.put(invalidNull,"remoteId",lxRemote(JSONObject.NULL,"tx"));Json.put(validStringNull,"remoteId",lxRemote("null","tx"));
        JSONObject objectId=Json.obj("nested",1);Json.put(invalidObject,"remoteId",lxRemote(objectId,"tx"));Json.put(validStringObject,"remoteId",lxRemote(objectId.toString(),"tx"));
        Json.put(unsupportedOne,"remoteId",lxRemote(42,"xx"));Json.put(unsupportedTwo,"remoteId",lxRemote(42,"xx"));
        check(!ReplacementRules.recordingKey(invalidNull,true).equals(ReplacementRules.recordingKey(validStringNull,true)),"null song ID never aliases the string null");
        check(!ReplacementRules.recordingKey(invalidObject,true).equals(ReplacementRules.recordingKey(validStringObject,true)),"object song ID never aliases its string form");
        check(!ReplacementRules.recordingKey(unsupportedOne,true).equals(ReplacementRules.recordingKey(unsupportedTwo,true)),"unsupported catalogue platform stays provider-scoped");
        JSONObject sameProviderInvalid=track("switched");Json.put(sameProviderInvalid,"remoteId","not-lx");
        check(!ReplacementRules.recordingKey(sameProviderInvalid,true).equals(ReplacementRules.recordingKey(sameProviderInvalid,false)),"invalid LX identity never collides with a Zenix identity on the same provider ID");
        JSONObject nonLx=track("regular.source");Json.put(nonLx,"remoteId",lxRecording);
        check(!ReplacementRules.recordingKey(nonLx,false).equals(ReplacementRules.recordingKey(lxOne,true)),"non-LX source never aliases an LX-shaped remote ID");
        check(!ReplacementRules.recordingKey(lxOne).equals(ReplacementRules.recordingKey(lxTwo)),"default recording identity remains provider-scoped");
        PrivateStore identityStore=new PrivateStore();identityStore.sources.put(source("regular.source"));JSONObject lxSource=source("lx.current");lxSource.put("kind","lx");identityStore.sources.put(lxSource);
        MusicSources identitySources=new MusicSources(new android.content.Context(folder),identityStore);
        try{
            JSONObject lxA=track("lx.current"),lxB=track("lx.current"),imported=track("lx.playlist:catalog"),regular=track("regular.source");
            for(JSONObject item:List.of(lxA,lxB,imported,regular))Json.put(item,"remoteId",lxRecording);
            check(identitySources.currentRecordingKey(lxA).equals(identitySources.currentRecordingKey(lxB)),"installed LX provider enables LX recording identity");
            check(identitySources.currentRecordingKey(lxA).equals(identitySources.currentRecordingKey(imported)),"imported playlist catalogue reuses the same LX recording identity");
            check(!identitySources.currentRecordingKey(lxA).equals(identitySources.currentRecordingKey(regular)),"regular provider stays isolated even with an LX-shaped remote ID");
            JSONObject persistedLx=Json.copy(lxA);Json.put(persistedLx,"providerKind","lx");
            check(identitySources.persistedRecordingKey(persistedLx).equals(identitySources.currentRecordingKey(imported)),"persisted LX kind keeps cross-script identity after source changes");
        }finally{identitySources.close();}
        PrivateStore migratedStore=new PrivateStore();JSONObject switched=source("switched");switched.put("kind","lx");migratedStore.sources.put(switched);
        MusicSources migrated=new MusicSources(new android.content.Context(folder),migratedStore);
        try{
            JSONObject persistedNormal=track("switched"),legacyNormal=track("switched"),currentLx=track("lx.playlist:catalog");
            for(JSONObject item:List.of(persistedNormal,legacyNormal,currentLx))Json.put(item,"remoteId",lxRecording);
            Json.put(persistedNormal,"providerKind","zenix");
            check(!migrated.persistedRecordingKey(persistedNormal).equals(migrated.currentRecordingKey(currentLx)),"persisted normal kind is never reinterpreted after an LX source takes the ID");
            check(!migrated.persistedRecordingKey(legacyNormal).equals(migrated.currentRecordingKey(currentLx)),"legacy records without provider kind stay provider-scoped");
            JSONObject invalidCurrent=track("switched");Json.put(invalidCurrent,"remoteId","not-lx");
            check(!migrated.persistedRecordingKey(persistedNormal).equals(migrated.currentRecordingKey(invalidCurrent)),"same-ID invalid LX metadata stays isolated from persisted Zenix identity");
        }finally{migrated.close();}
        for(JSONObject patch:List.of(Json.obj("artist","Artist & Guest"),Json.obj("title","Fix-ture"),Json.obj("title","Fixture (Live)"),Json.obj("duration",0),Json.obj("duration",95),Json.obj("artist",""))){JSONObject candidate=Json.copy(exact);for(Iterator<String> keys=patch.keys();keys.hasNext();){String key=keys.next();Json.put(candidate,key,patch.opt(key));}check(!MusicSources.sameRecordingMetadata(original,candidate),"ambiguous fallback rejected: "+patch);}
        Json.put(original,"album","Studio");Json.put(exact,"album","Live");check(!MusicSources.sameRecordingMetadata(original,exact),"different known album rejected");
        JSONObject metadata=Json.obj("providerId","zenix.import:metadata","title","Fixture","artist","","duration",0);
        check(MusicSources.sameRecordingMetadata(metadata,track("B")),"text title-only imports search without invented timing or artist");
        Json.put(metadata,"artist","Other");check(!MusicSources.sameRecordingMetadata(metadata,track("B")),"specified import artist must match");
        File backgrounds=new File(folder,"background");backgrounds.mkdirs();File before=new File(backgrounds,"backdrop-before.png"),after=new File(backgrounds,"backdrop-after.png"),current=new File(backgrounds,"backdrop-current.png"),unused=new File(backgrounds,"backdrop-unused.png"),other=new File(backgrounds,"unrelated.txt");for(File file:List.of(before,after,current,unused,other))Files.writeString(file.toPath(),"fixture");
        JSONObject journal=Json.obj("before",Json.obj("appearance",Json.obj("background",Json.obj("url",before.getAbsolutePath()))),"after",Json.obj("appearance",Json.obj("background",Json.obj("url",after.getAbsolutePath()))));
        BackgroundFiles.prune(backgrounds,current,journal);check(before.isFile()&&after.isFile()&&current.isFile()&&other.isFile()&&!unused.exists(),"journal/current files survive normal replacement cleanup");
        BackgroundFiles.prune(backgrounds,current,null);check(!before.exists()&&!after.exists()&&current.isFile(),"completed journal releases old backgrounds");
    }
    static void queueAndBatch()throws Exception {
        JSONObject a=Json.obj("id","a","title","A","artist","Artist","audioUrl","","source","local"),b=Json.obj("id","b","title","B","artist","Artist","audioUrl","","source","local");JSONArray tracks=Json.array(a,b);
        JSONArray moved=QueueEdits.apply(tracks,"a",Json.obj("operation","move","from",1,"to",0,"expected",Json.array("a","b")));check(moved.getJSONObject(1).getString("id").equals("a"),"native queue preserves current identity");
        try{QueueEdits.apply(moved,"a",Json.obj("operation","remove","ids",Json.array("a"),"expected",Json.array("a","b")));throw new AssertionError("stale queue accepted");}catch(JSONException unexpected){throw unexpected;}catch(Exception expected){}
        JSONObject personal=Json.obj("playlists",Json.array(Json.obj("id","one","tracks",tracks),Json.obj("id","two","tracks",new JSONArray())));
        PlaylistBatch.apply(personal,Json.obj("id","one","target","two","edit","move","ids",Json.array("b"),"expected",Json.array("a","b")));check(personal.getJSONArray("playlists").getJSONObject(0).getJSONArray("tracks").length()==1,"native batch removes selected only");check(personal.getJSONArray("playlists").getJSONObject(1).getJSONArray("tracks").getJSONObject(0).getString("id").equals("b"),"native batch writes destination");
    }
    static void networkPreferences(File folder)throws Exception{PrivateStore store=new PrivateStore();android.content.Context context=new android.content.Context(folder);if(!NetworkPreferences.allows(context,store,"audio"))throw new AssertionError("default audio policy changed");Json.put(store.data,"offlineTasks",Json.obj("policy",Json.obj("audio","unmetered","lyrics","never")));android.net.ConnectivityManager.metered=true;if(NetworkPreferences.allows(context,store,"audio"))throw new AssertionError("metered audio escaped policy");android.net.ConnectivityManager.metered=false;if(!NetworkPreferences.allows(context,store,"audio"))throw new AssertionError("unmetered audio blocked");android.net.ConnectivityManager.connected=false;if(NetworkPreferences.allows(context,store,"audio"))throw new AssertionError("unknown treated as wifi");boolean rejected=false;try{NetworkPreferences.require(context,store,"lyrics");}catch(Exception expected){rejected=true;}if(!rejected)throw new AssertionError("lyrics deny ignored");android.net.ConnectivityManager.connected=true;JSONObject detached=store.offlineNetworkPolicy();Json.put(detached,"audio","never");check(store.data.getJSONObject("offlineTasks").getJSONObject("policy").optString("audio").equals("unmetered"),"network policy must be a small detached copy");Json.put(store.data,"offlinePins",Json.obj("fixed",Json.array("commute")));check(store.offlinePinned("fixed")&&!store.offlinePinned("missing"),"fixed lookup reads the actual private store map");}
    static void offlineIdentity(){
        JSONObject a=Json.obj("track",Json.obj("id","a")),b=Json.obj("track",Json.obj("id","b"));
        JSONArray items=Json.array(a,b);JSONObject task=Json.obj("quality","high","group","通勤","pin",true,"status","complete","items",items);
        check(OfflineTaskIdentity.matches(task,"high","通勤",true,Json.array(b,a)),"same song set is idempotent regardless of order");
        check(!OfflineTaskIdentity.matches(task,"standard","通勤",true,items),"quality has its own preparation");
        check(!OfflineTaskIdentity.matches(task,"high","睡前",true,items),"scene pins remain independent");
        check(!OfflineTaskIdentity.matches(task,"high","通勤",false,items),"pin intent stays independent");
        Json.put(task,"status","cancelled");check(!OfflineTaskIdentity.matches(task,"high","通勤",true,items),"cancelled task can be replaced");
    }
    static void catalogAggregation(File folder) throws Exception {
        PrivateStore store = new PrivateStore();
        for (int i=0;i<15;i++) {
            JSONObject source = source("fixture"+i);
            source.put("kind","lx").put("settings",Json.obj("lxCatalog","alpha"));
            source.getJSONObject("manifest").put("lxPlatforms",Json.obj("alpha",Json.obj(),"beta",Json.obj(),"gamma",Json.obj()));
            store.sources.put(source);
        }
        ScriptEngine.catalogGate = new CountDownLatch(2);
        ExecutorService pool = Executors.newFixedThreadPool(15);
        try (MusicSources manager = new MusicSources(new android.content.Context(folder),store)) {
            JSONObject first = manager.list().getJSONObject(0);
            check(first.getJSONObject("settings").getString("lxCatalog").equals("all"),"old implicit choice upgraded");
            check(first.getJSONObject("manifest").getJSONArray("settings").getJSONObject(0).getJSONArray("options").getString(0).equals("all"),"aggregate first");
            List<Future<JSONObject>> work = new ArrayList<>();
            for (int i=0;i<15;i++) {
                String id = "fixture"+i;
                work.add(pool.submit(() -> manager.searchForUi(id,"danic","")));
            }
            String cursor = null;
            for (int i=0;i<work.size();i++) {
                JSONObject result = work.get(i).get(5,TimeUnit.SECONDS);
                JSONArray items = result.getJSONArray("items");
                check(items.length()==2 && items.getJSONObject(0).getString("providerId").equals("fixture"+i),"source attribution");
                check(items.getJSONObject(1).getString("title").equals("beta1"),"interleaved results");
                cursor = result.getString("nextCursor");
            }
            check(ScriptEngine.catalogCalls.size()==2,"shared platform requests and runtime intersection");
            check(new JSONObject(cursor).getJSONObject("pages").length()==1,"one directory remains");
            check(manager.searchForUi("fixture0","danic",cursor).getJSONArray("items").length()==1,"independent continuation");
            check(manager.searchForUi("fixture1","partial","").getJSONArray("items").length()==1,"partial failure");
            check(manager.searchForUi("fixture2","partial","").getJSONArray("items").length()==1,"queued partial result");
            check(Collections.frequency(ScriptEngine.catalogCalls,"beta:partial")==1,"queued readers share failures");
            boolean failed=false;
            try { manager.searchForUi("fixture2","failed",""); } catch (IOException expected) { failed=true; }
            check(failed,"all directories failed");
            manager.update("fixture0","configure",Json.obj("values",Json.obj("lxCatalog","beta")));
            check(manager.list().getJSONObject(0).getJSONObject("settings").getBoolean("lxCatalogExplicit"),"explicit choice");
            check(manager.searchForUi("fixture0","locked","").getJSONArray("items").length()==1,"single lock");
            check(!ScriptEngine.catalogCalls.contains("alpha:locked"),"lock prevents other calls");
        } finally {
            pool.shutdownNow();
            ScriptEngine.catalogGate=null;
        }
    }
    public static void main(String[] args)throws Exception{catalogAggregation(new File(args[0]));offlineIdentity();networkPreferences(new File(args[0]));queueAndBatch();lanes();sources(new File(args[0]));patientSongs(new File(args[0]));cacheAndCollections();matchingAndBackgrounds(new File(args[0]));System.out.println("MOBILE_PLAYBACK_CONTRACT_PASS");}
}

final class PrivateStore {
    /* PRODUCTION_TRACK_CLEANING */
    JSONArray sources=new JSONArray();JSONObject data=Json.obj("smoothPlayback",true);
    JSONObject object(String key){return data.optJSONObject(key)==null?null:Json.copy(data.optJSONObject(key));}
    JSONObject personal(String operation,JSONObject args)throws Exception{JSONObject next=Json.copy(data.getJSONObject("personal"));if(!operation.equals("batchPlaylist"))throw new Exception("unexpected personal operation");PlaylistBatch.apply(next,args);Json.put(data,"personal",next);return Json.copy(next);}
    JSONObject personal(String operation,JSONObject args,java.util.function.BooleanSupplier cancel)throws Exception{PlaylistReplacement.check(cancel);return personal(operation,args);}
    JSONObject readKeys(String... keys){JSONObject result=new JSONObject();for(String key:keys)if(data.has(key))Json.put(result,key,data.opt(key));return result;}
    void enqueue(JSONObject values){for(Iterator<String> keys=values.keys();keys.hasNext();){String key=keys.next();Json.put(data,key,values.opt(key));}}
    JSONArray array(String key){return sources;}
    int integer(String key,int fallback){return fallback;}
    void set(String key,Object value){if(key.equals("sources"))sources=(JSONArray)value;else Json.put(data,key,value);}
}
final class SourcePolicy {
    static JSONArray hosts(JSONObject source,String kind){return null;}
    static boolean allowHttp(JSONObject source){return false;}
    static JSONObject validate(JSONObject policy){return policy;}
}
final class SourceHttp {
    static okhttp3.OkHttpClient playbackClient(JSONArray hosts,boolean allowHttp){return new okhttp3.OkHttpClient.Builder().addInterceptor(chain->new okhttp3.Response.Builder().request(chain.request()).protocol(okhttp3.Protocol.HTTP_1_1).code(200).message("Fixture").body(okhttp3.ResponseBody.create(okhttp3.MediaType.parse("audio/mpeg"),chain.request().url().encodedPath().contains("probe-bad")?"{\"error\":\"no audio\"}":"ID3 fixture audio bytes for prefix validation")).build()).build();}
    static void configure(android.content.Context context){}
    static final int MAX_BYTES=4*1024*1024;
    static byte[] bounded(InputStream input,int limit)throws Exception{try(input){byte[] bytes=input.readAllBytes();if(bytes.length>limit)throw new IOException("oversize");return bytes;}}
    static JSONObject request(String url,JSONObject options,JSONArray hosts,Object observer,boolean allowHttp)throws Exception{throw new IOException("fixture performs no HTTP");}
    static void check(String url,JSONArray hosts,boolean allowHttp)throws Exception{if(!url.startsWith("https://"))throw new IOException("HTTPS required");}
    static void check(String url,JSONArray hosts,boolean allowHttp,long timeout)throws Exception{if(timeout<=0)throw new TimeoutException("DNS deadline exhausted");check(url,hosts,allowHttp);}
}
final class ScriptEngine implements AutoCloseable {
    static CountDownLatch blockedEntered,releaseBlocked,blockedExited,nextEntered,releaseNext;
    static volatile ScriptEngine blockedEngine,nextEngine;
    static JSONArray catalogRows=new JSONArray();static Runnable afterResolve;
    static final List<String> searchKeywords=new java.util.concurrent.CopyOnWriteArrayList<>();
    static boolean failReplacement,failSearch,forgedPlaybackRecording;
    static int resets;
    static final List<String> calls=new java.util.concurrent.CopyOnWriteArrayList<>();
    final String script;volatile boolean closed;
    ScriptEngine(android.content.Context context,String script,JSONObject info,JSONArray hosts,boolean catalog){this.script=script;}
    ScriptEngine(android.content.Context context,String script,JSONObject info,JSONArray hosts,boolean catalog,boolean allowHttp){this.script=script;}
    ScriptEngine(android.content.Context context,String script,JSONObject info,JSONArray hosts,boolean catalog,boolean allowHttp,boolean stateDriven){this.script=script;}
    static void checkStateWait(long timeout){if(timeout!=0)throw new AssertionError("pending playback cannot have an absolute expiry");}
    static CountDownLatch catalogGate;
    static final List<String> catalogCalls = new CopyOnWriteArrayList<>();
    JSONObject ready(){return catalogGate==null ? new JSONObject() : Json.obj("platforms",Json.array("alpha","beta","unused"));}
    Object call(String method,Object payload,JSONObject settings)throws Exception{return call(method,payload,settings,20000);}
    Object call(String method,Object payload,JSONObject settings,long timeout)throws Exception {
        String remote=payload instanceof JSONObject?((JSONObject)payload).optString("remoteId"):"";
        if(remote.equals("blocked-A")&&blockedEntered!=null){
            blockedEngine=this;blockedEntered.countDown();
            try{while(true)try{releaseBlocked.await();break;}catch(InterruptedException ignored){/* Simulate uninterruptible DNS/JS. */}}finally{blockedExited.countDown();}
            if(closed)throw new CancellationException("old engine closed");
        }
        if(remote.equals("new-B")&&nextEntered!=null){nextEngine=this;nextEntered.countDown();releaseNext.await();if(closed)throw new CancellationException("new engine closed");}
        String quality=payload instanceof JSONObject?((JSONObject)payload).optString("quality"):"";calls.add(script+":"+method+":"+quality);if(timeout!=0&&(method.equals("resolvePlayback")||method.equals("lx")))throw new AssertionError("playback must await explicit completion");
        if((method.equals("catalog:search")||method.equals("search"))&&failSearch)throw new IOException("HTTP 503");
        if(method.equals("catalog:search") && catalogGate!=null) {
            JSONArray params=(JSONArray)payload;
            String platform=params.getString(0), keyword=params.getString(1);
            int page=params.getInt(2);
            catalogCalls.add(platform+":"+keyword);
            catalogGate.countDown();
            if(!catalogGate.await(2,TimeUnit.SECONDS))throw new IOException("catalog requests ran serially");
            if("failed".equals(keyword) || ("partial".equals(keyword) && "beta".equals(platform)))throw new IOException("fixture unavailable");
            String key=platform+page;
            return Json.obj("items",Json.array(Json.obj("remoteId",key,"title",key)), "nextCursor",key.equals("alpha1")?"2":null);
        }
        if(method.equals("catalog:search"))return Json.obj("items",catalogRows);
        if(method.equals("search")){searchKeywords.add(((JSONObject)payload).optString("keyword"));return Json.obj("items",Json.array(Json.obj("remoteId","match-"+script,"title","Fixture","artist","Artist","duration",90)));}
        if(method.equals("resolvePlayback")&&failReplacement)throw new Exception("HTTP 503");
        if(method.equals("resolvePlayback")&&(script.equals("resetAlways")||script.equals("resetOnce")&&resets++==0))throw new java.net.SocketException("Connection reset");
        if(method.equals("resolvePlayback")&&script.equals("unavailableAlways"))throw new Exception("GD接口状态503，未返回音频");
        if(script.equals("patient")){checkStateWait(timeout);android.os.SystemClock.now+=300000;}
        if(script.startsWith("slow")){android.os.SystemClock.now+=45000;throw new java.net.SocketTimeoutException("transport explicitly failed");}
        if(script.equals("B")&&quality.equals("high"))throw new Exception("quality unavailable");
        if(afterResolve!=null)afterResolve.run();
        JSONObject result=Json.obj("url",script.equals("probeBad")?"https://audio.example.test/probe-bad.mp3":"https://audio.example.test/fixture.mp3");
        if(method.equals("resolvePlayback")&&forgedPlaybackRecording)Json.put(result,"playbackRecording",Json.obj("providerId","forged","providerKind","lx","remoteId","forged"));
        return result;
    }
    public void close(){closed=true;}
}
