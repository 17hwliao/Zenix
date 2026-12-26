const fs=require('node:fs/promises'),fsSync=require('node:fs'),path=require('node:path'),os=require('node:os');
const net=require('node:net'),http=require('node:http'),{spawn}=require('node:child_process'),esbuild=require('esbuild');
const {AudioCache}=require('../electron/audio-cache.cjs');

const root=path.resolve(__dirname,'..');
const sourceProfile=path.join(process.env.APPDATA||'', 'Zenix Music Player');
const reportFile=path.join(root,'release/orca-handoff/pitch-batch-20261205.json');
const logFile=path.join(root,'release/orca-handoff/pitch-batch-20261205.log');
const startArg=process.argv.find(value=>value.startsWith('--indices='));
const selected=startArg?startArg.slice('--indices='.length).split(',').map(Number).filter(Number.isSafeInteger):null;
const diagnosticArg=process.argv.find(value=>value.startsWith('--diagnose='));
const diagnosticIndices=diagnosticArg?diagnosticArg.slice('--diagnose='.length).split(',').map(Number).filter(Number.isSafeInteger):null;
const diagnosticFile=path.join(root,'release/orca-handoff/pitch-source-diagnostic-20261205.json');

function assertTemporary(folder){
  if(path.dirname(path.resolve(folder))!==path.resolve(os.tmpdir())||!path.basename(folder).startsWith('zenix-pitch-batch-'))throw Error('批测临时目录越界');
}
function freePort(){
  return new Promise((resolve,reject)=>{
    const server=net.createServer();server.once('error',reject);server.listen(0,'127.0.0.1',()=>{
      const port=server.address().port;server.close(error=>error?reject(error):resolve(port));
    });
  });
}
function getJson(port,route){
  return new Promise((resolve,reject)=>{
    const request=http.get({host:'127.0.0.1',port,path:route,timeout:1000},response=>{
      const chunks=[];response.on('data',chunk=>chunks.push(chunk));
      response.on('end',()=>{
        try{resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));}catch(error){reject(error);}
      });
    });
    request.on('timeout',()=>request.destroy(Error('timeout')));
    request.on('error',reject);
  });
}
async function waitForTarget(port,deadline,child){
  let lastError;
  while(Date.now()<deadline){
    if(child.exitCode!==null)throw Error(`Electron 提前退出: ${child.exitCode}`);
    try{
      const targets=await getJson(port,'/json/list');
      const target=targets.find(item=>item.type==='page'&&item.webSocketDebuggerUrl);
      if(target)return target;
    }catch(error){lastError=error;}
    await new Promise(resolve=>setTimeout(resolve,150));
  }
  throw Error('等待 Electron 调试页面失败: '+(lastError?.message||'timeout'));
}
class Cdp{
  constructor(url){this.url=url;this.id=0;this.pending=new Map();}
  async connect(){
    this.socket=new WebSocket(this.url);
    this.socket.onmessage=event=>{
      const message=JSON.parse(event.data);if(!message.id)return;
      const pending=this.pending.get(message.id);if(!pending)return;this.pending.delete(message.id);
      message.error?pending.reject(Error(message.error.message)):pending.resolve(message.result);
    };
    await new Promise((resolve,reject)=>{
      this.socket.onopen=resolve;this.socket.onerror=()=>reject(Error('Electron 调试连接失败'));
    });
  }
  send(method,params={}){
    const id=++this.id;
    return new Promise((resolve,reject)=>{
      this.pending.set(id,{resolve,reject});this.socket.send(JSON.stringify({id,method,params}));
    });
  }
  async evaluate(expression,awaitPromise=false){
    const result=await this.send('Runtime.evaluate',{expression,awaitPromise,returnByValue:true,userGesture:true});
    if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);
    return result.result?.value;
  }
  close(){try{this.socket?.close();}catch{}}
}
async function cloneProfile(folder,corpus){
  await fs.mkdir(folder,{recursive:true});
  await fs.copyFile(path.join(sourceProfile,'Local State'),path.join(folder,'Local State')).catch(error=>{
    if(error.code!=='ENOENT')throw error;
  });
  await fs.cp(path.join(sourceProfile,'sources'),path.join(folder,'sources'),{recursive:true});
  await fs.rm(path.join(folder,'sources','playback-diagnostics.json'),{force:true});
  await fs.mkdir(path.join(folder,'source-cache'),{recursive:true});
  await fs.cp(path.join(sourceProfile,'source-cache','lyrics'),path.join(folder,'source-cache','lyrics'),{recursive:true});
  const index=JSON.parse(await fs.readFile(path.join(sourceProfile,'audio-cache','index.json'),'utf8'));
  const cache=new AudioCache('unused'),chosen=[];
  for(const song of corpus.songs){
    const entry=['lossless24','lossless','high','standard'].flatMap(quality=>index.entries.filter(item=>
      item.quality===quality&&cache.matchesRecording(song.track,item.recording,{allowProviderAlias:true}),
    ))[0];
    if(entry&&!chosen.some(item=>item.key===entry.key))chosen.push(entry);
  }
  await fs.mkdir(path.join(folder,'audio-cache'),{recursive:true});
  for(const entry of chosen){
    await fs.copyFile(path.join(sourceProfile,'audio-cache',entry.key+'.bin'),path.join(folder,'audio-cache',entry.key+'.bin'));
  }
  const keys=new Set(chosen.map(entry=>entry.key));
  await fs.writeFile(path.join(folder,'audio-cache','index.json'),JSON.stringify({
    enabled:index.enabled!==false,limitMiB:index.limitMiB||2048,entries:chosen,
    aliases:Object.fromEntries(Object.entries(index.aliases||{}).filter(([,key])=>keys.has(key))),pins:{},
  }),'utf8');
  return {cacheEntries:chosen.length,cacheBytes:chosen.reduce((sum,entry)=>sum+entry.size,0)};
}
async function main(){
  const corpus=JSON.parse(await fs.readFile(path.join(root,'release/orca-handoff/pitch-test-corpus.json'),'utf8'));
  await fs.writeFile(logFile,'','utf8');
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'zenix-pitch-batch-'));assertTemporary(temp);
  const bundle=path.join(temp,'batch.js'),css=path.join(temp,'batch.css'),port=await freePort();
  let child,cdp;const startedAt=new Date().toISOString();
  try{
    const profile=await cloneProfile(path.join(temp,'profile'),corpus);
    await esbuild.build({
      entryPoints:[path.join(root,'scripts/fixtures/KaraokePitchBatch.ts')],bundle:true,platform:'browser',
      format:'iife',target:'chrome120',jsx:'automatic',outfile:bundle,loader:{'.css':'css'},
      define:{'import.meta.env.MODE':'"test"'},logLevel:'silent',
      plugins:[{name:'vite-import-meta-boundary',setup(build){
        build.onLoad({filter:/core[\\/]sounds\.ts$/},args=>({
          loader:'ts',
          contents:fsSync.readFileSync(args.path,'utf8').replace(
            "import.meta.glob('../../assets/sounds/*.wav', { eager: true, query: '?url', import: 'default' })",
            '({})',
          ),
        }));
      }}],
    });
    const env={...process.env,ZENIX_KARAOKE_BATCH_PROFILE:path.join(temp,'profile'),ZENIX_KARAOKE_BATCH_OUTPUT:reportFile};
    delete env.ZENIX_DEV_SERVER_URL;delete env.ELECTRON_RUN_AS_NODE;
    child=spawn(require('electron'),[root,`--remote-debugging-port=${port}`],{
      cwd:root,env,windowsHide:true,stdio:['ignore','pipe','pipe'],
    });
    for(const stream of [child.stdout,child.stderr])stream?.on('data',chunk=>process.stdout.write(chunk.toString()));
    const target=await waitForTarget(port,Date.now()+30_000,child);
    cdp=new Cdp(target.webSocketDebuggerUrl);await cdp.connect();await cdp.send('Runtime.enable');await cdp.send('Page.enable');
    for(let attempt=0;attempt<160;attempt++){
      if(await cdp.evaluate('typeof window.yzqxy?.karaokeSeparation?.analyzeReference === "function"'))break;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    const sources=await cdp.evaluate('window.yzqxy.sources.list()',true);
    await cdp.evaluate(await fs.readFile(bundle,'utf8'));
    if(fsSync.existsSync(css))await cdp.evaluate(`(()=>{const style=document.createElement('style');style.textContent=${JSON.stringify(await fs.readFile(css,'utf8'))};document.head.append(style);})()`);
    if(diagnosticIndices){
      const songs=corpus.songs.map((song,index)=>({...song,index:index+1}))
        .filter(song=>diagnosticIndices.includes(song.index));
      const diagnostics={schema:1,frozenAt:corpus.frozenAt,startedAt,temporaryProfileIsolated:true,sourceProfileModified:false,entries:[]};
      for(const song of songs){
        const row=await cdp.evaluate(`window.__zenixPitchBatch.diagnose(${JSON.stringify(song)},${song.index})`,true);
        diagnostics.entries.push(row);
        console.log('PITCH_SOURCE_DIAGNOSTIC',JSON.stringify(row));
      }
      diagnostics.completedAt=new Date().toISOString();
      await fs.writeFile(diagnosticFile,JSON.stringify(diagnostics,null,2),'utf8');
      return;
    }
    const report={schema:1,frozenAt:corpus.frozenAt,startedAt,temporaryProfileIsolated:true,
      sourceProfileModified:false,entriesExecuted:[],
      sources:sources.map(item=>({id:item.id,name:item.manifest?.name,kind:item.kind,enabled:item.enabled,status:item.status})),
      preparedCache:{...profile,strictAliasOnly:true},ui:null,threshold:{required:22,total:24}};
    const songs=corpus.songs.map((song,index)=>({...song,index:index+1})).filter(song=>!selected||selected.includes(song.index));
    for(const song of songs){
      const label=`[${song.index}/24] ${song.track.title}`;
      console.log('START',label);
      const row=await cdp.evaluate(`window.__zenixPitchBatch.run(${JSON.stringify(song)},${song.index})`,true);
      report.entriesExecuted.push(row);
      await fs.writeFile(reportFile,JSON.stringify(report,null,2),'utf8');
      await fs.appendFile(logFile,`${label}\t${JSON.stringify(row)}\n`,'utf8');
      console.log(row.ok?'PASS':'FAIL',label,row.elapsedMs+'ms',row.error||`${row.frameCount} frames/${row.lineCount} lines`);
    }
    const uiCandidate=report.entriesExecuted.find(row=>row.ok);
    if(uiCandidate){
      const song=corpus.songs[uiCandidate.index-1];
      report.ui=await cdp.evaluate(`window.__zenixPitchBatch.renderUi(${JSON.stringify(song)})`,true);
    }
    report.completedAt=new Date().toISOString();
    report.successful=report.entriesExecuted.filter(row=>row.ok&&row.savedAndRead&&row.pitchTrackAvailable).length;
    report.failed=report.entriesExecuted.length-report.successful;
    report.successRate=report.entriesExecuted.length?report.successful/report.entriesExecuted.length:0;
    report.completeBatch=songs.length===24;
    report.passedThreshold=report.completeBatch&&report.successful>=22;
    report.packageInstallPublish=false;
    await fs.writeFile(reportFile,JSON.stringify(report,null,2),'utf8');
    console.log('PITCH_BATCH_RESULT',JSON.stringify({successful:report.successful,failed:report.failed,total:report.entriesExecuted.length,completeBatch:report.completeBatch,passedThreshold:report.passedThreshold,ui:report.ui&&{ok:report.ui.ok,tableVisible:report.ui.tableVisible,lineRows:report.ui.lineRows}}));
    cdp.close();cdp=null;
  }finally{
    cdp?.close();
    if(child&&!child.killed)child.kill();
    assertTemporary(temp);await fs.rm(temp,{recursive:true,force:true,maxRetries:3,retryDelay:100});
  }
}
main().catch(async error=>{
  console.error(error);
  try{await fs.appendFile(logFile,`FATAL ${error.stack||error.message}\n`,'utf8');}catch{}
  process.exitCode=1;
});
