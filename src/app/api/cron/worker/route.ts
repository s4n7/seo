import { NextResponse } from 'next/server';
import { runWorker } from '@/lib/queue/worker';
import { verifyCronSecret } from '@/lib/security/origin';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Background job worker endpoint (spec §17). Designed for Vercel Cron:
 *   GET/POST /api/cron/worker with "Authorization: Bearer $CRON_SECRET"
 * (vercel.json schedules it; also works with any external scheduler).
 *
 * Each invocation: recovers stale jobs, then processes a time-boxed batch.
 * No indefinitely running HTTP requests — the queue persists in Postgres.
 */
async function handle(request: Request): Promise<NextResponse> {
  if (!process.env.CRON_SECRET) {
    return NextResponse.json({ error: 'CRON_SECRET is not configured — the worker endpoint is disabled.' }, { status: 503 });
  }
  if (!verifyCronSecret(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const summary = await runWorker();
  return NextResponse.json({ ok: true, summary });
}

export async function GET(request: Request) {
  return handle(request);
}

export async function POST(request: Request) {
  return handle(request);
}
