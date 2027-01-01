package com.zenix.musicplayer;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import org.json.*;

/** User-initiated LAN remote control. Does not use source or update networking. */
final class RemoteClient {
    private static final class NetworkFailure extends IOException {
        NetworkFailure(String message) { super(message); }
    }
    private String base="",token="",connectionId="";private boolean approved;private long pairedAt;
    private volatile boolean closed;private volatile HttpURLConnection active;
    static String address(String raw)throws Exception {
        String value=raw.trim().replaceFirst("^http://","");
        if(!value.matches("[0-9.]+:[0-9]{1,5}"))throw new IOException("请填写电脑显示的局域网 IP:端口");
        String[] parts=value.split(":"),octets=parts[0].split("\\.");if(octets.length!=4)throw new IOException("电脑地址无效");int[] ip=new int[4];
        for(int i=0;i<4;i++){if(!octets[i].matches("0|[1-9][0-9]{0,2}"))throw new IOException("电脑地址无效");ip[i]=Integer.parseInt(octets[i]);if(ip[i]>255)throw new IOException("电脑地址无效");}
        int port=Integer.parseInt(parts[1]);if(port<1||port>65535||!(ip[0]==10||ip[0]==192&&ip[1]==168||ip[0]==172&&ip[1]>=16&&ip[1]<=31||ip[0]==127&&ip[1]==0&&ip[2]==0&&ip[3]==1))throw new IOException("只能连接同一局域网中的电脑地址");
        return "http://"+parts[0]+":"+port;
    }
    private Object post(String target,JSONObject body)throws Exception {
        if(closed)throw new IOException("遥控已关闭");
        HttpURLConnection connection=(HttpURLConnection)new URL(target+"/api").openConnection();active=connection;
        connection.setInstanceFollowRedirects(false);connection.setConnectTimeout(2200);connection.setReadTimeout(3500);connection.setRequestMethod("POST");connection.setDoOutput(true);connection.setUseCaches(false);
        connection.setRequestProperty("Content-Type","application/json; charset=utf-8");connection.setRequestProperty("Origin",target);connection.setRequestProperty("Accept","application/json");
        byte[] bytes=body.toString().getBytes(StandardCharsets.UTF_8);connection.setFixedLengthStreamingMode(bytes.length);
        long deadline=System.nanoTime()+8_000_000_000L;
        try {
            try(OutputStream out=connection.getOutputStream()){out.write(bytes);}
            int status=connection.getResponseCode();if(status!=200)throw new IOException(status>=300&&status<400?"电脑地址发生跳转，已拒绝连接":"电脑未接受请求，请检查配对码、电脑确认状态或重新配对");
            ByteArrayOutputStream out=new ByteArrayOutputStream();try(InputStream in=connection.getInputStream()){byte[] buffer=new byte[4096];int read;while((read=in.read(buffer))!=-1){if(closed||System.nanoTime()>deadline)throw new IOException("遥控连接超时或已取消");if(out.size()+read>4*1024*1024)throw new IOException("遥控响应过大");out.write(buffer,0,read);}}
            Object result=new JSONTokener(out.toString("UTF-8")).nextValue();if(closed)throw new IOException("遥控已关闭");return result;
        }catch(SocketTimeoutException|SocketException error){
            String addr=target.replaceFirst("^http://","");
            throw new NetworkFailure("无法连接到 "+addr+"（网络不通或超时）。请确认手机和电脑连在同一个 Wi-Fi 或热点（勿让手机走 5G 流量，校园网存在隔离时建议电脑直接连手机热点）。");
        }finally{active=null;connection.disconnect();}
    }
    private JSONObject request(String action,JSONObject extra)throws Exception {
        JSONObject body=Json.obj("action",action,"token",token);if(extra!=null)for(java.util.Iterator<String> keys=extra.keys();keys.hasNext();){String key=keys.next();body.put(key,extra.get(key));}
        Object value=post(base,body);return value instanceof JSONObject?(JSONObject)value:new JSONObject();
    }
    synchronized JSONObject invoke(JSONObject args)throws Exception {
        String operation=args.optString("operation");if(closed)throw new IOException("遥控已关闭");
        if(operation.equals("disconnect")){disconnect();return Json.obj("phase","idle");}
        if(operation.equals("connect")){
            String next=address(args.getString("address")),code=args.optString("code");if(!code.matches("[0-9]{6}"))throw new IOException("请输入电脑显示的六位配对码");
            disconnect();
            Object raw;
            try { raw=post(next,Json.obj("action","pair","code",code,"label","Zenix Android")); }
            catch (NetworkFailure network) {
                if (args.optBoolean("probe")) return Json.obj("failure","network","message",network.getMessage());
                throw network;
            }
            if(!(raw instanceof JSONObject))throw new IOException("电脑未返回有效配对信息");
            JSONObject pair=(JSONObject)raw;String nextToken=pair.optString("token");if(!nextToken.matches("[a-f0-9]{48}"))throw new IOException("电脑返回的配对信息无效");
            base=next;token=nextToken;connectionId=java.util.UUID.randomUUID().toString();approved=false;pairedAt=System.nanoTime();return Json.obj("phase","waiting","address",base.substring(7),"connectionId",connectionId);
        }
        if(args.has("connectionId")&&!connectionId.equals(args.getString("connectionId")))throw new IOException("连接已变化，请刷新");
        if(token.isEmpty())return Json.obj("phase","idle");
        if(!approved){if(System.nanoTime()-pairedAt>120_000_000_000L){disconnect();throw new IOException("等待电脑确认已超时，请重新配对");}approved=request("pairStatus",null).optBoolean("approved");if(!approved)return Json.obj("phase","waiting","address",base.substring(7),"connectionId",connectionId);}
        if(operation.equals("collaboration")){JSONObject extra=new JSONObject(args.toString());extra.remove("operation");extra.remove("connectionId");
            JSONObject result=request("collaboration",Json.obj("request",extra));
            if ("state".equals(args.optString("action"))) result.put("connectionId",connectionId);
            return result;}
        if(!operation.equals("status")){
            if(Set.of("play-pause","previous","next").contains(operation))request(operation,null);
            else if(operation.equals("seek")){double seconds=args.optDouble("seconds",Double.NaN);if(!Double.isFinite(seconds)||seconds<0||seconds>86400)throw new IOException("进度无效");request("seek",Json.obj("seconds",seconds));}
            else if(operation.equals("volume")){double volume=args.optDouble("volume",Double.NaN);if(!Double.isFinite(volume)||volume<0||volume>1)throw new IOException("音量无效");request("volume",Json.obj("volume",volume));}
            else throw new IOException("无效遥控操作");
        }
        JSONObject state=request("status",null);return Json.obj("phase","connected","address",base.substring(7),"connectionId",connectionId,"title",state.optString("title").substring(0,Math.min(300,state.optString("title").length())),"artist",state.optString("artist").substring(0,Math.min(300,state.optString("artist").length())),"playing",state.optBoolean("playing"),"position",finite(state.optDouble("position"),86400),"duration",finite(state.optDouble("duration"),86400),"volume",finite(state.optDouble("volume"),1));
    }
    synchronized JSONObject uploadWallpaper(File file,String kind,String name,String extension)throws Exception {
        if(closed||token.isEmpty()||base.isEmpty())throw new IOException("尚未连接电脑");
        if(!approved){approved=request("pairStatus",null).optBoolean("approved");if(!approved)throw new IOException("请先在电脑确认配对");}
        long length=file.length();if(!file.isFile()||length<=0||length>200L*1024*1024)throw new IOException("壁纸文件无效或超过 200 MB");
        HttpURLConnection connection=(HttpURLConnection)new URL(base+"/media").openConnection();active=connection;
        connection.setInstanceFollowRedirects(false);connection.setConnectTimeout(5000);connection.setReadTimeout(120000);connection.setRequestMethod("POST");connection.setDoOutput(true);connection.setUseCaches(false);
        connection.setRequestProperty("Origin",base);connection.setRequestProperty("Content-Type","application/octet-stream");connection.setRequestProperty("Accept","application/json");
        connection.setRequestProperty("X-Zenix-Token",token);connection.setRequestProperty("X-Zenix-Kind",kind);connection.setRequestProperty("X-Zenix-Ext",extension);
        connection.setRequestProperty("X-Zenix-Name",URLEncoder.encode(name,"UTF-8").replace("+","%20"));
        connection.setFixedLengthStreamingMode(length);
        try {
            try(InputStream in=new FileInputStream(file);OutputStream out=connection.getOutputStream()){
                byte[] buffer=new byte[65536];int read;
                while((read=in.read(buffer))!=-1){if(closed)throw new IOException("连接已关闭");out.write(buffer,0,read);}
            }
            int status=connection.getResponseCode();if(status!=200)throw new IOException("壁纸上传失败，请确认电脑已开启「选择同步」权限");
            ByteArrayOutputStream out=new ByteArrayOutputStream();
            try(InputStream in=connection.getInputStream()){byte[] buffer=new byte[4096];int read;while((read=in.read(buffer))!=-1)out.write(buffer,0,read);}
            Object parsed=new JSONTokener(out.toString("UTF-8")).nextValue();
            if(!(parsed instanceof JSONObject))throw new IOException("电脑返回的壁纸信息无效");
            return (JSONObject)parsed;
        }finally{active=null;connection.disconnect();}
    }
    synchronized void downloadWallpaper(String mediaId,File outFile)throws Exception {
        if(closed||token.isEmpty()||base.isEmpty())throw new IOException("尚未连接电脑");
        if(!approved){approved=request("pairStatus",null).optBoolean("approved");if(!approved)throw new IOException("请先在电脑确认配对");}
        if(mediaId==null||!mediaId.matches("[a-fA-F0-9-]{16,64}"))throw new IOException("壁纸标识无效");
        HttpURLConnection connection=(HttpURLConnection)new URL(base+"/media/"+mediaId).openConnection();active=connection;
        connection.setInstanceFollowRedirects(false);connection.setConnectTimeout(5000);connection.setReadTimeout(120000);connection.setRequestMethod("GET");connection.setUseCaches(false);
        connection.setRequestProperty("Origin",base);connection.setRequestProperty("X-Zenix-Token",token);
        try {
            int status=connection.getResponseCode();if(status!=200)throw new IOException("壁纸下载失败，文件可能已过期或权限已关闭");
            long total=0;
            try(InputStream in=connection.getInputStream();OutputStream out=new FileOutputStream(outFile)){
                byte[] buffer=new byte[65536];int read;
                while((read=in.read(buffer))!=-1){if(closed)throw new IOException("连接已关闭");total+=read;if(total>200L*1024*1024)throw new IOException("壁纸文件超过 200 MB");out.write(buffer,0,read);}
            }
            if(total<=0)throw new IOException("接收到的壁纸文件为空");
        }catch(Exception error){outFile.delete();throw error;}finally{active=null;connection.disconnect();}
    }
    private static double finite(double value,double max){return Double.isFinite(value)?Math.max(0,Math.min(max,value)):0;}
    private void disconnect(){String previous=base,secret=token;base="";token="";connectionId="";approved=false;if(!previous.isEmpty()&&!secret.isEmpty())try{post(previous,Json.obj("action","disconnect","token",secret));}catch(Exception ignored){}}
    void close(){closed=true;token="";base="";connectionId="";HttpURLConnection connection=active;if(connection!=null)connection.disconnect();}
}
