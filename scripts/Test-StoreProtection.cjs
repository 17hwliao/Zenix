const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const { PersonalStore } = require('../electron/personal.cjs'), { LocalLibrary } = require('../electron/library.cjs');
const song = { id: 'fixture', path: '', title: 'Fixture', artist: 'Artist', source: 'custom', remoteId: 'fixture', providerId: 'fixture', audioUrl: '', duration: 90 };
function rendererLibrary(bridge) {
  const vm = require('node:vm'), ts = require('typescript'), source = require('node:fs').readFileSync(path.resolve(__dirname, '../src/core/library.ts'), 'utf8');
  const exports = {};
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports, window: { yzqxy: { library: bridge } } });
  return exports.library;
}
async function folder(t) { const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'zenix-store-protection-')); t.after(() => fs.rm(directory, { recursive: true, force: true })); return directory; }
test('damaged personal library is reported and cannot be overwritten by record/toggle/import', async t => {
  for (const text of ['{broken', 'null', '{"liked":{}}', '{"playlists":[null]}']) {
    const directory = await folder(t), file = path.join(directory, 'personal-library.json'); await fs.writeFile(file, text);
    const store = new PersonalStore(directory); await assert.rejects(store.load(), /保留原文件/); assert.throws(() => store.snapshot(), /停止写入/);
    await assert.rejects(store.record(song), /停止写入/); await assert.rejects(store.toggle('liked', song), /停止写入/);
    await assert.rejects(store.importPlaylists([{ name: 'fixture', tracks: [song] }]), /停止写入/); assert.equal(await fs.readFile(file, 'utf8'), text);
  }
});
test('personal playlists and saved songs survive a fresh process/store after successful writes', async t => {
  const directory = await folder(t), first = new PersonalStore(directory); await first.load(); await first.toggle('liked', song); await first.createPlaylist('fixture', song);
  const next = new PersonalStore(directory), value = await next.load(); assert.equal(value.liked[0].id, song.id); assert.equal(value.playlists[0].tracks[0].id, song.id);
});
test('damaged local library never silently becomes an empty writable library', async t => {
  for (const text of ['{broken', '{"version":2}', '{"version":1,"roots":[],"looseFiles":[],"records":[],"playlists":[{}]}']) {
    const directory = await folder(t), file = path.join(directory, 'library.json'); await fs.writeFile(file, text);
    const library = new LocalLibrary(directory, () => {}); await assert.rejects(library.load(), /保留原文件/);
    await assert.rejects(library.createPlaylist('new'), /停止写入/); await assert.rejects(library.save(), /停止写入/); assert.equal(await fs.readFile(file, 'utf8'), text);
  }
});
test('local playlist schema persists and reloads without changing identity', async t => {
  const directory = await folder(t), first = new LocalLibrary(directory, () => {}); const saved = await first.createPlaylist('fixture');
  const next = new LocalLibrary(directory, () => {}), loaded = await next.load(); assert.equal(loaded.playlists[0].id, saved.playlists[0].id); assert.equal(loaded.playlists[0].name, 'fixture');
});

test('legacy optional local-library arrays retain compatibility', async t => {
  const directory = await folder(t); await fs.writeFile(path.join(directory, 'library.json'), '{"version":1,"records":[]}');
  const library = new LocalLibrary(directory, () => {}); assert.equal((await library.load()).tracks.length, 0); await library.createPlaylist('fixture');
  assert.equal((await new LocalLibrary(directory, () => {}).load()).playlists.length, 1);
});

test('playlist edits preserve the sorted track snapshot while record changes invalidate it', async t => {
  const directory = await folder(t), id = 'a'.repeat(64);
  await fs.writeFile(path.join(directory, 'library.json'), JSON.stringify({
    version: 1,
    roots: [],
    looseFiles: [],
    playlists: [],
    records: [{ id, path: path.join(directory, 'fixture.mp3'), title: 'Fixture', artist: 'Artist', source: 'local' }],
  }));
  const library = new LocalLibrary(directory, () => {});
  const tracks = (await library.load()).tracks;
  assert.strictEqual((await library.createPlaylist('fixture')).tracks, tracks);
  library.records.set('b'.repeat(64), { id: 'b'.repeat(64), path: path.join(directory, 'next.mp3'), title: 'Next', artist: 'Artist', source: 'local' });
  const refreshed = await library.save();
  assert.notStrictEqual(refreshed.tracks, tracks);
  assert.equal(refreshed.tracks.length, 2);
});

