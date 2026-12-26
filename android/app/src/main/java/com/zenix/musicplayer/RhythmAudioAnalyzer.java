package com.zenix.musicplayer;

import android.content.Context;
import android.media.*;
import android.os.SystemClock;
import org.json.*;
import java.io.*;
import java.nio.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.BiConsumer;

/** Decodes directly into 40 ms features. No decoded file or whole-track PCM buffer. */
final class RhythmAudioAnalyzer {
    interface Progress { void send(String id, String stage, int percent); }
    private final Context context;
    private final ZenixRuntime runtime;
    private final Progress progress;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private volatile String active = "";
    private volatile KaraokeAudio input;
    private volatile boolean closed;

    RhythmAudioAnalyzer(Context context, ZenixRuntime runtime, Progress progress) {
        this.context=context.getApplicationContext();
        this.runtime=runtime;
        this.progress=progress;
    }

    synchronized void cancel(String id) {
        if (id.isEmpty() || !id.equals(active)) return;
        active="";
        KaraokeAudio current=input;
        if (current!=null) runtime.work.execute(current::cancelAnalysis);
    }

    synchronized void destroy() {
        closed=true;
        cancel(active);
        worker.shutdownNow();
    }

    synchronized void analyze(JSONObject args, BiConsumer<JSONObject,Exception> reply) {
        String id=args.optString("requestId");
        if (closed || !id.matches("[a-fA-F0-9-]{36}")) {
            reply.accept(null,new IOException("节拍请求无效"));
            return;
        }
        cancel(active);
        active=id;
        worker.execute(()->{
            try {
                check(id);
                JSONObject data=run(id,args.getJSONObject("track"),args.optBoolean("force"));
                check(id);
                emit(id,"ready",100);
                reply.accept(data,null);
            } catch (Exception error) {
                if (!closed) reply.accept(null,error);
            }
        });
    }

    private void check(String id) throws InterruptedIOException {
        if (!active.equals(id) || Thread.currentThread().isInterrupted()) throw new InterruptedIOException();
    }

    private void emit(String id,String stage,int value) {
        runtime.main.post(()->{if (active.equals(id)) progress.send(id,stage,value);});
    }

    private JSONObject run(String id,JSONObject track,boolean force) throws Exception {
        File dir=new File(context.getCacheDir(),"rhythm-analysis");
        dir.mkdirs();
        String key=new JSONArray().put(track.optString("source")).put(track.optString("providerId"))
            .put(track.optString("remoteId")).put(track.optString("id")).put(track.optString("path"))
            .put(track.optLong("duration")).toString();
        byte[] digest=MessageDigest.getInstance("SHA-256").digest(key.getBytes(StandardCharsets.UTF_8));
        File cache=new File(dir,String.format(Locale.ROOT,"%064x.json",new java.math.BigInteger(1,digest)));
        emit(id,"caching",0);
        if (!force && cache.isFile() && cache.length()<4_000_000) {
            try (DataInputStream in=new DataInputStream(new FileInputStream(cache))) {
                byte[] bytes=new byte[(int)cache.length()];
                in.readFully(bytes);
                JSONObject data=new JSONObject(new String(bytes,StandardCharsets.UTF_8));
                if (data.optInt("version")==1 && data.getJSONArray("onsets").length()>0 &&
                    data.getJSONArray("sections").length()>0) {
                    cache.setLastModified(System.currentTimeMillis());
                    return data;
                }
            } catch (Exception ignored) { /* regenerate partial cache */ }
        }
        File source=File.createTempFile("rhythm-",".bin",context.getCacheDir());
        try {
            KaraokeAudio reader=new KaraokeAudio(context,runtime,event->{},true);
            input=reader;
            try {
                check(id);
                long[] last={0};
                reader.copyForAnalysis(track,source,()->{
                    long now=SystemClock.elapsedRealtime();
                    if (now-last[0]>200) {
                        long bytes=source.length();
                        emit(id,"caching",(int)(30*bytes/(bytes+4000000)));
                        last[0]=now;
                    }
                    return !active.equals(id);
                });
            } finally { input=null; reader.destroy(); }
            check(id);
            emit(id,"decoding",30);
            Frames frames=decode(source,id);
            check(id);
            emit(id,"analyzing",88);
            JSONObject result=frames.finish();
            check(id);
            try {
                File tmp=File.createTempFile("analysis-",".tmp",dir);
                try {
                    try (OutputStream out=new FileOutputStream(tmp)) {
                        out.write(result.toString().getBytes(StandardCharsets.UTF_8));
                    }
                    if (active.equals(id)) tmp.renameTo(cache);
                } finally { tmp.delete(); }
                File[] files=dir.listFiles((parent,name)->name.endsWith(".json"));
                if (files!=null && files.length>20) {
                    Arrays.sort(files,Comparator.comparingLong(File::lastModified));
                    for (int i=0;i<files.length-20;i++) files[i].delete();
                }
            } catch (IOException ignored) { /* results are usable without disk space */ }
            return result;
        } finally { source.delete(); }
    }

