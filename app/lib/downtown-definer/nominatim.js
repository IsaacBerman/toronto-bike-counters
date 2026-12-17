import { bbox as turfBbox, booleanPointInPolygon } from '@turf/turf';

export function slugify(name) {
  return name
    .normalize('NFD') // strip accents so "Montréal" and "Montreal" slug the same
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function getUserAgent() {
  // A contact address is always included (Nominatim's policy asks for one and it
  // lowers block risk); override with NOMINATIM_CONTACT_EMAIL if desired.
  const contact = process.env.NOMINATIM_CONTACT_EMAIL || 'observingthecity@gmail.com';
  return `observingthecity.ca DowntownDefiner${contact ? ` (${contact})` : ''}`;
}

// Prefer an actual city/town over larger administrative areas (state, region,
// county) so e.g. "New York" resolves to New York City rather than the state —
// which also lets OSM-id de-duplication collapse "New York" / "New York City".
const CITY_TYPES = ['city', 'town', 'municipality', 'borough', 'village'];

// Largest bbox span (degrees) we'll treat as a "city" when a place is an
// administrative area rather than a tagged city — lets in city-counties /
// city-states / unitary authorities (Brighton and Hove, Kuala Lumpur, Shanghai)
// while excluding real states, provinces and countries, which are far larger.
const CITY_ADMIN_MAX_SPAN_DEG = 1.2;

function bboxSpanDeg(boundingbox) {
  if (!Array.isArray(boundingbox) || boundingbox.length < 4) return Infinity;
  const [south, north, west, east] = boundingbox.map(Number);
  if ([south, north, west, east].some(Number.isNaN)) return Infinity;
  return Math.max(Math.abs(north - south), Math.abs(east - west));
}

function isCityResult(r) {
  if (CITY_TYPES.includes(r.addresstype) || CITY_TYPES.includes(r.type)) return true;
  if (r.type !== 'administrative') return false;
  // An admin area OSM itself marks as representing a city (linked_place=city on
  // the relation) or as a national capital. Tokyo Metropolis is both — its bbox
  // fails the span test below only because it includes islands ~1000km offshore.
  const extra = r.extratags || {};
  if (CITY_TYPES.includes(extra.linked_place) || extra['capital_ISO3166-1'] === 'yes') return true;
  // A compact administrative area (city-county, unitary authority, city-state).
  return bboxSpanDeg(r.boundingbox) <= CITY_ADMIN_MAX_SPAN_DEG;
}

function pickBestResult(results, cityLikeOnly = false) {
  const withPolygon = results.filter(
    (r) => r.geojson && (r.geojson.type === 'Polygon' || r.geojson.type === 'MultiPolygon')
  );
  if (withPolygon.length === 0) return null;

  const cityLike = withPolygon.find(isCityResult);
  if (cityLike) return cityLike;
  // Strict mode (enclosing-region fallback): a result that is merely
  // administrative-with-a-polygon is NOT acceptable — that's how a whole state
  // would slip in. Only a city-sized area qualifies.
  if (cityLikeOnly) return null;

  const administrative = withPolygon.find((r) => r.type === 'administrative');
  if (administrative) return administrative;
  // Never fall back to an arbitrary feature: a polygon-less city query often
  // returns buildings or stations named after it ("Niagara Falls Ontario" ->
  // the VIA station platform), which would become a 40m "city boundary".
  return withPolygon.find((r) => r.category === 'boundary' || r.category === 'place') || null;
}

// Live autocomplete: return city-like matches for a typed query (no geometry),
// so typing "Mexico" surfaces "Ciudad de México" etc. Each suggestion carries a
// concise label and a disambiguated query string to resolve it on selection.
// Throws on a Nominatim/network failure (so the caller can distinguish "OSM is
// down/throttling" from a genuine "no city matches"). Returns [] only when the
// lookup succeeds but nothing city-like matched.
export async function searchCities(query) {
  const params = new URLSearchParams({
    q: query,
    format: 'jsonv2',
    addressdetails: '1',
    extratags: '1', // linked_place/capital tags let isCityResult accept Tokyo-like metropolises
    'accept-language': 'en', // English names so non-Latin cities (Kyiv, ...) slug correctly
    limit: '10',
  });
  const response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
    headers: { 'User-Agent': getUserAgent() },
  });
  if (!response.ok) throw new Error(`Nominatim search failed: ${response.status}`);

  const results = await response.json();
  const seen = new Set();
  const suggestions = [];

  for (const r of results) {
    if (!isCityResult(r)) continue;

    const key = `${r.osm_type}/${r.osm_id}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const name = r.name || String(r.display_name || '').split(',')[0];
    const addr = r.address || {};
    const region = addr.state && addr.state !== name ? addr.state : addr.country;
    const label = region ? `${name}, ${region}` : name;
    // Don't repeat the name (e.g. state "Shanghai" == name "Shanghai") — an
    // over-qualified query can resolve to a point with no boundary.
    const state = addr.state && addr.state !== name ? addr.state : null;
    const searchQuery = [name, state, addr.country].filter(Boolean).join(', ');

    suggestions.push({ key, label, query: searchQuery, osmId: r.osm_id != null ? String(r.osm_id) : null });
    if (suggestions.length >= 6) break;
  }

  return suggestions;
}

function normalizeMatch(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

// True when a result plausibly belongs to the qualifiers the user supplied
// (the state/region and country after the city name). Guards every query
// against Nominatim fuzzy-matching a same-named city somewhere else — e.g.
// "Dunedin, New Zealand" must never resolve to Dunedin, Florida, nor
// "Paris, Ontario, Canada" to Paris, Yukon.
//
// The LAST qualifier (the country, or the state in "Portland, Oregon") must
// match a region-level field: country, state, province and the like. Middle
// qualifiers may match anywhere in the address. Matching the last one anywhere
// let "Copenhagen, Denmark" resolve to the Village of Copenhagen in the Town of
// Denmark, New York.
const REGION_FIELDS = ['country', 'state', 'province', 'region', 'state_district', 'county', 'territory'];

function matchesQualifier(result, qualifiers) {
  const list = [qualifiers].flat().filter(Boolean);
  if (!list.length) return true;
  const address = result.address || {};
  const anywhere = [
    result.display_name,
    ...Object.values(address).filter((value) => typeof value === 'string'),
  ].map(normalizeMatch);
  const regions = REGION_FIELDS.map((key) => address[key]).filter(Boolean).map(normalizeMatch);
  const last = list[list.length - 1];
  return list.every((qualifier) => {
    const needle = normalizeMatch(qualifier);
    const haystacks = qualifier === last ? regions : anywhere;
    return haystacks.some((h) => h.includes(needle));
  });
}

// Some metropolises' admin boundary includes islands far offshore (Tokyo's
// covers the Izu/Ogasawara chains ~1000km south), which balloons the bbox: the
// map fits to open ocean and the heatmap grid coarsens to km-scale cells. Keep
// the main landmass plus parts near it; drop remote outliers. Runs once, at
// city-add time.
const MAX_PART_GAP_DEG = 0.2; // ~22km — keeps adjacent islands, drops offshore chains

function ringAreaDeg2(ring) {
  // Shoelace in degree-space; only used to rank parts, units don't matter.
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    sum += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  }
  return Math.abs(sum / 2);
}

function ringContains(ring, lng, lat) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function outerRingBbox(poly) {
  let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
  for (const [lng, lat] of poly[0]) {
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  return [minLng, minLat, maxLng, maxLat];
}

function bboxGapDeg(a, b) {
  const gapLng = Math.max(0, Math.max(a[0], b[0]) - Math.min(a[2], b[2]));
  const gapLat = Math.max(0, Math.max(a[1], b[1]) - Math.min(a[3], b[3]));
  return Math.max(gapLng, gapLat);
}

// `anchor` is Nominatim's label point for the place ([lng, lat]) — e.g. Tokyo's
// sits at the metropolitan government in Shinjuku. The part containing it is
// the main landmass; area is only a fallback. (Ranking by area alone misfired
// on Tokyo: polygon simplification fused the Izu islands into one sprawling
// ring whose degree-space area beat the mainland's.)
function trimRemoteParts(geometry, anchor) {
  if (!geometry || geometry.type !== 'MultiPolygon' || geometry.coordinates.length <= 1) {
    return geometry;
  }
  const polys = geometry.coordinates;
  let mainIdx = -1;
  if (anchor) {
    mainIdx = polys.findIndex((poly) => ringContains(poly[0], anchor[0], anchor[1]));
  }
  if (mainIdx < 0) {
    let mainArea = -1;
    polys.forEach((poly, i) => {
      const area = ringAreaDeg2(poly[0]);
      if (area > mainArea) {
        mainArea = area;
        mainIdx = i;
      }
    });
  }
  const mainBbox = outerRingBbox(polys[mainIdx]);
  const kept = polys.filter(
    (poly, i) => i === mainIdx || bboxGapDeg(outerRingBbox(poly), mainBbox) <= MAX_PART_GAP_DEG
  );
  if (kept.length === polys.length) return geometry;
  return { type: 'MultiPolygon', coordinates: kept };
}

// OSM places whose boundary is narrower than the city people mean, mapped to
// the boundary to use instead. Keyed "<osm_type>/<osm_id>"; the value is a
// Nominatim lookup id (R = relation). The result keeps the replacement's OSM
// id, so searching either name lands on the same city.
const BOUNDARY_OVERRIDES = {
  // The City of Brussels is one of 19 communes; "Brussels" means the region.
  'relation/58274': 'R54094',
};

async function lookupOverride(osmLookupId) {
  const params = new URLSearchParams({
    osm_ids: osmLookupId,
    format: 'jsonv2',
    polygon_geojson: '1',
    polygon_threshold: '0.005',
    'accept-language': 'en',
  });
  const response = await fetch(`https://nominatim.openstreetmap.org/lookup?${params}`, {
    headers: { 'User-Agent': getUserAgent() },
  });
  if (!response.ok) throw new Error(`Nominatim lookup failed: ${response.status}`);
  const [result] = await response.json();
  const type = result?.geojson?.type;
  return type === 'Polygon' || type === 'MultiPolygon' ? result : null;
}

