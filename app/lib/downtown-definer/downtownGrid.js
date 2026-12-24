import {
  getClippedPolygonsForCity,
  getClippedSubmissionCount,
  getHeatmapCache,
  saveHeatmapCache,
} from './db.js';
import { buildCompactGrid, HEATMAP_ALGO_VERSION } from './geo.js';

// The downtown heatmap for a city: { grid: { params, rle }, submissionCount }.
// Shared by the original /heatmap route and the neighbourhoods bundle, so both
// read the same caches.

// In-memory grid cache (per warm instance), keyed by city slug. Reused while the
// submission count is unchanged so we skip both the DB read and the rebuild.
const gridCache = new Map(); // slug -> { count, payload, ts }
const CACHE_TTL_MS = 30 * 60 * 1000;
const CACHE_MAX_CITIES = 24;

function rememberInMemory(slug, count, payload) {
  gridCache.set(slug, { count, payload, ts: Date.now() });
  if (gridCache.size > CACHE_MAX_CITIES) {
    let oldestKey = null;
    let oldestTs = Infinity;
    for (const [key, value] of gridCache) {
      if (value.ts < oldestTs) {
        oldestTs = value.ts;
        oldestKey = key;
      }
    }
    if (oldestKey) gridCache.delete(oldestKey);
  }
}

export async function getDowntownGridPayload(city) {
  const count = await getClippedSubmissionCount(city.id); // small COUNT query

  // 1) Warm in-memory grid cache.
  const cached = gridCache.get(city.slug);
  if (cached && cached.count === count && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached.payload;
  }

  // 2) Persistent compact-grid cache — send the tiny { params, rle } straight
  //    through (the client rebuilds the geometry), with no polygon download.
  const dbCache = await getHeatmapCache(city.id);
  if (
    dbCache &&
    dbCache.submission_count === count &&
    dbCache.algo_version === HEATMAP_ALGO_VERSION &&
    dbCache.counts?.params
  ) {
    const payload = { grid: dbCache.counts, submissionCount: count };
    rememberInMemory(city.slug, count, payload);
    return payload;
  }

  // 3) Full recompute: read the polygons once, build the compact grid, persist it.
  const clippedPolygons = await getClippedPolygonsForCity(city.id);
  const compact = buildCompactGrid(city.boundary, city.bbox, clippedPolygons);
  const payload = { grid: compact, submissionCount: clippedPolygons.length };

  await saveHeatmapCache(city.id, clippedPolygons.length, HEATMAP_ALGO_VERSION, compact);
  rememberInMemory(city.slug, clippedPolygons.length, payload);
  return payload;
}
