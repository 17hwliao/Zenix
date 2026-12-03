const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');
const { execFileSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');
const { AudioCache } = require('../electron/audio-cache.cjs');

async function main() {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'zenix-cache-startup-measure-'));
  const file = path.resolve(__dirname, '../electron/audio-cache.cjs');
  const baselineModule = new Module(file);
  baselineModule.require = Module.createRequire(file);
  baselineModule._compile(execFileSync('git', ['show', 'HEAD:electron/audio-cache.cjs'], { cwd: path.resolve(__dirname, '..'), encoding: 'utf8', windowsHide: true }), file);
  const Baseline = baselineModule.exports.AudioCache;
  try {
    const cache = new AudioCache(folder);
    await fs.mkdir(cache.folder, { recursive: true });
    const entries = Array.from({ length: 2048 }, (_, index) => ({ key: cache.key(String(index), 'high'), size: 32, lastAccess: Date.now() }));
    for (let start = 0; start < entries.length; start += 64) {
      await Promise.all(entries.slice(start, start + 64).map(entry => fs.writeFile(cache.file(entry.key), Buffer.alloc(32))));
    }
    await fs.writeFile(cache.indexFile, JSON.stringify({ entries }));
    const samples = [];
    for (let round = 0; round < 3; round++) {
      for (const [label, Store] of [['baseline', Baseline], ['bounded-concurrency', AudioCache], ['baseline-return', Baseline]]) {
        const store = new Store(folder);
        const started = performance.now();
        await store.load();
        samples.push({ round, label, elapsedMs: performance.now() - started, records: store.entries.size });
        if (store.entries.size !== entries.length) throw Error('Cache entries were lost');
      }
    }
    const receipt = { records: entries.length, samples, limitation: 'Same generated directory, warm filesystem A-B-A, includes index persistence and prune. Does not measure network cache capture or playback.' };
    const output = path.resolve(__dirname, '../release/architecture-cache-startup.json');
    await fs.mkdir(path.dirname(output), { recursive: true });
    await fs.writeFile(output, JSON.stringify(receipt, null, 2));
    process.stdout.write(JSON.stringify(receipt) + '\n');
  } finally {
    if (!path.resolve(folder).startsWith(path.resolve(os.tmpdir()) + path.sep)) throw Error('Unexpected temporary directory');
    await fs.rm(folder, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
