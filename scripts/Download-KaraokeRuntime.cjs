// Build-time only. Fixed upstream artifacts, resumable ranges, four concurrent reads and bounded retries.
const fs=require('node:fs'),fsp=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const {spawn}=require('node:child_process');
const root=path.resolve(__dirname,'../release/karaoke-v2-dependencies');
const assets=[
  {id:778921597,name:'sherpa-onnx-2.0.3.aar',size:52411426,sha:'4c766e2e74c9d33d595338c21fe3b305c73ba45d47e96a235675c33142a2ec50'},
  {id:179373699,name:'whisper-tiny.tar.bz2',size:116204861},
];
async function fetchRange(asset,start,end,destination){
  for(let attempt=0;attempt<2;attempt++)try{
    await new Promise((resolve,reject)=>{
      const child=spawn('gh',['api',`repos/k2-fsa/sherpa-onnx/releases/assets/${asset.id}`,'-H','Accept: application/octet-stream','-H',`Range: bytes=${start}-${end}`,'--include'],{windowsHide:true,stdio:['ignore','pipe','pipe']});
      let header=Buffer.alloc(0),out,received=0,failed=false;
      const abort=error=>{if(failed)return;failed=true;clearTimeout(timer);child.kill();out?.destroy();reject(error);};
      const reset=()=>{clearTimeout(timer);timer=setTimeout(()=>abort(Error('下载连接无进展')),45000);};
      let timer=setTimeout(()=>abort(Error('下载连接无进展')),45000);
      child.stdout.on('data',chunk=>{
        reset();
        if(!out){header=Buffer.concat([header,chunk]);const boundary=header.indexOf('\r\n\r\n');
          if(boundary<0){if(header.length>65536)abort(Error('下载响应头过大'));return;}
          const text=header.subarray(0,boundary).toString('utf8');
          if(!/^HTTP\/.* 206 /m.test(text)||!text.includes(`Content-Range: bytes ${start}-${end}/${asset.size}`))return abort(Error('服务器没有确认请求的文件区间'));
          out=fs.createWriteStream(destination,{flags:'wx'});out.on('error',abort);chunk=header.subarray(boundary+4);header=Buffer.alloc(0);}
        received+=chunk.length;if(received>end-start+1)return abort(Error('下载区间超出大小限制'));
        if(!out.write(chunk)){child.stdout.pause();out.once('drain',()=>child.stdout.resume());}
      });
      child.on('error',abort);child.stderr.on('data',()=>{});
      child.on('close',code=>{clearTimeout(timer);if(failed)return;
        if(code!==0||received!==end-start+1||!out)return abort(Error('下载区间不完整'));
        out.end(resolve);
      });
    });return;
  }catch(error){await fsp.rm(destination,{force:true});if(attempt)throw error;}
}
async function main(){
  await fsp.mkdir(root,{recursive:true});const jobs=[];
  for(const asset of assets){
    asset.file=path.join(root,asset.name);asset.parts=[];
    const stat=await fsp.stat(asset.file).catch(()=>null),prefix=stat&&stat.size<=asset.size?stat.size:0;
    if(prefix){const copy=path.join(root,asset.id+'-prefix.part');await fsp.copyFile(asset.file,copy);asset.parts.push(copy);}
    for(let start=prefix;start<asset.size;start+=4*1024*1024){
      const end=Math.min(asset.size-1,start+4*1024*1024-1),destination=path.join(root,`${asset.id}-${start}-${end}.part`);asset.parts.push(destination);
      jobs.push(async()=>{const existing=await fsp.stat(destination).catch(()=>null);if(existing?.size===end-start+1)return;
        await fsp.rm(destination,{force:true});await fetchRange(asset,start,end,destination);console.log(JSON.stringify({artifact:asset.name,completedRange:[start,end]}));});
    }
  }
  let cursor=0;await Promise.all(Array.from({length:4},async()=>{while(cursor<jobs.length)await jobs[cursor++]();}));
  for(const asset of assets){
    const staged=asset.file+'.complete';await fsp.rm(staged,{force:true});const out=fs.createWriteStream(staged,{flags:'wx'}),hash=crypto.createHash('sha256');let bytes=0;
    for(const part of asset.parts)for await(const chunk of fs.createReadStream(part)){bytes+=chunk.length;hash.update(chunk);if(!out.write(chunk))await new Promise(resolve=>out.once('drain',resolve));}
    await new Promise(resolve=>out.end(resolve));const digest=hash.digest('hex');
    if(bytes!==asset.size||asset.sha&&digest!==asset.sha)throw Error('上游工件大小或 SHA256 校验失败');
    await fsp.rename(staged,asset.file);console.log(JSON.stringify({artifact:asset.name,bytes,sha256:digest,verified:true}));
  }
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
