import React from 'react';
import { createRoot } from 'react-dom/client';
import SourceSettings from '../../src/ui/SourceSettings';
import { useApplicationExperience } from '../../src/ui/useApplicationExperience';

localStorage.clear();
localStorage.setItem('zenix.ui-sounds.v1', '{"enabled":false}');
localStorage.setItem('zenix.assistant.ui.v1', '{"hidden":true}');
localStorage.setItem('zenix.space.features.v1', '{"motion":"reduced"}');
const requests: any[] = [], cancelled: string[] = [], scrolls: string[] = [];
const nativeScroll = Element.prototype.scrollIntoView;
Element.prototype.scrollIntoView = function (options) { scrolls.push(this.className); nativeScroll.call(this, options); };
const request = (kind: string, address = '') => new Promise((resolve, reject) => requests.push({ kind, address, resolve, reject }));
const fixture = {
  requests, cancelled, scrolls, request,
  complete(index: number) { const item = requests[index]; item.resolve(item.kind === 'install' ? [] : {
    token: `preview-${index}`, kind: 'lx', manifest: { id: `source-${index}`, name: '隔离验证音乐源', version: '1.0', capabilities: ['search', 'resolvePlayback'], qualities: ['high'], network: { apiHosts: [], mediaHosts: [], artworkHosts: [] }, settings: [] },
    origin: { kind: 'url', label: item.address }, sha256: '0'.repeat(64), previousVersion: null,
  }); },
  fail(index: number) { requests[index].reject(Error('隔离测试线路未响应')); },
};
(window as any).sourceImportFixture = fixture;
Object.defineProperty(window, 'yzqxy', { configurable: true, value: {
  sources: { list: async () => [], onChanged: () => () => {}, diagnostics: async () => ({ smooth: false, sources: {} }),
    importUrl: (url: string) => request('url', url), importFile: () => request('file'), importFolder: () => request('folder'),
    confirmImport: () => request('install'), cancelImport: async (token: string) => { cancelled.push(token); },
  }, cache: { stats: async () => null },
} });
function Desktop() { useApplicationExperience(); return <main style={{ maxWidth: 980, margin: '24px auto', padding: 16, boxSizing: 'border-box' }}><SourceSettings /></main>; }
const root = createRoot(document.getElementById('root')!);
if (new URLSearchParams(location.search).has('mobile')) import('../../src/mobile/MobileApp').then(({ default: MobileApp }) => root.render(<MobileApp />));
else root.render(<Desktop />);
