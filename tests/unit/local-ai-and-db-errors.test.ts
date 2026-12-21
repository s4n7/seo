import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { isMissingMigrationsError, jsonDbError } from '@/lib/api/helpers';
import { isGlmConfigured, isLocalAiMode, glmChat } from '@/lib/ai/glm-client';

describe('missing-migration detection (PGRST205 schema cache)', () => {
  it('recognizes the PostgREST schema-cache error by code', () => {
    expect(isMissingMigrationsError({ code: 'PGRST205', message: 'Could not find the table \'public.audits\' in the schema cache' })).toBe(true);
  });

  it('recognizes it by message when the code is absent', () => {
    expect(isMissingMigrationsError({ message: 'Could not find the table public.keywords in the schema cache' })).toBe(true);
  });

  it('does not match unrelated DB errors', () => {
    expect(isMissingMigrationsError({ code: '23505', message: 'duplicate key value violates unique constraint' })).toBe(false);
    expect(isMissingMigrationsError({ message: 'row-level security policy violation' })).toBe(false);
  });

  it('handles null/undefined errors', () => {
    expect(isMissingMigrationsError(null)).toBe(false);
    expect(isMissingMigrationsError(undefined)).toBe(false);
  });

  it('jsonDbError returns 503 + actionable payload for missing migrations', async () => {
    const res = jsonDbError({ code: 'PGRST205', message: 'Could not find the table \'public.audits\' in the schema cache' }, 'Could not create the audit.');
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.code).toBe('MIGRATIONS_NOT_APPLIED');
    expect(body.error).toMatch(/migrations are not applied/i);
    expect(body.detail).toMatch(/supabase\/migrations/i);
    expect(body.detail).toMatch(/supabase db push/i);
  });

  it('jsonDbError falls back to the normal message for other errors', async () => {
    const res = jsonDbError({ code: '23505', message: 'duplicate key' }, 'Could not create the audit.');
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe('Could not create the audit.');
    expect(body.code).toBeUndefined();
  });
});

describe('standalone keyless AI mode (local OpenAI-compatible endpoint)', () => {
  const originalKey = process.env.GLM_API_KEY;
  const originalUrl = process.env.GLM_BASE_URL;
  const originalModel = process.env.GLM_MODEL;

  beforeEach(() => {
    delete process.env.GLM_API_KEY;
    process.env.GLM_BASE_URL = 'http://localhost:11434/v1';
    process.env.GLM_MODEL = 'qwen2.5:7b';
  });

  afterEach(() => {
    if (originalKey) process.env.GLM_API_KEY = originalKey;
    else delete process.env.GLM_API_KEY;
    if (originalUrl) process.env.GLM_BASE_URL = originalUrl;
    else delete process.env.GLM_BASE_URL;
    if (originalModel) process.env.GLM_MODEL = originalModel;
    else delete process.env.GLM_MODEL;
    vi.restoreAllMocks();
  });

  it('is configured with a base URL and no key (local mode)', () => {
    expect(isGlmConfigured()).toBe(true);
    expect(isLocalAiMode()).toBe(true);
  });

  it('sends requests to the local endpoint WITHOUT an Authorization header', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }), { status: 200 })
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await glmChat([{ role: 'user', content: 'hi' }], { retries: 0 });
    expect(result.content).toBe('{"ok":true}');

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://localhost:11434/v1/chat/completions');
    expect((init.headers as Record<string, string>).authorization).toBeUndefined();
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe('qwen2.5:7b');
  });

  it('is NOT configured when both key and base URL are missing', () => {
    delete process.env.GLM_BASE_URL;
    expect(isGlmConfigured()).toBe(false);
    expect(isLocalAiMode()).toBe(false);
  });

  it('cloud mode (key set) is not local mode', () => {
    process.env.GLM_API_KEY = 'cloud-key';
    delete process.env.GLM_BASE_URL;
    expect(isGlmConfigured()).toBe(true);
    expect(isLocalAiMode()).toBe(false);
  });
});
