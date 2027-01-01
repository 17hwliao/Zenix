import { command, isNativeMobile } from '../mobile/native';

export async function writeClipboardText(text: string): Promise<void> {
  const value = String(text ?? '');
  if (isNativeMobile) {
    try {
      await command<boolean>('clipboardWrite', { text: value });
      return;
    } catch {
      // Fall through to Web Clipboard API if native action is unavailable in a preview harness.
    }
  }
  if (typeof window !== 'undefined' && window.yzqxy?.clipboard?.writeText) {
    await window.yzqxy.clipboard.writeText(value);
    return;
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return;
    } catch {
      // Fall through to execCommand fallback below.
    }
  }
  if (typeof document !== 'undefined') {
    const area = document.createElement('textarea');
    area.value = value;
    area.setAttribute('readonly', 'true');
    area.style.position = 'fixed';
    area.style.left = '-9999px';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    if (ok) return;
  }
  throw new Error('无法写入剪贴板，请手动复制');
}

export async function readClipboardText(): Promise<string> {
  if (isNativeMobile) {
    try {
      const value = await command<string>('clipboardRead');
      return typeof value === 'string' ? value : '';
    } catch {
      // Fall through to Web Clipboard API.
    }
  }
  if (typeof window !== 'undefined' && window.yzqxy?.clipboard?.readText) {
    const value = await window.yzqxy.clipboard.readText();
    return typeof value === 'string' ? value : '';
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
    return await navigator.clipboard.readText();
  }
  throw new Error('当前环境不支持自动读取剪贴板，请手动粘贴到输入框');
}
