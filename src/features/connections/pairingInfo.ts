export type PairingKind = 'collaboration' | 'playlist';

export type ParsedPairingInfo = {
  address: string;
  addresses: string[];
  code: string;
};

const PRIVATE_LAN_HOST_PORT = /^(?:http:\/\/)?((?:\d{1,3}\.){3}\d{1,3}):(\d{1,5})(?:\/.*)?$/i;

export function normalizeLanAddress(raw: string): string | null {
  const match = raw.trim().match(PRIVATE_LAN_HOST_PORT);
  if (!match) return null;
  const octets = match[1].split('.').map(Number);
  if (octets.length !== 4 || octets.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  const port = Number(match[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  const isPrivate =
    octets[0] === 10 ||
    (octets[0] === 192 && octets[1] === 168) ||
    (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31);
  if (!isPrivate) return null;
  return `${octets.join('.')}:${port}`;
}

function lanPriority(address: string): number {
  const [ip] = address.split(':');
  const [a, b] = ip.split('.').map(Number);
  if (a === 192 && b === 168) {
    // Deprioritize common host-only / ICS virtual subnets (VirtualBox .56, Windows hotspot .137)
    const third = Number(ip.split('.')[2]);
    if (third === 56 || third === 137) return 3;
    return 0;
  }
  if (a === 10) return 1;
  return 2;
}

export function rankLanAddresses(addresses: string[]): string[] {
  const seen = new Set<string>();
  const valid: string[] = [];
  for (const item of addresses) {
    const normalized = normalizeLanAddress(item);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      valid.push(normalized);
    }
  }
  return valid.sort((left, right) => lanPriority(left) - lanPriority(right));
}

function validCode(raw: string, kind: PairingKind): string | null {
  const trimmed = raw.trim();
  if (kind === 'playlist') {
    return /^[0-9a-fA-F]{16}$/.test(trimmed) ? trimmed.toLowerCase() : null;
  }
  return /^\d{6}$/.test(trimmed) ? trimmed : null;
}

export function formatPairingInfo(options: {
  addresses: string[];
  code: string;
  kind?: PairingKind;
}): string {
  const kind = options.kind ?? 'collaboration';
  const ranked = rankLanAddresses(options.addresses);
  const code = validCode(options.code, kind);
  if (!ranked.length || !code) return '';
  const primary = ranked[0];
  const extras = ranked.slice(0, 4);
  const params = new URLSearchParams({ addr: primary, code });
  if (extras.length > 1) params.set('addrs', extras.join(','));
  const scheme = kind === 'playlist' ? 'zenix://lan-playlist' : 'zenix://pair';
  const title = kind === 'playlist' ? 'Zenix歌单迁移' : 'Zenix设备配对';
  return `${title}\n地址: ${primary}\n配对码: ${code}\n${scheme}?${params.toString()}`;
}

function collectAddressesFromText(raw: string): string[] {
  const matches = raw.match(/(?:http:\/\/)?(?:\d{1,3}\.){3}\d{1,3}:\d{1,5}/gi) ?? [];
  return rankLanAddresses(matches);
}

export function parsePairingInfo(raw: string, kind: PairingKind = 'collaboration'): ParsedPairingInfo | null {
  const text = String(raw ?? '').trim();
  if (!text) return null;

  // 1. Try zenix:// URI (preferred structured payload)
  const uriMatch = text.match(/zenix:\/\/(?:pair|lan-playlist)\?[^\s"'<>]+/i);
  if (uriMatch) {
    try {
      const parsed = new URL(uriMatch[0]);
      const code = validCode(parsed.searchParams.get('code') ?? '', kind);
      const candidates = [
        parsed.searchParams.get('addr') ?? '',
        parsed.searchParams.get('address') ?? '',
        ...(parsed.searchParams.get('addrs') ?? '').split(','),
      ];
      const addresses = rankLanAddresses(candidates);
      if (addresses.length && code) {
        return { address: addresses[0], addresses, code };
      }
    } catch {
      // Fall through to JSON / freeform parser.
    }
  }

  // 2. Try JSON payload
  if (text.startsWith('{') && text.endsWith('}')) {
    try {
      const data = JSON.parse(text) as Record<string, unknown>;
      const code = validCode(String(data.code ?? ''), kind);
      const list = [
        ...(typeof data.address === 'string' ? [data.address] : []),
        ...(typeof data.addr === 'string' ? [data.addr] : []),
        ...(Array.isArray(data.addresses) ? data.addresses.map(String) : []),
      ];
      const addresses = rankLanAddresses(list);
      if (addresses.length && code) {
        return { address: addresses[0], addresses, code };
      }
    } catch {
      // Fall through to freeform parser.
    }
  }

  // 3. Freeform text containing LAN IP:port and pairing code
  const addresses = collectAddressesFromText(text);
  if (!addresses.length) return null;

  const stripped = text.replace(/(?:http:\/\/)?(?:\d{1,3}\.){3}\d{1,3}:\d{1,5}/gi, ' ');
  let code: string | null = null;
  if (kind === 'playlist') {
    const labeled = stripped.match(/(?:配对码|code)\s*[:：=]?\s*([0-9a-fA-F]{16})\b/i);
    const bare = stripped.match(/\b([0-9a-fA-F]{16})\b/);
    code = validCode(labeled?.[1] ?? bare?.[1] ?? '', kind);
  } else {
    const labeled = stripped.match(/(?:配对码|code)\s*[:：=]?\s*(\d{6})\b/i);
    const bare = stripped.match(/(?<!\d)(\d{6})(?!\d)/);
    code = validCode(labeled?.[1] ?? bare?.[1] ?? '', kind);
  }
  if (!code) return null;

  return { address: addresses[0], addresses, code };
}

export type NetworkFailure = {failure:'network';message:string};
export async function pairCandidates<T extends {phase:string}>(addresses:string[], connect:(address:string)=>Promise<T|NetworkFailure>) {
  let message = '连接失败，请检查电脑地址和局域网状态';
  for (const address of addresses) {
    // Both IPC bridges preserve this value. Authentication and protocol errors reject immediately.
    const result = await connect(address);
    if ('failure' in result) { message = result.message; continue; }
    return {address,result};
  }
  throw new Error(message);
}
