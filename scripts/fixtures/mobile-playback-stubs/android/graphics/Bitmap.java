package android.graphics;
import java.io.*;
public final class Bitmap {
    public enum Config {ARGB_8888}
    public enum CompressFormat {WEBP}
    private final int width,height;
    public Bitmap(int width,int height){this.width=width;this.height=height;}
    public int getWidth(){return width;}
    public int getHeight(){return height;}
    public boolean compress(CompressFormat format,int quality,OutputStream output)throws IOException{output.write(1);return true;}
    public void recycle(){}
    public static Bitmap createScaledBitmap(Bitmap source,int width,int height,boolean filter){return new Bitmap(width,height);}
}
