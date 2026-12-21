import { withAuth, jsonOk, jsonError } from '@/lib/api/helpers';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
  const { id } = await context.params;
  return withAuth(async ({ supabase, userId }) => {
    const { data: audit, error } = await supabase.from('audits').select('*').eq('id', id).eq('user_id', userId).maybeSingle();
    if (error || !audit) return jsonError('Audit not found', 404);

    const [{ data: pages }, { data: issues }] = await Promise.all([
      supabase
        .from('audit_pages')
        .select('id, url, final_url, status_code, title, meta_description, h1, word_count, scores, canonical, robots_allowed, indexable')
        .eq('audit_id', id)
        .order('created_at')
        .limit(200),
      supabase
        .from('seo_issues')
        .select('*')
        .eq('audit_id', id)
        .order('severity')
        .limit(500),
    ]);

    // Page details require the join — fetch the requested page's full data.
    const url = new URL(request.url);
    const pageId = url.searchParams.get('pageId');
    let pageDetail: unknown = null;
    if (pageId) {
      const { data: detail } = await supabase.from('audit_pages').select('*').eq('id', pageId).eq('audit_id', id).maybeSingle();
      pageDetail = detail ?? null;
    }

    return jsonOk({ audit, pages: pages ?? [], issues: issues ?? [], pageDetail });
  })(request);
}

export async function DELETE(request: Request, context: RouteContext) {
  const { id } = await context.params;
  return withAuth(async ({ supabase, userId }) => {
    const { error } = await supabase.from('audits').delete().eq('id', id).eq('user_id', userId);
    if (error) return jsonError(error.message, 400);
    return jsonOk({ deleted: true });
  })(request);
}
