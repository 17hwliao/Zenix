const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { scoreSearchTrack: score, rankSearchGroups: rank, mergeSearchGroups: merge } = require('../src/core/searchGroups.cjs');
const track = (title, artist = '', album = '') => ({ title, artist, album });

test('danic outranks PANIC even when a noisy catalog arrives first', () => {
  const noise = { ...track('PANIC'), searchAlternatives: Array(20).fill(track('PANIC')) };
  const exact = track('Ｄａｎ\u200bic （Live）');
  const artist = track('Rej (Danic Mix)', 'A、Danic / B');
  const prefix = track('Danice');
  const word = track('Club Danic Mix');
  const substring = track('Adanic');
  const similar = [track('Dancin'), track('Dance'), track('Danci')];
  const rows = [noise, ...similar, substring, prefix, word, artist, exact];
  const sorted = rank(rows, ' DANIC ');
  assert.deepEqual(sorted.slice(0, 5), [exact, artist, prefix, word, substring]);
  assert.equal(sorted.at(-1), noise);
  assert.equal(rows[0], noise);
  assert.equal(score(exact, 'danic'), 1200);
  assert.equal(score(artist, 'danic'), 1100);
  assert(score(noise, 'danic') <= 40);
  for (const song of similar) assert(score(song, 'danic') >= 160 && score(song, 'danic') <= 320);
  assert(score(similar[2], 'danic') > score(similar[0], 'danic'));
  const first = Array.from({length: 100}, (_, id) => ({id, title: 'PANIC'}));
  assert.equal(merge(first, [{id: 101, title: 'Danic'}], 'danic')[0].id, 101);
  assert.equal(merge(first, [{id: 101, title: 'Danic'}])[0].id, 0);
});

test('mixed CJK tokens, stable ties, missing fields and long input', () => {
  const rows = [track('海风'), track('海风', '小林', 'Summer'), track('海风 小林 Summer'), track('海风')];
  assert.deepEqual(rank(rows, '海风 小林 summer'), [rows[2], rows[1], rows[0], rows[3]]);
  assert.equal(score(rows[1], '小林 summer'), 780);
  assert.equal(score(track('', '', '海风'), '海风'), 560);
  assert.equal(score({}, 'a'.repeat(100000)), 0);
  assert.equal(score(track('Danic (Live) [Remix]'), 'danic'), 1200);
  assert.equal(score(track('(Live)'.repeat(20000) + 'x'), '其他'), 0);
  for (const keyword of ['', '！？', ' ', undefined]) {
    assert.deepEqual(rank(rows, keyword), rows);
    assert.equal(score({}, keyword), 0);
  }
});

test('consensus breaks ties and keeps independent playback alternatives', () => {
  const song = id => ({id, source:'custom', providerId:id, title:'Danic', artist:'Singer', duration:120});
  const rows = merge([{...song('other'), artist:'Other'}, song('one')], [song('two')], 'danic');
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0].searchAlternatives.map(item => item.id), ['one','two']);
});

test('200-track ranking cost', t => {
  const rows = Array.from({length:200}, (_, i) => track(['Panic','Dancin','海风','Danic'][i % 4] + ' ' + i, 'Singer', 'Album'));
  const times = Array.from({length:21}, () => {
    const start = performance.now();
    assert.equal(rank(rows, 'danic').length, 200);
    return performance.now() - start;
  });
  const median = times.sort((a,b) => a-b)[10];
  t.diagnostic('200 tracks median ' + median.toFixed(3) + ' ms');
  assert(median < 5);
});

function fixture(search, keys = ['alpha','beta','gamma']) {
  const file = path.resolve(__dirname,'../electron/sources.cjs');
  const local = require('node:module').createRequire(file);
  const adapter = { PLATFORMS: {alpha:'Alpha',beta:'Beta',gamma:'Gamma',unused:'Unused'}, search };
  const module = {exports:{}};
  vm.runInNewContext(fs.readFileSync(file,'utf8') + '\nObject.assign(module.exports,{lxManifest,validateLxManifest});', {
    module, Buffer, URL, AbortController, console, setTimeout, clearTimeout,
    require: name => name === './lx-catalog.cjs' ? adapter : name === 'electron' ? {ipcMain:{on(){},handle(){}}} : local(name),
  });
  const {SourceManager,lxManifest,validateLxManifest} = module.exports;
  const manifest = lxManifest({label:'fixture.js'}, '/** @name Fixture */', {
    sources: Object.fromEntries([...keys,'missing'].map(key => [key,{type:'music', actions:['musicUrl'], qualitys:['320k']}])),
  });
  const manager = new SourceManager(__dirname, () => {});
  manager.save = async () => {};
  manager.records = Array.from({length:15}, (_, i) => ({id:'source'+i, kind:'lx', enabled:true,
    manifest:i ? validateLxManifest(manifest) : manifest}));
  return manager;
}

