import { withAuth, jsonOk, jsonError } from '@/lib/api/helpers';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
  const { id } = await context.params;
  return withAuth(async ({ supabase, userId }) => {
    const { data: report, error } = await supabase.from('reports').select('*').eq('id', id).eq('user_id', userId).maybeSingle();
    if (error || !report) return jsonError('Report not found', 404);
    return jsonOk({ report });
  })(request);
}

export async function DELETE(request: Request, context: RouteContext) {
  const { id } = await context.params;
  return withAuth(async ({ supabase, userId }) => {
    const { error } = await supabase.from('reports').delete().eq('id', id).eq('user_id', userId);
    if (error) return jsonError(error.message, 400);
    return jsonOk({ deleted: true });
  })(request);
}
