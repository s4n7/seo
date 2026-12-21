/**
 * GLM API client (primary AI provider, spec §3/§14).
 *
 * OpenAI-compatible chat-completions endpoint, fully configurable:
 *   GLM_API_KEY, GLM_BASE_URL, GLM_MODEL
 * Implements timeouts, exponential-backoff retries, a per-instance
 * concurrency limit and robust structured-JSON extraction.
 * When no key is configured, agents throw GlmNotConfiguredError and the
 * application degrades gracefully (features marked "AI unavailable").
 */

export class GlmNotConfiguredError extends Error {
  constructor() {
    super('GLM API key is not configured. AI-powered analysis is unavailable.');
    this.name = 'GlmNotConfiguredError';
  }
}

export class GlmRequestError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    public readonly retryable: boolean = false
  ) {
    super(message);
    this.name = 'GlmRequestError';
  }
}

export interface GlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface GlmCallOptions {
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  retries?: number;
  jsonMode?: boolean;
}

export interface GlmResponse {
  content: string;
  usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number };
  model: string;
}

const DEFAULT_TIMEOUT = 90_000;
const DEFAULT_RETRIES = 2;
const MAX_CONCURRENT = 4;

let inFlight = 0;
const waitQueue: (() => void)[] = [];

async function acquireSlot(): Promise<void> {
  if (inFlight < MAX_CONCURRENT) {
    inFlight++;
    return;
  }
  await new Promise<void>((resolve) => waitQueue.push(resolve));
  inFlight++;
}

function releaseSlot(): void {
  inFlight--;
  const next = waitQueue.shift();
  if (next) next();
}

/**
 * AI is considered configured when EITHER a GLM_API_KEY is set (cloud) OR a
 * GLM_BASE_URL is provided (standalone mode: any OpenAI-compatible local
 * server such as Ollama / LM Studio / vLLM — no key required).
 */
export function isGlmConfigured(): boolean {
  return Boolean(process.env.GLM_API_KEY || process.env.GLM_BASE_URL);
}

export function isLocalAiMode(): boolean {
  return !process.env.GLM_API_KEY && Boolean(process.env.GLM_BASE_URL);
}

export function glmModel(): string {
  return process.env.GLM_MODEL || 'glm-4.5';
}

export function glmBaseUrl(): string {
  return (process.env.GLM_BASE_URL || 'https://open.bigmodel.cn/api/paas/v4').replace(/\/+$/, '');
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function callOnce(messages: GlmMessage[], opts: GlmCallOptions): Promise<GlmResponse> {
  const apiKey = process.env.GLM_API_KEY;
  // Cloud mode needs a key; standalone mode (custom GLM_BASE_URL) runs keyless.
  if (!apiKey && !process.env.GLM_BASE_URL) throw new GlmNotConfiguredError();

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), opts.timeoutMs ?? DEFAULT_TIMEOUT);

  try {
    const res = await fetch(`${glmBaseUrl()}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: opts.jsonMode ? `${glmModel()}` : glmModel(),
        messages,
        temperature: opts.temperature ?? 0.3,
        max_tokens: opts.maxTokens ?? 4096,
        ...(opts.jsonMode ? { response_format: { type: 'json_object' } } : {}),
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      const retryable = res.status === 429 || res.status >= 500;
      throw new GlmRequestError(`GLM API error ${res.status}: ${body.slice(0, 300)}`, res.status, retryable);
    }

    const data = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    };
    const content = data.choices?.[0]?.message?.content;
    if (typeof content !== 'string') {
      throw new GlmRequestError('GLM returned an empty completion', 200, true);
    }
    return {
      content,
      usage: {
        promptTokens: data.usage?.prompt_tokens,
        completionTokens: data.usage?.completion_tokens,
        totalTokens: data.usage?.total_tokens,
      },
      model: glmModel(),
    };
  } catch (e) {
    if (e instanceof GlmRequestError) throw e;
    if (e instanceof Error && e.name === 'AbortError') {
      throw new GlmRequestError('GLM request timed out', 408, true);
    }
    throw new GlmRequestError(`GLM request failed: ${e instanceof Error ? e.message : String(e)}`, undefined, true);
  } finally {
    clearTimeout(timeout);
  }
}

export async function glmChat(messages: GlmMessage[], opts: GlmCallOptions = {}): Promise<GlmResponse> {
  await acquireSlot();
  try {
    const retries = opts.retries ?? DEFAULT_RETRIES;
    let lastError: GlmRequestError | null = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        return await callOnce(messages, opts);
      } catch (e) {
        if (e instanceof GlmNotConfiguredError) throw e;
        const err = e as GlmRequestError;
        lastError = err;
        if (!err.retryable || attempt === retries) throw err;
        await sleep(800 * 2 ** attempt + Math.random() * 400);
      }
    }
    throw lastError ?? new GlmRequestError('GLM request failed');
  } finally {
    releaseSlot();
  }
}

/**
 * Extracts the first balanced JSON object/array from a model response.
 * Handles markdown fences and leading/trailing prose.
 */
export function extractJson(text: string): unknown {
  let t = text.trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) t = fence[1].trim();

  const start = t.search(/[{[]/);
  if (start === -1) throw new GlmRequestError('Response contains no JSON');
  const open = t[start];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < t.length; i++) {
    const ch = t[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) {
        const slice = t.slice(start, i + 1);
        try {
          return JSON.parse(slice);
        } catch {
          throw new GlmRequestError('Response JSON is malformed');
        }
      }
    }
  }
  throw new GlmRequestError('Response JSON is truncated or unbalanced');
}

/** Convenience: chat + extract + validate JSON in one call. */
export async function glmJson<T>(
  messages: GlmMessage[],
  parse: (raw: unknown) => T,
  opts: GlmCallOptions = {}
): Promise<T> {
  const res = await glmChat(messages, { ...opts, jsonMode: true });
  return parse(extractJson(res.content));
}

/** Connection test used by the Integrations page. */
export async function glmTestConnection(): Promise<{ ok: boolean; message: string; model?: string }> {
  if (!isGlmConfigured()) {
    return {
      ok: false,
      message:
        'AI is not configured. Set GLM_API_KEY for cloud GLM, or set GLM_BASE_URL to any local OpenAI-compatible server ' +
        '(e.g. Ollama: http://localhost:11434/v1) to run fully standalone and keyless. Without AI, the platform still works in deterministic mode.',
    };
  }
  try {
    const res = await glmChat(
      [
        { role: 'system', content: 'Reply with a single JSON object: {"status":"ok"}' },
        { role: 'user', content: 'Connection test' },
      ],
      { maxTokens: 32, timeoutMs: 30_000, retries: 0, jsonMode: true }
    );
    const parsed = extractJson(res.content) as { status?: string };
    if (parsed.status === 'ok') return { ok: true, message: `Connected to ${glmModel()}`, model: res.model };
    return { ok: true, message: `Connected (response: ${res.content.slice(0, 60)})`, model: res.model };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'Unknown GLM error' };
  }
}
