package com.zenix.musicplayer;

import java.util.*;
import org.json.*;
import android.os.SystemClock;

/** Production error/recovery callbacks: elapsed time is not a failure signal. */
public final class PlaybackLoadingCheck {
    private long generation=1,resumePosition;
    private boolean wanted=true,playbackEstablished;
    private JSONObject track=Json.obj("source","custom"),resolution=new JSONObject(),activity,error;
    private Set<String> attempted=new HashSet<>();
    private final Decoder player=new Decoder();private final Runtime runtime=new Runtime();private Roaming roaming;
    private int resolutions;
    private void resolveNext(long token){check(token==generation,"fallback owns selection");resolutions++;}
    private void finishLoading(){}
    private void discardFailedCache(){}
    private void cancelResolution(){}
    /* PRODUCTION_SHORT_AUDIO_METHOD */
    /* PRODUCTION_PLAYER_ERROR_METHOD */
    /* PRODUCTION_RECOVERY_METHOD */
    private static final class PlaybackException {int errorCode=2001;}
    private static final class Decoder {long position,duration;boolean paused,stopped,cleared;long getCurrentPosition(){return position;}long getDuration(){return duration;}void pause(){paused=true;}void stop(){stopped=true;}void clearMediaItems(){cleared=true;}}
    private static final class Runtime {final Sources sources=new Sources();void emit(){}}
    private static final class Sources {int failures;void playbackFailed(JSONObject result,boolean transport){failures++;}}
    private static final class Roaming {boolean isActive(){return false;}void failed(){}}
    private static void check(boolean value,String message){if(!value)throw new AssertionError(message);}
    public static void main(String[] args){
        PlaybackLoadingCheck shortAudio=new PlaybackLoadingCheck();Json.put(shortAudio.track,"duration",240);shortAudio.player.duration=11280;shortAudio.attempted.add("bad:high");
        check(shortAudio.rejectShortAudio()&&shortAudio.resolutions==1&&shortAudio.player.paused&&shortAudio.player.stopped&&shortAudio.player.cleared,"native ready must reject short long-song audio before accepting playback");
        check(shortAudio.attempted.contains("bad:high")&&shortAudio.attempted.contains("cache"),"short rejection must preserve source failures and bypass the bad cache");
        for(long duration:new long[]{-1,0,35000,240000}){PlaybackLoadingCheck allowed=new PlaybackLoadingCheck();Json.put(allowed.track,"duration",240);allowed.player.duration=duration;check(!allowed.rejectShortAudio(),"unknown and full-length native audio remain allowed");}
        Json.put(shortAudio.track,"duration",30);shortAudio.player.duration=11280;check(!shortAudio.rejectShortAudio(),"genuine native short song remains allowed");
        SystemClock.now=0;PlaybackLoadingCheck pending=new PlaybackLoadingCheck();pending.attempted.add("A:320k");
        SystemClock.now=600000;pending.beginRecovery();check(pending.wanted&&pending.resolutions==0&&pending.attempted.contains("A:320k"),"waiting/receiving does not trigger fallback or reset attempts after ten minutes");
        pending.onPlayerError(new PlaybackException());check(pending.resolutions==1&&pending.wanted,"only an explicit decoder/transport failure enters fallback");
        PlaybackLoadingCheck recovery=new PlaybackLoadingCheck();recovery.playbackEstablished=true;recovery.player.position=35000;recovery.attempted.add("A:320k");recovery.onPlayerError(new PlaybackException());
        check(recovery.resumePosition==35000&&recovery.resolutions==1,"explicit interruption preserves listening position");
        check(!recovery.playbackEstablished&&!recovery.attempted.contains("A:320k")&&recovery.attempted.contains("cache"),"new recovery can refresh previously successful URL without reusing a stale cache URL");
        recovery.attempted.add("A:320k");recovery.onPlayerError(new PlaybackException());check(recovery.attempted.contains("A:320k"),"repeated errors within the same recovery do not reset failed combinations");
        PlaybackLoadingCheck paused=new PlaybackLoadingCheck();paused.wanted=false;paused.onPlayerError(new PlaybackException());check(paused.resolutions==0&&paused.error==null,"late cancellation error cannot restart playback or show a failure");
        System.out.println("PLAYBACK_LOADING_PASS");
    }
}
