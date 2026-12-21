import { assertResolvedAddressesArePublic, parseAndValidateUrl, SsrfError } from '@/lib/security/ssrf';

/**
 * SSRF-hardened HTTP fetcher for the audit crawler (spec §16).
 * - only http/https, ports 80/443
 * - DNS validated before every request and after every redirect hop
 * - max 5 redirects, 15s timeout, 2MB response cap
 * - per-domain concurrency limit and politeness delay
 */

export const CRAWLER_USER_AGENT = 'SEO-Intelligence-Platform/1.0 (+white-hat SEO auditing; respects robots.txt)';

export const DEFAULT_TIMEOUT_MS = 15_000;
export const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
export const MAX_REDIRECTS = 5;

export interface FetchResult {
  url: string; // final URL after redirects
  status: number;
  ok: boolean;
  headers: Record<string, string>;
  body: string;
  bodyBytes: number;
  truncated: boolean;
  redirectChain: string[];
  contentType: string | null;
}

export class FetchError extends Error {
  constructor(
    message: string,
    public readonly code: string
  ) {
    super(message);
    this.name = 'FetchError';
  }
}

async function readBodyWithCap(res: Response, maxBytes: number): Promise<{ text: string; bytes: number; truncated: boolean }> {
  const contentLength = Number(res.headers.get('content-length') ?? '0');
  if (contentLength > maxBytes) {
    throw new FetchError(`Response too large (${contentLength} bytes > ${maxBytes})`, 'response_too_large');
  }
  if (!res.body) {
    const text = await res.text();
    return { text: text.slice(0, maxBytes), bytes: text.length, truncated: text.length > maxBytes };
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (total + value.length > maxBytes) {
      chunks.push(value.subarray(0, Math.max(0, maxBytes - total)));
      total = maxBytes;
      truncated = true;
      await reader.cancel().catch(() => undefined);
      break;
    }
    chunks.push(value);
    total += value.length;
  }
  const buffer = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    buffer.set(c, offset);
    offset += c.length;
  }
  return { text: new TextDecoder('utf-8', { fatal: false }).decode(buffer), bytes: total, truncated };
}

export interface FetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  method?: 'GET' | 'HEAD';
  accept?: string;
  userAgent?: string;
}

/** Single hop fetch (no redirect following) with full SSRF revalidation. */
async function fetchOnce(url: string, opts: FetchOptions): Promise<Response> {
  const parsed = parseAndValidateUrl(url);
  await assertResolvedAddressesArePublic(parsed.hostname);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    return await fetch(parsed.href, {
      method: opts.method ?? 'GET',
      redirect: 'manual',
      headers: {
        'user-agent': opts.userAgent ?? CRAWLER_USER_AGENT,
        accept: opts.accept ?? 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'accept-language': 'en',
      },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch a URL following redirects, revalidating SSRF rules at each hop.
 * Throws FetchError/SsrfError on policy violations or network failures.
 */
export async function secureFetch(rawUrl: string, opts: FetchOptions = {}): Promise<FetchResult> {
  let currentUrl = rawUrl;
  const chain: string[] = [];
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let res: Response;
    try {
      res = await fetchOnce(currentUrl, opts);
    } catch (e) {
      if (e instanceof SsrfError) throw e;
      if (e instanceof Error && e.name === 'AbortError') {
        throw new FetchError(`Request to ${currentUrl} timed out`, 'timeout');
      }
      throw new FetchError(`Network error fetching ${currentUrl}: ${e instanceof Error ? e.message : String(e)}`, 'network_error');
    }

    const location = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && location) {
      chain.push(currentUrl);
      const next = new URL(location, currentUrl).href;
      // Revalidate the redirect destination (throws on private targets).
      parseAndValidateUrl(next);
      currentUrl = next;
      continue;
    }

    if (opts.method === 'HEAD') {
      const headers: Record<string, string> = {};
      res.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));
      return {
        url: currentUrl,
        status: res.status,
        ok: res.ok,
        headers,
        body: '',
        bodyBytes: 0,
        truncated: false,
        redirectChain: chain,
        contentType: res.headers.get('content-type'),
      };
    }

    const ct = res.headers.get('content-type') ?? '';
    if (!/text\/html|application\/xhtml|text\/plain|application\/xml|text\/xml|\/json|\/octet-stream/i.test(ct) && ct !== '') {
      // Binary types we have no reason to download.
      const headers: Record<string, string> = {};
      res.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));
      return {
        url: currentUrl,
        status: res.status,
        ok: res.ok,
        headers,
        body: '',
        bodyBytes: 0,
        truncated: false,
        redirectChain: chain,
        contentType: ct,
      };
    }

    const { text, bytes, truncated } = await readBodyWithCap(res, maxBytes);
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));
    return {
      url: currentUrl,
      status: res.status,
      ok: res.ok,
      headers,
      body: text,
      bodyBytes: bytes,
      truncated,
      redirectChain: chain,
      contentType: ct || null,
    };
  }
  throw new FetchError(`Too many redirects (> ${MAX_REDIRECTS})`, 'too_many_redirects');
}

/* ------------------------------------------------------------------ */
/* Per-domain politeness                                               */
/* ------------------------------------------------------------------ */

class DomainLimiter {
  private active = new Map<string, number>();
  private lastRequest = new Map<string, number>();

  async acquire(domain: string, maxConcurrent: number, minIntervalMs: number): Promise<void> {
    for (;;) {
      const active = this.active.get(domain) ?? 0;
      const last = this.lastRequest.get(domain) ?? 0;
      const since = Date.now() - last;
      if (active < maxConcurrent && since >= minIntervalMs) {
        this.active.set(domain, active + 1);
        this.lastRequest.set(domain, Date.now());
        return;
      }
      await new Promise((r) => setTimeout(r, Math.max(50, Math.min(500, minIntervalMs - since))));
    }
  }

  release(domain: string): void {
    const active = this.active.get(domain) ?? 1;
    this.active.set(domain, Math.max(0, active - 1));
  }
}

const limiter = new DomainLimiter();

export async function withDomainSlot<T>(domain: string, fn: () => Promise<T>, maxConcurrent = 2, minIntervalMs = 500): Promise<T> {
  await limiter.acquire(domain, maxConcurrent, minIntervalMs);
  try {
    return await fn();
  } finally {
    limiter.release(domain);
  }
}

/** Simple async map with a global concurrency cap. */
export async function mapWithConcurrency<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const i = cursor++;
      if (i >= items.length) return;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}
