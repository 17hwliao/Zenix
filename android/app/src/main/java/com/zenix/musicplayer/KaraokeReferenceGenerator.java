package com.zenix.musicplayer;

import android.content.Context;
import android.media.*;
import org.json.*;
import java.io.*;
import java.nio.*;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.*;
import ai.onnxruntime.*;

/** Phone-only, cancellable preparation. Audio is decoded and processed in bounded chunks, never uploaded. */
final class KaraokeReferenceGenerator {
    private final Context context;private final ZenixRuntime runtime;
    private final ExecutorService work=Executors.newSingleThreadExecutor();
    private volatile String request="";private volatile Future<?> pending;
    private volatile KaraokeAudio analysisInput;
    private static final int FFT=4096,HOP=1024,CHUNK=512*HOP,RATE=44100;
    private static final String VERSION="spleeter-fp16/swift-f0-0.1.1/v2";
    KaraokeReferenceGenerator(Context context,ZenixRuntime runtime){this.context=context;this.runtime=runtime;}
    private void closeInput(){KaraokeAudio input=analysisInput;if(input!=null)new Thread(input::cancelAnalysis,"Zenix-cancel-analysis").start();}
    synchronized void cancel(String id){if(request.equals(id)){request="";closeInput();if(pending!=null)pending.cancel(true);}}
    void destroy(){request="";closeInput();if(pending!=null)pending.cancel(true);work.shutdownNow();KaraokeRecordingSnapshots.close();}
    synchronized void analyze(JSONObject args,java.util.function.BiConsumer<JSONObject,Exception> done){
        String id=args.optString("requestId");
        if(!id.matches("[a-fA-F0-9-]{36}")){done.accept(null,new IOException("音高分析请求无效"));return;}
        if(pending!=null&&!pending.isDone()){done.accept(null,new IOException("已有音高分析任务正在进行"));return;}
        request=id;pending=work.submit(()->{try{done.accept(args.optString("operation").equals("recording")?recording(args,id):generate(args,id),null);}catch(Exception error){done.accept(null,error);}});
    }
    private JSONObject recording(JSONObject args,String id)throws Exception{
        String expected=args.optString("contentSha256");if(!expected.matches("[a-f0-9]{64}"))throw new IOException("录音摘要无效");
        String token=KaraokeRecordingSnapshots.reserve();File file=null;boolean installed=false;
        KaraokeAudio input=new KaraokeAudio(context,runtime,event->{},true);analysisInput=input;
        try{
            file=File.createTempFile("karaoke-recording-",".bin",context.getCacheDir());
            input.copyForAnalysis(args.getJSONObject("track"),file,()->!request.equals(id));check(id);
            if(!digest(file).equals(expected))throw new IOException("这版录音内容已变化，请重新分析音高表");
            check(id);KaraokeRecordingSnapshots.install(token,file);installed=true;return Json.obj("token",token);
        }finally{if(analysisInput==input)analysisInput=null;input.destroy();if(!installed){KaraokeRecordingSnapshots.release(token);if(file!=null)file.delete();}}
    }
    private void check(String id)throws InterruptedIOException{if(!request.equals(id)||Thread.currentThread().isInterrupted())throw new InterruptedIOException("已取消音高分析");}
    private File model(String name)throws IOException{
        File dir=new File(context.getFilesDir(),"karaoke-models-v2");if(!dir.isDirectory()&&!dir.mkdirs())throw new IOException("无法创建音高模型目录");
        File model=new File(dir,name);
        // Packaged models use a build-time SHA manifest. Existing files are revalidated before inference.
        Properties manifest=new Properties();try(InputStream in=context.getAssets().open("zenix/karaoke-models/sha256.properties")){manifest.load(in);}
        String expected=manifest.getProperty(name,"");if(!expected.matches("[a-f0-9]{64}"))throw new IOException("音高分析模型缺失，请更新包含分析模型的客户端");
        if(model.isFile()&&digest(model).equals(expected))return model;
        File stage=new File(dir,name+".tmp");
        try(InputStream in=context.getAssets().open("zenix/karaoke-models/"+name);OutputStream out=new FileOutputStream(stage)){
            byte[] bytes=new byte[65536];long total=0;for(int n;(n=in.read(bytes))!=-1;){total+=n;if(total>30*1024*1024)throw new IOException("音高模型超过大小限制");out.write(bytes,0,n);}}
        if(!digest(stage).equals(expected)){stage.delete();throw new IOException("音高模型校验失败");}
        if(!stage.renameTo(model))throw new IOException("无法保存音高模型");return model;
    }
    private static String digest(File file)throws IOException{
        try{MessageDigest digest=MessageDigest.getInstance("SHA-256");try(InputStream in=new FileInputStream(file)){byte[] bytes=new byte[65536];for(int n;(n=in.read(bytes))!=-1;)digest.update(bytes,0,n);}
            StringBuilder result=new StringBuilder();for(byte b:digest.digest())result.append(String.format(Locale.ROOT,"%02x",b&255));return result.toString();}
        catch(java.security.NoSuchAlgorithmException error){throw new IOException(error);}
    }
    private JSONObject generate(JSONObject args,String id)throws Exception{
        JSONObject track=args.optJSONObject("track");if(track==null||track.optDouble("duration")<=0||track.optDouble("duration")>1200)throw new IOException("音高分析支持 20 分钟以内的完整录音");
        check(id);File vocalModel=model("vocals.fp16.onnx"),backingModel=model("accompaniment.fp16.onnx"),pitchModel=model("swift-f0-v0.1.1.onnx");
        File stage=new File(context.getCacheDir(),"karaoke-reference-"+id);if(!stage.mkdir())throw new IOException("无法创建音高分析临时目录");
        KaraokeAudio input=new KaraokeAudio(context,runtime,event->{},true);
        analysisInput=input;
        File audio=new File(stage,"source.bin"),pcm=new File(stage,"decoded.pcm");
        try{
            input.copyForAnalysis(track,audio,()->!request.equals(id));check(id);
            String sha=digest(audio);
            int[] format=decode(audio,pcm,id);int rate=format[0],channels=format[1];long samples=pcm.length()/2/channels;
            double durationMs=samples*1000.0/rate;
            if(durationMs<500||durationMs>1200000||Math.abs(durationMs-track.optDouble("duration")*1000)>Math.max(1000,durationMs*.01))throw new IOException("实际录音时长与歌曲版本不一致");
            JSONArray frames=new JSONArray();
            OrtEnvironment environment=OrtEnvironment.getEnvironment();
            try(OrtSession.SessionOptions options=new OrtSession.SessionOptions()){
                options.setIntraOpNumThreads(2);
                try(OrtSession vocals=environment.createSession(vocalModel.getPath(),options);OrtSession backing=environment.createSession(backingModel.getPath(),options);
                    OrtSession pitch=environment.createSession(pitchModel.getPath(),options);
                    RandomAccessFile decoded=new RandomAccessFile(pcm,"r")){
                    long total=(long)Math.ceil(samples*(double)RATE/rate);
                    for(long offset=0;offset<total;offset+=CHUNK){
                        check(id);int count=(int)Math.min(CHUNK,total-offset);
                        float[][] chunk=readChunk(decoded,offset,count,rate,channels,samples);
                        float[] mono=separate(environment,vocals,backing,chunk,count,id);
                        int outCount=Math.max(256,(int)Math.ceil(count*16000.0/RATE));float[] down=new float[outCount];
                        for(int i=0;i<outCount;i++){double at=i*RATE/16000.0;int first=(int)at;float fraction=(float)(at-first);
                            down[i]=mono[Math.min(first,count-1)]*(1-fraction)+mono[Math.min(first+1,count-1)]*fraction;}
                        try(OnnxTensor tensor=OnnxTensor.createTensor(environment,FloatBuffer.wrap(down),new long[]{1,outCount});
                            OrtSession.Result result=pitch.run(Collections.singletonMap("input_audio",tensor))){
                            FloatBuffer hz=((OnnxTensor)result.get("pitch_hz").get()).getFloatBuffer(),confidence=((OnnxTensor)result.get("confidence").get()).getFloatBuffer();
                            for(int i=0;i<outCount;i+=320){double at=offset*1000.0/RATE+i/16.0;if(at>=durationMs)break;
                                int f=Math.max(0,Math.min(hz.limit()-1,(int)Math.round((i-127.5)/256.0)));
                                float frequency=hz.get(f),certainty=confidence.get(f);double energy=0;int begin=Math.max(0,i-256),end=Math.min(outCount,i+256);
                                for(int n=begin;n<end;n++)energy+=down[n]*down[n];energy=Math.sqrt(energy/Math.max(1,end-begin));
                                double midi=69+12*Math.log(frequency/440.0)/Math.log(2);
                                if(frequency>=46.875&&frequency<=2093.75&&certainty>=.9&&energy>=.006&&Double.isFinite(midi))
                                    frames.put(Json.array(Math.round(at),Math.round(midi*10000)/10000.0,Math.round(certainty*10000)/10000.0));
                            }
                        }
                    }
                }
            }
            check(id);if(frames.length()<20)throw new IOException("这版录音没有足够可信的主唱音高，可导入音高表或换用原唱版本");
            JSONArray lines=lines(args.optJSONArray("lyrics"),frames,(long)durationMs);
            return Json.obj("contentSha256",sha,"durationMs",Math.round(durationMs),"modelVersion",VERSION,"lines",lines,"frames",frames);
        }finally{if(analysisInput==input)analysisInput=null;input.destroy();audio.delete();pcm.delete();stage.delete();}
    }
    private int[] decode(File input,File pcm,String id)throws Exception{
        MediaExtractor extractor=new MediaExtractor();MediaCodec codec=null;
        try(OutputStream out=new BufferedOutputStream(new FileOutputStream(pcm))){
            extractor.setDataSource(input.getPath());MediaFormat format=null;
            for(int i=0;i<extractor.getTrackCount();i++){MediaFormat f=extractor.getTrackFormat(i);String mime=f.getString(MediaFormat.KEY_MIME);if(mime!=null&&mime.startsWith("audio/")){extractor.selectTrack(i);format=f;break;}}
            if(format==null)throw new IOException("无法解码这版录音的音轨");
            codec=MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME));codec.configure(format,null,null,0);codec.start();
            MediaCodec.BufferInfo info=new MediaCodec.BufferInfo();boolean inputEnd=false,outputEnd=false;int rate=0,channels=0,encoding=AudioFormat.ENCODING_PCM_16BIT;long bytes=0;
            long progressAt=android.os.SystemClock.elapsedRealtime();
            while(!outputEnd){check(id);if(android.os.SystemClock.elapsedRealtime()-progressAt>30000)throw new IOException("音频解码没有进展，请重新准备这版录音");
                if(!inputEnd){int at=codec.dequeueInputBuffer(10000);if(at>=0){ByteBuffer buffer=codec.getInputBuffer(at);int n=extractor.readSampleData(buffer,0);
                    if(n<0){codec.queueInputBuffer(at,0,0,0,MediaCodec.BUFFER_FLAG_END_OF_STREAM);inputEnd=true;}
                    else{codec.queueInputBuffer(at,0,n,extractor.getSampleTime(),0);extractor.advance();progressAt=android.os.SystemClock.elapsedRealtime();}}}
                int at=codec.dequeueOutputBuffer(info,10000);
                if(at==MediaCodec.INFO_OUTPUT_FORMAT_CHANGED){MediaFormat f=codec.getOutputFormat();rate=f.getInteger(MediaFormat.KEY_SAMPLE_RATE);channels=f.getInteger(MediaFormat.KEY_CHANNEL_COUNT);if(f.containsKey(MediaFormat.KEY_PCM_ENCODING))encoding=f.getInteger(MediaFormat.KEY_PCM_ENCODING);
                    if(rate<8000||rate>192000||channels<1||channels>2)throw new IOException("当前分析不支持这版录音的采样格式");}
                else if(at>=0){ByteBuffer buffer=codec.getOutputBuffer(at);buffer.position(info.offset);buffer.limit(info.offset+info.size);buffer.order(ByteOrder.LITTLE_ENDIAN);
                    progressAt=android.os.SystemClock.elapsedRealtime();
                    if(encoding==AudioFormat.ENCODING_PCM_FLOAT){while(buffer.remaining()>=4){int sample=(int)(Math.max(-1,Math.min(1,buffer.getFloat()))*32767);out.write(sample&255);out.write(sample>>8&255);bytes+=2;}}
                    else if(encoding==AudioFormat.ENCODING_PCM_16BIT){byte[] b=new byte[info.size];buffer.get(b);out.write(b);bytes+=b.length;}
                    else throw new IOException("音轨解码格式不受支持");
                    outputEnd=(info.flags&MediaCodec.BUFFER_FLAG_END_OF_STREAM)!=0;codec.releaseOutputBuffer(at,false);
                    if(bytes>360L*1024*1024)throw new IOException("解码音频超过本机分析限制");}
            }
            if(rate==0||channels==0)throw new IOException("未能读取录音采样格式");return new int[]{rate,channels};
        }finally{extractor.release();if(codec!=null){try{codec.stop();}catch(Exception ignored){}codec.release();}}
    }
    private float[][] readChunk(RandomAccessFile file,long offset,int count,int rate,int channels,long total)throws IOException{
        int padded=CHUNK+FFT;float[][] result=new float[2][padded];
        long first=(long)Math.floor((offset-FFT/2.0)*rate/RATE),last=(long)Math.ceil((offset+CHUNK+FFT/2.0)*rate/RATE)+1;
        long begin=Math.max(0,first),end=Math.min(total,last);byte[] bytes=new byte[(int)Math.max(0,end-begin)*channels*2];
        file.seek(begin*channels*2);file.readFully(bytes);ByteBuffer data=ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN);
        for(int i=0;i<padded;i++){
            double source=(offset+i-FFT/2.0)*rate/RATE;long at=(long)Math.floor(source);float mix=(float)(source-at);
            for(int ch=0;ch<2;ch++){
                int channel=Math.min(ch,channels-1);int a=(int)(Math.max(begin,Math.min(end-1,at))-begin)*channels+channel,b=(int)(Math.max(begin,Math.min(end-1,at+1))-begin)*channels+channel;
                result[ch][i]=data.getShort(a*2)/32768f*(1-mix)+data.getShort(b*2)/32768f*mix;
            }
        }return result;
    }
    private float[] separate(OrtEnvironment env,OrtSession vocals,OrtSession backing,float[][] audio,int count,String id)throws Exception{
        int bins=FFT/2+1,frames=512;float[] magnitude=new float[2*frames*1024];
        float[][] real=new float[2*frames][bins],imag=new float[2*frames][bins];float[] re=new float[FFT],im=new float[FFT],window=new float[FFT];
        for(int i=0;i<FFT;i++)window[i]=(float)(.5-.5*Math.cos(2*Math.PI*i/FFT));
        for(int ch=0;ch<2;ch++)for(int f=0;f<frames;f++){
            Arrays.fill(im,0);for(int i=0;i<FFT;i++)re[i]=audio[ch][f*HOP+i]*window[i];KaraokePitchDsp.fft(re,im,false);
            int row=ch*frames+f;System.arraycopy(re,0,real[row],0,bins);System.arraycopy(im,0,imag[row],0,bins);
            for(int b=0;b<1024;b++)magnitude[row*1024+b]=(float)Math.hypot(re[b],im[b]);
        }
        check(id);float[] voice,accompaniment;
        try(OnnxTensor tensor=OnnxTensor.createTensor(env,FloatBuffer.wrap(magnitude),new long[]{2,1,512,1024});
            OrtSession.Result v=vocals.run(Collections.singletonMap(vocals.getInputNames().iterator().next(),tensor));
            OrtSession.Result a=backing.run(Collections.singletonMap(backing.getInputNames().iterator().next(),tensor))){
            voice=new float[magnitude.length];accompaniment=new float[magnitude.length];
            ((OnnxTensor)v.get(0)).getFloatBuffer().get(voice);((OnnxTensor)a.get(0)).getFloatBuffer().get(accompaniment);
        }
        float[] mono=new float[count+FFT],norm=new float[count+FFT];
        for(int ch=0;ch<2;ch++)for(int f=0;f<frames;f++){
            int row=ch*frames+f;Arrays.fill(re,0);Arrays.fill(im,0);
            for(int b=0;b<1024;b++){int at=row*1024+b;float v=voice[at],a=accompaniment[at];float mask=(v*v+1e-10f/2)/(v*v+a*a+1e-10f);
                re[b]=real[row][b]*mask;im[b]=imag[row][b]*mask;if(b>0){re[FFT-b]=re[b];im[FFT-b]=-im[b];}}
            KaraokePitchDsp.fft(re,im,true);
            for(int i=0;i<FFT;i++){int at=f*HOP+i;if(at>=mono.length)break;mono[at]+=re[i]*window[i]*.5f;norm[at]+=window[i]*window[i]*.5f;}
        }
        float[] result=new float[count];for(int i=0;i<count;i++){int at=i+FFT/2;result[i]=norm[at]>1e-6?mono[at]/norm[at]:0;}return result;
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
