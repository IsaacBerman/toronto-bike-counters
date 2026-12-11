import { Pool } from 'pg';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { booleanPointInPolygon, length as turfLength, along } from '@turf/turf';
import { fetchGeometries, fetchContractAreas } from './source.js';

let pool;
function getPool() {
  if (!pool) {
    const connectionString = process.env.DATABASE_URL || process.env.POSTGRES_URL;
    if (!connectionString) throw new Error('Missing DATABASE_URL (or POSTGRES_URL)');
    const isLocal = /localhost|127\.0\.0\.1/.test(connectionString);
    pool = new Pool({ connectionString, ssl: isLocal ? false : { rejectUnauthorized: false }, max: 3 });
  }
  return pool;
}

// plow_passes: one row per segment per pass, keyed so re-reading the same
//   snapshot is a no-op.
// plow_segments: each centreline segment once, with geometry and the ward and
//   contract area its midpoint falls in (assigned when first seen).
// plow_polls: run log. Written when a run saves passes, fails, or is the
//   daily heartbeat; quiet runs between storms don't touch the DB.
let ready = null;
function ensureTables() {
  if (!ready) {
    ready = getPool()
      .query(
        `CREATE TABLE IF NOT EXISTS plow_passes (
           route_type TEXT NOT NULL,
           centreline_id BIGINT NOT NULL,
           serviced_at TIMESTAMPTZ NOT NULL,
           zone_id TEXT,
           first_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
           PRIMARY KEY (route_type, centreline_id, serviced_at)
         );
         CREATE INDEX IF NOT EXISTS plow_passes_time ON plow_passes (serviced_at);
         CREATE TABLE IF NOT EXISTS plow_segments (
           centreline_id BIGINT PRIMARY KEY,
           length_m REAL,
           ward SMALLINT,
           contract_area TEXT,
           geom JSONB,
           first_seen TIMESTAMPTZ NOT NULL DEFAULT now()
         );
         CREATE TABLE IF NOT EXISTS plow_polls (
           id SERIAL PRIMARY KEY,
           polled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
           source TEXT,
           ok BOOLEAN NOT NULL,
           kind TEXT,
           rows_fetched INTEGER,
           newest_pass TIMESTAMPTZ,
           new_passes INTEGER,
           new_segments INTEGER,
           fleet JSONB,
           duration_ms INTEGER,
           error TEXT
         );`
      )
      .catch((e) => {
        ready = null;
        throw e;
      });
  }
  return ready;
}

let wards;
function getWards() {
  if (!wards) {
    const file = path.join(process.cwd(), 'public/tts/wards25.geojson');
    wards = JSON.parse(readFileSync(file, 'utf8')).features;
  }
  return wards;
}

function midpoint(geom) {
  const line = geom.type === 'MultiLineString'
    ? { type: 'LineString', coordinates: geom.coordinates.flat() }
    : geom;
  const km = turfLength(line);
  return { km: turfLength(geom), point: along(line, km / 2) };
}

// Fetch geometry for segments not yet in plow_segments and store them.
async function addNewSegments(passes) {
  const ids = [...new Set(passes.map((p) => p.centrelineId))];
  const { rows } = await getPool().query(
    `SELECT id FROM unnest($1::bigint[]) AS id
     EXCEPT SELECT centreline_id FROM plow_segments`,
    [ids]
  );
  const missing = new Set(rows.map((r) => Number(r.id)));
  if (!missing.size) return 0;

  // Look each one up in the layer it was seen in.
  const byType = {};
  for (const p of passes) {
    if (missing.has(p.centrelineId)) (byType[p.type] ||= new Set()).add(p.centrelineId);
  }
  const geoms = new Map();
  for (const [type, set] of Object.entries(byType)) {
    const todo = [...set].filter((id) => !geoms.has(id));
    if (todo.length) for (const [id, g] of await fetchGeometries(type, todo)) geoms.set(id, g);
  }

  const areas = (await fetchContractAreas()).features || [];
  const recs = [];
  for (const id of missing) {
    const g = geoms.get(id);
    if (!g) {
      recs.push({ id, len: null, ward: null, area: null, geom: null });
      continue;
    }
    const { km, point } = midpoint(g);
    const ward = getWards().find((w) => booleanPointInPolygon(point, w))?.properties.ward ?? null;
    const a = areas.find((f) => f.geometry && booleanPointInPolygon(point, f));
    recs.push({
      id,
      len: Math.round(km * 1000 * 10) / 10,
      ward,
      area: a ? a.properties.TOA_CONTRACT_AREA : null,
      geom: g,
    });
  }
  await getPool().query(
    `INSERT INTO plow_segments (centreline_id, length_m, ward, contract_area, geom)
     SELECT * FROM jsonb_to_recordset($1::jsonb)
       AS x(id BIGINT, len REAL, ward SMALLINT, area TEXT, geom JSONB)
     ON CONFLICT (centreline_id) DO NOTHING`,
    [JSON.stringify(recs)]
  );
  return recs.length;
}

/** Insert passes (deduped by the primary key). Returns counts. */
export async function savePasses(passes) {
  await ensureTables();
  if (!passes.length) return { newPasses: 0, newSegments: 0 };
  const newSegments = await addNewSegments(passes);
  const { rowCount } = await getPool().query(
    `INSERT INTO plow_passes (route_type, centreline_id, serviced_at, zone_id)
     SELECT t, c, to_timestamp(s / 1000.0), z
     FROM jsonb_to_recordset($1::jsonb) AS x(t TEXT, c BIGINT, s DOUBLE PRECISION, z TEXT)
     ON CONFLICT DO NOTHING`,
    [JSON.stringify(passes.map((p) => ({ t: p.type, c: p.centrelineId, s: p.servicedAt, z: p.zoneId })))]
  );
  return { newPasses: rowCount, newSegments };
}