function page(platform, count, nextCursor = null) {
  return { items:Array.from({length:count}, (_, i) => ({remoteId:platform+i,title:platform+i})), nextCursor };
}

test('all fans out once across 15 sources, interleaves, tolerates failure and resumes independent pages', async () => {
  const calls = [];
  let release;
  const gate = new Promise(resolve => {release=resolve;});
  const manager = fixture(async (platform, keyword, number) => {
    calls.push(platform + number);
    await gate;
    if (platform === 'gamma') throw Error('unavailable');
    return page(platform, 2, number === 1 && platform === 'alpha' ? '2' : null);
  });
  const work = manager.list().map(source => {
    assert.equal(source.catalog, 'all');
    assert.deepEqual([...source.manifest.settings[0].options], ['all','alpha','beta','gamma']);
    assert.equal(source.manifest.settings[0].default,'all');
    return manager.search(source.id,'danic',null,25,new AbortController().signal);
  });
  release();
  assert.deepEqual(calls,['alpha1','beta1','gamma1']);
  const results = await Promise.all(work);
  assert.equal(results[14].items[0].providerId,'source14');
  assert.deepEqual(Array.from(results[0].items, song => song.title),['alpha0','beta0','alpha1','beta1']);
  assert.deepEqual(JSON.parse(results[0].nextCursor),{v:1,pages:{alpha:2}});
  assert.equal((await manager.search('source0','danic',results[0].nextCursor)).nextCursor,null);
  assert.deepEqual(calls,['alpha1','beta1','gamma1','alpha2']);
  await manager.configure('source1',{lxCatalog:'beta'});
  assert.equal(manager.settings.source1.lxCatalogExplicit,true);
  assert.equal((await manager.search('source1','danic')).items.length,2);
  assert.equal(calls.length,4);
  await manager.search('source1','other');
  assert.equal(calls.at(-1),'beta1');
  assert.equal(calls.length,5);
});

test('truncated aggregate resumes every remaining row without dropping a directory', async () => {
  let calls = 0;
  const manager = fixture(async key => { calls++; return page(key,25); });
  const first = await manager.search('source0','demo');
  assert.equal(first.items.length,50);
  assert.deepEqual(Array.from(first.items.slice(0,3), song=>song.title),['alpha0','beta0','gamma0']);
  const rest = await manager.search('source0','demo',first.nextCursor);
  assert.equal(rest.nextCursor,null);
  assert.equal(new Set([...first.items,...rest.items].map(song=>song.id)).size,75);
  assert.equal(calls,3);
});

test('all errors reject, genuine empty results survive, malformed pages are never cached', async () => {
  let count = 0;
  const manager = fixture(async (platform,keyword) => {
    if (platform === 'alpha') throw Error('business error 405');
    if (platform === 'beta' && keyword === 'empty') return page(platform,0);
    count++;
    return {items:{}};
  });
  for (let i=0;i<2;i++) await assert.rejects(manager.search('source0','error'), /405/);
  assert.equal(count,4);
  assert.equal((await manager.search('source0','empty')).items.length,0);
});

test('one source cancellation leaves the shared single-platform reader alive', async () => {
  let calls = 0, release;
  const gate = new Promise(resolve => {release=resolve;});
  const manager = fixture(async (key,query,number,size,signal) => {
    calls++; await gate; signal.throwIfAborted(); return page(key,1);
  },['alpha']);
  assert.equal(manager.list()[0].catalog,'alpha');
  const controller = new AbortController();
  const first = manager.search('source0','demo',null,25,controller.signal);
  const second = manager.search('source1','demo');
  controller.abort();
  await assert.rejects(first, {name:'AbortError'});
  release();
  assert.equal((await second).items.length,1);
  assert.equal(calls,1);
});
