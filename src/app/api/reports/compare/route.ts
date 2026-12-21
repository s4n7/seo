import { z } from 'zod';
import { withAuth, parseBody, jsonOk, jsonError } from '@/lib/api/helpers';
import { compareAudits } from '@/lib/reporting/builders';

export const dynamic = 'force-dynamic';

const compareSchema = z.object({
  auditIdA: z.string().uuid(),
  auditIdB: z.string().uuid(),
});

/** Historical comparison of two audits (spec §12.5). */
export const POST = withAuth(async (ctx) => {
  const { data, error } = await parseBody(ctx.request, compareSchema);
  if (error) return error;
  if (data.auditIdA === data.auditIdB) return jsonError('Select two different audits to compare.', 422);

  const comparison = await compareAudits(ctx.supabase, data.auditIdA, data.auditIdB, ctx.userId);
  if (!comparison) return jsonError('Audits not found', 404);
  return jsonOk({ comparison });
});
