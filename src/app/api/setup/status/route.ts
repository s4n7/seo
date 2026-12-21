import { withAuth, jsonOk, isMissingMigrationsError } from '@/lib/api/helpers';

export const dynamic = 'force-dynamic';

/**
 * Setup status: detects unapplied database migrations (the PostgREST
 * "schema cache" error) before the user hits a confusing failure, so the UI
 * can show an actionable setup banner.
 */
export const GET = withAuth(async ({ supabase }) => {
  // Probe two early tables (migrations 00001/00003). A head select with RLS
  // is allowed for authenticated users and returns no rows.
  const probes = await Promise.all([
    supabase.from('audits').select('id', { count: 'exact', head: true }).limit(1),
    supabase.from('users').select('id', { count: 'exact', head: true }).limit(1),
  ]);

  for (const { error } of probes) {
    if (isMissingMigrationsError(error as { code?: string; message?: string } | null)) {
      return jsonOk({
        migrationsApplied: false,
        hint:
          'Database migrations are not applied to this Supabase project. Run every SQL file from supabase/migrations/ in order (00001 → 00009): `npx supabase link --project-ref YOUR_REF && npx supabase db push`, or paste each file into the Supabase SQL editor. Verify the env vars point to the same project. See DEPLOYMENT.md → Local Setup → step 6.',
      });
    }
  }

  return jsonOk({ migrationsApplied: true, hint: null });
});