// `mustContain` ([lng, lat]) rejects any boundary that doesn't cover that point.
async function queryBoundary(q, qualifier, cityLikeOnly = false, mustContain = null) {
  const params = new URLSearchParams({
    q,
    format: 'jsonv2',
    polygon_geojson: '1',
    polygon_threshold: '0.005',
    addressdetails: '1',
    extratags: '1', // linked_place/capital tags let isCityResult accept Tokyo-like metropolises
    'accept-language': 'en',
    limit: '5',
  });
  const response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
    headers: { 'User-Agent': getUserAgent() },
  });
  if (!response.ok) throw new Error(`Nominatim request failed: ${response.status}`);

  const results = await response.json();
  let best = pickBestResult(
    results.filter(
      (r) =>
        matchesQualifier(r, qualifier) &&
        (!mustContain || (r.geojson?.coordinates && booleanPointInPolygon(mustContain, r.geojson)))
    ),
    cityLikeOnly
  );
  if (!best) return null;
  const override = BOUNDARY_OVERRIDES[`${best.osm_type}/${best.osm_id}`];
  if (override) best = (await lookupOverride(override)) || best;

  const anchor =
    best.lon != null && best.lat != null ? [Number(best.lon), Number(best.lat)] : null;
  const boundary = trimRemoteParts(best.geojson, anchor);
  return {
    displayName: best.display_name,
    boundary,
    bbox: turfBbox(boundary), // bbox of the TRIMMED boundary, not the raw bbox
    osmType: best.osm_type || null,
    osmId: best.osm_id != null ? String(best.osm_id) : null,
  };
}

