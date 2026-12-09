package com.zenix.musicplayer;
import org.json.*;
import java.util.*;
import java.util.function.Consumer;

/** Production state-transition methods are inserted by the harness; only IO/clock are controlled. */
public class RoamingPreloadCheck {
    final Service service=new Service();final Runtime runtime=new Runtime();final Preloader preloader=new Preloader();final Replay replay=new Replay();
    JSONObject preparedNext,loadingNext,listening=song("A");boolean active=true,paused,closed,waiting,completedCurrent,preloadBlocked;long generation=1,preloadGeneration=1,retryAt;int preloadSerial,emptySearches;Runnable preloadDeadline,preloadTick=()->{};String phase="playing",message="";
    final LinkedHashMap<String,JSONObject> pool=new LinkedHashMap<>();
    final LinkedHashMap<String,JSONObject> displayed=new LinkedHashMap<>();
    RoamingPreloadCheck(){for(String id:List.of("B","C","D","E"))pool.put(id,song(id));}
    static JSONObject song(String id){return new JSONObject().put("id",id).put("source","custom");}
    static void require(boolean value,String reason){if(!value)throw new AssertionError(reason);}
    String identity(JSONObject song){return song.optString("id");}JSONObject choose(){return pool.isEmpty()?null:pool.values().iterator().next();}
    void mark(JSONObject song,String reason){pool.remove(identity(song));}void display(JSONObject song){}void save(){}void pump(){}
    void finish(String reason){listening=null;}void playAgain(JSONObject song){throw new AssertionError("unexpected history shortcut");}
    void saveAndPlay(JSONObject song){listening=song;service.switches++;service.playing=true;}
    static class Replay{JSONObject next(String id){return null;}boolean has(String id){return false;}JSONObject get(String id){return null;}}
    static class Service{boolean playing=true,one;int replays,switches;boolean isActuallyPlaying(){return playing;}boolean isRoamingRepeatOne(){return one;}boolean canPrepareRoaming(){return true;}boolean canNetworkRoaming(){return true;}boolean completeCachedForInspection(JSONObject song){return true;}void waitForRoaming(){playing=false;}void replayRoamingCurrent(){replays++;playing=true;}}
    static class Preloader{Consumer<Boolean> done;final List<String> ids=new ArrayList<>();int cancelled;void cancel(){cancelled++;}void prepare(JSONObject song,Consumer<Boolean> callback){ids.add(song.optString("id"));done=callback;}}
    static class Runtime{final Clock main=new Clock();void emit(){}}
    static class Clock{
        long now;final Map<Runnable,Long> tasks=new IdentityHashMap<>();void postDelayed(Runnable task,long delay){tasks.put(task,now+delay);}void post(Runnable task){postDelayed(task,0);}void removeCallbacks(Runnable task){tasks.remove(task);}
        void advance(long ms){long until=now+ms;while(true){Runnable first=null;long at=Long.MAX_VALUE;for(var entry:tasks.entrySet())if(entry.getValue()<at){first=entry.getKey();at=entry.getValue();}if(first==null||at>until)break;tasks.remove(first);now=at;first.run();}now=until;}
    }
    /* CLEAR_PRELOAD */
    /* PROMOTE_PREPARED */
    /* ENSURE_NEXT */
    /* NEXT */
    /* PLAY */
    public static void main(String[]args)throws Exception{
        RoamingPreloadCheck early=new RoamingPreloadCheck();early.ensureNext();early.preloader.done.accept(true);
        require(early.listening.optString("id").equals("A")&&early.service.switches==0,"ready candidate interrupted first full play");
        early.service.playing=false;early.next(true);require(early.listening.optString("id").equals("B")&&early.service.replays==0,"ready next did not play at natural end");
        RoamingPreloadCheck late=new RoamingPreloadCheck();late.ensureNext();late.service.playing=false;late.next(true);
        require(late.service.replays==1&&late.listening.optString("id").equals("A"),"waiting must replay completed current");late.preloader.done.accept(true);
        require(late.listening.optString("id").equals("B"),"ready candidate must interrupt the waiting replay");
        RoamingPreloadCheck timeout=new RoamingPreloadCheck();timeout.ensureNext();Consumer<Boolean> old=timeout.preloader.done;timeout.service.playing=false;timeout.next(true);
        timeout.runtime.main.advance(119999);require(timeout.preloader.ids.size()==1,"deadline fired early");timeout.runtime.main.advance(1);require(timeout.preloader.ids.equals(List.of("B","C")),"first timeout did not skip");
        old.accept(true);require(timeout.listening.optString("id").equals("A"),"late timed-out callback changed current");timeout.runtime.main.advance(120000);require(timeout.preloader.ids.equals(List.of("B","C","D")),"second timeout did not continue skipping");
        timeout.preloader.done.accept(true);require(timeout.listening.optString("id").equals("D"),"third ready song did not replace bridge");
        RoamingPreloadCheck held=new RoamingPreloadCheck();held.ensureNext();held.service.playing=false;held.next(true);held.paused=true;held.service.playing=false;held.preloader.done.accept(true);
        require(held.listening.optString("id").equals("A"),"user pause was overridden");held.paused=false;held.service.playing=true;held.service.one=true;held.ensureNext();require(held.service.switches==0,"single-repeat was overridden");held.service.one=false;held.ensureNext();require(held.listening.optString("id").equals("B"),"resume did not hand off ready song");
        RoamingPreloadCheck stopped=new RoamingPreloadCheck();stopped.ensureNext();Consumer<Boolean> pending=stopped.preloader.done;stopped.clearPreload();stopped.active=false;pending.accept(true);require(stopped.preparedNext==null,"stop accepted stale result");
        RoamingPreloadCheck manual=new RoamingPreloadCheck();manual.ensureNext();Consumer<Boolean> stale=manual.preloader.done;manual.service.playing=false;manual.next(false);
        require(manual.listening.optString("id").equals("B")&&manual.service.switches==1&&manual.preloader.cancelled>0,"manual next while loading must preempt unfinished preload");
        stale.accept(true);require(manual.listening.optString("id").equals("B")&&manual.service.switches==1,"cancelled preload overrode manual choice");
        RoamingPreloadCheck ready=new RoamingPreloadCheck();ready.ensureNext();ready.preloader.done.accept(true);ready.service.playing=false;ready.next(false);
        require(ready.listening.optString("id").equals("B")&&ready.service.switches==1,"manual next while loading must use ready candidate immediately");
        RoamingPreloadCheck poster=new RoamingPreloadCheck();poster.ensureNext();Consumer<Boolean> oldPoster=poster.preloader.done;poster.service.playing=false;poster.play("D");
        require(poster.listening.optString("id").equals("D")&&poster.service.switches==1&&poster.preloader.cancelled>0,"poster selection must preempt loading and background preload");
        oldPoster.accept(true);require(poster.listening.optString("id").equals("D")&&poster.service.switches==1,"stale preloader replaced selected poster");
        System.out.println("ROAMING_PRELOAD_ANDROID_PASS");
    }
}
