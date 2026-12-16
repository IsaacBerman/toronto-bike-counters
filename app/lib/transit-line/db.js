import { getPool, query } from '../db-pool.js';

// Created lazily on first use (same pattern as the other drawing tools) so a
// deploy doesn't need a manual migration step. db/schema.sql carries the same
// DDL for a fresh database.
//
// There is no cache table: unlike the hex heatmaps, the line map is drawn in
// the browser straight from the lines, so the read path is one SELECT behind a
// day-long edge cache.
let tablesReady = null;
function ensureTables() {
  if (!tablesReady) {
    tablesReady = getPool()
      .query(
        `CREATE TABLE IF NOT EXISTS transit_line_submissions (
           id SERIAL PRIMARY KEY,
           city_id INTEGER NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
           submitter_hash TEXT NOT NULL,
           line JSONB NOT NULL,
           resident BOOLEAN,
           zone_id INTEGER,
           zone_lng DOUBLE PRECISION,
           zone_lat DOUBLE PRECISION,
           ip_hash TEXT,
           created_at TIMESTAMPTZ DEFAULT now(),
           UNIQUE (city_id, submitter_hash)
         )`
      )
      .catch((error) => {
        tablesReady = null;
        throw error;
      });
  }
  return tablesReady;
}

// `line` is [[lng, lat], ...]. Where the submitter lives is asked afterwards,
// on an optional second step, so it starts out null.
export async function insertTransitLine({ cityId, submitterHash, line, ipHash }) {
  await ensureTables();
  const rows = await query(
    `INSERT INTO transit_line_submissions (city_id, submitter_hash, line, ip_hash)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (city_id, submitter_hash) DO NOTHING
     RETURNING id`,
    [cityId, submitterHash, JSON.stringify(line), ipHash || null]
  );
  return rows.length > 0;
}

// The "where do you live?" answer, amended onto this browser's row. Only an
// unanswered row is filled, so an answer can't be changed after the fact.
// zoneId/zoneCenter are the coarse zone square (its own midpoint, the same for
// everyone who picks it), never the person's location.
export async function setTransitLineHome(cityId, submitterHash, resident, zoneId, zoneCenter) {
  await ensureTables();
  const rows = await query(
    `UPDATE transit_line_submissions
        SET resident = $3, zone_id = $4, zone_lng = $5, zone_lat = $6
      WHERE city_id = $1 AND submitter_hash = $2 AND resident IS NULL
      RETURNING id`,
    [cityId, submitterHash, resident, zoneId ?? null, zoneCenter?.[0] ?? null, zoneCenter?.[1] ?? null]
  );
  return rows.length > 0;
}

// Submissions from this IP in the last 24h, for the per-IP rate limit. Fails
// open (0): the limit is an abuse brake, not a gate worth breaking submits for.
export async function countRecentTransitLinesByIp(ipHash) {
  if (!ipHash) return 0;
  try {
    await ensureTables();
    const rows = await query(
      `SELECT COUNT(*)::int AS n FROM transit_line_submissions
       WHERE ip_hash = $1 AND created_at > now() - interval '24 hours'`,
      [ipHash]
    );
    return rows[0]?.n ?? 0;
  } catch (error) {
    console.error('Error counting recent transit lines by IP:', error);
    return 0;
  }
}

export async function getTransitLineByHash(cityId, submitterHash) {
  try {
    await ensureTables();
    const rows = await query(
      `SELECT line, resident, zone_id FROM transit_line_submissions
       WHERE city_id = $1 AND submitter_hash = $2 LIMIT 1`,
      [cityId, submitterHash]
    );
    return rows[0] || null;
  } catch (error) {
    console.error('Error loading transit line:', error);
    return null;
  }
}

// A cheap fingerprint of the city's answers: how many lines, and how many have
// said where their drawer lives. The second number moves when the optional home
// step lands after the line, which the line count alone would miss.
export async function transitLinesSignature(cityId) {
  try {
    await ensureTables();
    const rows = await query(
      `SELECT COUNT(*)::int AS n, COUNT(resident)::int AS answered
       FROM transit_line_submissions WHERE city_id = $1`,
      [cityId]
    );
    return `${rows[0]?.n ?? 0}:${rows[0]?.answered ?? 0}`;
  } catch (error) {
    console.error('Error counting transit lines:', error);
    return null;
  }
}

// Every line in the city, oldest first. A line is a few hundred bytes, so this
// stays small for a long time; it only runs on an edge-cache miss.
export async function getTransitLinesForCity(cityId) {
  try {
    await ensureTables();
    const rows = await query(
      `SELECT line, resident, zone_id, zone_lng, zone_lat FROM transit_line_submissions
       WHERE city_id = $1 ORDER BY id`,
      [cityId]
    );
    return rows.map((row) => ({
      line: row.line,
      resident: row.resident,
      zoneId: row.zone_id,
      zoneCenter: row.zone_lng != null && row.zone_lat != null ? [row.zone_lng, row.zone_lat] : null,
    }));
  } catch (error) {
    console.error('Error loading transit lines:', error);
    return [];
  }
}