    private Frames decode(File file,String id) throws Exception {
        MediaExtractor extractor=new MediaExtractor();
        MediaCodec codec=null;
        try {
            extractor.setDataSource(file.getPath());
            MediaFormat format=null;
            for (int i=0;i<extractor.getTrackCount();i++) {
                MediaFormat candidate=extractor.getTrackFormat(i);
                String mime=candidate.getString(MediaFormat.KEY_MIME);
                if (mime!=null && mime.startsWith("audio/")) {format=candidate;extractor.selectTrack(i);break;}
            }
            if (format==null) throw new IOException("未找到音轨");
            long duration=format.containsKey(MediaFormat.KEY_DURATION)?format.getLong(MediaFormat.KEY_DURATION):0;
            codec=MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME));
            codec.configure(format,null,null,0);
            codec.start();
            MediaCodec.BufferInfo info=new MediaCodec.BufferInfo();
            boolean eof=false;
            Frames frames=new Frames();
            long last=SystemClock.elapsedRealtime();
            int reported=30;
            while (true) {
                check(id);
                if (SystemClock.elapsedRealtime()-last>10000) throw new IOException("音轨解码超时");
                int index=eof?-1:codec.dequeueInputBuffer(0);
                if (index>=0) {
                    ByteBuffer buffer=codec.getInputBuffer(index);
                    int size=extractor.readSampleData(buffer,0);
                    if (size<0) {
                        codec.queueInputBuffer(index,0,0,0,MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                        eof=true;
                    } else {
                        codec.queueInputBuffer(index,0,size,extractor.getSampleTime(),0);
                        extractor.advance();
                    }
                    last=SystemClock.elapsedRealtime();
                }
                int out=codec.dequeueOutputBuffer(info,index>=0?0:2500);
                if (out<0) continue;
                try {
                    if (info.size>0 && (info.flags&MediaCodec.BUFFER_FLAG_CODEC_CONFIG)==0) {
                        if (frames.rate==0) frames.configure(codec.getOutputFormat(out));
                        ByteBuffer pcm=codec.getOutputBuffer(out).order(ByteOrder.nativeOrder());
                        pcm.limit(info.offset+info.size);
                        pcm.position(info.offset);
                        frames.add(pcm);
                        int value=duration>0 ? 30+(int)Math.min(56,56*info.presentationTimeUs/duration) : 30;
                        if (value>reported) emit(id,"decoding",reported=value);
                    }
                } finally { codec.releaseOutputBuffer(out,false); }
                last=SystemClock.elapsedRealtime();
                if ((info.flags&MediaCodec.BUFFER_FLAG_END_OF_STREAM)!=0) return frames;
            }
        } finally {
            extractor.release();
            if (codec!=null) codec.release();
        }
    }

    // Keep crossover frequencies, thresholds and tempo estimator aligned with audioAnalysis.ts.
    private static final class Frames {
        static final int MAX=45000; // 30 minutes
        final double[] rms=new double[MAX], flux=new double[MAX], strengths=new double[MAX];
        final String[] bands=new String[MAX];
        int rate,channels,size,n,used;
        boolean floats;
        long samples;
        double low,mid,high,power,bass,body,slow,fast,prevLow,prevMid,prevHigh;

        void configure(MediaFormat f) throws IOException {
            rate=f.getInteger(MediaFormat.KEY_SAMPLE_RATE);
            channels=f.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
            int encoding=f.containsKey(MediaFormat.KEY_PCM_ENCODING)?f.getInteger(MediaFormat.KEY_PCM_ENCODING):AudioFormat.ENCODING_PCM_16BIT;
            floats=encoding==AudioFormat.ENCODING_PCM_FLOAT;
            if (rate<8000 || rate>192000 || channels<1 || channels>8 || (!floats && encoding!=AudioFormat.ENCODING_PCM_16BIT))
                throw new IOException("暂不支持此音频格式");
            size=Math.round(rate*.04f);
            slow=1-Math.exp(-2*Math.PI*180/rate);
            fast=1-Math.exp(-2*Math.PI*2400/rate);
        }

        void add(ByteBuffer buffer) throws IOException {
            int width=channels*(floats?4:2);
            while (buffer.remaining()>=width) {
                double x=0;
                for (int i=0;i<channels;i++) x+=floats?buffer.getFloat():buffer.getShort()/32768.0;
                x/=channels;
                bass+=slow*(x-bass);
                body+=fast*(x-body);
                power+=x*x;
                low+=bass*bass;
                mid+=(body-bass)*(body-bass);
                high+=(x-body)*(x-body);
                samples++;
                if (++used>=size) flush();
            }
        }

        void flush() throws IOException {
            if (n>=MAX) throw new IOException("音轨过长");
            rms[n]=Math.sqrt(power/used);
            low=Math.sqrt(low/used); mid=Math.sqrt(mid/used); high=Math.sqrt(high/used);
            double l=Math.max(0,low-prevLow),m=Math.max(0,mid-prevMid),h=Math.max(0,high-prevHigh);
            flux[n]=l+m+1.4*h;
            bands[n]=l>=m && l>=h?"low":h>m?"high":"mid";
            prevLow=low; prevMid=mid; prevHigh=high;
            power=low=mid=high=0; used=0;
            n++;
        }

        static double quantile(double[] data,int length,double q) {
            double[] sorted=Arrays.copyOf(data,length);
            Arrays.sort(sorted);
            return sorted[(int)((length-1)*q)];
        }
        static double unit(double x) {return Math.round(Math.max(0,Math.min(1,x))*1000)/1000.0;}

        int tempo() {
            double[] pairs=new double[42];
            for (int i=0;i<n;i++) if (strengths[i]>0)
                for (int j=i+1;j<n && j-i<42;j++) pairs[j-i]+=strengths[i]*strengths[j];
            int bpm=120;
            double best=0;
            for (int b=75;b<=185;b++) {
                double period=1500.0/b,score=0;
                for (int lag=1;lag<42;lag++)
                    score+=pairs[lag]*(Math.exp(-Math.pow(lag-period,2))+.45*Math.exp(-Math.pow(lag-2*period,2)));
                if (score>best) {best=score;bpm=b;}
            }
            return bpm;
        }

        JSONObject finish() throws Exception {
            if (used>0) flush();
            if (n==0) throw new IOException("音轨为空");
            int duration=(int)Math.round(samples*1000.0/rate);
            JSONArray energy=new JSONArray(),hits=new JSONArray(),parts=new JSONArray();
            double reference=Math.max(.00001,quantile(flux,n,.98)),scale=Math.max(.000001,quantile(rms,n,.98));
            for (int i=0;i<n;i++) {
                double level=unit(rms[i]/scale);
                energy.put(level);
                double f=flux[i];
                if (f<=.00001 || (i>0 && f<=flux[i-1]) || (i+1<n && f<flux[i+1]) || i*40>=duration) continue;
                int a=Math.max(0,i-12),b=Math.min(n,i+13);
                double sum=0;
                for (int j=a;j<b;j++) sum+=flux[j];
                if (f<1.55*sum/(b-a)+.012*reference) continue;
                strengths[i]=unit(f/reference);
                hits.put(Json.obj("timeMs",i*40,"energy",level,"band",bands[i],"strength",strengths[i],"accent",strengths[i]>=.8));
            }
            if (hits.length()<2) throw new IOException("未检测到足够的节拍");
            int count=(n+24)/25;
            double[] levels=new double[count];
            for (int i=0;i<count;i++) {
                int a=Math.max(0,i*25-37),b=Math.min(n,i*25+63);
                double sum=0;
                for (int j=a;j<b;j++) sum+=rms[j]*rms[j];
                levels[i]=Math.sqrt(sum/(b-a));
            }
            double floor=quantile(levels,count,.1),ceiling=quantile(levels,count,.95);
            double range=Math.max(.000001,Math.max(ceiling-floor,ceiling*.25));
            for (int i=0;i<count;i++) levels[i]=unit(.18+.76*(levels[i]-floor)/range);
            double peak=Math.max(.56,quantile(levels,count,.72));
            for (int i=0;i<count && i*1000<duration;i++) {
                double e=levels[i];
                boolean chorus=e>=.68 || (e>=peak && ((i>0 && levels[i-1]>=peak) || (i+1<count && levels[i+1]>=peak)));
                double speed=chorus?1.24+.14*unit((e-.56)/.44):e<.38?.84+.1*e/.38:.96+.1*(e-.38)/.3;
                parts.put(Json.obj("startMs",i*1000,"endMs",i==count-1?duration:Math.min(duration,(i+1)*1000),
                    "energy",e,"chorus",chorus,"speedMultiplier",Math.round(speed*1000)/1000.0));
            }
            return Json.obj("version",1,"durationMs",duration,"bpm",tempo(),"frameMs",40,
                "energy",energy,"onsets",hits,"sections",parts);
        }
    }
}
