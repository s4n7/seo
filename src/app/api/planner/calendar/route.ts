import { z } from 'zod';
import { withAuth, parseBody, jsonOk, jsonError, audit } from '@/lib/api/helpers';
import { checkCannibalization, canTransition, CONTENT_STATUSES, STATUS_TRANSITIONS, type ContentStatus } from '@/lib/planner';
import { asJson } from '@/lib/supabase/json';

export const dynamic = 'force-dynamic';

export const GET = withAuth(async ({ supabase, userId }) => {
  const { data, error } = await supabase
    .from('content_calendar')
    .select('*')
    .eq('user_id', userId)
    .order('due_date', { ascending: false, nullsFirst: false })
    .limit(300);
  if (error) return jsonError(error.message, 400);
  return jsonOk({
    items: data ?? [],
    statuses: CONTENT_STATUSES,
    transitions: STATUS_TRANSITIONS,
  });
});

const createSchema = z.object({
  title: z.string().min(1).max(200),
  targetKeyword: z.string().max(120).optional().nullable(),
  supportingKeywords: z.array(z.string().max(120)).max(30).optional(),
  status: z.enum(CONTENT_STATUSES as unknown as [ContentStatus, ...ContentStatus[]]).optional(),
  clusterId: z.string().uuid().optional().nullable(),
  projectId: z.string().uuid().optional().nullable(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  priority: z.enum(['P1', 'P2', 'P3']).optional().nullable(),
  notes: z.string().max(4000).optional().nullable(),
  assignedUrl: z.string().max(2000).optional().nullable(),
});

export const POST = withAuth(
  async (ctx) => {
    const { data, error } = await parseBody(ctx.request, createSchema);
    if (error) return error;

    // Cannibalization guard BEFORE assigning a keyword (spec §11).
    let warning = null;
    if (data.targetKeyword) {
      const { data: existing } = await ctx.supabase
        .from('content_calendar')
        .select('id, title, status, target_keyword, assigned_url')
        .eq('user_id', ctx.userId)
        .neq('title', data.title);
      warning = checkCannibalization(data.targetKeyword, existing ?? []);
    }

    const { data: item, error: insertError } = await ctx.supabase
      .from('content_calendar')
      .insert({
        user_id: ctx.userId,
        project_id: data.projectId ?? null,
        cluster_id: data.clusterId ?? null,
        title: data.title,
        target_keyword: data.targetKeyword ?? null,
        supporting_keywords: asJson(data.supportingKeywords ?? []),
        status: data.status ?? 'idea',
        assigned_url: data.assignedUrl ?? null,
        due_date: data.dueDate ?? null,
        priority: data.priority ?? null,
        notes: warning ? `⚠ Cannibalization warning: ${warning.reason}` : (data.notes ?? null),
      })
      .select('id')
      .single();
    if (insertError || !item) return jsonError(insertError?.message ?? 'Could not create the calendar item.', 400);

    await audit(ctx, 'planner.calendar.create', 'calendar', item.id, { title: data.title });
    return jsonOk({ id: item.id, cannibalizationWarning: warning }, 201);
  },
  { rateLimitAction: 'projects.write', mutating: true }
);

const checkSchema = z.object({ keyword: z.string().min(2).max(120) });

/** Standalone cannibalization check endpoint for the UI. */
export const PUT = withAuth(async (ctx) => {
  const { data, error } = await parseBody(ctx.request, checkSchema);
  if (error) return error;
  const { data: existing } = await ctx.supabase
    .from('content_calendar')
    .select('id, title, status, target_keyword, assigned_url')
    .eq('user_id', ctx.userId);
  const warning = checkCannibalization(data.keyword, existing ?? []);
  return jsonOk({ warning });
});
