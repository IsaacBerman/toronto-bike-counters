// Shared, dependency-free (no turf) heatmap grid math. Safe to import on the
// client. The server computes a COMPACT grid ({ params, counts }) and the client
// expands it back into the exact same GeoJSON FeatureCollection it used to be
// sent — so the payload is tiny but everything downstream is unchanged.

export const HEATMAP_RAMP = [
  '#ffffcc', '#fff3af', '#ffe692', '#fed976', '#febf5a', '#fea647',
  '#fd8d3c', '#fc6330', '#f43d25', '#e31a1c', '#ca0923', '#a90026', '#800026',
];
export const NO_DATA_COLOR = '#dcdcd6';

const CELL_LOWEST_OPACITY = 0.1;
const CELL_MIN_OPACITY = 0.5;
const CELL_MAX_OPACITY = 0.8;

export const DEG = Math.PI / 180;
export const METERS_PER_DEG_LAT = 111320;
// Flat-top hexagonal cells. CELL_SIZE_METERS is the nearest-neighbour spacing
// (center to center); the circumradius r = spacing / sqrt(3).
export const CELL_SIZE_METERS = 200;
export const MAX_CELLS = 100000;

// Neighbourhood grids ("Define the Neighbourhoods") cover a fixed box around one
// place instead of the whole city, so their cells can be much finer: as small
// as the box allows under PLACE_MAX_CELLS, never below PLACE_MIN_CELL_METERS.
export const PLACE_MAX_CELLS = 15000;
export const PLACE_MIN_CELL_METERS = 40;
export const PLACE_MAX_CELL_METERS = 200;

// Hex spacing (meters) for a place box [minLng, minLat, maxLng, maxLat].
// A box grown to fit its drawings passes maxCellMeters = Infinity: on a big
// area the hexes just get bigger.
export function placeCellMeters(window, maxCells = PLACE_MAX_CELLS, maxCellMeters = PLACE_MAX_CELL_METERS) {
  const [minLng, minLat, maxLng, maxLat] = window;
  const lat0 = (minLat + maxLat) / 2;
  const w = (maxLng - minLng) * Math.cos(lat0 * DEG) * METERS_PER_DEG_LAT;
  const h = (maxLat - minLat) * METERS_PER_DEG_LAT;
  // One flat-top hex of spacing s covers (sqrt(3)/2)·s² square meters.
  const s = Math.sqrt((w * h) / ((Math.sqrt(3) / 2) * maxCells));
  return Math.round(Math.min(maxCellMeters, Math.max(PLACE_MIN_CELL_METERS, s)));
}

// A box of `halfMeters` around [lng, lat], trimmed to the city's bbox.
export function placeWindowAround([lng, lat], halfMeters, cityBbox) {
  const dLat = halfMeters / METERS_PER_DEG_LAT;
  const dLng = halfMeters / (Math.cos(lat * DEG) * METERS_PER_DEG_LAT);
  let box = [lng - dLng, lat - dLat, lng + dLng, lat + dLat];
  if (cityBbox) {
    box = [
      Math.max(box[0], cityBbox[0]),
      Math.max(box[1], cityBbox[1]),
      Math.min(box[2], cityBbox[2]),
      Math.min(box[3], cityBbox[3]),
    ];
    if (box[0] >= box[2] || box[1] >= box[3]) box = [lng - dLng, lat - dLat, lng + dLng, lat + dLat];
  }
  return box.map((n) => Math.round(n * 1e6) / 1e6);
}

// Run-length encoding for the counts array, as flat [value, runLength, ...]
// pairs. Grids are dominated by long runs of -1 (outside the city) and 0 (no
// votes), so this shrinks the stored blob and wire payload several-fold —
// gzip already helps on the wire, but the DB stores and serves the raw JSON.
export function encodeRLE(counts) {
  const rle = [];
  for (let i = 0; i < counts.length; ) {
    const v = counts[i];
    let j = i + 1;
    while (j < counts.length && counts[j] === v) j++;
    rle.push(v, j - i);
    i = j;
  }
  return rle;
}

export function decodeRLE(rle) {
  let length = 0;
  for (let i = 1; i < rle.length; i += 2) length += rle[i];
  const counts = new Array(length);
  let k = 0;
  for (let i = 0; i < rle.length; i += 2) {
    const v = rle[i];
    for (let n = rle[i + 1]; n > 0; n--) counts[k++] = v;
  }
  return counts;
}

const SQRT3 = Math.sqrt(3);
// Flat-top hex vertex angles (0°,60°,…,300°) — gives horizontal flat top/bottom.
const HEX_ANGLES = [0, 1, 2, 3, 4, 5].map((k) => (k * Math.PI) / 3);

// Column/row spacing for a flat-top hex grid of circumradius r.
export function hexColSpacing(r) {
  return 1.5 * r;
}
export function hexRowSpacing(r) {
  return SQRT3 * r;
}

