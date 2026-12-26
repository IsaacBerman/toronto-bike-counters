import { getDowntownGridPayload } from './downtownGrid.js';
import { buildPlaceCompactGrid, PLACE_ALGO_VERSION } from './geo.js';
import {
  getPlacesWithCounts,
  getPlaceHeatmapCaches,
  getClippedPolygonsForPlace,
  savePlaceHeatmapCache,
  getSeedRun,
} from './places-db.js';
import { DOWNTOWN_SLUG } from './placeNames.js';
import { fitPlaceWindow } from './placeWindow.js';

// Everything the neighbourhoods page needs for one city in one payload:
// downtown plus every visible neighbourhood, each with its compact grid. The
// grids are small (a neighbourhood box is at most PLACE_MAX_CELLS cells,
// mostly empty, run-length encoded), so flipping between places on the page
// never waits on a request.

function placeEntry(place, grid) {
  return {
    slug: place.slug,
    name: place.name,
    kind: place.kind,
    status: place.status,
    count: place.count,
    hasOfficial: !!place.has_official,
    window: place.grid_window,
    grid,
  };
}

// A place's grid from its cache, rebuilt from the drawings when the cache is
// missing or out of date (the count no longer matches, or the algorithm
// changed). A rebuild first grows the place's box to fit every drawing (see
// placeWindow.js), so no heatmap is cut off. Places nobody has drawn have no
// grid. Returns { place, grid }, the place with its current box.
async function placeGrid(city, place, cache) {
  if (!place.count) return { place, grid: null };
  if (cache && cache.submission_count === place.count && cache.algo_version === PLACE_ALGO_VERSION && cache.counts?.params) {
    return { place, grid: cache.counts };
  }
  const fitted = await fitPlaceWindow(city, place);
  const polygons = await getClippedPolygonsForPlace(place.id);
  const compact = buildPlaceCompactGrid(city.boundary, fitted.grid_window, fitted.cell_m, polygons);
  await savePlaceHeatmapCache(place.id, polygons.length, PLACE_ALGO_VERSION, compact);
  return { place: fitted, grid: compact };
}

export async function onePlacePayload(city, place) {
  const caches = await getPlaceHeatmapCaches([place.id]);
  const built = await placeGrid(city, place, caches.get(place.id));
  return placeEntry(built.place, built.grid);
}

// Per-instance cache of whole bundles, reused while no place's count changed.
const bundleCache = new Map(); // slug -> { fingerprint, payload, ts }
const BUNDLE_TTL_MS = 30 * 60 * 1000;
const BUNDLE_MAX_CITIES = 16;

export async function buildPlacesBundle(city) {
  const [downtown, places, seedRun] = await Promise.all([
    getDowntownGridPayload(city),
    getPlacesWithCounts(city.id),
    getSeedRun(city.id),
  ]);

  const fingerprint = `${seedRun?.ok ? 's' : ''}${downtown.submissionCount}|${places.map((p) => `${p.id}:${p.count}`).join(',')}`;
  const cached = bundleCache.get(city.slug);
  if (cached && cached.fingerprint === fingerprint && Date.now() - cached.ts < BUNDLE_TTL_MS) {
    return cached.payload;
  }

  const drawn = places.filter((p) => p.count > 0);
  const caches = await getPlaceHeatmapCaches(drawn.map((p) => p.id));
  const entries = [];
  for (const place of places) {
    const built = await placeGrid(city, place, caches.get(place.id));
    entries.push(placeEntry(built.place, built.grid));
  }

  const payload = {
    seeded: !!seedRun?.ok,
    places: [
      {
        slug: DOWNTOWN_SLUG,
        name: 'Downtown',
        kind: 'downtown',
        status: 'visible',
        count: downtown.submissionCount,
        hasOfficial: false,
        window: city.bbox,
        grid: downtown.grid,
      },
      ...entries,
    ],
  };

  bundleCache.set(city.slug, { fingerprint, payload, ts: Date.now() });
  if (bundleCache.size > BUNDLE_MAX_CITIES) bundleCache.delete(bundleCache.keys().next().value);
  return payload;
}
