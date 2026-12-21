import dns from 'dns/promises';
import net from 'net';

/**
 * SSRF protection for the URL crawler (spec §16).
 *
 * Rules:
 *  - Only http/https schemes.
 *  - Only ports 80 / 443 (or default).
 *  - Hostnames must not be localhost / *.localhost / IP literals in
 *    private, loopback, link-local, reserved or cloud-metadata ranges.
 *  - DNS resolution is validated: every A/AAAA record must be public.
 *  - Redirect destinations are revalidated by the fetcher.
 */

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'localhost6',
  'localhost6.localdomain6',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
]);

const PRIVATE_V4_CIDRS: [string, number][] = [
  ['0.0.0.0', 8], // "this" network
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local incl. cloud metadata 169.254.169.254
  ['172.16.0.0', 12],
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // TEST-NET-1
  ['192.168.0.0', 16],
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // TEST-NET-2
  ['203.0.113.0', 24], // TEST-NET-3
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved
];

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    const v = Number(p);
    if (!Number.isInteger(v) || v < 0 || v > 255) return null;
    n = n * 256 + v;
  }
  return n;
}

function inCidr(ipInt: number, cidrIp: string, prefix: number): boolean {
  const cidrInt = ipv4ToInt(cidrIp)!;
  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
  return (ipInt & mask) === (cidrInt & mask);
}

export function isPrivateIPv4(ip: string): boolean {
  const ipInt = ipv4ToInt(ip);
  if (ipInt === null) return true; // malformed => treat as blocked
  return PRIVATE_V4_CIDRS.some(([cidr, prefix]) => inCidr(ipInt, cidr, prefix));
}

export function isPrivateIPv6(ip: string): boolean {
  const lower = ip.toLowerCase().replace(/^\[|\]$/g, '');
  if (lower === '::' || lower === '::1') return true;
  if (lower.startsWith('fe80') || lower.startsWith('fec0')) return true; // link-local / site-local
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // unique local fc00::/7
  if (lower.startsWith('ff')) return true; // multicast
  if (lower.startsWith('2001:db8')) return true; // documentation
  // IPv4-mapped ::ffff:a.b.c.d
  const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateIPv4(mapped[1]);
  return false;
}

export function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) return isPrivateIPv4(ip);
  if (net.isIPv6(ip)) return isPrivateIPv6(ip);
  return true;
}

export class SsrfError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfError';
  }
}

export interface ParsedUrl {
  href: string;
  protocol: string;
  hostname: string;
  port: string;
  origin: string;
}

export function parseAndValidateUrl(raw: string): ParsedUrl {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new SsrfError('Invalid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new SsrfError(`Scheme "${url.protocol}" is not allowed (http/https only)`);
  }
  const port = url.port;
  if (port && port !== '80' && port !== '443') {
    throw new SsrfError(`Port ${port} is not allowed`);
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (BLOCKED_HOSTNAMES.has(host) || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new SsrfError(`Host "${host}" is not allowed`);
  }
  // IP-literal hosts are checked directly; hostnames are checked after DNS resolution.
  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw new SsrfError('Requests to private/reserved IP addresses are blocked');
    }
  }
  if (/[^\w.*-]/.test(url.hostname)) {
    throw new SsrfError('Invalid hostname');
  }
  return {
    href: url.href,
    protocol: url.protocol,
    hostname: host,
    port,
    origin: url.origin,
  };
}

/**
 * Resolves DNS and throws if any resolved address is private/reserved.
 * Prevents DNS-rebinding to internal addresses at resolution time.
 */
export async function assertResolvedAddressesArePublic(hostname: string): Promise<void> {
  if (net.isIP(hostname)) {
    if (isPrivateIp(hostname)) throw new SsrfError('Private IP blocked');
    return;
  }
  let addresses: { address: string; family: number }[];
  try {
    const result = await dns.lookup(hostname, { all: true, verbatim: true });
    addresses = result;
  } catch {
    throw new SsrfError(`DNS resolution failed for "${hostname}"`);
  }
  if (addresses.length === 0) {
    throw new SsrfError(`DNS returned no addresses for "${hostname}"`);
  }
  for (const { address } of addresses) {
    if (isPrivateIp(address)) {
      throw new SsrfError(`Resolved address ${address} for "${hostname}" is private/reserved and blocked`);
    }
  }
}
