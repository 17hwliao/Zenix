// Explicit workflow_dispatch only. No signing keys, builds, source changes or
// deletion of installers. The user-signed feeds must already exist in this ref.
const fs = require('node:fs/promises');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const contract = require('./release-contract.cjs');
const application = require('../package.json');
const config = require('../config/distribution.json');

const hash = bytes => 'sha256:' + crypto.createHash('sha256').update(bytes).digest('hex');
const key = crypto.createPublicKey({ key: Buffer.from(config.publicKeySpki, 'base64'), type: 'spki', format: 'der' });
const CHANNELS = ['stable', 'preview'];
const PLATFORMS = ['windows', 'android'];

function derivePlatformMetadata(document) {
  const windows = document?.artifacts?.windows;
  const android = document?.artifacts?.android;
  assert(windows, '更新清单缺少 Windows 工件');
  assert(android, '更新清单缺少 Android 工件');
  return {
    windows: { version: windows.version, build: windows.build, artifact: windows },
    android: { version: android.version, build: android.build, artifact: android },
  };
}

function archiveName(channel, document) {
  const metadata = derivePlatformMetadata(document);
  return `${channel}-w${metadata.windows.build}-a${metadata.android.build}.json`;
}

function checksumName(version, document) {
  const metadata = derivePlatformMetadata(document);
  return `SHA256SUMS-${version}-w${metadata.windows.build}-a${metadata.android.build}.txt`;
}

function pendingFeedName(channel, bytes) {
  return `${channel}.json.pending-${hash(bytes).slice(7, 19)}`;
}

function identityAssetName(windowsBuild) {
  return `staged-windows-identity-r${windowsBuild}.json`;
}

function artifactLocation(artifact) {
  const url = new URL(artifact.url);
  const match = /^\/17hwliao\/Zenix\/releases\/download\/([^/]+)\/([^/]+)$/.exec(url.pathname);
  if (!match) throw Error('Windows 工件不在本项目的固定 Release 地址中');
  return { tag: decodeURIComponent(match[1]), name: decodeURIComponent(match[2]) };
}

function assertWindowsIdentityProof(document, windowsArtifact, publisher) {
  const receipt = document?.receipt || document;
  assert.equal(receipt?.productionIdentityGatePassed, true, 'Windows 工件缺少生产身份门禁通过证据');
  assert.equal(receipt?.artifact?.version, windowsArtifact.version, 'Windows 身份证据版本与清单不一致');
  assert.equal(receipt?.artifact?.build, windowsArtifact.build, 'Windows 身份证据构建号与清单不一致');
  assert.equal(receipt?.artifact?.url, windowsArtifact.url, 'Windows 身份证据下载地址与清单不一致');
  assert.equal(receipt?.artifact?.size, windowsArtifact.size, 'Windows 身份证据大小与清单不一致');
  assert.equal(receipt?.artifact?.sha256, windowsArtifact.sha256, 'Windows 身份证据摘要与清单不一致');
  assert.equal(receipt?.authenticode?.status, 'Valid', 'Windows 身份证据没有通过 Authenticode');
  assert.equal(String(receipt?.authenticode?.signerSubject || '').trim(), String(publisher || '').trim(), 'Windows 身份证据发行方与正式配置不一致');
  return receipt;
}

function windowsPublisherFromEnvironment(environment = process.env) {
  const publisher = String(environment?.WINDOWS_PUBLISHER || '').trim();
  assert(publisher, '维护发布缺少 WINDOWS_PUBLISHER 正式发行方配置');
  return publisher;
}

function assertCurrentFeedArtifacts(document, previousDocument) {
  let currentPlatformCount = 0;
  for (const platform of PLATFORMS) {
    const artifact = document?.artifacts?.[platform];
    assert(artifact, `更新清单缺少 ${platform} 工件`);
    if (artifact.build === application.zenixBuild) {
      currentPlatformCount++;
      assert.equal(artifact.version, application.version, `${platform} 当前工件公开版本与当前源码不一致`);
      continue;
    }
    const retained = previousDocument?.artifacts?.[platform];
    assert(retained, `${platform} 非当前工件缺少可对照的既有正式清单`);
    assert(
      contract.sameArtifact(artifact, retained),
      `${platform} 保留工件必须与既有正式清单逐字段完全一致`,
    );
  }
  const metadata = derivePlatformMetadata(document);
  assert(
    currentPlatformCount >= 1,
    '当前维护构建必须对应清单中的至少一个平台',
  );
  return metadata;
}

function requiresNewWindowsProductionIdentity(document, previousDocument) {
  const windows = derivePlatformMetadata(document).windows.artifact;
  const previousWindows = previousDocument?.artifacts?.windows;
  if (previousWindows) return !contract.sameArtifact(windows, previousWindows);
  return windows.build === application.zenixBuild;
}

async function collectReleaseAssets(api, releaseId, perPage = 100) {
  const assets = [];
  for (let page = 1; ; page++) {
    const batch = await api(`/releases/${releaseId}/assets?per_page=${perPage}&page=${page}`);
    assert(Array.isArray(batch), 'GitHub Release 资产列表格式无效');
    assets.push(...batch);
    if (batch.length < perPage) return assets;
  }
}

