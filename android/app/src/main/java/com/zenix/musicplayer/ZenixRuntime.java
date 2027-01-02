package com.zenix.musicplayer;

import android.content.*;
import android.os.*;
import org.json.*;
import java.util.concurrent.*;
import androidx.media3.session.SessionError;
import androidx.media3.session.SessionResult;
import com.google.common.util.concurrent.ListenableFuture;
import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.SettableFuture;

final class ZenixRuntime {
    private static volatile ZenixRuntime instance;
    final PrivateStore store; final MusicSources sources; final CompanionTools companion;
    final PersonalFeatures personalFeatures; final OfflineTasks offlineTasks; final AssistantFeatures assistant;
    final ExecutorService work=Executors.newFixedThreadPool(2);
    // Cover/lyric HTTP must not queue ahead of likes, playlist writes or stats.
    final ExecutorService sourceWork=new ThreadPoolExecutor(2,2,0L,TimeUnit.MILLISECONDS,new ArrayBlockingQueue<>(32));
    final Handler main=new Handler(Looper.getMainLooper());
    private final ExecutorService snapshots=Executors.newSingleThreadExecutor();
    private long publishedRevision=-1;private boolean emitQueued,fullPending,emitAgain;
    private String lastProgress="";
    private final java.util.List<java.util.function.Consumer<com.getcapacitor.JSObject>> snapshotReplies=new java.util.ArrayList<>();
    private final java.util.List<java.util.function.Consumer<Exception>> snapshotErrors=new java.util.ArrayList<>();
    private final Context context; volatile PlaybackService service; volatile LyricOverlayService overlay;
    private volatile ZenixNativePlugin observer;private volatile boolean visible;
    static ZenixRuntime get(Context context){if(instance==null)synchronized(ZenixRuntime.class){if(instance==null)instance=new ZenixRuntime(context);}return instance;}
    private ZenixRuntime(Context context){this.context=context.getApplicationContext();store=new PrivateStore(context);sources=new MusicSources(context,store);companion=new CompanionTools(this.context,this);personalFeatures=new PersonalFeatures(store);offlineTasks=new OfflineTasks(this.context,this);assistant=new AssistantFeatures(this.context);work.execute(sources::pruneMetadata);}
    void attach(PlaybackService service){this.service=service;}
    void detach(PlaybackService service){
        if(this.service==service)this.service=null;
        if(roamingOwner==service)finishRoamingChange(SessionError.ERROR_INVALID_STATE, "播放器已关闭");
    }
    void observe(ZenixNativePlugin plugin,boolean active){if(observer!=plugin||active&&!visible){publishedRevision=-1;lastProgress="";}observer=plugin;visible=active;main.removeCallbacks(tick);main.removeCallbacks(trimSources);if(active){emit();main.post(tick);}else main.postDelayed(trimSources,30000);}
    void removeObserver(ZenixNativePlugin plugin){if(observer==plugin){observer=null;visible=false;rhythmClock=false;lastProgress="";main.removeCallbacks(tick);main.removeCallbacks(trimSources);main.postDelayed(trimSources,30000);}}
    // Decoders and foreground playback belong to PlaybackService. Retire only
    // idle script WebViews; the next source request recreates them on demand.
    private final Runnable trimSources=this::scheduleSourceTrim;
    private void scheduleSourceTrim(){work.execute(() -> {if(!visible)sources.trimIdle();});}
    private boolean rhythmClock;
    void setRhythmClock(boolean active){
        if(rhythmClock==active)return;
        rhythmClock=active;
        main.removeCallbacks(tick);
        if(visible)main.post(tick);
    }
    private final Runnable tick=new Runnable(){@Override public void run(){if(!visible||observer==null)return;PlaybackService player=service;if(player!=null){JSONObject progress=player.progress();String signature=progress.toString();if(!signature.equals(lastProgress)){lastProgress=signature;observer.publishProgress(progress);}}main.postDelayed(this,rhythmClock?120:750);}};
    void ensureService(){context.startService(new Intent(context,PlaybackService.class));}
    Intent overlayPermissionIntent() {
        return new Intent(android.provider.Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                android.net.Uri.parse("package:" + context.getPackageName())).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    }
    private SettableFuture<SessionResult> overlayChange;
    private boolean requestedOverlay;
    private final Runnable overlayTimeout = () -> finishOverlayChange(SessionError.ERROR_UNKNOWN);

