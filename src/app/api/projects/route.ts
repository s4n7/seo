import { z } from 'zod';
import { withAuth, parseBody, jsonOk, jsonError, audit } from '@/lib/api/helpers';
import { parseAndValidateUrl } from '@/lib/security/ssrf';

export const dynamic = 'force-dynamic';

const createSchema = z.object({
  name: z.string().min(1).max(120),
  url: z.string().min(4).max(2000),
  sitemap_url: z.string().max(2000).optional().nullable(),
  default_country: z.string().length(2).optional(),
  default_language: z.string().max(10).optional(),
  industry: z.string().max(80).optional().nullable(),
  notes: z.string().max(2000).optional().nullable(),
});

export const GET = withAuth(async ({ supabase, userId }) => {
  const { data, error } = await supabase
    .from('projects')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });
  if (error) return jsonError(error.message, 400);
  return jsonOk({ projects: data ?? [] });
});

export const POST = withAuth(
  async (ctx) => {
    const { data, error } = await parseBody(ctx.request, createSchema);
    if (error) return error;

    try {
      parseAndValidateUrl(data.url);
      if (data.sitemap_url) parseAndValidateUrl(data.sitemap_url);
    } catch (e) {
      return jsonError(e instanceof Error ? e.message : 'Invalid URL', 422);
    }

    const { data: project, error: insertError } = await ctx.supabase
      .from('projects')
      .insert({
        user_id: ctx.userId,
        name: data.name,
        url: data.url,
        sitemap_url: data.sitemap_url ?? null,
        default_country: data.default_country ?? 'US',
        default_language: data.default_language ?? 'en',
        industry: data.industry ?? null,
        notes: data.notes ?? null,
      })
      .select('id, name, url')
      .single();
    if (insertError || !project) return jsonError('Could not create the project.', 400);

    await audit(ctx, 'projects.create', 'project', project.id, { name: project.name });
    return jsonOk({ project }, 201);
  },
  { rateLimitAction: 'projects.write', mutating: true }
);
