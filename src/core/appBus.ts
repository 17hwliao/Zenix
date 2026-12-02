/**
 * Typed application command bus replacing ad-hoc untyped DOM event plumbing
 * while preserving DOM event compatibility for standalone HTML test fixtures.
 */
export type AppCommand =
  | { type: 'open-search'; query?: string }
  | { type: 'open-workbench'; tab: string }
  | { type: 'open-assistant-chat' }
  | { type: 'audio-notice'; message: string }
  | { type: 'browse-catalog'; kind: 'artist' | 'album'; name: string };

type CommandHandler = (command: AppCommand) => void;
const subscribers = new Set<CommandHandler>();

export const appBus = {
  emit(command: AppCommand): void {
    subscribers.forEach(handler => handler(command));
    if (typeof window === 'undefined') return;
    switch (command.type) {
      case 'open-search':
        if (command.query) window.dispatchEvent(new CustomEvent('zenix-assistant-search', { detail: { query: command.query } }));
        else window.dispatchEvent(new Event('zenix-open-search'));
        break;
      case 'open-workbench':
        window.dispatchEvent(new CustomEvent('zenix-open-workbench', { detail: { tab: command.tab } }));
        break;
      case 'open-assistant-chat':
        window.dispatchEvent(new Event('zenix-assistant-conversation'));
        break;
      case 'audio-notice':
        window.dispatchEvent(new CustomEvent('zenix-audio-notice', { detail: command.message }));
        break;
      case 'browse-catalog':
        window.dispatchEvent(new CustomEvent('zenix-browse', { detail: { kind: command.kind, name: command.name } }));
        break;
    }
  },
  subscribe(handler: CommandHandler): () => void {
    subscribers.add(handler);
    return () => { subscribers.delete(handler); };
  },
};