// Some capital cities exist in OSM only as a point node, with the real boundary
// on a compact enclosing admin area (Canberra -> Australian Capital Territory).
// When every direct query fails, look up the city node's address and try its
// enclosing regions — accepted ONLY via the strict city-sized test in
// pickBestResult, so a city node in Texas can never fall back to the state.
async function enclosingRegionBoundary(name, qualifiers) {
  const params = new URLSearchParams({
    q: name,
    format: 'jsonv2',
    addressdetails: '1',
    extratags: '1',
    'accept-language': 'en',
    limit: '5',
  });
  const response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
    headers: { 'User-Agent': getUserAgent() },
  });
  if (!response.ok) return null;

  const results = await response.json();
  const cityNode = results.find((r) => isCityResult(r) && matchesQualifier(r, qualifiers));
  const addr = cityNode?.address;
  if (!addr) return null;

  const cityName = normalizeMatch(cityNode.name || '');
  const regions = [
    ...new Set(
      ['territory', 'state', 'province', 'region', 'county']
        .map((key) => addr[key])
        .filter((v) => v && normalizeMatch(v) !== cityName)
    ),
  ];
  // The region must actually enclose the city: "Guerrero, Mexico" otherwise
  // matches a same-named municipality in Chihuahua.
  const cityPoint = [Number(cityNode.lon), Number(cityNode.lat)];
  for (const region of regions) {
    const q = addr.country ? `${region}, ${addr.country}` : region;
    const result = await queryBoundary(q, addr.country, true, cityPoint);
    if (result) return result;
  }
  return null;
}

// A very specific query (e.g. "Shanghai, Shanghai, China") can resolve to a
// point with no polygon, so we broaden by dropping the middle part -> "City,
// Country" (which still finds the real municipality). We deliberately DON'T
// broaden to the bare "City": that would cross countries and could return a
// different same-named city with a boundary (e.g. "Brighton" -> Brighton,
// Colorado) — and every query is additionally guarded by matchesQualifier so
// a broadened match can never leave the qualifier the user gave. Some cities
// exist in OSM only as a point node with the boundary under an administrative
// "<Name> City" area (Dunedin, Tauranga and other NZ territorial authorities),
// so that's tried as a last resort — the qualifier guard keeps it in-country.
// If no matching boundary exists, we return null (not addable).
export async function fetchCityBoundary(name) {
  const parts = name.split(',').map((s) => s.trim()).filter(Boolean);
  const qualifier = parts.length >= 2 ? parts[parts.length - 1] : null;
  const qualifiers = parts.slice(1);
  const candidates = [name];
  if (parts.length >= 3) candidates.push(`${parts[0]}, ${qualifier}`);
  if (qualifier && !/\bcity$/i.test(parts[0])) candidates.push(`${parts[0]} City, ${qualifier}`);

  const tried = new Set();
  try {
    for (const q of candidates) {
      if (tried.has(q)) continue;
      tried.add(q);
      const result = await queryBoundary(q, qualifiers);
      if (result) return result;
    }
    // Last resort: the boundary may live on a compact admin area ENCLOSING a
    // point-node city (Canberra -> Australian Capital Territory).
    return await enclosingRegionBoundary(name, qualifiers);
  } catch (error) {
    console.error('Error fetching city boundary:', error);
    return null;
  }
}
