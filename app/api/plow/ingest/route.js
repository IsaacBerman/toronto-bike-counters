import { NextResponse } from 'next/server';
import { runIngest } from '../../../lib/plow/ingest';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

// Hourly Vercel cron target (see vercel.json). Vercel sends
// "Authorization: Bearer $CRON_SECRET" when that env var is set.
// ?heartbeat=1 (one run a day) logs the run even when nothing was plowed.
// ?backfill=1 reads the full 24-hour snapshot instead of the last 12 hours.
export async function GET(request) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ua = request.headers.get('user-agent') || '';
  const source = /vercel-cron/i.test(ua) ? 'cron' : 'manual';
  const q = new URL(request.url).searchParams;
  const result = await runIngest({
    source,
    heartbeat: q.get('heartbeat') === '1',
    buckets: q.get('backfill') === '1' ? [0, 1, 2] : [0, 1],
  });
  console.log('[plow:ingest]', JSON.stringify({ ...result, fleet: undefined }));
  return NextResponse.json(result, { status: result.ok ? 200 : 500 });
}
