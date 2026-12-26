export async function sourceDeadline<T>(operation: () => Promise<T>, signal: AbortSignal, milliseconds = 18000): Promise<T> {
  signal.throwIfAborted();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: () => void = () => {};
  const deadline = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason || new DOMException('已取消', 'AbortError'));
    signal.addEventListener('abort', abort, { once: true });
    if(milliseconds>0)timer = setTimeout(() => reject(new Error('连接超时')), milliseconds);
  });
  try { return await Promise.race([operation(), deadline]); }
  finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

/** A deadline owns a native request as well as its renderer wait. */
export async function sourceRequest<T>(operation: (requestId: string) => Promise<T>, signal: AbortSignal, milliseconds = 18000): Promise<T> {
  const requestId = typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : (() => {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      bytes[6] = (bytes[6] & 15) | 64;
      bytes[8] = (bytes[8] & 63) | 128;
      const hex = [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    })();
  let completed = false;
  let cancelled = false;
  const cancel = () => { if (!completed && !cancelled) {cancelled = true;void window.yzqxy?.sources.cancelRequest(requestId).catch(() => {});} };
  signal.addEventListener('abort', cancel, { once: true });
  try { const value = await sourceDeadline(() => operation(requestId), signal, milliseconds); completed = true; return value; }
  finally { cancel(); signal.removeEventListener('abort', cancel); }
}
