import { getPool, query } from '../db-pool.js';

// Storage for "Define the Neighbourhoods". Downtown drawings stay where they
// always were (`submissions` + `heatmap_cache`); every other neighbourhood
// lives in these tables, so nothing about the downtown data or its routes
// changes. All three tables are created lazily, like heatmap_cache.
//
// places.status: 'visible' (in the dropdown), 'pending' (added by a visitor,
// not yet drawn by PENDING_THRESHOLD different people; works by direct link
// only) or 'hidden' (removed from /admin).
export const PENDING_THRESHOLD = 2;

let tablesReady = null;
export function ensurePlaceTables() {
  if (!tablesReady) {
    const pool = getPool();
    tablesReady = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS places (
          id SERIAL PRIMARY KEY,
          city_id INTEGER NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
          slug TEXT NOT NULL,
          name TEXT NOT NULL,
          match_key TEXT NOT NULL,
          kind TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'visible',
          grid_window JSONB NOT NULL,
          cell_m REAL NOT NULL,
          official_boundary JSONB,
          aliases TEXT[] NOT NULL DEFAULT '{}',
          created_by_hash TEXT,
          created_at TIMESTAMPTZ DEFAULT now(),
          UNIQUE (city_id, slug),
          UNIQUE (city_id, match_key)
        )`);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS place_submissions (
          id SERIAL PRIMARY KEY,
          place_id INTEGER NOT NULL REFERENCES places(id) ON DELETE CASCADE,
          submitter_hash TEXT NOT NULL,
          raw_polygon JSONB NOT NULL,
          clipped_polygon JSONB,
          ip_hash TEXT,
          created_at TIMESTAMPTZ DEFAULT now(),
          UNIQUE (place_id, submitter_hash)
        )`);
      await pool.query(
        'CREATE INDEX IF NOT EXISTS place_submissions_ip_idx ON place_submissions (ip_hash, created_at)'
      );
      await pool.query(
        'CREATE INDEX IF NOT EXISTS place_submissions_submitter_idx ON place_submissions (submitter_hash)'
      );
      await pool.query(`
        CREATE TABLE IF NOT EXISTS place_heatmap_cache (
          place_id INTEGER PRIMARY KEY REFERENCES places(id) ON DELETE CASCADE,
          submission_count INTEGER NOT NULL,
          algo_version INTEGER NOT NULL,
          counts JSONB NOT NULL,
          updated_at TIMESTAMPTZ DEFAULT now()
        )`);
      // One row per city once its neighbourhood list has been fetched (or a
      // fetch failed, so it isn't retried on every view).
      await pool.query(`
        CREATE TABLE IF NOT EXISTS place_seed_runs (
          city_id INTEGER PRIMARY KEY REFERENCES cities(id) ON DELETE CASCADE,
          ok BOOLEAN NOT NULL,
          place_count INTEGER NOT NULL DEFAULT 0,
          ran_at TIMESTAMPTZ DEFAULT now()
        )`);
    })().catch((error) => {
      tablesReady = null;
      throw error;
    });
  }
  return tablesReady;
}

const PLACE_COLUMNS = `p.id, p.city_id, p.slug, p.name, p.match_key, p.kind, p.status, p.grid_window,
  p.cell_m, (p.official_boundary IS NOT NULL) AS has_official, p.aliases, p.created_at`;

// Every non-hidden place in a city with its drawing count. One query; the
// bundle route uses the counts to validate its caches.
export async function getPlacesWithCounts(cityId, { includePending = false } = {}) {
  await ensurePlaceTables();
  return query(
    `SELECT ${PLACE_COLUMNS}, COUNT(s.id)::int AS count
     FROM places p
     LEFT JOIN place_submissions s ON s.place_id = p.id AND s.clipped_polygon IS NOT NULL
     WHERE p.city_id = $1 AND ${includePending ? "p.status <> 'hidden'" : "p.status = 'visible'"}
     GROUP BY p.id
     ORDER BY p.name`,
    [cityId]
  );
}

export async function getPlaceBySlug(cityId, slug) {
  await ensurePlaceTables();
  const rows = await query(
    `SELECT ${PLACE_COLUMNS},
       (SELECT COUNT(*)::int FROM place_submissions s WHERE s.place_id = p.id AND s.clipped_polygon IS NOT NULL) AS count
     FROM places p WHERE p.city_id = $1 AND p.slug = $2 LIMIT 1`,
    [cityId, slug]
  );
  return rows[0] || null;
}

// Finds a place by match key, including keys of places merged into it.
export async function getPlaceByKey(cityId, key) {
  await ensurePlaceTables();
  const rows = await query(
    `SELECT ${PLACE_COLUMNS} FROM places p
     WHERE p.city_id = $1 AND (p.match_key = $2 OR $2 = ANY(p.aliases))
     ORDER BY (p.match_key = $2) DESC LIMIT 1`,
    [cityId, key]
  );
  return rows[0] || null;
}

export async function getOfficialBoundary(placeId) {
  await ensurePlaceTables();
  const rows = await query('SELECT official_boundary FROM places WHERE id = $1', [placeId]);
  return rows[0]?.official_boundary || null;
}

