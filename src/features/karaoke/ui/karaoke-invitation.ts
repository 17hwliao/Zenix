import { parseKaraokeAddress } from '../lan/secure-channel';

export const KARAOKE_INVITE_ADDRESS_LIMIT = 128;
export const KARAOKE_INVITE_LINK_SCHEME = 'zenix://karaoke-join';
const KARAOKE_INVITE_MAX_LENGTH = 4096;
const INVITE_LINK_PATTERN = /zenix:\/\/karaoke-join\?[^\s"'<>，。！？；）】》]+/iu;

export function formatKaraokeInviteLink(address: string, roomCode: string): string {
  const parsed = parseKaraokeAddress(address);
  const params = new URLSearchParams();
  params.set('addr', parsed.endpoint);
  params.set('key', parsed.publicKey);
  const normalizedCode = roomCode.replace(/\D/gu, '').slice(0, 6);
  if (/^\d{6}$/u.test(normalizedCode)) params.set('code', normalizedCode);
  return `${KARAOKE_INVITE_LINK_SCHEME}?${params.toString()}`;
}

export function formatKaraokeInviteText(address: string, roomCode: string): string {
  return `地址：${address}\n房号：${roomCode}`;
}

export function formatKaraokeInviteMessage(
  address: string,
  roomCode: string,
  options?: { hostName?: string; passwordRequired?: boolean },
): string {
  const link = formatKaraokeInviteLink(address, roomCode);
  const lines = ['Zenix 局域网 K 歌房间邀请'];
  if (options?.hostName?.trim()) lines.push(`房主：${options.hostName.trim()}`);
  lines.push(`房号：${roomCode}`);
  if (options?.passwordRequired) lines.push('提示：该房间设有口令，请向房主获取口令');
  lines.push(`邀请链接：${link}`);
  lines.push('复制上方链接或整段文字，打开 Zenix「歌曲 PK → 加入房间」粘贴即可加入。');
  return lines.join('\n');
}

function readKaraokeInviteLink(text: string): { address: string; roomCode?: string } | null {
  const match = INVITE_LINK_PATTERN.exec(text);
  if (!match) return null;
  const queryStart = match[0].indexOf('?');
  if (queryStart < 0) return null;
  const params = new URLSearchParams(match[0].slice(queryStart + 1));
  const addr = params.get('addr')?.replace(/：/gu, ':').trim() ?? '';
  const key = params.get('key')?.trim() ?? '';
  const rawAddress = addr && key ? `${addr}#${key}` : (params.get('address')?.replace(/：/gu, ':').trim() ?? '');
  if (!rawAddress || rawAddress.length > KARAOKE_INVITE_ADDRESS_LIMIT) return null;
  let parsed: ReturnType<typeof parseKaraokeAddress>;
  try {
    parsed = parseKaraokeAddress(rawAddress);
  } catch {
    return null;
  }
  const code = params.get('code')?.trim();
  const roomCode = code && /^\d{6}$/u.test(code) ? code : undefined;
  return { address: `${parsed.endpoint}#${parsed.publicKey}`, ...(roomCode ? { roomCode } : {}) };
}

export function readKaraokeInviteText(text: string): { address: string; roomCode?: string } | null {
  if (typeof text !== 'string' || !text.trim() || text.length > KARAOKE_INVITE_MAX_LENGTH) return null;

  const fromLink = readKaraokeInviteLink(text);
  if (fromLink) return fromLink;

  const lines = text.trim().split(/\r?\n/u);
  let address: string | undefined;
  let roomCode: string | undefined;

  for (const line of lines) {
    const code = line.trim().match(/^(?:(?:六位)?(?:房间码|房间号|房号)\s*[：:]\s*)?(\d{6})$/u)?.[1];
    if (code) {
      if (roomCode && roomCode !== code) return null;
      roomCode = code;
      continue;
    }
    const candidate = line
      .replace(/^\s*(?:房主地址|局域网(?:连接)?地址|连接地址|地址)\s*[：:]\s*/u, '')
      .replace(/：/gu, ':')
      .trim();
    if (!candidate || candidate.length > KARAOKE_INVITE_ADDRESS_LIMIT) continue;
    let parsed: ReturnType<typeof parseKaraokeAddress>;
    try {
      parsed = parseKaraokeAddress(candidate);
    } catch {
      continue;
    }
    const canonical = `${parsed.endpoint}#${parsed.publicKey}`;
    if (address && address !== canonical) return null;
    address = canonical;
  }

  return address ? { address, ...(roomCode ? { roomCode } : {}) } : null;
}

export function extractKaraokeEndpoint(address: string): string {
  return address.split('#', 1)[0] || address;
}
