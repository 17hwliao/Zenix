package com.zenix.musicplayer;

import android.net.Uri;
import androidx.media3.common.C;
import androidx.media3.datasource.*;
import androidx.media3.datasource.cache.*;
import androidx.media3.datasource.okhttp.OkHttpDataSource;
import okhttp3.*;
import org.json.*;
import java.util.*;
import java.util.concurrent.*;

/** A candidate owns its writer, HTTP calls and cancellation; playback is never touched. */
final class RoamingPreloader implements AutoCloseable {
    private final PlaybackService service;private final ZenixRuntime runtime;
    private final ExecutorService work=new ThreadPoolExecutor(0,2,30L,TimeUnit.SECONDS,new SynchronousQueue<>());
    private Task active;
    private static final class Task{
        volatile boolean cancelled;volatile CacheWriter writer;volatile OkHttpClient client;Future<?> future;
        void check(){if(cancelled||Thread.currentThread().isInterrupted())throw new CancellationException();}
        void cancel(){cancelled=true;CacheWriter w=writer;if(w!=null)w.cancel();OkHttpClient c=client;if(c!=null)c.dispatcher().cancelAll();if(future!=null)future.cancel(true);}
    }
    RoamingPreloader(PlaybackService service,ZenixRuntime runtime){this.service=service;this.runtime=runtime;}
    synchronized void cancel(){if(active!=null)active.cancel();active=null;}
    synchronized void prepare(JSONObject song,java.util.function.Consumer<Boolean> done){
        cancel();Task task=new Task();active=task;JSONObject track=Json.copy(song);
        try{task.future=work.submit(()->{
            boolean ready=false;
            try{
                task.check();
                if(track.optString("source").equals("local")||service.completeCachedForInspection(track)){ready=true;}
                else{
                    if(!service.canPrepareRoaming())throw new IllegalStateException("预载缓存暂不可用");
                    NetworkPreferences.require(service,runtime.store,"preload");NetworkPreferences.require(service,runtime.store,"audio");
                    JSONObject result=runtime.sources.resolveOffline(track,service.roamingQuality(),()->task.cancelled||Thread.currentThread().isInterrupted());task.check();
                    String key=result.getString("cacheKey"),url=result.getString("url");if(url.toLowerCase(Locale.ROOT).contains(".m3u8"))throw new IllegalStateException("流式清单不是完整缓存");
                    task.client=SourceHttp.playbackClient(result.optJSONArray("mediaHosts"),result.optBoolean("allowHttp")).newBuilder().dispatcher(new Dispatcher()).connectionPool(new ConnectionPool()).build();
                    Map<String,String> headers=new HashMap<>();JSONObject raw=result.optJSONObject("headers");
                    if(raw!=null)for(Iterator<String> keys=raw.keys();keys.hasNext();){String name=keys.next();if(!name.matches("(?i)host|content-length|range"))headers.put(name,raw.optString(name));}
                    SimpleCache cache=service.offlineCache();
                    CacheDataSource source=new CacheDataSource.Factory().setCache(cache).setUpstreamDataSourceFactory(new OkHttpDataSource.Factory(task.client).setDefaultRequestProperties(headers)).setFlags(CacheDataSource.FLAG_BLOCK_ON_CACHE).createDataSource();
                    task.writer=new CacheWriter(source,new DataSpec.Builder().setUri(Uri.parse(url)).setKey(key).build(),new byte[65536],(length,cached,newBytes)->{if(task.cancelled||cached>200L*1024*1024||length>200L*1024*1024)task.writer.cancel();});
                    task.check();task.writer.cache();task.check();
                    long length=ContentMetadata.getContentLength(cache.getContentMetadata(key));
                    if(length<1024||length>200L*1024*1024||!cache.isCached(key,0,length))throw new IllegalStateException("完整缓存未就绪");
                    CacheDataSource local=new CacheDataSource.Factory().setCache(cache).createDataSource();byte[] prefix=new byte[64];int count=0;
                    try{local.open(new DataSpec.Builder().setUri(Uri.parse(url)).setKey(key).setLength(64).build());while(count<16){int n=local.read(prefix,count,64-count);if(n==C.RESULT_END_OF_INPUT)break;count+=n;}}finally{local.close();}
                    if(!MusicSources.audioPrefix(prefix,count))throw new IllegalStateException("缓存不是有效音频");
                    task.check();service.offlineRemember(track,result).get();task.check();ready=service.completeCachedForInspection(track);
                }
            }catch(Exception ignored){}finally{
                task.writer=null;OkHttpClient client=task.client;task.client=null;if(client!=null){client.dispatcher().cancelAll();client.connectionPool().evictAll();}
                boolean result=ready&&!task.cancelled;runtime.main.post(()->{synchronized(RoamingPreloader.this){if(active!=task)return;active=null;}done.accept(result);});
            }
        });}catch(RejectedExecutionException busy){active=null;runtime.main.post(()->done.accept(false));}
    }
    @Override public synchronized void close(){cancel();work.shutdownNow();}
}
