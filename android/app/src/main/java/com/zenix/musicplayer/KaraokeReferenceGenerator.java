package com.zenix.musicplayer;

import android.content.Context;
import android.media.*;
import org.json.*;
import java.io.*;
import java.nio.*;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.Consumer;
import ai.onnxruntime.*;

/** Phone-only, cancellable preparation. Audio is decoded and processed in bounded chunks, never uploaded. */
final class KaraokeReferenceGenerator {
    private final Context context;
    private final ZenixRuntime runtime;
    private final Consumer<JSONObject> notify;
    private final ExecutorService work=Executors.newSingleThreadExecutor(r->{
        Thread thread=new Thread(r,"zenix-karaoke-ref");
        thread.setPriority(Thread.NORM_PRIORITY);
        return thread;
    });
    private final ScheduledExecutorService idleTimer=Executors.newSingleThreadScheduledExecutor();
    private ScheduledFuture<?> idleRelease;
    private volatile boolean destroyed;
    private volatile String request="";
    private volatile Future<?> pending;
    private volatile KaraokeAudio analysisInput;
    // Cached on the single worker thread and released after 45s idle.
    private OrtSession cachedVocals,cachedBacking,cachedPitch;
    private int cachedThreads;
    private boolean xnnpackAvailable=true;
    private final Map<String,VerifiedModel> verifiedModels=new HashMap<>();

    private static final int FFT=KaraokePitchDsp.FFT_SIZE,HOP=1024,CHUNK=512*HOP,RATE=44100;
    private static final String VERSION="spleeter-fp16/swift-f0-0.1.1/v2";

    private static final class VerifiedModel {
        final File file;final long length,modified;final String sha256;
        VerifiedModel(File file,long length,long modified,String sha256){
            this.file=file;this.length=length;this.modified=modified;this.sha256=sha256;
        }
    }

    private static final class Scratch {
        final float[] magnitude=new float[2*512*1024];
        final float[] voice=new float[2*512*1024];
        final float[] accompaniment=new float[2*512*1024];
        final float[][] real=new float[2*512][FFT/2+1];
        final float[][] imag=new float[2*512][FFT/2+1];
        final float[] re=new float[FFT];
        final float[] im=new float[FFT];
        final float[][] chunk=new float[2][CHUNK+FFT];
        final float[] monoA=new float[CHUNK+FFT];
        final float[] normA=new float[CHUNK+FFT];
        final float[] monoB=new float[CHUNK+FFT];
        final float[] normB=new float[CHUNK+FFT];
    }

    KaraokeReferenceGenerator(Context context,ZenixRuntime runtime){this(context,runtime,event->{});}
    KaraokeReferenceGenerator(Context context,ZenixRuntime runtime,Consumer<JSONObject> notify){
        this.context=context;this.runtime=runtime;this.notify=notify==null?event->{}:notify;
    }

    private void closeInput(){KaraokeAudio input=analysisInput;if(input!=null)new Thread(input::cancelAnalysis,"Zenix-cancel-analysis").start();}
    synchronized void cancel(String id){
        if(request.equals(id)){
            request="";
            closeInput();
            if(pending!=null)pending.cancel(true);
        }
    }
    void destroy(){
        destroyed=true;
        synchronized(this){request="";closeInput();if(pending!=null)pending.cancel(true);}
        idleTimer.shutdownNow();
        try{work.execute(this::releaseSessions);}catch(RejectedExecutionException ignored){}
        work.shutdown();
        KaraokeRecordingSnapshots.close();
    }
    synchronized void analyze(JSONObject args,java.util.function.BiConsumer<JSONObject,Exception> done){
        if(destroyed){done.accept(null,new IOException("音高分析服务已关闭"));return;}
        String id=args.optString("requestId");
        if(!id.matches("[a-fA-F0-9-]{36}")){done.accept(null,new IOException("音高分析请求无效"));return;}
        // Allow submitting right after a user cancel even if the previous native JNI call is still winding down.
        if(!request.isEmpty()&&pending!=null&&!pending.isDone()){
            done.accept(null,new IOException("已有音高分析任务正在进行"));return;
        }
        request=id;
        final String taskId=id;
        pending=work.submit(()->{
            try{
                done.accept(args.optString("operation").equals("recording")?recording(args,taskId):generate(args,taskId),null);
            }catch(Exception error){
                done.accept(null,error);
            }finally{
                synchronized(KaraokeReferenceGenerator.this){if(request.equals(taskId))request="";}
                // Clear any stale interrupt status from a prior cancel() so the next queued task on this worker is not aborted.
                Thread.interrupted();
            }
        });
    }

