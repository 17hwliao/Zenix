import {libraryIntent} from './libraryIntent';
import {controlIntent} from './controlIntent';

export type Intent = {
  kind: 'action' | 'reply' | 'unknown' | 'confirm';
  action?: string;
  args?: Record<string, unknown>;
  reply: string;
  emotion?: string;
  apiGuide?: 'guide' | 'remind';
};

function parse(input: string): {action: string; args: Record<string, unknown>} | null {
  const text = String(input || '').trim().slice(0, 200);
  const exact: Record<string, string> = {
    播放: 'play', 继续播放: 'play', 暂停: 'pause', 暂停播放: 'pause',
    下一首: 'next', 切歌: 'next', 上一首: 'previous',
    标记: 'bookmark', 标记当前片段: 'bookmark', 打开缓存: 'tasks', 打开缓存任务: 'tasks',
  };
  if (exact[text]) return {action: exact[text], args: {}};
  const search = text.match(/^(?:搜索|搜一下|找歌)\s*(.+)$/);
  if (search) return {action: 'search', args: {query: search[1].trim()}};
  return null;
}

const API_GUIDE_TEXT = [
  '只需 3 步就能让我接上大模型、变得更聪明：',
  '1. 点击下方「前往配置 API」直接打开模型连接页；',
  '2. 任选一家平台（DeepSeek、通义千问、智谱、Kimi、豆包等），地址与默认模型会自动填好；',
  '3. 点击「去获取 API Key」复制密钥填入，勾选启用并保存，即可解锁自由聊天、看图问答与更自然的音乐操作。',
].join('\n');

const API_GUIDE_PATTERN = /(?:怎么|如何|怎样|教我|如何才能|怎么才能).{0,8}(?:让你|把你|变得|变|更|开启|解锁|升级).{0,6}(?:智能|聪明|好用|ai|对话|聊天)|(?:怎么|如何|怎样|在哪|在哪里|去哪|教我).{0,6}(?:配置|设置|接入|连接|填|绑定|获取).{0,6}(?:api|key|密钥|大模型|模型)|^(?:配置|设置|连接|打开)\s*(?:api|大模型|模型)(?:设置|页面|界面)?$/i;

export function isApiGuideQuery(input: string): boolean {
  const cleaned = String(input || '').trim().slice(0, 200).replace(/[，。！？、,.!?？\s]+/g, '');
  return API_GUIDE_PATTERN.test(cleaned);
}

