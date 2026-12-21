import { createServerSupabaseClient } from '@/lib/supabase/server';
import { asJson } from '@/lib/supabase/json';

/**
 * Audit logging. Also powers DB-backed rate limiting (see rate-limit.ts).
 * Failures are non-fatal: an unavailable log must not break a request,
 * but we surface them with console.error.
 */
export interface AuditEntry {
  userId: string | null;
  action: string;
  resourceType?: string | null;
  resourceId?: string | null;
  metadata?: Record<string, unknown>;
  request?: Request;
}

export async function logAudit(entry: AuditEntry): Promise<void> {
  try {
    const supabase = await createServerSupabaseClient();
    const ip =
      entry.request?.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
      entry.request?.headers.get('x-real-ip') ??
      null;
    const userAgent = entry.request?.headers.get('user-agent') ?? null;
    const { error } = await supabase.from('audit_logs').insert({
      user_id: entry.userId,
      action: entry.action,
      resource_type: entry.resourceType ?? null,
      resource_id: entry.resourceId ?? null,
      ip,
      user_agent: userAgent,
      metadata: asJson(entry.metadata ?? {}),
    });
    if (error) console.error('audit log insert failed:', error.message);
  } catch (e) {
    console.error('audit log failed:', e instanceof Error ? e.message : e);
  }
}
