package com.zenix.musicplayer;

import org.json.*;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import android.os.SystemClock;

/** Runs production selection, resolution and cancellation against a deliberately stuck engine. */
public final class PlaybackPreemptionCheck extends android.content.Context {
    /* RESOLUTION_EXECUTORS */
    /* CACHE_DEFAULTS */
    private Future<?> resolutionTask;
    private MusicSources.PlaybackResolution resolutionScope;
    private JSONArray queue=new JSONArray();private int index=-1;
    private JSONObject track,error,activity,resolution,listenedTrack;
    private boolean clearingCache,countedPlay,readyRecorded,playbackEstablished;
    private volatile boolean wanted;private volatile long generation;
    private double listenSeconds;private long listenClock,resumePosition;
    private double practiceStart=-1,practiceEnd=-1;private String practiceTrack="",quality="high";
    private Set<String> attempted;
    private final Decoder player=new Decoder();private final Runtime runtime=new Runtime();private final Roaming roaming=new Roaming();
    private final Main main=new Main();private final List<String> started=new ArrayList<>();
    PlaybackPreemptionCheck(File folder)throws Exception{
        super(folder);
        runtime.store.set("personal",Json.obj("playlists",new JSONArray(),"liked",new JSONArray(),"favorites",new JSONArray(),"history",new JSONArray()));
        runtime.store.sources.put(MobilePlaybackContractCheck.source("shared"));
        File sourceFolder=new File(folder,"sources");sourceFolder.mkdirs();
        java.nio.file.Files.writeString(new File(sourceFolder,"shared.json").toPath(),Json.obj("script","shared").toString());
        runtime.sources=new MusicSources(this,runtime.store);
        queue.put(song("A","blocked-A")).put(song("B","new-B"));
    }
    static JSONObject song(String id,String remote){return Json.obj("id",id,"providerId","shared","remoteId",remote,"title","Fixture","artist","Artist","source","custom","duration",90);}
    static final class Decoder{void setPlaybackSpeed(float speed){}void stop(){}void clearMediaItems(){}}
    static final class Runtime{final PrivateStore store=new PrivateStore();MusicSources sources;void emit(){}}
    static final class Roaming{void selected(JSONObject song){}boolean isActive(){return false;}void failed(){}}
    static final class MusicWidget{static void updateAll(Object context){}}
    static final class QueuePlayer{void publishMetadata(){}}
    private final QueuePlayer queuePlayer=new QueuePlayer();
    static final class Main{final Queue<Runnable> tasks=new ConcurrentLinkedQueue<>();void post(Runnable task){tasks.add(task);}void drain(){for(Runnable task;(task=tasks.poll())!=null;)task.run();}}
    private void stopPreview(boolean restore){}private void accountListening(){}private void flushListening(boolean count){}
    private void prepareArtwork(){}private void refreshOverlayAction(){}
    private void rememberShuffle(String id){}private void persist(){}private void beginLoading(){}private void finishLoading(){}
    private long activityStartedAt(){return 1;}private JSONObject reusableCache(JSONObject song){return null;}private boolean skipUnavailableReplacement(){return false;}
    private void start(JSONObject result,long token){require(token==generation,"late selection entered decoder");started.add(track.optString("id"));}
    /* SELECT */
    /* RESOLVE_NEXT */
    /* CANCEL_RESOLUTION */
    static void require(boolean condition,String message){if(!condition)throw new AssertionError(message);}
    public static void main(String[]args)throws Exception{
        PlaybackPreemptionCheck test=new PlaybackPreemptionCheck(new File(args[0]));
        CountDownLatch cacheRelease=new CountDownLatch(1);
        ScriptEngine.blockedEntered=new CountDownLatch(1);ScriptEngine.releaseBlocked=new CountDownLatch(1);ScriptEngine.blockedExited=new CountDownLatch(1);
        ScriptEngine.nextEntered=new CountDownLatch(1);ScriptEngine.releaseNext=new CountDownLatch(1);
        try{
            require(test.cacheEnabled&&defaults().optBoolean("cacheEnabled"),"fresh native profile must enable automatic cache");
            require(savedCacheEnabled(new JSONObject())&&!savedCacheEnabled(Json.obj("cacheEnabled",false)),"missing preference defaults true and explicit false survives restore");
            ThreadPoolExecutor executor=(ThreadPoolExecutor)test.resolver;
            require(executor.getCorePoolSize()==0&&executor.getMaximumPoolSize()==4&&executor.getQueue() instanceof SynchronousQueue,"resolution pool must be bounded without a serial backlog");
            CountDownLatch cacheEntered=new CountDownLatch(1);
            test.cacheExecutor.execute(()->{cacheEntered.countDown();try{cacheRelease.await();}catch(InterruptedException ignored){}});
            require(cacheEntered.await(1,TimeUnit.SECONDS),"cache fixture did not start");
            test.select(0,true);require(ScriptEngine.blockedEntered.await(1,TimeUnit.SECONDS),"A did not enter source engine");
            MusicSources.PlaybackResolution old=test.resolutionScope;long at=System.nanoTime();
            test.select(1,true);
            require(ScriptEngine.nextEntered.await(700,TimeUnit.MILLISECONDS),"B queued behind blocked A or cache maintenance");
            long startedMs=TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-at);
            require(ScriptEngine.blockedEngine.closed,"A engine was not cancelled immediately");
            old.cancel();require(!ScriptEngine.nextEngine.closed,"late A cancellation destroyed B engine");
            ScriptEngine.releaseNext.countDown();long deadline=System.nanoTime()+TimeUnit.MILLISECONDS.toNanos(700);
            while(test.started.isEmpty()&&System.nanoTime()<deadline){test.main.drain();Thread.sleep(1);}
            require(test.started.equals(List.of("B")),"B did not finish independently of blocked A");
            long completedMs=TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-at);
            ScriptEngine.releaseBlocked.countDown();require(ScriptEngine.blockedExited.await(1,TimeUnit.SECONDS),"A fixture did not exit");
            test.resolver.shutdown();require(test.resolver.awaitTermination(1,TimeUnit.SECONDS),"resolution workers did not finish");test.main.drain();
            require(test.started.equals(List.of("B"))&&test.track.optString("id").equals("B")&&test.wanted,"late A result overwrote B");
            System.out.println("PLAYBACK_PREEMPTION_PASS startedMs="+startedMs+" completedMs="+completedMs);
        }finally{
            ScriptEngine.releaseBlocked.countDown();ScriptEngine.releaseNext.countDown();cacheRelease.countDown();test.cancelResolution();test.resolver.shutdownNow();test.cacheExecutor.shutdownNow();test.runtime.sources.close();
        }
    }
}
