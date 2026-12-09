const test=require('node:test'),assert=require('node:assert/strict');
const {
  ROAMING_RACE_POLICY,
  SourceHealthLedger,
  raceRoamingCandidates,
} = require('../electron/runtime/roaming-race.cjs');
const keepAlive=setInterval(()=>{},100);
test.after(()=>clearInterval(keepAlive));

const track={id:'source:direct:song',source:'custom',providerId:'direct',remoteId:'recording',
  title:'Same Song',artist:'Same Artist',album:'Same Album',duration:180,path:'',audioUrl:''};
const source=id=>({id,kind:'zenix',enabled:true,manifest:{capabilities:['search','resolvePlayback']}});
const candidate=(providerId,remoteId=`${providerId}-recording`)=>({...track,id:`source:${providerId}:${remoteId}`,
  providerId,remoteId,album:providerId==='direct'?'Same Album':track.album});
const direct=candidate('direct','recording');
const fallback=(index=1)=>({...candidate(`fallback-${index}`,`fallback-recording-${index}`),duration:180});
const policy=(overrides={})=>({...ROAMING_RACE_POLICY,
  fallbackSearchDelayMs:10_000,backupResolveDelayMs:10_000,searchDeadlineMs:500,...overrides});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

test('an explicit primary failure starts fallback work immediately',async()=>{
  const started=[],committed=[];
  const result=await raceRoamingCandidates({
    track,sources:[source('search')],directCandidate:direct,
    policy:policy(),
    search:async()=>({items:[fallback()],nextCursor:null}),
    prepareCandidate:async item=>{
      started.push(item.providerId);
      if(item.providerId==='direct')throw Error('explicit failure');
      return {cacheKey:`cache-${item.providerId}`};
    },
    commitCandidate:async(item)=>committed.push(item.providerId),
  });
  assert.equal(result,true);
  assert.deepEqual(started,['direct','fallback-1']);
  assert.deepEqual(committed,['fallback-1']);
});

test('a stalled primary is raced by one fallback and its late result can never commit',async()=>{
  const started=[],committed=[],cancelled=[];
  let latePrimary;
  const outcome=await raceRoamingCandidates({
    track,sources:[source('search')],directCandidate:direct,
    policy:policy({fallbackSearchDelayMs:20,backupResolveDelayMs:25,searchDeadlineMs:200}),
    search:async()=>({items:[fallback()],nextCursor:null}),
    prepareCandidate:(item,context)=>{
      started.push(item.providerId);
      if(item.providerId==='direct')return new Promise((resolve,reject)=>{
        latePrimary=resolve;
        context.signal.addEventListener('abort',()=>{cancelled.push(item.providerId);reject(context.signal.reason);},{once:true});
      });
      return sleep(60).then(()=>({cacheKey:'cache-fallback'}));
    },
    commitCandidate:async item=>{committed.push(item.providerId);},
  });
  assert.equal(outcome,true);
  assert.deepEqual(started,['direct','fallback-1']);
  assert.deepEqual(committed,['fallback-1']);
  assert.deepEqual(cancelled,['direct']);
  latePrimary?.({cacheKey:'late-primary'});
  await sleep(0);
  assert.deepEqual(committed,['fallback-1']);
});

test('a candidate that keeps producing address or byte progress is not replaced',async()=>{
  let searches=0,steps=0;
  await raceRoamingCandidates({
    track,sources:[source('search')],directCandidate:direct,
    policy:policy({fallbackSearchDelayMs:15,backupResolveDelayMs:20}),
    search:async()=>{searches++;return {items:[fallback()],nextCursor:null};},
    prepareCandidate:async(_item,context)=>{
      context.noteResolved();
      for(let index=0;index<4;index++){await sleep(15);context.noteProgress();steps++;}
      return {cacheKey:'cache-direct'};
    },
    commitCandidate:async()=>{},
  });
  assert.equal(steps,4);
  assert.equal(searches,0,'healthy download must not start a backup search');
});

