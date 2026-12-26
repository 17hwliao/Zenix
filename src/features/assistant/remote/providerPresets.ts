export type ModelProviderPreset = {
  id: 'deepseek' | 'qwen' | 'zhipu' | 'kimi' | 'doubao' | 'siliconflow' | 'hunyuan' | 'minimax';
  name: string;
  subtitle: string;
  endpoint: string;
  defaultModel: string;
  models: readonly string[];
  keyUrl: string;
  keyGuide: string;
};

export const MODEL_PROVIDER_PRESETS: readonly ModelProviderPreset[] = [
  {
    id: 'deepseek', name: 'DeepSeek', subtitle: '深度求索',
    endpoint: 'https://api.deepseek.com/v1', defaultModel: 'deepseek-chat',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    keyUrl: 'https://platform.deepseek.com/api_keys',
    keyGuide: '打开深度求索开放平台 → 左侧「API keys」→ 点击「创建 API key」复制填入。',
  },
  {
    id: 'qwen', name: '通义千问', subtitle: '阿里云百炼',
    endpoint: 'https://dashscope.aliyuncs.com/compatible-mode/v1', defaultModel: 'qwen-plus',
    models: ['qwen-plus', 'qwen-turbo', 'qwen-max', 'qwen-vl-plus'],
    keyUrl: 'https://bailian.console.aliyun.com/?apiKey=1#/api-key',
    keyGuide: '打开阿里云百炼控制台 →「API-KEY 管理」→ 点击「创建我的 API-KEY」复制填入。',
  },
  {
    id: 'zhipu', name: '智谱清言', subtitle: 'BigModel',
    endpoint: 'https://open.bigmodel.cn/api/paas/v4', defaultModel: 'glm-4-flash',
    models: ['glm-4-flash', 'glm-4-air', 'glm-4-plus', 'glm-4v-flash'],
    keyUrl: 'https://bigmodel.cn/usercenter/proj-mgmt/apikeys',
    keyGuide: '打开智谱开放平台 → 个人中心「API Keys」→ 点击「添加新的 API Key」复制填入。',
  },
  {
    id: 'kimi', name: 'Kimi', subtitle: '月之暗面',
    endpoint: 'https://api.moonshot.cn/v1', defaultModel: 'moonshot-v1-8k',
    models: ['moonshot-v1-8k', 'moonshot-v1-32k', 'kimi-latest'],
    keyUrl: 'https://platform.moonshot.cn/console/api-keys',
    keyGuide: '打开 Moonshot 开放平台 → 控制台「API Key 管理」→ 新建并立即复制保存。',
  },
  {
    id: 'doubao', name: '豆包', subtitle: '火山方舟',
    endpoint: 'https://ark.cn-beijing.volces.com/api/v3', defaultModel: 'doubao-1-5-pro-32k-250115',
    models: ['doubao-1-5-pro-32k-250115', 'doubao-1-5-lite-32k-250115'],
    keyUrl: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey',
    keyGuide: '打开火山方舟控制台 → 左侧「API Key 管理」→ 创建密钥（模型名也可填写接入点 ID）。',
  },
  {
    id: 'siliconflow', name: '硅基流动', subtitle: 'SiliconFlow',
    endpoint: 'https://api.siliconflow.cn/v1', defaultModel: 'Qwen/Qwen2.5-7B-Instruct',
    models: ['Qwen/Qwen2.5-7B-Instruct', 'deepseek-ai/DeepSeek-V3', 'THUDM/glm-4-9b-chat'],
    keyUrl: 'https://cloud.siliconflow.cn/account/ak',
    keyGuide: '打开硅基流动控制台 → 左侧「API 密钥」→ 新建 API 密钥并复制填入。',
  },
  {
    id: 'hunyuan', name: '腾讯混元', subtitle: 'Hunyuan',
    endpoint: 'https://api.hunyuan.cloud.tencent.com/v1', defaultModel: 'hunyuan-turbos-latest',
    models: ['hunyuan-turbos-latest', 'hunyuan-lite', 'hunyuan-vision'],
    keyUrl: 'https://console.cloud.tencent.com/hunyuan/api-key',
    keyGuide: '打开腾讯云混元控制台 →「API Key 管理」→ 创建 OpenAI 兼容密钥并复制填入。',
  },
  {
    id: 'minimax', name: 'MiniMax', subtitle: '海螺开放平台',
    endpoint: 'https://api.minimax.chat/v1', defaultModel: 'MiniMax-Text-01',
    models: ['MiniMax-Text-01', 'abab6.5s-chat'],
    keyUrl: 'https://platform.minimaxi.com/user-center/basic-information/interface-key',
    keyGuide: '打开 MiniMax 开放平台 →「接口密钥」→ 创建新的密钥并复制填入。',
  },
];

// Only strip the suffix added by the native protocol. Paths remain case-sensitive.
export function normalizeEndpointForMatch(raw: string): string {
  return raw.trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
}

export function matchModelProviderPreset(endpoint: string): ModelProviderPreset | undefined {
  const base = normalizeEndpointForMatch(endpoint);
  return MODEL_PROVIDER_PRESETS.find(preset => preset.endpoint === base);
}

export async function openExternalHttpsUrl(url: string, mobile = false): Promise<boolean> {
  try {
    if (url.length > 2000 || !/^https:\/\/[^/]/i.test(url) || /[\s\\]/.test(url)) return false;
    const target = new URL(url);
    if (!target.hostname || target.username || target.password) return false;
    if (mobile) {
      const {command, isAndroid} = await import('../../../mobile/native');
      if (isAndroid) return await command<boolean>('openExternalUrl', {url: target.href});
    }
    // Electron denies the child window after delegating to the external browser.
    window.open(target.href, '_blank', 'noopener,noreferrer');
    return true;
  } catch {
    return false;
  }
}
