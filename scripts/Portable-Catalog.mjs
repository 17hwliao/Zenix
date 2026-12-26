import { readFileSync } from 'node:fs';

export function portableCatalog() {
  let code = readFileSync(new URL('../electron/lx-catalog.cjs', import.meta.url), 'utf8');
  const boundary = code.indexOf('// Desktop-only adapter boundary.');
  if (boundary <= 0) throw new Error('缺少便携目录边界');
  code = code.slice(0, boundary) + 'globalThis.zenixCatalog = { PLATFORMS, readInfo, search, artwork, lyrics };\n';
  if (/require\(|module\.exports|https?:\/\//i.test(code)) {
    throw new Error('目录适配包含不允许的运行时调用或第三方平台域名');
  }
  return code;
}
