import { booleanPointInPolygon } from '@turf/turf';
import { matchKey, slugifyPlace, isDowntownName, DOWNTOWN_SLUG } from './placeNames.js';
import { placeCellMeters, placeWindowAround, METERS_PER_DEG_LAT, DEG } from './heatmapGrid.js';
import { geometryBbox } from './geo.js';
import { bulkInsertSeedPlaces, getSeedRun, saveSeedRun } from './places-db.js';

// The starting list of neighbourhoods for a city, so the dropdown isn't empty
// before anyone adds one. Names come from Wikidata: every item inside the
// city's bounding box that is a neighbourhood (or any subclass of one), with
// its coordinates and, where recorded, its area; then kept only if it sits
// inside the city boundary. Toronto also gets the City's official
// neighbourhood boundaries, attached where an official name is the same place
// as a Wikidata name, and shown only after someone has drawn that place.

const WIKIDATA_SPARQL = 'https://query.wikidata.org/sparql';
const MAX_SEED_PLACES = 400;
const RETRY_FAILED_AFTER_MS = 30 * 60 * 1000;

// Half-width of the box around a place: from its area where Wikidata has one
// (so a former city like Scarborough gets a big box and Corktown a small one),
// otherwise a box that fits a typical neighbourhood.
const DEFAULT_HALF_METERS = 2500;
const MIN_HALF_METERS = 2000;
const MAX_HALF_METERS = 10000;

function halfMetersForArea(areaM2) {
  if (!Number.isFinite(areaM2) || areaM2 <= 0) return DEFAULT_HALF_METERS;
  return Math.min(MAX_HALF_METERS, Math.max(MIN_HALF_METERS, Math.sqrt(areaM2) * 0.9));
}

function userAgent() {
  return 'observingthecity.ca DrawTheNeighbourhoods';
}

// Wikidata labels often carry a disambiguating city ("Cliffside, Toronto").
function cleanLabel(label) {
  return String(label || '').replace(/,.*$/, '').replace(/\s+/g, ' ').trim();
}

async function fetchWikidata(bbox) {
  const [minLng, minLat, maxLng, maxLat] = bbox;
  const query = `SELECT ?item ?itemLabel ?coord (MAX(?area) AS ?areaM2) WHERE {
  SERVICE wikibase:box {
    ?item wdt:P625 ?coord .
    bd:serviceParam wikibase:cornerSouthWest "Point(${minLng} ${minLat})"^^geo:wktLiteral .
    bd:serviceParam wikibase:cornerNorthEast "Point(${maxLng} ${maxLat})"^^geo:wktLiteral .
  }
  ?item wdt:P31 ?class . ?class wdt:P279* wd:Q123705 .
  OPTIONAL { ?item p:P2046/psn:P2046/wikibase:quantityAmount ?area . }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul". }
} GROUP BY ?item ?itemLabel ?coord`;
  let lastError = null;
  // The query service occasionally answers 429/5xx under load: one retry for
  // those, but not after a timeout (two would outlast the function's limit).
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, 3000));
    try {
      const res = await fetch(`${WIKIDATA_SPARQL}?query=${encodeURIComponent(query)}`, {
        headers: { 'User-Agent': userAgent(), Accept: 'application/sparql-results+json' },
        signal: AbortSignal.timeout(50000),
      });
      if (!res.ok) throw Object.assign(new Error(`Wikidata ${res.status}`), { retry: true });
      const json = await res.json();
      const rows = json?.results?.bindings;
      if (!Array.isArray(rows)) throw new Error('Wikidata: no results');
      return rows.map((row) => {
        const m = /Point\(([-\d.eE]+) ([-\d.eE]+)\)/.exec(row.coord?.value || '');
        return {
          id: row.item?.value,
          label: row.itemLabel?.value,
          lng: m ? Number(m[1]) : NaN,
          lat: m ? Number(m[2]) : NaN,
          areaM2: row.areaM2 ? Number(row.areaM2.value) : NaN,
        };
      });
    } catch (error) {
      lastError = error;
      if (!error.retry) break;
    }
  }
  throw lastError || new Error('Wikidata unavailable');
}

// Imported (not read from disk) so it's bundled with the function on Vercel;
// dynamic so only a Toronto seed run loads it.
async function torontoOfficial() {
  const mod = await import('./data/toronto-official-neighbourhoods.json');
  return (mod.default || mod).neighbourhoods;
}

