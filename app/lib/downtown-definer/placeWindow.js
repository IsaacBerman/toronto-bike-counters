import { query } from '../db-pool.js';
import { clipPolygonToPlace, geometryBbox } from './geo.js';
import { placeCellMeters, METERS_PER_DEG_LAT, DEG } from './heatmapGrid.js';

// A neighbourhood's heatmap covers a fixed box (places.grid_window), set when
// the place was seeded or first drawn. Drawings used to be clipped to it, so
// a neighbourhood people draw bigger than that box, or off-centre, got its
// heatmap cut off square. Instead the box grows to take in every drawing,
// and the drawings are re-clipped from what was actually drawn.
//
// There's no size limit: a big area gets a big box, and its hexes grow so the
// grid stays under GROWN_MAX_CELLS. It stays inside the city's bbox, and
// clipping to the city boundary stays. (A limit of 10 km from the seeded box's
// centre used to cut Etobicoke off in a straight line well short of Steeles.)
//
// Once a place has OUTLIER_MIN_DRAWINGS drawings, one much bigger than the rest
// (wider or taller than OUTLIER_RATIO times the median) doesn't grow the box,
// so a single drawing of the whole city can't coarsen a small neighbourhood's
// hexes. It's clipped to the box like before.
const OUTLIER_MIN_DRAWINGS = 3;
const OUTLIER_RATIO = 3;
const PAD_METERS = 300;
// A grown box may use more cells than a new one (PLACE_MAX_CELLS), so its
// heatmap doesn't turn blocky: the grid is mostly empty and run-length
// encoded, so the extra cells cost little.
const GROWN_MAX_CELLS = 40000;

// The box grown to cover `geometries` (GeoJSON, [lng, lat]), or null when
// they already fit.
export function grownWindow(window, geometries, cityBbox) {
  let [minLng, minLat, maxLng, maxLat] = window;
  const lat0 = (minLat + maxLat) / 2;
  const mLng = Math.cos(lat0 * DEG) * METERS_PER_DEG_LAT;
  const padLng = PAD_METERS / mLng;
  const padLat = PAD_METERS / METERS_PER_DEG_LAT;

  let boxes = geometries.filter(Boolean).map(geometryBbox);
  if (boxes.length >= OUTLIER_MIN_DRAWINGS) {
    const medW = median(boxes.map((b) => b[2] - b[0]));
    const medH = median(boxes.map((b) => b[3] - b[1]));
    boxes = boxes.filter((b) => b[2] - b[0] <= medW * OUTLIER_RATIO && b[3] - b[1] <= medH * OUTLIER_RATIO);
  }

  let grew = false;
  for (const b of boxes) {
    if (b[0] < minLng) { minLng = b[0] - padLng; grew = true; }
    if (b[1] < minLat) { minLat = b[1] - padLat; grew = true; }
    if (b[2] > maxLng) { maxLng = b[2] + padLng; grew = true; }
    if (b[3] > maxLat) { maxLat = b[3] + padLat; grew = true; }
  }
  if (!grew) return null;

  let box = [
    Math.max(minLng, cityBbox ? cityBbox[0] : -Infinity),
    Math.max(minLat, cityBbox ? cityBbox[1] : -Infinity),
    Math.min(maxLng, cityBbox ? cityBbox[2] : Infinity),
    Math.min(maxLat, cityBbox ? cityBbox[3] : Infinity),
  ];
  // Never smaller than the box it had.
  box = [
    Math.min(box[0], window[0]),
    Math.min(box[1], window[1]),
    Math.max(box[2], window[2]),
    Math.max(box[3], window[3]),
  ].map((n) => Math.round(n * 1e6) / 1e6);
  if (box.every((n, i) => n === window[i])) return null;
  return box;
}

function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// [lat, lng] points of a stored drawing (a GeoJSON Polygon's outer ring).
function geometryToPoints(geometry) {
  const ring = geometry?.type === 'Polygon' ? geometry.coordinates[0] : null;
  return ring ? ring.map(([lng, lat]) => [lat, lng]) : null;
}

// Grows `place`'s box to fit all its drawings, plus `extra` (a drawing about
// to be added), re-clips the stored drawings to the new box and drops the
// cached grid. Returns the place with its current box and cell size.
export async function fitPlaceWindow(city, place, extra = null) {
  const rows = await query('SELECT id, raw_polygon FROM place_submissions WHERE place_id = $1', [place.id]);
  const window = grownWindow(place.grid_window, [...rows.map((r) => r.raw_polygon), extra], city.bbox);
  if (!window) return place;
  const cellM = placeCellMeters(window, GROWN_MAX_CELLS, Infinity);
  await query('UPDATE places SET grid_window = $1, cell_m = $2 WHERE id = $3', [JSON.stringify(window), cellM, place.id]);
  const updates = [];
  for (const row of rows) {
    const points = geometryToPoints(row.raw_polygon);
    const clipped = points ? clipPolygonToPlace(points, city.boundary, window) : null;
    if (clipped) updates.push({ id: row.id, clipped });
  }
  if (updates.length) {
    await query(
      `UPDATE place_submissions s SET clipped_polygon = u.clipped
       FROM jsonb_to_recordset($1::jsonb) AS u(id INTEGER, clipped JSONB)
       WHERE s.id = u.id`,
      [JSON.stringify(updates)]
    );
  }
  await query('DELETE FROM place_heatmap_cache WHERE place_id = $1', [place.id]);
  return { ...place, grid_window: window, cell_m: cellM };
}
