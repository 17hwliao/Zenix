package com.zenix.musicplayer;

import android.app.Activity;
import android.content.*;
import android.content.pm.*;
import android.net.Uri;
import android.os.Build;
import androidx.core.content.FileProvider;
import org.json.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.spec.X509EncodedKeySpec;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.BooleanSupplier;

/** Update work has its own serial worker and never blocks the music source queue. */
final class AppUpdates {
    final ExecutorService worker=Executors.newSingleThreadExecutor();
    private final Context context; private final JSONObject config;
    private JSONObject state, artifact; private File ready;
    private volatile boolean downloading;
    private String queuedOperation;
    private volatile boolean cancelled; private volatile boolean paused; private volatile okhttp3.Call connection;
    private final UpdateHttp http = new UpdateHttp();
    private final String currentVersion; private final long currentBuild;
    private static final JSONArray HOSTS=new JSONArray(Arrays.asList("raw.githubusercontent.com","github.com","release-assets.githubusercontent.com","objects.githubusercontent.com"));
    private static final String APK_FILE_PATTERN="^zenix-r[0-9]+-[a-f0-9]{64}\\.apk(\\.part)?$";
    AppUpdates(Context context) throws Exception {
        this.context=context.getApplicationContext();
        config=new JSONObject(new String(SourceHttp.bounded(context.getAssets().open("zenix/distribution.json"),16384),StandardCharsets.UTF_8));
        PackageInfo own=context.getPackageManager().getPackageInfo(context.getPackageName(),0);
        currentVersion=own.versionName;currentBuild=version(own);
        state=Json.obj("status","idle","currentVersion",currentVersion,"currentBuild",currentBuild,"progress",0,"message","尚未检查更新");
    }
    private static long version(PackageInfo info){return Build.VERSION.SDK_INT>=28?info.getLongVersionCode():info.versionCode;}
    private static String formatBytes(long bytes){
        if(bytes<=0)return "0 B";
        if(bytes>=1024L*1024L)return String.format(Locale.ROOT,"%.1f MB",bytes/(1024.0*1024.0));
        if(bytes>=1024L)return Math.round(bytes/1024.0)+" KB";
        return bytes+" B";
    }
    private File updatesDirectory(){return new File(context.getFilesDir(),"updates");}
    private boolean hasCachedFiles(){
        File[] files=updatesDirectory().listFiles();
        if(files==null)return false;
        for(File file:files)if(file.isFile()&&file.getName().matches(APK_FILE_PATTERN))return true;
        return false;
    }
    private void pruneUpdates(File directory,Set<String> keep){
        File[] files=directory.listFiles();
        if(files==null)return;
        for(File file:files){
            if(file.isFile()&&!keep.contains(file.getName())&&file.getName().matches(APK_FILE_PATTERN))file.delete();
        }
    }
    synchronized JSONObject state() throws Exception {
        if("idle".equals(state.optString("status")))set("hasPendingPartial",hasCachedFiles());
        return new JSONObject(state.toString());
    }
    private synchronized void set(String key,Object value){Json.put(state,key,value);}
    private synchronized String status(){return state.optString("status");}
    private synchronized void reset(){state=Json.obj("status","checking","currentVersion",currentVersion,"currentBuild",currentBuild,"progress",0,"message","正在检查更新");}
    boolean isDownloading() { return downloading; }