    private void finishOverlayChange(int code) {
        if (overlayChange == null) return;
        main.removeCallbacks(overlayTimeout);
        SettableFuture<SessionResult> pending = overlayChange;
        overlayChange = null;
        if (code == SessionResult.RESULT_SUCCESS)
            pending.set(shadeResult(code, requestedOverlay ? "已开启悬浮歌词" : "已关闭悬浮歌词"));
        else pending.set(new SessionResult(code));
    }

    ListenableFuture<SessionResult> toggleOverlayFromShade() {
        if (overlayChange != null) return Futures.immediateFuture(new SessionResult(SessionError.ERROR_INVALID_STATE));
        SettableFuture<SessionResult> result = SettableFuture.create();
        overlayChange = result;
        requestedOverlay = overlay == null;
        try {
            if (overlay != null) {
                if (!context.stopService(new Intent(context, LyricOverlayService.class)))
                    finishOverlayChange(SessionError.ERROR_INVALID_STATE);
            }
            else if (LyricOverlayService.allowed(context)) LyricOverlayService.start(context, true);
            else {
                android.widget.Toast.makeText(context, "请允许 Zenix 显示在其他应用上层", android.widget.Toast.LENGTH_SHORT).show();
                finishOverlayChange(SessionError.ERROR_PERMISSION_DENIED);
                context.startActivity(overlayPermissionIntent());
            }
        } catch (RuntimeException error) {
            finishOverlayChange(error instanceof SecurityException ? SessionError.ERROR_PERMISSION_DENIED : SessionError.ERROR_UNKNOWN);
            android.widget.Toast.makeText(context, "请在 Zenix 设置中开启悬浮歌词", android.widget.Toast.LENGTH_SHORT).show();
        }
        if (!result.isDone()) main.postDelayed(overlayTimeout, 5000);
        return result;
    }
    // Build the ID index off the main thread. PrivateStore.object copies the entire collection.
    private java.util.Set<String> likedIds = java.util.Collections.emptySet();
    private long shadeRevision = -1;
    private boolean indexingLikes;
    boolean isTrackLiked(String trackId) {
        return !trackId.isEmpty() && likedIds.contains(trackId);
    }
    private void refreshLikesIfNeeded() {
        if (service == null || indexingLikes) return;
        long revision = store.presentationRevision();
        if (shadeRevision == revision) return;
        indexingLikes = true;
        work.execute(() -> {
            java.util.Set<String> ids = new java.util.HashSet<>();
            JSONObject personal = store.object("personal");
            JSONArray liked = personal == null ? null : personal.optJSONArray("liked");
            for (int i = 0; liked != null && i < liked.length(); i++) {
                JSONObject song = liked.optJSONObject(i);
                if (song != null) ids.add(song.optString("id"));
            }
            main.post(() -> {
                indexingLikes = false;
                if (store.presentationRevision() != revision) { refreshLikesIfNeeded(); return; }
                shadeRevision = revision;
                if (!ids.equals(likedIds)) {
                    likedIds = ids;
                    if (service != null) service.refreshOverlayAction();
                }
            });
        });
    }
    private SessionResult shadeResult(int code, String text) {
        android.widget.Toast.makeText(context, text, android.widget.Toast.LENGTH_SHORT).show();
        return new SessionResult(code);
    }

    ListenableFuture<SessionResult> cyclePlayModeFromShade() {
        PlaybackService player = service;
        if (player == null) return Futures.immediateFuture(shadeResult(SessionError.ERROR_INVALID_STATE, "播放器未启动"));
        try {
            player.cyclePlayMode();
            return Futures.immediateFuture(shadeResult(SessionResult.RESULT_SUCCESS, "已切换至" + player.modeLabel()));
        } catch (RuntimeException failure) {
            return Futures.immediateFuture(shadeResult(SessionError.ERROR_UNKNOWN, "播放模式切换失败"));
        }
    }

