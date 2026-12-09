package com.zenix.musicplayer;

import java.io.*;
import java.util.*;

/** Files are created only by the trusted source reader, never from renderer paths. */
final class KaraokeRecordingSnapshots {
    private static final Map<String,File> files=new LinkedHashMap<>();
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
    static synchronized void release(String token){File file=files.remove(token);if(file!=null)file.delete();}
    static synchronized void close(){for(File file:files.values())if(file!=null)file.delete();files.clear();}
}
