import { NextResponse } from 'next/server';
import { z, type ZodType } from 'zod';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { checkRateLimit, rateLimitResponse } from '@/lib/security/rate-limit';
import { logAudit } from '@/lib/security/audit-log';
import { requireSameOrigin } from '@/lib/security/origin';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';

/**
 * Shared API route plumbing: authentication, CSRF, rate limiting,
 * validation, audit logging and safe error handling.
 */

export type AuthedContext = {
  supabase: SupabaseClient<Database>;
  userId: string;
  request: Request;
};

export type AuthedHandler = (ctx: AuthedContext) => Promise<Response | NextResponse>;

export function jsonError(message: string, status = 400, extra?: Record<string, unknown>): NextResponse {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export function jsonOk(data: unknown, status = 200): NextResponse {
  return NextResponse.json(data, { status });
}

/**
 * Wraps a route handler with: same-origin check (mutating verbs),
 * session auth, optional rate limit action, and safe error handling.
 */
export function withAuth(
  handler: AuthedHandler,
  opts: { rateLimitAction?: string; mutating?: boolean } = {}
) {
  return async (request: Request): Promise<NextResponse> => {
    try {
      const mutating = opts.mutating ?? request.method !== 'GET';
      if (mutating) {
        const originFailure = requireSameOrigin(request);
        if (originFailure) return originFailure as NextResponse;
      }

      const supabase = await createServerSupabaseClient();
      const { data } = await supabase.auth.getUser();
      const user = data.user;
      if (!user) return jsonError('Authentication required', 401);

      if (opts.rateLimitAction) {
        const limit = await checkRateLimit(user.id, opts.rateLimitAction);
        if (!limit.allowed) return rateLimitResponse(limit) as NextResponse;
      }

      const response = await handler({ supabase, userId: user.id, request });
      return response as NextResponse;
    } catch (e) {
      // Never leak stack traces or internals to clients.
      console.error('API error:', e instanceof Error ? e.message : e);
      return jsonError('An unexpected error occurred. Please try again.', 500);
    }
  };
}

export async function parseBody<T>(request: Request, schema: ZodType<T>): Promise<{ data: T; error?: undefined } | { data?: undefined; error: NextResponse }> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return { error: jsonError('Invalid JSON body') };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { error: jsonError(`Invalid input: ${issue?.path.join('.') || 'body'} — ${issue?.message ?? 'invalid'}`, 422) };
  }
  return { data: parsed.data };
}

export async function audit(ctx: AuthedContext, action: string, resourceType?: string | null, resourceId?: string | null, metadata?: Record<string, unknown>): Promise<void> {
  await logAudit({ userId: ctx.userId, action, resourceType: resourceType ?? undefined, resourceId: resourceId ?? undefined, metadata, request: ctx.request });
}

export const uuidSchema = z.string().uuid();

export async function routeParams(context: { params: Promise<Record<string, string>> }): Promise<Record<string, string>> {
  return context.params;
}