async function finishPendingFeedReplacement({ api, inventory, release, name, pendingName, expectedDigest }) {
  let live = (await inventory(release)).find(asset => asset.name === name);
  if (live) return live;
  const pending = (await inventory(release)).find(asset => asset.name === pendingName && asset.state === 'uploaded');
  if (!pending) return null;
  assert.equal(pending.digest, expectedDigest, `${name} 待替换清单摘要不一致`);
  try {
    await api('/releases/assets/' + pending.id, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
  } catch (error) {
    // A timed-out PATCH may still have committed. Treat the exact live digest as
    // success so a retry converges instead of requiring another destructive step.
    live = (await inventory(release)).find(asset => asset.name === name);
    if (live?.digest !== expectedDigest) throw error;
    return live;
  }
  live = (await inventory(release)).find(asset => asset.name === name);
  assert(live?.digest === expectedDigest && live.state === 'uploaded', `${name} 恢复后的清单摘要不一致`);
  return live;
}

async function publish() {
  assert.equal(process.env.GITHUB_REPOSITORY, '17hwliao/Zenix');
  assert.equal(process.env.REVISION, String(application.zenixBuild));
  assert(process.env.GH_TOKEN);
  const windowsPublisher = windowsPublisherFromEnvironment();

  const base = 'https://api.github.com/repos/17hwliao/Zenix';
  const headers = { Authorization: `Bearer ${process.env.GH_TOKEN}`, Accept: 'application/vnd.github+json' };
  const api = async (url, options = {}) => {
    const response = await fetch(/^https:\/\//.test(url) ? url : base + url, {
      ...options,
      headers: { ...headers, ...options.headers },
      signal: AbortSignal.timeout(60000),
    });
    assert(response.ok, 'GitHub HTTP ' + response.status);
    return response.status === 204 ? null : response.json();
  };

  const tag = 'v' + application.version;
  const releaseCache = new Map();
  const releaseByTag = async releaseTag => {
    if (!releaseCache.has(releaseTag)) releaseCache.set(releaseTag, await api('/releases/tags/' + encodeURIComponent(releaseTag)));
    return releaseCache.get(releaseTag);
  };
  const inventory = async release => collectReleaseAssets(api, release.id);

  const feeds = {};
  for (const channel of CHANNELS) {
    const bytes = await fs.readFile(`updates/${channel}.json`);
    const document = contract.verifyRelease(JSON.parse(bytes), key, channel);
    feeds[channel] = { bytes, document };
  }

  const currentRelease = await releaseByTag(tag);
  assert(!currentRelease.draft && !currentRelease.prerelease, '维护元数据只能写入既有正式 Release');
  for (const [channel, feed] of Object.entries(feeds)) {
    const { bytes } = feed;
    const name = channel + '.json';
    const pendingName = pendingFeedName(channel, bytes);
    let pointer = (await inventory(currentRelease)).find(asset => asset.name === name);
    if (!pointer) {
      pointer = await finishPendingFeedReplacement({
        api,
        inventory,
        release: currentRelease,
        name,
        pendingName,
        expectedDigest: hash(bytes),
      });
    }
    assert(pointer && pointer.state === 'uploaded', `缺少可变 ${channel} 清单指针`);
    const previousResponse = await fetch(pointer.browser_download_url, { signal: AbortSignal.timeout(30000) });
    assert(previousResponse.ok);
    const previousBytes = Buffer.from(await previousResponse.arrayBuffer());
    assert.equal(hash(previousBytes), pointer.digest);
    feed.previous = {
      pointer,
      bytes: previousBytes,
      document: contract.verifyRelease(JSON.parse(previousBytes), key, channel),
    };
    feed.metadata = assertCurrentFeedArtifacts(feed.document, feed.previous.document);
    for (const platform of PLATFORMS) {
      const artifact = feed.metadata[platform].artifact;
      const location = artifactLocation(artifact);
      const owner = await releaseByTag(location.tag);
      assert(!owner.draft, `${platform} 工件不能位于草稿 Release`);
      const assets = await inventory(owner);
      assert(
        assets.some(asset => asset.name === location.name && asset.state === 'uploaded' && asset.size === artifact.size && asset.digest === 'sha256:' + artifact.sha256),
        `${platform} 已发布资产的大小或摘要未通过验证`,
      );
    }
    assert(feed.document.channel === channel);
  }

  const upload = async (name, bytes) => {
    const digest = hash(bytes);
    const existing = (await inventory(currentRelease)).find(asset => asset.name === name);
    if (existing) {
      assert(existing.state === 'uploaded' && existing.size === bytes.length && existing.digest === digest, '不可变元数据发生同名冲突 ' + name);
      return existing;
    }
    const url = new URL(currentRelease.upload_url.replace(/\{.*$/, ''));
    assert.equal(url.protocol, 'https:');
    assert.equal(url.hostname, 'uploads.github.com');
    url.searchParams.set('name', name);
    const response = await fetch(url, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json', 'Content-Length': String(bytes.length) },
      body: bytes,
      signal: AbortSignal.timeout(60000),
    });
    assert(response.ok, 'upload HTTP ' + response.status);
    const asset = await response.json();
    assert(asset.state === 'uploaded' && asset.size === bytes.length && asset.digest === digest);
    return asset;
  };

  const downloadAsset = async asset => {
    const response = await fetch(asset.browser_download_url, { signal: AbortSignal.timeout(60000) });
    assert(response.ok, 'identity evidence download HTTP ' + response.status);
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(hash(bytes), asset.digest, 'Windows 身份证据下载摘要不一致');
    return bytes;
  };

  const proofCache = new Map();
  const validatedWindowsProof = {};
  for (const channel of CHANNELS) {
    const { metadata } = feeds[channel];
    if (!requiresNewWindowsProductionIdentity(feeds[channel].document, feeds[channel].previous.document)) continue;
    const windowsArtifact = metadata.windows.artifact;
    const proofName = identityAssetName(metadata.windows.build);
    if (!proofCache.has(metadata.windows.build)) {
      const location = artifactLocation(windowsArtifact);
      const ownerAssets = await inventory(await releaseByTag(location.tag));
      const existingProof = ownerAssets.find(asset => asset.name === proofName && asset.state === 'uploaded');
      let proofBytes;
      if (existingProof) {
        proofBytes = await downloadAsset(existingProof);
      } else {
        const localProof = `docs/releases/${location.tag}-r${metadata.windows.build}-identity.json`;
        proofBytes = await fs.readFile(localProof);
        await upload(proofName, proofBytes);
      }
      const proof = JSON.parse(proofBytes.toString('utf8'));
      assertWindowsIdentityProof(proof, windowsArtifact, windowsPublisher);
      proofCache.set(metadata.windows.build, proof);
    }
    validatedWindowsProof[channel] = assertWindowsIdentityProof(proofCache.get(metadata.windows.build), windowsArtifact, windowsPublisher);
  }

  const stable = feeds.stable.metadata;
  const checksum = Object.values(feeds.stable.document.artifacts)
    .map(artifact => artifact.sha256 + '  ' + decodeURIComponent(new URL(artifact.url).pathname.split('/').pop()))
    .join('\n') + '\n';
  await upload(checksumName(application.version, feeds.stable.document), Buffer.from(checksum));

  for (const channel of CHANNELS) {
    const { bytes, document } = feeds[channel];
    const name = channel + '.json';
    const { pointer, bytes: oldBytes, document: old } = feeds[channel].previous;
    if (pointer?.digest === hash(bytes)) continue;
    assert(pointer && pointer.state === 'uploaded', `缺少可变 ${channel} 清单指针`);

    contract.assertForward(document, [old]);

    await upload(archiveName(channel, old), oldBytes);
    const pendingName = pendingFeedName(channel, bytes);
    const pending = await upload(pendingName, bytes);
    // Re-read immediately before replacing the mutable pointer; no installers
    // or checksums can reach this deletion path.
    const live = (await inventory(currentRelease)).find(asset => asset.name === name);
    assert(live && live.id === pointer.id && live.digest === pointer.digest);
    await api('/releases/assets/' + pointer.id, { method: 'DELETE' });
    const promoted = await finishPendingFeedReplacement({
      api,
      inventory,
      release: currentRelease,
      name,
      pendingName,
      expectedDigest: pending.digest,
    });
    assert(promoted?.digest === hash(bytes), `${channel} 清单替换未完成`);
  }

  await api('/releases/' + currentRelease.id, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: `Zenix v${application.version} · Android r${stable.android.build} / Windows r${stable.windows.build}`,
      body: `${feeds.stable.document.notes.trim()}\n\n公开版本仍为 ${application.version}，当前清单为 Android r${stable.android.build} / Windows r${stable.windows.build}。历史安装包保留。\n\n[发行、审查与实际验证范围](https://github.com/17hwliao/Zenix/blob/main/docs/releases/${tag}.md)`,
      make_latest: 'true',
    }),
  });
  if (requiresNewWindowsProductionIdentity(feeds.stable.document, feeds.stable.previous.document)) assert.equal(validatedWindowsProof.stable.artifact.build, stable.windows.build);
  if (requiresNewWindowsProductionIdentity(feeds.preview.document, feeds.preview.previous.document)) assert.equal(validatedWindowsProof.preview.artifact.build, feeds.preview.metadata.windows.build);
  console.log(`MAINTENANCE_METADATA_PUBLISHED ${tag} Android r${stable.android.build} Windows r${stable.windows.build}`);
}

module.exports = {
  derivePlatformMetadata,
  archiveName,
  checksumName,
  pendingFeedName,
  artifactLocation,
  assertWindowsIdentityProof,
  assertCurrentFeedArtifacts,
  requiresNewWindowsProductionIdentity,
  windowsPublisherFromEnvironment,
  collectReleaseAssets,
  finishPendingFeedReplacement,
  publish,
};

if (require.main === module) publish().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
