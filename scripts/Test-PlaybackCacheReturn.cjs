const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {AudioCache}=require('../electron/audio-cache.cjs'),{SourceManager}=require('../electron/sources.cjs');
const recording=(id='same')=>({id:'actual:'+id,providerId:'actual',remoteId:id,source:'custom',title:'同名歌曲',artist:'歌手',duration:180});
async function fixture(t){const dir=await fs.mkdtemp(path.join(os.tmpdir(),'zenix-return-cache-')),cache=new AudioCache(dir);await cache.load();t.after(async()=>{clearTimeout(cache.touchTimer);await cache.pendingSave;await fs.rm(dir,{recursive:true,force:true});});const manager=Object.create(SourceManager.prototype);manager.audioCache=cache;manager.makeCoverUrl=()=>'';return {dir,cache,manager};}
async function store(cache,id,quality,actual){const key=cache.key(id,quality),bytes=Buffer.alloc(4096,19);bytes.write('ID3');await fs.writeFile(cache.file(key),bytes);cache.entries.set(key,{key,quality,size:bytes.length,lastAccess:Date.now(),recording:actual});return key;}
test('returning at high quality reuses an existing complete lossless cache and retains its actual quality',async t=>{
 const {cache,manager}=await fixture(t),track={...recording(),id:'playlist:alias'};
 const key=await store(cache,track.id,'lossless',recording());const result=await manager.cachedBest(track,['high','standard']);
 assert.equal(result.audioUrl,'yzqxy://cached-audio/'+key);assert.equal(result.playbackQuality,'lossless');assert.equal(result.playbackRecording.remoteId,'same');
 const preferred=await store(cache,track.id,'high',recording());assert.equal((await manager.cachedBest(track,['high'])).audioUrl,'yzqxy://cached-audio/'+preferred,'preferred cached quality still wins when present');
});
test('a new alias of the exact recording reuses completed bytes without confusing same-title recordings',async t=>{
 const {cache,manager}=await fixture(t),actual=recording();const key=await store(cache,'old-playlist-alias','lossless',actual);
 assert.equal((await manager.cachedBest({...actual,id:'new-alias'},['high'])).audioUrl,'yzqxy://cached-audio/'+key);
 assert.equal(await manager.cachedBest({...actual,id:'other-alias',remoteId:'live-version'},['high']),null,'same title is not recording identity');
 assert.equal(await manager.cachedBest({...actual,id:'other-alias',providerId:'different'},['high']),null);
 await fs.truncate(cache.file(key),32);assert.equal(await manager.cachedBest({...actual,id:'new-alias'},['high']),null,'partial/truncated bytes are not complete cache');
});
