import {CARD_FRAME, frameVars} from './nine-slice.js';

export const appearanceKey = 'zenix.ui-appearance.v1';
export const styles = ['default', 'glass', 'neon', 'paper', 'sharp'];
export const accents = ['cyan', 'red', 'orange', 'blue', 'purple', 'green'];
export const fonts = ['system', 'sans', 'serif', 'wenkai', 'smiley', 'xiaowei', 'rounded', 'kaiti', 'fangsong', 'mono', 'custom'];
export const bundledFonts = Object.freeze({
  wenkai: Object.freeze({family: 'ZenixWenKai', file: 'LXGWWenKaiLite-Regular.woff2'}),
  smiley: Object.freeze({family: 'ZenixSmileySans', file: 'SmileySans-Oblique.woff2'}),
  xiaowei: Object.freeze({family: 'ZenixXiaoWei', file: 'ZCOOLXiaoWei-Regular.woff2'}),
  rounded: Object.freeze({family: 'ZenixKuaiLe', file: 'ZCOOLKuaiLe-Regular.woff2'}),
  mono: Object.freeze({family: 'ZenixJetBrainsMono', file: 'JetBrainsMono-Regular.woff2'}),
});
export const fontStacks = Object.freeze({
  system: "system-ui, -apple-system, BlinkMacSystemFont, sans-serif",
  sans: "'Noto Sans SC', 'HarmonyOS Sans SC', 'MiSans', 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif",
  serif: "'Noto Serif SC', 'Source Han Serif SC', 'Songti SC', 'STSong', 'SimSun', Georgia, serif",
  wenkai: "'ZenixWenKai', 'LXGW WenKai Lite', 'LXGW WenKai', 'Kaiti SC', 'STKaiti', serif",
  smiley: "'ZenixSmileySans', 'Smiley Sans', 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif",
  xiaowei: "'ZenixXiaoWei', 'ZCOOL XiaoWei', 'Songti SC', 'STSong', serif",
  rounded: "'ZenixKuaiLe', 'ZCOOL KuaiLe', ui-rounded, 'Hiragino Maru Gothic ProN', 'Yuanti SC', 'YouYuan', 'PingFang SC', system-ui, sans-serif",
  kaiti: "'Kaiti SC', 'STKaiti', 'KaiTi', 'BiauKai', 'ZenixWenKai', serif",
  fangsong: "'FangSong', 'STFangsong', 'FZFangSong-Z02S', 'ZenixXiaoWei', 'Noto Serif SC', serif",
  mono: "'ZenixJetBrainsMono', 'JetBrains Mono', 'Cascadia Code', ui-monospace, 'Noto Sans Mono CJK SC', Consolas, monospace",
  custom: "'ZenixCustomFont', system-ui, -apple-system, BlinkMacSystemFont, sans-serif",
});
export const defaults = Object.freeze({version: 1, mode: 'dark', style: 'neon', accent: 'red', font: 'system', frame: true, button: 'blog', buttonFrame: false, radius: 10, stroke: 1, depth: 2, height: 40, motion: true});
// Legacy button fields remain readable so existing preference files stay valid.
// Product-facing presets derive their presentation from the selected style.
export const styleProfiles = Object.freeze({
  default: Object.freeze({frame: true, button: 'blog', buttonFrame: false, radius: 10, stroke: 1, depth: 2, height: 40}),
  glass: Object.freeze({frame: false, button: 'blog', buttonFrame: false, radius: 14, stroke: 1, depth: 2, height: 40}),
  neon: Object.freeze({frame: false, button: 'blog', buttonFrame: false, radius: 8, stroke: 1, depth: 2, height: 40}),
  paper: Object.freeze({frame: false, button: 'outline', buttonFrame: false, radius: 12, stroke: 1, depth: 1, height: 40}),
  sharp: Object.freeze({frame: true, button: 'pixel', buttonFrame: false, radius: 0, stroke: 1.5, depth: 3, height: 42}),
});
export function parseAppearance(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.version !== 1) throw Error('外观设置格式无效');
  const next = {...defaults, ...value};
  for (const [key, allowed] of Object.entries({mode: ['dark','light','system'], style: styles, accent: accents, font: fonts, button: ['blog','solid','outline','pixel']})) {
    if (!allowed.includes(next[key])) throw Error('外观设置包含无法识别的选项');
  }
  for (const [key, min, max] of [['radius',0,24],['stroke',1,3],['depth',0,8],['height',36,52]]) {
    if (typeof next[key] !== 'number' || !Number.isFinite(next[key]) || next[key] < min || next[key] > max) throw Error('外观设置包含超出范围的选项');
  }
  for (const key of ['frame','buttonFrame','motion']) if (typeof next[key] !== 'boolean') throw Error('外观设置格式无效');
  return Object.fromEntries(Object.keys(defaults).map(key => [key,next[key]]));
}
export function readAppearance(storage) {
  try {const raw = (storage || localStorage).getItem(appearanceKey); return {value: raw === null ? {...defaults} : parseAppearance(JSON.parse(raw)), error: ''};}
  catch {return {value: {...defaults}, error: '已使用默认外观，原设置无法读取。请重试，或恢复默认后重新调节。'};}
}
export function saveAppearance(value, {reset = false, storage = localStorage} = {}) {
  const parsed = parseAppearance(value);
  if (!reset && readAppearance(storage).error) throw Error('原外观设置无法读取；恢复默认后才能覆盖。');
  storage.setItem(appearanceKey, JSON.stringify(parsed));
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('zenix:appearance-changed'));
  return parsed;
}
export function applyAppearance(root, value, darkSystem = false) {
  const current = parseAppearance(value);
  const profile = styleProfiles[current.style];
  root.dataset.fontStyle = current.font;
  root.style.setProperty('--zx-font-sans', fontStacks[current.font] || fontStacks.system);
  Object.assign(root.dataset, {theme: current.mode === 'system' ? darkSystem ? 'dark' : 'light' : current.mode, bentoStyle: current.style, bentoAccent: current.accent, bentoBorder: profile.frame ? 'custom' : 'normal', buttonStyle: profile.button, buttonFrame: profile.buttonFrame ? 'custom' : 'normal', appearanceMotion: current.motion ? 'full' : 'reduced'});
  const vars = {...CARD_FRAME, ...frameVars('bt', {cornerSize: 10 + profile.radius * .5, borderWidth: 3 + profile.stroke * 3})};
  for (const name of ['radius','stroke','depth','height']) vars['--zx-button-'+name] = profile[name] + 'px';
  for (const [key,value] of Object.entries(vars)) root.style.setProperty(key,value);
}
// Shared by React owners and auxiliary native windows. Storage events synchronize
// documents with the same application origin; no library or credential reads.
const owners = new WeakMap();
export function installAppearance(doc = document, options = {}) {
  const decorate = options.decorate !== false;
  let owner = owners.get(doc);
  if (!owner) {
    const root = doc.documentElement, view = doc.defaultView;
    const media = view.matchMedia('(prefers-color-scheme: dark)');
    const names = ['theme','fontStyle','bentoStyle','bentoAccent','bentoBorder','buttonStyle','buttonFrame','appearanceMotion'];
    const previous = names.map(key => [key,root.dataset[key]]);
    const oldStyle = new Map();
    const update = () => {
      let settings;try {settings=readAppearance(view.localStorage);} catch {settings={value:{...defaults}};}
      applyAppearance(root, settings.value, media.matches);
    };
    // Preserve only the inline properties this owner changes.
    for (const key of ['--zx-font-sans',...Object.keys(CARD_FRAME),...Object.keys(frameVars('bt')), ...['radius','stroke','depth','height'].map(k=>'--zx-button-'+k)]) oldStyle.set(key,root.style.getPropertyValue(key));
    const storage = event => {if (event.key === appearanceKey || event.key === null) update();};
    const structural = 'nav button,[role=switch],[role=tab],[data-style-option],[data-destination],.yz-switch,.toggle,.zenix-desktop-track,.zenix-desktop-playlist-open,.zenix-desktop-playlist-play,.zenix-manager-track,.zenix-local-track,.zenix-desktop-brand,.assistant-corner-character,.assistant-hold-voice,.zx-style-quick button,.zenix-style-settings button:not(.zx-button-sample),.yz-window-controls button,.yz-track-actions-menu button,.zenix-select-menu button,.zenix-chat-history-list button,.zenix-workspace-breadcrumb button,.yz-playerbar button,.mobile-mini button,.mobile-nav button,.mobile-lyrics button,.yz-lattice-lyrics button,.space-sticker button,.space-poster,.mini-info,.full-song button';
    const ownedControls = new WeakSet();
    const tag = button => {
      if (button.textContent.trim() && !button.matches(structural)) {
        if (!button.hasAttribute('data-appearance-action')) {ownedControls.add(button);button.setAttribute('data-appearance-action','');}
      } else if (ownedControls.has(button)) button.removeAttribute('data-appearance-action');
    };
    if (decorate) root.querySelectorAll('button').forEach(tag);
    const pendingControls = new Set();
    let tagFrame = 0;
    const flushControls = () => {
      tagFrame = 0;
      pendingControls.forEach(tag);
      pendingControls.clear();
    };
    const controls = decorate ? new MutationObserver(records => {
      for (const record of records) {
        if (record.target.nodeType === 1) {
          if (record.target.tagName === 'BUTTON') pendingControls.add(record.target);
          else { const parentBtn = record.target.closest('button'); if (parentBtn) pendingControls.add(parentBtn); }
        }
        for (const node of record.addedNodes) {
          if (node.nodeType !== 1) continue;
          if (node.tagName === 'BUTTON') pendingControls.add(node);
          else if (node.firstElementChild) node.querySelectorAll('button').forEach(btn => pendingControls.add(btn));
        }
      }
      if (pendingControls.size && !tagFrame) tagFrame = requestAnimationFrame(flushControls);
    }) : null;
    controls?.observe(root,{subtree:true,childList:true});
    update();view.addEventListener('zenix:appearance-changed',update);view.addEventListener('storage',storage);media.addEventListener('change',update);
    owner = {users: 0, dispose() {
      view.removeEventListener('zenix:appearance-changed',update);view.removeEventListener('storage',storage);media.removeEventListener('change',update);
      controls?.disconnect();cancelAnimationFrame(tagFrame);pendingControls.clear();doc.querySelectorAll('[data-appearance-action]').forEach(button=>{if(ownedControls.has(button))button.removeAttribute('data-appearance-action');});
      for (const [key,value] of previous) {if(value === undefined)delete root.dataset[key];else root.dataset[key]=value;}
      for (const [key,value] of oldStyle) {if(value)root.style.setProperty(key,value);else root.style.removeProperty(key);}
      owners.delete(doc);
    }}; owners.set(doc,owner);
  }
  owner.users++;
  let disposed = false;
  return () => {if(disposed)return;disposed=true;if(--owner.users === 0)owner.dispose();};
}
