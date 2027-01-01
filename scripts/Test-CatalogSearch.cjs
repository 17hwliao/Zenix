const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');

// The shipped desktop and portable catalogs are deliberately empty. Business
// responses belong to an installed adapter, never to a built-in platform parser.
for (const portable of [false, true]) {
  const label = portable ? 'portable' : 'desktop';
  async function catalog() {
    if (!portable) return require('../electron/lx-catalog.cjs');
    const context = { Buffer };
    vm.runInNewContext((await import('./Portable-Catalog.mjs')).portableCatalog(), context);
    return context.zenixCatalog;
  }

  test(label + ' rejects searches without a user adapter and never fetches', async () => {
    const api = await catalog();
    assert.deepEqual(Object.keys(api.PLATFORMS), []);
    await assert.rejects(api.search('alpha', 'song', 1, 25), /不内置/);
  });

  test(label + ' keeps valid recording identity and rejects malformed metadata', async () => {
    const api = await catalog();
    const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
    const info = { source: 'alpha', songmid: 123 };
    assert.deepEqual({ ...api.readInfo(encode(info)) }, info);
    for (const invalid of ['!', encode({}), encode({ songmid: 'x'.repeat(4100) })]) {
      assert.throws(() => api.readInfo(invalid));
    }
  });

  test(label + ' keeps artwork and lyrics unavailable without an adapter', async () => {
    const api = await catalog();
    assert.equal(await api.artwork({ source: 'beta', songmid: 1 }), null);
    assert.equal(await api.lyrics({ source: 'gamma', songmid: 2 }), null);
  });
}

test('cancellable production catalogue requests reuse successful pages and isolate page/platform/failure', async () => {
  const file = path.resolve(__dirname, '../electron/sources.cjs');
  const localRequire = require('node:module').createRequire(file);
  let calls = 0, fail = false, abortOnResult;
  const context = {
    module: { exports: {} }, Buffer, URL, console, setTimeout, clearTimeout, AbortController,
    require(name) {
      if (name === './lx-catalog.cjs') return {
        PLATFORMS: { alpha: 'Alpha', beta: 'Beta' },
        async search() {
          calls++;
          if (fail) throw Error('fixture network failure');
          abortOnResult?.abort();
          return { items: [{ remoteId: 'song', title: 'Butter-Fly', artist: '和田光司', duration: 240 }], nextCursor: '2' };
        },
      };
      return localRequire(name);
    },
  };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
  const manager = Object.create(context.module.exports.SourceManager.prototype);
  const { BoundedCache } = require('../electron/runtime/bounded-cache.cjs');
  Object.assign(manager, {
    records: [{ id: 'fixture-lx', enabled: true, kind: 'lx', manifest: { settings: [{ default: 'alpha' }] } }],
    settings: {}, catalogCache: new BoundedCache(), catalogPending: new Map(), coverHints: new Map(),
  });
  const search = (cursor = null, signal = new AbortController().signal) => manager.search('fixture-lx', 'Butter-Fly', cursor, 25, signal);
  const first = await search();
  await search();
  assert.equal(calls, 1);
  assert.equal(first.items[0].title, 'Butter-Fly');
  await search('2');
  assert.equal(calls, 2);
  manager.settings['fixture-lx'] = { lxCatalog: 'beta' };
  await search();
  assert.equal(calls, 3);
  manager.catalogCache.clear();
  fail = true;
  await assert.rejects(search(), /network failure/);
  fail = false;
  await search();
  assert.equal(calls, 5, 'failure must be retried');
  const cancelled = new AbortController();
  cancelled.abort();
  await assert.rejects(search(null, cancelled.signal));
  manager.catalogCache.clear();
  abortOnResult = new AbortController();
  await assert.rejects(search(null, abortOnResult.signal));
  abortOnResult = undefined;
  await search();
  assert.equal(calls, 7, 'cancelled results must not enter the cache');
});
