import type { Database } from '@/types/database';
import { runJobHandler, type JobRow, type JobOutcome } from './handlers';
import { createAdminClient } from '@/lib/supabase/admin';

/**
 * Worker core (spec §17). Jobs are claimed atomically via the
 * claim_background_jobs() Postgres function (FOR UPDATE SKIP LOCKED),
 * executed with a wall-clock budget per run, and retried with backoff.
 * Stale "processing" jobs are recovered automatically.
 *
 * Runs behind /api/cron/worker (CRON_SECRET protected, Vercel Cron compatible).
 */

const RUN_BUDGET_MS = 45_000; // stay under typical serverless timeouts
const MAX_JOBS_PER_RUN = 5;
const STALE_PROCESSING_MS = 10 * 60 * 1000;
const RETRY_BACKOFF_SECONDS = [60, 300, 900]; // 1min, 5min, 15min

export interface WorkerRunSummary {
  claimed: number;
  completed: number;
  failed: number;
  partiallyCompleted: number;
  retried: number;
  recovered: number;
  errors: string[];
}

interface ClaimedJob extends JobRow {
  attempts: number;
  max_attempts: number;
}

type Db = import('@supabase/supabase-js').SupabaseClient<Database>;

/** Claims pending (or due retry) jobs using the SQL function from migrations. */
async function claimJobs(db: Db, limit: number): Promise<ClaimedJob[]> {
  const { data, error } = await db.rpc('claim_background_jobs', { p_limit: limit });
  if (error) {
    console.error('claim_background_jobs failed:', error.message);
    return [];
  }
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    id: String(r.id),
    user_id: String(r.user_id),
    project_id: (r.project_id as string | null) ?? null,
    type: String(r.type),
    payload: (r.payload as Record<string, unknown>) ?? {},
    attempts: Number(r.attempts ?? 0),
    max_attempts: Number(r.max_attempts ?? 3),
  }));
}

/** Resets jobs stuck in processing (crashed worker / timeout recovery). */
async function recoverStaleJobs(db: Db): Promise<number> {
  const cutoff = new Date(Date.now() - STALE_PROCESSING_MS).toISOString();
  const { data, error } = await db.rpc('recover_stale_background_jobs', { p_cutoff: cutoff });
  if (error) {
    console.error('recover_stale_background_jobs failed:', error.message);
    return 0;
  }
  return Number(data ?? 0);
}

async function finalizeJob(db: Db, job: ClaimedJob, outcome: JobOutcome): Promise<void> {
  const now = new Date().toISOString();
  if (outcome.status === 'failed') {
    const attempts = job.attempts; // already incremented at claim time
    if (attempts < job.max_attempts) {
      const backoff = RETRY_BACKOFF_SECONDS[Math.min(attempts - 1, RETRY_BACKOFF_SECONDS.length - 1)];
      await db
        .from('background_jobs')
        .update({
          status: 'pending',
          error: outcome.error ?? 'unknown error',
          scheduled_at: new Date(Date.now() + backoff * 1000).toISOString(),
          updated_at: now,
        })
        .eq('id', job.id);
      return;
    }
    await db
      .from('background_jobs')
      .update({ status: 'failed', error: outcome.error ?? 'unknown error', completed_at: now, updated_at: now })
      .eq('id', job.id);
    return;
  }

  await db
    .from('background_jobs')
    .update({
      status: outcome.status,
      result: (outcome.result ?? {}) as never,
      error: outcome.error ?? null,
      progress: 100,
      completed_at: now,
      updated_at: now,
    })
    .eq('id', job.id);
}

export async function runWorker(): Promise<WorkerRunSummary> {
  const summary: WorkerRunSummary = { claimed: 0, completed: 0, failed: 0, partiallyCompleted: 0, retried: 0, recovered: 0, errors: [] };
  const db = createAdminClient();

  summary.recovered = await recoverStaleJobs(db);

  const startedAt = Date.now();
  let processed = 0;

  while (processed < MAX_JOBS_PER_RUN && Date.now() - startedAt < RUN_BUDGET_MS) {
    const batch = await claimJobs(db, 1);
    if (batch.length === 0) break;
    const job = batch[0];
    summary.claimed++;
    processed++;

    try {
      const outcome = await runJobHandler(db, job);
      await finalizeJob(db, job, outcome);
      if (outcome.status === 'completed') summary.completed++;
      else if (outcome.status === 'partially_completed') summary.partiallyCompleted++;
      else {
        summary.failed++;
        if (job.attempts < job.max_attempts) summary.retried++;
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      summary.errors.push(`job ${job.id}: ${message}`);
      await finalizeJob(db, job, { status: 'failed', error: message });
      summary.failed++;
    }
  }

  return summary;
}
