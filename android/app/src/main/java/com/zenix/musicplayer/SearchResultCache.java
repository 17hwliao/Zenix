package com.zenix.musicplayer;

import android.util.AtomicFile;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Iterator;
import java.util.ArrayList;
import java.util.List;
import java.util.LinkedHashMap;
import java.util.Arrays;
import java.util.Comparator;
import java.util.Map;

/** Bounded, short-lived cache for successful foreground search pages. */
final class SearchResultCache {
    static final long DEFAULT_TTL_MS=60_000;
    static final int DEFAULT_MAX_ENTRIES=64;
    static final int MAX_ENTRY_BYTES=2*1024*1024;
    static final long DEFAULT_MAX_BYTES=16L*1024*1024;

    private final long ttlMs;
    private final int maxEntries;
    private final long maxBytes;
    private final File directory;
    private final LinkedHashMap<String,Entry> entries=new LinkedHashMap<>(16,.75f,true);
    private long totalBytes;
    private long generation;

    SearchResultCache(){this(null,DEFAULT_TTL_MS,DEFAULT_MAX_ENTRIES);}

    SearchResultCache(File directory){this(directory,DEFAULT_TTL_MS,DEFAULT_MAX_ENTRIES);}

    SearchResultCache(long ttlMs,int maxEntries){this(null,ttlMs,maxEntries);}

    SearchResultCache(File directory,long ttlMs,int maxEntries){
        this(directory,ttlMs,maxEntries,DEFAULT_MAX_BYTES);
    }

    SearchResultCache(File directory,long ttlMs,int maxEntries,long maxBytes){
        if(ttlMs<1||maxEntries<1||maxBytes<MAX_ENTRY_BYTES)throw new IllegalArgumentException("search cache limits must be positive");
        this.directory=directory;
        this.ttlMs=ttlMs;
        this.maxEntries=maxEntries;
        this.maxBytes=maxBytes;
        if(directory!=null&&!directory.isDirectory())directory.mkdirs();
        pruneDisk(System.currentTimeMillis());
    }

    synchronized JSONObject get(String key,long now){
        Entry cached=entries.get(key);
        if(cached==null)cached=readDisk(key,now);
        if(cached==null)return null;
        long age=now-cached.createdAt;
        if(age<0||age>=ttlMs){removeEntry(key);deleteDisk(key);return null;}
        if(!entries.containsKey(key))totalBytes+=cached.bytes;
        entries.put(key,cached);
        trimEntries();
        try{return new JSONObject(cached.valueJson);}
        catch(JSONException error){removeEntry(key);deleteDisk(key);return null;}
    }

    synchronized void put(String key,JSONObject value,long now){
        putUnchecked(key,value,now);
    }

    /**
     * A clear must win over a search that started before the clear even when
     * the engine finishes after the user returned to the foreground.
     */
    synchronized boolean putIfCurrent(String key,JSONObject value,long now,long expectedGeneration){
        if(generation!=expectedGeneration)return false;
        return putUnchecked(key,value,now);
    }

    synchronized long generation(){return generation;}

    private boolean putUnchecked(String key,JSONObject value,long now){
        Entry entry=Entry.create(now,value);
        if(entry==null)return false;
        Entry previous=entries.remove(key);
        if(previous!=null)totalBytes-=previous.bytes;
        totalBytes+=entry.bytes;
        entries.put(key,entry);
        writeDisk(key,entry);
        trimEntries();
        pruneDisk(now);
        return true;
    }

    private void trimEntries(){
        Iterator<Map.Entry<String,Entry>> rows=entries.entrySet().iterator();
        while((entries.size()>maxEntries||totalBytes>maxBytes)&&rows.hasNext()){
            Map.Entry<String,Entry> row=rows.next();totalBytes-=row.getValue().bytes;rows.remove();deleteDisk(row.getKey());
        }
    }

    synchronized void clear(){
        generation++;
        entries.clear();totalBytes=0;
        if(directory==null)return;
        File[] files=directory.listFiles(file->file.isFile()&&isManagedFile(file.getName()));
        if(files!=null)for(File file:files)file.delete();
    }

    synchronized int size(){return entries.size();}

