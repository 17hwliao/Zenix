export type LxPreset = {
  key: string;
  name: string;
  description: string;
  url?: string;
};

// The first four presets follow the 2026-12-07 multi-track playback results.
// Third-party service availability can change after that test.
export const LX_PRESETS: LxPreset[] = [
  { key: 'yuningxi', name: '玉宁熙 V1.2.2', description: '全平台主力；2026-12-07 实测 12/12，平均约 1 秒，无试听片段。', url: 'https://cdn.jsdelivr.net/gh/guoyue2010/lxmusic-@main/V260907/lx-%E7%8E%89%E5%AE%81%E7%86%99V1.2.2.js' },
  { key: 'nianxin', name: '念心音源 v1.0.2', description: '酷我备用；2026-12-07 实测酷我 6/6，平均约 0.96 秒，无试听片段。', url: 'https://cdn.jsdelivr.net/gh/guoyue2010/lxmusic-@main/V260907/%E5%BF%B5%E5%BF%83%E9%9F%B3%E6%BA%90%20v1.0.2.js' },
  { key: 'stellarwave', name: 'StellarWave v3.2.0', description: '网易云备用；2026-12-07 实测平均约 0.49 秒，无试听片段。', url: 'https://cdn.jsdelivr.net/gh/guoyue2010/lxmusic-@main/V260907/stellarwave-v3.2.0.js' },
  { key: 'xigua', name: '西瓜聚合', description: '高覆盖兜底；2026-12-07 实测 10/12，网易云 6/6，无试听片段。', url: 'https://cdn.jsdelivr.net/gh/guoyue2010/lxmusic-@main/V260907/%E8%A5%BF%E7%93%9C%E8%81%9A%E5%90%88.js' },
  { key: 'xinghai', name: '星海聚合', description: '聚合脚本；添加后请搜索并试听，服务状态以实际结果为准。', url: 'https://raw.githubusercontent.com/cdyUuu/lx-music-xinghai-source/main/xinghai-music-source.js' },
  { key: 'changqing', name: '长青', description: '多平台脚本；添加后请搜索并试听，服务状态以实际结果为准。', url: 'https://raw.githubusercontent.com/pdone/lx-music-source/main/changqing/latest.js' },
  { key: 'sixyin', name: '六音', description: '多平台与多音质；能否播放取决于源服务。', url: 'https://raw.githubusercontent.com/pdone/lx-music-source/main/sixyin/latest.js' },
  { key: 'huibq', name: 'Huibq', description: '独立的音频解析服务，可作为备用。', url: 'https://raw.githubusercontent.com/pdone/lx-music-source/main/huibq/latest.js' },
  { key: 'flower', name: '野花', description: '可作补充来源；播放能力取决于源服务状态。', url: 'https://raw.githubusercontent.com/pdone/lx-music-source/main/flower/latest.js' },
  { key: 'lx', name: '备用测试源', description: '备用脚本，播放服务可能超时。', url: 'https://raw.githubusercontent.com/pdone/lx-music-source/main/lx/latest.js' },
  { key: 'ikun', name: 'IKUN', description: '多平台脚本，服务可能要求授权。', url: 'https://raw.githubusercontent.com/pdone/lx-music-source/main/ikun/latest.js' },
  { key: 'grass', name: '野草', description: '可作补充来源；播放能力取决于源服务状态。', url: 'https://raw.githubusercontent.com/pdone/lx-music-source/main/grass/latest.js' },
];

export function getPresetUrls(preset: LxPreset): string[] {
  if (!preset.url) return [];
  const urls = [preset.url];
  const github = preset.url.match(/^https:\/\/cdn\.jsdelivr\.net\/gh\/([^/]+)\/([^/@]+)@([^/]+)\/(.+)$/);
  if (github) urls.push(`https://raw.githubusercontent.com/${github[1]}/${github[2]}/${github[3]}/${github[4]}`);
  if (preset.url.startsWith('https://raw.githubusercontent.com/pdone/lx-music-source/')) {
    urls.push(preset.url.replace('https://raw.githubusercontent.com/', 'https://ghproxy.net/raw.githubusercontent.com/'));
  }
  return urls;
}

export function presetMatchesOrigin(preset: LxPreset, label: string): boolean {
  return getPresetUrls(preset).includes(label) || label.includes(`/lx-music-source/main/${preset.key}/latest.js`);
}
