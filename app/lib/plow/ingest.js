import { fetchPasses, fetchFleet } from './source.js';
import { savePasses, logPoll } from './db.js';

// A run only touches the DB when something was plowed since roughly the last
// run, so Neon stays asleep between storms. Runs are hourly (Hobby crons fire
// somewhere within their hour), so "fresh" allows for a late run.
const FRESH_MS = 2 * 60 * 60 * 1000;

/**
 * One poll. `buckets` = which snapshot layers to read ([0, 1] covers the last
 * 12 h; add 2 to backfill a full 24 h). `heartbeat` forces a log row even on a
 * quiet day, so the dashboard can tell "no snow" from "cron broken".
 */
export async function runIngest({ source = 'manual', buckets = [0, 1], heartbeat = false } = {}) {
  const started = Date.now();
  try {
    const [passes, fleet] = await Promise.all([fetchPasses(buckets), fetchFleet()]);
    const newestPass = passes.reduce((m, p) => Math.max(m, p.servicedAt), 0) || null;
    const fresh = newestPass && started - newestPass < FRESH_MS;
    const base = { source, rowsFetched: passes.length, newestPass, fleet };

    if (!fresh && !heartbeat && !buckets.includes(2)) {
      return { ...base, ok: true, kind: 'skipped', durationMs: Date.now() - started };
    }
    const { newPasses, newSegments } = await savePasses(passes);
    const result = {
      ...base,
      ok: true,
      kind: fresh || buckets.includes(2) ? 'saved' : 'heartbeat',
      newPasses,
      newSegments,
      durationMs: Date.now() - started,
    };
    await logPoll(result);
    return result;
  } catch (error) {
    const result = {
      source, ok: false, kind: 'error', error: String(error?.message || error),
      durationMs: Date.now() - started,
    };
    await logPoll(result);
    return result;
  }
}
