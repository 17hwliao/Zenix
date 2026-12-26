package com.zenix.musicplayer;

import android.content.Context;
import android.util.Base64;
import com.k2fsa.sherpa.onnx.*;
import org.json.*;
import java.io.*;
import java.nio.*;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.*;

/** Independent local ASR. No expected lyric, hotword or forced-alignment prompt crosses this boundary. */
final class KaraokeLyricsRecognizer {
    private final Context context;
    private final ThreadPoolExecutor worker=new ThreadPoolExecutor(1,1,0L,TimeUnit.MILLISECONDS,new ArrayBlockingQueue<>(4));
    private final Set<String> cancelled=Collections.synchronizedSet(new HashSet<>());
    private final ScheduledExecutorService timer=Executors.newSingleThreadScheduledExecutor();private ScheduledFuture<?> idle;
    private volatile boolean closed;
    private OfflineRecognizer recognizer;private String language="";
    KaraokeLyricsRecognizer(Context context){this.context=context;}
    void cancel(String id){if(cancelled.size()<128)cancelled.add(id);}
    void close(){closed=true;timer.shutdownNow();try{worker.execute(()->{if(recognizer!=null){recognizer.release();recognizer=null;}});}catch(RejectedExecutionException ignored){}worker.shutdown();}
    void prepare(JSONObject args,java.util.function.BiConsumer<JSONObject,Exception> done){
        String id=args.optString("requestId"),lang=args.optString("language");
        if(!id.matches("[a-fA-F0-9-]{36}")||!Set.of("zh","ja","en").contains(lang)){done.accept(null,new IOException("唱词准备请求无效"));return;}
        try{worker.execute(()->{try{check(id);ensureRecognizer(lang);check(id);done.accept(Json.obj("available",true),null);}
            catch(Exception error){done.accept(null,error);}finally{cancelled.remove(id);releaseWhenIdle();}});}
        catch(RejectedExecutionException error){done.accept(null,new IOException("唱词识别繁忙"));}
    }
    private void releaseWhenIdle(){
        if(closed)return;if(idle!=null)idle.cancel(false);
        idle=timer.schedule(()->{try{worker.execute(()->{if(recognizer!=null){recognizer.release();recognizer=null;}});}catch(RejectedExecutionException ignored){}},45,TimeUnit.SECONDS);
    }
    void recognize(JSONObject args,java.util.function.BiConsumer<JSONObject,Exception> done){
        String id=args.optString("requestId"),lang=args.optString("language");
        if(!id.matches("[a-fA-F0-9-]{36}")||!Set.of("zh","ja","en").contains(lang)||args.optString("pcmBase64").length()>900000){done.accept(null,new IOException("唱词识别请求无效"));return;}
        try{worker.execute(()->{
            OfflineStream stream=null;
            try{
                check(id);byte[] bytes=Base64.decode(args.optString("pcmBase64"),Base64.NO_WRAP);
                if(bytes.length<3200||bytes.length>640000||bytes.length%2!=0)throw new IOException("唱词录音长度无效");
                float[] samples=new float[bytes.length/2];ByteBuffer pcm=ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN);
                double energy=0;for(int i=0;i<samples.length;i++){samples[i]=pcm.getShort()/32768f;energy+=samples[i]*samples[i];}
                if(Math.sqrt(energy/samples.length)<.008){done.accept(Json.obj("text",""),null);return;}
                ensureRecognizer(lang);check(id);stream=recognizer.createStream();stream.acceptWaveform(samples,16000);
                recognizer.decode(stream);check(id);
                String text=recognizer.getResult(stream).getText();if(text.length()>2000)throw new IOException("唱词识别结果过长");
                done.accept(Json.obj("text",text),null);
            }catch(Exception error){done.accept(null,error);}
            finally{if(stream!=null)stream.release();cancelled.remove(id);if(closed&&recognizer!=null){recognizer.release();recognizer=null;}else releaseWhenIdle();}
        });}catch(RejectedExecutionException error){done.accept(null,new IOException("唱词识别繁忙，请稍后重试"));}
    }
    private void check(String id)throws IOException{if(closed||cancelled.contains(id)||Thread.currentThread().isInterrupted())throw new InterruptedIOException("已取消唱词识别");}
    private void ensureRecognizer(String lang)throws Exception{
        if(recognizer!=null&&language.equals(lang))return;
        if(recognizer!=null){recognizer.release();recognizer=null;}
        File encoder=model("tiny-encoder.int8.onnx"),decoder=model("tiny-decoder.int8.onnx"),tokens=model("tiny-tokens.txt");
        OfflineRecognizerConfig config=new OfflineRecognizerConfig();
        config.getFeatConfig().setSampleRate(16000);config.getFeatConfig().setFeatureDim(80);
        config.getModelConfig().getWhisper().setEncoder(encoder.getPath());config.getModelConfig().getWhisper().setDecoder(decoder.getPath());
        config.getModelConfig().getWhisper().setLanguage(lang);config.getModelConfig().getWhisper().setTask("transcribe");
        config.getModelConfig().setTokens(tokens.getPath());config.getModelConfig().setNumThreads(2);config.getModelConfig().setDebug(false);
        recognizer=new OfflineRecognizer(null,config);language=lang;
    }
    private File model(String name)throws Exception{
        Properties manifest=new Properties();try(InputStream in=context.getAssets().open("zenix/karaoke-asr/sha256.properties")){manifest.load(in);}
        String expected=manifest.getProperty(name,"");if(!expected.matches("[a-f0-9]{64}"))throw new IOException("唱词识别模型缺失");
        File dir=new File(context.getFilesDir(),"karaoke-asr-v2");if(!dir.isDirectory()&&!dir.mkdirs())throw new IOException("无法创建唱词模型目录");
        File target=new File(dir,name);if(target.isFile()&&hash(target).equals(expected))return target;
        File stage=new File(dir,name+".tmp");
        try(InputStream in=context.getAssets().open("zenix/karaoke-asr/"+name);OutputStream out=new FileOutputStream(stage)){
            byte[] bytes=new byte[65536];long total=0;for(int n;(n=in.read(bytes))!=-1;){if(closed)throw new InterruptedIOException("已取消唱词模型加载");total+=n;if(total>100L*1024*1024)throw new IOException("唱词模型超过大小限制");out.write(bytes,0,n);}}
        if(!hash(stage).equals(expected)){stage.delete();throw new IOException("唱词模型校验失败");}
        if(!stage.renameTo(target))throw new IOException("无法保存唱词模型");return target;
    }
    private static String hash(File file)throws Exception{
        MessageDigest digest=MessageDigest.getInstance("SHA-256");try(InputStream in=new FileInputStream(file)){byte[] bytes=new byte[65536];for(int n;(n=in.read(bytes))!=-1;)digest.update(bytes,0,n);}
        StringBuilder result=new StringBuilder();for(byte b:digest.digest())result.append(String.format(Locale.ROOT,"%02x",b&255));return result.toString();
    }
}
