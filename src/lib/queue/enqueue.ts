import type { Database } from '@/types/database';
import type { JobType } from '@/types/domain';
import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Background job queue (spec §17): persistent background_jobs rows processed
 * by the /api/cron/worker endpoint (Vercel Cron compatible). No indefinitely
 * running HTTP requests: each worker run processes a time-boxed batch.
 */

type Db = SupabaseClient<Database>;

export interface EnqueueOptions {
  maxAttempts?: number;
  runAt?: Date;
}

export async function enqueueJob(
  db: Db,
  job: { userId: string; projectId?: string | null; type: JobType; payload: Record<string, unknown> },
  options: EnqueueOptions = {}
): Promise<string | null> {
  const { data, error } = await db
    .from('background_jobs')
    .insert({
      user_id: job.userId,
      project_id: job.projectId ?? null,
      type: job.type,
      payload: job.payload as never,
      status: 'pending',
      attempts: 0,
      max_attempts: options.maxAttempts ?? 3,
      scheduled_at: (options.runAt ?? new Date()).toISOString(),
    })
    .select('id')
    .single();
  if (error) {
    console.error('enqueueJob failed:', error.message);
    return null;
  }
  return data?.id ?? null;
}

export async function getJob(db: Db, jobId: string, userId: string) {
  const { data } = await db.from('background_jobs').select('*').eq('id', jobId).eq('user_id', userId).maybeSingle();
  return data ?? null;
}

export async function listJobs(db: Db, userId: string, limit = 20) {
  const { data } = await db
    .from('background_jobs')
    .select('id, type, status, progress, progress_total, attempts, max_attempts, error, scheduled_at, started_at, completed_at, created_at, project_id')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(limit);
  return data ?? [];
}

export async function updateJobProgress(db: Db, jobId: string, progress: number, total?: number): Promise<void> {
  const patch: Database['public']['Tables']['background_jobs']['Update'] = { progress, updated_at: new Date().toISOString() };
  if (total !== undefined) patch.progress_total = total;
  await db.from('background_jobs').update(patch).eq('id', jobId);
}
