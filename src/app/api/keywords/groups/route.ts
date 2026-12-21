import { z } from 'zod';
import { withAuth, parseBody, jsonOk, jsonError, audit } from '@/lib/api/helpers';
import { createKeywordGroup } from '@/lib/keywords/persist';

export const dynamic = 'force-dynamic';

const createSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(400).optional().nullable(),
});

export const POST = withAuth(
  async (ctx) => {
    const { data, error } = await parseBody(ctx.request, createSchema);
    if (error) return error;
    const id = await createKeywordGroup(ctx.supabase, ctx.userId, data.name, data.description ?? undefined);
    if (!id) return jsonError('Could not create the keyword group.', 400);
    await audit(ctx, 'keywords.group.create', 'keyword_group', id, { name: data.name });
    return jsonOk({ id }, 201);
  },
  { rateLimitAction: 'projects.write', mutating: true }
);

export const GET = withAuth(async ({ supabase, userId }) => {
  const { data } = await supabase.from('keyword_groups').select('*').eq('user_id', userId).order('created_at');
  return jsonOk({ groups: data ?? [] });
});
