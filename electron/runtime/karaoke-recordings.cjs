const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
/** Per-session immutable copies. Only trusted main-process source paths enter this store. */
class KaraokeRecordings{
  entries=new Map();
  async prepare(owner,input,expected,signal){
    signal.throwIfAborted();if(!/^[a-f0-9]{64}$/.test(expected))throw Error('录音摘要无效');
    if(this.entries.size>=4)throw Error('请先结束其他 K 歌录音准备');
    const token=crypto.randomUUID(),entry={owner};this.entries.set(token,entry);
    let folder;
    try{
      const stat=await fs.stat(input);if(!stat.isFile()||stat.size>200*1024*1024)throw Error('录音快照支持 200 MiB 以内的文件');
      folder=await fs.mkdtemp(path.join(os.tmpdir(),'zenix-karaoke-recording-'));
      const file=path.join(folder,'recording.bin');await fs.copyFile(input,file);signal.throwIfAborted();
      const hash=crypto.createHash('sha256'),handle=await fs.open(file);
      try{for await(const chunk of handle.createReadStream()){signal.throwIfAborted();if(this.entries.get(token)!==entry)throw Error('录音准备已关闭');hash.update(chunk);}}
      finally{await handle.close();}
      if(hash.digest('hex')!==expected)throw Error('这版录音内容已变化，请重新分析音高表');
      if(this.entries.get(token)!==entry)throw Error('录音准备已关闭');
      Object.assign(entry,{folder,file});return {token,url:'yzqxy://karaoke-recording/'+token};
    }catch(error){this.entries.delete(token);if(folder)await this.remove(folder);throw error;}
  }
  async remove(folder){
    if(path.dirname(path.resolve(folder))!==path.resolve(os.tmpdir())||!path.basename(folder).startsWith('zenix-karaoke-recording-'))throw Error('录音快照路径越界');
    await fs.rm(folder,{recursive:true,force:true});
  }
  fileFor(token){return this.entries.get(token)?.file;}
  async release(owner,token){const entry=this.entries.get(token);if(!entry||entry.owner!==owner)return;this.entries.delete(token);if(entry.folder)await this.remove(entry.folder);}
  async releaseOwner(owner){await Promise.all([...this.entries].filter(([,entry])=>entry.owner===owner).map(([token])=>this.release(owner,token)));}
}
module.exports={KaraokeRecordings};
