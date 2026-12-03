import { lazy, Suspense, useEffect, useState } from 'react';
import { isNativeMobile, observeAssistantOpen } from '../mobile/native';
import { useMobileAssistantSuppressed } from '../mobile/assistantVisibility';

const FeatureHost = lazy(() => import('./FeatureLauncher').then(module => ({ default: module.FeatureHost })));

type InitialRequest = {
  tab?: string;
  karaokeMode?: 'solo' | 'lan';
  conversation?: boolean;
  stats?: boolean;
};

/**
 * The companion surface is always available. Workbench tabs and chat remain
 * closed until the user or native shell asks for them.
 */
export default function MobileFeatureHost() {
  const [request, setRequest] = useState<InitialRequest>({});
  const assistantSuppressed = useMobileAssistantSuppressed();

  useEffect(() => {
    const openWorkbench = (event: Event) => {
      const detail = (event as CustomEvent<{ tab?: string; karaokeMode?: 'solo' | 'lan' }>).detail;
      setRequest(previous => ({
        ...previous,
        tab: String(detail?.tab || 'personal'),
        karaokeMode: detail?.karaokeMode,
      }));
    };
    const openConversation = () => setRequest(previous => ({ ...previous, conversation: true }));
    const openStats = () => setRequest(previous => ({ ...previous, stats: true }));
    window.addEventListener('zenix-open-workbench', openWorkbench);
    window.addEventListener('zenix-assistant-conversation', openConversation);
    window.addEventListener('zenix-open-assistant-stats', openStats);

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
    };
  }, []);

  return (
    <Suspense fallback={<div className="zenix-feature-loading" role="status">正在准备音乐工作台</div>}>
      <FeatureHost
        mobile
        initialTab={request.tab}
        openKaraokeMode={request.karaokeMode}
        openConversation={request.conversation}
        openStats={request.stats}
        suppressed={assistantSuppressed}
      />
    </Suspense>
  );
}
