const http = require('node:http');
const os = require('node:os');
const { pipeline } = require('node:stream/promises');
const { Transform } = require('node:stream');
const fsSync = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes, randomInt, randomUUID, timingSafeEqual } = require('node:crypto');
const { DesktopRemoteClient } = require('./remote-client.cjs');

const privateIp = value => {
  const parts = String(value).replace(/^::ffff:/, '').split('.').map(Number);
  return parts.length === 4 && parts.every(n => Number.isInteger(n) && n >= 0 && n <= 255) &&
    (parts[0] === 10 || (parts[0] === 192 && parts[1] === 168) || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) || parts[0] === 127);
};
const equal = (a, b) => typeof a === 'string' && typeof b === 'string' &&
  Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));

const MEDIA_EXTENSIONS = {
  image: new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']),
  video: new Set(['.mp4', '.m4v', '.webm', '.ogv']),
};
const MAX_MEDIA_TRANSFER_BYTES = 200 * 1024 * 1024;

function validMediaExtension(kind, rawExt) {
  const ext = String(rawExt || '').trim().toLowerCase();
  return MEDIA_EXTENSIONS[kind]?.has(ext) ? ext : null;
}

class RemoteControl {
  constructor(command, options = {}) {
    this.command = command;
    this.appearance = options.appearance || null;
    this.onAppearanceChanged = options.onAppearanceChanged || null;
    this.clients = new Map();
    this.collaboration = new (require('./collaboration.cjs').Collaboration)(this.clients);
    this.client = new DesktopRemoteClient({ appearance: this.appearance, onAppearanceChanged: this.onAppearanceChanged });
    this.media = new Map();
    this.uploads = new Map();
    this.mediaEpoch = 0;
    this.mediaDir = path.join(os.tmpdir(), 'zenix-collab-media');
    this.attempts = new Map();
    this.state = { title: '暂无歌曲', artist: '', playing: false, position: 0, duration: 0, volume: .75 };
  }

  async collaborate(args) {
    if (typeof args.action === 'string' && args.action.startsWith('client')) return this.client.invoke(args.action, args);
    if (args.action === 'start') return this.start();
    if (args.action === 'stop') { this.stop(); return this.status(); }
    if (args.action === 'approve') return this.approve(args.id, args.allow === true);
    if (args.action === 'hostStatus') return this.status();
    if (args.action === 'stageWallpaper') return this.stageHostWallpaper();
    if (args.action === 'applyWallpaper') return this.applyStagedWallpaper(args.mediaId);
    if (args.action === 'permissions' && !args.permissions?.sync) this.clearMedia(args.id);
    return this.transferAction(null, args);
  }

  transferAction(token, args) {
    const id = args.action === 'send' ? args.payload?.wallpaper?.mediaId : null;
    const entry = id && this.media.get(id);
    if (id && (!entry || entry.ticket || entry.client !== token)) throw Error('壁纸已失效，请重新发送');
    const ticket = this.collaboration.tickets.get(args.id);
    let result;
    try {
      result = token ? this.collaboration.remote(token, args) : this.collaboration.local(args);
    } catch (error) {
      if (entry) this.releaseMedia(id);
      throw error;
    }
    if (entry) {
      entry.client = token || args.id;
      entry.ticket = result.id;
    }
    if (ticket && ['ack', 'cancel'].includes(args.action)) {
      const mediaId = ticket.payload.wallpaper?.mediaId;
      if (mediaId && this.media.get(mediaId)?.ticket === ticket.id) this.releaseMedia(mediaId);
    }
    return result;
  }

  rememberMedia(id, entry) {
    this.media.set(id, entry);
    entry.timer = setTimeout(() => this.releaseMedia(id), 30 * 60000);
    entry.timer.unref();
  }

  releaseMedia(id) {
    const entry = this.media.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.media.delete(id);
    if (entry.temp) void fs.unlink(entry.filePath).catch(() => {});
  }

