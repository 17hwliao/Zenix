const { checkUrl, checkLxUrl, fetchAllowed, readLimited } = require('./runtime/source-network.cjs');
const { SourceRunner } = require('./runtime/source-runner.cjs');
const { BoundedCache } = require('./runtime/bounded-cache.cjs');
const { lxScriptInfo } = require('./runtime/source-metadata.cjs');
const { ipcMain, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, createCipheriv, publicEncrypt, constants, randomBytes, randomUUID } = require('node:crypto');
const zlib = require('node:zlib');
const { promisify } = require('node:util');
const { readBoundedFile } = require('./runtime/bounded-file.cjs');
const { encodeProtected, decodeProtected } = require('./runtime/protected-json.cjs');
const lxCatalog = require('./lx-catalog.cjs');
const { sourcePolicy, policyOptions } = require('./runtime/source-policy.cjs');
const { runWithDeadline } = require('./runtime/operation-deadline.cjs');
const { ROAMING_RACE_POLICY, SourceHealthLedger, raceRoamingCandidates } = require('./runtime/roaming-race.cjs');

const CAPABILITIES = new Set(['search', 'resolvePlayback', 'lyrics', 'artwork', 'resolveDownload', 'playlistDetail', 'albumDetail', 'artistDetail', 'discover']);
const HOST = /^(?:\*\.)?[a-z0-9.-]+$/i;
const SOURCE_ID = /^[a-z0-9][a-z0-9._-]{2,79}$/i;
const VERSION = /^[a-z0-9][a-z0-9._-]{0,39}$/i;
const MAX_PACKAGE = 512 * 1024;
const QQ_OFFICIAL_HOSTS = ['u.y.qq.com', '*.qq.com'];
const KW_OFFICIAL_HOSTS = ['antiserver.kuwo.cn', '*.kuwo.cn'];
const LX_PLATFORM_KEYS = Object.keys(lxCatalog.PLATFORMS);
const SOURCE_PREPARE_STAGES = {
  search: ROAMING_RACE_POLICY.searchDeadlineMs,
  resolve: ROAMING_RACE_POLICY.resolveDeadlineMs,
};