test('failed local playlist writes never leak into memory or the next successful save', async t => {
  for (const failure of ['write', 'rename']) {
    const directory = await folder(t), events = [];
    const library = new LocalLibrary(directory, (channel, value) => events.push({ channel, value }));
    const id = 'a'.repeat(64);
    library.records.set(id, { id, path: path.join(directory, 'fixture.mp3'), title: 'Fixture', artist: 'Artist', source: 'local' });
    const initial = await library.createPlaylist('original');
    const playlistId = initial.playlists[0].id;
    const file = path.join(directory, 'library.json'), originalBytes = await fs.readFile(file, 'utf8');
    const imported = path.join(directory, 'import.m3u');
    await fs.writeFile(imported, '#EXTM3U\nfixture.mp3\n');
    const actions = [
      () => library.createPlaylist('failed-create'),
      () => library.renamePlaylist(playlistId, 'failed-rename'),
      () => library.deletePlaylist(playlistId),
      () => library.setPlaylistTracks(playlistId, [id]),
      () => library.importPlaylist(imported),
    ];
    for (const action of actions) {
      const blocker = failure === 'write' ? `${file}.${process.pid}.tmp` : file;
      if (failure === 'rename') await fs.rename(file, `${file}.retained`);
      await fs.mkdir(blocker);
      const count = events.length;
      try {
        await assert.rejects(action());
        assert.deepEqual(library.snapshot(), initial, `${failure} failure changed committed memory`);
        assert.equal(events.length, count, 'failed write must not broadcast');
        assert.equal(await fs.readFile(failure === 'rename' ? `${file}.retained` : file, 'utf8'), originalBytes);
      } finally {
        await fs.rmdir(blocker);
        if (failure === 'rename') {
          await fs.rename(`${file}.retained`, file);
          await fs.rm(`${file}.${process.pid}.tmp`, { force: true });
        }
      }
    }
    await library.createPlaylist('successful');
    const reloaded = await new LocalLibrary(directory, () => {}).load();
    assert.deepEqual(reloaded.playlists.map(list => list.name), ['original', 'successful']);
    assert.deepEqual(reloaded.playlists[0].trackIds, []);
    assert.strictEqual(library.snapshot().tracks, initial.tracks);
  }
});

test('deleting a legacy duplicate playlist id preserves the other playlists', async t => {
  const directory = await folder(t);
  await fs.writeFile(path.join(directory, 'library.json'), JSON.stringify({
    version: 1, records: [], playlists: [
      { id: 'duplicate', name: 'first', trackIds: [] },
      { id: 'keep', name: 'retained', trackIds: [] },
      { id: 'duplicate', name: 'second', trackIds: [] },
    ],
  }));
  const library = new LocalLibrary(directory, () => {});
  await library.deletePlaylist('duplicate');
  assert.deepEqual((await new LocalLibrary(directory, () => {}).load()).playlists.map(list => list.id), ['keep']);
});

test('compact playlist commits carry one revision and renderer preserves tracks across duplicate event and response', async t => {
  const directory = await folder(t);
  let changed = () => {}, lastChange;
  const native = new LocalLibrary(directory, (_channel, change) => { lastChange = structuredClone(change); changed(lastChange); });
  native.records.set(song.id, song);
  const bridge = {
    load: async () => structuredClone(await native.load()),
    mutatePlaylists: async mutation => structuredClone(await native.mutatePlaylists(mutation)),
    onChanged: callback => { changed = callback; return () => { changed = () => {}; }; },
    onProgress: () => () => {},
  };
  const renderer = rendererLibrary(bridge);
  await renderer.init();
  const tracks = renderer.tracks, indexed = renderer.getTrack(song.id);
  assert.equal(renderer.search('FIXTURE ARTIST').length, 1);
  const searchIndex = renderer.searchableText;
  let publications = 0;
  renderer.subscribe(() => { publications++; });
  publications = 0;
  const created = await renderer.createPlaylist('compact');
  assert.equal(publications, 1);
  assert.equal(lastChange.kind, 'playlists');
  assert.equal('tracks' in lastChange, false);
  assert.equal(lastChange.revision, created.revision);
  assert.strictEqual(renderer.tracks, tracks);
  assert.strictEqual(renderer.getTrack(song.id), indexed);
  assert.strictEqual(renderer.searchableText, searchIndex);
  changed(lastChange);
  assert.equal(publications, 1);
  await renderer.renamePlaylist(created.playlists[0].id, 'renamed');
  assert.equal(publications, 2);
  await renderer.setPlaylistTracks(created.playlists[0].id, [song.id]);
  assert.equal(publications, 3);
  await renderer.deletePlaylist(created.playlists[0].id);
  assert.equal(publications, 4);
  assert.equal(renderer.snapshot.playlists.length, 0);
  renderer.dispose();
});

