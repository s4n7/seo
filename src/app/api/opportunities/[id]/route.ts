import { z } from 'zod';
import { withAuth, parseBody, jsonOk, jsonError, audit } from '@/lib/api/helpers';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }> };

const patchSchema = z.object({
  status: z.enum(['open', 'accepted', 'rejected', 'done']),
});

export async function PATCH(request: Request, context: RouteContext) {
  const { id } = await context.params;
  return withAuth(
    async (ctx) => {
      const { data, error } = await parseBody(ctx.request, patchSchema);
      if (error) return error;
      const { data: updated, error: updateError } = await ctx.supabase
        .from('opportunities')
        .update({ status: data.status, updated_at: new Date().toISOString() })
        .eq('id', id)
        .eq('user_id', ctx.userId)
        .select('id')
        .single();
      if (updateError || !updated) return jsonError('Opportunity not found', 404);
      await audit(ctx, 'opportunities.status', 'opportunity', id, { status: data.status });
      return jsonOk({ updated: true });
    },
    { mutating: true }
  )(request);
}

export async function DELETE(request: Request, context: RouteContext) {
  const { id } = await context.params;
  return withAuth(async ({ supabase, userId }) => {
    const { error } = await supabase.from('opportunities').delete().eq('id', id).eq('user_id', userId);
    if (error) return jsonError(error.message, 400);
    return jsonOk({ deleted: true });
  })(request);
}
