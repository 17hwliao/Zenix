package com.zenix.musicplayer;

import java.io.*;
import java.util.*;

/** Files are created only by the trusted source reader, never from renderer paths. */
final class KaraokeRecordingSnapshots {
    private static final Map<String,File> files=new LinkedHashMap<>();
    private static final Map<String,File> analyzed=new LinkedHashMap<>();
    static synchronized String reserve()throws IOException{
        if(files.size()>=4)throw new IOException("请先结束其他 K 歌录音准备");
        String token=UUID.randomUUID().toString();files.put(token,null);return token;
    }
    static synchronized void install(String token,File file)throws IOException{
        if(!files.containsKey(token))throw new IOException("录音快照准备已关闭");files.put(token,file);
    }
    static synchronized File get(String token)throws IOException{
        File file=files.get(token);if(file==null||!file.isFile())throw new IOException("本轮录音快照已失效，请重新准备");return file;
    }
    /** Keep the already downloaded, SHA-verified recording briefly so starting karaoke does not download it twice. */
    static synchronized void stashAnalyzed(String sha256,File file){
        if(sha256==null||!sha256.matches("[a-f0-9]{64}")||file==null||!file.isFile()){if(file!=null)file.delete();return;}
        File previous=analyzed.remove(sha256);
        if(previous!=null&&!previous.equals(file))previous.delete();
        analyzed.put(sha256,file);
        while(analyzed.size()>2){
            Iterator<Map.Entry<String,File>> iterator=analyzed.entrySet().iterator();
            File evicted=iterator.next().getValue();
            iterator.remove();
            if(evicted!=null)evicted.delete();
        }
    }
    static synchronized File takeAnalyzed(String sha256){
        if(sha256==null||!sha256.matches("[a-f0-9]{64}"))return null;
        File file=analyzed.remove(sha256);
        if(file==null||!file.isFile()){if(file!=null)file.delete();return null;}
        return file;
    }
    static synchronized void release(String token){File file=files.remove(token);if(file!=null)file.delete();}
    static synchronized void close(){
        for(File file:files.values())if(file!=null)file.delete();
        files.clear();
        for(File file:analyzed.values())if(file!=null)file.delete();
        analyzed.clear();
    }
}
