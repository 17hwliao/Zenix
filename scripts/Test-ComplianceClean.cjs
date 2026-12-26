const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const os = require('node:os');
const domain = (...parts) => new RegExp(parts.join('\\.'), 'i');
const FORBIDDEN_PATTERNS = [
  domain('music','163','com'), domain('y','qq','com'), domain('kuwo','cn'),
  domain('kugou','com'), domain('migu','cn'), domain('163cn','tv'),
  domain('gtimg','cn'), domain('ghproxy','net'),
  ...[
    ['GetVkey','Server'], ['anti','server'], ['official','Playback'],
    ['prepareOfficial','Qq'], ['prepareOfficial','Kuwo'], ['guoyue','2010'],
    ['pdone','/lx-music-source'], ['lx-music','-xinghai-source'],
    ['Recommended','PlaylistsPanel'], ['recommended','Playlists'],
  ].map(parts => new RegExp(parts.join(''), 'i')),
];

// Ignore reserved example addresses and the user-info segment of URL parser fixtures.
const email = new RegExp([
  '(?<![\\w.+%/-])([a-z0-9_.+%-]{1,64})', '@',
  '([a-z0-9-]+(?:\\.[a-z0-9-]+)*\\.[a-z]{2,63})\\b',
].join(''), 'ig');

function violationsFor(text) {
  const failures = FORBIDDEN_PATTERNS.filter(pattern => pattern.test(text)).map(String);
  for (const [, , host] of text.matchAll(email)) {
    if (!/(?:^|\.)(?:example\.(?:org|net|com)|test|example|invalid|png)$/i.test(host)) {
      failures.push('personal email');
      break;
    }
  }
  return failures;
}

function repositoryFiles() {
  // Include tracked files of every type, local additions, and generated Android legal assets.
  const files = new Set();
  function collect(args) {
    const paths = execFileSync('git', ['ls-files', '-z', ...args], {cwd:ROOT,encoding:'utf8',maxBuffer:16*1024*1024});
    for (const file of paths.split('\0')) if (file) files.add(file);
  }
  collect(['--cached']);
  // Unversioned IDE task input is outside the public worktree. Tracked files are always checked.
  collect(['--others','--exclude-standard','--exclude=/.orca/']);
  const assets = 'android/app/src/main/assets/zenix';
  function visit(dir) {
    for (const entry of fs.readdirSync(path.join(ROOT,dir), {withFileTypes:true})) {
      const file = dir + '/' + entry.name;
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile()) files.add(file);
    }
  }
  visit(assets);
  return [...files].filter(file => !file.split('/').includes('licenses') && path.resolve(ROOT,file)!==__filename);
}

test('repository, fixtures, notices and generated assets contain no prohibited references or personal emails', t => {
  const files=repositoryFiles(), violations=[];
  let checked=0;
  for (const file of files) {
    const full=path.resolve(ROOT,file);
    if (!fs.existsSync(full) || !fs.lstatSync(full).isFile()) continue;
    const bytes=fs.readFileSync(full);
    const utf16=bytes[0]===0xff && bytes[1]===0xfe;
    if (!utf16 && bytes.subarray(0,8192).includes(0)) continue;
    const text=bytes.toString(utf16?'utf16le':'utf8');
    checked++;
    for (const pattern of violationsFor(text)) violations.push(file+' matched '+pattern);
  }
  for (const prefix of ['src/','electron/','docs/','scripts/fixtures/','android/app/src/main/java/','android/app/src/main/assets/zenix/','README.md','THIRD_PARTY_NOTICES.md']) {
    assert(files.some(file=>file.startsWith(prefix)), 'Missing scan target '+prefix);
  }
  t.diagnostic(checked+' repository text files scanned, '+violations.length+' violations');
  assert.deepEqual(violations, []);
  assert(violationsFor(['a.person','@','mailbox','.', 'com'].join('')).includes('personal email'));
  assert(violationsFor(['music','163','com'].join('.')).length>0);
});

