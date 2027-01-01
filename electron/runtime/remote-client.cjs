const http = require('node:http');
const os = require('node:os');
const fsSync = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const MAX_MEDIA_BYTES = 200 * 1024 * 1024;

function normalizeAddress(raw) {
  const value = String(raw || '').trim().replace(/^http:\/\//i, '').replace(/\/.*$/, '');
  if (!/^[0-9.]+:[0-9]{1,5}$/.test(value)) throw Error('请填写对方设备显示的局域网 IP:端口');
  const [host, portText] = value.split(':');
  const octets = host.split('.');
  if (octets.length !== 4) throw Error('对方设备地址无效');
  const ip = octets.map(part => {
    if (!/^(?:0|[1-9][0-9]{0,2})$/.test(part)) throw Error('对方设备地址无效');
    const n = Number(part);
    if (n > 255) throw Error('对方设备地址无效');
    return n;
  });
  const port = Number(portText);
  const isPrivate = ip[0] === 10 || (ip[0] === 192 && ip[1] === 168) || (ip[0] === 172 && ip[1] >= 16 && ip[1] <= 31);
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !isPrivate) {
    throw Error('只能连接同一局域网中的设备地址');
  }
  return { host, port, address: `${host}:${port}`, base: `http://${host}:${port}` };
}

function postJson(target, body) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body), 'utf8');
    const req = http.request({
      hostname: target.host,
      port: target.port,
      path: '/api',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': data.length,
        'Origin': target.base,
        'Accept': 'application/json',
      },
      timeout: 3500,
    }, res => {
      const chunks = [];
      let total = 0;
      res.on('data', chunk => {
        total += chunk.length;
        if (total > 4 * 1024 * 1024) {
          req.destroy(Error('对方响应过大'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        if (res.statusCode !== 200) {
          reject(Error(res.statusCode >= 300 && res.statusCode < 400
            ? '对方地址发生跳转，已拒绝连接'
            : '对方未接受请求，请检查配对码、确认状态或重新配对'));
          return;
        }
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          reject(Error('对方返回了无效数据'));
        }
      });
    });
    req.on('timeout', () => req.destroy(Object.assign(Error('连接超时，请确认两端在同一局域网且对方已开启连接'), { code: 'ETIMEDOUT' })));
    req.on('error', err => reject(err instanceof Error ? err : Error(String(err))));
    req.write(data);
    req.end();
  });
}

function uploadMediaStream(target, token, media) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: target.host,
      port: target.port,
      path: '/media',
      method: 'POST',
      headers: {
        'Origin': target.base,
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(media.size),
        'X-Zenix-Token': token,
        'X-Zenix-Kind': media.kind,
        'X-Zenix-Ext': media.extension,
        'X-Zenix-Name': encodeURIComponent(media.name),
      },
      timeout: 120_000,
    }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        if (res.statusCode !== 200) {
          reject(Error('上传壁纸失败，请确认对方已开启「选择同步」权限'));
          return;
        }
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          reject(Error('对方返回的壁纸上传响应无效'));
        }
      });
    });
    req.on('timeout', () => req.destroy(Error('上传壁纸超时')));
    req.on('error', err => reject(err instanceof Error ? err : Error(String(err))));
    const stream = fsSync.createReadStream(media.filePath);
    stream.on('error', err => req.destroy(err));
    stream.pipe(req);
  });
}

function downloadMediaStream(target, token, mediaId, destPath) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: target.host,
      port: target.port,
      path: `/media/${encodeURIComponent(mediaId)}`,
      method: 'GET',
      headers: {
        'Origin': target.base,
        'X-Zenix-Token': token,
      },
      timeout: 120_000,
    }, res => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(Error('下载壁纸失败，文件可能已过期或权限已关闭'));
        return;
      }
      const out = fsSync.createWriteStream(destPath);
      let total = 0;
      res.on('data', chunk => {
        total += chunk.length;
        if (total > MAX_MEDIA_BYTES) {
          res.destroy(Error('壁纸文件超过 200 MB'));
          out.destroy();
        }
      });
      res.on('error', err => { out.destroy(); reject(err); });
      out.on('error', reject);
      out.on('finish', () => resolve(total));
      res.pipe(out);
    });
    req.on('timeout', () => req.destroy(Error('下载壁纸超时')));
    req.on('error', err => reject(err instanceof Error ? err : Error(String(err))));
    req.end();
  });
}

class DesktopRemoteClient {
  constructor(options = {}) {
    this.appearance = options.appearance || null;
    this.onAppearanceChanged = options.onAppearanceChanged || null;
    this.target = null;
    this.token = '';
    this.connectionId = '';
    this.approved = false;
    this.pairedAt = 0;
  }

  async request(action, extra = null) {
    if (!this.target || !this.token) throw Error('尚未连接其他设备');
    const payload = { action, token: this.token, ...(extra || {}) };
    const result = await postJson(this.target, payload);
    return result && typeof result === 'object' ? result : {};
  }

