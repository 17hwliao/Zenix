const { dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
const VIDEO_EXTENSIONS = new Set(['.mp4', '.m4v', '.webm', '.ogv']);
const MAX_MEDIA_BYTES = 500 * 1024 * 1024;
const TRAY_BG_FITS = new Set(['cover', 'contain', 'fill']);
const DEFAULT_TRAY_BG_CONFIG = { fit: 'cover', zoom: 1, x: 50, y: 50, opacity: 0.78 };

function clampNumber(value, min, max, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

function normalizeTrayBackgroundConfig(input = {}, base = DEFAULT_TRAY_BG_CONFIG) {
  const source = input && typeof input === 'object' ? input : {};
  const fallback = base && typeof base === 'object' ? base : DEFAULT_TRAY_BG_CONFIG;
  const fit = TRAY_BG_FITS.has(source.fit) ? source.fit : (TRAY_BG_FITS.has(fallback.fit) ? fallback.fit : 'cover');
  return {
    fit,
    zoom: Math.round(clampNumber(source.zoom, 0.5, 2.5, fallback.zoom ?? 1) * 100) / 100,
    x: Math.round(clampNumber(source.x, 0, 100, fallback.x ?? 50)),
    y: Math.round(clampNumber(source.y, 0, 100, fallback.y ?? 50)),
    opacity: Math.round(clampNumber(source.opacity, 0.2, 1, fallback.opacity ?? 0.78) * 100) / 100,
  };
}

function validTrayFile(name) {
  return typeof name === 'string' && /^tray-background-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.[a-z0-9]+$/i.test(name)
    && Boolean(mediaKind(path.extname(name).toLowerCase()));
}

function mediaKind(extension) {
  if (IMAGE_EXTENSIONS.has(extension)) return 'image';
  if (VIDEO_EXTENSIONS.has(extension)) return 'video';
  return null;
}

class AppearanceStore {
  constructor(userDataPath) {
    this.folder = path.join(userDataPath, 'appearance');
    this.settingsPath = path.join(this.folder, 'settings.json');
    this.settings = { completed: false, background: null, trayBackground: null };
  }

  async load() {
    try {
      const saved = JSON.parse(await fs.readFile(this.settingsPath, 'utf8'));
      this.settings = {
        completed: Boolean(saved.completed),
        background: typeof saved.background?.fileName === 'string' && !/^tray-background-/i.test(path.basename(saved.background.fileName)) && mediaKind(path.extname(saved.background.fileName).toLowerCase())
          ? { fileName: path.basename(saved.background.fileName), name: String(saved.background.name || '自定义背景').slice(0, 120) }
          : null,
        trayBackground: validTrayFile(saved.trayBackground?.fileName)
          ? {
            fileName: path.basename(saved.trayBackground.fileName),
            name: String(saved.trayBackground.name || '托盘背景').slice(0, 120),
            ...normalizeTrayBackgroundConfig(saved.trayBackground),
          }
          : null,
      };
    } catch { /* A missing or damaged settings file starts the optional introduction again. */ }
    return this.snapshot();
  }

  async snapshot() {
    const { completed, background } = this.settings;
    if (!background) return { completed, background: null };
    try {
      const file = path.join(this.folder, background.fileName);
      const stats = await fs.stat(file);
      if (!stats.isFile()) return { completed, background: null };
      return {
        completed,
        background: {
          kind: mediaKind(path.extname(file).toLowerCase()),
          name: background.name,
          url: `yzqxy://background/${encodeURIComponent(background.fileName)}?v=${Math.round(stats.mtimeMs)}`,
        },
      };
    } catch { return { completed, background: null }; }
  }

  backgroundPath(requestedName) {
    const name = this.settings.background?.fileName;
    return name && requestedName === name ? path.join(this.folder, name) : null;
  }

  trayBackgroundPath(requestedName) {
    const name = this.settings.trayBackground?.fileName;
    return validTrayFile(name) && requestedName === name ? path.join(this.folder, name) : null;
  }

  async traySnapshot() {
    const bg = this.settings.trayBackground;
    if (!validTrayFile(bg?.fileName)) return null;
    try {
      const file = path.join(this.folder, bg.fileName);
      const stats = await fs.stat(file);
      if (!stats.isFile() || stats.size <= 0) return null;
      const kind = mediaKind(path.extname(file).toLowerCase());
      if (!kind) return null;
      return {
        kind,
        name: bg.name,
        url: `yzqxy://tray-background/${encodeURIComponent(bg.fileName)}?v=${Math.round(stats.mtimeMs)}`,
        ...normalizeTrayBackgroundConfig(bg),
      };
    } catch {
      return null;
    }
  }

  async chooseTrayBackground(window) {
    const result = await dialog.showOpenDialog(window, {
      title: '选择托盘歌曲条背景图片或视频',
      properties: ['openFile'],
      filters: [
        { name: '图片和视频', extensions: [...IMAGE_EXTENSIONS, ...VIDEO_EXTENSIONS].map(value => value.slice(1)) },
        { name: '图片', extensions: [...IMAGE_EXTENSIONS].map(value => value.slice(1)) },
        { name: '视频', extensions: [...VIDEO_EXTENSIONS].map(value => value.slice(1)) },
      ],
    });
    if (window?.isDestroyed?.() || result.canceled || !result.filePaths[0]) return null;
    return this.importTrayMedia(result.filePaths[0], { name: path.basename(result.filePaths[0]) });
  }

  async importTrayMedia(sourcePath, { name } = {}) {
    const extension = path.extname(sourcePath).toLowerCase();
    if (!mediaKind(extension)) throw new Error('请选择 JPG、PNG、WebP、GIF、MP4、M4V、WebM 或 OGV 文件');
    const stats = await fs.stat(sourcePath);
    if (!stats.isFile() || stats.size <= 0) throw new Error('所选文件无法读取');
    if (stats.size > MAX_MEDIA_BYTES) throw new Error('背景文件不能超过 500 MB');
    await fs.mkdir(this.folder, { recursive: true });
    const fileName = `tray-background-${randomUUID()}${extension}`;
    const safeName = String(name || path.basename(sourcePath) || `托盘背景${extension}`)
      .replace(/[\\/:*?"<>|\r\n]+/g, '_').slice(0, 120) || `托盘背景${extension}`;
    const target = path.join(this.folder, fileName);
    try {
      await fs.copyFile(sourcePath, target);
      await this.save(settings => ({
        trayBackground: { fileName, name: safeName, ...normalizeTrayBackgroundConfig(settings.trayBackground) },
      }));
    } catch (error) {
      await fs.unlink(target).catch(() => {});
      throw error;
    }
    return this.traySnapshot();
  }

  async updateTrayBackgroundConfig(patch) {
    await this.save(({ trayBackground }) => trayBackground && ({
      trayBackground: { ...trayBackground, ...normalizeTrayBackgroundConfig(patch, trayBackground) },
    }));
    return this.traySnapshot();
  }

  async clearTrayBackground() {
    await this.save({ trayBackground: null });
    return null;
  }

  async currentMedia() {
    const background = this.settings.background;
    if (!background?.fileName) return null;
    const filePath = path.join(this.folder, background.fileName);
    const extension = path.extname(background.fileName).toLowerCase();
    const kind = mediaKind(extension);
    if (!kind) return null;
    try {
      const stats = await fs.stat(filePath);
      if (!stats.isFile() || stats.size <= 0) return null;
      return { kind, name: background.name, extension, filePath, size: stats.size };
    } catch {
      return null;
    }
  }

  async importMedia(sourcePath, { name, extension }) {
    const ext = String(extension || '').toLowerCase();
    if (!mediaKind(ext)) throw new Error('壁纸格式不受支持，仅支持 JPG、PNG、WebP、GIF、MP4、M4V、WebM 或 OGV');
    const stats = await fs.stat(sourcePath);
    if (!stats.isFile() || stats.size <= 0) throw new Error('接收到的壁纸文件无效');
    if (stats.size > MAX_MEDIA_BYTES) throw new Error('壁纸文件不能超过 500 MB');
    await fs.mkdir(this.folder, { recursive: true });
    const fileName = `background-${randomUUID()}${ext}`;
    await fs.copyFile(sourcePath, path.join(this.folder, fileName));
    const safeName = String(name || `同步壁纸${ext}`).replace(/[\\/:*?"<>|\r\n]+/g, '_').slice(0, 120) || `同步壁纸${ext}`;
    const state = await this.save({ completed: true, background: { fileName, name: safeName } });
    return state;
  }

  async save(patch, backup = false) {
    if (!backup && this.backupBarrier) await this.backupBarrier;
    // Merge only the changed fields at commit time, even across simultaneous wallpaper and tray edits.
    const commit = async () => {
      const change = typeof patch === 'function' ? patch(this.settings) : patch;
      if (!change) return this.snapshot();
      const next = { ...this.settings, ...change };
      if (backup) next.trayBackground = this.settings.trayBackground;
      const oldTray = this.settings.trayBackground?.fileName;
      const oldMain = this.settings.background?.fileName;
      await fs.mkdir(this.folder, { recursive: true });
      const temporary = path.join(this.folder, 'settings-' + randomUUID() + '.tmp');
      try {
        await fs.writeFile(temporary, JSON.stringify(next), 'utf8');
        await fs.rename(temporary, this.settingsPath);
      } catch (error) {
        await fs.unlink(temporary).catch(() => {});
        throw error;
      }
      this.settings = next;
      if (validTrayFile(oldTray) && oldTray !== next.trayBackground?.fileName) {
        await fs.unlink(path.join(this.folder, oldTray)).catch(() => {});
      }
      if (!backup && oldMain && oldMain !== next.background?.fileName && !/^tray-background-/i.test(oldMain)) {
        await fs.unlink(path.join(this.folder, oldMain)).catch(() => {});
      }
      return this.snapshot();
    };
    const pending = (this.pendingSave || Promise.resolve()).then(commit);
    this.pendingSave = pending.catch(() => {});
    return pending;
  }

  async choose(window) {
    const result = await dialog.showOpenDialog(window, {
      title: '选择 Zenix 背景图片或视频',
      properties: ['openFile'],
      filters: [
        { name: '图片和视频', extensions: [...IMAGE_EXTENSIONS, ...VIDEO_EXTENSIONS].map(value => value.slice(1)) },
        { name: '图片', extensions: [...IMAGE_EXTENSIONS].map(value => value.slice(1)) },
        { name: '视频', extensions: [...VIDEO_EXTENSIONS].map(value => value.slice(1)) },
      ],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const source = result.filePaths[0];
    const extension = path.extname(source).toLowerCase();
    if (!mediaKind(extension)) throw new Error('请选择 JPG、PNG、WebP、GIF、MP4、M4V、WebM 或 OGV 文件');
    const stats = await fs.stat(source);
    if (!stats.isFile() || stats.size <= 0) throw new Error('所选文件无法读取');
    if (stats.size > MAX_MEDIA_BYTES) throw new Error('背景文件不能超过 500 MB');
    await fs.mkdir(this.folder, { recursive: true });
    const fileName = `background-${randomUUID()}${extension}`;
    await fs.copyFile(source, path.join(this.folder, fileName));
    const state = await this.save({ completed: true, background: { fileName, name: path.basename(source) } });
    return state;
  }

  async complete() {
    return this.save({ completed: true });
  }

  async clear() {
    const state = await this.save({ completed: true, background: null });
    return state;
  }
}

module.exports = { AppearanceStore, DEFAULT_TRAY_BG_CONFIG, normalizeTrayBackgroundConfig };