test('lxPresets.ts exports an empty preset list', () => {
  const content = fs.readFileSync(path.join(ROOT, 'src/ui/lxPresets.ts'), 'utf8');
  assert.match(content, /export const LX_PRESETS:\s*LxPreset\[\]\s*=\s*\[\]/);
  assert.doesNotMatch(content, /https?:\/\//i, 'lxPresets.ts must not contain any external URLs');
});

test('lx-catalog.cjs has zero built-in platforms and refuses commercial scraping', async () => {
  const catalog = require('../electron/lx-catalog.cjs');
  assert.deepEqual(catalog.PLATFORMS, {});
  await assert.rejects(() => catalog.search('tx', 'test'), /不内置第三方商业音乐平台/);
  assert.equal(await catalog.artwork({ source: 'tx', img: 'x' }), null);
  assert.equal(await catalog.lyrics({ source: 'tx', songmid: 'x' }), null);
});

test('playlist-http.cjs refuses commercial platform URL scraping', async () => {
  const { playlistRequest } = require('../electron/runtime/playlist-http.cjs');
  await assert.rejects(() => playlistRequest({ url: 'https://example.com' }), /不内置第三方商业音乐平台/);
});

test('bilingual DISCLAIMER.md and Apache-2.0 license are present and synced to Android assets', () => {
  const disclaimerPath = path.join(ROOT, 'DISCLAIMER.md');
  assert.ok(fs.existsSync(disclaimerPath), 'DISCLAIMER.md must exist at repo root');
  const disclaimer = fs.readFileSync(disclaimerPath, 'utf8');
  assert.match(disclaimer, /零内置音源/);
  assert.match(disclaimer, /Zero Bundled Sources/i);

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.license, 'Apache-2.0');

  const license = fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8');
  assert.match(license, /Apache License/);

  const androidDisclaimer = path.join(ROOT, 'android/app/src/main/assets/zenix/legal/DISCLAIMER.md');
  for(const file of ['DISCLAIMER.md','THIRD_PARTY_NOTICES.md','LICENSE']){
    assert.deepEqual(fs.readFileSync(path.join(path.dirname(androidDisclaimer),file)),fs.readFileSync(path.join(ROOT,file)));
  }
});

const mock = [
  '/* @zenix-catalog */',
  '/**',
  ' * @name Example Catalog',
  ' * @version 3',
  ' */',
  'module.exports = {createCatalog({fetchAllowed,readLimited}) {',
  '  if(typeof fetchAllowed!=="function"||typeof readLimited!=="function") throw Error("missing network helpers");',
  '  return {PLATFORMS:{demo:"Example"},search(platform,keyword,page,size,signal){return {platform,keyword,page,size,signal,items:[]}},',
  '    readInfo(id){return {id}}, artwork({id}){return "https://example.test/"+id}, lyrics({id}){return id}};',
  '}};',
].join('\n');

function isolatedCatalog(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'zenix-catalog-'));
  const catalog=require('../electron/lx-catalog.cjs');
  t.after(()=>{catalog.resetExternalAdapter();fs.rmSync(dir,{recursive:true,force:true,maxRetries:4})});
  return {dir,catalog};
}

test('local adapter supports factory, direct export, reload, reset and failure fallback',async t=>{
  const {dir,catalog}=isolatedCatalog(t);
  const file=path.join(dir,'sample.cjs');
  const {search}=catalog;
  assert.equal(catalog.loadExternalAdapter(file),false);
  fs.writeFileSync(file,mock);
  assert.equal(catalog.loadExternalAdapter(file),true);
  assert.equal(catalog.hasExternalAdapter(),true);
  assert.deepEqual(catalog.PLATFORMS,{demo:'Example'});
  const signal=new AbortController().signal;
  assert.deepEqual(await search('demo','test',2,10,signal),{platform:'demo',keyword:'test',page:2,size:10,signal,items:[]});
  const info=catalog.readInfo('cover');
  assert.equal(await catalog.artwork(info),'https://example.test/cover');
  assert.equal(await catalog.lyrics(info),'cover');
  fs.writeFileSync(file,'module.exports={PLATFORMS:{local:"Local"},search:()=>42}');
  assert(catalog.loadExternalAdapter(file));
  assert.equal(await search(),42);
  catalog.resetExternalAdapter();
  assert.equal(catalog.hasExternalAdapter(),false);
  assert.deepEqual(catalog.PLATFORMS,{});
  await assert.rejects(search(),/不内置/);
  assert.equal(await catalog.artwork(info),null);
  assert.equal(await catalog.lyrics(info),null);
  fs.writeFileSync(file,mock.padEnd(2*1024*1024));
  assert(catalog.loadExternalAdapter(file));
  fs.appendFileSync(file,' ');
  assert.equal(catalog.loadExternalAdapter(file),false);
  assert.deepEqual(catalog.PLATFORMS,{});
  for(const invalid of ['module.exports = {}','throw Error("bad")','not valid js!']){
    fs.writeFileSync(file,invalid);
    assert.equal(catalog.loadExternalAdapter(file),false);
    assert.equal(catalog.hasExternalAdapter(),false);
  }
});

