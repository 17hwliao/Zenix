const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), fsp = require('node:fs/promises'), path = require('node:path'), os = require('node:os'), vm = require('node:vm');
const { createHash, createPublicKey, generateKeyPairSync, sign } = require('node:crypto'), { execFile } = require('node:child_process'), { promisify } = require('node:util');
const hash = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const maintenance = require('./Publish-MaintenanceMetadata.cjs');
const contract = require('./release-contract.cjs');
const { createWindowsIdentityEvidence } = require('./Write-WindowsIdentityEvidence.cjs');
async function directory(t) { const folder = await fsp.mkdtemp(path.join(os.tmpdir(), 'zenix-release-policy-')); t.after(() => fsp.rm(folder, { recursive: true, force: true })); return folder; }
async function publisher(t, collision = false, fillerCount = 0) {
  const folder = await directory(t), names = ['Zenix-Setup-1.0.0-r99-x64.exe', 'Zenix-Android-1.0.0-r99.apk', 'SHA256SUMS-1.0.0-r99.txt', 'stable.json'];
  await fsp.writeFile(path.join(folder, 'notes.md'), 'Synthetic release');
  for (const name of names) await fsp.writeFile(path.join(folder, name), 'fixture ' + name);
  const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const artifacts=Object.fromEntries(['windows','android'].map((platform,i)=>[platform,{version:'1.0.0',build:99,url:`https://github.com/17hwliao/Zenix/releases/download/v1.0.0/${names[i]}`,sha256:hash('fixture '+names[i]).slice(7),size:Buffer.byteLength('fixture '+names[i])}]));
  const envelope=channel=>{const payload=Buffer.from(JSON.stringify({schemaVersion:1,channel,notes:'Synthetic release',artifacts}));return JSON.stringify({format:'zenix-signed-release',payload:payload.toString('base64'),signature:sign('RSA-SHA256',payload,privateKey).toString('base64')});};
  await fsp.writeFile(path.join(folder,'stable.json'),envelope('stable'));
  const expected=Object.fromEntries(await Promise.all(names.map(async name=>[name,hash(await fsp.readFile(path.join(folder,name)))])));
  const assets = [
    ...Array.from({length:fillerCount},(_,index)=>({id:1000+index,name:`archived-asset-${index+1}.zip`,size:index+1,state:'uploaded',digest:`sha256:${index.toString(16).padStart(64,'0')}`})),
    { id: 1, name: 'Zenix-Android-1.0.0-r19.apk', size: 10, state: 'uploaded', digest: 'old' },
    { id: 2, name: 'stable.json', size: 3, state: 'uploaded', digest: 'old-feed' },
  ];
  if (collision) assets.push({ id: 3, name: names[0], size: 2, state: 'uploaded', digest: 'different' });
  const calls = []; let sequence = 10;
  const release = () => ({ id: 5, draft: false, prerelease: false, html_url: 'https://github.com/17hwliao/Zenix/releases/tag/v1.0.0', upload_url: 'https://uploads.github.com/repos/17hwliao/Zenix/releases/5/assets{?name}', assets });
  const fetch = async (address, options = {}) => {
    const url = new URL(address), method = options.method || 'GET'; calls.push({ method, path: url.pathname }); let value;
    if (url.hostname === 'uploads.github.com') {
      const chunks = []; for await (const chunk of options.body) chunks.push(chunk); const bytes = Buffer.concat(chunks);
      value = { id: sequence++, name: url.searchParams.get('name'), size: bytes.length, digest: hash(bytes), state: 'uploaded' }; assets.push(value);
    } else if (/\/git\/commits\//.test(url.pathname)) value = { sha: 'fixture' };
    else if (/\/releases\/tags\//.test(url.pathname)) value = release();
    else if (url.pathname.endsWith('/releases/5/assets')) {
      const page = Math.max(1, Number(url.searchParams.get('page')) || 1), perPage = Math.min(100, Math.max(1, Number(url.searchParams.get('per_page')) || 30));
      calls.at(-1).page = page;
      calls.at(-1).perPage = perPage;
      value = assets.slice((page - 1) * perPage, page * perPage);
    }
    else if (/\/releases\/assets\//.test(url.pathname)) {
      const id = Number(url.pathname.split('/').pop()), at = assets.findIndex(item => item.id === id);
      if (method === 'DELETE') { assert.equal(assets[at].name, 'stable.json', 'only mutable feed pointer may be replaced'); assets.splice(at, 1); return { ok: true, status: 204 }; }
      assert.equal(method, 'PATCH'); Object.assign(assets[at], JSON.parse(options.body)); value = assets[at];
    } else if (url.pathname.endsWith('/releases/5')) value = release();
    else throw Error('Unexpected API ' + address);
    return { ok: true, status: 200, json: async () => structuredClone(value) };
  };
  const git = (_command, args) => args[0] === 'rev-parse' ? 'fixture\n' : args[0] === 'ls-remote' ? 'fixture\trefs/tags/v1.0.0\n' : args[0]==='show'?envelope(args[1].includes('preview')?'preview':'stable'):args[0]==='fetch'?'':'password=synthetic\n';
  const argv = ['node', 'publisher', '--tag', 'v1.0.0', '--notes', path.join(folder, 'notes.md'), '--title', 'Fixture', '--replace-stable', '--retire-ios', ...names.flatMap(name => ['--asset', path.join(folder, name)])];
  let source = await fsp.readFile(path.resolve(__dirname, 'Publish-Release.mjs'), 'utf8');
  source = source.replace(/^import .*;\r?\n/gm, '').replaceAll('import.meta.url',JSON.stringify('file:///synthetic/scripts/Publish-Release.mjs')).replace(/publish\(\)\.catch[\s\S]*$/, 'return publish();');
  const fixtureFs={...fsp,readFile:(file,...args)=>file instanceof URL?Promise.resolve(JSON.stringify({publicKeySpki:publicKey.export({type:'spki',format:'der'}).toString('base64')})):fsp.readFile(file,...args)};
  await vm.runInNewContext('(async()=>{' + source + '})()', { contract:require('./release-contract.cjs'),Buffer,createPublicKey,process: { argv }, execFileSync: git, fs, fsp:fixtureFs, path, createHash, fetch, AbortSignal, URL, console: { log() {} } });
  return { assets, calls, names, expected };
}
test('production publisher retains cached old downloads by default and switches only verified mutable feed', async t => {
  const result = await publisher(t); assert.ok(result.assets.some(item => item.id === 1));
  for (const name of result.names) assert.ok(result.assets.some(item => item.name === name && item.digest === result.expected[name]));
  assert.equal(result.calls.filter(call => call.method === 'DELETE').length, 1);
});
test('production publisher rejects same-name installer replacement', async t => { await assert.rejects(publisher(t, true), /Immutable asset differs/); });
test('production publisher reads every GitHub release asset page before upload or replacement', async t => {
  const result = await publisher(t, false, 237);
  assert.ok(result.calls.some(call => call.path.endsWith('/releases/5/assets') && call.page === 3 && call.perPage === 100));
  assert.equal(result.assets.length, 242);
});
test('missing manifest signing key never generates a replacement when a release public key exists', async t => {
  const folder = await directory(t);
  await assert.rejects(promisify(execFile)(process.execPath, [path.resolve(__dirname, 'Init-Signing.mjs')], { env: { ...process.env, ZENIX_SIGNING_DIR: folder }, windowsHide: true }), /禁止重新生成/);
  assert.equal(fs.existsSync(path.join(folder, 'release-key.pem')), false);
});

async function retainedWindowsFeed(t, change={}) {
  const {generateKeyPairSync,createPublicKey,sign,verify}=require('node:crypto');
  const folder=await directory(t),file=path.join(folder,'windows.exe'),bytes=Buffer.from('Synthetic retained Windows installer');
  await fsp.writeFile(file,change.file?Buffer.from('Different installer'):bytes);
  const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const previous={version:'1.0.0',build:28,url:'https://github.com/17hwliao/Zenix/releases/download/v1.0.0/Zenix-Setup-1.0.0-r28-x64.exe',sha256:hash(bytes).slice(7),size:bytes.length};
  const payload=Buffer.from(JSON.stringify({schemaVersion:1,channel:'stable',notes:'Synthetic release',artifacts:{windows:previous}}));
  const envelope={format:'zenix-signed-release',payload:payload.toString('base64'),signature:sign('RSA-SHA256',payload,privateKey).toString('base64')};
  if(change.signature)envelope.signature=Buffer.from('invalid signature').toString('base64');
  const artifact={version:previous.version,build:change.build?27:28,url:change.url?previous.url.replace('r28','r27'):previous.url,file};
  const description={channel:'preview',artifacts:{windows:artifact,android:{version:'1.0.0',build:35,url:'https://github.com/17hwliao/Zenix/releases/download/v1.0.0/Zenix-Android-1.0.0-r35.apk',file}}};
  const previewPayload=Buffer.from(JSON.stringify({schemaVersion:1,channel:'preview',notes:'Synthetic release',artifacts:{windows:previous}}));
  const previewEnvelope={format:'zenix-signed-release',payload:previewPayload.toString('base64'),signature:sign('RSA-SHA256',previewPayload,privateKey).toString('base64')};
  const reads=new Map([
    ['description.json',JSON.stringify(description)],
    ['/synthetic/config/distribution.json',JSON.stringify({publicKeySpki:publicKey.export({type:'spki',format:'der'}).toString('base64')})],
    ['/synthetic/package.json',JSON.stringify({version:'1.0.0',zenixBuild:35})],
    ['/synthetic/android/app/build.gradle','versionCode 35\nversionName "1.0.0"'],
    ['/synthetic/updates/stable.json',JSON.stringify(envelope)],
    ['/synthetic/updates/preview.json',JSON.stringify(previewEnvelope)],
    ['synthetic-key',privateKey.export({type:'pkcs8',format:'pem'})],
  ]),writes=[];
  const args=['node','signer','description.json',...(change.flag===false?[]:['--retain-windows'])];
  let source=await fsp.readFile(path.resolve(__dirname,'Sign-Release.mjs'),'utf8');
  source=source.replace(/^import .*;\r?\n/gm,'').replaceAll('import.meta.url',JSON.stringify('file:///synthetic/scripts/Sign-Release.mjs'));
  const read=file=>{const key=file instanceof URL?file.pathname:String(file);if(!reads.has(key))throw Error('Unexpected test input: '+key);return reads.get(key);};
  const validationOptions=[];
  const contract={...require('./release-contract.cjs'),verifyAndroidFile:async()=>{},verifyWindowsFile:async(_file,_artifact,_config,options)=>{validationOptions.push(options);}}; // Synthetic installer bytes; actual packages are checked separately.
  await vm.runInNewContext('(async()=>{'+source+'})()',{contract,readFileSync:read,writeFileSync:(file,data)=>writes.push({file,data}),mkdirSync(){},createReadStream:fs.createReadStream,sign,verify,createPublicKey,createHash,homedir:()=>folder,path,process:{argv:args,env:{ZENIX_RELEASE_PRIVATE_KEY:'synthetic-key'}},Buffer,URL,console:{log(){}}});
  assert.equal(writes.length,1);
  const result=JSON.parse(writes[0].data),signed=Buffer.from(result.payload,'base64');
  assert.ok(verify('RSA-SHA256',signed,publicKey,Buffer.from(result.signature,'base64')));
  const manifest=JSON.parse(signed);assert.deepEqual(manifest.artifacts.windows,previous);assert.equal(manifest.artifacts.android.build,35);
  assert.equal(validationOptions[0]?.requireAuthenticode,false,'a retained Windows package reuses its previously authenticated bytes');
}
test('Android-only signer retains exactly the existing authenticated Windows artifact',async t=>retainedWindowsFeed(t));
test('retained Windows mode rejects altered bytes, URL, build and invalid prior signature',async t=>{
  for(const change of [{file:true},{url:true},{build:true},{signature:true}])await assert.rejects(retainedWindowsFeed(t,change),/保留 windows|清单签名无效/);
});
test('normal signing still rejects a stale Windows build without explicit retention',async t=>{
  await assert.rejects(retainedWindowsFeed(t,{flag:false}),/当前打包源码一致/);
});
test('Linux signer accepts Windows production evidence instead of running Authenticode locally',async t=>{
  const folder=await directory(t),windowsBytes=Buffer.from('new signed Windows installer'),androidBytes=Buffer.from('new signed Android installer');
  const windowsFile=path.join(folder,'windows.exe'),androidFile=path.join(folder,'android.apk'),evidenceFile=path.join(folder,'evidence.json');
  await fsp.writeFile(windowsFile,windowsBytes);await fsp.writeFile(androidFile,androidBytes);
  const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048}),publisher='CN=Zenix Production';
  const previousWindow={version:'1.0.0',build:28,url:'https://github.com/17hwliao/Zenix/releases/download/v1.0.0/Zenix-Setup-1.0.0-r28-x64.exe',sha256:'a'.repeat(64),size:10};
  const envelope=channel=>{const payload=Buffer.from(JSON.stringify({schemaVersion:1,channel,notes:'Synthetic release',artifacts:{windows:previousWindow}}));return {format:'zenix-signed-release',payload:payload.toString('base64'),signature:sign('RSA-SHA256',payload,privateKey).toString('base64')};};
  const description={channel:'preview',notes:'Synthetic release',artifacts:{
    windows:{version:'1.0.0',build:35,url:'https://github.com/17hwliao/Zenix/releases/download/v1.0.0/Zenix-Setup-1.0.0-r35-x64.exe',file:windowsFile},
    android:{version:'1.0.0',build:35,url:'https://github.com/17hwliao/Zenix/releases/download/v1.0.0/Zenix-Android-1.0.0-r35.apk',file:androidFile},
  }};
  const evidence={schemaVersion:1,repository:'17hwliao/Zenix',verificationSource:'abc',run:456,publisher,artifact:{version:'1.0.0',build:35,name:'Zenix-Setup-1.0.0-x64.exe',size:windowsBytes.length,sha256:hash(windowsBytes).slice(7)},productionIdentityGatePassed:true,authenticode:{status:'Valid',signerSubject:publisher,signerThumbprint:'ABC',notAfter:null},checkedAt:'2026-12-03T00:00:00.000Z',systemInstallationPerformed:false};
  const reads=new Map([
    ['description.json',JSON.stringify(description)],
    ['evidence.json',JSON.stringify(evidence)],
    ['/synthetic/config/distribution.json',JSON.stringify({publicKeySpki:publicKey.export({type:'spki',format:'der'}).toString('base64')})],
    ['/synthetic/package.json',JSON.stringify({version:'1.0.0',zenixBuild:35})],
    ['/synthetic/android/app/build.gradle','versionCode 35\nversionName "1.0.0"'],
    ['/synthetic/updates/stable.json',JSON.stringify(envelope('stable'))],
    ['/synthetic/updates/preview.json',JSON.stringify(envelope('preview'))],
    ['synthetic-key',privateKey.export({type:'pkcs8',format:'pem'})],
  ]),writes=[],validationOptions=[];
  const read=file=>{const key=file instanceof URL?file.pathname:String(file);if(!reads.has(key))throw Error('Unexpected test input: '+key);return reads.get(key);};
  const contract={...require('./release-contract.cjs'),verifyAndroidFile:async()=>{},verifyWindowsFile:async(_file,_artifact,_config,options)=>{validationOptions.push(options);}};
  let source=await fsp.readFile(path.resolve(__dirname,'Sign-Release.mjs'),'utf8');
  source=source.replace(/^import .*;\r?\n/gm,'').replaceAll('import.meta.url',JSON.stringify('file:///synthetic/scripts/Sign-Release.mjs'));
  const argv=['node','signer','description.json','--windows-identity','evidence.json'];
  await vm.runInNewContext('(async()=>{'+source+'})()',{contract,readFileSync:read,writeFileSync:(file,data)=>writes.push({file,data}),mkdirSync(){},createReadStream:fs.createReadStream,sign,verify:require('node:crypto').verify,createPublicKey,createHash,homedir:()=>folder,path,process:{argv,env:{ZENIX_RELEASE_PRIVATE_KEY:'synthetic-key',WINDOWS_PUBLISHER:publisher,GITHUB_RUN_ID:'456'}},Buffer,URL,console:{log(){}}});
  assert.equal(writes.length,1);
  assert.equal(validationOptions[0]?.requireAuthenticode,false);
  const signed=JSON.parse(writes[0].data),document=JSON.parse(Buffer.from(signed.payload,'base64').toString('utf8'));
  assert.equal(document.artifacts.windows.build,35);
  assert.equal(document.artifacts.windows.sha256,hash(windowsBytes).slice(7));
});
test('single-platform maintenance metadata uses each manifest build and never keys archives only by the new Android build', () => {
  const previous = { schemaVersion: 1, channel: 'stable', artifacts: {
    windows: { version: '1.3.0', build: 28, url: 'https://github.com/17hwliao/Zenix/releases/download/v1.3.0/Zenix-Setup-1.3.0-r28-x64.exe', size: 100, sha256: 'a'.repeat(64) },
    android: { version: '1.3.0', build: 35, url: 'https://github.com/17hwliao/Zenix/releases/download/v1.3.0/Zenix-Android-1.3.0-r35.apk', size: 100, sha256: 'b'.repeat(64) },
  } };
  assert.deepEqual(maintenance.derivePlatformMetadata(previous), {
    windows: { version: '1.3.0', build: 28, artifact: previous.artifacts.windows },
    android: { version: '1.3.0', build: 35, artifact: previous.artifacts.android },
  });
  const currentApplication = require('../package.json');
  const current = structuredClone(previous);
  current.artifacts.android = {
    ...previous.artifacts.android,
    version: currentApplication.version,
    build: currentApplication.zenixBuild,
    url: `https://github.com/17hwliao/Zenix/releases/download/v${currentApplication.version}/Zenix-Android-${currentApplication.version}-r${currentApplication.zenixBuild}.apk`,
    sha256: 'c'.repeat(64),
  };
  assert.deepEqual(maintenance.assertCurrentFeedArtifacts(current, previous), maintenance.derivePlatformMetadata(current));
  assert.equal(maintenance.requiresNewWindowsProductionIdentity(previous, previous), false);
  assert.equal(maintenance.requiresNewWindowsProductionIdentity(current, previous), false);
  const changedRetainedWindow = structuredClone(current);
  changedRetainedWindow.artifacts.windows = { ...changedRetainedWindow.artifacts.windows, sha256: 'd'.repeat(64) };
  assert.throws(
    () => maintenance.assertCurrentFeedArtifacts(changedRetainedWindow, previous),
    /保留工件必须与既有正式清单逐字段完全一致/,
  );
  assert.throws(
    () => maintenance.assertCurrentFeedArtifacts(current),
    /非当前工件缺少可对照的既有正式清单/,
  );
  current.artifacts.windows = { ...current.artifacts.windows, build: currentApplication.zenixBuild };
  assert.equal(maintenance.requiresNewWindowsProductionIdentity(current, previous), true);
  assert.equal(maintenance.archiveName('stable', previous), 'stable-w28-a35.json');
  assert.equal(maintenance.checksumName('1.3.0', previous), 'SHA256SUMS-1.3.0-w28-a35.txt');
});
test('maintenance publisher requires the configured production publisher from the workflow environment', async () => {
  assert.equal(
    maintenance.windowsPublisherFromEnvironment({ WINDOWS_PUBLISHER: '  CN=Zenix Production  ' }),
    'CN=Zenix Production',
  );
  assert.throws(() => maintenance.windowsPublisherFromEnvironment({}), /WINDOWS_PUBLISHER/);
  const workflow = await fsp.readFile(path.resolve(__dirname, '../.github/workflows/publish-maintenance-metadata.yml'), 'utf8');
  assert.match(workflow, /WINDOWS_PUBLISHER: \$\{\{ vars\.WINDOWS_PUBLISHER \}\}/);
  assert.match(workflow, /REVISION: \$\{\{ inputs\.revision \}\}/);
});
test('release asset inventory follows GitHub pagination beyond one hundred assets', async () => {
  const source = Array.from({ length: 237 }, (_, index) => ({ id: index + 1, name: `asset-${index + 1}` }));
  const pages = [];
  const assets = await maintenance.collectReleaseAssets(async url => {
    const parsed = new URL(url, 'https://api.github.com');
    const page = Number(parsed.searchParams.get('page'));
    const perPage = Number(parsed.searchParams.get('per_page'));
    pages.push({ page, perPage });
    return source.slice((page - 1) * perPage, page * perPage);
  }, 42);
  assert.deepEqual(pages, [{ page: 1, perPage: 100 }, { page: 2, perPage: 100 }, { page: 3, perPage: 100 }]);
  assert.deepEqual(assets, source);
});
test('an interrupted feed-pointer promotion converges on retry without losing the pending signed feed', async () => {
  const name = 'stable.json';
  const expectedDigest = 'sha256:' + 'a'.repeat(64);
  const pendingName = `${name}.pending-aaaaaaaaaaaa`;
  const assets = [{ id: 7, name: pendingName, state: 'uploaded', digest: expectedDigest }];
  let failCommit = true;
  const api = async (url, options = {}) => {
    if (!url.endsWith('/assets/7') || options.method !== 'PATCH') throw Error('Unexpected API ' + url);
    if (failCommit) {
      failCommit = false;
      throw Error('simulated timeout before rename committed');
    }
    assets[0].name = name;
    return assets[0];
  };
  const inventory = async () => structuredClone(assets);
  const release = { id: 5 };
  await assert.rejects(
    maintenance.finishPendingFeedReplacement({ api, inventory, release, name, pendingName, expectedDigest }),
    /simulated timeout/,
  );
  assert.equal(assets[0].name, pendingName);
  const recovered = await maintenance.finishPendingFeedReplacement({ api, inventory, release, name, pendingName, expectedDigest });
  assert.equal(recovered.name, name);
  assert.equal(recovered.digest, expectedDigest);
  assert.equal(assets.length, 1);
});
test('Windows identity evidence crosses jobs as data and is accepted only for the exact installer and publisher', async t => {
  const folder=await directory(t),file=path.join(folder,'Zenix-Setup-1.0.0-r99-x64.exe');
  await fsp.writeFile(file,Buffer.from('signed installer bytes'));
  const publisher='CN=Zenix Production';
  let verificationOptions;
  const evidence=await createWindowsIdentityEvidence({file,publisher,repository:'17hwliao/Zenix',verificationSource:'abc123',run:'456'},async(_file,_artifact,config,options)=>{
    verificationOptions=options;
    assert.equal(config.windowsPublisher,publisher);
    return {authenticode:{status:'Valid',signerSubject:publisher,signerThumbprint:'ABC',notAfter:null}};
  });
  assert.equal(verificationOptions.requireAuthenticode,true);
  const bytes=await fsp.readFile(file);
  const expected={version:evidence.artifact.version,build:evidence.artifact.build,size:bytes.length,sha256:hash(bytes).slice(7),url:'https://github.com/17hwliao/Zenix/releases/download/v1.0.0/'+path.basename(file)};
  assert.deepEqual(contract.assertWindowsIdentityEvidence(evidence,expected,publisher,'456'),evidence);
  assert.throws(()=>contract.assertWindowsIdentityEvidence({...evidence,artifact:{...evidence.artifact,sha256:'f'.repeat(64)}},expected,publisher,'456'),/摘要/);
  assert.throws(()=>contract.assertWindowsIdentityEvidence(evidence,expected,'CN=Different','456'),/发行方/);
  assert.throws(()=>contract.assertWindowsIdentityEvidence(evidence,expected,publisher,'457'),/当前工作流/);
});
test('maintenance publication rejects missing, unsigned or mismatched Windows production evidence', () => {
  const windows = { version: '1.4.0', build: 28, url: 'https://github.com/17hwliao/Zenix/releases/download/v1.4.0/Zenix-Setup-1.4.0-r28-x64.exe', size: 100, sha256: 'a'.repeat(64) };
  const publisher = 'CN=Zenix Production';
  const receipt = { receipt: { productionIdentityGatePassed: true, artifact: windows, authenticode: { status: 'Valid', signerSubject: publisher } } };
  assert.equal(maintenance.assertWindowsIdentityProof(receipt, windows, publisher), receipt.receipt);
  assert.throws(() => maintenance.assertWindowsIdentityProof({ ...receipt, receipt: { ...receipt.receipt, productionIdentityGatePassed: false } }, windows, publisher), /生产身份/);
  assert.throws(() => maintenance.assertWindowsIdentityProof({ ...receipt, receipt: { ...receipt.receipt, authenticode: { status: 'NotSigned', signerSubject: publisher } } }, windows, publisher), /Authenticode/);
  assert.throws(() => maintenance.assertWindowsIdentityProof({ ...receipt, receipt: { ...receipt.receipt, artifact: { ...windows, build: 35 } } }, windows, publisher), /构建号/);
  assert.throws(() => maintenance.assertWindowsIdentityProof({ ...receipt, receipt: { ...receipt.receipt, authenticode: { status: 'Valid', signerSubject: 'CN=Different' } } }, windows, publisher), /发行方/);
});
test('release workflows carry Windows identity across jobs and the Linux publisher consumes it without Authenticode', async () => {
  const workflow=await fsp.readFile(path.resolve(__dirname,'../.github/workflows/windows-stable-build.yml'),'utf8');
  const signed=await fsp.readFile(path.resolve(__dirname,'../.github/workflows/signed-release.yml'),'utf8');
  const staged=await fsp.readFile(path.resolve(__dirname,'../.github/workflows/verify-staged-windows.yml'),'utf8');
  const verifier=await fsp.readFile(path.resolve(__dirname,'Verify-StagedWindows.cjs'),'utf8');
  assert.match(workflow,/npm run package:win:signed/);
  assert.doesNotMatch(workflow,/run:\s+npm run package:win\r?\n/);
  assert.match(workflow,/Get-AuthenticodeSignature/);
  assert.match(workflow,/windowsPublisher: \$\{\{ steps\.signing_identity\.outputs\.windowsPublisher \}\}/);
  assert.match(workflow,/windowsPublisher=\$env:WINDOWS_PUBLISHER/);
  assert.doesNotMatch(workflow,/steps\.signing_identity\.outputs\.publisher\b/);
  assert.match(workflow,/Write-WindowsIdentityEvidence\.cjs/);
  assert.match(workflow,/staged-windows-identity-r/);
  assert.match(workflow,/Recover any partially staged revision without rebuilding/);
  assert.match(workflow,/gh release download \$tag/);
  assert.match(workflow,/if: steps\.staged_assets\.outputs\.installerExists != 'true'/);
  assert.match(workflow,/if: steps\.staged_assets\.outputs\.evidenceExists != 'true'/);
  assert.match(workflow,/EVIDENCE_EXISTS: \$\{\{ steps\.staged_assets\.outputs\.evidenceExists \}\}/);
  assert.match(workflow,/Existing release asset differs from staged bytes/);
  assert.match(workflow,/if \(\$missing\.Count\)/);
  assert.doesNotMatch(workflow,/Revision asset or identity evidence already exists/);
  assert.match(signed,/windowsPublisher: \$\{\{ steps\.signing_identity\.outputs\.windowsPublisher \}\}/);
  assert.match(signed,/windowsPublisher=\$env:PUBLISHER/);
  assert.doesNotMatch(signed,/steps\.signing_identity\.outputs\.publisher\b/);
  assert.match(signed,/WINDOWS_PUBLISHER: \$\{\{ needs\.windows\.outputs\.windowsPublisher \}\}/);
  assert.match(signed,/Write-WindowsIdentityEvidence\.cjs/);
  assert.match(signed,/--windows-identity release-assets\/signed-windows\/windows-production-identity\.json/);
  assert.match(staged,/WINDOWS_PUBLISHER: \$\{\{ vars\.WINDOWS_PUBLISHER \}\}/);
  assert.match(verifier,/requireAuthenticode:true/);
  assert.match(verifier,/productionIdentityGatePassed:true,authenticode:windowsIdentity\.authenticode/);
});
test('signed Windows builds use the immutable revision name before identity evidence is recorded', async () => {
  const build = await fsp.readFile(path.resolve(__dirname, 'Build-Windows-Signed.mjs'), 'utf8');
  const evidence = await fsp.readFile(path.resolve(__dirname, 'Write-WindowsIdentityEvidence.cjs'), 'utf8');
  const prepare = await fsp.readFile(path.resolve(__dirname, 'Prepare-Release.mjs'), 'utf8');
  assert.match(build, /const name = `Zenix-Setup-\$\{application\.version\}-r\$\{application\.zenixBuild\}-x64\.exe`/);
  assert.match(build, /renameSync\(path\.join\('release', builtName\), path\.join\('release', name\)\)/);
  assert.match(evidence, /release\/Zenix-Setup-\$\{application\.version\}-r\$\{application\.zenixBuild\}-x64\.exe/);
  assert.match(prepare, /const windowsName = `Zenix-Setup-\$\{version\}-r\$\{zenixBuild\}-x64\.exe`/);
});
