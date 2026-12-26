import {libraryActions} from '../../src/features/assistant/libraryIntent';
import {libraryCommand} from '../../src/features/assistant/libraryCommands';
import {createAssistantDemo} from './assistantDemo';
import React, {useCallback, useEffect, useState, useRef} from 'react';
import {createRoot} from 'react-dom/client';
import AssistantConversation from '../../src/features/assistant/AssistantConversation';
import SkinCharacter from '../../src/features/assistant/SkinCharacter';

declare global {
  interface Window {
    voicePreviewFixture?: {
      invoke: <T>(args: Record<string, unknown>) => Promise<T>;
      commands: {action: string; args: Record<string, unknown>}[];
    };
  }
}

function Preview() {
  const [, refresh] = useState(0);
  const demo = useRef<ReturnType<typeof createAssistantDemo> | undefined>(undefined);
  if (!demo.current) demo.current = createAssistantDemo(() => refresh(value => value + 1));
  const [mobile, setMobile] = useState(false);
  const [state, setState] = useState('idle');
  useEffect(() => {
    const update = (event: Event) => setState(String((event as CustomEvent).detail?.state || 'idle'));
    window.addEventListener('zenix-assistant-state', update);
    return () => window.removeEventListener('zenix-assistant-state', update);
  }, []);
  const invoke = useCallback(async <T,>(args: Record<string, unknown>): Promise<T> => {
    if (window.voicePreviewFixture) return window.voicePreviewFixture.invoke<T>(args);
    if (!window.yzqxy?.companion) throw Error('系统语音桥接尚未连接');
    return window.yzqxy.companion.invoke(args) as Promise<T>;
  }, []);
  const execute = useCallback(async (action: string, args: Record<string, unknown>) => {
    window.voicePreviewFixture?.commands.push({action, args});
    if (libraryActions.has(action)) return libraryCommand(action, args, demo.current!.host);
    return {reply: `已识别音乐操作：${action === 'search' ? '搜索 ' + args.query : ({next: '下一首', previous: '上一首', pause: '暂停', play: '播放', bookmark: '标记当前片段', tasks: '打开缓存任务'}[action] || action)}。独立验收窗口没有控制正式播放器。`};
  }, []);
  return <main style={{fontFamily: 'system-ui', color: '#edf5ff', minHeight: '100dvh', boxSizing: 'border-box', background: '#111b28', padding: '28px 32px'}}>
    <div style={{letterSpacing: 3, fontSize: 12, color: '#a6d5e7'}}>ZENIX / LOCAL ACCEPTANCE</div>
    <h1 style={{fontSize: 27}}>助手 · 语音与动作验收</h1>
    <button style={{font: 'inherit', background: '#2b425b', color: 'white', border: '1px solid #6d8ba8', borderRadius: 12, padding: 12}} onClick={() => setMobile(value => !value)}>切换到{mobile ? 'PC' : '手机'}布局</button>
    <section aria-label="示例资料" style={{padding: 16, border: '1px solid #698095', borderRadius: 16, maxWidth: 600, marginTop: 14, marginBottom: 18}}>
      <strong>示例资料 · 当前页面：{demo.current.describe().page}</strong>
      <p>喜欢 {demo.current.describe().personal.liked.length} 首 · 收藏 {demo.current.describe().personal.favorites.length} 首</p>
      <p>{demo.current.describe().personal.playlists.map(list => `${list.name}（${list.tracks.length} 首）`).join(' / ')}</p>
    </section>
    <div className="assistant-stage" data-state={state} data-animated="true" style={{height: 350, maxWidth: 300}}>
      <div className="assistant-character" style={{width: 240, height: 320}}><SkinCharacter state={state} invoke={invoke}/></div>
    </div>
    <div style={{display: 'flex', gap: 8, flexWrap: 'wrap'}}>{[['idle', '待机'], ['shy', '害羞'], ['greeting', '招手'], ['cheer', '开心'], ['listening', '聆听'], ['talking', '交流']].map(([id, label]) => <button key={id} onClick={() => setState(id)} style={{background: '#203246', color: 'white', border: '1px solid #698095', borderRadius: 12, padding: '10px 18px'}}>{label}</button>)}</div>
    <AssistantConversation key={String(mobile)} mobile={mobile} invoke={invoke} execute={execute}/>
  </main>;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview/></React.StrictMode>);
