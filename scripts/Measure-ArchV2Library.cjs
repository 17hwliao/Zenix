// Exercises the production library snapshot cache with generated records only.
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { LocalLibrary } = require('../electron/library.cjs');
const vm = require('node:vm');
const ts = require('typescript');

const label = String(process.argv[2] || 'baseline').replace(/[^a-z0-9-]/gi, '');
const recordCount = Math.max(100, Math.min(100_000, Number(process.argv[3] || 20_000)));
if (!label) throw new Error('A measurement label is required');

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'zenix-arch-v2-library-'));
const records = Array.from({ length: recordCount }, (_, index) => {
  const id = crypto.createHash('sha256').update(`arch-v2-library:${index}`).digest('hex');
  return {
    id,
    path: path.join(folder, 'generated-media', `${String(index).padStart(6, '0')}.mp3`),
    title: `Generated track ${String(index).padStart(6, '0')}`,
    artist: `Generated artist ${index % 200}`,
    album: `Generated album ${index % 500}`,
    duration: 180,
    source: 'local',
  };
});
fs.writeFileSync(path.join(folder, 'library.json'), JSON.stringify({
  version: 1,
  roots: [],
  looseFiles: [],
  playlists: [],
  records,
}));

const measure = async operation => {
  const started = performance.now();
  const value = await operation();
  return { ms: Number((performance.now() - started).toFixed(2)), value };
};

(async () => {
  const library = new LocalLibrary(folder, () => {});
  const load = await measure(() => library.load());
  library.invalidateSnapshot();
  const coldSnapshot = await measure(() => library.snapshot());
  const warm = await measure(() => {
    for (let index = 0; index < 100; index += 1) library.snapshot();
  });
  const created = await measure(() => library.createPlaylist('Generated playlist'));
  const playlistId = created.value.playlists.at(-1).id;
  const trackIds = records.slice(0, 1000).map(record => record.id);
  const edits = [];
  for (let index = 0; index < 20; index += 1) {
    edits.push(await measure(() => library.setPlaylistTracks(playlistId, trackIds.slice(index, index + 500))));
  }
  const rendererExports = {};
  let changed = () => {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.resolve(__dirname, '../src/core/library.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports: rendererExports, window: { yzqxy: { library: {
    load: async () => structuredClone(library.snapshot()),
    mutatePlaylists: async mutation => structuredClone(await library.mutatePlaylists(mutation)),
    onChanged: callback => { changed = callback; return () => {}; }, onProgress: () => () => {},
  } } } });
  const renderer = rendererExports.library;
  library.publish = (_channel, change) => changed(structuredClone(change));
  const rendererInit = await measure(() => renderer.init());
  const searchQuery = 'generated artist 99';
  const coldSearch = await measure(() => renderer.search(searchQuery));
  const warmSearch = await measure(() => { for (let index = 0; index < 20; index++) renderer.search(searchQuery); });
  const oldSearch = await measure(() => {
    const terms = searchQuery.trim().toLocaleLowerCase().split(/\s+/);
    for (let index = 0; index < 20; index++) renderer.tracks.filter(track => {
      const text = `${track.title} ${track.artist} ${track.album ?? ''}`.toLocaleLowerCase();
      return terms.every(term => text.includes(term));
    });
  });
  const ids = renderer.tracks.slice(-1000).map(track => track.id);
  const indexedLookup = await measure(() => { for (const id of ids) renderer.getTrack(id); });
  const linearLookup = await measure(() => { for (const id of ids) renderer.tracks.find(track => track.id === id); });
  let notifications = 0;
  const stop = renderer.subscribe(() => { notifications++; });
  notifications = 0;
  const compactMutation = await measure(() => renderer.renamePlaylist(playlistId, 'Measured playlist'));
  const fullSnapshot = library.snapshot();
  const compact = { kind: 'playlists', epoch: fullSnapshot.epoch, revision: fullSnapshot.revision, baseRevision: fullSnapshot.revision - 1, playlists: fullSnapshot.playlists };
  const fullClone = await measure(() => { for (let index = 0; index < 5; index++) structuredClone(fullSnapshot); });
  const compactClone = await measure(() => { for (let index = 0; index < 5; index++) structuredClone(compact); });
  stop(); renderer.dispose();
  const result = {
    label,
    recordCount,
    loadMs: load.ms,
    coldSnapshotMs: coldSnapshot.ms,
    warm100SnapshotMs: warm.ms,
    playlistEditsMs: {
      min: Math.min(...edits.map(entry => entry.ms)),
      median: [...edits].sort((a, b) => a.ms - b.ms)[Math.floor(edits.length / 2)].ms,
      max: Math.max(...edits.map(entry => entry.ms)),
      total: Number(edits.reduce((sum, entry) => sum + entry.ms, 0).toFixed(2)),
    },
    snapshotCacheRetainedAfterPlaylistEdit: Boolean(library.cachedSnapshot),
    renderer: {
      initializationMs: rendererInit.ms, firstSearchMs: coldSearch.ms, warmSearch20Ms: warmSearch.ms,
      baselineSearch20Ms: oldSearch.ms, indexedLookup1000Ms: indexedLookup.ms, baselineLookup1000Ms: linearLookup.ms,
      compactMutationMs: compactMutation.ms, compactMutationNotifications: notifications,
      fullSnapshotJsonBytes: Buffer.byteLength(JSON.stringify(fullSnapshot)), compactJsonBytes: Buffer.byteLength(JSON.stringify(compact)),
      fullStructuredClone5Ms: fullClone.ms, compactStructuredClone5Ms: compactClone.ms,
      limitation: 'Production stores and structuredClone in one Node process; excludes Electron IPC transit, React rendering and paint.',
    },
    generatedFolder: folder,
  };
  const outputFolder = path.resolve(__dirname, '..', 'release', 'arch-v2-measurements');
  fs.mkdirSync(outputFolder, { recursive: true });
  fs.writeFileSync(path.join(outputFolder, `library-${label}.json`), JSON.stringify(result, null, 2));
  process.stdout.write(`ARCH_V2_LIBRARY ${JSON.stringify(result)}\n`);
})().finally(async () => {
  await fsp.rm(folder, { recursive: true, force: true });
});