  async stageHostWallpaper() {
    if (!this.appearance?.currentMedia) throw Error('当前环境不支持读取壁纸');
    const epoch = this.mediaEpoch;
    const media = await this.appearance.currentMedia();
    if (!media) throw Error('本机尚未设置自定义壁纸，请先选择图片或视频壁纸');
    if (media.size > MAX_MEDIA_TRANSFER_BYTES) throw Error('壁纸文件超过 200 MB，无法通过局域网直接同步');
    this.pruneMedia();
    const mediaId = randomUUID();
    await fs.mkdir(this.mediaDir, { recursive: true });
    const snapshot = path.join(this.mediaDir, mediaId + media.extension);
    try {
      await fs.copyFile(media.filePath, snapshot, fsSync.constants.COPYFILE_EXCL);
      if (epoch !== this.mediaEpoch || (await fs.stat(snapshot)).size !== media.size) throw Error('共享状态或壁纸已变化');
    } catch (error) {
      await fs.unlink(snapshot).catch(() => {});
      throw error;
    }
    this.rememberMedia(mediaId, {
      filePath: snapshot,
      temp: true,
      kind: media.kind,
      name: media.name,
      extension: media.extension,
      size: media.size,
      client: null,
      createdAt: Date.now(),
    });
    return { mediaId, kind: media.kind, name: media.name, extension: media.extension, size: media.size };
  }

  async applyStagedWallpaper(mediaId) {
    if (!this.appearance?.importMedia) throw Error('当前环境不支持保存壁纸');
    const id = String(mediaId || '').trim();
    const entry = this.media.get(id);
    if (!entry) throw Error('待接收的壁纸已过期，请让发送端重新发送');
    const snapshot = await this.appearance.importMedia(entry.filePath, { name: entry.name, extension: entry.extension });
    this.onAppearanceChanged?.(snapshot);
    this.releaseMedia(id);
    return snapshot;
  }

  pruneMedia() {
    const now = Date.now();
    for (const [id, entry] of this.media) {
      if (now - entry.createdAt > 30 * 60000 || this.media.size > 12) {
        this.releaseMedia(id);
      }
    }
  }

  clearMedia(clientToken = null) {
    if (clientToken === null) this.mediaEpoch++;
    for (const [token, controllers] of this.uploads) {
      if (clientToken === null || token === clientToken) {
        for (const controller of controllers) controller.abort();
      }
    }
    for (const [id, entry] of this.media) {
      if (clientToken !== null && entry.client !== clientToken) continue;
      this.releaseMedia(id);
    }
  }

  update(state) {
    for (const key of ['title', 'artist']) if (state[key] !== undefined) this.state[key] = String(state[key]).slice(0, 300);
    if (typeof state.playing === 'boolean') this.state.playing = state.playing;
    for (const key of ['position', 'duration', 'volume']) if (Number.isFinite(state[key])) this.state[key] = state[key];
  }

  status() {
    return {
      listening: !!this.server,
      code: this.server ? this.code : undefined,
      expiresAt: this.expiresAt || 0,
      addresses: this.server
        ? Object.values(os.networkInterfaces()).flat().filter(item => item && item.family === 'IPv4' && !item.internal && privateIp(item.address)).map(item => `${item.address}:${this.port}`)
        : [],
      clients: [...this.clients.entries()].map(([id, c]) => ({ id, label: c.label, approved: c.approved })),
    };
  }

