export type CustomFontMeta = { name: string; size: number; updatedAt: number };
type StoredFont = CustomFontMeta & { buffer: ArrayBuffer };

export const CUSTOM_FONT_FAMILY = 'ZenixCustomFont';
export const MAX_CUSTOM_FONT_BYTES = 30 * 1024 * 1024;
export const customFontEvent = 'zenix:custom-font-changed';
const database = 'zenix.custom-fonts.v1';
const metaKey = 'zenix.custom-font.meta.v1';
const extensions = /\.(ttf|otf|woff2|ttc)$/i;
let active: FontFace | undefined;
let revision = 0;
export function customFontLoaded() { return !!active; }

function valid(meta: CustomFontMeta) {
  return typeof meta?.name === 'string' && extensions.test(meta.name)
    && Number.isSafeInteger(meta.size) && meta.size > 0 && meta.size <= MAX_CUSTOM_FONT_BYTES
    && Number.isFinite(meta.updatedAt);
}

export function readCustomFontMeta(): CustomFontMeta | null {
  try {
    const meta = JSON.parse(localStorage.getItem(metaKey) || 'null');
    return valid(meta) ? meta : null;
  } catch {
    return null;
  }
}

// Resolve writes on commit, not request success: quota errors can still abort a transaction.
async function storedFont(action: 'read' | 'write' | 'clear', value?: StoredFont) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open(database, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('fonts');
    open.onerror = () => reject(open.error);
    open.onblocked = () => {
      open.onsuccess = () => open.result.close();
      reject(new Error('字体库正在使用中'));
    };
    open.onsuccess = () => resolve(open.result);
  });
  try {
    return await new Promise<StoredFont | undefined>((resolve, reject) => {
      const tx = db.transaction('fonts', action === 'read' ? 'readonly' : 'readwrite');
      const store = tx.objectStore('fonts');
      const read = action === 'read' ? store.get('current') : undefined;
      if (action === 'write') store.put(value, 'current');
      if (action === 'clear') store.delete('current');
      tx.oncomplete = () => resolve(read?.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

async function decode(buffer: ArrayBuffer) {
  try {
    return await new FontFace(CUSTOM_FONT_FAMILY, buffer).load();
  } catch {
    throw new Error('无法读取此字体，文件可能损坏或当前设备不支持该格式。');
  }
}

function publish(meta: CustomFontMeta | null, face?: FontFace) {
  if (active) document.fonts.delete(active);
  if (face) document.fonts.add(face);
  active = face;
  try {
    if (meta) localStorage.setItem(metaKey, JSON.stringify(meta));
    else localStorage.removeItem(metaKey);
  } catch {
    // Metadata is only a cache. The file and its name are stored together in IndexedDB.
  }
  window.dispatchEvent(new CustomEvent(customFontEvent, { detail: meta }));
}

export async function restoreCustomFont(): Promise<CustomFontMeta | null> {
  const ticket = ++revision;
  try {
    const saved = await storedFont('read');
    if (!saved || !valid(saved) || !(saved.buffer instanceof ArrayBuffer) || saved.buffer.byteLength !== saved.size) {
      if (ticket === revision) publish(null);
      return null;
    }
    const { name, size, updatedAt, buffer } = saved;
    const face = await decode(buffer);
    if (ticket !== revision) return null;
    const meta = { name, size, updatedAt };
    publish(meta, face);
    return meta;
  } catch {
    // Keep the saved file and metadata so a transient IDB/decoder failure is retryable.
    if (ticket === revision) {
      if (active) document.fonts.delete(active);
      active = undefined;
      window.dispatchEvent(new CustomEvent(customFontEvent, { detail: readCustomFontMeta() }));
    }
    return null;
  }
}

export async function importCustomFont(file: File): Promise<CustomFontMeta> {
  if (!extensions.test(file.name)) throw new Error('请选择 TTF、OTF、WOFF2 或 TTC 字体文件。');
  if (!file.size || file.size > MAX_CUSTOM_FONT_BYTES) throw new Error('字体文件不能为空或超过 30 MB。');
  const buffer = await file.arrayBuffer().catch(() => { throw new Error('无法读取文件，请重新选择。'); });
  const face = await decode(buffer);
  const meta = { name: file.name, size: file.size, updatedAt: Date.now() };
  try {
    await storedFont('write', { ...meta, buffer });
  } catch {
    throw new Error('无法保存字体，请检查设备的可用存储空间。');
  }
  revision++;
  publish(meta, face);
  return meta;
}

export async function removeCustomFont(): Promise<void> {
  try {
    await storedFont('clear');
  } catch {
    throw new Error('无法移除字体，请稍后重试。');
  }
  revision++;
  publish(null);
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (event.key === metaKey) void restoreCustomFont();
  });
}

export { restoreCustomFont as loadCustomFont, importCustomFont as saveCustomFont, removeCustomFont as clearCustomFont };
