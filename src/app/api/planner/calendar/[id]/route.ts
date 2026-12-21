import { z } from 'zod';
import { withAuth, parseBody, jsonOk, jsonError, audit } from '@/lib/api/helpers';
import { canTransition, checkCannibalization, CONTENT_STATUSES, type ContentStatus } from '@/lib/planner';
import { asJson } from '@/lib/supabase/json';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }> };

const patchSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  targetKeyword: z.string().max(120).optional().nullable(),
  supportingKeywords: z.array(z.string().max(120)).max(30).optional(),
  status: z.enum(CONTENT_STATUSES as unknown as [ContentStatus, ...ContentStatus[]]).optional(),
  clusterId: z.string().uuid().optional().nullable(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  priority: z.enum(['P1', 'P2', 'P3']).optional().nullable(),
  notes: z.string().max(4000).optional().nullable(),
  assignedUrl: z.string().max(2000).optional().nullable(),
});

export async function PATCH(request: Request, context: RouteContext) {
  const { id } = await context.params;
  return withAuth(
    async (ctx) => {
      const { data, error } = await parseBody(ctx.request, patchSchema);
      if (error) return error;

      const { data: item } = await ctx.supabase
        .from('content_calendar')
        .select('id, status, target_keyword, title')
        .eq('id', id)
        .eq('user_id', ctx.userId)
        .maybeSingle();
      if (!item) return jsonError('Calendar item not found', 404);

      // Status workflow validation.
      if (data.status && data.status !== item.status) {
        if (!canTransition(item.status as ContentStatus, data.status)) {
          return jsonError(
            `Invalid status transition: "${item.status}" → "${data.status}". Allowed: ${JSON.stringify(
              (await import('@/lib/planner')).STATUS_TRANSITIONS[item.status as ContentStatus]
            )}`,
            422
          );
        }
      }

      // Cannibalization guard when changing/setting the target keyword.
      let warning = null;
      if (data.targetKeyword !== undefined && data.targetKeyword) {
        const { data: existing } = await ctx.supabase
          .from('content_calendar')
          .select('id, title, status, target_keyword, assigned_url')
          .eq('user_id', ctx.userId)
          .neq('id', id);
        warning = checkCannibalization(data.targetKeyword, existing ?? []);
      }

      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (data.title !== undefined) patch.title = data.title;
      if (data.targetKeyword !== undefined) patch.target_keyword = data.targetKeyword;
      if (data.supportingKeywords !== undefined) patch.supporting_keywords = asJson(data.supportingKeywords);
      if (data.status !== undefined) patch.status = data.status;
      if (data.clusterId !== undefined) patch.cluster_id = data.clusterId;
      if (data.dueDate !== undefined) patch.due_date = data.dueDate;
      if (data.priority !== undefined) patch.priority = data.priority;
      if (data.notes !== undefined) patch.notes = warning ? `${data.notes ?? ''}\n\n⚠ ${warning.reason}` : data.notes;
      if (data.assignedUrl !== undefined) patch.assigned_url = data.assignedUrl;

      const { data: updated, error: updateError } = await ctx.supabase
        .from('content_calendar')
        .update(patch as never)
        .eq('id', id)
        .eq('user_id', ctx.userId)
        .select('id, title, status, target_keyword, due_date, priority, notes, cluster_id, assigned_url')
        .single();
      if (updateError || !updated) return jsonError('Update failed', 400);

      await audit(ctx, 'planner.calendar.update', 'calendar', id, { status: data.status });
      return jsonOk({ item: updated, cannibalizationWarning: warning });
    },
    { rateLimitAction: 'projects.write', mutating: true }
  )(request);
}

export async function DELETE(request: Request, context: RouteContext) {
  const { id } = await context.params;
  return withAuth(async ({ supabase, userId }) => {
    const { error } = await supabase.from('content_calendar').delete().eq('id', id).eq('user_id', userId);
    if (error) return jsonError(error.message, 400);
    return jsonOk({ deleted: true });
  })(request);
}