// Center of hex (ix, iy) in the rotated meter-frame. Odd columns are offset down
// by half a row so the hexes interlock (standard flat-top offset layout).
export function hexCenterXY(r, rMinX, rMinY, ix, iy) {
  const x = rMinX + ix * hexColSpacing(r);
  const y = rMinY + iy * hexRowSpacing(r) + (ix % 2 ? hexRowSpacing(r) / 2 : 0);
  return [x, y];
}

export const round4 = (n) => Math.round(n * 1e4) / 1e4;
// Higher precision for the client-rebuilt hex vertices. expandCompactGrid runs
// only in the browser (no payload cost), so we keep ~0.1m precision: adjacent
// hexagons then share EXACTLY equal shared-edge vertices, letting the merged
// per-bucket fill dissolve internal edges instead of leaving hairline seams that
// eat the fill when zoomed out.
export const round6 = (n) => Math.round(n * 1e6) / 1e6;
export const round2 = (n) => Math.round(n * 100) / 100;

export function colorForIntensity(intensity) {
  const clamped = Math.max(0, Math.min(1, intensity));
  return HEATMAP_RAMP[Math.round(clamped * (HEATMAP_RAMP.length - 1))];
}

export function opacityForIntensity(intensity) {
  const clamped = Math.max(0, Math.min(1, intensity));
  const lastBucket = HEATMAP_RAMP.length - 1;
  const bucket = Math.round(clamped * lastBucket);
  if (bucket === 0) return CELL_LOWEST_OPACITY;
  const t = (bucket - 1) / (lastBucket - 1);
  return CELL_MIN_OPACITY + (CELL_MAX_OPACITY - CELL_MIN_OPACITY) * t;
}

// Local equirectangular projection (meters) around an origin.
export function makeLocalProjector(lng0, lat0) {
  const kx = Math.cos(lat0 * DEG) * METERS_PER_DEG_LAT;
  const ky = METERS_PER_DEG_LAT;
  return {
    toXY: (lng, lat) => [(lng - lng0) * kx, (lat - lat0) * ky],
    toLngLat: (x, y) => [lng0 + x / kx, lat0 + y / ky],
  };
}

export function rotate(x, y, cos, sin) {
  return [x * cos - y * sin, x * sin + y * cos];
}

// Properties for one cell given its vote count (matches the old finalizeGrid).
export function cellProperties(count, maxCount, totalSubmissions) {
  if (count === 0) {
    return { noData: true, color: NO_DATA_COLOR, opacity: 0.12 };
  }
  const intensity = maxCount > 0 ? count / maxCount : 0;
  const bucket = Math.round(Math.max(0, Math.min(1, intensity)) * (HEATMAP_RAMP.length - 1));
  return {
    color: HEATMAP_RAMP[bucket],
    opacity: round2(opacityForIntensity(intensity)),
    pct: totalSubmissions > 0 ? Math.max(1, Math.round((count / totalSubmissions) * 100)) : 0,
    b: bucket,
  };
}

// Center [lng, lat] of the hex at linear index `i` (iy*nx + ix), from params.
export function cellCenterFromIndex(params, i, cosA, sinA, proj) {
  const { r, rMinX, rMinY, nx } = params;
  const ix = i % nx;
  const iy = Math.floor(i / nx);
  const [hx, hy] = hexCenterXY(r, rMinX, rMinY, ix, iy);
  const [cx, cy] = rotate(hx, hy, cosA, sinA);
  return proj.toLngLat(cx, cy);
}

// Expand a compact grid { params, counts } into a GeoJSON FeatureCollection,
// identical to what the heatmap endpoint used to return. `counts` is length
// nx*ny: -1 = outside the city (skipped), otherwise the vote count.
export function expandCompactGrid(compact, submissionCount) {
  const { params } = compact;
  // v5+ grids carry RLE-encoded counts; older edge-cached payloads may still
  // carry the plain array for a day or so after a deploy.
  const counts = compact.counts || decodeRLE(compact.rle);
  const { r, rMinX, rMinY, nx, angle, lng0, lat0 } = params;
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  const proj = makeLocalProjector(lng0, lat0);

  let maxCount = 0;
  for (const c of counts) if (c > maxCount) maxCount = c;

  const features = [];
  for (let i = 0; i < counts.length; i++) {
    const count = counts[i];
    if (count < 0) continue; // outside the boundary
    const ix = i % nx;
    const iy = Math.floor(i / nx);
    const [hx, hy] = hexCenterXY(r, rMinX, rMinY, ix, iy);
    const ring = HEX_ANGLES.map((a) => {
      const px = hx + r * Math.cos(a);
      const py = hy + r * Math.sin(a);
      const [x, y] = rotate(px, py, cosA, sinA);
      const [lng, lat] = proj.toLngLat(x, y);
      return [round6(lng), round6(lat)];
    });
    ring.push(ring[0]);
    features.push({
      type: 'Feature',
      properties: cellProperties(count, maxCount, submissionCount),
      geometry: { type: 'Polygon', coordinates: [ring] },
    });
  }
  return { type: 'FeatureCollection', features, maxCount };
}