test('local preview never executes code, confirmation atomically installs a separate catalog and clears caches',async t=>{
  const {dir,catalog}=isolatedCatalog(t);
  // Exercise the real manager in Node with only the Electron event registration surface stubbed.
  const electron = require.resolve('electron');
  const previousElectron = require.cache[electron];
  require.cache[electron] = {loaded:true, exports:{ipcMain:{on(){},handle(){}}}};
  let SourceManager;
  try { ({SourceManager}=require('../electron/sources.cjs')); }
  finally {
    if (previousElectron) require.cache[electron]=previousElectron;
    else delete require.cache[electron];
  }
  const previous=process.env.ZENIX_CATALOG_ADAPTER;
  delete process.env.ZENIX_CATALOG_ADAPTER;
  t.after(()=>{if(previous!==undefined)process.env.ZENIX_CATALOG_ADAPTER=previous;else delete process.env.ZENIX_CATALOG_ADAPTER});
  const manager=new SourceManager(dir,()=>{});
  await manager.load();
  const file=path.join(dir,'sample.js');
  fs.writeFileSync(file,mock);
  assert.throws(()=>manager.previewPackage(mock,{kind:'url',label:'https://example.test/sample.js'}),/本地/);
  const preview=await manager.importFile(file);
  assert.equal(preview.kind,'catalog');
  assert.equal(preview.manifest.name,'Example Catalog');
  assert.equal(preview.manifest.version,'3');
  assert.equal(preview.sha256,createHash('sha256').update(mock).digest('hex'));
  assert.equal(catalog.hasExternalAdapter(),false);
  manager.catalogCache.set('old',{items:[]});
  assert.deepEqual(await manager.confirmImport(preview.token),[]);
  assert.equal(fs.readFileSync(path.join(dir,'sources','catalog-adapter.cjs'),'utf8'),mock);
  assert(!manager.catalogCache.get('old'));
  assert(catalog.hasExternalAdapter());
  await assert.rejects(manager.confirmImport(preview.token),/过期/);
  catalog.resetExternalAdapter();
  await manager.load();
  assert.deepEqual(catalog.PLATFORMS,{demo:'Example'});
  const {SourceRunner}=require('../electron/runtime/source-runner.cjs');
  t.mock.method(SourceRunner.prototype,'start',async function(){
    this.lxInfo={sources:{demo:{name:'Demo',type:'music',actions:['musicUrl'],qualitys:['128k']}}};
  });
  t.mock.method(manager,'save',async()=>{});
  const installed=await manager.installLx('/** @name Demo */',{kind:'file',label:'demo.js'});
  assert.equal(installed[0].catalog,'demo','manager imported before adapter load sees the current platform');
  assert.equal(installed[0].manifest.settings[0].default,'demo');
  const replacement=manager.previewPackage(mock.replace('demo:"Example"','other:"Other"'),{kind:'file',label:'other.cjs'});
  const switched=await manager.confirmImport(replacement.token);
  assert.equal(switched.length,1);
  assert.deepEqual(switched[0].manifest.settings[0].options,[]);
  assert.equal(switched[0].catalog,undefined);
  process.env.ZENIX_CATALOG_ADAPTER=file;
  fs.writeFileSync(file,'module.exports={PLATFORMS:{test:"Test"},search:()=>[]};');
  await manager.load();
  assert.deepEqual(catalog.PLATFORMS,{test:'Test'});
});
