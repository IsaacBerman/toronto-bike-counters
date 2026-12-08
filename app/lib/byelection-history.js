import { query } from './db-pool';
import { LIVE_UNTIL, POLLS_CLOSE } from './by-elections-2026';

// Each riding's count every time it changed on by-election night, so the lead
// chart can show the whole night to someone who only just arrived. One row
// per riding per distinct count (polls in, total votes), so every edge region
// recording the same count writes it once; the first to see it sets its time.
let tableReady = null;
function ensureTable() {
  if (!tableReady) {
    tableReady = query(
      `CREATE TABLE IF NOT EXISTS byelection_history (
         riding INTEGER NOT NULL,
         polls_reported INTEGER NOT NULL,
         total_votes INTEGER NOT NULL,
         polls INTEGER NOT NULL,
         votes JSONB NOT NULL,
         p REAL,
         a TEXT,
         recorded_at TIMESTAMPTZ DEFAULT now(),
         PRIMARY KEY (riding, polls_reported, total_votes)
       )`
    ).catch((e) => {
      tableReady = null;
      throw e;
    });
  }
  return tableReady;
}

const SELECT = `SELECT riding, polls_reported, polls, votes, p, a,
  (EXTRACT(EPOCH FROM recorded_at) * 1000)::BIGINT AS t
  FROM byelection_history ORDER BY riding, recorded_at`;

// { [riding]: [[t, pollsReported, polls, votes, p, a], ...] }
function group(rows) {
  const out = {};
  for (const r of rows) {
    (out[r.riding] ??= []).push([Number(r.t), r.polls_reported, r.polls, r.votes, r.p, r.a]);
  }
  return out;
}

// What this server instance last wrote per riding, so an unchanged count
// doesn't go to the database at all.
const written = new Map();
// After the night, the history is read once per instance and kept.
let frozen = null;

/**
 * `readings` is one entry per riding: { num, pollsReported, polls, total,
 * votes: { key: votes }, p, a }. Records any that changed, then returns the
 * whole night's history.
 */
export async function recordReadings(readings, now = Date.now()) {
  if (now < POLLS_CLOSE) return {};
  const fresh = readings.filter((r) => r.total > 0 && written.get(r.num) !== `${r.pollsReported}:${r.total}`);
  if (now >= LIVE_UNTIL && frozen && !fresh.length) return frozen;
  await ensureTable();
  if (fresh.length) {
    const params = [];
    const values = fresh.map((r, i) => {
      params.push(r.num, r.pollsReported, r.total, r.polls, JSON.stringify(r.votes), r.p, r.a);
      const o = i * 7;
      return `($${o + 1}, $${o + 2}, $${o + 3}, $${o + 4}, $${o + 5}, $${o + 6}, $${o + 7})`;
    });
    await query(
      `INSERT INTO byelection_history (riding, polls_reported, total_votes, polls, votes, p, a)
       VALUES ${values.join(', ')} ON CONFLICT DO NOTHING`,
      params,
    );
    for (const r of fresh) written.set(r.num, `${r.pollsReported}:${r.total}`);
  }
  const history = group(await query(SELECT));
  if (now >= LIVE_UNTIL) frozen = history;
  return history;
}
