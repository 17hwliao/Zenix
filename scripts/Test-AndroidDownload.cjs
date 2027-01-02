const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {execFile}=require('node:child_process'),{promisify}=require('node:util');
test('production Android APK download streams by progress, resumes exact ranges and preserves validation',async t=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'zenix-download-jvm-'));t.after(()=>fs.rm(folder,{recursive:true,force:true}));
 const home=process.env.JAVA_HOME||(process.platform==='win32'?'C:/Program Files/Android/Android Studio/jbr':null),bin=name=>home?path.join(home,'bin',name+(process.platform==='win32'?'.exe':'')):name;
 const dependencies=[['com.squareup.okhttp3','okhttp','4.12.0'],['com.squareup.okio','okio-jvm','3.6.0'],['org.jetbrains.kotlin','kotlin-stdlib','2.2.10']];
 const jars=await Promise.all(dependencies.map(async([group,name,version])=>{
  const cache=path.join(os.homedir(),'.gradle/caches/modules-2/files-2.1',group,name,version);try{for(const sub of await fs.readdir(cache)){const file=path.join(cache,sub,`${name}-${version}.jar`);try{await fs.access(file);return file;}catch{}}}catch{}
  const file=path.join(folder,`${name}.jar`),response=await fetch(`https://repo.maven.apache.org/maven2/${group.replaceAll('.','/')}/${name}/${version}/${name}-${version}.jar`);if(!response.ok)throw Error('JVM dependency unavailable');await fs.writeFile(file,Buffer.from(await response.arrayBuffer()));return file;
 }));
 const certificate=path.join(folder,'synthetic-fixture.p12');await promisify(execFile)(bin('keytool'),['-genkeypair','-alias','fixture','-keyalg','RSA','-keysize','2048','-validity','2','-dname','CN=github.com','-ext','SAN=dns:github.com,dns:release-assets.githubusercontent.com','-storetype','PKCS12','-keystore',certificate,'-storepass','fixture-only','-keypass','fixture-only','-noprompt'],{timeout:45000,windowsHide:true});
 const root=path.resolve(__dirname,'../android/app/src/main/java/com/zenix/musicplayer'),classpath=jars.join(path.delimiter);
 await promisify(execFile)(bin('javac'),['--add-modules','jdk.httpserver','-cp',classpath,'-d',folder,...['UpdateUrlPolicy','UpdateHttp','UpdateDownload','SourceAddressPolicy'].map(name=>path.join(root,name+'.java')),path.join(__dirname,'fixtures/UpdateTransportCheck.java'),path.join(__dirname,'fixtures/UpdateDownloadCheck.java')],{timeout:30000,windowsHide:true});
 const {stdout,stderr}=await promisify(execFile)(bin('java'),['--add-modules','jdk.httpserver','-cp',folder+path.delimiter+classpath,'com.zenix.musicplayer.UpdateDownloadCheck',certificate,folder],{timeout:25000,windowsHide:true});assert.match(stdout,/UPDATE_DOWNLOAD_PASS/,stderr);
 const updater=await fs.readFile(path.join(root,'AppUpdates.java'),'utf8');assert.match(updater,/UpdateDownload\.fetch/);assert.match(updater,/name\+"\.part"/);assert.doesNotMatch(updater,/elapsedRealtime\(\)\+600000|http\.open\([^\n]*600000/);
 assert.match(updater,/validateApk\(partial,item,true\)/);assert.match(updater,/own\.equals\(next\)/);assert.match(updater,/getPackageName\(\)\.equals\(incoming.packageName\)/);
});

// Exercise the production admission and cancellation methods on the JVM. Only the
// Android JSON and the slow transfer are substituted; the TLS tests above run real I/O.
test('Android update admission rejects queued duplicates and preserves pause through worker teardown', async t => {
  const root = path.resolve(__dirname, '../android/app/src/main/java/com/zenix/musicplayer');
  const source = await fs.readFile(path.join(root, 'AppUpdates.java'), 'utf8');
  const bridge = await fs.readFile(path.join(root, 'ZenixNativePlugin.java'), 'utf8');
  const operations = bridge.slice(bridge.indexOf('if(action.equals("updates"))'));
  assert.match(operations, /operation.equals\("download"\) \|\| operation.equals\("check"\)/);
  assert.match(operations, /updates.isDownloading\(\) \|\| !updates.reserve\(operation\)[^{]+\{\s*result\(call, updates.state\(\)\);\s*return;\s*\}\s*try \{\s*updates.worker.execute/);
  assert.match(operations, /finally \{\s*if \(transfer\) updates.releaseReservation\(\);/);
  assert.match(source, /private volatile boolean downloading;/);
  function section(start, end) {
    const a = source.indexOf(start), b = source.indexOf(end, a+1);
    assert.ok(a >= 0 && b > a);
    return source.slice(a,b);
  }
  const code = `import java.util.*;
import java.util.concurrent.*;
class Admission {
  static class JSONObject {}
  static class okhttp3 { static class Call { int count; void cancel(){count++;} } }
  ${section('private volatile boolean downloading;', 'private final UpdateHttp')}
  JSONObject artifact=new JSONObject(), snapshot=new JSONObject();
  String status="available";
  synchronized JSONObject state(){return snapshot;}
  synchronized String status(){return status;}
  synchronized void set(String key, String value){status=value;}
  void reset(){status="checking";}
  Object ready;
  ${section('boolean isDownloading()', 'private synchronized void downloadedReady')}
  ${section('JSONObject download() throws', 'private JSONObject transfer(')}
  ${section('JSONObject check(String channel)', 'JSONObject envelope=')}
      throw new AssertionError("unexpected manifest request");
    } finally {}
  }
  CountDownLatch entered=new CountDownLatch(1), release=new CountDownLatch(1);
  int starts;
  JSONObject transfer(JSONObject item) throws Exception {
    if (!cancelled) {
      starts++;
      connection=new okhttp3.Call();
      entered.countDown();
      if (!release.await(3,TimeUnit.SECONDS)) throw new AssertionError("blocked");
    }
    if (!cancelled || !paused) throw new AssertionError("lost user intent");
    status="paused";return state();
  }
  static void require(boolean ok){if(!ok)throw new AssertionError();}
  void exercise() throws Exception {
    require(reserve("download") && !reserve("check") && !reserve("download"));
    pause();cancel();download();releaseReservation();
    require(starts==0 && !isDownloading() && status.equals("paused"));
    require(reserve("download"));
    FutureTask<JSONObject> job=new FutureTask<>(this::download);
    new Thread(job).start();
    require(entered.await(3,TimeUnit.SECONDS) && isDownloading());
    require(check("stable")==snapshot && download()==snapshot && starts==1);
    require(!reserve("check") && !reserve("download"));
    okhttp3.Call call=connection;
    pause();cancel();pause();
    require(call.count==1 && isDownloading());
    release.countDown();job.get(3,TimeUnit.SECONDS);releaseReservation();
    require(!isDownloading() && connection==null && status.equals("paused") && reserve("check"));
  }
  public static void main(String[] args)throws Exception {new Admission().exercise();}
}`;
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'zenix-update-admission-'));
  t.after(()=>fs.rm(folder,{recursive:true,force:true,maxRetries:4}));
  const file=path.join(folder,'Admission.java');
  await fs.writeFile(file,code);
  const java=process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME,'bin','java') : 'java';
  await promisify(execFile)(java,['-Dfile.encoding=UTF-8',file],{windowsHide:true,timeout:30000});
});
