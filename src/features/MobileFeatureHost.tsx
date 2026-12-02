import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { isNativeMobile, observeAssistantOpen } from '../mobile/native';

const FeatureHost = lazy(() => import('./FeatureLauncher').then(module => ({ default: module.FeatureHost })));

type InitialRequest = {
  tab?: string;
  conversation?: boolean;
  stats?: boolean;
};

/**
 * Optional feature surfaces stay unmounted until the user or native shell asks
 * for one. This keeps the assistant engine and workbench out of mobile startup.
 */
export default function MobileFeatureHost() {
  const [request, setRequest] = useState<InitialRequest | null>(null);
  const mounted = useRef(false);

  useEffect(() => {
    const openWorkbench = (event: Event) => {
      const detail = (event as CustomEvent<{ tab?: string }>).detail;
      setRequest(previous => ({ ...previous, tab: String(detail?.tab || 'personal') }));
    };
    const openConversation = () => setRequest(previous => ({ ...previous, conversation: true }));
    const openStats = () => setRequest(previous => ({ ...previous, stats: true }));
    const assistantControl = () => mounted.current = true;

    window.addEventListener('zenix-open-workbench', openWorkbench);
    window.addEventListener('zenix-assistant-conversation', openConversation);
    window.addEventListener('zenix-open-assistant-stats', openStats);
    window.addEventListener('zenix-assistant-control', assistantControl);

    let alive = true;
    let stop: (() => void) | undefined;
    if (isNativeMobile) {
      void observeAssistantOpen(() => {
        if (alive) setRequest(previous => ({ ...previous, tab: 'assistant', conversation: true }));
      }).then(handle => {
        if (!alive) void handle.remove();
        else stop = () => void handle.remove();
      }).catch(() => {});
    }

    return () => {
      alive = false;
      stop?.();
      window.removeEventListener('zenix-open-workbench', openWorkbench);
      window.removeEventListener('zenix-assistant-conversation', openConversation);
      window.removeEventListener('zenix-open-assistant-stats', openStats);
      window.removeEventListener('zenix-assistant-control', assistantControl);
    };
  }, []);

  if (!request) return null;
  mounted.current = true;
  return (
    <Suspense fallback={<div className="zenix-feature-loading" role="status">正在准备音乐工作台</div>}>
      <FeatureHost
        mobile
        initialTab={request.tab}
        openConversation={request.conversation}
        openStats={request.stats}
      />
    </Suspense>
  );
}
