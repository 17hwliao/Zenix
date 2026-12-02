const test = require('node:test');
const assert = require('node:assert/strict');

test('default and migrated figure settings select Zenbot while an explicit whale choice persists', async t => {
  const fs = require('node:fs/promises');
  const os = require('node:os');
  const path = require('node:path');
  const {Assistant} = require('../electron/runtime/assistant.cjs');
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'zenix-figure-migration-'));
  t.after(() => fs.rm(folder, {recursive: true, force: true}));
  const create = () => new Assistant({folder});
  const defaults = create();
  await defaults.loadFigure();
  assert.equal(defaults.figure.id, 'zenbot');
  assert.equal(defaults.figure.wandering, true);
  await fs.writeFile(path.join(folder, 'assistant-figure.v1.json'), JSON.stringify({id: 'xingyin', scale: 0.7, wandering: false}));
  const migrated = create();
  await migrated.loadFigure();
  assert.equal(migrated.figure.id, 'zenbot');
  assert.equal(migrated.figure.wandering, true);
  await migrated.invoke({action: 'figure', figure: 'whale', scale: 0.8, wandering: false});
  const reopened = create();
  await reopened.loadFigure();
  assert.equal(reopened.figure.id, 'whale');
  assert.equal(reopened.figure.wandering, false);
  await assert.rejects(reopened.invoke({action: 'figure', figure: 'xingyin', scale: 0.7}), /无效/);
});
