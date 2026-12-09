const test=require('node:test');
const assert=require('node:assert/strict');
const {AudioCache}=require('../electron/audio-cache.cjs');

const track={providerId:'lx.selected',remoteId:'same-recording',title:'Butter-Fly',artist:'和田光司',duration:258};
const cached={providerId:'lx.fallback',remoteId:'same-recording',title:'Butter-Fly',artist:'和田光司',duration:258.4};

test('a cache alias can reuse the exact recording across source instances when explicitly enabled',async()=>{
  const cache=new AudioCache('unused');
  cache.entries.set('a'.repeat(64),{key:'a'.repeat(64),quality:'lossless',recording:cached});
  cache.byKey=async key=>({path:'cached-audio.bin',key});
  assert.equal(await cache.findRecording(track,['lossless']),null);
  const match=await cache.findRecording(track,['lossless'],{allowProviderAlias:true});
  assert.equal(match?.recording,cached);
});

test('cross-source aliases reject changed remote identity, metadata, or duration',()=>{
  const cache=new AudioCache('unused');
  assert.equal(cache.matchesRecording(track,cached,{allowProviderAlias:true}),true);
  assert.equal(cache.matchesRecording(track,{...cached,remoteId:'different-recording'},{allowProviderAlias:true}),false);
  assert.equal(cache.matchesRecording(track,{...cached,title:'Butter-Fly (Live)'},{allowProviderAlias:true}),false);
  assert.equal(cache.matchesRecording(track,{...cached,artist:'別の歌手'},{allowProviderAlias:true}),false);
  assert.equal(cache.matchesRecording(track,{...cached,duration:263},{allowProviderAlias:true}),false);
});

test('source instance identity remains mandatory unless alias matching is requested',()=>{
  const cache=new AudioCache('unused');
  assert.equal(cache.matchesRecording(track,cached),false);
  assert.equal(cache.matchesRecording(track,{...cached,providerId:track.providerId}),true);
});
