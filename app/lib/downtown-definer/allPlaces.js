// "All neighbourhoods": one map of a city coloured by which neighbourhood each
// spot belongs to. A spot goes to the neighbourhood with the highest share of
// its own drawings covering it, and only when that share is over half, so the
// map shows each neighbourhood's consensus area and leaves contested or
// unclaimed ground blank. Client-only: computed from the grids already in the
// places bundle, so it costs no request.

import { decodeRLE, makeLocalProjector, hexColSpacing, hexRowSpacing, hexCenterXY, rotate, DEG, METERS_PER_DEG_LAT } from './heatmapGrid.js';

// Categorical colours from the site's validated chart palette. They only
// tell neighbouring areas apart (each area is labelled with its name), so
// they're assigned by adjacency, not one per neighbourhood.
export const REGION_COLORS = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'];

const MAX_LATTICE_POINTS = 250000;
const MIN_STEP_METERS = 30;
const MIN_LABEL_CELLS = 12;
// "All neighbourhoods" appears once this many places have drawings, Downtown
// included (see allPlacesAvailable).
export const ALL_MIN_PLACES = 3;
// Areas closer than this count as touching for colouring, so two areas split
// by a thin blank strip still get different colours.
const NEAR_METERS = 150;

// Lattice offsets within `radius` cells, forward half only (the other half is
// covered when the scan reaches the other cell).
function nearOffsets(radius) {
  const offsets = [];
  for (let dj = 0; dj <= radius; dj++) {
    for (let di = -radius; di <= radius; di++) {
      if (dj === 0 && di <= 0) continue;
      if (di * di + dj * dj <= radius * radius) offsets.push([di, dj]);
    }
  }
  return offsets;
}

export function placesForAll(places) {
  return places.filter((p) => p.kind !== 'downtown' && p.count > 0 && p.grid?.params);
}

// Whether to offer "All neighbourhoods": drawn places, Downtown included.
export function allPlacesAvailable(places) {
  const drawn = placesForAll(places).length;
  const downtown = places.some((p) => p.kind === 'downtown' && p.count > 0);
  return drawn + (downtown ? 1 : 0) >= ALL_MIN_PLACES;
}

function prepare(place) {
  const { params } = place.grid;
  const counts = place.grid.counts || decodeRLE(place.grid.rle);
  return {
    place,
    params,
    counts,
    proj: makeLocalProjector(params.lng0, params.lat0),
    col: hexColSpacing(params.r),
    row: hexRowSpacing(params.r),
    window: place.window,
  };
}

// Count in the hex containing (lng, lat): the nearest hex center (that's
// what containment means on a hex grid). Neighbourhood grids are north-up
// (angle 0), so no rotation.
function countAt(g, lng, lat) {
  const [x, y] = g.proj.toXY(lng, lat);
  const { r, rMinX, rMinY, nx, ny } = g.params;
  const fx = (x - rMinX) / g.col;
  let best = -1;
  let bestD = Infinity;
  for (let ix = Math.floor(fx) - 1; ix <= Math.ceil(fx) + 1; ix++) {
    if (ix < 0 || ix >= nx) continue;
    const cy0 = rMinY + (ix % 2 ? g.row / 2 : 0);
    const iy = Math.round((y - cy0) / g.row);
    if (iy < 0 || iy >= ny) continue;
    const dx = rMinX + ix * g.col - x;
    const dy = cy0 + iy * g.row - y;
    const d = dx * dx + dy * dy;
    if (d < bestD) {
      bestD = d;
      best = iy * nx + ix;
    }
  }
  if (best < 0 || bestD > r * r) return -1;
  return g.counts[best];
}

