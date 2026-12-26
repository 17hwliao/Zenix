package android.graphics;
import java.io.File;
import java.nio.file.Files;
public final class BitmapFactory {
    public static final class Options {
        public boolean inJustDecodeBounds;
        public int inSampleSize=1;
        public Bitmap.Config inPreferredConfig;
        public int outWidth,outHeight;
    }
    public static Bitmap decodeByteArray(byte[] data,int offset,int length,Options options){
        if(!isImage(data))return null;
        if(options.inJustDecodeBounds){options.outWidth=1;options.outHeight=1;return null;}
        return new Bitmap(1,1);
    }
    public static Bitmap decodeFile(String path,Options options){
        try{
            byte[] data=Files.readAllBytes(new File(path).toPath());
            return decodeByteArray(data,0,data.length,options);
        }catch(Exception error){return null;}
    }
    private static boolean isImage(byte[] data){
        if(data==null||data.length<3)return false;
        if((data[0]&255)==255&&(data[1]&255)==216&&(data[2]&255)==255)return true;
        if(data.length>=8&&(data[0]&255)==137&&data[1]==80&&data[2]==78&&data[3]==71)return true;
        if(data.length>=6&&new String(data,0,6,java.nio.charset.StandardCharsets.US_ASCII).matches("GIF8[79]a"))return true;
        return data.length>=12&&new String(data,0,4,java.nio.charset.StandardCharsets.US_ASCII).equals("RIFF")&&new String(data,8,4,java.nio.charset.StandardCharsets.US_ASCII).equals("WEBP");
    }
}
