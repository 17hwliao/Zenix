package android.util;
import java.io.*;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
public final class AtomicFile {
    private final File target;
    public AtomicFile(File target){this.target=target;}
    public FileInputStream openRead()throws IOException{
        if(!target.isFile()&&backup().isFile())Files.move(backup().toPath(),target.toPath(),StandardCopyOption.REPLACE_EXISTING);
        return new FileInputStream(target);
    }
    public FileOutputStream startWrite()throws IOException{return new FileOutputStream(temporary());}
    public void finishWrite(FileOutputStream stream){
        try{stream.close();Files.move(temporary().toPath(),target.toPath(),StandardCopyOption.REPLACE_EXISTING);}
        catch(IOException e){throw new UncheckedIOException(e);}
    }
    public void failWrite(FileOutputStream stream){try{stream.close();}catch(IOException ignored){}temporary().delete();}
    private File temporary(){return new File(target.getPath()+".new");}
    private File backup(){return new File(target.getPath()+".bak");}
}