export function computeAllPlaces(places, cityBbox) {
  const grids = placesForAll(places).map(prepare);
  if (!grids.length) return null;

  let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
  for (const g of grids) {
    minLng = Math.min(minLng, g.window[0]);
    minLat = Math.min(minLat, g.window[1]);
    maxLng = Math.max(maxLng, g.window[2]);
    maxLat = Math.max(maxLat, g.window[3]);
  }
  if (cityBbox) {
    minLng = Math.max(minLng, cityBbox[0]);
    minLat = Math.max(minLat, cityBbox[1]);
    maxLng = Math.min(maxLng, cityBbox[2]);
    maxLat = Math.min(maxLat, cityBbox[3]);
  }
  const lat0 = (minLat + maxLat) / 2;
  const kx = Math.cos(lat0 * DEG) * METERS_PER_DEG_LAT;
  const widthM = (maxLng - minLng) * kx;
  const heightM = (maxLat - minLat) * METERS_PER_DEG_LAT;
  const step = Math.max(MIN_STEP_METERS, Math.sqrt((widthM * heightM) / MAX_LATTICE_POINTS));
  const nx = Math.max(1, Math.ceil(widthM / step));
  const ny = Math.max(1, Math.ceil(heightM / step));
  const dLng = (maxLng - minLng) / nx;
  const dLat = (maxLat - minLat) / ny;

  const winner = new Int16Array(nx * ny).fill(-1);
  const share = new Uint8Array(nx * ny);
  // Row 0 is the northern edge, matching image rows.
  for (let j = 0; j < ny; j++) {
    const lat = maxLat - (j + 0.5) * dLat;
    for (let i = 0; i < nx; i++) {
      const lng = minLng + (i + 0.5) * dLng;
      let bestShare = 0.5;
      let bestK = -1;
      for (let k = 0; k < grids.length; k++) {
        const w = grids[k].window;
        if (lng < w[0] || lng > w[2] || lat < w[1] || lat > w[3]) continue;
        const c = countAt(grids[k], lng, lat);
        if (c <= 0) continue;
        const s = c / grids[k].place.count;
        if (s > bestShare) {
          bestShare = s;
          bestK = k;
        }
      }
      if (bestK >= 0) {
        winner[j * nx + i] = bestK;
        share[j * nx + i] = Math.round(bestShare * 100);
      }
    }
  }

  // Which areas touch, then greedy colouring, biggest first, so touching
  // areas never share a colour while 8 colours go round.
  const size = new Array(grids.length).fill(0);
  const sumLng = new Array(grids.length).fill(0);
  const sumLat = new Array(grids.length).fill(0);
  const touches = grids.map(() => new Set());
  const near = nearOffsets(Math.max(1, Math.ceil(NEAR_METERS / step)));
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const a = winner[j * nx + i];
      if (a < 0) continue;
      size[a]++;
      sumLng[a] += minLng + (i + 0.5) * dLng;
      sumLat[a] += maxLat - (j + 0.5) * dLat;
      for (const [di, dj] of near) {
        const ii = i + di;
        const jj = j + dj;
        if (ii < 0 || ii >= nx || jj >= ny) continue;
        const b = winner[jj * nx + ii];
        if (b >= 0 && b !== a) {
          touches[a].add(b);
          touches[b].add(a);
        }
      }
    }
  }
  const colorOf = new Array(grids.length).fill(-1);
  const order = grids.map((_, k) => k).sort((a, b) => size[b] - size[a]);
  for (const k of order) {
    if (!size[k]) continue;
    const used = new Set([...touches[k]].map((n) => colorOf[n]));
    let c = 0;
    while (used.has(c) && c < REGION_COLORS.length - 1) c++;
    colorOf[k] = c;
  }

  const labels = [];
  for (let k = 0; k < grids.length; k++) {
    if (size[k] < MIN_LABEL_CELLS) continue;
    labels.push({ name: grids[k].place.name, slug: grids[k].place.slug, size: size[k], latlng: [sumLat[k] / size[k], sumLng[k] / size[k]] });
  }
  labels.sort((a, b) => b.size - a.size); // the map drops overlapping names, smallest first

  return {
    nx,
    ny,
    bounds: [[minLat, minLng], [maxLat, maxLng]],
    winner,
    share,
    colors: colorOf.map((c) => (c >= 0 ? REGION_COLORS[c] : null)),
    names: grids.map((g) => g.place.name),
    slugs: grids.map((g) => g.place.slug),
    labels,
    claimed: size.filter(Boolean).length,
    frame: [minLng, minLat, maxLng, maxLat],
    // What the map says about a spot, or null where no neighbourhood has a
    // majority.
    at(lat, lng) {
      const i = Math.floor((lng - minLng) / dLng);
      const j = Math.floor((maxLat - lat) / dLat);
      if (i < 0 || i >= nx || j < 0 || j >= ny) return null;
      const k = winner[j * nx + i];
      if (k < 0) return null;
      return { name: grids[k].place.name, slug: grids[k].place.slug, pct: share[j * nx + i] };
    },
  };
}

