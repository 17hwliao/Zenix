const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const contract = require('./release-contract.cjs');
const application = require('../package.json');
const config = require('../config/distribution.json');

async function createWindowsIdentityEvidence({
  file,
  publisher,
  repository,
  verificationSource,
  run,
}, verifyFile = contract.verifyWindowsFile) {
  const expectedPublisher = String(publisher || '').trim();
  assert(expectedPublisher, 'Windows 生产身份证据缺少发行方');
  assert.equal(repository, '17hwliao/Zenix');
  assert(/^\d+$/.test(String(run || '')), 'Windows 生产身份证据缺少工作流运行编号');
  const bytes = await fs.readFile(file);
  const artifact = {
    version: application.version,
    build: application.zenixBuild,
    name: path.basename(file),
    size: bytes.length,
    sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
  };
  const verificationConfig = { ...config, windowsPublisher: expectedPublisher };
  const verified = await verifyFile(file, artifact, verificationConfig, { requireAuthenticode: true });
  assert(verified?.authenticode, 'Windows 生产身份证据缺少 Authenticode 结果');
  return {
    schemaVersion: 1,
    repository,
    verificationSource,
    run: Number(run),
    publisher: expectedPublisher,
    artifact,
    productionIdentityGatePassed: true,
    authenticode: verified.authenticode,
    checkedAt: new Date().toISOString(),
    systemInstallationPerformed: false,
  };
}

async function main() {
  const file = path.resolve(
    process.argv[2] || `release/Zenix-Setup-${application.version}-r${application.zenixBuild}-x64.exe`,
  );
  const output = path.resolve(process.argv[3] || 'release/windows-production-identity.json');
  const evidence = await createWindowsIdentityEvidence({
    file,
    publisher: process.env.WINDOWS_PUBLISHER,
    repository: process.env.GITHUB_REPOSITORY,
    verificationSource: process.env.GITHUB_SHA,
    run: process.env.GITHUB_RUN_ID,
  });
  await fs.mkdir(path.dirname(output), { recursive: true });
  await fs.writeFile(output, JSON.stringify(evidence, null, 2) + '\n');
  console.log('WINDOWS_PRODUCTION_IDENTITY_RECORDED ' + evidence.artifact.sha256);
}

module.exports = { createWindowsIdentityEvidence };

if (require.main === module) main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