    private void emitProgress(String id,String stage,int progress,int completedChunks,int totalChunks,String mode){
        if(!request.equals(id))return;
        notify.accept(Json.obj("requestId",id,"stage",stage,"progress",Math.max(0,Math.min(100,progress)),
            "completedChunks",completedChunks,"totalChunks",totalChunks,"mode",mode));
    }

    private static String normalizeMode(String raw){
        if("accurate".equals(raw)||"powersave".equals(raw))return raw;
        return "fast";
    }

    private static int threadsForMode(String mode){
        int cores=Math.max(2,Runtime.getRuntime().availableProcessors());
        if("powersave".equals(mode))return 2;
        return Math.max(2,Math.min(4,cores>=6?4:cores/2));
    }

    private void scheduleIdleRelease(){
        if(destroyed)return;
        if(idleRelease!=null){idleRelease.cancel(false);idleRelease=null;}
        try{
            idleRelease=idleTimer.schedule(()->{
                if(!destroyed&&request.isEmpty()){
                    try{work.execute(()->{if(destroyed||request.isEmpty())releaseSessions();});}catch(RejectedExecutionException ignored){}
                }
            },45,TimeUnit.SECONDS);
        }catch(RejectedExecutionException ignored){
            if(destroyed)releaseSessions();
        }
    }

    private void releaseSessions(){
        if(cachedVocals!=null){try{cachedVocals.close();}catch(Exception ignored){}cachedVocals=null;}
        if(cachedBacking!=null){try{cachedBacking.close();}catch(Exception ignored){}cachedBacking=null;}
        if(cachedPitch!=null){try{cachedPitch.close();}catch(Exception ignored){}cachedPitch=null;}
        cachedThreads=0;
    }