test('renderer resynchronizes revision gaps, replays deltas during initial load, and rejects old snapshots', async () => {
  const first = { epoch: 'first', revision: 0, tracks: [song], roots: [], looseFiles: [], playlists: [] };
  let changed, finishLoad, calls = 0;
  let load = () => new Promise(resolve => { finishLoad = resolve; });
  const renderer = rendererLibrary({ load: () => { calls++; return load(); }, onChanged: callback => { changed = callback; return () => {}; }, onProgress: () => () => {} });
  const started = renderer.init();
  changed({ kind: 'playlists', epoch: 'first', baseRevision: 0, revision: 1, playlists: [{ id: 'one', name: 'First', trackIds: [] }] });
  finishLoad(first);
  await started;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(renderer.snapshot.revision, 1);
  assert.equal(renderer.snapshot.playlists[0].id, 'one');
  load = async () => ({ ...first, revision: 3, playlists: [{ id: 'three', name: 'Third', trackIds: [] }] });
  changed({ kind: 'playlists', epoch: 'first', baseRevision: 2, revision: 3, playlists: [] });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(renderer.snapshot.revision, 3);
  assert.equal(renderer.snapshot.playlists[0].id, 'three');
  assert.equal(calls, 2);
  changed({ ...first, revision: 2 });
  assert.equal(renderer.snapshot.revision, 3);
  changed({ ...first, epoch: 'second', revision: 0, tracks: [{ ...song, title: 'Replacement' }] });
  assert.equal(renderer.getTrack(song.id).title, 'Replacement');
  assert.equal(renderer.search('Fixture').length, 0);
  changed({ ...first, revision: 99 });
  assert.equal(renderer.snapshot.epoch, 'second');
  renderer.dispose();
});

test('legacy unversioned bridges and missing compact mutation retain full snapshot support', async () => {
  let changed, state = { tracks: [song], roots: [], looseFiles: [], playlists: [] };
  const renderer = rendererLibrary({ load: async () => state, createPlaylist: async name => { state = { ...state, playlists: [{ id: 'legacy', name, trackIds: [] }] }; return state; }, onChanged: callback => { changed = callback; return () => {}; }, onProgress: () => () => {} });
  await renderer.init();
  await renderer.createPlaylist('legacy');
  assert.equal(renderer.snapshot.playlists[0].name, 'legacy');
  changed({ ...state, tracks: [{ ...song, title: 'New' }] });
  assert.equal(renderer.getTrack(song.id).title, 'New');
  renderer.dispose();
});

test('production player survives damaged preferences and restores a usable paused queue', async () => {
  const vm = require('node:vm'), ts = require('typescript');
  const source = ts.transpileModule(await fs.readFile(path.resolve(__dirname, '../src/core/player.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const audioSource=ts.transpileModule(await fs.readFile(path.resolve(__dirname,'../src/core/audioSettings.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const audioExports={};vm.runInNewContext(audioSource,{exports:audioExports});
  const coverSource=ts.transpileModule(await fs.readFile(path.resolve(__dirname,'../src/core/trackCover.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const coverExports={};vm.runInNewContext(coverSource,{exports:coverExports,URL});
  const guardSource=ts.transpileModule(await fs.readFile(path.resolve(__dirname,'../src/core/audioOutputGuard.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const guardExports={};vm.runInNewContext(guardSource,{exports:guardExports});
  class Audio {
    set volume(value) { if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) throw Error('Invalid Audio.volume'); this.value = value; }
    get volume() { return this.value; }
    addEventListener() {} removeAttribute() {} load() {} pause() {}
  }
  for (const volume of ['wrong', {}, null, -1, 5, .4]) {
    const saved = { 'yzqxy.volume': JSON.stringify(volume), 'yzqxy.muted': '"false"', 'yzqxy.shuffle': '{}', 'yzqxy.queue': JSON.stringify({ ids: ['fixture'], index: .5 }) }, exports = {};
    vm.runInNewContext(source, { exports, require: name=>{if(name==='./audioSettings')return audioExports;if(name==='./trackCover')return coverExports;if(name==='./audioOutputGuard')return guardExports;if(name==='./desktopReplacement')return {markReplacementPlayed:()=>{throw Error('Paused queue restoration must not mark replacement as played');}};throw Error('Unexpected player dependency: '+name);}, Audio, navigator: {}, window: {}, localStorage: { getItem: key => saved[key] ?? null, setItem: () => {} }, clearTimeout, setTimeout, AbortController });
    const player = exports.player; player.restoreQueue([song]);
    assert.equal(player.snapshot.track.id, song.id); assert.equal(player.snapshot.queueIndex, 0); assert.equal(player.snapshot.playing, false);
    assert.equal(player.snapshot.muted, false); assert.equal(player.snapshot.shuffle, false); assert.equal(player.snapshot.volume, typeof volume === 'number' ? Math.max(0, Math.min(1, volume)) : .75); player.dispose();
  }
});
