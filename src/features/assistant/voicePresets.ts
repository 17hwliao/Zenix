export type AssistantVoiceId =
  | 'zh-CN-XiaoxiaoNeural'
  | 'zh-TW-HsiaoChenNeural'
  | 'zh-CN-YunxiNeural'
  | 'zh-CN-YunyangNeural';

export type AssistantVoicePreset = {
  id: AssistantVoiceId;
  name: string;
  tag: string;
  lang: string;
  rate: string;
  pitch: string;
  preview: string;
};

export const DEFAULT_ASSISTANT_VOICE: AssistantVoiceId = 'zh-CN-XiaoxiaoNeural';

export const ASSISTANT_VOICE_PRESETS: readonly AssistantVoicePreset[] = [
  {
    id: 'zh-CN-XiaoxiaoNeural',
    name: '晓晓',
    tag: '温柔自然',
    lang: 'zh-CN',
    rate: '+4%',
    pitch: '+0Hz',
    preview: '你好呀，我是 Zenbot，今天想听什么歌？',
  },
  {
    id: 'zh-TW-HsiaoChenNeural',
    name: '晓臻',
    tag: '轻柔松弛',
    lang: 'zh-TW',
    rate: '+2%',
    pitch: '+0Hz',
    preview: '嗨，我在呢，要不要一起放首轻松的歌？',
  },
  {
    id: 'zh-CN-YunxiNeural',
    name: '云希',
    tag: '清澈男声',
    lang: 'zh-CN',
    rate: '+2%',
    pitch: '+0Hz',
    preview: '你好，随时可以让我帮你搜歌、切歌或查歌词。',
  },
  {
    id: 'zh-CN-YunyangNeural',
    name: '云扬',
    tag: '沉稳电台',
    lang: 'zh-CN',
    rate: '+2%',
    pitch: '-2Hz',
    preview: '晚上好，欢迎回到你的专属音乐空间。',
  },
] as const;

const VOICE_KEY = 'zenix.assistant.voice.v1';
const VOICE_EVENT = 'zenix-assistant-voice-changed';

export function isAllowedAssistantVoice(value: unknown): value is AssistantVoiceId {
  return typeof value === 'string' && ASSISTANT_VOICE_PRESETS.some(item => item.id === value);
}

export function voicePresetById(value: unknown): AssistantVoicePreset {
  return ASSISTANT_VOICE_PRESETS.find(item => item.id === value) || ASSISTANT_VOICE_PRESETS[0];
}

export function readPreferredVoice(): AssistantVoiceId {
  try {
    const saved = localStorage.getItem(VOICE_KEY);
    return isAllowedAssistantVoice(saved) ? saved : DEFAULT_ASSISTANT_VOICE;
  } catch {
    return DEFAULT_ASSISTANT_VOICE;
  }
}

export function writePreferredVoice(id: AssistantVoiceId): void {
  try {
    localStorage.setItem(VOICE_KEY, id);
  } catch {}
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(VOICE_EVENT, {detail: {voice: id}}));
  }
}

export function subscribePreferredVoice(listener: (id: AssistantVoiceId) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onEvent = () => listener(readPreferredVoice());
  window.addEventListener(VOICE_EVENT, onEvent);
  window.addEventListener('storage', onEvent);
  return () => {
    window.removeEventListener(VOICE_EVENT, onEvent);
    window.removeEventListener('storage', onEvent);
  };
}