    private OrtSession createAcceleratedSession(OrtEnvironment env,String path,int threads)throws OrtException{
        if(xnnpackAvailable){
            try(OrtSession.SessionOptions options=new OrtSession.SessionOptions()){
                options.setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT);
                options.setIntraOpNumThreads(threads);
                try{options.addConfigEntry("session.intra_op.allow_spinning","0");}catch(Throwable ignored){}
                options.addXnnpack(Collections.singletonMap("intra_op_num_threads",String.valueOf(threads)));
                return env.createSession(path,options);
            }catch(Throwable ignored){
                xnnpackAvailable=false;
            }
        }
        try(OrtSession.SessionOptions options=new OrtSession.SessionOptions()){
            options.setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT);
            options.setIntraOpNumThreads(threads);
            try{options.addConfigEntry("session.intra_op.allow_spinning","0");}catch(Throwable ignored){}
            return env.createSession(path,options);
        }
    }

    private void ensureSessions(File vocalModel,File backingModel,File pitchModel,int threads,String id)throws Exception{
        if(idleRelease!=null){idleRelease.cancel(false);idleRelease=null;}
        if(cachedVocals!=null&&cachedBacking!=null&&cachedPitch!=null&&cachedThreads==threads)return;
        releaseSessions();
        OrtEnvironment env=OrtEnvironment.getEnvironment();
        try{
            check(id);
            cachedVocals=createAcceleratedSession(env,vocalModel.getPath(),threads);
            check(id);
            cachedBacking=createAcceleratedSession(env,backingModel.getPath(),threads);
            check(id);
            cachedPitch=createAcceleratedSession(env,pitchModel.getPath(),threads);
            cachedThreads=threads;
        }catch(Exception error){
            releaseSessions();
            throw error;
        }
    }

    private JSONObject recording(JSONObject args,String id)throws Exception{
        String expected=args.optString("contentSha256");if(!expected.matches("[a-f0-9]{64}"))throw new IOException("录音摘要无效");
        String token=KaraokeRecordingSnapshots.reserve();File file=null;boolean installed=false;
        // Fast path: reuse the already-downloaded recording from reference analysis instead of downloading twice.
        File stashed=KaraokeRecordingSnapshots.takeAnalyzed(expected);
        if(stashed!=null){
            try{
                check(id);
                if(digest(stashed).equals(expected)){
                    check(id);KaraokeRecordingSnapshots.install(token,stashed);installed=true;return Json.obj("token",token);
                }
            }catch(Exception error){
                if(!installed){KaraokeRecordingSnapshots.release(token);stashed.delete();}
                throw error;
            }
            stashed.delete();
        }
        KaraokeAudio input=new KaraokeAudio(context,runtime,event->{},true);analysisInput=input;
        try{
            file=File.createTempFile("karaoke-recording-",".bin",context.getCacheDir());
            input.copyForAnalysis(args.getJSONObject("track"),file,()->!request.equals(id));check(id);
            if(!digest(file).equals(expected))throw new IOException("这版录音内容已变化，请重新分析音高表");
            check(id);KaraokeRecordingSnapshots.install(token,file);installed=true;return Json.obj("token",token);
        }finally{if(analysisInput==input)analysisInput=null;input.destroy();if(!installed){KaraokeRecordingSnapshots.release(token);if(file!=null)file.delete();}}
    }

    private void check(String id)throws InterruptedIOException{if(destroyed||!request.equals(id)||Thread.currentThread().isInterrupted())throw new InterruptedIOException("已取消音高分析");}

    private File model(String name)throws IOException{
        File dir=new File(context.getFilesDir(),"karaoke-models-v2");if(!dir.isDirectory()&&!dir.mkdirs())throw new IOException("无法创建音高模型目录");
        File model=new File(dir,name);
        VerifiedModel cached=verifiedModels.get(name);
        if(cached!=null&&model.isFile()&&model.length()==cached.length&&model.lastModified()==cached.modified)return model;
        // Packaged models use a build-time SHA manifest. First load validates full SHA-256 before inference.
        Properties manifest=new Properties();try(InputStream in=context.getAssets().open("zenix/karaoke-models/sha256.properties")){manifest.load(in);}
        String expected=manifest.getProperty(name,"");if(!expected.matches("[a-f0-9]{64}"))throw new IOException("音高分析模型缺失，请更新包含分析模型的客户端");
        if(model.isFile()&&digest(model).equals(expected)){
            verifiedModels.put(name,new VerifiedModel(model,model.length(),model.lastModified(),expected));
            return model;
        }
        File stage=new File(dir,name+".tmp");
        try(InputStream in=context.getAssets().open("zenix/karaoke-models/"+name);OutputStream out=new FileOutputStream(stage)){
            byte[] bytes=new byte[65536];long total=0;for(int n;(n=in.read(bytes))!=-1;){total+=n;if(total>30*1024*1024)throw new IOException("音高模型超过大小限制");out.write(bytes,0,n);}}
        if(!digest(stage).equals(expected)){stage.delete();throw new IOException("音高模型校验失败");}
        if(!stage.renameTo(model))throw new IOException("无法保存音高模型");
        verifiedModels.put(name,new VerifiedModel(model,model.length(),model.lastModified(),expected));
        return model;
    }

    private static String digest(File file)throws IOException{
        try{MessageDigest digest=MessageDigest.getInstance("SHA-256");try(InputStream in=new FileInputStream(file)){byte[] bytes=new byte[65536];for(int n;(n=in.read(bytes))!=-1;)digest.update(bytes,0,n);}
            StringBuilder result=new StringBuilder();for(byte b:digest.digest())result.append(String.format(Locale.ROOT,"%02x",b&255));return result.toString();}
        catch(java.security.NoSuchAlgorithmException error){throw new IOException(error);}
    }

    private JSONObject generate(JSONObject args,String id)throws Exception{
        JSONObject track=args.optJSONObject("track");if(track==null||track.optDouble("duration")<=0||track.optDouble("duration")>1200)throw new IOException("音高分析支持 20 分钟以内的完整录音");
        String mode=normalizeMode(args.optString("mode","fast"));
        boolean monoPacked=!"accurate".equals(mode);
        int threads=threadsForMode(mode);
        check(id);
        emitProgress(id,"downloading",5,0,0,mode);
        File vocalModel=model("vocals.fp16.onnx"),backingModel=model("accompaniment.fp16.onnx"),pitchModel=model("swift-f0-v0.1.1.onnx");
        File stage=new File(context.getCacheDir(),"karaoke-reference-"+id);if(!stage.mkdir())throw new IOException("无法创建音高分析临时目录");
        KaraokeAudio input=new KaraokeAudio(context,runtime,event->{},true);
        analysisInput=input;
        File audio=new File(stage,"source.bin"),pcm=new File(stage,"decoded.pcm");
        boolean audioStashed=false;
        try{
            input.copyForAnalysis(track,audio,()->!request.equals(id));check(id);
            String sha=digest(audio);
            emitProgress(id,"decoding",12,0,0,mode);
            int[] format=decode(audio,pcm,id);int rate=format[0],channels=format[1];long samples=pcm.length()/2/channels;
            double durationMs=samples*1000.0/rate;
            if(durationMs<500||durationMs>1200000||Math.abs(durationMs-track.optDouble("duration")*1000)>Math.max(1000,durationMs*.01))throw new IOException("实际录音时长与歌曲版本不一致");
            long total=(long)Math.ceil(samples*(double)RATE/rate);
            int totalChunks=(int)Math.max(1,(total+CHUNK-1)/CHUNK);
            emitProgress(id,"loading",18,0,totalChunks,mode);
            ensureSessions(vocalModel,backingModel,pitchModel,threads,id);
            emitProgress(id,"analyzing",20,0,totalChunks,mode);
            JSONArray frames=new JSONArray();
            OrtEnvironment environment=OrtEnvironment.getEnvironment();
            Scratch scratch=new Scratch();
            int completedChunks=0;
            try(RandomAccessFile decoded=new RandomAccessFile(pcm,"r")){
                if(monoPacked){
                    for(long offset=0;offset<total;offset+=2L*CHUNK){
                        check(id);
                        int countA=(int)Math.min(CHUNK,total-offset);
                        long offsetB=offset+CHUNK;
                        int countB=offsetB<total?(int)Math.min(CHUNK,total-offsetB):0;
                        readMonoChunk(decoded,offset,rate,channels,samples,scratch.chunk[0]);
                        if(countB>0)readMonoChunk(decoded,offsetB,rate,channels,samples,scratch.chunk[1]);
                        separateMonoPair(environment,cachedVocals,cachedBacking,scratch,countA,countB,id);
                        extractPitchChunk(environment,cachedPitch,scratch.monoA,countA,offset,durationMs,frames);
                        completedChunks++;
                        if(countB>0){
                            extractPitchChunk(environment,cachedPitch,scratch.monoB,countB,offsetB,durationMs,frames);
                            completedChunks++;
                        }
                        int pct=20+(int)Math.round(75.0*completedChunks/totalChunks);
                        emitProgress(id,"analyzing",pct,completedChunks,totalChunks,mode);
                    }
                }else{
                    for(long offset=0;offset<total;offset+=CHUNK){
                        check(id);int count=(int)Math.min(CHUNK,total-offset);
                        readStereoChunk(decoded,offset,rate,channels,samples,scratch.chunk);
                        separateStereo(environment,cachedVocals,cachedBacking,scratch,count,id);
                        extractPitchChunk(environment,cachedPitch,scratch.monoA,count,offset,durationMs,frames);
                        completedChunks++;
                        int pct=20+(int)Math.round(75.0*completedChunks/totalChunks);
                        emitProgress(id,"analyzing",pct,completedChunks,totalChunks,mode);
                    }
                }
            }
            check(id);if(frames.length()<20)throw new IOException("这版录音没有足够可信的主唱音高，可导入音高表或换用原唱版本");
            emitProgress(id,"finalizing",98,totalChunks,totalChunks,mode);
            JSONArray lines=lines(args.optJSONArray("lyrics"),frames,(long)durationMs);
            // Stash the verified source audio for immediate reuse when the singer presses Start.
            File stashed=File.createTempFile("karaoke-analyzed-",".bin",context.getCacheDir());
            if(audio.renameTo(stashed)){KaraokeRecordingSnapshots.stashAnalyzed(sha,stashed);audioStashed=true;}
            else stashed.delete();
            scheduleIdleRelease();
            return Json.obj("contentSha256",sha,"durationMs",Math.round(durationMs),"modelVersion",VERSION,"lines",lines,"frames",frames);
        }finally{
            if(analysisInput==input)analysisInput=null;
            input.destroy();
            if(!audioStashed)audio.delete();
            pcm.delete();
            stage.delete();
            if(destroyed)releaseSessions();
            else if(request.isEmpty())scheduleIdleRelease();
        }
    }

    private void extractPitchChunk(OrtEnvironment environment,OrtSession pitch,float[] mono,int count,long offset,double durationMs,JSONArray frames)throws Exception{
        int outCount=Math.max(256,(int)Math.ceil(count*16000.0/RATE));
        float[] down=new float[outCount];
        double ratio=RATE/16000.0;
        for(int i=0;i<outCount;i++){
            double at=i*ratio;int first=(int)at;float fraction=(float)(at-first);
            down[i]=mono[Math.min(first,count-1)]*(1-fraction)+mono[Math.min(first+1,count-1)]*fraction;
        }
        try(OnnxTensor tensor=OnnxTensor.createTensor(environment,FloatBuffer.wrap(down),new long[]{1,outCount});
            OrtSession.Result result=pitch.run(Collections.singletonMap("input_audio",tensor))){
            FloatBuffer hz=((OnnxTensor)result.get("pitch_hz").get()).getFloatBuffer();
            FloatBuffer confidence=((OnnxTensor)result.get("confidence").get()).getFloatBuffer();
            if(hz.limit()<=0||confidence.limit()<=0)return;
            int hzLimit=Math.min(hz.limit(),confidence.limit())-1;
            for(int i=0;i<outCount;i+=320){
                double at=offset*1000.0/RATE+i/16.0;if(at>=durationMs)break;
                int f=Math.max(0,Math.min(hzLimit,(int)Math.round((i-127.5)/256.0)));
                float frequency=hz.get(f),certainty=confidence.get(f);
                if(frequency<46.875||frequency>2093.75||certainty<.9f)continue;
                double energy=0;int begin=Math.max(0,i-256),end=Math.min(outCount,i+256);
                for(int n=begin;n<end;n++)energy+=down[n]*down[n];
                energy=Math.sqrt(energy/Math.max(1,end-begin));
                if(energy<.006)continue;
                double midi=69+12*Math.log(frequency/440.0)/Math.log(2);
                if(Double.isFinite(midi))frames.put(Json.array(Math.round(at),Math.round(midi*10000)/10000.0,Math.round(certainty*10000)/10000.0));
            }
        }
    }

    private int[] decode(File input,File pcm,String id)throws Exception{
        MediaExtractor extractor=new MediaExtractor();MediaCodec codec=null;
        try(OutputStream out=new BufferedOutputStream(new FileOutputStream(pcm),65536)){
            extractor.setDataSource(input.getPath());MediaFormat format=null;
            for(int i=0;i<extractor.getTrackCount();i++){MediaFormat f=extractor.getTrackFormat(i);String mime=f.getString(MediaFormat.KEY_MIME);if(mime!=null&&mime.startsWith("audio/")){extractor.selectTrack(i);format=f;break;}}
            if(format==null)throw new IOException("无法解码这版录音的音轨");
            codec=MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME));codec.configure(format,null,null,0);codec.start();
            MediaCodec.BufferInfo info=new MediaCodec.BufferInfo();boolean inputEnd=false,outputEnd=false;int rate=0,channels=0,encoding=AudioFormat.ENCODING_PCM_16BIT;long bytes=0;
            byte[] ioBuf=new byte[16384];
            long progressAt=android.os.SystemClock.elapsedRealtime();
            while(!outputEnd){
                check(id);
                if(android.os.SystemClock.elapsedRealtime()-progressAt>30000)throw new IOException("音频解码没有进展，请重新准备这版录音");
                boolean progressed=false;
                if(!inputEnd){
                    int inIndex=codec.dequeueInputBuffer(0);
                    if(inIndex>=0){
                        ByteBuffer buffer=codec.getInputBuffer(inIndex);int n=extractor.readSampleData(buffer,0);
                        if(n<0){codec.queueInputBuffer(inIndex,0,0,0,MediaCodec.BUFFER_FLAG_END_OF_STREAM);inputEnd=true;}
                        else{codec.queueInputBuffer(inIndex,0,n,extractor.getSampleTime(),0);extractor.advance();}
                        progressAt=android.os.SystemClock.elapsedRealtime();progressed=true;
                    }
                }
                int outIndex=codec.dequeueOutputBuffer(info,progressed?0:2000);
                if(outIndex==MediaCodec.INFO_OUTPUT_FORMAT_CHANGED){
                    MediaFormat f=codec.getOutputFormat();rate=f.getInteger(MediaFormat.KEY_SAMPLE_RATE);channels=f.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
                    if(f.containsKey(MediaFormat.KEY_PCM_ENCODING))encoding=f.getInteger(MediaFormat.KEY_PCM_ENCODING);
                    if(rate<8000||rate>192000||channels<1||channels>2)throw new IOException("当前分析不支持这版录音的采样格式");
                }else if(outIndex>=0){
                    ByteBuffer buffer=codec.getOutputBuffer(outIndex);buffer.position(info.offset);buffer.limit(info.offset+info.size);buffer.order(ByteOrder.LITTLE_ENDIAN);
                    progressAt=android.os.SystemClock.elapsedRealtime();
                    if(encoding==AudioFormat.ENCODING_PCM_FLOAT){
                        int pos=0;
                        while(buffer.remaining()>=4){
                            int sample=(int)(Math.max(-1f,Math.min(1f,buffer.getFloat()))*32767f);
                            ioBuf[pos++]=(byte)(sample&255);ioBuf[pos++]=(byte)((sample>>8)&255);
                            if(pos>=ioBuf.length){out.write(ioBuf,0,pos);bytes+=pos;pos=0;}
                        }
                        if(pos>0){out.write(ioBuf,0,pos);bytes+=pos;}
                    }else if(encoding==AudioFormat.ENCODING_PCM_16BIT){
                        int remaining=info.size;
                        while(remaining>0){
                            int take=Math.min(remaining,ioBuf.length);
                            buffer.get(ioBuf,0,take);out.write(ioBuf,0,take);
                            bytes+=take;remaining-=take;
                        }
                    }else throw new IOException("音轨解码格式不受支持");
                    outputEnd=(info.flags&MediaCodec.BUFFER_FLAG_END_OF_STREAM)!=0;
                    codec.releaseOutputBuffer(outIndex,false);
                    if(bytes>360L*1024*1024)throw new IOException("解码音频超过本机分析限制");
                }
            }
            if(rate==0||channels==0)throw new IOException("未能读取录音采样格式");return new int[]{rate,channels};
        }finally{extractor.release();if(codec!=null){try{codec.stop();}catch(Exception ignored){}codec.release();}}
    }

    private void readMonoChunk(RandomAccessFile file,long offset,int rate,int channels,long total,float[] out)throws IOException{
        int padded=CHUNK+FFT;
        long first=(long)Math.floor((offset-FFT/2.0)*rate/RATE),last=(long)Math.ceil((offset+CHUNK+FFT/2.0)*rate/RATE)+1;
        long begin=Math.max(0,first),end=Math.min(total,last);
        int byteLen=(int)Math.max(0,end-begin)*channels*2;
        if(byteLen<=0){Arrays.fill(out,0);return;}
        byte[] bytes=new byte[byteLen];
        file.seek(begin*channels*2);file.readFully(bytes);
        ByteBuffer data=ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN);
        if(rate==RATE){
            int lastIndex=(int)(end-begin-1);
            for(int i=0;i<padded;i++){
                long at=offset+i-FFT/2;
                int idx=(int)Math.max(0,Math.min(lastIndex,at-begin));
                int base=idx*channels*2;
                if(channels==2)out[i]=(data.getShort(base)+data.getShort(base+2))*(.5f/32768f);
                else out[i]=data.getShort(base)/32768f;
            }
            return;
        }
        double ratio=(double)rate/RATE;
        for(int i=0;i<padded;i++){
            double source=(offset+i-FFT/2.0)*ratio;long at=(long)Math.floor(source);float mix=(float)(source-at);
            int a=(int)(Math.max(begin,Math.min(end-1,at))-begin)*channels;
            int b=(int)(Math.max(begin,Math.min(end-1,at+1))-begin)*channels;
            if(channels==2){
                float s0=(data.getShort(a*2)+data.getShort((a+1)*2))*(.5f/32768f);
                float s1=(data.getShort(b*2)+data.getShort((b+1)*2))*(.5f/32768f);
                out[i]=s0*(1-mix)+s1*mix;
            }else{
                out[i]=data.getShort(a*2)/32768f*(1-mix)+data.getShort(b*2)/32768f*mix;
            }
        }
    }

    private void readStereoChunk(RandomAccessFile file,long offset,int rate,int channels,long total,float[][] result)throws IOException{
        int padded=CHUNK+FFT;
        long first=(long)Math.floor((offset-FFT/2.0)*rate/RATE),last=(long)Math.ceil((offset+CHUNK+FFT/2.0)*rate/RATE)+1;
        long begin=Math.max(0,first),end=Math.min(total,last);
        int byteLen=(int)Math.max(0,end-begin)*channels*2;
        if(byteLen<=0){Arrays.fill(result[0],0);Arrays.fill(result[1],0);return;}
        byte[] bytes=new byte[byteLen];
        file.seek(begin*channels*2);file.readFully(bytes);
        ByteBuffer data=ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN);
        if(rate==RATE){
            int lastIndex=(int)(end-begin-1);
            for(int i=0;i<padded;i++){
                long at=offset+i-FFT/2;
                int idx=(int)Math.max(0,Math.min(lastIndex,at-begin));
                int base=idx*channels*2;
                float left=data.getShort(base)/32768f;
                result[0][i]=left;
                result[1][i]=channels==2?data.getShort(base+2)/32768f:left;
            }
            return;
        }
        double ratio=(double)rate/RATE;
        for(int i=0;i<padded;i++){
            double source=(offset+i-FFT/2.0)*ratio;long at=(long)Math.floor(source);float mix=(float)(source-at);
            int aBase=(int)(Math.max(begin,Math.min(end-1,at))-begin)*channels;
            int bBase=(int)(Math.max(begin,Math.min(end-1,at+1))-begin)*channels;
            for(int ch=0;ch<2;ch++){
                int channel=Math.min(ch,channels-1);
                result[ch][i]=data.getShort((aBase+channel)*2)/32768f*(1-mix)+data.getShort((bBase+channel)*2)/32768f*mix;
            }
        }
    }

    /** Packs two consecutive mono chunks into Spleeter's [2, 1, 512, 1024] batch, halving U-Net & FFT work. */
    private void separateMonoPair(OrtEnvironment env,OrtSession vocals,OrtSession backing,Scratch s,int countA,int countB,String id)throws Exception{
        int bins=FFT/2+1,frames=512;
        float[] window=KaraokePitchDsp.HANN_4096,re=s.re,im=s.im,magnitude=s.magnitude;
        int slots=countB>0?2:1;
        if(slots==1)Arrays.fill(magnitude,frames*1024,2*frames*1024,0f);
        for(int slot=0;slot<slots;slot++){
            float[] src=s.chunk[slot];
            for(int f=0;f<frames;f++){
                Arrays.fill(im,0);
                int base=f*HOP;
                for(int i=0;i<FFT;i++)re[i]=src[base+i]*window[i];
                KaraokePitchDsp.fft(re,im,false);
                int row=slot*frames+f;
                System.arraycopy(re,0,s.real[row],0,bins);
                System.arraycopy(im,0,s.imag[row],0,bins);
                int magBase=row*1024;
                for(int b=0;b<1024;b++){float r=re[b],m=im[b];magnitude[magBase+b]=(float)Math.sqrt(r*r+m*m);}
            }
        }
        check(id);
        try(OnnxTensor tensor=OnnxTensor.createTensor(env,FloatBuffer.wrap(magnitude),new long[]{2,1,512,1024});
            OrtSession.Result v=vocals.run(Collections.singletonMap(vocals.getInputNames().iterator().next(),tensor));
            OrtSession.Result a=backing.run(Collections.singletonMap(backing.getInputNames().iterator().next(),tensor))){
            ((OnnxTensor)v.get(0)).getFloatBuffer().get(s.voice);
            ((OnnxTensor)a.get(0)).getFloatBuffer().get(s.accompaniment);
        }
        check(id);
        reconstructMonoSlot(s,0,countA,s.monoA,s.normA);
        if(countB>0)reconstructMonoSlot(s,1,countB,s.monoB,s.normB);
    }

    private void reconstructMonoSlot(Scratch s,int slot,int count,float[] mono,float[] norm){
        int frames=512,limit=count+FFT;
        float[] window=KaraokePitchDsp.HANN_4096,re=s.re,im=s.im;
        Arrays.fill(mono,0,limit,0f);Arrays.fill(norm,0,limit,0f);
        for(int f=0;f<frames;f++){
            int outBase=f*HOP;
            if(outBase>=limit)break;
            int row=slot*frames+f;
            Arrays.fill(re,0);Arrays.fill(im,0);
            float[] rowRe=s.real[row],rowIm=s.imag[row];
            int baseAt=row*1024;
            for(int b=0;b<1024;b++){
                int at=baseAt+b;float v=s.voice[at],a=s.accompaniment[at];
                float v2=v*v,mask=(v2+0.5e-10f)/(v2+a*a+1e-10f);
                float rb=rowRe[b]*mask,ib=rowIm[b]*mask;
                re[b]=rb;im[b]=ib;
                if(b>0){re[FFT-b]=rb;im[FFT-b]=-ib;}
            }
            KaraokePitchDsp.fft(re,im,true);
            int maxI=Math.min(FFT,limit-outBase);
            for(int i=0;i<maxI;i++){
                float w=window[i];
                mono[outBase+i]+=re[i]*w;
                norm[outBase+i]+=w*w;
            }
        }
        int halfFft=FFT/2;
        for(int i=0;i<count;i++){int at=i+halfFft;mono[i]=norm[at]>1e-6f?mono[at]/norm[at]:0f;}
    }

    private void separateStereo(OrtEnvironment env,OrtSession vocals,OrtSession backing,Scratch s,int count,String id)throws Exception{
        int bins=FFT/2+1,frames=512;
        float[] window=KaraokePitchDsp.HANN_4096,re=s.re,im=s.im,magnitude=s.magnitude;
        for(int ch=0;ch<2;ch++){
            float[] src=s.chunk[ch];
            for(int f=0;f<frames;f++){
                Arrays.fill(im,0);
                int base=f*HOP;
                for(int i=0;i<FFT;i++)re[i]=src[base+i]*window[i];
                KaraokePitchDsp.fft(re,im,false);
                int row=ch*frames+f;
                System.arraycopy(re,0,s.real[row],0,bins);
                System.arraycopy(im,0,s.imag[row],0,bins);
                int magBase=row*1024;
                for(int b=0;b<1024;b++){float r=re[b],m=im[b];magnitude[magBase+b]=(float)Math.sqrt(r*r+m*m);}
            }
        }
        check(id);
        try(OnnxTensor tensor=OnnxTensor.createTensor(env,FloatBuffer.wrap(magnitude),new long[]{2,1,512,1024});
            OrtSession.Result v=vocals.run(Collections.singletonMap(vocals.getInputNames().iterator().next(),tensor));
            OrtSession.Result a=backing.run(Collections.singletonMap(backing.getInputNames().iterator().next(),tensor))){
            ((OnnxTensor)v.get(0)).getFloatBuffer().get(s.voice);
            ((OnnxTensor)a.get(0)).getFloatBuffer().get(s.accompaniment);
        }
        check(id);
        int limit=count+FFT;
        float[] mono=s.monoA,norm=s.normA;
        Arrays.fill(mono,0,limit,0f);Arrays.fill(norm,0,limit,0f);
        for(int ch=0;ch<2;ch++){
            for(int f=0;f<frames;f++){
                int outBase=f*HOP;
                if(outBase>=limit)break;
                int row=ch*frames+f;
                Arrays.fill(re,0);Arrays.fill(im,0);
                float[] rowRe=s.real[row],rowIm=s.imag[row];
                int baseAt=row*1024;
                for(int b=0;b<1024;b++){
                    int at=baseAt+b;float v=s.voice[at],a=s.accompaniment[at];
                    float v2=v*v,mask=(v2+0.5e-10f)/(v2+a*a+1e-10f);
                    float rb=rowRe[b]*mask,ib=rowIm[b]*mask;
                    re[b]=rb;im[b]=ib;
                    if(b>0){re[FFT-b]=rb;im[FFT-b]=-ib;}
                }
                KaraokePitchDsp.fft(re,im,true);
                int maxI=Math.min(FFT,limit-outBase);
                for(int i=0;i<maxI;i++){
                    float w=window[i];
                    mono[outBase+i]+=re[i]*w*.5f;
                    norm[outBase+i]+=w*w*.5f;
                }
            }
        }
        int halfFft=FFT/2;
        for(int i=0;i<count;i++){int at=i+halfFft;mono[i]=norm[at]>1e-6f?mono[at]/norm[at]:0f;}
    }

    private JSONArray lines(JSONArray lyrics,JSONArray frames,long duration)throws JSONException{
        JSONArray result=new JSONArray();if(lyrics==null)lyrics=new JSONArray();
        if(lyrics.length()>4000)throw new JSONException("歌词行数过多");
        int cursor=0;
        for(int row=0;row<lyrics.length();row++){
            JSONObject line=lyrics.getJSONObject(row);long start=line.optLong("startMs"),end=Math.min(duration,line.optLong("endMs"));
            if(start<0||end<=start)continue;JSONArray notes=new JSONArray();
            while(cursor<frames.length()&&frames.getJSONArray(cursor).getDouble(0)<start)cursor++;
            JSONObject note=null;
            for(int at=cursor;at<frames.length();at++){
                JSONArray f=frames.getJSONArray(at);double time=f.getDouble(0),midi=f.getDouble(1);if(time>=end)break;
                if(note!=null&&time-note.getDouble("endMs")<=40&&Math.abs(midi-note.getDouble("midi"))<.7)Json.put(note,"endMs",Math.min(end,time+20));
                else{note=Json.obj("startMs",time,"endMs",Math.min(end,time+20),"midi",Math.round(midi));notes.put(note);}
            }
            if(notes.length()>0)result.put(Json.obj("index",row,"startMs",start,"endMs",end,"text",line.optString("text").substring(0,Math.min(2000,line.optString("text").length())),"notes",notes));
        }
        if(result.length()==0)throw new JSONException("有效音高与歌词时间轴没有交集");return result;
    }
}
