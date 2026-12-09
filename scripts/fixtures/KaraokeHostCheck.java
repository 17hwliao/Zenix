package com.zenix.musicplayer;

import java.net.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.*;

/** JVM exercises the shipped Android RFC6455 server implementation, without Android UI stubs. */
public final class KaraokeHostCheck {
    public static void main(String[] args)throws Exception{
        ExecutorService workers=Executors.newFixedThreadPool(4);
        try(ServerSocket server=new ServerSocket(0,2,InetAddress.getLoopbackAddress())){
            System.out.println("PORT "+server.getLocalPort());System.out.flush();
            for(int attempt=0;attempt<2;attempt++){
                Socket accepted=server.accept();CountDownLatch done=new CountDownLatch(1);
                KaraokeWebSocket[] owner=new KaraokeWebSocket[1];
                owner[0]=new KaraokeWebSocket(accepted,workers,new KaraokeWebSocket.Listener(){
                    public void opened(){}
                    public void text(String text){if(!owner[0].send(text))throw new AssertionError("host send failed");}
                    public void ended(IOException error){done.countDown();}
                });
                workers.execute(owner[0]);
                if(!done.await(8,TimeUnit.SECONDS))throw new AssertionError("host peer did not close");
            }
            System.out.println("KARAOKE_ANDROID_HOST_PASS");
        }finally{workers.shutdownNow();}
    }
}