// The coloured areas as an image the size of the lattice, for an image overlay.
export function renderAllPlacesImage(result) {
  const { nx, ny, winner, colors } = result;
  const canvas = document.createElement('canvas');
  canvas.width = nx;
  canvas.height = ny;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(nx, ny);
  const rgb = colors.map((hex) =>
    hex ? [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)] : null
  );
  for (let p = 0; p < winner.length; p++) {
    const k = winner[p];
    if (k < 0 || !rgb[k]) continue;
    const o = p * 4;
    image.data[o] = rgb[k][0];
    image.data[o + 1] = rgb[k][1];
    image.data[o + 2] = rgb[k][2];
    image.data[o + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL('image/png');
}

// Downtown, drawn over the map as an outline rather than coloured in: it
// overlaps the neighbourhoods inside it, so it can't take part in the
// one-neighbourhood-per-spot contest above. The outline is the edge of the
// spots inside more than half of the downtown drawings. Downtown's grid is the
// city-wide one, which may be rotated, so it's read with its angle here.
//
// Returns { loops: [[[lat, lng], ...], ...], labelAt: [lat, lng], bounds,
// inside(lat, lng) } or null when downtown has no drawings or no majority.
const HEX_VERTEX_ANGLES = [0, 1, 2, 3, 4, 5].map((k) => (k * Math.PI) / 3);
export function downtownOutline(places) {
  const downtown = places.find((p) => p.kind === 'downtown');
  if (!downtown?.count || !downtown.grid?.params) return null;
  const { params } = downtown.grid;
  const counts = downtown.grid.counts || decodeRLE(downtown.grid.rle);
  const { r, rMinX, rMinY, nx, ny, angle = 0, lng0, lat0 } = params;
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  const proj = makeLocalProjector(lng0, lat0);
  const half = downtown.count / 2;
  const inMajority = (i) => counts[i] > half;

  // Every hex edge of the majority cells; an edge two of them share is
  // inside the area, so only edges seen once are the outline. Vertices are
  // keyed in the unrotated grid frame, where shared corners match exactly.
  const key = (x, y) => `${Math.round(x * 100)},${Math.round(y * 100)}`;
  const edges = new Map();
  const points = new Map();
  for (let i = 0; i < counts.length; i++) {
    if (!inMajority(i)) continue;
    const [hx, hy] = hexCenterXY(r, rMinX, rMinY, i % nx, Math.floor(i / nx));
    const corners = HEX_VERTEX_ANGLES.map((a) => {
      const x = hx + r * Math.cos(a);
      const y = hy + r * Math.sin(a);
      const k = key(x, y);
      if (!points.has(k)) points.set(k, [x, y]);
      return k;
    });
    for (let v = 0; v < 6; v++) {
      const a = corners[v];
      const b = corners[(v + 1) % 6];
      const e = a < b ? `${a}|${b}` : `${b}|${a}`;
      edges.set(e, edges.has(e) ? null : [a, b]);
    }
  }
  const outline = [...edges.values()].filter(Boolean);
  if (!outline.length) return null;

  // Chain the edges into closed loops.
  const from = new Map();
  for (const [a, b] of outline) {
    if (!from.has(a)) from.set(a, []);
    if (!from.has(b)) from.set(b, []);
    from.get(a).push(b);
    from.get(b).push(a);
  }
  const used = new Set();
  const edgeId = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const toLatLng = (k) => {
    const [x, y] = points.get(k);
    const [rx, ry] = rotate(x, y, cosA, sinA);
    const [lng, lat] = proj.toLngLat(rx, ry);
    return [lat, lng];
  };
  const loops = [];
  for (const [a, b] of outline) {
    if (used.has(edgeId(a, b))) continue;
    const loop = [a];
    let prev = a;
    let cur = b;
    used.add(edgeId(a, b));
    while (cur !== a) {
      loop.push(cur);
      const next = from.get(cur).find((n) => n !== prev && !used.has(edgeId(cur, n)));
      if (!next) break;
      used.add(edgeId(cur, next));
      prev = cur;
      cur = next;
    }
    loops.push(loop.map(toLatLng));
  }

  let minLat = Infinity, minLng = Infinity, maxLat = -Infinity, maxLng = -Infinity;
  let labelAt = null;
  for (const loop of loops) {
    for (const [lat, lng] of loop) {
      minLat = Math.min(minLat, lat);
      maxLat = Math.max(maxLat, lat);
      minLng = Math.min(minLng, lng);
      maxLng = Math.max(maxLng, lng);
      if (!labelAt || lat > labelAt[0]) labelAt = [lat, lng];
    }
  }

  const col = hexColSpacing(r);
  const row = hexRowSpacing(r);
  return {
    loops,
    // The name sits on the outline's northern edge, clear of the
    // neighbourhood names inside it.
    labelAt,
    bounds: [minLng, minLat, maxLng, maxLat],
    inside(lat, lng) {
      const [x0, y0] = proj.toXY(lng, lat);
      const [x, y] = rotate(x0, y0, cosA, -sinA);
      const fx = (x - rMinX) / col;
      let best = -1;
      let bestD = Infinity;
      for (let ix = Math.floor(fx) - 1; ix <= Math.ceil(fx) + 1; ix++) {
        if (ix < 0 || ix >= nx) continue;
        const cy0 = rMinY + (ix % 2 ? row / 2 : 0);
        const iy = Math.round((y - cy0) / row);
        if (iy < 0 || iy >= ny) continue;
        const dx = rMinX + ix * col - x;
        const dy = cy0 + iy * row - y;
        const d = dx * dx + dy * dy;
        if (d < bestD) {
          bestD = d;
          best = iy * nx + ix;
        }
      }
      return best >= 0 && bestD <= r * r && inMajority(best);
    },
  };
}