    // Reserve before dispatch. A second tap can arrive before the worker enters download().
    synchronized boolean reserve(String operation) {
        if (queuedOperation != null || downloading || Arrays.asList("checking","downloading","installing").contains(status())) return false;
        if ("download".equals(operation) && !canDownload()) return false;
        queuedOperation = operation;
        paused = cancelled = false;
        return true;
    }
    synchronized void releaseReservation() { queuedOperation = null; }
    private boolean canDownload() {
        return artifact != null && Arrays.asList("available","paused","error","ready").contains(status());
    }
    void pause() { interrupt(true); }
    void cancel() { interrupt(false); }
    private void interrupt(boolean pause) {
        okhttp3.Call active;
        synchronized (this) {
            if (!downloading && !"download".equals(queuedOperation)) return;
            if (cancelled) return; // Teardown must not replace an explicit pause.
            paused = pause;
            cancelled = true;
            active = connection;
        }
        // OkHttp wakes a blocked read. Only the worker closes streams and publishes final bytes.
        if (active != null) active.cancel();
    }
    private synchronized void downloadedReady(File file,String message,long size,int segmentCount,boolean cached) throws InterruptedIOException {
        if(cancelled)throw new InterruptedIOException("下载已取消");
        ready=file;set("status","ready");set("progress",100);set("downloadedBytes",size);set("totalBytes",size);
        set("segmentIndex",segmentCount);set("segmentCount",segmentCount);set("resumable",false);set("cached",cached);set("hasPendingPartial",false);
        set("message",message);
    }
    private String text(String url,boolean restricted,int limit) throws Exception {
        if(!new URI(url).getScheme().equals("https"))throw new Exception("请使用 HTTPS 地址");
        JSONArray allowed=new JSONArray(HOSTS.toString());if(!restricted)allowed.put(new URI(url).getHost());
        if(!restricted){
            // User-supplied source bundles keep the music-source SSRF boundary.
            JSONObject response=SourceHttp.request(url,new JSONObject(),allowed);
            int code=response.optInt("status");if(code!=200)throw new Exception("连接失败（HTTP "+code+"）");
            byte[] data=android.util.Base64.decode(response.getString("data"),android.util.Base64.DEFAULT);
            if(data.length>limit)throw new Exception("分享内容超过大小限制");return new String(data,StandardCharsets.UTF_8);
        }
        try(okhttp3.Response response=http.open(url,25000,()->cancelled,c->connection=c)){
            if(response.code()==404)throw new FileNotFoundException("此通道尚未发布更新清单");
            if(response.code()!=200)throw new IOException("更新服务器连接失败（HTTP "+response.code()+"）");
            okhttp3.ResponseBody body=response.body();if(body==null)throw new IOException("更新清单为空");
            if(body.contentLength()>limit)throw new IOException("更新清单超过大小限制");
            return new String(SourceHttp.bounded(body.byteStream(),limit),StandardCharsets.UTF_8);
        }finally{connection=null;}

    }
    JSONObject check(String channel) throws Exception {
        synchronized (this) {
            if (downloading || Arrays.asList("checking","downloading","installing").contains(status())) return state();
            if (!Arrays.asList("stable","preview").contains(channel)) throw new Exception("更新通道无效");
            cancelled=false;reset();set("channel",channel);artifact=null;ready=null;
        }
        try {
            JSONObject envelope=new JSONObject(text(config.getJSONObject("feeds").getString(channel),true,256*1024));
            byte[] bytes=android.util.Base64.decode(envelope.getString("payload"),android.util.Base64.DEFAULT);
            PublicKey key=KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(android.util.Base64.decode(config.getString("publicKeySpki"),android.util.Base64.DEFAULT)));
            java.security.Signature verifier=java.security.Signature.getInstance("SHA256withRSA");verifier.initVerify(key);verifier.update(bytes);
            if(!"zenix-signed-release".equals(envelope.optString("format"))||!verifier.verify(android.util.Base64.decode(envelope.getString("signature"),android.util.Base64.DEFAULT)))throw new Exception("发布签名校验失败，已停止更新");
            JSONObject manifest=new JSONObject(new String(bytes,StandardCharsets.UTF_8));
            if(manifest.optInt("schemaVersion")!=1||!channel.equals(manifest.optString("channel")))throw new Exception("更新清单格式错误");
            JSONObject item=manifest.getJSONObject("artifacts").optJSONObject("android");
            if(item==null){set("status","unpublished");set("message","当前通道尚未发布 Android 更新");return state();}
            if(item.optLong("build")<=currentBuild){
                pruneUpdates(updatesDirectory(),Collections.emptySet());
                set("status","current");set("hasPendingPartial",false);set("message","已是此通道的最新版本（r"+currentBuild+"）");return state();
            }
            UpdateUrlPolicy.validate(item.getString("url"));URI uri=new URI(item.getString("url"));long size=item.optLong("size");
            if(!"https".equals(uri.getScheme())||!"github.com".equals(uri.getHost())||uri.getUserInfo()!=null||!uri.getPath().startsWith("/17hwliao/Zenix/releases/download/")||!uri.getPath().endsWith(".apk")||!item.optString("sha256").matches("[a-f0-9]{64}")||size<1||size>512L*1024*1024)throw new Exception("安装包信息无效");
            artifact=item;set("build",item.getLong("build"));set("version",item.getString("version"));set("notes",manifest.optString("notes"));
            File directory=updatesDirectory();
            String name="zenix-r"+item.getLong("build")+"-"+item.getString("sha256")+".apk";
            File target=new File(directory,name),partial=new File(directory,name+".part");
            int segmentCount=(int)Math.max(1L,(size+UpdateDownload.DEFAULT_SEGMENT_BYTES-1)/UpdateDownload.DEFAULT_SEGMENT_BYTES);
            set("totalBytes",size);set("segmentCount",segmentCount);
            pruneUpdates(directory,new HashSet<>(Arrays.asList(name,name+".part")));
            if(target.isFile()&&target.length()==size&&hashFile(target,()->false).equals(item.getString("sha256"))){
                try{validateApk(target,item,false);downloadedReady(target,"已缓存校验通过的更新包（"+item.getString("version")+" · r"+item.getLong("build")+"），无需重复下载，点击后由系统确认安装",size,segmentCount,true);return state();}
                catch(Exception ignored){target.delete();}
            }
            if(partial.isFile()){
                long existing=partial.length();
                if(existing==size){
                    try{
                        if(hashFile(partial,()->false).equals(item.getString("sha256"))){
                            validateApk(partial,item,false);
                            if(!target.exists()||target.delete()){
                                if(partial.renameTo(target)){
                                    downloadedReady(target,"已恢复校验通过的更新包（"+item.getString("version")+" · r"+item.getLong("build")+"），无需重复下载，点击后由系统确认安装",size,segmentCount,true);
                                    return state();
                                }
                            }
                        } else { partial.delete(); }
                    }catch(Exception ignored){ partial.delete(); }
                } else if(existing>0&&existing<size){
                    int pct=(int)(existing*100/size);
                    int segIndex=(int)Math.min(segmentCount,existing/UpdateDownload.DEFAULT_SEGMENT_BYTES+1);
                    set("status","available");set("progress",pct);set("downloadedBytes",existing);set("resumedBytes",existing);
                    set("segmentIndex",segIndex);set("resumable",true);set("cached",false);set("hasPendingPartial",true);
                    set("message","发现新版本 "+item.getString("version")+" · r"+item.getLong("build")+"（已缓存 "+formatBytes(existing)+" / "+formatBytes(size)+"，可继续下载）");
                    return state();
                } else { partial.delete(); }
            }
            set("status","available");set("progress",0);set("downloadedBytes",0L);set("resumedBytes",0L);
            set("segmentIndex",0);set("resumable",false);set("cached",false);set("hasPendingPartial",false);
            set("message","发现新版本 "+item.getString("version")+" · r"+item.getLong("build"));
        }catch(Exception error){set("status",error instanceof FileNotFoundException?"unpublished":"error");set("message",Json.message(error));}
        return state();
    }
    JSONObject download() throws Exception {
        final JSONObject item;
        synchronized (this) {
            if (downloading || !canDownload()) return state();
            if (!"download".equals(queuedOperation)) paused = cancelled = false;
            downloading = true;
            item = artifact;
            set("status","downloading");
        }
        try {
            return transfer(item);
        } finally {
            synchronized (this) {
                connection = null;
                paused = false;
                downloading = false;
            }
        }
    }
    private JSONObject transfer(JSONObject item) throws Exception {
        long expected=item.getLong("size");
        int segmentCount=(int)Math.max(1L,(expected+UpdateDownload.DEFAULT_SEGMENT_BYTES-1)/UpdateDownload.DEFAULT_SEGMENT_BYTES);
        set("totalBytes",expected);set("segmentCount",segmentCount);set("cached",false);set("message","正在下载更新，音乐继续播放");
        // An OEM installer can retain a previously parsed APK for the same content
        // URI. Never reuse that URI for different bytes or overwrite an installer
        // input while it is open. Each signed build/hash has its own immutable name.
        File directory=updatesDirectory();
        String name="zenix-r"+item.getLong("build")+"-"+item.getString("sha256")+".apk";
        File target=new File(directory,name),partial=new File(directory,name+".part");
        try {
            validationActive(true);
            if(!directory.isDirectory()&&!directory.mkdirs())throw new IOException("无法创建更新目录");
            if(target.isFile()&&target.length()==expected&&hashFile(target,()->cancelled).equals(item.getString("sha256"))){validateApk(target,item,true);downloadedReady(target,"已读取校验通过的更新包，点击后由系统确认安装",expected,segmentCount,true);return state();}
            long initialPartial=partial.isFile()&&partial.length()>0&&partial.length()<expected?partial.length():0L;
            set("resumedBytes",initialPartial);
            UpdateDownload.fetch(http,item.getString("url"),partial,expected,item.getString("sha256"),()->cancelled,c->connection=c,total->{
                int pct=(int)(total*100/expected);
                int segIndex=(int)Math.min(segmentCount,Math.min(total,Math.max(0L,expected-1))/UpdateDownload.DEFAULT_SEGMENT_BYTES+1);
                set("progress",pct);set("downloadedBytes",total);set("segmentIndex",segIndex);set("resumable",total>0&&total<expected);
                if(segmentCount>1)set("message","正在后台分片下载（第 "+segIndex+"/"+segmentCount+" 片 · "+formatBytes(total)+" / "+formatBytes(expected)+"），音乐继续播放");
            });
            if(cancelled)throw new InterruptedIOException("下载已取消");
            try{validateApk(partial,item,true);}catch(InterruptedIOException cancelledValidation){throw cancelledValidation;}catch(Exception invalid){partial.delete();throw invalid;}
            if(cancelled)throw new InterruptedIOException("下载已取消");
            if(target.exists()&&!target.delete())throw new IOException("无法替换旧更新包");if(!partial.renameTo(target))throw new IOException("无法保存更新包");
            pruneUpdates(directory,Collections.singleton(name));
            downloadedReady(target,"更新已就绪，点击后由系统确认安装",expected,segmentCount,false);
        }catch(Exception error){
            synchronized (this) {
                long kept=partial.isFile()?Math.min(partial.length(),expected):0L;
                set("downloadedBytes",kept);set("totalBytes",expected);set("progress",kept>0?(int)(kept*100/expected):0);
                set("resumable",kept>0&&kept<expected);set("hasPendingPartial",kept>0&&kept<expected);
                if(cancelled&&paused){
                    set("status","paused");
                    set("message",kept>0?"下载已暂停（已保存 "+formatBytes(kept)+" / "+formatBytes(expected)+"），可随时继续续传":"下载已暂停，可随时继续下载");
                } else {
                    set("status","error");
                    set("message",cancelled?"下载已取消，已保留进度，可继续下载":Json.message(error));
                }
            }
        }
        return state();
    }
    private void validateApk(File file,JSONObject item) throws Exception {validateApk(file,item,false);}
    private void validationActive(boolean allowCancel) throws InterruptedIOException {if(allowCancel&&cancelled)throw new InterruptedIOException("下载已取消");}
    @SuppressWarnings("deprecation") private void validateApk(File file,JSONObject item,boolean allowCancel) throws Exception {
        validationActive(allowCancel);
        PackageManager pm=context.getPackageManager();int flags=Build.VERSION.SDK_INT>=28?PackageManager.GET_SIGNING_CERTIFICATES:PackageManager.GET_SIGNATURES;
        PackageInfo installed=pm.getPackageInfo(context.getPackageName(),flags),incoming=pm.getPackageArchiveInfo(file.getAbsolutePath(),flags);
        validationActive(allowCancel);
        if(incoming==null||!context.getPackageName().equals(incoming.packageName)||version(incoming)!=item.getLong("build")||!item.getString("version").equals(incoming.versionName)||version(incoming)<=currentBuild)throw new Exception("安装包标识或版本不匹配");
        android.content.pm.Signature[] a=Build.VERSION.SDK_INT>=28?installed.signingInfo.getApkContentsSigners():installed.signatures;
        android.content.pm.Signature[] b=Build.VERSION.SDK_INT>=28?incoming.signingInfo.getApkContentsSigners():incoming.signatures;
        Set<String> own=new HashSet<>(),next=new HashSet<>();for(android.content.pm.Signature s:a){validationActive(allowCancel);own.add(hex(MessageDigest.getInstance("SHA-256").digest(s.toByteArray())));}for(android.content.pm.Signature s:b){validationActive(allowCancel);next.add(hex(MessageDigest.getInstance("SHA-256").digest(s.toByteArray())));}
        if(own.isEmpty()||!own.equals(next))throw new Exception("新版本与当前应用签名不同，不能覆盖安装。请使用同一发行密钥构建");
        validationActive(allowCancel);
    }
    JSONObject install(Activity activity) throws Exception {
        if(ready==null||!"ready".equals(status()))throw new Exception("安装包尚未就绪");
        if(!hashFile(ready).equals(artifact.getString("sha256")))throw new Exception("安装包发生变化，请重新下载");validateApk(ready,artifact);
        if(Build.VERSION.SDK_INT>=26&&!context.getPackageManager().canRequestPackageInstalls()){
            set("message","请允许 Zenix 安装应用，返回后再次点击安装");activity.runOnUiThread(()->activity.startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+context.getPackageName()))));return state();
        }
        Uri uri=FileProvider.getUriForFile(context,context.getPackageName()+".fileprovider",ready);
        activity.runOnUiThread(()->activity.startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(uri,"application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)));
        set("message","请在系统窗口确认安装；取消后可再次安装");return state();
    }
    String sourceBundle(String url) throws Exception {String address=url.isEmpty()?config.optString("managedSourcesUrl"):url;if(address.isEmpty())throw new Exception("尚未配置专用源分享地址，可选择分享包文件或粘贴链接");return text(address,false,4*1024*1024);}
    private static String hashFile(File file) throws Exception {return hashFile(file,()->false);}
    private static String hashFile(File file,BooleanSupplier cancelled) throws Exception {MessageDigest digest=MessageDigest.getInstance("SHA-256");try(InputStream input=new FileInputStream(file)){byte[] bytes=new byte[65536];int n;while((n=input.read(bytes))!=-1){if(cancelled.getAsBoolean())throw new InterruptedIOException("下载已取消");digest.update(bytes,0,n);}}if(cancelled.getAsBoolean())throw new InterruptedIOException("下载已取消");return hex(digest.digest());}
    private static String hex(byte[] bytes){StringBuilder out=new StringBuilder();for(byte b:bytes)out.append(String.format(Locale.ROOT,"%02x",b&255));return out.toString();}
}
