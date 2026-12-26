import {command} from '../../mobile/native';

export async function requestKaraokeMicrophonePermission(mobile: boolean, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  if (mobile) {
    const result = await command<{permitted: boolean}>('features', {operation: 'assistant', action: 'speechPermission'});
    signal?.throwIfAborted();
    if (!result.permitted) throw new DOMException('麦克风权限未开启', 'NotAllowedError');
  }
}