// Inserts a place unless one with the same key or slug exists. A slug clash
// with a different key (rare) retries with -2, -3…. Returns the place that
// now holds the key — new or existing — so concurrent adds of the same name
// land on one row.
export async function insertPlace({ cityId, slug, name, key, kind, status, window, cellM, officialBoundary, createdByHash }) {
  await ensurePlaceTables();
  for (let attempt = 0; attempt < 5; attempt++) {
    const trySlug = attempt === 0 ? slug : `${slug}-${attempt + 1}`;
    const rows = await query(
      `INSERT INTO places (city_id, slug, name, match_key, kind, status, grid_window, cell_m, official_boundary, created_by_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [
        cityId,
        trySlug,
        name,
        key,
        kind,
        status,
        JSON.stringify(window),
        cellM,
        officialBoundary ? JSON.stringify(officialBoundary) : null,
        createdByHash || null,
      ]
    );
    const existing = await getPlaceByKey(cityId, key);
    if (rows.length || existing) return existing;
  }
  return null;
}

// Seed list insert in one statement (a city can have hundreds of names, and a
// round trip each would take most of a minute). Rows whose key or slug is
// already taken are skipped. `places`: [{ slug, name, key, window, cellM,
// officialBoundary }], slugs already unique within the list.
export async function bulkInsertSeedPlaces(cityId, places) {
  if (!places.length) return 0;
  await ensurePlaceTables();
  const rows = await query(
    `INSERT INTO places (city_id, slug, name, match_key, kind, status, grid_window, cell_m, official_boundary)
     SELECT $1, r.slug, r.name, r.key, 'seed', 'visible', r.win, r.cell_m, r.official
     FROM jsonb_to_recordset($2::jsonb) AS r(slug TEXT, name TEXT, key TEXT, win JSONB, cell_m REAL, official JSONB)
     ON CONFLICT DO NOTHING
     RETURNING id`,
    [
      cityId,
      JSON.stringify(
        places.map((p) => ({
          slug: p.slug,
          name: p.name,
          key: p.key,
          win: p.window,
          cell_m: p.cellM,
          official: p.officialBoundary || null,
        }))
      ),
    ]
  );
  return rows.length;
}

export async function countPlacesCreatedBy(submitterHash) {
  await ensurePlaceTables();
  const rows = await query(
    `SELECT COUNT(*)::int AS n FROM places WHERE created_by_hash = $1 AND created_at > now() - interval '24 hours'`,
    [submitterHash]
  );
  return rows[0]?.n ?? 0;
}

export async function insertPlaceSubmission({ placeId, submitterHash, rawPolygon, clippedPolygon, ipHash }) {
  await ensurePlaceTables();
  const rows = await query(
    `INSERT INTO place_submissions (place_id, submitter_hash, raw_polygon, clipped_polygon, ip_hash)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (place_id, submitter_hash) DO NOTHING
     RETURNING id`,
    [placeId, submitterHash, JSON.stringify(rawPolygon), clippedPolygon ? JSON.stringify(clippedPolygon) : null, ipHash || null]
  );
  return rows.length > 0;
}

export async function countRecentPlaceSubmissionsByIp(ipHash) {
  if (!ipHash) return 0;
  try {
    await ensurePlaceTables();
    const rows = await query(
      `SELECT COUNT(*)::int AS n FROM place_submissions WHERE ip_hash = $1 AND created_at > now() - interval '24 hours'`,
      [ipHash]
    );
    return rows[0]?.n ?? 0;
  } catch (error) {
    console.error('Error counting recent place submissions by IP:', error);
    return 0;
  }
}

// A pending place becomes visible once enough different people have drawn it.
export async function promoteIfReady(placeId) {
  await query(
    `UPDATE places SET status = 'visible'
     WHERE id = $1 AND status = 'pending'
       AND (SELECT COUNT(DISTINCT submitter_hash) FROM place_submissions WHERE place_id = $1) >= $2`,
    [placeId, PENDING_THRESHOLD]
  );
}

// This browser's drawings in a city, keyed by place slug.
export async function getPlaceSubmissionsBySubmitter(cityId, submitterHash) {
  await ensurePlaceTables();
  const rows = await query(
    `SELECT p.slug, s.raw_polygon FROM place_submissions s
     JOIN places p ON p.id = s.place_id
     WHERE p.city_id = $1 AND s.submitter_hash = $2`,
    [cityId, submitterHash]
  );
  return Object.fromEntries(rows.map((row) => [row.slug, row.raw_polygon]));
}

export async function getClippedPolygonsForPlace(placeId) {
  const rows = await query(
    'SELECT clipped_polygon FROM place_submissions WHERE place_id = $1 AND clipped_polygon IS NOT NULL',
    [placeId]
  );
  return rows.map((row) => row.clipped_polygon);
}

export async function getPlaceHeatmapCaches(placeIds) {
  if (!placeIds.length) return new Map();
  await ensurePlaceTables();
  const rows = await query(
    'SELECT place_id, submission_count, algo_version, counts FROM place_heatmap_cache WHERE place_id = ANY($1)',
    [placeIds]
  );
  return new Map(rows.map((row) => [row.place_id, row]));
}

export async function savePlaceHeatmapCache(placeId, submissionCount, algoVersion, counts) {
  try {
    await query(
      `INSERT INTO place_heatmap_cache (place_id, submission_count, algo_version, counts, updated_at)
       VALUES ($1, $2, $3, $4, now())
       ON CONFLICT (place_id) DO UPDATE
         SET submission_count = $2, algo_version = $3, counts = $4, updated_at = now()`,
      [placeId, submissionCount, algoVersion, JSON.stringify(counts)]
    );
  } catch (error) {
    console.error('Error writing place heatmap cache:', error);
  }
}

export async function getSeedRun(cityId) {
  await ensurePlaceTables();
  const rows = await query('SELECT ok, place_count, ran_at FROM place_seed_runs WHERE city_id = $1', [cityId]);
  return rows[0] || null;
}

export async function saveSeedRun(cityId, ok, placeCount) {
  await query(
    `INSERT INTO place_seed_runs (city_id, ok, place_count, ran_at) VALUES ($1, $2, $3, now())
     ON CONFLICT (city_id) DO UPDATE SET ok = $2, place_count = $3, ran_at = now()`,
    [cityId, ok, placeCount]
  );
}