// Official names that are one place even though they're written with a hyphen.
// Other hyphenated official names join two or three places ("Fort York-Liberty
// Village") and aren't what anyone calls a neighbourhood, so they're left out.
const OFFICIAL_HYPHENATED_KEEP = new Set(['yongeeglinton', 'churchwellesley', 'yongestclair']);

function isToronto(city) {
  return city.slug === 'toronto' || String(city.osm_id) === '324211';
}

// Box around an official boundary: its extent plus room on every side, so a
// drawing a bit bigger than the official area still fits.
function windowAroundGeometry(geometry, cityBbox) {
  const [minLng, minLat, maxLng, maxLat] = geometryBbox(geometry);
  const center = [(minLng + maxLng) / 2, (minLat + maxLat) / 2];
  const w = (maxLng - minLng) * Math.cos(center[1] * DEG) * METERS_PER_DEG_LAT;
  const h = (maxLat - minLat) * METERS_PER_DEG_LAT;
  return placeWindowAround(center, Math.max(2000, Math.max(w, h) * 0.8), cityBbox);
}

export async function buildSeedList(city) {
  const items = await fetchWikidata(city.bbox);
  const boundaryFeature = { type: 'Feature', properties: {}, geometry: city.boundary };

  const byKey = new Map();
  for (const item of items) {
    const name = cleanLabel(item.label);
    // No English or multilingual label comes back as the bare item id.
    if (!name || /^Q\d+$/.test(name) || name.length > 40) continue;
    if (!Number.isFinite(item.lng) || !Number.isFinite(item.lat)) continue;
    if (isDowntownName(name, city.name)) continue;
    if (!booleanPointInPolygon([item.lng, item.lat], boundaryFeature)) continue;
    const key = matchKey(name);
    if (!key) continue;
    const existing = byKey.get(key);
    // An item with several coordinates or a name shared by two items: keep
    // the one with an area on record, else the first.
    if (existing && (Number.isFinite(existing.areaM2) || !Number.isFinite(item.areaM2))) continue;
    byKey.set(key, { name, key, center: [item.lng, item.lat], areaM2: item.areaM2 });
  }

  const official = isToronto(city) ? await torontoOfficial() : null;
  if (official) {
    for (const [key, entry] of Object.entries(official)) {
      const combined = /[-/]/.test(entry.name) && !OFFICIAL_HYPHENATED_KEEP.has(key);
      if (combined) {
        // Wikidata has the City's combined names too; drop those as well.
        byKey.delete(key);
      } else if (byKey.has(key)) {
        byKey.get(key).officialBoundary = entry.geometry;
      } else {
        byKey.set(key, { name: entry.name, key, officialBoundary: entry.geometry });
      }
    }
  }

  const list = [...byKey.values()]
    // Over the cap, keep the biggest places (unknown area counts as small).
    .sort((a, b) => (b.areaM2 || 0) - (a.areaM2 || 0) || a.name.localeCompare(b.name))
    .slice(0, MAX_SEED_PLACES);

  const usedSlugs = new Set([DOWNTOWN_SLUG]);
  return list.map((p) => {
    let slug = slugifyPlace(p.name);
    for (let n = 2; usedSlugs.has(slug); n++) slug = `${slugifyPlace(p.name)}-${n}`;
    usedSlugs.add(slug);
    const window = p.officialBoundary
      ? windowAroundGeometry(p.officialBoundary, city.bbox)
      : placeWindowAround(p.center, halfMetersForArea(p.areaM2), city.bbox);
    return { slug, name: p.name, key: p.key, window, cellM: placeCellMeters(window), officialBoundary: p.officialBoundary };
  });
}

// Seeds a city once. Concurrent callers on one instance share the same run;
// across instances the inserts skip rows that already exist. A failed fetch
// is retried after half an hour rather than on every view. Resolves to true
// when the city has its list (now or from before).
const inFlight = new Map();
export function ensureCitySeeded(city) {
  if (inFlight.has(city.id)) return inFlight.get(city.id);
  const run = (async () => {
    const previous = await getSeedRun(city.id);
    if (previous?.ok) return true;
    if (previous && Date.now() - new Date(previous.ran_at).getTime() < RETRY_FAILED_AFTER_MS) return false;
    try {
      const list = await buildSeedList(city);
      const inserted = await bulkInsertSeedPlaces(city.id, list);
      await saveSeedRun(city.id, true, inserted);
      return true;
    } catch (error) {
      console.error(`Seeding neighbourhoods for ${city.slug} failed:`, error);
      await saveSeedRun(city.id, false, 0).catch(() => {});
      return false;
    }
  })().finally(() => inFlight.delete(city.id));
  inFlight.set(city.id, run);
  return run;
}