/** Local, bounded music & companion intents. Recognition text never becomes executable code. */
export function understand(input: string, confidence = 1): Intent {
  const original = input.trim().slice(0, 200);
  let text = original
    .replace(/[，。！？、,!?？]|\.(?!\d)/g, '')
    .replace(/^(?:嘿|嗨|哈喽|你好|您好)?(?:Zenbot|Zenix|星音|星星)[呀啊呀呢]?/i, '')
    .replace(/^(?:(?:请你|麻烦你|帮我|给我|请|麻烦))+/, '')
    .replace(/(?:好吗|可以吗|吧|一下|谢谢|呀|啊|呢)$/, '')
    .trim();
  if (!text) {
    if (/(?:Zenbot|Zenix|星音|星星)/i.test(original)) {
      return {kind: 'reply', reply: '我在呀！随时可以让我帮你搜歌、切歌、查歌词、整理歌单或定个时。', emotion: 'greeting', apiGuide: 'remind'};
    }
    return {kind: 'unknown', reply: '没有听清，可以再说一次，或输入文字。'};
  }

  if (isApiGuideQuery(original) || isApiGuideQuery(text)) {
    return {kind: 'reply', reply: API_GUIDE_TEXT, emotion: 'greeting', apiGuide: 'guide'};
  }

  if (/^(?:你好|您好|嗨|哈喽|打招呼|打个招呼|早|早上好|早安|中午好|下午好|晚上好|晚安|在吗|在不在|你在干嘛|在干嘛|hello|hi|hey)$/i.test(text)) {
    const greeting = /早/.test(text)
      ? '早安！今天想用哪首歌开启状态？'
      : /中午/.test(text)
        ? '中午好呀，休息一会儿听首歌吧。'
        : /下午/.test(text)
          ? '下午好！需要放点歌提提神吗？'
          : /晚安/.test(text)
            ? '晚安，需要我帮你定个时自动停播吗？'
            : /晚上/.test(text)
              ? '晚上好，今晚想听点什么？'
              : '我在呀！随时可以让我帮你搜歌、切歌、查歌词、整理歌单或定个时。';
    return {kind: 'reply', reply: greeting, emotion: 'greeting', apiGuide: 'remind'};
  }

  if (/^(?:你是谁|自我介绍|介绍一下自己|介绍一下你自己|介绍下自己|介绍下你自己|你叫什么|你叫什么名字|你是干什么的|你是什么ai|你是哪个模型)$/i.test(text)) {
    return {
      kind: 'reply',
      reply: '我是 Zenix 的专属音乐伙伴 Zenbot。离线时可以直接帮你搜歌播放、切歌调音量、查歌词、整理喜欢/歌单和定时停播；接入大模型 API 后，还能陪你自由聊天、看图问答和用更自然的口语点歌。',
      emotion: 'greeting',
      apiGuide: 'remind',
    };
  }

  if (/^(?:谢谢你?|多谢|辛苦了|感谢)$/.test(text)) {
    return {kind: 'reply', reply: '不客气，陪你听歌很开心。', emotion: 'success'};
  }

  if (/^(?:你好可爱|你真可爱|好可爱|摸摸头|你真好看)$/.test(text)) {
    return {kind: 'reply', reply: '被你发现啦……我有一点点害羞。', emotion: 'shy'};
  }

  if (/^(?:你会什么|你能干嘛|你能做什么|帮助|怎么用|能做什么|功能介绍)$/.test(text)) {
    return {
      kind: 'reply',
      reply: '直接打字或按住说话都可以！现在就能让我：搜歌播放、切歌/调音量、查当前歌词与歌手、查看最近听过的歌、打开或新建歌单、定时停止播放。删除和批量修改操作都会先请你确认。',
      apiGuide: 'remind',
    };
  }

  if (/^(不要|别|不想|不用|取消(?!静音$)|停止识别)/.test(text) || /(然后|接着|并且|再给我)/.test(text)) {
    return {kind: 'unknown', reply: '这句话有否定或多个操作，我先不执行。请一次说一个明确指令。'};
  }

  const control = controlIntent(text, confidence);
  if (control) return control;

  if (/^播放速度/.test(text)) return {kind:'reply',reply:'可以说“播放速度调到1.25倍”。'};
  const library = libraryIntent(
    original
      .replace(/^(?:嘿|你好)?(?:Zenbot|Zenix|星音|星星)[呀啊]?[，,\s]*/i, '')
      .replace(/^(?:(?:请你|麻烦你|帮我|给我|请|麻烦))+/, '')
      .replace(/(?:好吗|可以吗|谢谢|一下|吧)[。！!?？]?$/, '')
      .replace(/[。！!?？]$/, '')
      .trim(),
    confidence,
  );
  if (library) return library;

  const aliases: Record<string, string> = {
    停一下: '暂停', 先停一下: '暂停', 停一停: '暂停', 暂停音乐: '暂停', 暂停一下: '暂停', 别放了: '暂停',
    继续: '继续播放', 继续听: '继续播放', 接着放: '继续播放', 恢复播放: '继续播放', 开始播放: '播放', 放音乐: '播放', 放歌: '播放', 听歌: '播放',
    换一首: '下一首', 换首歌: '下一首', 换一首歌: '下一首', 换歌: '下一首', 下一曲: '下一首', 切下一首: '下一首', 播下一首: '下一首', 下一手: '下一首',
    上一曲: '上一首', 切上一首: '上一首', 播上一首: '上一首', 上一手: '上一首',
    回到上一首: '上一首', 重听上一首: '上一首', 记住这里: '标记当前片段', 记下这一段: '标记当前片段',
  };
  text = aliases[text] || text;

  const playReq = text.match(/^(?:我想听|想听|点一首|点首|点歌|点播|来一首|来首|播放一首|播放首|放一首|放首|播一首|播首|听一首|听首|听一下|听下|放一下|放下|播一下|播下|播放歌曲|播放|放|听|播)\s*[《“"「]?(.+?)[》”"」]?$/);
  const searchReq = text.match(/^(?:我想找|帮我找|搜索一首|搜索一下|搜索|搜一首|搜一下|搜|找一首|找一下|找歌|找)\s*[《“"「]?(.+?)[》”"」]?$/);
  const artistSongsReq = !playReq && !searchReq ? text.match(/^(.{1,40}?)(?:的歌|的歌曲)$/) : null;
  let command = parse(text);
  const cleanQuery = (raw: string) => raw
    .replace(/^(?:一首|首)\s*/, '')
    .replace(/(?:的歌曲|的歌)$/, '')
    .replace(/的(?=[^的]+$)/, ' ')
    .replace(/^[《“"「]|[》”"」]$/g, '')
    .trim();
  if (!command && playReq && !['播放', '继续播放'].includes(text)) {
    const query = cleanQuery(playReq[1]);
    if (query && !/^(?:歌|歌曲|音乐|一首歌|点歌)$/.test(query)) {
      command = {action: 'search', args: {query, autoPlay: true}};
    }
  } else if (!command && artistSongsReq) {
    const query = cleanQuery(artistSongsReq[1]);
    if (query && !/^(?:我|你|他|她|这|那|什么|哪个|哪里)$/.test(query)) {
      command = {action: 'search', args: {query, autoPlay: true}};
    }
  } else if (searchReq) {
    const query = cleanQuery(searchReq[1]);
    if (query) command = {action: 'search', args: {query}};
  }
  if (!command) {
    return {kind: 'unknown', reply: '这句话还没对应到音乐操作。可以说“给我点一首陈奕迅”、“进入音乐空间”、“下一首”或“搜索 歌名”。'};
  }
  const descriptions: Record<string, string> = {
    play: '继续播放', pause: '暂停播放', next: '切到下一首', previous: '播放上一首',
    bookmark: '标记当前片段', tasks: '打开缓存任务',
    search: command.args.autoPlay ? `点播“${String(command.args.query || '')}”` : `搜索“${String(command.args.query || '')}”`,
  };
  return {kind: confidence >= .62 ? 'action' : 'confirm', ...command, reply: descriptions[command.action] || '执行操作'};
}
