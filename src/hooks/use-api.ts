'use client';

import * as React from 'react';

/**
 * Small fetch hook with loading/error states used across the dashboard.
 */

export interface ApiState<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  refresh: () => Promise<void>;
}

export function useApi<T>(url: string | null, options?: { pollMs?: number }): ApiState<T> {
  const [data, setData] = React.useState<T | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(url !== null);
  const mounted = React.useRef(true);

  const load = React.useCallback(async () => {
    if (!url) return;
    try {
      const res = await fetch(url);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (mounted.current) setError((body as { error?: string }).error ?? `Request failed (${res.status})`);
      } else {
        if (mounted.current) {
          setData(body as T);
          setError(null);
        }
      }
    } catch {
      if (mounted.current) setError('Network error — is the server running?');
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [url]);

  React.useEffect(() => {
    mounted.current = true;
    if (url) {
      void load();
    } else {
      setData(null);
      setError(null);
    }
    let timer: ReturnType<typeof setInterval> | undefined;
    if (url && options?.pollMs) timer = setInterval(() => void load(), options.pollMs);
    return () => {
      mounted.current = false;
      if (timer) clearInterval(timer);
    };
  }, [load, url, options?.pollMs]);

  return { data, error, loading, refresh: load };
}

export async function apiCall<T>(
  url: string,
  method: string,
  body?: unknown
): Promise<{ ok: boolean; data?: T; error?: string; detail?: string; code?: string }> {
  try {
    const res = await fetch(url, {
      method,
      headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = (await res.json().catch(() => ({}))) as { error?: string; detail?: string; code?: string };
    if (!res.ok) {
      return { ok: false, error: json.error ?? `Request failed (${res.status})`, detail: json.detail, code: json.code };
    }
    return { ok: true, data: json as T };
  } catch {
    return { ok: false, error: 'Network error' };
  }
}