export async function logPoll(r) {
  try {
    await ensureTables();
    await getPool().query(
      `INSERT INTO plow_polls (source, ok, kind, rows_fetched, newest_pass, new_passes,
                               new_segments, fleet, duration_ms, error)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        r.source, r.ok, r.kind, r.rowsFetched ?? null,
        r.newestPass ? new Date(r.newestPass) : null,
        r.newPasses ?? null, r.newSegments ?? null,
        r.fleet ? JSON.stringify(r.fleet) : null, r.durationMs ?? null, r.error ?? null,
      ]
    );
  } catch (e) {
    console.error('[plow] could not write poll log:', e);
  }
}

// ---------- reads for the private dashboard ----------

/** Everything the dashboard charts, in one round trip's worth of queries. */
export async function getDashboard() {
  await ensureTables();
  const db = getPool();
  const [polls, daily, hourly, wardsQ, totals, areasQ] = await Promise.all([
    db.query(
      `SELECT polled_at, source, ok, kind, rows_fetched, newest_pass, new_passes,
              new_segments, fleet, duration_ms, error
       FROM plow_polls ORDER BY polled_at DESC LIMIT 400`
    ),
    // km serviced per Toronto day and type (a segment passed twice counts twice).
    db.query(
      `SELECT to_char(p.serviced_at AT TIME ZONE 'America/Toronto', 'YYYY-MM-DD') AS day,
              p.route_type, count(*)::int AS passes,
              round(sum(coalesce(s.length_m, 0))::numeric / 1000, 1)::float AS km
       FROM plow_passes p LEFT JOIN plow_segments s USING (centreline_id)
       GROUP BY 1, 2 ORDER BY 1`
    ),
    // Passes per hour over the last 14 days.
    db.query(
      `SELECT date_trunc('hour', serviced_at) AS hour, route_type, count(*)::int AS passes
       FROM plow_passes WHERE serviced_at > now() - interval '14 days'
       GROUP BY 1, 2 ORDER BY 1`
    ),
    // Per ward: known network (every segment ever seen for the type) and how
    // much of it was serviced in the last 24 h / 72 h.
    db.query(
      `WITH last AS (
         SELECT route_type, centreline_id, max(serviced_at) AS t
         FROM plow_passes GROUP BY 1, 2)
       SELECT s.ward, l.route_type,
              round(sum(s.length_m)::numeric / 1000, 1)::float AS known_km,
              round(sum(s.length_m) FILTER (WHERE l.t > now() - interval '24 hours')::numeric / 1000, 1)::float AS km_24h,
              round(sum(s.length_m) FILTER (WHERE l.t > now() - interval '72 hours')::numeric / 1000, 1)::float AS km_72h,
              percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM now() - l.t) / 3600)::float AS median_hours_since
       FROM last l JOIN plow_segments s USING (centreline_id)
       WHERE s.ward IS NOT NULL
       GROUP BY 1, 2 ORDER BY 1, 2`
    ),
    db.query(
      `SELECT (SELECT count(*) FROM plow_passes)::int AS passes,
              (SELECT count(*) FROM plow_segments)::int AS segments,
              (SELECT count(*) FROM plow_segments WHERE geom IS NULL)::int AS segments_no_geom,
              (SELECT count(*) FROM plow_segments WHERE ward IS NULL)::int AS segments_no_ward,
              (SELECT min(serviced_at) FROM plow_passes) AS first_pass,
              (SELECT max(serviced_at) FROM plow_passes) AS last_pass,
              pg_total_relation_size('plow_passes') + pg_total_relation_size('plow_segments')
                + pg_total_relation_size('plow_polls') AS bytes`
    ),
    db.query(
      `WITH last AS (
         SELECT route_type, centreline_id, max(serviced_at) AS t
         FROM plow_passes GROUP BY 1, 2)
       SELECT coalesce(s.contract_area, '(none)') AS area, l.route_type,
              round(sum(s.length_m)::numeric / 1000, 1)::float AS known_km,
              round(sum(s.length_m) FILTER (WHERE l.t > now() - interval '24 hours')::numeric / 1000, 1)::float AS km_24h
       FROM last l JOIN plow_segments s USING (centreline_id)
       GROUP BY 1, 2 ORDER BY 1, 2`
    ),
  ]);
  return {
    polls: polls.rows,
    daily: daily.rows,
    hourly: hourly.rows,
    wards: wardsQ.rows,
    areas: areasQ.rows,
    totals: totals.rows[0],
  };
}

/**
 * Segments for the map: GeoJSON with each segment's most recent pass of
 * `type` within the last `hours`, as hours-before-now.
 */
export async function getMapSegments(type, hours) {
  await ensureTables();
  const { rows } = await getPool().query(
    `SELECT s.centreline_id AS id, s.geom, s.ward, s.contract_area,
            max(p.serviced_at) AS t, count(*)::int AS n
     FROM plow_passes p JOIN plow_segments s USING (centreline_id)
     WHERE p.route_type = $1 AND p.serviced_at > now() - make_interval(hours => $2)
       AND s.geom IS NOT NULL
     GROUP BY s.centreline_id`,
    [type, hours]
  );
  return {
    type: 'FeatureCollection',
    features: rows.map((r) => ({
      type: 'Feature',
      geometry: r.geom,
      properties: { id: Number(r.id), t: r.t, n: r.n, ward: r.ward, area: r.contract_area },
    })),
  };
}