    // Starting during history migration queues a request. Wait for the actual controller state.
    private SettableFuture<SessionResult> roamingChange;
    private PlaybackService roamingOwner;
    private final Runnable roamingTimeout = () -> {
        // A completed migration can race the queued observer notification.
        checkRoamingChange();
        if (roamingChange == null) return;
        roamingOwner.cancelPendingRoamingStart();
        finishRoamingChange(SessionError.ERROR_UNKNOWN, "漫游启动超时，请检查播放器状态");
    };

    private void finishRoamingChange(int code, String text) {
        SettableFuture<SessionResult> result = roamingChange;
        if (result == null) return;
        main.removeCallbacks(roamingTimeout);
        roamingChange = null;
        roamingOwner = null;
        result.set(shadeResult(code, text));
    }

    private void checkRoamingChange() {
        if (roamingChange == null) return;
        if (service != roamingOwner) {
            finishRoamingChange(SessionError.ERROR_INVALID_STATE, "播放器已关闭");
            return;
        }
        JSONObject status = roamingOwner.roamingState();
        if ("failed".equals(status.optString("phase"))) {
            String reason = status.optString("message");
            finishRoamingChange(SessionError.ERROR_UNKNOWN, reason.isEmpty() ? "音乐漫游启动失败" : reason);
        } else if (status.optBoolean("active")) {
            roamingOwner.refreshOverlayAction();
            finishRoamingChange(SessionResult.RESULT_SUCCESS, "已开启音乐漫游");
        } else if (!"searching".equals(status.optString("phase"))) {
            String reason = status.optString("message");
            finishRoamingChange(SessionError.ERROR_UNKNOWN, reason.isEmpty() ? "音乐漫游未启动" : reason);
        }
    }

    ListenableFuture<SessionResult> toggleRoamingFromShade() {
        PlaybackService player = service;
        if (player == null) return Futures.immediateFuture(shadeResult(SessionError.ERROR_INVALID_STATE, "播放器未启动"));
        if (roamingChange != null) return roamingChange;
        SettableFuture<SessionResult> result = SettableFuture.create();
        roamingChange = result;
        roamingOwner = player;
        try {
            boolean stopping = player.roamingActive();
            player.roamingCommand(stopping ? "roamingStop" : "roamingStart", new JSONObject());
            if (stopping) {
                if (player.roamingActive()) throw new IllegalStateException();
                finishRoamingChange(SessionResult.RESULT_SUCCESS, "已退出音乐漫游");
            } else {
                main.postDelayed(roamingTimeout, 10000);
                checkRoamingChange();
            }
        } catch (Exception failure) {
            player.cancelPendingRoamingStart();
            finishRoamingChange(SessionError.ERROR_UNKNOWN, "无法切换音乐漫游，请稍后重试");
        }
        emit();
        return result;
    }