  async disconnect() {
    const prevTarget = this.target;
    const prevToken = this.token;
    this.target = null;
    this.token = '';
    this.connectionId = '';
    this.approved = false;
    this.pairedAt = 0;
    if (prevTarget && prevToken) {
      await postJson(prevTarget, { action: 'disconnect', token: prevToken }).catch(() => {});
    }
    return { phase: 'idle' };
  }

  async connect(rawAddress, rawCode) {
    const target = normalizeAddress(rawAddress);
    const code = String(rawCode || '').trim();
    if (!/^\d{6}$/.test(code)) throw Error('请输入对方显示的六位配对码');
    await this.disconnect();
    const hostLabel = `Zenix 桌面 (${os.hostname().slice(0, 18)})`;
    const pair = await postJson(target, { action: 'pair', code, label: hostLabel });
    const nextToken = typeof pair?.token === 'string' ? pair.token : '';
    if (!/^[a-f0-9]{48}$/.test(nextToken)) throw Error('对方未返回有效配对凭证');
    this.target = target;
    this.token = nextToken;
    this.connectionId = randomUUID();
    this.approved = pair?.approved === true;
    this.pairedAt = Date.now();
    return {
      phase: this.approved ? 'connected' : 'waiting',
      address: target.address,
      connectionId: this.connectionId,
    };
  }

  async ensureApproved() {
    if (!this.token || !this.target) return { phase: 'idle' };
    if (!this.approved) {
      if (Date.now() - this.pairedAt > 120_000) {
        await this.disconnect();
        throw Error('等待对方确认已超时，请重新配对');
      }
      const status = await this.request('pairStatus');
      this.approved = status.approved === true;
      if (!this.approved) {
        return { phase: 'waiting', address: this.target.address, connectionId: this.connectionId };
      }
    }
    return { phase: 'connected', address: this.target.address, connectionId: this.connectionId };
  }

  async uploadWallpaper() {
    const state = await this.ensureApproved();
    if (state.phase !== 'connected') throw Error('请先等待对方确认配对');
    if (!this.appearance?.currentMedia) throw Error('当前环境不支持读取壁纸');
    const media = await this.appearance.currentMedia();
    if (!media) throw Error('本机尚未设置自定义壁纸，请先选择图片或视频壁纸');
    if (media.size > MAX_MEDIA_BYTES) throw Error('壁纸文件超过 200 MB，无法通过局域网直接同步');
    return uploadMediaStream(this.target, this.token, media);
  }

  async downloadWallpaper(args) {
    const state = await this.ensureApproved();
    if (state.phase !== 'connected') throw Error('请先等待对方确认配对');
    if (!this.appearance?.importMedia) throw Error('当前环境不支持保存壁纸');
    const mediaId = String(args.mediaId || '').trim();
    const ext = String(args.extension || '').toLowerCase();
    const name = String(args.name || `同步壁纸${ext}`).slice(0, 120);
    if (!/^[a-f0-9-]{16,64}$/i.test(mediaId)) throw Error('壁纸标识无效');
    const tempDir = path.join(os.tmpdir(), 'zenix-collab-media');
    await fs.mkdir(tempDir, { recursive: true });
    const tempPath = path.join(tempDir, `recv-${randomUUID()}${ext}`);
    try {
      await downloadMediaStream(this.target, this.token, mediaId, tempPath);
      const snapshot = await this.appearance.importMedia(tempPath, { name, extension: ext });
      this.onAppearanceChanged?.(snapshot);
      return snapshot;
    } finally {
      void fs.unlink(tempPath).catch(() => {});
    }
  }

  async invoke(action, args = {}) {
    if (action === 'clientDisconnect') return this.disconnect();
    if (action === 'clientConnect') {
      try { return await this.connect(args.address, args.code); }
      catch (error) {
        if (args.probe && ['ECONNREFUSED','ECONNRESET','ETIMEDOUT','EHOSTUNREACH','ENETUNREACH','EPIPE'].includes(error.code))
          return { failure: 'network', message: error.message };
        throw error;
      }
    }
    if (action === 'clientStatus') return this.ensureApproved();
    if (action === 'clientUploadWallpaper') return this.uploadWallpaper();
    if (action === 'clientDownloadWallpaper') return this.downloadWallpaper(args);
    if (args.connectionId && args.connectionId !== this.connectionId) throw Error('连接已变化，请刷新');
    const state = await this.ensureApproved();
    if (state.phase !== 'connected') {
      if (action === 'clientState') return state;
      throw Error('请先完成配对');
    }
    const mappedAction = action.startsWith('client')
      ? action.slice(6, 7).toLowerCase() + action.slice(7)
      : action;
    const requestPayload = { ...args, action: mappedAction };
    delete requestPayload.operation;
    delete requestPayload.connectionId;
    const result = await this.request('collaboration', { request: requestPayload });
    if (state.connectionId !== this.connectionId) throw Error('连接已变化，请刷新');
    return action === 'clientState' ? { ...result, connectionId: state.connectionId } : result;
  }
}

module.exports = { DesktopRemoteClient, normalizeAddress };
