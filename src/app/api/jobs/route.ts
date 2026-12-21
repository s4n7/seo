import { withAuth, jsonOk, jsonError } from '@/lib/api/helpers';
import { listJobs } from '@/lib/queue/enqueue';

export const dynamic = 'force-dynamic';

export const GET = withAuth(async ({ supabase, userId }) => {
  const jobs = await listJobs(supabase, userId, 30);
  return jsonOk({ jobs });
});