function isLxScript(text) { return typeof text === 'string' && (/globalThis\s*(?:\.lx|\[\s*['"]lx['"]\s*\])|EVENT_NAMES\.inited/.test(text) || /^\s*\/\*\*[\s\S]{0,500}@name\s+/m.test(text)); }
function lxManifest(origin, script, initialized) {
  const info = lxScriptInfo(script);
  const cleanedVersion = boundedText(info.version, 40).replace(/[^a-z0-9._-]/gi, '_').replace(/^[^a-z0-9]+/i, '');
  const version = VERSION.test(cleanedVersion) ? cleanedVersion : '1';
  const platforms = Object.fromEntries(Object.entries(initialized?.sources || {}).filter(([key, value]) => LX_PLATFORM_KEYS.includes(key) && value?.type === 'music' && Array.isArray(value.actions) && value.actions.includes('musicUrl')).map(([key, value]) => [key, { name: boundedText(value.name, 40) || lxCatalog.PLATFORMS[key], qualitys: (value.qualitys || []).filter(type => ['128k', '320k', 'flac', 'flac24bit'].includes(type)) }]));
  if (!Object.keys(platforms).length) throw new Error('音乐源脚本没有声明 Zenix 可搜索的音乐平台');
  const id = `lx.${createHash('sha256').update(origin.label.toLowerCase()).digest('hex').slice(0, 24)}`;
  return { schemaVersion: 1, id, name: boundedText(info.name, 60), version, entry: 'index.js', capabilities: ['search', 'resolvePlayback', 'lyrics'], qualities: ['standard', 'high', 'lossless'], network: { apiHosts: [], mediaHosts: [], artworkHosts: [] }, settings: [{ key: 'lxCatalog', label: '搜索平台', type: 'select', options: Object.keys(platforms), default: ['tx', 'kw', 'kg', 'wy', 'mg'].find(key => platforms[key]) }], lxPlatforms: platforms };
}
function validateLxManifest(raw) {
  if (!raw || !SOURCE_ID.test(raw.id) || !raw.id.startsWith('lx.') || !VERSION.test(raw.version) || !raw.lxPlatforms || typeof raw.lxPlatforms !== 'object') throw new Error('音乐源记录无效');
  const platforms = Object.fromEntries(Object.entries(raw.lxPlatforms).filter(([key, value]) => LX_PLATFORM_KEYS.includes(key) && Array.isArray(value?.qualitys)));
  if (!Object.keys(platforms).length) throw new Error('音乐源缺少可用搜索目录');
  return { ...raw, capabilities: [...new Set([...(Array.isArray(raw.capabilities) ? raw.capabilities : []).filter(value => value !== 'resolveDownload'), 'lyrics'])], lxPlatforms: platforms };
}

function boundedText(value, max = 200) { return String(value ?? '').trim().slice(0, max); }
function samePlaybackRecording(left, right) { return !!left && !!right && left.providerId === right.providerId && left.remoteId === right.remoteId; }
function recordingCacheId(recording) { return `recording:${recording.providerId}\0${recording.remoteId}`; }
function sessionPolicyOptions(record, session) {
  return session?.officialHosts?.length
    ? { allowHttp: false, allowedHosts: session.officialHosts }
    : policyOptions(record);
}
function parseSourcePackage(text) {
  let parsed;
  try { parsed = JSON.parse(text); }
  catch {
    throw new Error('无法识别音乐源：需要 .zenixsource JSON 包或 自定义 .js 脚本');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('音乐源包必须包含 manifest 和 script');
  return parsed;
}
function matchesHost(host, pattern) { return pattern.startsWith('*.') ? host.endsWith(pattern.slice(1)) && host !== pattern.slice(2) : host === pattern; }

function validateManifest(raw) {
  if (!raw || raw.schemaVersion !== 1 || !SOURCE_ID.test(raw.id) || !VERSION.test(raw.version)) throw new Error('音乐源清单的 ID、版本或协议版本无效');
  const declared = [...new Set(Array.isArray(raw.capabilities) ? raw.capabilities : [])];
  if (declared.some(item => !CAPABILITIES.has(item))) throw new Error('音乐源能力声明无效');
  // Older packages may declare download support; playback/cache is the only media flow now.
  const capabilities = declared.filter(item => item !== 'resolveDownload');
  if (!capabilities.length || capabilities.some(item => !CAPABILITIES.has(item))) throw new Error('音乐源能力声明无效');
  const network = {};
  for (const key of ['apiHosts', 'mediaHosts', 'artworkHosts']) {
    const hosts = raw.network?.[key];
    if (!Array.isArray(hosts) || hosts.length > 30 || hosts.some(host => typeof host !== 'string' || !HOST.test(host) || host.includes('..'))) throw new Error(`音乐源 ${key} 域名声明无效`);
    network[key] = [...new Set(hosts.map(host => host.toLowerCase()))];
  }
  if (capabilities.includes('search') && !network.apiHosts.length) throw new Error('可搜索的音乐源必须声明 API 域名');
  if (capabilities.includes('resolvePlayback') && !network.mediaHosts.length) throw new Error('可播放的音乐源必须声明媒体域名');
  return {
    schemaVersion: 1, id: raw.id, name: boundedText(raw.name, 60) || raw.id,
    version: raw.version, entry: 'index.js', capabilities,
    qualities: [...new Set((Array.isArray(raw.qualities) ? raw.qualities : []).filter(value => typeof value === 'string').map(value => boundedText(value, 30)))].slice(0, 12),
    network,
    settings: (Array.isArray(raw.settings) ? raw.settings : []).filter(item => item && /^[a-z][a-z0-9_-]{0,39}$/i.test(item.key) && ['text', 'select'].includes(item.type)).slice(0, 20).map(item => ({
      key: item.key, label: boundedText(item.label, 50) || item.key, type: item.type,
      options: Array.isArray(item.options) ? item.options.map(option => boundedText(option, 80)).slice(0, 30) : [],
      default: boundedText(item.default, 200),
    })),
  };
}

class SourceManager {
  constructor(userDataPath, broadcast) {
    this.folder = path.join(userDataPath, 'sources'); this.indexFile = path.join(this.folder, 'index.json');
    this.coverFolder = path.join(userDataPath, 'source-cache', 'covers');
    this.lyricFolder = path.join(userDataPath, 'source-cache', 'lyrics');
    this.metadataCache = new (require('./runtime/metadata-cache.cjs').MetadataCache)(path.join(userDataPath, 'source-cache'));
    this.saveQueue = Promise.resolve();
    this.diagnostics = new (require("./runtime/source-diagnostics.cjs").SourceDiagnostics)(this.folder);
    this.requests = new Map();
    this.sourceHealth = new SourceHealthLedger(ROAMING_RACE_POLICY);
    this.broadcast = broadcast; this.records = []; this.runners = new Map(); this.byContents = new Map();
    this.sessions = new BoundedCache({ maxEntries: 48, ttl: 6 * 60 * 60 * 1000 });
    this.artwork = new (require('./runtime/source-artwork.cjs').SourceArtwork)({
      folder: this.coverFolder, metadataCache: this.metadataCache,
      resolve: async (id, remoteId, hint, signal) => {
        this.networkPreferences?.require('artwork');
        const record = id === 'lx.playlist:catalog' ? { kind: 'lx', networkPolicy: { allowHttp: false, hosts: null } } : this.record(id);
        const url = hint || (record.kind === 'lx' ? await lxCatalog.artwork(lxCatalog.readInfo(remoteId), signal) : (await this.call(id, 'artwork', { remoteId }, signal))?.url);
        return { url, patterns: record.kind === 'lx' ? null : record.manifest.network.artworkHosts, options: policyOptions(record) };
      },
    });
    this.catalogCache = new BoundedCache({ maxEntries: 32, maxBytes: 4 * 1024 * 1024, ttl: 60000, sizeOf: value => Buffer.byteLength(JSON.stringify(value)) }); this.catalogPending = new Map();
    this.coverHints = this.artwork.hints; this.settings = {}; this.pendingImports = new BoundedCache({ maxEntries: 6, ttl: 10 * 60 * 1000 }); this.errors = new Map();
    this.zlibActive = 0;
    this.zlibBySource = new Map();
    ipcMain.on('source:registered', event => this.byContents.get(event.sender.id)?.onRegistered?.());
    ipcMain.on('source:lx-inited', (event, data) => {
      const runner = this.byContents.get(event.sender.id);
      if (runner?.record.kind === 'lx') runner.onRegistered?.(data);
    });
    ipcMain.on('source:lx-info', event => { event.returnValue = this.byContents.get(event.sender.id)?.scriptInfo || {}; });
    ipcMain.on('source:result', (event, message) => this.byContents.get(event.sender.id)?.receive(message));
    ipcMain.handle('source:http', (event, options) => this.http(event.sender.id, options));
    ipcMain.handle('source:lx-http', (event, request) => this.lxHttp(event.sender.id, request));
    ipcMain.handle('source:lx-zlib', (event, request) => this.lxZlib(event.sender.id, request));
    ipcMain.on('source:lx-crypto', (event, request) => { event.returnValue = this.lxCrypto(event.sender.id, request); });
  }
  async load() {
    await fs.mkdir(this.folder, { recursive: true });
    await this.diagnostics.load();
    await fs.mkdir(this.coverFolder, { recursive: true });
    await fs.mkdir(this.lyricFolder, { recursive: true });
    await this.metadataCache.prune({ bestEffort: true });
    let indexRead = false;
    try {
      const text = await readBoundedFile(this.indexFile, 32 * 1024 * 1024, 'utf8'); indexRead = true;
      const decoded = await decodeProtected(text);
      const data = decoded.value;
      if (!Array.isArray(data.records) || !data.settings || typeof data.settings !== 'object' || Array.isArray(data.settings)) throw new Error('音乐源配置结构无效');
      this.records = data.records.map(record => {
        const manifest = record.kind === 'lx' ? validateLxManifest(record.manifest) : validateManifest(record.manifest);
        if (!SOURCE_ID.test(record.id) || record.id !== manifest.id) throw new Error('音乐源配置 ID 无效');
        return { ...record, manifest, networkPolicy: sourcePolicy(record.networkPolicy, { allowHttp: true, hosts: null }), enabled: record.enabled === true };
      });
      this.settings = data.settings && typeof data.settings === 'object' ? data.settings : {};
      let migrated = decoded.legacy || decoded.rotate || data.records.some(record => record.networkPolicy === undefined);
      this.records = await Promise.all(this.records.map(async (record, index) => {
        if (Number.isFinite(record.installedAt) && record.installedAt > 0) return record;
        const stat = await fs.stat(path.join(this.folder, record.id)).catch(() => null);
        migrated = true;
        return { ...record, installedAt: stat?.birthtimeMs || Date.now() + index };
      }));
      this.records.sort((left, right) => (left.manualOrder ?? Number.MAX_SAFE_INTEGER) - (right.manualOrder ?? Number.MAX_SAFE_INTEGER) || left.installedAt - right.installedAt);
      if (migrated) await this.save();
    } catch (error) {
      if (indexRead || error.code !== 'ENOENT') { this.storageError = '音乐源配置无法读取或解密，已保留原文件并停止写入'; this.records = []; this.settings = {}; }
    }
    return this.list();
  }
  list() { return this.records.map(({ id, kind, manifest, enabled, origin, sha256, installedAt, networkPolicy }) => ({ catalog: kind === 'lx' ? this.settings[id]?.lxCatalog || manifest.settings.find(field => field.key === 'lxCatalog')?.default : undefined, networkPolicy, id, kind: kind || 'zenix', manifest, enabled, origin, sha256, installedAt, status: this.errors.has(id) ? 'error' : [...this.runners.values()].some(runner => runner.record.id === id) ? 'ready' : 'idle', lastError: this.errors.get(id) || '' })); }
  async move(id, direction) {
    this.assertWritable(); const before = structuredClone(this.records), at = this.records.findIndex(record => record.id === id); if (at < 0) throw Error("音乐源不存在"); const next = Math.max(0, Math.min(this.records.length - 1, at + (direction < 0 ? -1 : 1))); [this.records[at], this.records[next]] = [this.records[next], this.records[at]]; this.records.forEach((record, index) => {record.manualOrder = index;}); try {await this.save();} catch(error) {this.records = before; throw error;} return this.list();
  }
  async save() {
    this.assertWritable();
    const task = this.saveQueue.catch(() => {}).then(async () => {
      const temp = `${this.indexFile}.${randomUUID()}.tmp`;
      const value = JSON.parse(JSON.stringify({ records: this.records, settings: this.settings }));
      try { await fs.writeFile(temp, await encodeProtected(value), 'utf8'); await fs.rename(temp, this.indexFile); }
      finally { await fs.rm(temp, { force: true }).catch(() => {}); }
      this.broadcast('sources:changed', this.list());
    }); this.saveQueue = task; return task;
  }
  assertWritable() { if (this.storageError) throw new Error(this.storageError); }
  record(id) {
    const record = this.records.find(item => item.id === id);
    if (!record || !record.enabled) throw new Error('该音乐源已停用或未安装');
    return record;
  }
  async installPackage(packageText, origin, permission) {
    this.assertWritable();
    if (Buffer.byteLength(packageText, 'utf8') > MAX_PACKAGE) throw new Error('音乐源包过大');
    if (!packageText.trimStart().startsWith('{') && (isLxScript(packageText) || /\.js(?:$|[?#])/i.test(origin.label))) return this.installLx(packageText, origin, permission);
    const sourcePackage = parseSourcePackage(packageText);
    const manifest = validateManifest(sourcePackage.manifest);
    const script = sourcePackage.script;
    if (typeof script !== 'string' || !script.includes('zenix.register') || Buffer.byteLength(script, 'utf8') > MAX_PACKAGE) throw new Error('音乐源脚本无效');
    const sha256 = createHash('sha256').update(packageText).digest('hex');
    const index = this.records.findIndex(item => item.id === manifest.id);
    const next = { id: manifest.id, manifest, enabled: true, networkPolicy: sourcePolicy(permission, this.records[index]?.networkPolicy), origin, sha256, manualOrder: this.records[index]?.manualOrder, installedAt: this.records[index]?.installedAt || Date.now() };
    const runner = new SourceRunner(this, next);
    await runner.start(script);
    runner.destroy();
    const target = path.join(this.folder, manifest.id, manifest.version);
    await fs.mkdir(target, { recursive: true });
    await fs.writeFile(path.join(target, 'manifest.json'), JSON.stringify(manifest), 'utf8');
    await fs.writeFile(path.join(target, 'index.js'), script, 'utf8');
    this.retireSource(manifest.id);
    if (index >= 0) this.records[index] = next; else this.records.push(next);
    await this.save();
    return this.list();
  }
  previewPackage(packageText, origin) {
    if (Buffer.byteLength(packageText, 'utf8') > MAX_PACKAGE) throw new Error('音乐源包过大');
    if (!packageText.trimStart().startsWith('{') && (isLxScript(packageText) || /\.js(?:$|[?#])/i.test(origin.label))) return this.previewLx(packageText, origin);
    const sourcePackage = parseSourcePackage(packageText);
    const manifest = validateManifest(sourcePackage.manifest);
    if (typeof sourcePackage.script !== 'string' || !sourcePackage.script.includes('zenix.register') || Buffer.byteLength(sourcePackage.script, 'utf8') > MAX_PACKAGE) throw new Error('音乐源脚本无效');
    const token = randomUUID();
    this.pendingImports.set(token, { packageText, origin, expiresAt: Date.now() + 10 * 60 * 1000 });
    return { token, manifest, origin, sha256: createHash('sha256').update(packageText).digest('hex'), previousVersion: this.records.find(item => item.id === manifest.id)?.manifest.version || null };
  }
  async confirmImport(token, permission) {
    const pending = this.pendingImports.get(token);
    if (!pending || Date.now() > pending.expiresAt) throw new Error('音乐源预览已过期，请重新导入');
    const installed = await this.installPackage(pending.packageText, pending.origin, permission);
    this.pendingImports.delete(token);
    return installed;
  }
  previewLx(script, origin) {
    const info = lxScriptInfo(script);
    const id = `lx.${createHash('sha256').update(origin.label.toLowerCase()).digest('hex').slice(0, 24)}`;
    const manifest = { id, name: info.name, version: info.version, capabilities: ['search', 'resolvePlayback'], qualities: [], network: { apiHosts: [], mediaHosts: [], artworkHosts: [] }, settings: [], lxPlatforms: {} };
    const token = randomUUID();
    this.pendingImports.set(token, { packageText: script, origin, expiresAt: Date.now() + 10 * 60 * 1000 });
    return { token, kind: 'lx', manifest, origin, sha256: createHash('sha256').update(script).digest('hex'), previousVersion: this.records.find(item => item.id === id)?.manifest.version || null };
  }
  async installLx(script, origin, permission) {
    const id = `lx.${createHash('sha256').update(origin.label.toLowerCase()).digest('hex').slice(0, 24)}`;
    const policy = sourcePolicy(permission, this.records.find(record => record.id === id)?.networkPolicy);
    const candidate = { kind: 'lx', id, networkPolicy: policy };
    const runner = new SourceRunner(this, candidate);
    let manifest;
    try { await runner.start(script); manifest = lxManifest(origin, script, runner.lxInfo); }
    finally { runner.destroy(); }
    const index = this.records.findIndex(item => item.id === id);
    const previousCatalog = this.settings[id]?.lxCatalog || this.records[index]?.manifest.settings.find(field => field.key === 'lxCatalog')?.default;
    const next = { kind: 'lx', id, manifest, enabled: true, networkPolicy: policy, origin, sha256: createHash('sha256').update(script).digest('hex'), manualOrder: this.records[index]?.manualOrder, installedAt: this.records[index]?.installedAt || Date.now() };
    const target = path.join(this.folder, id, manifest.version);
    await fs.mkdir(target, { recursive: true });
    await fs.writeFile(path.join(target, 'manifest.json'), JSON.stringify(manifest), 'utf8');
    await fs.writeFile(path.join(target, 'index.js'), script, 'utf8');
    this.retireSource(id);
    if (index >= 0) this.records[index] = next; else this.records.push(next);
    if (manifest.lxPlatforms[previousCatalog]) this.settings[id] = { ...this.settings[id], lxCatalog: previousCatalog };
    else if (this.settings[id]) delete this.settings[id].lxCatalog;
    await this.save();
    return this.list();
  }
  cancelImport(token) { this.pendingImports.delete(token); }
  async shareBundle() {
    this.assertWritable();
    const records = JSON.parse(JSON.stringify(this.records));
    return require('./runtime/source-share.cjs').sourceShare(records, async record => ({
      manifest: record.manifest,
      script: await readBoundedFile(path.join(this.folder, record.id, record.manifest.version, 'index.js'), MAX_PACKAGE, 'utf8'),
    }));
  }
  async importFile(filePath) {
    return this.previewPackage(await readBoundedFile(filePath, MAX_PACKAGE, 'utf8'), { kind: 'file', label: path.basename(filePath) });
  }
  async importUrl(raw) {
    const url = new URL(raw);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('请填写不含账号密码的 HTTP / HTTPS 音乐源地址');
    const response = await fetchAllowed(url.href, null, { allowHttp: url.protocol === 'http:', signal: AbortSignal.timeout(25000) });
    if (!response.ok) throw new Error('无法下载音乐源包');
    const body = (await readLimited(response, MAX_PACKAGE)).toString('utf8');
    return this.previewPackage(body, { kind: 'url', label: /\.js$/i.test(url.pathname) ? url.href : url.origin });
  }
  async setEnabled(id, enabled) {
    this.assertWritable();
    const record = this.records.find(item => item.id === id); if (!record) throw new Error('音乐源不存在');
    record.enabled = Boolean(enabled);
    this.errors.delete(id);
    if (!record.enabled) this.retireSource(id);
    await this.save(); return this.list();
  }
  async configure(id, values) {
    this.assertWritable();
    const record = this.records.find(item => item.id === id); if (!record) throw new Error('音乐源不存在');
    const next = {};
    for (const field of record.manifest.settings) {
      const value = boundedText(values?.[field.key] ?? field.default, 200);
      if (field.type === 'select' && !field.options.includes(value)) throw new Error(`${field.label} 的选项无效`);
      next[field.key] = value;
    }
    if (values?.__allowHttp !== undefined || values?.__allowedHosts !== undefined) record.networkPolicy = sourcePolicy({ allowHttp: values.__allowHttp === 'true', hosts: String(values.__allowedHosts || '').trim() ? String(values.__allowedHosts).split(/[\s,]+/).filter(Boolean) : null });
    this.settings[id] = next; this.retireSource(id);
    await this.save(); return next;
  }
  getSettings(id) {
    const record = this.records.find(item => item.id === id); if (!record) throw new Error('音乐源不存在');
    const policy = sourcePolicy(record.networkPolicy);
    return { ...Object.fromEntries(record.manifest.settings.map(field => [field.key, this.settings[id]?.[field.key] ?? field.default])), __allowHttp: String(policy.allowHttp), __allowedHosts: policy.hosts?.join(', ') || '' };
  }
  async remove(id) {
    this.assertWritable();
    const index = this.records.findIndex(item => item.id === id); if (index < 0) return this.list();
    this.retireSource(id); this.errors.delete(id); this.records.splice(index, 1);
    for (const key of this.coverHints.keys()) if (key.startsWith(`${id}:`)) this.coverHints.delete(key);
    await this.save(); await fs.rm(path.join(this.folder, id), { recursive: true, force: true }); return this.list();
  }
  retireSource(id) { for (const runner of this.runners.values()) if (runner.record.id === id) runner.destroy(); }
  close() { this.stopping = true; this.artwork.close(); for (const request of this.requests.values()) request.abort(new Error('应用正在退出')); for (const runner of this.runners.values()) runner.destroy(); }
  runner(id,stateDriven=false) {
    if (this.stopping) throw new Error('应用正在退出');
    const record = this.record(id);
    // Each active operation owns its renderer. Cancellation must never kill a
    // different search/lyric/playback request sharing the same provider.
    for (const runner of this.runners.values()) if (runner.record.id === id && Boolean(runner.stateDriven)===stateDriven && !runner.destroyed && !runner.leases && !runner.pending.size) return runner;
    for (const runner of this.runners.values()) if (!runner.leases && !runner.pending.size && !runner.starting) runner.destroy();
    if (this.runners.size >= 8) throw new Error('音乐源任务并发过多，请稍后重试');
    const key = this.runners.has(id) ? `${id}:${randomUUID()}` : id;
    const runner = new SourceRunner(this, record, key);runner.stateDriven=stateDriven;
    this.runners.set(key, runner);
    runner.startTask = fs.readFile(path.join(this.folder, id, record.manifest.version, 'index.js'), 'utf8').then(script => runner.start(script));
    return runner;
  }
  async request(sender, requestId, operation,stateDriven=false,options={}) {
    if (!requestId) return operation(undefined);
    if (!/^[a-f0-9-]{36}$/i.test(requestId) || this.requests.size >= 64) throw new Error('请求令牌无效或并发过多');
    const key = `${sender}:${requestId}`; if (this.requests.has(key)) throw new Error('请求令牌已使用');
    const controller = new AbortController();this.requests.set(key, controller);
    controller.signal.zenixStateDriven=stateDriven;
    controller.signal.zenixPriority=options.priority==='background'?'background':'foreground';
    if(controller.signal.zenixPriority==='foreground'){
      for(const [backgroundKey,background]of this.requests) {
        if(background!==controller&&background.signal.zenixPriority==='background'&&!background.signal.aborted)
          background.abort(new Error('BACKGROUND_YIELD:用户正在前台搜索或播放'));
      }
    }
    const timer=stateDriven?undefined:setTimeout(()=>controller.abort(new Error('连接超时')),25000);timer?.unref();
    try { return await operation(controller.signal); }
    finally { clearTimeout(timer);this.requests.delete(key); }
  }
  cancelRequest(sender, requestId) { this.requests.get(`${sender}:${requestId}`)?.abort(new Error('已取消')); }
  async call(id, method, payload, signal) {
    const record = this.record(id);
    if (!record.manifest.capabilities.includes(method)) throw new Error(`该源未提供 ${method}`);
    const reportStatus = method !== 'artwork' && method !== 'lyrics';
    let runner;
    let rejectCancelled;
    const cancelled = new Promise((_,reject) => { rejectCancelled = reject; });
    void cancelled.catch(()=>{});
    const cancel = () => {
      rejectCancelled(signal?.reason || new Error('音乐源请求已取消'));
      if(runner && (runner.destroyed || runner.leases <= 1 && runner.pending.size <= 1)) runner.destroy();
    };
    const wait = task => signal ? Promise.race([task,cancelled]) : task;
    signal?.throwIfAborted();signal?.addEventListener('abort', cancel, { once: true });
    try {
      runner = this.runner(id,signal?.zenixStateDriven===true);
      runner.acquire();
      await wait(runner.startTask);
      signal?.throwIfAborted();
      const result = await wait(runner.invoke(method, payload, this.settings[id] || {},signal));
      signal?.throwIfAborted();
      if (reportStatus && this.errors.delete(id)) this.broadcast('sources:changed', this.list());
      return result;
    } catch (error) {
      if (signal?.aborted) throw signal.reason || error;
      if (runner && !runner.window) runner.destroy();
      if (reportStatus) {
        this.errors.set(id, boundedText(error instanceof Error ? error.message : String(error), 180));
        this.broadcast('sources:changed', this.list());
      }
      throw error;
    } finally {
      signal?.removeEventListener('abort', cancel);
      runner?.release();
      // Keep one warm sandbox without interrupting active requests.
      for (const other of this.runners.values()) if (other !== runner && !other.starting && !other.leases && !other.pending.size) other.destroy();
    }
  }
  async http(contentsId, options) {
    const runner = this.byContents.get(contentsId); if (!runner) throw new Error('未授权的音乐源请求');
    const record = this.record(runner.record.id);
    const url = checkUrl(options?.url, record.manifest.network.apiHosts);
    const method = String(options?.method || 'GET').toUpperCase();
    if (!['GET', 'POST'].includes(method)) throw new Error('不支持的请求方法');
    const headers = {};
    for (const [key, value] of Object.entries(options?.headers || {})) {
      if (!/^[a-z0-9-]{1,40}$/i.test(key) || /^(host|cookie|set-cookie|proxy-|sec-)/i.test(key) || String(value).length > 1000) throw new Error('不支持的请求头');
      headers[key] = String(value);
    }
    const body = method === 'POST' ? String(options?.body ?? '').slice(0, 256 * 1024) : undefined;
    const { response, data } = await runner.network(async signal => {
      const response = await fetchAllowed(url, record.manifest.network.apiHosts, { method, headers, body, stateDriven:runner.stateDriven,signal:runner.stateDriven?signal:AbortSignal.any([signal, AbortSignal.timeout(10000)]) });
      return { response, data: await readLimited(response, 2 * 1024 * 1024) };
    });
    const text = data.toString('utf8');
    let result = text; try { result = JSON.parse(text); } catch {}
    if (options?.responseType === 'full') return { status: response.status, headers: Object.fromEntries(response.headers), body: result };
    if (!response.ok) throw new Error(`源接口返回 HTTP ${response.status}`);
    return result;
  }
  lxRunner(contentsId) {
    const runner = this.byContents.get(contentsId);
    if (!runner || runner.record.kind !== 'lx') throw new Error('未授权的 音乐源请求');
    return runner;
  }
  lxCrypto(contentsId, request) {
    try {
      this.lxRunner(contentsId);
      const values = request?.values || {};
      const buffer = value => {
        if (!(value instanceof Uint8Array) && !Array.isArray(value) || value.length > 1024 * 1024) throw new Error('加密数据无效或过大');
        return Buffer.from(value);
      };
      switch (request?.action) {
        case 'md5': return { value: createHash('md5').update(values.bytes != null ? buffer(values.bytes) : String(values.value || '').slice(0, 1024 * 1024)).digest('hex') };
        case 'randomBytes': return { bytes: [...randomBytes(Math.min(4096, Math.max(0, Number(values.size) || 0)))] };
        case 'aesEncrypt': {
          const cipher = createCipheriv(String(values.mode), buffer(values.key), values.iv == null ? null : buffer(values.iv));
          return { bytes: [...Buffer.concat([cipher.update(buffer(values.buffer)), cipher.final()])] };
        }
        case 'rsaEncrypt': {
          const input = buffer(values.buffer);
          const padded = Buffer.concat([Buffer.alloc(Math.max(0, 128 - input.length)), input]);
          return { bytes: [...publicEncrypt({ key: String(values.key).slice(0, 10000), padding: constants.RSA_NO_PADDING }, padded)] };
        }
        default: throw new Error('不支持的 脚本加密操作');
      }
    } catch (error) { return { error: boundedText(error instanceof Error ? error.message : String(error), 180) }; }
  }
  async lxZlib(contentsId, request) {
    if (!(request?.bytes instanceof Uint8Array) && !Array.isArray(request?.bytes) || request.bytes.length > 2 * 1024 * 1024) throw new Error('脚本压缩输入无效或过大');
    const input = Buffer.from(request.bytes);
    const operation = request?.action === 'inflate' ? zlib.inflate : request?.action === 'deflate' ? zlib.deflate : null;
    if (!operation) throw new Error('不支持的 脚本压缩操作');
    const sourceId = this.lxZlibAcquire(contentsId);
    let output;
    try { output = await promisify(operation)(input, { maxOutputLength: 4 * 1024 * 1024 }); }
    finally { this.lxZlibRelease(sourceId); }
    if (output.length > 4 * 1024 * 1024) throw new Error('脚本压缩结果过大');
    return new Uint8Array(output);
  }
  lxZlibAcquire(contentsId) {
    const sourceId = this.lxRunner(contentsId).record.id;
    if (this.zlibActive >= 2 || this.zlibBySource.has(sourceId)) throw new Error('脚本压缩并发过多');
    this.zlibBySource.set(sourceId, true);
    this.zlibActive += 1;
    return sourceId;
  }
  lxZlibRelease(sourceId) {
    if (!sourceId || !this.zlibBySource.delete(sourceId)) return;
    this.zlibActive = Math.max(0, this.zlibActive - 1);
  }
  async lxHttp(contentsId, request) {
    const runner = this.lxRunner(contentsId);
    const options = request?.options || {};
    const method = String(options.method || 'GET').toUpperCase();
    if (!['GET', 'POST'].includes(method)) throw new Error('音乐源使用了不支持的 HTTP 方法');
    const headers = {};
    for (const [key, value] of Object.entries(options.headers || {})) {
      if (!/^[a-z0-9-]{1,50}$/i.test(key) || /^(host|proxy-|sec-)/i.test(key) || String(value).length > 2000) continue;
      headers[key] = String(value);
    }
    let body;
    if (method === 'POST') {
      if (options.formData && typeof options.formData === 'object') {
        const form = new FormData();
        for (const [key, value] of Object.entries(options.formData)) form.append(key, typeof value === 'string' ? value : JSON.stringify(value));
        body = form;
      } else if (options.form && typeof options.form === 'object') {
        body = new URLSearchParams(options.form).toString();
        headers['Content-Type'] ||= 'application/x-www-form-urlencoded';
      } else if (typeof options.body === 'string') body = options.body;
      else if (options.body && typeof options.body === 'object') body = JSON.stringify(options.body);
      if (body instanceof FormData ? [...body].reduce((sum, [key, value]) => sum + key.length + String(value).length, 0) > 256 * 1024 : body?.length > 256 * 1024) throw new Error('音乐源请求内容过大');
    }
    const timeout = Math.max(1000, Math.min(15000, Number(options.timeout) || 10000));
    let response, data;
    try {
      ({ response, data } = await runner.network(async signal => {
        const response = await fetchAllowed(request?.url, null, { ...policyOptions(runner.record), method, headers, body, stateDriven:runner.stateDriven,signal:runner.stateDriven?signal:AbortSignal.any([signal, AbortSignal.timeout(timeout)]) });
        return { response, data: await readLimited(response, 4 * 1024 * 1024) };
      }));
    }
    catch (error) { runner.lastHttpError = `音乐源脚本网络请求失败：${boundedText(error instanceof Error ? error.message : String(error), 100)}`; throw error; }
    runner.lastHttpError = response.ok ? '' : `音乐源脚本服务 ${new URL(request.url).hostname} 返回 HTTP ${response.status}`;
    const contentType = response.headers.get('content-type') || '';
    const binary = /(?:image|audio|octet-stream|gzip|zip)/i.test(contentType) || options.responseType === 'arraybuffer';
    let result = binary ? [...data] : data.toString('utf8');
    if (!binary && (/json/i.test(contentType) || /^[\s]*[\[{]/.test(result))) {
      try { result = JSON.parse(result); } catch {}
    }
    return { status: response.status, headers: Object.fromEntries(response.headers), binary, body: result };
  }
  makeCoverUrl(sourceId, remoteId) {
    return `yzqxy://source-cover/${encodeURIComponent(sourceId)}/${encodeURIComponent(remoteId)}`;
  }
  async search(id, keyword, cursor = null, pageSize = 25, signal) {
    const record = this.record(id);
    const size = Math.max(1, Math.min(50, Number(pageSize) || 25));
    const platform = this.settings[id]?.lxCatalog || record.manifest.settings[0]?.default;
    const page = Math.max(1, Math.min(100, Number(cursor) || 1));
    const query = boundedText(keyword, 150);
    const catalogKey = JSON.stringify([platform, query, page, size]);
    let result;
    if (record.kind === 'lx') {
      result = this.catalogCache.get(catalogKey);
      if (!result && signal) {
        result = await lxCatalog.search(platform, query, page, size, signal);
        signal.throwIfAborted();
        if (result && Array.isArray(result.items)) this.catalogCache.set(catalogKey, result);
      }
      if (!result) {
        let pending = this.catalogPending.get(catalogKey);
        if (!pending) {
          pending = lxCatalog.search(platform, query, page, size).then(value => { this.catalogCache.set(catalogKey, value); return value; }).finally(() => this.catalogPending.delete(catalogKey));
          this.catalogPending.set(catalogKey, pending);
        }
        result = await pending;
      }
    } else result = await this.call(id, 'search', { keyword: query, cursor: cursor == null ? null : boundedText(cursor, 300), pageSize: size }, signal);
    signal?.throwIfAborted();
    if (!result || !Array.isArray(result.items)) throw new Error('音乐源搜索返回的数据格式错误');
    const seen = new Set();
    const items = result.items.slice(0, 50).map(item => {
      const remoteId = boundedText(item?.remoteId, record.kind === 'lx' ? 6000 : 200);
      const title = boundedText(item?.title, 200);
      if (!remoteId || !title || seen.has(remoteId)) return null;
      seen.add(remoteId);
      const hint = typeof item.coverUrl === 'string' ? item.coverUrl.slice(0, 1500) : '';
      const coverKey = `${id}:${remoteId}`;
      this.coverHints.delete(coverKey);
      if (hint && (record.kind === 'lx' || record.manifest.network.artworkHosts.length)) {
        try { if (record.kind === 'lx') new URL(hint); else checkUrl(hint, record.manifest.network.artworkHosts); this.coverHints.set(coverKey, hint); } catch {}
      }
      if (this.coverHints.size > 500) this.coverHints.delete(this.coverHints.keys().next().value);
      const canLoadArtwork = record.kind === 'lx' || (record.manifest.network.artworkHosts.length && (this.coverHints.has(coverKey) || record.manifest.capabilities.includes('artwork')));
      const coverUrl = canLoadArtwork ? this.makeCoverUrl(id, remoteId) : undefined;
      return { id: `source:${encodeURIComponent(id)}:${encodeURIComponent(remoteId)}`, source: 'custom', providerId: id, remoteId, path: '', audioUrl: '', title, artist: boundedText(item.artist, 150), album: boundedText(item.album, 150), duration: Math.max(0, Number(item.duration) || 0), coverUrl };
    }).filter(Boolean);
    return { items, nextCursor: result.nextCursor == null ? null : boundedText(result.nextCursor, 300) };
  }
  async cached(track, quality = 'high', cacheAsId = '') {
    const id = track?.providerId, remoteId = track?.remoteId;
    if (!id || !remoteId) throw new Error('歌曲缺少来源 ID');
    const coverUrl = id.startsWith('lx.') ? this.makeCoverUrl(id, remoteId) : track.coverUrl;
    const cacheId = typeof cacheAsId === 'string' && cacheAsId.startsWith('source:') ? cacheAsId : track.id;
    const cached = await this.audioCache?.find(cacheId, quality) || (cacheId !== track.id ? await this.audioCache?.find(track.id, quality) : null)
      || await this.audioCache?.findRecording?.(track,[quality]);
    if(cached&&Number(track.duration)>=60){
      try{await require('./runtime/audio-probe.cjs').assertFullAudioDuration(cached.path,track.duration);}
      catch(error){if(error.code!=='SHORT_AUDIO')throw error;await this.audioCache?.discardKey(cached.key).catch(()=>{});return null;}
    }
    if (cached && cacheId !== track.id) await this.audioCache?.link(cacheId, quality, cached.key);
    return cached ? { audioUrl: `yzqxy://cached-audio/${cached.key}`, actualQuality: '本地缓存', coverUrl, playbackProviderId: 'cache', playbackRecording: cached.recording } : null;
  }
  async cachedBest(track, qualities) {
    // Network quality preference must not hide a complete recording already on disk.
    // Try the preferred tier first, then reuse any completed quality before resolving again.
    const tiers = [...new Set([...(Array.isArray(qualities) ? qualities : ['high']),'lossless24','lossless','high','standard'])].filter(tier => ['lossless24', 'lossless', 'high', 'standard'].includes(tier));
    for (let index = 0; index < tiers.length; index += 1) { const result = await this.cached(track, tiers[index]); if (result) return { ...result, playbackQuality: tiers[index] }; }
    return null;
  }
  async resolve(track, quality = 'high', cacheAsId = '', skipCache = false, signal,replacement=false, preserveCache=false) {
    const id = track?.providerId, remoteId = track?.remoteId;
    if (!id || !remoteId) throw new Error('歌曲缺少来源 ID');
    const coverUrl = id.startsWith('lx.') ? this.makeCoverUrl(id, remoteId) : track.coverUrl;
    if (!skipCache) {
      const local = await this.cached(track, quality, cacheAsId);
      if (local) return local;
    }
    this.networkPreferences?.require('audio');
    // A replacement has its own recording identity. Never alias its bytes to
    // the original song: restoring the original must not return this cache.
    const cacheId = !replacement && typeof cacheAsId === 'string' && cacheAsId.startsWith('source:') ? cacheAsId : track.id;
    // A forced resolve follows a rejected cache/connection. Do not route its
    // fresh stream back into those same bytes, including aliases of the file.
    if (skipCache && !preserveCache && this.audioCache && !this.audioCache.readOnly) {
      const cached = await this.audioCache.find(cacheId, quality);
      if (cached && (!cached.recording || samePlaybackRecording(cached.recording, track))) await this.audioCache.discard(cacheId, quality);
      await this.audioCache.discard(recordingCacheId(track), quality);
    }
    const record = this.record(id);
    quality = record.kind === 'lx' && quality === 'lossless24' ? quality : record.manifest.qualities.includes(quality) ? quality : record.manifest.qualities[0] || quality;
    const started = Date.now();
    try {
    const result = record.kind === 'lx' ? await this.lxPlayback(id, remoteId, quality, signal) : await this.call(id, 'resolvePlayback', { remoteId, quality }, signal);
    if (!result || typeof result.url !== 'string') throw new Error('音乐源没有返回播放地址');
    if (result.official) { /* already validated against the official host policy in officialPlayback */ }
    else if (record.kind === 'lx') await checkLxUrl(result.url, sourcePolicy(record.networkPolicy)); else checkUrl(result.url, record.manifest.network.mediaHosts);
    signal?.throwIfAborted();
    const token = randomUUID();
    const headers = this.mediaHeaders(result.headers);
    // Official same-ID fallback serves 128k only; never label those bytes as a
    // higher requested tier or the cache would lie about its quality.
    if (result.official) quality = 'standard';
    const recording = require('./audio-cache.cjs').safeRecording({ ...track, actualQuality: result.actualQuality || quality });
      this.sessions.set(token, { id, remoteId, trackId: cacheId, quality, url: result.url, headers, recording,replacement,bypassCache:skipCache&&preserveCache, inspectionOnly:preserveCache&&!cacheAsId, expiresAt: Number(result.expiresAt) || 0, refreshes: 0, officialHosts: result.officialHosts });
    return { audioUrl: `yzqxy://stream/${token}`, actualQuality: boundedText(result.actualQuality || quality, 30), coverUrl, playbackProviderId: id, playbackRecording: recording, diagnosticAttemptId: this.diagnostics.record(id, started) };
    } catch (error) { this.diagnostics.record(id, started, error); throw error; }
  }
  async lxPlayback(id, remoteId, quality, signal) {
    const record = this.record(id);
    const rawInfo = lxCatalog.readInfo(remoteId);
    const normalizedTypes = Array.isArray(rawInfo.types) && rawInfo.types.length ? rawInfo.types : [{ type: '128k', size: '' }, { type: '320k', size: '' }, { type: 'flac', size: '' }];
    const normalizedMap = rawInfo._types && Object.keys(rawInfo._types).length
      ? rawInfo._types
      : Object.fromEntries(normalizedTypes.filter(item => item?.type).map(item => [item.type, item.hash ? { hash: item.hash } : { size: item.size || '' }]));
    const musicInfo = { ...rawInfo, songmid: String(rawInfo.songmid), types: normalizedTypes, _types: normalizedMap };
    const supported = record.manifest.lxPlatforms[musicInfo.source]?.qualitys || [];
    if (!supported.length) throw new Error(`音乐源不支持 ${musicInfo.source} 平台`);
    const order = quality === 'lossless24' ? ['flac24bit'] : quality === 'lossless' ? ['flac'] : quality === 'standard' ? ['128k'] : ['320k'];
    let lastError;
    for (const type of order.filter(item => supported.includes(item))) {
      try {
        const answer = await this.call(id, 'resolvePlayback', { source: musicInfo.source, action: 'musicUrl', info: { type, musicInfo } }, signal);
        const url = typeof answer === 'string' ? answer : answer?.url;
        if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) throw new Error('音乐源未返回可播放地址');
        return { url, actualQuality: type, headers: answer?.headers };
      } catch (error) { lastError = error; }
    }
    // Every LX script failed for this recording. The same official same-ID
    // fallback that already backs exact karaoke acquisition is tried last so a
 // dead script does not silence songs the official platform still serves.
    const official = await this.officialPlayback(musicInfo, signal);
    if (official) return official;
    throw lastError || new Error(`音乐源不支持所选 ${quality} 音质`);
  }
  async officialPlayback(musicInfo, signal) {
    if (musicInfo?.source === 'tx' && typeof musicInfo.songmid === 'string' && /^[a-z0-9]{6,24}$/i.test(musicInfo.songmid)) {
      const policy = { allowHttp: false, allowedHosts: QQ_OFFICIAL_HOSTS };
      try {
        const payload = {
          req_0: { module: 'vkey.GetVkeyServer', method: 'CgiGetVkey', param: { guid: '10000', songmid: [musicInfo.songmid], songtype: [0], uin: '0', loginflag: 1, platform: '20' } },
          comm: { uin: 0, format: 'json', ct: 24, cv: 0 },
        };
        const endpoint = new URL('https://u.y.qq.com/cgi-bin/musicu.fcg');
        endpoint.searchParams.set('data', JSON.stringify(payload));
        const apiResponse = await fetchAllowed(endpoint.href, null, { ...policy, stateDriven: true, signal, headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://y.qq.com/' } });
        if (!apiResponse.ok) throw Error(`QQ 官方取链接口返回 HTTP ${apiResponse.status}`);
        const answer = JSON.parse((await readLimited(apiResponse, 256 * 1024)).toString('utf8'));
        const data = answer?.req_0?.data, entry = data?.midurlinfo?.[0];
        if (answer?.code !== 0 || answer?.req_0?.code !== 0 || entry?.songmid !== musicInfo.songmid) throw Error('QQ 官方取链接口返回了不同录音');
        const expectedMedia = boundedText(musicInfo.strMediaMid, 64);
        if (expectedMedia && entry.mid !== expectedMedia) throw Error('QQ 官方取链接口返回了不同媒体文件');
        const filename = boundedText(entry.filename, 128), purl = boundedText(entry.purl, 4096);
        if (!filename || !/^[a-z0-9]+\.(?:m4a|mp3)$/i.test(filename) || !purl.startsWith(filename)) throw Error('QQ 官方取链接口没有返回可用音频');
        if (!Array.isArray(data.sip) || typeof data.sip[0] !== 'string') throw Error('QQ 官方取链接口缺少媒体服务器');
        const mediaBase = new URL(data.sip[0]);
        mediaBase.protocol = 'https:';
        const media = new URL(purl, mediaBase.href);
        if (media.protocol !== 'https:' || media.port || media.username || media.password || !/(?:^|\.)qq\.com$/i.test(media.hostname) || media.pathname !== `/${filename}`) throw Error('QQ 官方媒体地址未通过严格校验');
        await checkLxUrl(media.href, policy);
        signal?.throwIfAborted();
        return { url: media.href, actualQuality: '128k', headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://y.qq.com/' }, officialHosts: QQ_OFFICIAL_HOSTS, official: true };
      } catch (error) { signal?.throwIfAborted(); }
    }
    if (musicInfo?.source === 'kw' && typeof musicInfo.songmid === 'string' && /^\d{3,16}$/.test(musicInfo.songmid)) {
      const policy = { allowHttp: false, allowedHosts: KW_OFFICIAL_HOSTS };
      try {
        const endpoint = `https://antiserver.kuwo.cn/anti.s?type=convert_url&rid=MUSIC_${musicInfo.songmid}&format=mp3&response=url`;
        const apiResponse = await fetchAllowed(endpoint, null, { ...policy, stateDriven: true, signal, headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://www.kuwo.cn/' } });
        if (!apiResponse.ok) throw Error(`酷我官方取链接口返回 HTTP ${apiResponse.status}`);
        const raw = (await readLimited(apiResponse, 16 * 1024)).toString('utf8').trim();
        if (!raw || raw.length > 2048 || /\s/.test(raw)) throw Error('酷我官方取链接口没有返回可用音频');
        const media = new URL(raw);
        if (media.protocol !== 'https:' || media.port || media.username || media.password || !/(?:^|\.)kuwo\.cn$/i.test(media.hostname)) throw Error('酷我官方媒体地址未通过严格校验');
        await checkLxUrl(media.href, policy);
        signal?.throwIfAborted();
        return { url: media.href, actualQuality: '128k', headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://www.kuwo.cn/' }, officialHosts: KW_OFFICIAL_HOSTS, official: true };
      } catch (error) { signal?.throwIfAborted(); }
    }
    return null;
  }
  mediaHeaders(raw) {
    const headers = {};
    for (const [key, value] of Object.entries(raw && typeof raw === 'object' ? raw : {})) {
      if (!/^[a-z0-9-]{1,40}$/i.test(key) || /^(host|cookie|set-cookie|proxy-|sec-|range)$/i.test(key) || String(value).length > 1000) continue;
      headers[key] = String(value);
    }
    return headers;
  }
  async probe(audioUrl,signal){
    const cached=String(audioUrl).match(/^yzqxy:\/\/cached-audio\/([a-f0-9]{64})$/);
    if(cached){
      signal?.throwIfAborted();const entry=this.audioCache?.entries.get(cached[1]);if(!entry)throw Error('本地缓存不存在');
      const handle=await fs.open(this.audioCache.file(cached[1]),'r');try{const stat=await handle.stat();if(!stat.isFile()||stat.size!==entry.size)throw Error('本地缓存不完整');const bytes=Buffer.alloc(64),read=await handle.read(bytes,0,64,0);signal?.throwIfAborted();if(!require('./runtime/audio-probe.cjs').audioPrefix(bytes.subarray(0,read.bytesRead)))throw Error('本地缓存不是可识别的音频');return;}finally{await handle.close();}
    }
    const token=String(audioUrl).startsWith('yzqxy://stream/')?String(audioUrl).slice('yzqxy://stream/'.length):'',session=this.sessions.get(token);
    if(!session)throw Error('替代音频会话无效');const record=this.record(session.id);
    const response=await fetchAllowed(session.url,record.kind==='lx'?null:record.manifest.network.mediaHosts,{...sessionPolicyOptions(record,session),stateDriven:true,signal,headers:{...session.headers,Range:'bytes=0-4095'}});
    await require('./runtime/audio-probe.cjs').checkResponse(response,signal);
  }
  async stream(request, token) {
    const reportFailure = status => {
      if (request.method === 'GET' && !request.signal.aborted && /^[\da-f-]{36}$/i.test(token)) {
        this.broadcast?.('sources:stream-failed', { token, status });
      }
    };
    const rejectStream = status => { reportFailure(status); return new Response(null, { status }); };
    const session = this.sessions.get(token); if (!session) return rejectStream(404);
    // The player retains this stream token across repeats and seeks. Cache may
    // have completed since it was resolved; check disk before refreshing URLs.
    const cached = await this.audioCache?.find(session.trackId, session.quality);
    if (!session.bypassCache && cached && (!session.recording || samePlaybackRecording(cached.recording, session.recording))) return require('./runtime/media-protocol.cjs').serveFile(cached.path, request, cached.contentType);
    const isolatedId = session.recording ? recordingCacheId(session.recording) : null;
    const isolated = isolatedId ? await this.audioCache?.find(isolatedId, session.quality) : null;
    if (!session.bypassCache && isolated && samePlaybackRecording(isolated.recording, session.recording)) return require('./runtime/media-protocol.cjs').serveFile(isolated.path, request, isolated.contentType);
    this.networkPreferences?.require('audio');
    const record = this.record(session.id);
    if (!session.replacement&&session.expiresAt && Date.now() >= session.expiresAt - 15000) await this.refresh(session);
    const headers = { ...session.headers };
    if (request.headers.has('range')) headers.Range = request.headers.get('range');
    const fetchMedia = async requestHeaders => {
      const controller = new AbortController();
      const timer=undefined;
      try { return await fetchAllowed(session.url, record.kind === 'lx' ? null : record.manifest.network.mediaHosts, { ...sessionPolicyOptions(record,session), stateDriven:true,headers: requestHeaders, signal: AbortSignal.any([request.signal, controller.signal]) }); }
      finally { clearTimeout(timer); }
    };
    let response;
    try { response = await fetchMedia(headers); } catch { return rejectStream(504); }
    if (!session.replacement&&[401, 403, 410].includes(response.status) && session.refreshes < 1) {
      await response.body?.cancel().catch(() => {});
      await this.refresh(session);
      try { response = await fetchMedia({ ...session.headers, ...(headers.Range ? { Range: headers.Range } : {}) }); } catch { return rejectStream(504); }
    }
    if (/text\/html|application\/json/i.test(response.headers.get('content-type') || '')) { await response.body?.cancel().catch(() => {}); return rejectStream(502); }
    if (!response.ok && response.status !== 416) reportFailure(response.status);
    const outgoing = new Headers();
    for (const key of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
      const value = response.headers.get(key); if (value) outgoing.set(key, value);
    }
    outgoing.set('Access-Control-Allow-Origin', '*');
    if (request.method === 'HEAD') { await response.body?.cancel().catch(() => {}); return new Response(null, { status: response.status, headers: outgoing }); }
    const latestCached = cached || await this.audioCache?.find(session.trackId, session.quality);
    const activeCapture = this.audioCache?.jobs.get(this.audioCache.key(session.trackId, session.quality));
    const captureId = isolatedId && (latestCached && !samePlaybackRecording(latestCached.recording, session.recording) || activeCapture && !samePlaybackRecording(activeCapture.recording, session.recording)) ? isolatedId : session.trackId;
    const body = !session.inspectionOnly && [200, 206].includes(response.status)
      ? this.audioCache?.captureResponse(captureId, session.quality, response, signal => fetchAllowed(session.url, record.kind === 'lx' ? null : record.manifest.network.mediaHosts, { ...sessionPolicyOptions(record,session), headers: session.headers, signal }), session.recording) || response.body
      : response.body;
    return new Response(body, { status: response.status, headers: outgoing });
  }
  async refresh(session) {
    if (session.refreshes >= 1) return;
    session.refreshes += 1;
    const record = this.record(session.id);
    const result = record.kind === 'lx' ? await this.lxPlayback(session.id, session.remoteId, session.quality) : await this.call(session.id, 'resolvePlayback', { remoteId: session.remoteId, quality: session.quality });
    if (!result || typeof result.url !== 'string' || !result.url.trim()) throw new Error('音乐源没有返回播放地址');
    if (record.kind === 'lx' && result.official) {
      session.officialHosts = result.officialHosts;
      session.quality = 'standard';
    } else {
      if (record.kind === 'lx') await checkLxUrl(result.url, sourcePolicy(record.networkPolicy)); else checkUrl(result.url, record.manifest.network.mediaHosts);
      session.officialHosts = undefined;
    }
    session.url = result.url; session.headers = this.mediaHeaders(result.headers); session.expiresAt = Number(result.expiresAt) || 0;
  }
  async lyrics(track) {
    const epoch = this.metadataCache.epoch;
    if (!track?.providerId || !track?.remoteId) return null;
    const file = path.join(this.lyricFolder, `${createHash('sha256').update(`${track.providerId}:${track.remoteId}`).digest('hex')}.json`);
    const record = this.records.find(item => item.id === track.providerId) || (track.providerId === 'lx.playlist:catalog' ? { kind: 'lx', enabled: true } : null);
    try { return JSON.parse(await readBoundedFile(file, 1024 * 1024, 'utf8')); } catch {}
    this.networkPreferences?.require('lyrics');
    if (!record?.enabled || (record.kind !== 'lx' && !record.manifest.capabilities.includes('lyrics'))) {
      try { return JSON.parse(await readBoundedFile(file, 1024 * 1024, 'utf8')); } catch { return null; }
    }
    try {
      const result = record.kind === 'lx' ? await lxCatalog.lyrics(lxCatalog.readInfo(track.remoteId)) : await this.call(track.providerId, 'lyrics', { remoteId: track.remoteId });
      const lyrics = typeof result === 'string' ? { text: result.slice(0, 200000), format: 'lrc', source: 'custom' }
        : result && typeof result.text === 'string' ? { text: result.text.slice(0, 200000), translationText: typeof result.translationText === 'string' ? result.translationText.slice(0, 100000) : undefined, format: boundedText(result.format || 'lrc', 15), source: 'custom' } : null;
      if (lyrics) await this.metadataCache.write([[file, JSON.stringify(lyrics)]], epoch);
      this.metadataCache.schedule();
      return lyrics;
    } catch (error) {
      try { return JSON.parse(await readBoundedFile(file, 1024 * 1024, 'utf8')); } catch { throw error; }
    }
  }
  cover(request, id, remoteId) { return this.artwork.cover(request, id, remoteId); }
  karaokeQualityCandidates(track){
    const preferred=['lossless24','lossless','high','standard'];
    const record=this.records.find(item=>item.id===track?.providerId);
    if(!record)return ['high'];
    if(record.kind==='lx'){
      try{
        const platform=lxCatalog.readInfo(track.remoteId).source;
        const supported=record.manifest.lxPlatforms?.[platform]?.qualitys||[];
        const typeFor={lossless24:'flac24bit',lossless:'flac',high:'320k',standard:'128k'};
        const matched=preferred.filter(quality=>supported.includes(typeFor[quality]));
        if(matched.length)return matched;
      }catch{}
    }
    return [...new Set([...(record.manifest.qualities||[]),...preferred])];
  }
  karaokeSourceCandidates(track){
    const candidates=[track];
    try{
      const platform=lxCatalog.readInfo(track.remoteId).source;
      for(const record of this.records){
        if(record.id===track.providerId||!record.enabled||record.kind!=='lx'
          ||!record.manifest.capabilities.includes('resolvePlayback')
          ||!record.manifest.lxPlatforms?.[platform])continue;
        candidates.push({...track,id:`source:${encodeURIComponent(record.id)}:${encodeURIComponent(track.remoteId)}`,
          providerId:record.id});
      }
    }catch{}
    return candidates;
  }
  async prepareOfficialQqKaraoke(track,signal){
    let musicInfo;
    try{ musicInfo=lxCatalog.readInfo(track.remoteId); }catch{ return false; }
    if(musicInfo?.source!=='tx'||typeof musicInfo.songmid!=='string'||!/^[a-z0-9]{6,24}$/i.test(musicInfo.songmid))return false;
    const record=this.records.find(item=>item.id===track.providerId);
    if(!record||record.kind!=='lx')return false;
    const started=Date.now(),policy={allowHttp:false,allowedHosts:QQ_OFFICIAL_HOSTS};
    try{
      const payload={
        req_0:{
          module:'vkey.GetVkeyServer',
          method:'CgiGetVkey',
          param:{guid:'10000',songmid:[musicInfo.songmid],songtype:[0],uin:'0',loginflag:1,platform:'20'},
        },
        comm:{uin:0,format:'json',ct:24,cv:0},
      };
      const endpoint=new URL('https://u.y.qq.com/cgi-bin/musicu.fcg');
      endpoint.searchParams.set('data',JSON.stringify(payload));
      const apiResponse=await fetchAllowed(endpoint.href,null,{
        ...policy,stateDriven:true,signal,
        headers:{'User-Agent':'Mozilla/5.0',Referer:'https://y.qq.com/'},
      });
      if(!apiResponse.ok)throw Error(`QQ 官方取链接口返回 HTTP ${apiResponse.status}`);
      let answer;
      try{ answer=JSON.parse((await readLimited(apiResponse,256*1024)).toString('utf8')); }
      catch{ throw Error('QQ 官方取链接口返回无效数据'); }
      const data=answer?.req_0?.data,entry=data?.midurlinfo?.[0];
      if(answer?.code!==0||answer?.req_0?.code!==0||entry?.songmid!==musicInfo.songmid)throw Error('QQ 官方取链接口返回了不同录音');
      const expectedMedia=boundedText(musicInfo.strMediaMid,64);
      if(expectedMedia&&entry.mid!==expectedMedia)throw Error('QQ 官方取链接口返回了不同媒体文件');
      const filename=boundedText(entry.filename,128),purl=boundedText(entry.purl,4096);
      if(!filename||!/^[a-z0-9]+\.(?:m4a|mp3)$/i.test(filename)||!purl.startsWith(filename))throw Error('QQ 官方取链接口没有返回可用音频');
      if(!Array.isArray(data.sip)||typeof data.sip[0]!=='string')throw Error('QQ 官方取链接口缺少媒体服务器');
      const mediaBase=new URL(data.sip[0]);
      mediaBase.protocol='https:';
      const media=new URL(purl,mediaBase.href);
      if(media.protocol!=='https:'||media.port||media.username||media.password||!/(?:^|\.)qq\.com$/i.test(media.hostname)
        ||media.pathname!==`/${filename}`)throw Error('QQ 官方媒体地址未通过严格校验');
      await checkLxUrl(media.href,policy);
      signal.throwIfAborted();
      this.networkPreferences?.require('audio');
      const headers={'User-Agent':'Mozilla/5.0',Referer:'https://y.qq.com/'};
      const recording=require('./audio-cache.cjs').safeRecording({...track,actualQuality:'128k'});
      const session={
        id:record.id,remoteId:track.remoteId,trackId:track.id,quality:'standard',url:media.href,headers,recording,
        replacement:false,bypassCache:false,inspectionOnly:false,
        expiresAt:Date.now()+Math.max(60,Math.min(Number(data.expiration)||3600,3600))*1000,
        refreshes:0,officialHosts:QQ_OFFICIAL_HOSTS,
      };
      this.sessions.set(randomUUID(),session);
      await this.audioCache.prepare(track.id,'standard',async abort=>{
        signal.throwIfAborted();
        return fetchAllowed(media.href,null,{...policy,stateDriven:true,headers,signal:abort});
      },signal,undefined,recording);
      if(process.env.ZENIX_KARAOKE_BATCH_OUTPUT)console.log('KARAOKE_EXACT_ATTEMPT',JSON.stringify({
        providerId:'official.qq',quality:'standard',title:track.title,ok:true,remoteId:musicInfo.songmid,
      }));
      return true;
    }catch(error){
      signal.throwIfAborted();
      this.diagnostics.record(track.providerId,started,error);
      if(process.env.ZENIX_KARAOKE_BATCH_OUTPUT)console.log('KARAOKE_EXACT_ATTEMPT',JSON.stringify({
        providerId:'official.qq',quality:'standard',title:track.title,
        error:String(error instanceof Error?error.message:error).slice(0,180),
      }));
      return false;
    }
  }
  async prepareOfficialKuwoKaraoke(track,signal){
    let musicInfo;
    try{ musicInfo=lxCatalog.readInfo(track.remoteId); }catch{ return false; }
    if(musicInfo?.source!=='kw'||typeof musicInfo.songmid!=='string'||!/^\d{3,16}$/.test(musicInfo.songmid))return false;
    const record=this.records.find(item=>item.id===track.providerId);
    if(!record||record.kind!=='lx')return false;
    const started=Date.now(),policy={allowHttp:false,allowedHosts:KW_OFFICIAL_HOSTS};
    try{
      const endpoint=`https://antiserver.kuwo.cn/anti.s?type=convert_url&rid=MUSIC_${musicInfo.songmid}&format=mp3&response=url`;
      const apiResponse=await fetchAllowed(endpoint,null,{
        ...policy,stateDriven:true,signal,
        headers:{'User-Agent':'Mozilla/5.0',Referer:'https://www.kuwo.cn/'},
      });
      if(!apiResponse.ok)throw Error(`酷我官方取链接口返回 HTTP ${apiResponse.status}`);
      const raw=(await readLimited(apiResponse,16*1024)).toString('utf8').trim();
      if(!raw||raw.length>2048||/\s/.test(raw))throw Error('酷我官方取链接口没有返回可用音频');
      const media=new URL(raw);
      if(media.protocol!=='https:'||media.port||media.username||media.password||!/(?:^|\.)kuwo\.cn$/i.test(media.hostname))
        throw Error('酷我官方媒体地址未通过严格校验');
      await checkLxUrl(media.href,policy);
      signal.throwIfAborted();
      this.networkPreferences?.require('audio');
      const headers={'User-Agent':'Mozilla/5.0',Referer:'https://www.kuwo.cn/'};
      const recording=require('./audio-cache.cjs').safeRecording({...track,actualQuality:'128k'});
      const session={
        id:record.id,remoteId:track.remoteId,trackId:track.id,quality:'standard',url:media.href,headers,recording,
        replacement:false,bypassCache:false,inspectionOnly:false,expiresAt:Date.now()+3600*1000,
        refreshes:0,officialHosts:KW_OFFICIAL_HOSTS,
      };
      this.sessions.set(randomUUID(),session);
      await this.audioCache.prepare(track.id,'standard',async abort=>{
        signal.throwIfAborted();
        return fetchAllowed(media.href,null,{...policy,stateDriven:true,headers,signal:abort});
      },signal,undefined,recording);
      if(process.env.ZENIX_KARAOKE_BATCH_OUTPUT)console.log('KARAOKE_EXACT_ATTEMPT',JSON.stringify({
        providerId:'official.kw',quality:'standard',title:track.title,ok:true,remoteId:musicInfo.songmid,
      }));
      return true;
    }catch(error){
      signal.throwIfAborted();
      this.diagnostics.record(track.providerId,started,error);
      if(process.env.ZENIX_KARAOKE_BATCH_OUTPUT)console.log('KARAOKE_EXACT_ATTEMPT',JSON.stringify({
        providerId:'official.kw',quality:'standard',title:track.title,
        error:String(error instanceof Error?error.message:error).slice(0,180),
      }));
      return false;
    }
  }
  async prepareExactKaraoke(track,signal){
    signal.throwIfAborted();
    if(await this.audioCache.findRecording(track,undefined,{allowProviderAlias:true}))return;
    this.networkPreferences?.require('preload');
    let lastError;
    for(const candidate of this.karaokeSourceCandidates(track)){
      for(const quality of this.karaokeQualityCandidates(candidate)){
        signal.throwIfAborted();
        try{
          const resolved=await this.resolve(candidate,quality,'',false,signal,false,true);
          signal.throwIfAborted();const cached=await this.audioCache.find(candidate.id,quality);
          if(cached?.recording?.providerId===candidate.providerId&&cached.recording.remoteId===track.remoteId)return;
          const session=this.sessions.get(resolved.audioUrl.split('/').at(-1));
          if(!session)throw Error('无法读取当前录音的完整音频');
          const record=this.record(session.id),recording=resolved.playbackRecording;
          if(recording?.providerId!==candidate.providerId||recording.remoteId!==track.remoteId)throw Error('音源返回了不同录音，未生成参照');
          await this.audioCache.prepare(candidate.id,quality,async abort=>{
            signal.throwIfAborted();this.networkPreferences?.require('audio');
            return fetchAllowed(session.url,record.kind==='lx'?null:record.manifest.network.mediaHosts,
              {...policyOptions(record),stateDriven:true,headers:session.headers,signal:abort});
          },signal,undefined,recording);
          return;
        }catch(error){
          signal.throwIfAborted();lastError=error;
          if(process.env.ZENIX_KARAOKE_BATCH_OUTPUT)console.log('KARAOKE_EXACT_ATTEMPT',JSON.stringify({
            providerId:candidate.providerId,quality,title:candidate.title,
            error:String(error instanceof Error?error.message:error).slice(0,180),
          }));
        }
      }
    }
    if(await this.prepareOfficialQqKaraoke(track,signal))return;
    if(await this.prepareOfficialKuwoKaraoke(track,signal))return;
    throw lastError||Error('音乐源没有返回这版录音的可用音质');
  }
  async prepareOffline(track, quality, signal, progress, phase) {
    signal ||= new AbortController().signal;
    signal.throwIfAborted(); signal.zenixStateDriven = true;
    if (this.audioCache?.readOnly) throw Error(this.audioCache.cacheError);
    const cached = await this.audioCache?.find(track.id, quality);
    signal.throwIfAborted();
    if (cached) {
      try { await require('./runtime/audio-probe.cjs').assertFullAudioDuration(cached.path,track.duration); return { recording: cached.recording || null, quality }; }
      catch { await this.audioCache.discard(track.id,quality); }
    }
    const recordingAlias = await this.audioCache?.findRecording?.(track,[quality],{allowProviderAlias:true});
    signal.throwIfAborted();
    if (recordingAlias) {
      let complete = true;
      try { await require('./runtime/audio-probe.cjs').assertFullAudioDuration(recordingAlias.path,track.duration); }
      catch { complete = false; /* A known preview cannot be reused through its recording alias. */ }
      signal.throwIfAborted();
      if(complete){await this.audioCache.link(track.id,quality,recordingAlias.key);return { recording: recordingAlias.recording || null, quality };}
    }
    this.networkPreferences?.require('preload');
    const available = this.records.filter(record => record.enabled && record.manifest.capabilities.includes('resolvePlayback'));
    const ranked = (this.sourceHealth||new SourceHealthLedger(ROAMING_RACE_POLICY)).rank(available,track.providerId);
    let platform = '';
    try { platform = lxCatalog.readInfo(track.remoteId).source || ''; } catch {}
    const directCandidate = ranked.map(source => source.id === track.providerId ? track : source.kind === 'lx' && platform && source.manifest.lxPlatforms?.[platform]
      ? { ...track, id: `source:${encodeURIComponent(source.id)}:${encodeURIComponent(track.remoteId)}`, providerId: source.id }
      : null).find(Boolean);
    const raceId = randomUUID();
    const candidateRecording = (candidate, recording) => recording?.providerId === candidate.providerId
      && recording?.remoteId === candidate.remoteId;
    const candidateCacheId = candidate => `roaming-race:${raceId}:${createHash('sha256')
      .update(`${candidate.providerId}\0${candidate.remoteId}`).digest('hex').slice(0,24)}`;
    let preparedQuality = quality;
    const prepareCandidate = async (candidate, context) => {
      signal.throwIfAborted();
      const scratchId = candidateCacheId(candidate);
      let targetQuality = quality;
      try {
        phase?.('resolve', { source: candidate.providerId, cache: 'miss' });
        const resolved = await runWithDeadline(context.signal, SOURCE_PREPARE_STAGES.resolve, '音频解析', abortable =>
          this.resolve(candidate, quality, '', false, abortable));
        context.signal.throwIfAborted();
        context.noteResolved?.();
        const existingKey = resolved.audioUrl.match(/^yzqxy:\/\/cached-audio\/([a-f0-9]{64})$/)?.[1];
        const recording = resolved.playbackRecording;
        if (!candidateRecording(candidate,recording)) throw Error('音频来源返回了不同录音，不能在漫游中替换歌曲');
        if (existingKey) {
          const file = await this.audioCache.byKey(existingKey);
          if (!file) throw Error('候选缓存文件不完整');
          await require('./runtime/audio-probe.cjs').assertFullAudioDuration(file.path,track.duration);
          return { recording, cacheKey: existingKey, scratch: false, quality: resolved.playbackQuality || quality };
        }
        const session = this.sessions.get(resolved.audioUrl.split('/').at(-1));
        if (!session) throw Error('音频会话无效');
        const record = this.record(session.id);
        targetQuality = session.quality || quality;
        phase?.('download', { source: candidate.providerId, cache: 'miss' });
        await this.audioCache.prepare(scratchId, targetQuality, async abort => {
          context.signal.throwIfAborted(); this.networkPreferences?.require('preload'); this.networkPreferences?.require('audio');
          return fetchAllowed(session.url, record.kind === 'lx' ? null : record.manifest.network.mediaHosts, { ...sessionPolicyOptions(record,session), stateDriven: true, headers: session.headers, signal: abort });
        }, context.signal, (received,total)=>{
          if(received>0)context.noteProgress?.();
          progress?.(received,total);
        }, recording);
        context.signal.throwIfAborted();
        const completed = await this.audioCache.find(scratchId, targetQuality);
        if (!completed || !candidateRecording(candidate,completed.recording)) throw Error('下载后的缓存录音身份不一致');
        await require('./runtime/audio-probe.cjs').assertFullAudioDuration(completed.path,track.duration);
        context.signal.throwIfAborted();
        return { recording: completed.recording, cacheKey: completed.key, scratch: true, cacheId: scratchId, quality: targetQuality };
      } catch (error) {
        if(!context.signal.aborted&&error?.message!=='ROAMING_RACE_WINNER')
          this.sourceHealth?.failure(candidate.providerId,error?.message);
        if(this.audioCache?.discard)await this.audioCache.discard(scratchId,targetQuality).catch(()=>{});
        throw error;
      }
    };
    const commitCandidate = async (candidate,result) => {
      signal.throwIfAborted();
      if(!await this.audioCache.byKey(result.cacheKey))throw Error('候选缓存文件不完整');
      if(result.recording?.providerId!==candidate.providerId||result.recording?.remoteId!==candidate.remoteId)
        throw Error('候选缓存录音身份不一致');
      phase?.('verify', { source: candidate.providerId });
      await this.audioCache.link(track.id,result.quality,result.cacheKey);
      preparedQuality = result.quality;
      signal.throwIfAborted();
      if(this.sourceHealth)this.sourceHealth.success(candidate.providerId);
    };
    const cleanupCandidate = async result => {
      if(result?.scratch&&result.cacheId&&this.audioCache?.discard)
        await this.audioCache.discard(result.cacheId,result.quality).catch(()=>{});
    };
    await raceRoamingCandidates({
      track,
      sources: ranked,
      directCandidate,
      prepareCandidate,
      commitCandidate,
      cleanupCandidate,
      search: (source,value,abortable)=>this.search(source.id,value.title,null,50,abortable),
      progress: (next,detail)=>phase?.(next,detail),
      signal,
      policy: {
        searchDeadlineMs: SOURCE_PREPARE_STAGES.search,
        resolveDeadlineMs: SOURCE_PREPARE_STAGES.resolve,
      },
    });
    signal.throwIfAborted();
    const completed = await this.audioCache.find(track.id,preparedQuality);
    if(!completed)throw Error('候选缓存未原子关联到歌曲');
    return { recording: completed.recording || null, quality: preparedQuality };
  }
  coverBytes(id, remoteId) { return this.artwork.get(id, remoteId); }
  async choosePackage(window) {
    const result = await dialog.showOpenDialog(window, { title: '导入音乐源', properties: ['openFile'], filters: [{ name: '音乐源包或脚本', extensions: ['zenixsource', 'json', 'js'] }] });
    return result.canceled || !result.filePaths[0] ? null : this.importFile(result.filePaths[0]);
  }
  async chooseFolder(window) {
    const result = await dialog.showOpenDialog(window, { title: '选择 Zenix 源文件夹', properties: ['openDirectory'] });
    if (result.canceled || !result.filePaths[0]) return null;
    const folder = result.filePaths[0];
    const manifest = await readBoundedFile(path.join(folder, 'manifest.json'), MAX_PACKAGE, 'utf8');
    const script = await readBoundedFile(path.join(folder, 'index.js'), MAX_PACKAGE - Buffer.byteLength(manifest), 'utf8');
    return this.previewPackage(JSON.stringify({ manifest: JSON.parse(manifest), script }), { kind: 'file', label: folder });
  }
}

module.exports = { SourceManager, SOURCE_PREPARE_STAGES };
