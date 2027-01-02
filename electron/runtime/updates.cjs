const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, createPublicKey, verify } = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { fetchAllowed, readLimited, checkLxUrl } = require('./source-network.cjs');
const { fetchUpdate, updateUrl } = require('./update-network.cjs');
const config = require('../../config/distribution.json');
const { zenixBuild } = require('../../package.json');
const hosts = ['raw.githubusercontent.com', 'github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'];
const LIMIT = 512 * 1024 * 1024;
const DEFAULT_SEGMENT_BYTES = 8 * 1024 * 1024;
const DEFAULT_SEGMENT_RETRIES = 3;
const DEFAULT_RETRY_DELAY_MS = 1500;
const TRANSIENT_HTTP_CODES = new Set([429, 502, 503, 504]);
const ARTIFACT_FILE = /^(?:[a-f0-9]{64}\.exe)(?:\.part)?$/;
function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${Math.round(bytes)} B`;
}
function waitAbortable(ms, signal) {
  if (ms <= 0) { signal?.throwIfAborted(); return Promise.resolve(); }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason || new Error('aborted')); return; }
    const onAbort = () => { clearTimeout(timer); reject(signal.reason || new Error('aborted')); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    timer.unref?.();
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
function newer(version, current) {
  const parse = value => /^(\d+)\.(\d+)\.(\d+)(?:-([\w.-]+))?$/.exec(value);
  const a = parse(version), b = parse(current); if (!a || !b) return false;
  for (let i = 1; i <= 3; i++) if (+a[i] !== +b[i]) return +a[i] > +b[i];
  if (!a[4] || !b[4]) return !a[4] && !!b[4];
  const av = a[4].split('.'), bv = b[4].split('.');
  for (let i = 0; i < Math.max(av.length, bv.length); i++) {
    if (av[i] === bv[i]) continue;
    if (av[i] === undefined || bv[i] === undefined) return bv[i] === undefined;
    const an = /^\d+$/.test(av[i]), bn = /^\d+$/.test(bv[i]);
    return an && bn ? +av[i] > +bv[i] : an !== bn ? !an : av[i] > bv[i];
  } return false;
}
class Updates {
  constructor(app, options = {}) {
    this.app = app; this.directory = path.join(app.getPath('userData'), 'updates');
    this.currentBuild = Number.isSafeInteger(zenixBuild) && zenixBuild >= 1 ? zenixBuild : 0;
    this.segmentSize = Number.isSafeInteger(options.segmentSize) && options.segmentSize > 0 ? options.segmentSize : DEFAULT_SEGMENT_BYTES;
    this.maxSegmentRetries = Number.isSafeInteger(options.maxSegmentRetries) && options.maxSegmentRetries >= 0 ? options.maxSegmentRetries : DEFAULT_SEGMENT_RETRIES;
    this.retryDelayMs = Number.isSafeInteger(options.retryDelayMs) && options.retryDelayMs >= 0 ? options.retryDelayMs : DEFAULT_RETRY_DELAY_MS;
    this.pauseRequested = false;
    this.state = { status: 'idle', currentVersion: app.getVersion(), currentBuild: this.currentBuild, progress: 0, message: '尚未检查更新' };
  }
  async hasCachedFiles() {
    try {
      const files = await fs.readdir(this.directory);
      return files.some(name => ARTIFACT_FILE.test(name));
    } catch { return false; }
  }
  async pruneUpdates(keepNames = new Set(), signal) {
    let files;
    try { files = await fs.readdir(this.directory); } catch { return; }
    for (const file of files) {
      signal?.throwIfAborted();
      if (!keepNames.has(file) && ARTIFACT_FILE.test(file)) await fs.unlink(path.join(this.directory, file)).catch(() => {});
    }
  }
  async inspectCache(item, signal) {
    const target = path.join(this.directory, item.sha256 + '.exe'), partial = target + '.part';
    if (await this.matches(target, item, signal)) {
      signal?.throwIfAborted();
      return { kind: 'ready', file: target, size: item.size };
    }
    let size = 0;
    try {
      const stat = await fs.lstat(partial);
      if (stat.isFile() && stat.size > 0 && stat.size <= item.size) size = stat.size;
      else await fs.unlink(partial).catch(() => {});
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (size === item.size) {
      if (await this.matches(partial, item, signal)) {
        signal?.throwIfAborted();
        await fs.rename(partial, target);
        signal?.throwIfAborted();
        return { kind: 'ready', file: target, size: item.size };
      }
      await fs.unlink(partial).catch(() => {});
      return { kind: 'none', size: 0 };
    }
    return size > 0 ? { kind: 'partial', size } : { kind: 'none', size: 0 };
  }
  async text(url, limit = 4 * 1024 * 1024, restricted = false) {
    if (new URL(url).protocol !== 'https:') throw new Error('请使用 HTTPS 地址');
    if (!restricted) await checkLxUrl(url);
    const options = { signal: AbortSignal.timeout(25000) };
    const response = restricted ? await fetchUpdate(url, options) : await fetchAllowed(url, [...hosts, new URL(url).hostname], options);
    if (!response.ok) { await response.body?.cancel(); const error = new Error(`连接失败（HTTP ${response.status}）`); error.status = response.status; throw error; }
    return (await readLimited(response, limit)).toString('utf8');
  }
  async check(channel) {
    if (this.downloading || ['checking', 'downloading', 'installing'].includes(this.state.status)) return this.state;
    if (!['stable', 'preview'].includes(channel)) throw new Error('更新通道无效');
    this.state = { status: 'checking', channel, currentVersion: this.app.getVersion(), currentBuild: this.currentBuild, progress: 0, message: '正在检查更新' };
    this.artifact = null; this.file = null;
    try {
      const envelope = JSON.parse(await this.text(config.feeds[channel], 256 * 1024, true));
      const payload = Buffer.from(envelope.payload || '', 'base64'), signature = Buffer.from(envelope.signature || '', 'base64');
      const key = createPublicKey({ key: Buffer.from(config.publicKeySpki, 'base64'), type: 'spki', format: 'der' });
      if (envelope.format !== 'zenix-signed-release' || !verify('RSA-SHA256', payload, key, signature)) throw new Error('发布签名校验失败，已停止更新');
      const manifest = JSON.parse(payload.toString('utf8'));
      if (manifest.schemaVersion !== 1 || manifest.channel !== channel) throw new Error('更新清单格式错误');
      const item = manifest.artifacts?.windows;
      if (!item) { this.state.status = 'unpublished'; this.state.message = '当前通道尚未发布 Windows 更新'; return this.state; }
      if (!/^(\d+)\.(\d+)\.(\d+)(?:-[\w.-]+)?$/.test(item.version) || !Number.isSafeInteger(item.build) || item.build < 1) throw new Error('更新版本或构建号无效');
      const url = updateUrl(item.url);
      if (url.origin !== 'https://github.com' || url.username || url.password || !url.pathname.startsWith('/17hwliao/Zenix/releases/download/') || !url.pathname.endsWith('.exe') || !/^[a-f0-9]{64}$/.test(item.sha256) || !Number.isSafeInteger(item.size) || item.size < 1 || item.size > LIMIT) throw new Error('安装包信息无效');
      const sameVersion = item.version === this.app.getVersion();
      if (item.build <= this.currentBuild || !(newer(item.version, this.app.getVersion()) || sameVersion)) {
        await this.pruneUpdates(new Set());
        this.state.status = 'current'; this.state.hasPendingPartial = false;
        this.state.message = `已是此通道的最新版本（r${this.currentBuild}）`;
        return this.state;
      }
      this.artifact = item;
      const notes = String(manifest.notes || '').slice(0, 4000);
      const segmentCount = Math.max(1, Math.ceil(item.size / this.segmentSize));
      const targetName = item.sha256 + '.exe';
      await this.pruneUpdates(new Set([targetName, targetName + '.part']));
      const cached = await this.inspectCache(item);
      if (cached.kind === 'ready') {
        this.file = cached.file;
        this.state = {
          ...this.state, status: 'ready', version: item.version, build: item.build, notes,
          progress: 100, downloadedBytes: item.size, totalBytes: item.size, resumedBytes: item.size,
          segmentIndex: segmentCount, segmentCount, resumable: false, cached: true, hasPendingPartial: false,
          message: `已缓存校验通过的更新包（v${item.version} · r${item.build}），无需重复下载，确认后重启安装`,
        };
        return this.state;
      }
      if (cached.kind === 'partial') {
        const pct = Math.round(cached.size / item.size * 100);
        const segmentIndex = Math.min(segmentCount, Math.floor(cached.size / this.segmentSize) + 1);
        this.state = {
          ...this.state, status: 'available', version: item.version, build: item.build, notes,
          progress: pct, downloadedBytes: cached.size, totalBytes: item.size, resumedBytes: cached.size,
          segmentIndex, segmentCount, resumable: true, cached: false, hasPendingPartial: true,
          message: `发现更新 ${item.version} · r${item.build}（已缓存 ${formatBytes(cached.size)} / ${formatBytes(item.size)}，可继续下载）`,
        };
        return this.state;
      }
      this.state = {
        ...this.state, status: 'available', version: item.version, build: item.build, notes,
        progress: 0, downloadedBytes: 0, totalBytes: item.size, resumedBytes: 0,
        segmentIndex: 0, segmentCount, resumable: false, cached: false, hasPendingPartial: false,
        message: `发现更新 ${item.version} · r${item.build}`,
      };
    } catch (error) { this.state.status = error.status === 404 ? 'unpublished' : 'error'; this.state.message = error.status === 404 ? '此通道尚未发布更新清单' : error.message; }
    return this.state;
  }
  async download() {
    if (this.downloading || !this.artifact || !['available', 'paused', 'error', 'ready'].includes(this.state.status)) return this.state;
    this.downloading = true;
    this.pauseRequested = false;
    const item = this.artifact;
    const segmentCount = Math.max(1, Math.ceil(item.size / this.segmentSize));
    this.state.status = 'downloading';
    this.state.totalBytes = item.size;
    this.state.segmentCount = segmentCount;
    this.state.cached = false;
    this.state.message = '正在下载更新，音乐继续播放';
    const target = path.join(this.directory, item.sha256 + '.exe'), partial = target + '.part';
    const controller = new AbortController(); this.controller = controller;
    let timer, stalled = false;
    const progress = ms => { clearTimeout(timer); timer = setTimeout(() => { stalled = true; controller.abort(); }, ms); timer.unref?.(); };
    let reader, handle, complete = false, discardPartial = false, size = 0;
    try {
      await fs.mkdir(this.directory, { recursive: true });
      if (await this.matches(target, item, controller.signal)) {
        controller.signal.throwIfAborted();
        this.file = target;
        this.state.status = 'ready'; this.state.progress = 100;
        this.state.downloadedBytes = item.size; this.state.totalBytes = item.size;
        this.state.resumedBytes = item.size; this.state.segmentIndex = segmentCount;
        this.state.resumable = false; this.state.cached = true; this.state.hasPendingPartial = false;
        this.state.message = '已读取校验通过的更新包，确认后重启安装';
        return this.state;
      }
      try { const stat = await fs.lstat(partial); if (stat.isFile() && stat.size > 0 && stat.size <= item.size) size = stat.size; else await fs.unlink(partial); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (size === item.size) {
        if (await this.matches(partial, item, controller.signal)) {
          controller.signal.throwIfAborted();
          await fs.rename(partial, target);
          controller.signal.throwIfAborted();
          this.file = target;
          await this.pruneUpdates(new Set([path.basename(target)]), controller.signal);
          this.state.status = 'ready'; this.state.progress = 100;
          this.state.downloadedBytes = item.size; this.state.totalBytes = item.size;
          this.state.resumedBytes = item.size; this.state.segmentIndex = segmentCount;
          this.state.resumable = false; this.state.cached = true; this.state.hasPendingPartial = false;
          this.state.message = '已恢复校验通过的更新包，确认后重启安装';
          return this.state;
        }
        await fs.unlink(partial); size = 0;
      }
      const resumedBytes = size;
      this.state.resumedBytes = resumedBytes;
      this.state.downloadedBytes = size;
      this.state.progress = Math.round(size / item.size * 100);
      this.state.resumable = size > 0;
      let retriesLeft = segmentCount > 1 ? this.maxSegmentRetries : 0;
      while (size < item.size) {
        controller.signal.throwIfAborted();
        const segmentStart = size;
        const segmentEnd = Math.min(size + this.segmentSize - 1, item.size - 1);
        const bounded = segmentEnd < item.size - 1;
        const expectedEnd = bounded ? segmentEnd : item.size - 1;
        const currentSegment = Math.min(segmentCount, Math.floor(size / this.segmentSize) + 1);
        this.state.segmentIndex = currentSegment;
        this.state.message = segmentCount > 1
          ? `正在后台分片下载（第 ${currentSegment}/${segmentCount} 片 · ${formatBytes(size)} / ${formatBytes(item.size)}），音乐继续播放`
          : '正在下载更新，音乐继续播放';
        reader = null; handle = null; complete = false;
        try {
          progress(60 * 1000);
          const fetchOpts = { signal: controller.signal };
          if (bounded) { fetchOpts.rangeStart = size; fetchOpts.rangeEnd = segmentEnd; }
          else if (size > 0) { fetchOpts.rangeStart = size; }
          const response = await fetchUpdate(item.url, fetchOpts);
          if (controller.signal.aborted) { await response.body?.cancel().catch(() => {}); controller.signal.throwIfAborted(); }
          progress(90 * 1000);
          const invalid = async message => { discardPartial = true; await response.body?.cancel(); throw new Error(message); };
          if (response.status === 416) await invalid('服务器拒绝续传位置，请重新下载');
          if (!response.ok) {
            await response.body?.cancel();
            const httpErr = new Error(`下载失败（HTTP ${response.status}）`);
            if (TRANSIENT_HTTP_CODES.has(response.status)) httpErr.retryable = true;
            throw httpErr;
          }
          if (response.headers.get('content-encoding') && response.headers.get('content-encoding').toLowerCase() !== 'identity') await invalid('安装包响应内容编码无效');
          let segmentTargetSize = item.size;
          if (response.status === 200) {
            size = 0;
            this.state.downloadedBytes = 0;
            this.state.progress = 0;
            segmentTargetSize = item.size;
          } else if (response.status === 206) {
            const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('content-range') || '');
            if ((!bounded && !size) || !range || +range[1] !== size || +range[2] !== expectedEnd || +range[3] !== item.size) await invalid('安装包续传范围与发布记录不一致');
            segmentTargetSize = expectedEnd + 1;
          } else await invalid('安装包下载响应无效');
          const length = response.headers.get('content-length');
          const expectedLength = segmentTargetSize - size;
          if (length !== null && (!/^\d+$/.test(length) || Number(length) !== expectedLength)) await invalid('安装包大小与发布记录不一致');
          if (!response.body) await invalid('安装包响应没有内容');
          if (controller.signal.aborted) { await response.body?.cancel().catch(() => {}); controller.signal.throwIfAborted(); }
          reader = response.body.getReader();
          handle = await fs.open(partial, size ? 'a' : 'w');
          while (true) {
            controller.signal.throwIfAborted();
            const { done, value } = await reader.read();
            controller.signal.throwIfAborted(); // A late transport completion cannot revive a canceled task.
            if (done) { complete = true; break; }
            if (!value.length) continue;
            progress(90 * 1000);
            if (size + value.length > segmentTargetSize || size + value.length > item.size) { discardPartial = true; throw new Error('安装包超过声明大小'); }
            await handle.writeFile(value);
            size += value.length; // Advance only after this write has actually completed.
            controller.signal.throwIfAborted();
            progress(90 * 1000);
            this.state.downloadedBytes = size;
            this.state.progress = Math.round(size / item.size * 100);
            this.state.resumable = size > 0 && size < item.size;
            if (segmentCount > 1) {
              const seg = Math.min(segmentCount, Math.floor(Math.min(size, item.size - 1) / this.segmentSize) + 1);
              this.state.segmentIndex = seg;
              this.state.message = `正在后台分片下载（第 ${seg}/${segmentCount} 片 · ${formatBytes(size)} / ${formatBytes(item.size)}），音乐继续播放`;
            }
          }
          clearTimeout(timer);
          await handle.close(); handle = null;
          reader.releaseLock(); reader = null;
          controller.signal.throwIfAborted();
          if (size < segmentTargetSize) {
            const truncated = new Error('下载连接提前结束，已保留进度，可继续下载');
            truncated.retryable = true;
            throw truncated;
          }
          if (segmentCount > 1) retriesLeft = this.maxSegmentRetries;
        } catch (segError) {
          clearTimeout(timer);
          if (reader) { if (!complete) await reader.cancel().catch(() => {}); reader.releaseLock(); reader = null; }
          if (handle) { await handle.close().catch(() => {}); handle = null; }
          const canRetry = !controller.signal.aborted && !discardPartial && segmentCount > 1
            && (segError.retryable || segError.name === 'TypeError' || segError.code === 'ECONNRESET' || segError.code === 'ETIMEDOUT');
          if (canRetry) {
            if (size > segmentStart) retriesLeft = this.maxSegmentRetries;
            if (retriesLeft > 0) {
              retriesLeft--;
              const attempt = this.maxSegmentRetries - retriesLeft;
              this.state.message = `第 ${currentSegment}/${segmentCount} 片网络波动，正在自动续传（重试 ${attempt}/${this.maxSegmentRetries}）`;
              await waitAbortable(this.retryDelayMs * attempt, controller.signal);
              continue;
            }
          }
          throw segError;
        }
      }
      controller.signal.throwIfAborted();
      if (size !== item.size) throw new Error('下载连接提前结束，已保留进度，可继续下载');
      // Verify the actual closed file, including a resumed prefix, rather than
      // trusting an incremental hash of buffers that may differ from disk bytes.
      if (!await this.matches(partial, item, controller.signal)) { discardPartial = true; throw new Error('安装包校验失败，请重新下载'); }
      controller.signal.throwIfAborted();
      await fs.rename(partial, target); controller.signal.throwIfAborted(); this.file = target;
      await this.pruneUpdates(new Set([path.basename(target)]), controller.signal);
      controller.signal.throwIfAborted();
      this.state.status = 'ready'; this.state.progress = 100;
      this.state.downloadedBytes = item.size; this.state.totalBytes = item.size;
      this.state.segmentIndex = segmentCount; this.state.resumable = false; this.state.hasPendingPartial = false;
      this.state.message = '更新已就绪，确认后重启安装';
    } catch (error) {
      const kept = discardPartial ? 0 : size;
      this.state.downloadedBytes = kept;
      this.state.totalBytes = item.size;
      this.state.progress = kept > 0 ? Math.round(kept / item.size * 100) : 0;
      this.state.resumable = kept > 0 && kept < item.size;
      this.state.hasPendingPartial = kept > 0 && kept < item.size;
      if (controller.signal.aborted && this.pauseRequested) {
        this.state.status = 'paused';
        this.state.message = kept > 0
          ? `下载已暂停（已保存 ${formatBytes(kept)} / ${formatBytes(item.size)}），可随时继续续传`
          : '下载已暂停，可随时继续下载';
      } else {
        this.state.status = 'error';
        this.state.message = controller.signal.aborted ? stalled ? '下载连接持续无进展，已保留进度，可继续下载' : '下载已取消，已保留进度，可继续下载' : error.message;
      }
    } finally {
      clearTimeout(timer);
      if (reader) { if (!complete) await reader.cancel().catch(() => {}); reader.releaseLock(); }
      await handle?.close().catch(() => {});
      if (discardPartial) await fs.unlink(partial).catch(() => {});
      this.controller = null; this.downloading = false; this.pauseRequested = false;
    }
    return this.state;
  }
  async matches(file, item, signal) {
    let handle;
    try { signal?.throwIfAborted(); if ((await fs.stat(file)).size !== item.size) return false; handle = await fs.open(file, 'r'); const hash = createHash('sha256'); for await (const chunk of handle.createReadStream()) { signal?.throwIfAborted(); hash.update(chunk); } signal?.throwIfAborted(); return hash.digest('hex') === item.sha256; }
    catch (error) { signal?.throwIfAborted(); return false; } finally { await handle?.close().catch(() => {}); }
  }
  async install() {
    if (!this.app.isPackaged) throw new Error('开发模式不能覆盖安装，请使用发行版');
    if (process.platform !== 'win32' || !this.file || this.state.status !== 'ready') throw new Error('安装包尚未就绪');
    // Reserve the exact verified package before yielding to disk or Authenticode.
    this.state.status = 'installing';
    try {
      return await this.launchInstaller();
    } catch (error) {
      this.state.status = 'ready';
      throw error;
    }
  }
  async launchInstaller() {
    if (!this.artifact || !await this.matches(this.file, this.artifact)) throw new Error('安装包发生变化，请重新下载');
    // Authenticode identity is distinct from our update-manifest signature.
    // This release explicitly trusts the developer-signed manifest and its exact
    // installer hash. Once a publisher is configured, Authenticode is mandatory.
    if (config.windowsPublisher || config.windowsUpdateTrust === 'authenticode') {
      if (!config.windowsPublisher) throw new Error('当前发行配置尚未设置 Windows 代码签名发行方');
      const script = "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); $s=Get-AuthenticodeSignature -LiteralPath '" + this.file.replace(/'/g, "''") + "'; @{status=[string]$s.Status; subject=$s.SignerCertificate.Subject} | ConvertTo-Json -Compress";
      const { stdout } = await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { windowsHide: true, timeout: 15000 });
      const signing = JSON.parse(stdout.trim());
      if (signing.status !== 'Valid' || signing.subject !== config.windowsPublisher) throw new Error('Windows 安装包签名或发行方不匹配');
    } else if (config.windowsUpdateTrust !== 'signed-manifest') {
      throw new Error('当前发行配置未启用 Windows 安装校验方式');
    }
    // NSIS --updated preserves app data; interactive installation respects user choices.
    const child = spawn(this.file, ['--updated'], { detached: true, stdio: 'ignore', windowsHide: false });
    await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); }); child.unref();
    this.app.quit(); return this.state;
  }
  async invoke(args) {
    switch (args.operation) {
      case 'state':
        if (this.state.status === 'idle') this.state.hasPendingPartial = await this.hasCachedFiles();
        return this.state;
      case 'check': return this.check(args.channel || 'stable');
      case 'download': return this.download();
      case 'pause':
        if (this.downloading && !this.controller?.signal.aborted) { this.pauseRequested = true; this.controller?.abort(); }
        return this.state;
      case 'cancel':
        if (this.controller?.signal.aborted) return this.state;
        this.pauseRequested = false;
        this.controller?.abort();
        return this.state;
      case 'install': return this.install();
      case 'sourceBundle': return this.text(args.url || config.managedSourcesUrl || (() => { throw new Error('尚未配置专用源分享地址，可导入分享包文件或粘贴链接'); })());
      default: throw new Error('无效更新操作');
    }
  }
  stop() { this.controller?.abort(); }
}
module.exports = { Updates };
