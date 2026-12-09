const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const engine=require('../electron/roaming-engine.cjs'),now=1800000000000;
const song=(id,artist,album='')=>({id,title:id,artist,album,duration:180});
const personal=()=>({liked:[],favorites:[],history:[],playlists:[]});

test('playlist co-occurrence spreads to neighbouring artists once per playlist with frequency and seed strength',()=>{
  const seed=song('seed','Anchor','Core Album'),neighbour=song('neighbour','Neighbour'),rare=song('rare','Rare');
  const p={...personal(),liked:[seed],playlists:[{tracks:[seed,neighbour,neighbour,rare]},{tracks:[seed,neighbour]}]};
  const state=engine.createState(),before=JSON.stringify(p),queries=engine.queries(state,p,now);
  assert(queries.some(q=>q.key==='artist:anchor'));assert(queries.some(q=>q.key.startsWith('album:anchor:')));
  assert(queries.some(q=>q.key==='coartist:neighbour'));assert(queries.some(q=>q.key==='coartist:rare'));
  assert(queries.findIndex(q=>q.key==='coartist:neighbour')<queries.findIndex(q=>q.key==='coartist:rare'));
  assert.equal(new Set(queries.map(q=>q.keyword.toLowerCase())).size,queries.length,'artist and coartist must not spend two slots on the same search');
  assert.equal(JSON.stringify(p),before);assert.equal(state.version,1);assert(queries.length<=12);
});
test('recent artist cooling changes query order while keeping the seed and album available',()=>{
  const p={...personal(),liked:[song('a','Alpha','First'),song('b','Beta','Second')]};
  const fresh=engine.queries(engine.createState(),p,now);
  assert.equal(fresh[0].key,'artist:alpha');
  const state=engine.createState();state.recentArtists=['alpha'];
  const cooled=engine.queries(state,p,now);
  assert.equal(cooled[0].key,'artist:beta');assert(cooled.some(q=>q.key==='artist:alpha'));assert(cooled.some(q=>q.key==='album:alpha:first'));
});
test('large core pools retain discovery slots and usage cooling gives low-frequency seeds turns',()=>{
  const seeds=Array.from({length:20},(_,i)=>song('seed'+i,'Artist'+i,'Album'+i)),neighbor=song('new','Neighbour');
  const p={...personal(),liked:seeds,playlists:[{tracks:[seeds[0],neighbor]}]},state=engine.createState();
  const first=engine.queries(state,p,now);assert.equal(first.length,12);assert(first.some(q=>q.key==='coartist:neighbour'));
  for(let i=0;i<10;i++)engine.queries(state,p,now+20000*(i+1));
  assert(Object.keys(state.queryUsage).filter(k=>k.startsWith('artist:')).length>12);
  assert.equal(state.version,1);
});
test('co-occurrence ranking adds only a bounded discovery bonus and preserves seen exclusion and recent-artist scattering',()=>{
  const seed=song('seed','Anchor'),neighbor=song('shared','Neighbour'),p={...personal(),liked:[seed],playlists:[{tracks:[seed,neighbor]}]};
  const candidates=[song('n1','Neighbour'),song('n2','Neighbour'),song('u1','Explorer'),song('a1','Anchor')],state=engine.createState();
  state.recentArtists=['neighbour'];state.seen[engine.identity(candidates[1])]={at:now};
  const ranked=engine.rank(state,p,candidates,now);
  assert.equal(ranked.length,3);assert(!ranked.some(t=>t.id==='n2'));assert.notEqual(ranked[0].artist,'Neighbour');
  assert(ranked.some(t=>t.artist==='Explorer'));
});
test('playlist adjacency alone can raise a neighbour while identical seed affinity stays unchanged',()=>{
  const seed=song('seed','Anchor'),shared=song('shared','Neighbour'),other=song('else','Bystander');
  const base={...personal(),liked:[seed],playlists:[{tracks:[seed]},{tracks:[shared]},{tracks:[other]}]};
  const linked={...personal(),liked:[seed],playlists:[{tracks:[seed,shared]},{tracks:[other]}]};
  const candidates=[song('new-n','Neighbour'),song('new-o','Bystander')];
  assert.equal(engine.rank(engine.createState(),base,candidates,now)[0].id,'new-o');
  assert.equal(engine.rank(engine.createState(),linked,candidates,now)[0].id,'new-n');
});
test('recommendation module keeps ES5 syntax and runs in a browser-like context with no platform APIs',()=>{
  const text=fs.readFileSync(path.resolve(__dirname,'../electron/roaming-engine.cjs'),'utf8'),ast=ts.createSourceFile('engine.js',text,ts.ScriptTarget.Latest,true);
  function visit(node){assert(!ts.isArrowFunction(node));if(ts.isVariableDeclarationList(node))assert.equal(node.flags&(ts.NodeFlags.Let|ts.NodeFlags.Const),0);ts.forEachChild(node,visit);}visit(ast);
  const context={};vm.runInNewContext(text,context);assert.equal(typeof context.zenixRoaming.queries,'function');
  assert.equal(context.zenixRoaming.createState().version,1);
});
