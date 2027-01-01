const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('default test manifest only registers existing local test files', () => {
  const root = path.resolve(__dirname, '..');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const command = String(pkg.scripts?.test || '');
  const files = [...command.matchAll(/\bscripts\/[^\s"'`]+?\.cjs\b/g)].map((match) => match[0]);

  // Existing opt-in suites have separate prerequisites. New suites must be registered.
  const standalone = new Set([
    'Test-AudioProbeDuration.cjs',
    'Test-AudioReuse.cjs',
    'Test-BlogTurntable.cjs',
    'Test-CatalogSearch.cjs',
    'Test-DynamicIsland.cjs',
    'Test-KaraokeLanInvite.cjs',
    'Test-KaraokeRecordingAliases.cjs',
    'Test-KaraokeRoomReferencesV2.cjs',
    'Test-KaraokeScroll.cjs',
    'Test-KaraokeStartGuide.cjs',
    'Test-LoadingCalloutHideRecall.cjs',
    'Test-LyricOverlayLock.cjs',
    'Test-PlaybackCacheReturn.cjs',
    'Test-PlaybackDeadlines.cjs',
    'Test-PureLyricsRhythm.cjs',
    'Test-ReviewKaraokeRelease.cjs',
    'Test-RoamingEngineDiversity.cjs',
    'Test-SoloKaraokeRedesign.cjs',
    'Test-SourceSetup.cjs',
    'Test-SyncTransfer.cjs',
    'Test-TripleLike.cjs',
    'Test-UiBluetoothFixes.cjs',
    'Test-WindowsInstaller.cjs',
  ]);
  const karaoke = new Set((pkg.scripts['test:karaoke:v2'] || '').split(/\s+/));
  for (const file of fs.readdirSync(path.join(root, 'scripts'))) {
    if (/^Test-.*\.cjs$/.test(file) && !standalone.has(file) && !karaoke.has('scripts/' + file))
      assert.ok(files.includes('scripts/' + file), file + ' is missing from npm test');
  }
  assert.ok(files.length > 0, 'npm test must register local test files');
  assert.equal(new Set(files).size, files.length, 'npm test must not register the same file twice');
  for (const file of files) {
    assert.ok(fs.existsSync(path.join(root, file)), `${file} is referenced by npm test but does not exist`);
  }
});
