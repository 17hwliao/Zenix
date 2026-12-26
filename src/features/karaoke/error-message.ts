/** Native/IPC diagnostics stay in the runtime; the product surface uses actionable Chinese. */
export function karaokeErrorMessage(error: unknown, fallback = '暂时无法完成，请重试或更换歌曲。'): string {
  const raw = typeof error === 'string' ? error : error && typeof error === 'object' && 'message' in error ? String(error.message) : '';
  if (/ENOTFOUND|getaddrinfo|UnknownHostException|Unable to resolve host|DNS|域名.*解析/i.test(raw))
    return '音源暂时无法连接，未能获取歌曲音频。请更换音源、使用本地歌曲，或稍后重试。';
  if (/ETIMEDOUT|timeout|timed out|超时/i.test(raw)) return '请求超时，请检查网络后重试，也可以更换音源或使用本地歌曲。';
  if (/ECONN|Failed to fetch|fetch failed|network.*(?:error|failed)|网络请求失败/i.test(raw))
    return '连接已中断，请检查网络后重试，也可以更换音源或使用本地歌曲。';
  if (/NotAllowedError|PermissionDenied|permission denied|麦克风.*权限/i.test(raw)) return /仍可跟唱/u.test(raw)
    ? '麦克风未开启，仍可跟唱，本轮不计分。开启系统录音权限后可重新开始评分。'
    : '麦克风权限未开启，请在系统设置中允许录音后重试。';
  if (/ENOENT|No such file|FileNotFoundException/i.test(raw)) return '找不到需要的音频或分析文件，请重新选择本地歌曲，或检查客户端资源是否完整。';
  if (/CERT_|certificate|SSLHandshake|TLS/i.test(raw)) return '音源连接未通过安全校验，请更换可用音源后重试。';
  if (/AbortError|aborted|已取消/i.test(raw)) return '已取消操作，可以重新开始。';
  const message = raw.replace(/Error invoking remote method ['"][^'"]+['"]:\s*(?:Error:\s*)?/gi, '').replace(/^Error:\s*/i, '').trim();
  // Unknown diagnostic text, URLs, identifiers and stack traces must not leak into notices.
  return /[\u3400-\u9fff]/u.test(message) && !/[A-Za-z_]{3,}|https?:|[a-z0-9-]+\.(?:com|net|org|cn)\b|\n\s*at\s/i.test(message)
    ? message.slice(0, 240) : fallback;
}
