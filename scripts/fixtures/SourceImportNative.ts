export * from './MobileNative';
import { command as baseCommand } from './MobileNative';

export async function command<T>(action: string, payload: Record<string, any> = {}): Promise<T> {
  const fixture = (window as any).sourceImportFixture;
  if (action === 'importUrl') return fixture.request('url', payload.url);
  if (action === 'install') return fixture.request('install');
  if (action === 'cancelImport') { fixture.cancelled.push(payload.token); return true as T; }
  return baseCommand<T>(action, payload);
}
