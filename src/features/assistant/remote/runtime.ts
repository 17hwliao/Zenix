import {readZenbotSkin,storeZenbotSkin} from '../zenbot-skin';
import {command} from '../../../mobile/native';
import {AssistantCoordinator, type AssistantSessionSnapshot} from './coordinator';
import {createBusinessAdapter} from './business';
import {createBrowserOperationJournal} from './journal';
import {createLocalAssistantHandler} from './local';
import {createNativeTransport, invokeAssistantModel} from './transport';
import type {NativeTransport} from './contracts';
import type {ChatAttachment, ChatHistoryData} from './chat-history';

type Invoke = <T = unknown>(args: Record<string, unknown>) => Promise<T>;
type Executor = (action: string, args: Record<string, unknown>) => Promise<unknown>;

export type AssistantSession = {
  subscribe(listener: () => void): () => void;
  getSnapshot(): AssistantSessionSnapshot;
  submit(transcript: string, confidence?: number): Promise<void>;
  submitChat(text: string, attachments?: ChatAttachment[]): Promise<void>;
  setListening(active: boolean): void;
  cancel(): void;
  confirm(token: string): Promise<void>;
  chooseCandidate(ref: string): Promise<void>;
  setDraft(text: string, attachments: ChatAttachment[]): Promise<void>;
  selectConversation(id?: string): Promise<void>;
  deleteConversation(id: string): Promise<void>;
  configurationChanged(): void;
};

export type AssistantRuntime = {
  session: AssistantSession;
  transport: NativeTransport;
  invoke: Invoke;
  attach(): void;
  detach(): void;
};
const clients = new Map<boolean, AssistantRuntime>();

function createRuntime(mobile: boolean, provided?: Invoke, execute?: Executor): AssistantRuntime {
  const isolated = Boolean(provided || execute);
  const invoke: Invoke = provided || (async <T,>(args: Record<string, unknown>): Promise<T> => {
    if (mobile) return command<T>('features', args);
    if (!window.yzqxy?.companion) throw Error('请在 Zenix 客户端使用音乐助手');
    return window.yzqxy.companion.invoke(args) as Promise<T>;
  });
  const transport = createNativeTransport(mobile);
  if (!isolated) void invoke<{figure?: {id?: string;scheme?:string;outfit?:string}}>({operation: 'assistant', action: 'state'}).then(value => {
    const stored=readZenbotSkin();
    storeZenbotSkin(value.figure?.scheme ?? stored.scheme,value.figure?.outfit ?? stored.outfit);
  }).catch(() => {});
  const local = createLocalAssistantHandler(mobile, invoke, execute);
  const session = new AssistantCoordinator({
    platform: mobile ? 'android' : 'pc',
    transport,
    business: createBusinessAdapter(mobile ? 'android' : 'pc'),
    local: local.handle,
    onLocalReset: local.reset,
    ...(!isolated ? {journal: createBrowserOperationJournal(localStorage)} : {}),
    ...(!isolated ? {history: {
      load: () => invokeAssistantModel<ChatHistoryData | null>(mobile, {action: 'historyRead'}),
      save: (value: ChatHistoryData) => invokeAssistantModel(mobile, {action: 'historySave', value}),
    }} : {}),
  });
  const configured = () => session.configurationChanged();
  if (!isolated) window.addEventListener('zenix-assistant-model-configured', configured);
  const close = () => {
    session.dispose();
    window.removeEventListener('zenix-assistant-model-configured', configured);
    window.removeEventListener('beforeunload', close);
  };
  if (!isolated) window.addEventListener('beforeunload', close);
  if (!isolated) void session.recover();
  let observers = 0;
  let cleanup: ReturnType<typeof setTimeout> | undefined;
  return {
    session, transport, invoke,
    attach() { observers++; clearTimeout(cleanup); },
    detach() {
      observers--;
      if (isolated) cleanup = setTimeout(() => { if (!observers) close(); }, 0);
    },
  };
}

/** The single application host owns the assistant session directly. */
export function getAssistantRuntime(mobile: boolean, provided?: Invoke, execute?: Executor): AssistantRuntime {
  if (provided || execute) return createRuntime(mobile, provided, execute);
  let runtime = clients.get(mobile);
  if (!runtime) { runtime = createRuntime(mobile); clients.set(mobile, runtime); }
  return runtime;
}