  async start() {
    if (this.server) return this.status();
    this.code = String(randomInt(100000, 1000000));
    this.expiresAt = Date.now() + 30 * 60000;
    this.clients.clear();
    this.attempts.clear();
    this.clearMedia();
    this.page = await require('./ui-appearance.cjs').remoteAppearance(await fs.readFile(path.join(__dirname, '../remote-control.html'), 'utf8'));
    const server = http.createServer((req, res) => {
      void this.request(req, res).catch(() => {
        if (!res.headersSent) res.writeHead(400);
        res.end('请求无效');
      });
    });
    this.server = server;
    server.requestTimeout = 180_000;
    server.headersTimeout = 10_000;
    server.maxConnections = 16;
    try {
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '0.0.0.0', resolve); });
      this.port = server.address().port;
      this.timer = setTimeout(() => this.stop(), 30 * 60000);
      this.timer.unref();
      return this.status();
    } catch (error) {
      this.server = null;
      server.close();
      throw error;
    }
  }

  stop() {
    clearTimeout(this.timer);
    this.server?.close();
    this.server?.closeAllConnections();
    this.server = null;
    this.clients.clear();
    this.collaboration.clear();
    this.clearMedia();
    void this.client.disconnect().catch(() => {});
    this.code = '';
    this.expiresAt = 0;
  }

  approve(id, allow) {
    const client = this.clients.get(id);
    if (!client) throw Error('配对请求已失效');
    if (allow) client.approved = true;
    else {
      this.clients.delete(id);
      this.collaboration.revoke(id);
      this.clearMedia(id);
    }
    return this.status();
  }

  async handleMediaUpload(req, res) {
    const token = String(req.headers['x-zenix-token'] || '');
    const client = this.clients.get(token);
    if (!client?.approved || client.permissions?.sync !== true) {
      res.writeHead(403);
      res.end('未授权同步壁纸');
      return;
    }
    const kind = String(req.headers['x-zenix-kind'] || '');
    const ext = validMediaExtension(kind, req.headers['x-zenix-ext']);
    if (!ext) {
      res.writeHead(400);
      res.end('壁纸格式不受支持');
      return;
    }
    let decodedName = `同步壁纸${ext}`;
    try {
      const rawName = String(req.headers['x-zenix-name'] || '');
      if (rawName) decodedName = decodeURIComponent(rawName).slice(0, 120) || decodedName;
    } catch { /* keep fallback name */ }

    this.pruneMedia();
    if (Number(req.headers['content-length']) > MAX_MEDIA_TRANSFER_BYTES) {
      res.writeHead(413);
      res.end('壁纸文件超过 200 MB');
      return;
    }
    const mediaId = randomUUID();
    const tempPath = path.join(this.mediaDir, mediaId + ext);
    const controller = new AbortController();
    const active = this.uploads.get(token) || new Set();
    this.uploads.set(token, active);
    active.add(controller);
    let total = 0;
    const limit = new Transform({
      transform(chunk, encoding, done) {
        total += chunk.length;
        if (total > MAX_MEDIA_TRANSFER_BYTES) done(Error('壁纸文件超过 200 MB'));
        else done(null, chunk);
      },
    });
    let closed;
    try {
      await fs.mkdir(this.mediaDir, { recursive: true });
      controller.signal.throwIfAborted();
      const out = fsSync.createWriteStream(tempPath, { flags: 'wx' });
      closed = new Promise(resolve => out.once('close', resolve));
      await pipeline(req, limit, out, { signal: controller.signal });
      await closed;
      if (!total || controller.signal.aborted || this.clients.get(token) !== client ||
          !client.approved || client.permissions?.sync !== true) throw Error('同步已取消');
    } catch {
      await closed;
      await fs.unlink(tempPath).catch(() => {});
      if (!res.destroyed && !res.headersSent) {
        res.writeHead(total > MAX_MEDIA_TRANSFER_BYTES ? 413 : 400);
        res.end('壁纸传输中断');
      }
      return;
    } finally {
      active.delete(controller);
      if (!active.size) this.uploads.delete(token);
    }

    this.rememberMedia(mediaId, {
      filePath: tempPath,
      temp: true,
      kind,
      name: decodedName,
      extension: ext,
      size: total,
      client: token,
      createdAt: Date.now(),
    });
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ mediaId, kind, name: decodedName, extension: ext, size: total }));
  }

  async handleMediaDownload(req, res, mediaId) {
    const token = String(req.headers['x-zenix-token'] || '');
    const client = this.clients.get(token);
    if (!client?.approved || client.permissions?.sync !== true) {
      res.writeHead(403);
      res.end('未授权同步壁纸');
      return;
    }
    const entry = this.media.get(mediaId);
    if (!entry || !entry.ticket || entry.client !== token) {
      res.writeHead(404);
      res.end('壁纸文件已失效');
      return;
    }
    const stats = await fs.stat(entry.filePath).catch(() => null);
    if (!stats?.isFile()) {
      res.writeHead(404);
      res.end('壁纸文件不存在');
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(stats.size),
    });
    const stream = fsSync.createReadStream(entry.filePath);
    stream.on('error', () => { if (!res.writableEnded) res.destroy(); });
    stream.pipe(res);
  }

  async request(req, res) {
    const host = String(req.headers.host || ''), match = host.match(/^(\d{1,3}(?:\.\d{1,3}){3}):(\d+)$/);
    if (!match || !privateIp(match[1]) || +match[2] !== this.port || !privateIp(req.socket.remoteAddress)) throw Error('仅支持局域网连接');
    if (req.headers.origin && req.headers.origin !== `http://${host}`) throw Error('来源无效');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (req.method === 'GET' && req.url === '/') {
      const nonce = randomBytes(16).toString('hex');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Security-Policy', `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'`);
      res.end(this.page.replaceAll('__NONCE__', nonce));
      return;
    }
    if (req.method === 'POST' && req.url === '/media') {
      await this.handleMediaUpload(req, res);
      return;
    }
    if (req.method === 'GET' && typeof req.url === 'string' && /^\/media\/[a-f0-9-]{16,64}$/i.test(req.url)) {
      await this.handleMediaDownload(req, res, req.url.slice(7));
      return;
    }
    if (req.method !== 'POST' || req.url !== '/api' || !String(req.headers['content-type'] || '').startsWith('application/json')) throw Error('请求无效');
    let size = 0, chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 1024 * 1024 + 8192) { res.writeHead(413); res.end(); return; }
      chunks.push(chunk);
    }
    const args = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (args.action !== 'collaboration' && size > 4096) throw Error('请求过大');
    let value;
    if (args.action === 'pair') {
      const ip = req.socket.remoteAddress, now = Date.now();
      let entry = this.attempts.get(ip);
      if (!entry || now - entry.at > 60000) entry = { at: now, count: 0 };
      entry.count++;
      if (this.attempts.size > 256) this.attempts.clear();
      this.attempts.set(ip, entry);
      if (entry.count > 5 || !equal(String(args.code), this.code) || Date.now() > this.expiresAt) throw Error('配对码错误、过期或尝试过多');
      for (const [id, c] of this.clients) if (!c.approved && now - c.at > 120000) this.clients.delete(id);
      if (this.clients.size >= 8) throw Error('请先在电脑移除多余设备');
      const token = randomBytes(24).toString('hex');
      this.clients.set(token, { at: now, label: String(args.label || '手机浏览器').slice(0, 40), approved: false });
      value = { token, approved: false };
    } else {
      const client = this.clients.get(args.token);
      if (!client) throw Error('请重新配对');
      if (args.action === 'disconnect') {
        this.clients.delete(args.token);
        this.collaboration.revoke(args.token);
        this.clearMedia(args.token);
        value = true;
      } else if (args.action === 'pairStatus') {
        value = { approved: client.approved };
      } else {
        if (!client.approved) throw Error('请在电脑确认配对');
        if (args.action === 'collaboration') value = this.transferAction(args.token, args.request || {});
        else if (args.action === 'status') value = this.state;
        else if (['play-pause', 'next', 'previous'].includes(args.action)) { this.command(args.action); value = true; }
        else if (args.action === 'seek') { const seconds = Number(args.seconds); if (!Number.isFinite(seconds) || seconds < 0 || seconds > this.state.duration) throw Error('进度无效'); this.command('seek', seconds); value = true; }
        else if (args.action === 'volume') { const volume = Number(args.volume); if (!Number.isFinite(volume) || volume < 0 || volume > 1) throw Error('音量无效'); this.command('volume', volume); value = true; }
        else throw Error('未知遥控操作');
      }
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(value));
  }
}
module.exports = { RemoteControl, privateIp };
