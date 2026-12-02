package com.zenix.musicplayer;

import org.json.JSONObject;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;

public final class MobileRuntimeContractCheck {
    public static void main(String[] args)throws Exception{
        SearchResultCache cache=new SearchResultCache(100,2);
        JSONObject first=Json.obj("items",Json.array(Json.obj("id","one")),"nextCursor","2");
        cache.put("first",first,1_000);
        JSONObject copy=cache.get("first",1_010);
        if(copy==null||!copy.toString().equals(first.toString()))throw new AssertionError("cache did not return a value");
        copy.put("mutated",true);
        if(cache.get("first",1_020).has("mutated"))throw new AssertionError("cache leaked a mutable result");
        if(cache.get("first",1_100)!=null)throw new AssertionError("expired search result was returned");
        long generation=cache.generation();
        cache.clear();
        if(cache.putIfCurrent("late",first,1_101,generation))throw new AssertionError("a search started before clear was allowed to repopulate the cache");
        if(cache.putIfCurrent("current",first,1_102,cache.generation())!=true||cache.get("current",1_103)==null)throw new AssertionError("a current search result was rejected after clear");
        cache.put("one",first,2_000);cache.put("two",first,2_001);cache.put("three",first,2_002);
        if(cache.size()!=2||cache.get("one",2_003)!=null)throw new AssertionError("search cache bound was not enforced");
        JSONObject oversized=Json.obj("payload","x".repeat(SearchResultCache.MAX_ENTRY_BYTES));
        if(cache.putIfCurrent("oversized",oversized,2_004,cache.generation()))throw new AssertionError("oversized search result was cached");
        SearchResultCache byteBounded=new SearchResultCache(null,1_000,8,SearchResultCache.MAX_ENTRY_BYTES);
        JSONObject large=Json.obj("payload","y".repeat(1_200_000));
        if(!byteBounded.putIfCurrent("large-one",large,2_005,byteBounded.generation())||!byteBounded.putIfCurrent("large-two",large,2_006,byteBounded.generation()))throw new AssertionError("valid search result exceeded the per-entry byte limit");
        if(byteBounded.size()!=1)throw new AssertionError("search cache memory byte limit was not enforced");
        Path folder=Files.createTempDirectory("zenix-search-cache-");
        try{
            SearchResultCache disk=new SearchResultCache(folder.toFile(),1_000,2);
            disk.put("persisted",first,3_000);
            JSONObject replacement=Json.obj("items",Json.array(Json.obj("id","replacement")),"nextCursor","3");
            disk.put("persisted",replacement,3_050);
            SearchResultCache restarted=new SearchResultCache(folder.toFile(),1_000,2);
            JSONObject restored=restarted.get("persisted",3_100);
            if(restored==null||!restored.toString().equals(replacement.toString()))throw new AssertionError("search cache did not atomically replace and survive a cache instance restart");
            if(restarted.get("persisted",4_100)!=null)throw new AssertionError("disk search cache ignored TTL");
            byte[] digest=MessageDigest.getInstance("SHA-256").digest("corrupt".getBytes(java.nio.charset.StandardCharsets.UTF_8));
            StringBuilder name=new StringBuilder();
            for(byte value:digest)name.append(String.format("%02x",value&255));
            Path corrupt=folder.resolve(name+".json");
            Files.writeString(corrupt,"{not-json");
            if(restarted.get("corrupt",4_101)!=null||Files.exists(corrupt))throw new AssertionError("damaged disk search entry was returned or retained");
            restarted.put("future",first,5_000);
            if(restarted.get("future",4_999)!=null)throw new AssertionError("a clock rollback must not revive a future search cache entry");
            restarted.put("recoverable",first,5_100);
            byte[] recoverableDigest=MessageDigest.getInstance("SHA-256").digest("recoverable".getBytes(java.nio.charset.StandardCharsets.UTF_8));
            StringBuilder recoverableName=new StringBuilder();
            for(byte value:recoverableDigest)recoverableName.append(String.format("%02x",value&255));
            Path recoverable=folder.resolve(recoverableName+".json");
            Files.move(recoverable,recoverable.resolveSibling(recoverable.getFileName()+".bak"));
            SearchResultCache recovered=new SearchResultCache(folder.toFile(),1_000,2);
            JSONObject recoveredValue=recovered.get("recoverable",5_110);
            if(recoveredValue==null||!recoveredValue.toString().equals(first.toString()))throw new AssertionError("AtomicFile backup was not recovered");
        }finally{
            try(java.util.stream.Stream<Path> files=Files.walk(folder)){files.sorted(java.util.Comparator.reverseOrder()).forEach(path->{try{Files.deleteIfExists(path);}catch(Exception ignored){}});}
        }
        Path boundedDisk=Files.createTempDirectory("zenix-search-cache-bounded-");
        try{
            for(int i=0;i<8;i++)new SearchResultCache(boundedDisk.toFile(),60_000,2).put("restart-"+i,first,System.currentTimeMillis());
            try(java.util.stream.Stream<Path> files=Files.list(boundedDisk)){
                long retained=files.filter(path->path.getFileName().toString().endsWith(".json")).count();
                if(retained>2)throw new AssertionError("search cache disk files grew across restarts: "+retained);
            }
        }finally{
            try(java.util.stream.Stream<Path> files=Files.walk(boundedDisk)){files.sorted(java.util.Comparator.reverseOrder()).forEach(path->{try{Files.deleteIfExists(path);}catch(Exception ignored){}});}
        }
        if(MusicSources.boundedSampleSize(5906,5906,768)!=4)throw new AssertionError("large cover must downsample before decode");
        if(MusicSources.boundedSampleSize(768,768,768)!=1)throw new AssertionError("bounded cover was downsampled");
        if(MusicSources.boundedEdge(1000,1000,768)!=768||MusicSources.boundedEdge(500,1000,768)!=384)throw new AssertionError("cover aspect ratio was not preserved");
        String firstCover=MusicSources.artworkSourceIdentity(Json.obj("id","same","providerId","source","remoteId","remote","coverHint","https://cdn.example/a.jpg"));
        String changedCover=MusicSources.artworkSourceIdentity(Json.obj("id","same","providerId","source","remoteId","remote","coverHint","https://cdn.example/b.jpg"));
        String cachedPath=MusicSources.artworkSourceIdentity(Json.obj("id","same","providerId","source","remoteId","remote","coverHint","https://cdn.example/a.jpg","coverUrl","/cache/a.thumb.webp"));
        if(firstCover.equals(changedCover)||!firstCover.equals(cachedPath))throw new AssertionError("artwork cache identity must follow the remote cover source instead of a local cached path");
        if(!MusicSources.artworkCacheArtifact("a".repeat(64)+".thumb.webp.new")||!MusicSources.artworkCacheArtifact("b".repeat(64)+".thumb.webp.bak")||MusicSources.artworkCacheArtifact("cover.tmp"))throw new AssertionError("artwork AtomicFile artifacts are not bounded cache entries");
        System.out.println("MOBILE_RUNTIME_CONTRACT_PASS");
    }
}
