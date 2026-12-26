// Zenix does not bundle third-party commercial music platform catalog APIs.
// All search, artwork, lyrics, and playback metadata must come from local audio
// or self-contained user-installed Zenix source plugins.

const PLATFORMS = {};
Object.freeze(PLATFORMS);
const MAX_INFO = 4096;
const DISABLED_MESSAGE = 'Zenix 不内置第三方商业音乐平台目录接口，请使用本地音乐或用户自行导入的完整 Zenix 协议插件';

function readInfo(remoteId) {
  if (typeof remoteId !== 'string' || remoteId.length > 6000) throw new Error('歌曲信息无效');
  const data = Buffer.from(remoteId, 'base64url').toString('utf8');
  if (Buffer.byteLength(data) > MAX_INFO) throw new Error('歌曲信息过大');
  const info = JSON.parse(data);
  if (!info || typeof info !== 'object' || !info.songmid) throw new Error('歌曲信息无效');
  return info;
}

async function search() {
  throw new Error(DISABLED_MESSAGE);
}

async function artwork() {
  return null;
}

async function lyrics() {
  return null;
}

// Desktop-only adapter boundary. Portable-Catalog.mjs exports only the empty implementation above.
let activeAdapter = null;
function resetExternalAdapter() { activeAdapter = null; }
function hasExternalAdapter() { return activeAdapter !== null; }

// Trusted local CommonJS runs with Node privileges. Never use this loader for remote sources.
function loadExternalAdapter(filePath) {
  resetExternalAdapter();
  try {
    const file = require('node:path').resolve(filePath);
    const stat = require('node:fs').lstatSync(file);
    if (!stat.isFile() || !stat.size || stat.size > 2 * 1024 * 1024 || !/\.c?js$/i.test(file)) return false;
    const id = require.resolve(file);
    delete require.cache[id];
    const plugin = require(id);
    const { fetchAllowed, readLimited } = require('./runtime/source-network.cjs');
    const candidate = typeof plugin?.createCatalog === 'function'
      ? plugin.createCatalog({ fetchAllowed, readLimited }) : plugin;
    const keys = candidate?.PLATFORMS;
    if (!keys || typeof keys !== 'object' || Array.isArray(keys) || typeof candidate.search !== 'function') return false;
    const platforms = Object.freeze({ ...keys });
    if (Object.keys(platforms).some(key => !/^[a-z0-9][a-z0-9._-]{0,79}$/i.test(key) || Object.hasOwn(Object.prototype,key))) return false;
    const method = (name, fallback) => typeof candidate[name] === 'function' ? candidate[name].bind(candidate) : fallback;
    activeAdapter = { PLATFORMS: platforms, search: candidate.search.bind(candidate),
      artwork: method('artwork', artwork), lyrics: method('lyrics', lyrics), readInfo: method('readInfo', readInfo) };
    return true;
  } catch { return false; }
}

module.exports = {
  get PLATFORMS() { return activeAdapter?.PLATFORMS ?? PLATFORMS; },
  readInfo: (...args) => (activeAdapter?.readInfo ?? readInfo)(...args),
  async search(...args) { return (activeAdapter?.search ?? search)(...args); },
  async artwork(...args) { return (activeAdapter?.artwork ?? artwork)(...args); },
  async lyrics(...args) { return (activeAdapter?.lyrics ?? lyrics)(...args); },
  loadExternalAdapter, resetExternalAdapter, hasExternalAdapter,
};
