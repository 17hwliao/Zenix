const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {AudioCache}=require('../electron/audio-cache.cjs');

async function fixture(t,options){
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'zenix-audio-deadline-'));
  const keepAlive=setInterval(()=>{},100);
  t.after(()=>{clearInterval(keepAlive);return fs.rm(folder,{recursive:true,force:true});});
  const cache=new AudioCache(folder,options);
  await cache.load();
  return cache;
}
const recording={id:'recording',source:'custom',providerId:'source',remoteId:'remote',
  title:'Song',artist:'Artist',album:'Album',duration:180};
const bytes=()=>{const value=Buffer.alloc(4096,7);value.write('ID3');return value;};

test('fresh automatic cache defaults enabled and an explicit opt-out survives reload',async t=>{
  const cache=await fixture(t);assert.equal(cache.stats().enabled,true);
  await cache.configure({enabled:false});
  const restored=new AudioCache(path.dirname(cache.folder));await restored.load();
  assert.equal(restored.stats().enabled,false);
  await restored.configure({limitMiB:256});assert.equal(restored.stats().enabled,false,'unrelated settings cannot enable a user opt-out');
});

test('stream capture and background completion refuse short audio for long recordings, allowing genuine short and unknown audio',async t=>{
  const cache=await fixture(t),wav=require('./fixtures/DurationWave.cjs'),short=wav(11.28);
  const response=()=>new Response(short,{headers:{'Content-Type':'audio/wav','Content-Length':String(short.length)}});
  await new Response(cache.captureResponse('bad-stream','high',response(),response,recording)).arrayBuffer();
  assert.equal(await cache.find('bad-stream','high'),null);
  await assert.rejects(cache.capture(cache.key('bad-background','high'),'high',response,new AbortController(),undefined,recording),{code:'SHORT_AUDIO'});
  assert.equal(await cache.find('bad-background','high'),null);assert.equal(cache.jobs.size,0);
  assert.deepEqual((await fs.readdir(cache.folder)).filter(name=>name.endsWith('.part')),[]);
  for(const [id,bytes,metadata]of [['genuine',short,{...recording,duration:30}],['full',wav(120),recording],['unknown',Buffer.from('ID3'+'.'.repeat(2048)),recording]]){
    const reply=new Response(bytes,{headers:{'Content-Type':'audio/mpeg','Content-Length':String(bytes.length)}});
    await new Response(cache.captureResponse(id,'high',reply,()=>assert.fail('complete capture cannot schedule'),metadata)).arrayBuffer();assert(await cache.find(id,'high'));
  }
});

test('connection silence fails within the short connect deadline and leaves no job or part file',async t=>{
  const cache=await fixture(t,{connectDeadlineMs:25,streamIdleMs:100});
  await assert.rejects(
    cache.prepare('connect-timeout','high',()=>new Promise(()=>{}),undefined,undefined,recording),
    /音频连接长时间没有数据/,
  );
  assert.equal(cache.jobs.size,0);
  assert.deepEqual((await fs.readdir(cache.folder)).filter(name=>name.endsWith('.part')),[]);
});

test('an active download is allowed beyond the idle window as long as bytes keep arriving',async t=>{
  const cache=await fixture(t,{connectDeadlineMs:100,streamIdleMs:35}),content=bytes();
  let offset=0;
  const response=new Response(new ReadableStream({
    async pull(controller){
      await new Promise(resolve=>setTimeout(resolve,12));
      if(offset>=content.length){controller.close();return;}
      const end=Math.min(content.length,offset+1024);
      controller.enqueue(content.subarray(offset,end));
      offset=end;
    },
  }),{headers:{'Content-Type':'audio/mpeg','Content-Length':String(content.length)}});
  await cache.prepare('steady','high',async()=>response,undefined,undefined,recording);
  assert(await cache.find('steady','high'));
});

test('a download that stops producing bytes is aborted after the idle deadline',async t=>{
  const cache=await fixture(t,{connectDeadlineMs:100,streamIdleMs:30}),content=bytes();
  let reads=0,cancelled=false;
  const response=new Response(new ReadableStream({
    async pull(controller){
      reads++;
      if(reads===1){controller.enqueue(content.subarray(0,1024));return;}
      await new Promise(resolve=>setTimeout(resolve,150));
      controller.enqueue(content.subarray(1024));
    },
    cancel(){cancelled=true;},
  }),{headers:{'Content-Type':'audio/mpeg','Content-Length':String(content.length)}});
  await assert.rejects(cache.prepare('stalled','high',async()=>response,undefined,undefined,recording),
    /音频下载长时间没有数据/);
  assert.equal(cancelled,true);
  assert.equal(cache.jobs.size,0);
  assert.deepEqual((await fs.readdir(cache.folder)).filter(name=>name.endsWith('.part')),[]);
});