    /*
     * Entry limits must survive process restarts. The in-memory LRU starts
     * empty, so disk files from previous sessions need their own bounded
     * retention or distinct searches would accumulate forever.
     */
    private void pruneDisk(long now){
        if(directory==null)return;
        File[] files=directory.listFiles(file->file.isFile()&&isManagedFile(file.getName()));
        if(files==null||files.length==0)return;
        Map<String,List<File>> groups=new LinkedHashMap<>();
        for(File file:files){
            String name=file.getName().replaceFirst("\\.(?:json|tmp|backup|bak|new)$","");
            groups.computeIfAbsent(name,ignored->new ArrayList<>()).add(file);
        }
        List<List<File>> entries=new ArrayList<>(groups.values());
        entries.sort(Comparator.comparingLong(SearchResultCache::newestModified).reversed());
        int retained=0;
        long retainedBytes=0;
        for(List<File> group:entries){
            boolean recoverable=group.stream().anyMatch(file->{
                String name=file.getName();
                return name.endsWith(".json")||name.endsWith(".backup")||name.endsWith(".bak");
            });
            long age=now-newestModified(group);
            long entryBytes=group.stream().filter(file->!file.getName().endsWith(".tmp")&&!file.getName().endsWith(".new")).mapToLong(File::length).max().orElse(0);
            if(!recoverable||age>=ttlMs||retained>=maxEntries||retainedBytes+entryBytes>maxBytes){
                for(File file:group)file.delete();
            }else{
                for(File file:group){
                    String name=file.getName();
                    if(name.endsWith(".tmp")||name.endsWith(".new"))file.delete();
                }
                retained++;
                retainedBytes+=entryBytes;
            }
        }
    }

    private Entry readDisk(String key,long now){
        if(directory==null)return null;
        File file=fileFor(key);
        try(FileInputStream input=new AtomicFile(file).openRead()){
            ByteArrayOutputStream output=new ByteArrayOutputStream();byte[] buffer=new byte[8192];int count,total=0;
            while((count=input.read(buffer))!=-1){total+=count;if(total>MAX_ENTRY_BYTES)throw new IOException("search cache entry too large");output.write(buffer,0,count);}
            String storedJson=new String(output.toByteArray(),StandardCharsets.UTF_8);
            JSONObject stored=new JSONObject(storedJson);
            long createdAt=stored.optLong("createdAt",0);JSONObject value=stored.optJSONObject("value");
            long age=now-createdAt;
            if(value==null||createdAt<=0||age<0||age>=ttlMs){deleteDiskFiles(file);return null;}
            return new Entry(createdAt,value.toString(),storedJson);
        }catch(Exception error){deleteDiskFiles(file);return null;}
    }
    private void writeDisk(String key,Entry entry){
        if(directory==null||!directory.isDirectory())return;
        File target=fileFor(key);
        AtomicFile atomic=new AtomicFile(target);
        FileOutputStream output=null;
        try{
            output=atomic.startWrite();
            output.write(entry.storedBytes);
            atomic.finishWrite(output);
            output=null;
        }catch(Exception ignored){
            if(output!=null)atomic.failWrite(output);
        }
    }
    private void deleteDisk(String key){
        if(directory==null)return;
        deleteDiskFiles(fileFor(key));
    }
    private void removeEntry(String key){
        Entry removed=entries.remove(key);
        if(removed!=null)totalBytes-=removed.bytes;
    }
    private static boolean isManagedFile(String name){
        return name.matches("(?:[a-f0-9]{64}|search-.*)\\.(?:json|tmp|backup|bak|new)");
    }
    private static long newestModified(List<File> files){
        long newest=0;
        for(File file:files)newest=Math.max(newest,file.lastModified());
        return newest;
    }
    private static void deleteDiskFiles(File file){
        file.delete();
        for(String suffix:new String[]{".new",".bak",".backup",".tmp"})new File(file.getPath()+suffix).delete();
    }
    private File fileFor(String key){
        try{
            StringBuilder name=new StringBuilder();
            for(byte value:MessageDigest.getInstance("SHA-256").digest(key.getBytes(StandardCharsets.UTF_8)))name.append(String.format("%02x",value&255));
            return new File(directory,name+".json");
        }catch(Exception error){return new File(directory,"invalid.json");}
    }

    private static final class Entry{
        final long createdAt;
        final String valueJson;
        final byte[] storedBytes;
        final int bytes;
        Entry(long createdAt,String valueJson,String storedJson){
            this.createdAt=createdAt;
            this.valueJson=valueJson;
            this.storedBytes=storedJson.getBytes(StandardCharsets.UTF_8);
            this.bytes=storedBytes.length;
        }
        static Entry create(long createdAt,JSONObject value){
            if(value==null)return null;
            try{
                String valueJson=value.toString();
                String storedJson=Json.obj("createdAt",createdAt,"value",new JSONObject(valueJson)).toString();
                if(storedJson.getBytes(StandardCharsets.UTF_8).length>MAX_ENTRY_BYTES)return null;
                return new Entry(createdAt,valueJson,storedJson);
            }catch(JSONException error){return null;}
        }
    }
}
