import { z } from 'zod';
import { withAuth, parseBody, jsonOk, jsonError, audit } from '@/lib/api/helpers';
import { listKeywords, saveKeyword, assignKeywordToGroup } from '@/lib/keywords/persist';

export const dynamic = 'force-dynamic';

const patchSchema = z.object({
  keywordId: z.string().uuid(),
  saved: z.boolean().optional(),
  keywordGroupId: z.string().uuid().optional().nullable(),
});

export const GET = withAuth(async ({ supabase, userId }) => {
  const keywords = await listKeywords(supabase, userId, { savedOnly: false, limit: 300 });
  const { data: groups } = await supabase.from('keyword_groups').select('id, name, description, created_at').eq('user_id', userId).order('created_at');
  return jsonOk({ keywords, groups: groups ?? [] });
});

export const PATCH = withAuth(
  async (ctx) => {
    const { data, error } = await parseBody(ctx.request, patchSchema);
    if (error) return error;

    if (data.saved !== undefined) {
      const ok = await saveKeyword(ctx.supabase, ctx.userId, data.keywordId, data.saved);
      if (!ok) return jsonError('Keyword not found', 404);
      await audit(ctx, 'keywords.save', 'keyword', data.keywordId, { saved: data.saved });
    }
    if (data.keywordGroupId !== undefined) {
      const ok = await assignKeywordToGroup(ctx.supabase, ctx.userId, data.keywordId, data.keywordGroupId);
      if (!ok) return jsonError('Keyword not found', 404);
      await audit(ctx, 'keywords.assign', 'keyword', data.keywordId, { groupId: data.keywordGroupId });
    }
    return jsonOk({ updated: true });
  },
  { rateLimitAction: 'projects.write', mutating: true }
);