test('only two candidate tracks run and only three recording identities are inspected',async()=>{
  const started=new Set();
  let active=0,maxActive=0;
  const outcome=raceRoamingCandidates({
    track,sources:[source('search')],directCandidate:direct,
    policy:policy({fallbackSearchDelayMs:15,backupResolveDelayMs:20,maxActiveTracks:2,maxCandidates:3}),
    search:async()=>({items:[fallback(1),fallback(2),fallback(3),fallback(4)],nextCursor:null}),
    prepareCandidate:(item,context)=>{
      started.add(item.providerId);active++;maxActive=Math.max(maxActive,active);
      return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{
          if(item.providerId==='direct')reject(Error('primary failed after fallback started'));
          else resolve({cacheKey:`cache-${item.providerId}`});
        },item.providerId==='direct'?70:150);
        context.signal.addEventListener('abort',()=>{
          clearTimeout(timer);reject(context.signal.reason);
        },{once:true});
      }).finally(()=>{active--;});
    },
    commitCandidate:async()=>{},
  });
  await sleep(30);
  assert.equal(active,2,'primary and one fallback run together');
  // The primary fails while the fallback remains active. Only then may the
  // third identity start, and it is still capped by the same two-track limit.
  await sleep(70);
  await sleep(60);
  await outcome;
  assert(started.size<=3,`started ${started.size} candidate tracks`);
  assert(maxActive<=2,`active tracks reached ${maxActive}`);
});

test('parent cancellation reaches discovery and every running candidate',async()=>{
  const parent=new AbortController(),cancelled=[];
  const running=raceRoamingCandidates({
    track,sources:[source('search')],directCandidate:direct,
    signal:parent.signal,
    policy:policy({fallbackSearchDelayMs:10,backupResolveDelayMs:10,searchDeadlineMs:1_000}),
    search:async(_source,_track,signal)=>new Promise((_,reject)=>{
      signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
    }),
    prepareCandidate:(item,context)=>new Promise((_,reject)=>{
      context.signal.addEventListener('abort',()=>{cancelled.push(item.providerId);reject(context.signal.reason);},{once:true});
    }),
    commitCandidate:async()=>{},
  });
  await sleep(30);
  parent.abort(new Error('foreground took over'));
  await assert.rejects(running,/foreground took over/);
  assert.deepEqual(cancelled,['direct']);
});

test('recent source failures are temporarily cooled without permanent exclusion',()=>{
  let now=1_000;
  const health=new SourceHealthLedger(ROAMING_RACE_POLICY,()=>now);
  const records=[source('direct'),source('old-failure'),source('healthy')];
  health.failure('old-failure','one');
  health.failure('old-failure','two');
  health.failure('old-failure','three');
  assert.deepEqual(health.rank(records,'direct').map(item=>item.id),['direct','healthy','old-failure']);
  now+=ROAMING_RACE_POLICY.healthCooldownMs+1;
  assert.equal(health.rank(records,'').some(item=>item.id==='old-failure'),true);
  health.success('old-failure');
  assert.equal(health.value('old-failure').failures,0);
});

test('default roaming budget reaches the sixth enabled source while explicit three-candidate policy stays bounded',async()=>{
  for(const explicit of [false,true]){
    const attempted=[],searched=[],committed=[];
    const options={
      track,sources:Array.from({length:6},(_,i)=>source(`source-${i}`)),directCandidate:direct,
      search:async item=>{searched.push(item.id);return {items:[candidate(item.id)],nextCursor:null};},
      prepareCandidate:async item=>{attempted.push(item.providerId);if(item.providerId!=='source-5')throw Error('param error');return {cacheKey:'sixth'};},
      commitCandidate:async item=>committed.push(item.providerId),
      ...(explicit?{policy:{maxCandidates:3}}:{}),
    };
    if(explicit){await assert.rejects(raceRoamingCandidates(options),/3\/3/);assert.equal(attempted.length,3);assert.equal(committed.length,0);}
    else{assert.equal(await raceRoamingCandidates(options),true);assert.equal(searched.length,6);assert.deepEqual(committed,['source-5']);assert.equal(attempted.length,7);}
  }
});