    ListenableFuture<SessionResult> toggleLikeFromShade() {
        JSONObject song = service == null ? null : service.currentTrackCopy();
        if (song == null) {
            android.widget.Toast.makeText(context, "当前没有正在播放的歌曲", android.widget.Toast.LENGTH_SHORT).show();
            return Futures.immediateFuture(new SessionResult(SessionError.ERROR_INVALID_STATE));
        }
        SettableFuture<SessionResult> result = SettableFuture.create();
        try {
            work.execute(() -> {
                try {
                    JSONArray liked = store.personal("toggle", Json.obj("kind", "liked", "track", song)).getJSONArray("liked");
                    boolean found = false;
                    for (int i = 0; i < liked.length(); i++) {
                        JSONObject row = liked.optJSONObject(i);
                        if (row != null && song.optString("id").equals(row.optString("id"))) { found = true; break; }
                    }
                    String message = found ? "已加入喜欢" : "已取消喜欢";
                    main.post(() -> {
                        syncMediaShadeControls();
                        android.widget.Toast.makeText(context, message, android.widget.Toast.LENGTH_SHORT).show();
                    });
                    result.set(new SessionResult(SessionResult.RESULT_SUCCESS));
                } catch (Exception failure) {
                    result.set(new SessionResult(SessionError.ERROR_IO));
                    main.post(() -> android.widget.Toast.makeText(context, "喜欢状态保存失败", android.widget.Toast.LENGTH_SHORT).show());
                }
            });
        } catch (RejectedExecutionException unavailable) {
            result.set(new SessionResult(SessionError.ERROR_INVALID_STATE));
        }
        return result;
    }
    void syncMediaShadeControls() {
        refreshLikesIfNeeded();
        if (service != null) service.refreshOverlayAction();
        emit();
    }
    void syncOverlayControls() {
        if (overlayChange != null && requestedOverlay == (overlay != null))
            finishOverlayChange(SessionResult.RESULT_SUCCESS);
        if (service != null) service.refreshOverlayAction();
        LyricOverlayTileService.requestSync(context);
        emit();
    }
    JSONObject overlayStatus(){if(overlay!=null)return overlay.status();JSONObject settings=store.object("overlay");if(settings==null)settings=Json.obj("locked",false,"compact",false,"vertical",false,"orientation","horizontal","fontSize",20,"color","#c5e9ff");if(!settings.has("vertical"))Json.put(settings,"vertical","vertical".equals(settings.optString("orientation","horizontal")));if(!settings.has("orientation"))Json.put(settings,"orientation",settings.optBoolean("vertical",false)?"vertical":"horizontal");Json.put(settings,"enabled",false);Json.put(settings,"permitted",LyricOverlayService.allowed(context));return settings;}
    JSONObject dynamicSnapshot(){JSONObject playback=service==null?Json.obj("playing",false,"position",0,"duration",0,"volume",.75,"muted",false,"shuffle",false,"repeat","all","queue",new JSONArray(),"queueIndex",-1):service.state();return Json.obj("storageError",store.error(),"roaming",service==null?Json.obj("active",false,"phase","idle","message","","discovered",0,"tracks",new JSONArray()):service.roamingState(),"overlay",overlayStatus(),"playback",playback,"cache",service==null?Json.obj("usedBytes",0,"enabled",true,"limitMiB",store.integer("cacheLimitMiB",512)):service.cacheStats());}
    void snapshot(java.util.function.Consumer<com.getcapacitor.JSObject> reply,java.util.function.Consumer<Exception> failure){main.post(()->{snapshotReplies.add(reply);snapshotErrors.add(failure);scheduleFullSnapshot();});}
    private void scheduleFullSnapshot(){
        if(fullPending){emitAgain=true;return;}fullPending=true;
        String dynamic=dynamicSnapshot().toString();
        snapshots.execute(()->{try{JSONObject saved;long revision;synchronized(store){revision=store.presentationRevision();saved=store.readKeys("personal","sources","profile","appearance","localTracks");}
            JSONObject value=new JSONObject(dynamic);for(String key:java.util.List.of("personal","sources","profile","appearance","localTracks"))Json.put(value,key,saved.opt(key));if(value.isNull("localTracks"))Json.put(value,"localTracks",new JSONArray());
            com.getcapacitor.JSObject ready=new com.getcapacitor.JSObject(value.toString());
            main.post(()->{fullPending=false;publishedRevision=revision;JSONObject live=dynamicSnapshot();for(java.util.Iterator<String> keys=live.keys();keys.hasNext();){String key=keys.next();ready.put(key,live.opt(key));}if(observer!=null&&visible)observer.publishPrepared(ready);var replies=new java.util.ArrayList<>(snapshotReplies);snapshotReplies.clear();snapshotErrors.clear();for(var reply:replies)reply.accept(ready);if(emitAgain){emitAgain=false;emit();}});
        }catch(Exception error){main.post(()->{fullPending=false;var failures=new java.util.ArrayList<>(snapshotErrors);snapshotReplies.clear();snapshotErrors.clear();for(var failure:failures)failure.accept(error);});}});
    }
    void emit(){main.post(()->{if(emitQueued)return;emitQueued=true;main.post(()->{emitQueued=false;checkRoamingChange();refreshLikesIfNeeded();if(observer==null||!visible)return;if(fullPending){emitAgain=true;return;}if(publishedRevision!=store.presentationRevision())scheduleFullSnapshot();else observer.publish(dynamicSnapshot());});});}
}
