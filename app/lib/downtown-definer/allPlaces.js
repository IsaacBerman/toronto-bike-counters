// "All neighbourhoods": one map of a city coloured by which neighbourhood each
// spot belongs to. A neighbourhood's area is the ground inside more than half
// of its drawings (or a third, where no coloured neighbourhood has a
// majority). Where several overlap, the smallest wins, so one inside another
// (Yonge and Eglinton in Midtown) always shows; a neighbourhood mostly covered
// by the ones inside it becomes a dashed outline instead (as Downtown always
// is). Ground nobody reaches a third on stays blank. Computed from the grids
// already in the places bundle, so it costs no request.

import { decodeRLE, makeLocalProjector, hexColSpacing, hexRowSpacing, hexCenterXY, rotate, DEG, METERS_PER_DEG_LAT } from './heatmapGrid.js';

// Categorical colours from the site's validated chart palette. They only
// tell neighbouring areas apart (each area is labelled with its name), so
// they're assigned by adjacency, not one per neighbourhood.
export const REGION_COLORS = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'];
// Pairs of REGION_COLORS (by index) whose hues are close enough to blur
// together once tinted toward white: blue/purple, orange/red, the two greens,
// orange/yellow, pink/red. Touching areas avoid these when another colour is free.
const SIMILAR_COLORS = [[0, 6], [1, 7], [2, 5], [1, 3], [4, 7]];
const similarTo = REGION_COLORS.map((_, c) => new Set(SIMILAR_COLORS.flatMap(([a, b]) => (a === c ? [b] : b === c ? [a] : []))));

const MAX_LATTICE_POINTS = 250000;
const MIN_STEP_METERS = 30;
// "All neighbourhoods" appears once this many places have drawings, Downtown
// included (see allPlacesAvailable).
export const ALL_MIN_PLACES = 3;
// Areas closer than this count as touching for colouring, so two areas split
// by a thin blank strip still get different colours.
const NEAR_METERS = 150;
// Nesting (see computeAllPlaces): a neighbourhood is inside another when this
// share of its majority area lies within the other's, and the other becomes a
// dashed outline once UMBRELLA_MIN_CHILDREN neighbourhoods sit inside it, or
// once at least two do and they cover UMBRELLA_COVER of it.
const CHILD_INSIDE = 0.7;
const UMBRELLA_MIN_CHILDREN = 3;
const UMBRELLA_COVER = 0.5;
// Ground no coloured neighbourhood has a majority on (dashed outlines don't
// count, or the fallback would hardly ever apply: they cover most of a city)
// still goes to the one with the highest share there, if that's at least this and at least
// FALLBACK_MIN_DRAWINGS people's drawings cover it. Faint, since few agree.
// The second rule keeps one person's shape out while a neighbourhood has only
// two or three drawings (where one drawing is already a third or a half).
const FALLBACK_SHARE = 0.33;
// Contested ground (see computeAllPlaces): the other neighbourhood's majority
// must come from at least this many drawings.
const CONTESTED_MIN_DRAWINGS = 3;
const FALLBACK_MIN_DRAWINGS = 2;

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

// The count at (lng, lat) read smoothly: interpolated linearly between the
// three hex centers around the point (hex centers form a triangular lattice,
// and the three nearest are the corners of the triangle containing it). A
// line drawn straight across the hexes then comes out straight where the
// share crosses a threshold, instead of following the hex edges. Cells
// outside the grid or the city count as 0.
function smoothCountAt(g, lng, lat) {
  const [x, y] = g.proj.toXY(lng, lat);
  const { rMinX, rMinY, nx, ny } = g.params;
  const ixA = Math.floor((x - rMinX) / g.col);
  // The four centers around the point (two in each neighbouring column);
  // keep the nearest three.
  let ax = 0, ay = 0, ac = 0, ad = Infinity;
  let bx = 0, by = 0, bc = 0, bd = Infinity;
  let cx = 0, cy = 0, cc = 0, cd = Infinity;
  for (let ix = ixA; ix <= ixA + 1; ix++) {
    const px = rMinX + ix * g.col;
    const cy0 = rMinY + (ix % 2 ? g.row / 2 : 0);
    const iyA = Math.floor((y - cy0) / g.row);
    for (let iy = iyA; iy <= iyA + 1; iy++) {
      const py = cy0 + iy * g.row;
      const v = ix >= 0 && ix < nx && iy >= 0 && iy < ny ? g.counts[iy * nx + ix] : 0;
      const pc = v > 0 ? v : 0;
      const pd = (px - x) ** 2 + (py - y) ** 2;
      if (pd < ad) {
        cx = bx; cy = by; cc = bc; cd = bd;
        bx = ax; by = ay; bc = ac; bd = ad;
        ax = px; ay = py; ac = pc; ad = pd;
      } else if (pd < bd) {
        cx = bx; cy = by; cc = bc; cd = bd;
        bx = px; by = py; bc = pc; bd = pd;
      } else if (pd < cd) {
        cx = px; cy = py; cc = pc; cd = pd;
      }
    }
  }
  if (!ac && !bc && !cc) return 0;
  const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
  if (!det) return ac;
  const wa = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det;
  const wb = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det;
  return wa * ac + wb * bc + (1 - wa - wb) * cc;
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
  const N = nx * ny;

  // Pass 1: every neighbourhood with a majority at each spot (its share of
  // its own drawings covering the spot is over half), kept as a flat list
  // per spot, plus each one's majority area and how much each pair overlaps.
  const start = new Int32Array(N + 1);
  // Shares at or over FALLBACK_SHARE but not a majority, per spot, as a
  // second flat list.
  const weakStart = new Int32Array(N + 1);
  const weakWho = [];
  const weakPct = [];
  const who = [];
  const pct = [];
  const area = new Array(grids.length).fill(0);
  const overlap = new Map(); // a * G + b (a < b) -> spots
  const G = grids.length;
  // Each row only reads the neighbourhoods whose window crosses it, and each
  // of those only across its window's columns, gathered per spot in k order.
  const rowWho = Array.from({ length: nx }, () => []);
  const rowPct = Array.from({ length: nx }, () => []);
  const rowWeakWho = Array.from({ length: nx }, () => []);
  const rowWeakPct = Array.from({ length: nx }, () => []);
  for (let j = 0; j < ny; j++) {
    const lat = maxLat - (j + 0.5) * dLat;
    for (let i = 0; i < nx; i++) {
      rowWho[i].length = 0;
      rowPct[i].length = 0;
      rowWeakWho[i].length = 0;
      rowWeakPct[i].length = 0;
    }
    for (let k = 0; k < G; k++) {
      const w = grids[k].window;
      if (lat < w[1] || lat > w[3]) continue;
      const i0 = Math.max(0, Math.floor((w[0] - minLng) / dLng - 0.5));
      const i1 = Math.min(nx - 1, Math.ceil((w[2] - minLng) / dLng - 0.5));
      for (let i = i0; i <= i1; i++) {
        const lng = minLng + (i + 0.5) * dLng;
        if (lng < w[0] || lng > w[2]) continue;
        const c = countAt(grids[k], lng, lat);
        if (c <= 0) continue;
        const s = c / grids[k].place.count;
        if (s <= 0.5) {
          if (s >= FALLBACK_SHARE && c >= FALLBACK_MIN_DRAWINGS) {
            rowWeakWho[i].push(k);
            rowWeakPct[i].push(Math.round(s * 100));
          }
          continue;
        }
        rowWho[i].push(k);
        rowPct[i].push(Math.round(s * 100));
        area[k]++;
      }
    }
    for (let i = 0; i < nx; i++) {
      const p = j * nx + i;
      start[p] = who.length;
      weakStart[p] = weakWho.length;
      const ks = rowWho[i];
      for (let x = 0; x < ks.length; x++) {
        who.push(ks[x]);
        pct.push(rowPct[i][x]);
        for (let y = x + 1; y < ks.length; y++) {
          const key = ks[x] * G + ks[y]; // ks is in k order, so ks[x] < ks[y]
          overlap.set(key, (overlap.get(key) || 0) + 1);
        }
      }
      for (let x = 0; x < rowWeakWho[i].length; x++) {
        weakWho.push(rowWeakWho[i][x]);
        weakPct.push(rowWeakPct[i][x]);
      }
    }
  }
  start[N] = who.length;
  weakStart[N] = weakWho.length;

  // Nesting. A neighbourhood is inside another when most of its majority
  // area (CHILD_INSIDE) lies within the other's and it's the smaller of the
  // two. A neighbourhood becomes an umbrella, drawn as a dashed outline like
  // Downtown, once UMBRELLA_MIN_CHILDREN neighbourhoods sit inside it (a big
  // region like West End can't wait for its parts to fill it), or once two or
  // more do and they cover UMBRELLA_COVER of it. One neighbourhood inside
  // another never makes it an umbrella; it stays a coloured area around it.
  const children = grids.map(() => []);
  for (const [key, n] of overlap) {
    const a = Math.floor(key / G);
    const b = key % G;
    const [small, big] = area[a] <= area[b] ? [a, b] : [b, a];
    if (area[small] && n / area[small] >= CHILD_INSIDE) children[big].push(small);
  }
  const covered = new Array(G).fill(0);
  for (let p = 0; p < N; p++) {
    for (let x = start[p]; x < start[p + 1]; x++) {
      const k = who[x];
      if (!children[k].length) continue;
      for (let y = start[p]; y < start[p + 1]; y++) {
        if (y !== x && children[k].includes(who[y])) {
          covered[k]++;
          break;
        }
      }
    }
  }
  const umbrella = grids.map(
    (_, k) =>
      area[k] > 0 &&
      (children[k].length >= UMBRELLA_MIN_CHILDREN ||
        (children[k].length >= 2 && covered[k] / area[k] >= UMBRELLA_COVER))
  );

  // Pass 2: each spot goes to the SMALLEST non-umbrella neighbourhood with a
  // majority there, so a neighbourhood inside another always shows, and the
  // bigger one fills the ground around it.
  const winner = new Int16Array(N).fill(-1);
  const share = new Uint8Array(N);
  for (let p = 0; p < N; p++) {
    let best = -1;
    for (let x = start[p]; x < start[p + 1]; x++) {
      const k = who[x];
      if (umbrella[k]) continue;
      if (best < 0 || area[k] < area[who[best]]) best = x;
    }
    if (best >= 0) {
      winner[p] = who[best];
      share[p] = pct[best];
    } else {
      // No coloured neighbourhood has a majority here: the highest minority
      // share, if any, and the smaller neighbourhood on a tie.
      let bw = -1;
      for (let x = weakStart[p]; x < weakStart[p + 1]; x++) {
        const k = weakWho[x];
        if (umbrella[k]) continue;
        if (bw < 0 || weakPct[x] > weakPct[bw] || (weakPct[x] === weakPct[bw] && area[k] < area[weakWho[bw]])) bw = x;
      }
      if (bw >= 0) {
        winner[p] = weakWho[bw];
        share[p] = weakPct[bw];
      }
    }
  }

  // Which areas touch, then greedy colouring, biggest first, so touching
  // areas never share a colour while 8 colours go round.
  const size = new Array(G).fill(0);
  const touches = grids.map(() => new Set());
  const near = nearOffsets(Math.max(1, Math.ceil(NEAR_METERS / step)));
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const a = winner[j * nx + i];
      if (a < 0) continue;
      size[a]++;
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
  const colorOf = new Array(G).fill(-1);
  const order = grids.map((_, k) => k).sort((a, b) => size[b] - size[a]);
  for (const k of order) {
    if (!size[k]) continue;
    const used = [...touches[k]].map((n) => colorOf[n]).filter((c) => c >= 0);
    const usedSet = new Set(used);
    // Among colours no touching area has, take the first with the fewest
    // touching areas in a similar colour; if all are taken, the last colour.
    let best = REGION_COLORS.length - 1;
    let bestClash = Infinity;
    for (let c = 0; c < REGION_COLORS.length; c++) {
      if (usedSet.has(c)) continue;
      const clash = used.filter((u) => similarTo[c].has(u)).length;
      if (clash < bestClash) {
        best = c;
        bestClash = clash;
        if (!clash) break;
      }
    }
    colorOf[k] = best;
  }

  // Each name goes on the spot deepest inside the area it's shown with (the
  // farthest from any other colour or blank), not its average position, which
  // for a split or curved area can land off it. Ties go to the more agreed
  // spot. Depth is a two-pass chamfer distance within each area.
  const depth = new Float32Array(N);
  for (let p = 0; p < N; p++) {
    const k = winner[p];
    if (k < 0) continue;
    const i = p % nx;
    const j = (p - i) / nx;
    const edge =
      i === 0 || j === 0 || i === nx - 1 || j === ny - 1 ||
      winner[p - 1] !== k || winner[p + 1] !== k || winner[p - nx] !== k || winner[p + nx] !== k;
    depth[p] = edge ? 1 : Infinity;
  }
  const relax = (p, q, d) => {
    if (winner[q] === winner[p] && depth[q] + d < depth[p]) depth[p] = depth[q] + d;
  };
  for (let j = 1; j < ny; j++) {
    for (let i = 1; i < nx - 1; i++) {
      const p = j * nx + i;
      if (winner[p] < 0) continue;
      relax(p, p - 1, 1);
      relax(p, p - nx, 1);
      relax(p, p - nx - 1, Math.SQRT2);
      relax(p, p - nx + 1, Math.SQRT2);
    }
  }
  for (let j = ny - 2; j >= 0; j--) {
    for (let i = nx - 2; i >= 1; i--) {
      const p = j * nx + i;
      if (winner[p] < 0) continue;
      relax(p, p + 1, 1);
      relax(p, p + nx, 1);
      relax(p, p + nx + 1, Math.SQRT2);
      relax(p, p + nx - 1, Math.SQRT2);
    }
  }
  const bestAt = new Int32Array(G).fill(-1);
  const bestScore = new Float32Array(G).fill(-1);
  for (let p = 0; p < N; p++) {
    const k = winner[p];
    if (k < 0) continue;
    const score = depth[p] + share[p] / 1000;
    if (score > bestScore[k]) {
      bestScore[k] = score;
      bestAt[k] = p;
    }
  }

  const labels = [];
  for (let k = 0; k < G; k++) {
    if (!size[k] || bestAt[k] < 0) continue;
    const i = bestAt[k] % nx;
    const j = (bestAt[k] - i) / nx;
    labels.push({
      name: grids[k].place.name,
      slug: grids[k].place.slug,
      size: size[k],
      // The map shows a name once its area is big enough on screen at the
      // current zoom, so small ones (Mirvish Village) appear as you zoom in.
      areaM2: size[k] * step * step,
      latlng: [maxLat - (j + 0.5) * dLat, minLng + (i + 0.5) * dLng],
    });
  }
  labels.sort((a, b) => b.size - a.size); // the map drops overlapping names, smallest first

  // Umbrella outlines: the edge of each umbrella's majority area on the
  // lattice, chained into loops, named on the northern edge.
  const toLatLng = (i, j) => [maxLat - j * dLat, minLng + i * dLng];
  const outlines = [];
  for (let k = 0; k < G; k++) {
    if (!umbrella[k]) continue;
    const inK = new Uint8Array(N);
    for (let p = 0; p < N; p++) {
      for (let x = start[p]; x < start[p + 1]; x++) {
        if (who[x] === k) {
          inK[p] = 1;
          break;
        }
      }
    }
    const loops = latticeOutline(inK, nx, ny).map((loop) => loop.map(([i, j]) => toLatLng(i, j)));
    if (!loops.length) continue;
    let labelAt = null;
    for (const loop of loops) for (const ll of loop) if (!labelAt || ll[0] > labelAt[0]) labelAt = ll;
    outlines.push({ name: grids[k].place.name, slug: grids[k].place.slug, loops, labelAt, inside: inK });
  }

  // Contested ground: spots where another coloured neighbourhood also has a
  // majority besides the one shown, from at least CONTESTED_MIN_DRAWINGS
  // drawings (so one person's shape isn't a dispute), and neither sits inside
  // the other (that's nesting). The image stripes these in the other one's
  // colour, fainter the lower its share (the other with the highest share,
  // if several), so a spot shows both.
  const nested = (a, b) => children[a].includes(b) || children[b].includes(a);
  const otherOf = new Int16Array(N).fill(-1);
  const otherShare = new Uint8Array(N);
  for (let p = 0; p < N; p++) {
    const a = winner[p];
    if (a < 0 || start[p + 1] - start[p] < 2) continue;
    for (let x = start[p]; x < start[p + 1]; x++) {
      const b = who[x];
      if (b === a || umbrella[b] || nested(a, b)) continue;
      if (Math.round((pct[x] / 100) * grids[b].place.count) < CONTESTED_MIN_DRAWINGS) continue;
      if (otherOf[p] < 0 || pct[x] > otherShare[p]) {
        otherOf[p] = b;
        otherShare[p] = pct[x];
      }
    }
  }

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
    outlines: outlines.map((o) => ({ name: o.name, slug: o.slug, loops: o.loops, labelAt: o.labelAt, inside: o.inside })),
    claimed: size.filter(Boolean).length,
    otherOf,
    otherShare,
    // Slugs of the neighbourhoods drawn as dashed outlines.
    umbrellaSlugs: grids.filter((_, k) => umbrella[k]).map((g) => g.place.slug),
    // Neighbourhood k's share (%) at a point, read smoothly.
    shareAt(k, lng, lat) {
      return (smoothCountAt(grids[k], lng, lat) / grids[k].place.count) * 100;
    },
    // The same contest as pass 2 at any point, on smoothly read counts, for
    // drawing the edges of the areas finer than the lattice (see
    // allPlacesPixels). Only the neighbourhoods in `candidates` (indexes;
    // the renderer passes the ones that win the lattice spots around the
    // point) take part, which keeps it fast. Returns [index, share %, the
    // contesting neighbourhood's index or -1, its share %] or null.
    winnerAt(lng, lat, candidates) {
      let best = -1;
      let bestPct = 0;
      let weak = -1;
      let weakPct = 0;
      const major = []; // [k, share %, count] of every majority here
      for (const k of candidates) {
        if (umbrella[k]) continue;
        const w = grids[k].window;
        if (lng < w[0] || lng > w[2] || lat < w[1] || lat > w[3]) continue;
        const c = smoothCountAt(grids[k], lng, lat);
        if (c <= 0) continue;
        const s = c / grids[k].place.count;
        if (s > 0.5) {
          major.push([k, s * 100, c]);
          if (best < 0 || area[k] < area[best]) {
            best = k;
            bestPct = s * 100;
          }
        } else if (s >= FALLBACK_SHARE && c >= FALLBACK_MIN_DRAWINGS) {
          const sp = s * 100;
          if (weak < 0 || sp > weakPct || (sp === weakPct && area[k] < area[weak])) {
            weak = k;
            weakPct = sp;
          }
        }
      }
      if (best < 0) return weak >= 0 ? [weak, weakPct, -1, 0] : null;
      // The contest, as in otherOf above.
      let other = -1;
      let otherPct = 0;
      for (const [k, sp, c] of major) {
        if (k === best || nested(best, k) || c < CONTESTED_MIN_DRAWINGS - 0.5) continue;
        if (other < 0 || sp > otherPct) {
          other = k;
          otherPct = sp;
        }
      }
      return [best, bestPct, other, otherPct];
    },
    frame: [minLng, minLat, maxLng, maxLat],
  };
}

// The result without its methods (winnerAt, shareAt), which can't be sent
// from a worker and are only needed to draw the image.
export function allPlacesData(result) {
  const plain = { ...result };
  delete plain.winnerAt;
  delete plain.shareAt;
  return plain;
}

// Reads the neighbourhoods' own grids on the main thread, for the map's
// tooltip: every drawn neighbourhood's share at a point. Grids are decoded
// on first use.
export function makePlaceSampler(places) {
  let grids = null;
  const ready = () => {
    if (grids) return;
    grids = placesForAll(places).map(prepare);
  };
  return {
    // [{ name, slug, pct, count }], highest share first.
    sharesAt(lat, lng) {
      ready();
      const out = [];
      for (const g of grids) {
        const w = g.window;
        if (lng < w[0] || lng > w[2] || lat < w[1] || lat > w[3]) continue;
        const c = countAt(g, lng, lat);
        if (c > 0) out.push({ name: g.place.name, slug: g.place.slug, pct: Math.round((c / g.place.count) * 100), count: c });
      }
      return out.sort((a, b) => b.pct - a.pct);
    },
  };
}

// The edge of the ground a neighbourhood is coloured on, as smoothed loops
// of [lat, lng], for highlighting it on hover. Traced on the refined image's
// pixels (regions.fine, set once it's drawn) so it follows the colours
// exactly, else on the lattice. Only the box around the neighbourhood's
// lattice spots is scanned. Cached on the regions object (cleared when the
// refined pixels arrive).
export function areaOutline(regions, slug) {
  if (!regions.areaOutlines) regions.areaOutlines = new Map();
  if (!regions.areaOutlines.has(slug)) {
    const { nx, ny, bounds, winner, slugs, fine } = regions;
    const k = slugs.indexOf(slug);
    let loops = [];
    if (k >= 0) {
      let i0 = nx, i1 = -1, j0 = ny, j1 = -1;
      for (let p = 0; p < winner.length; p++) {
        if (winner[p] !== k) continue;
        const i = p % nx;
        const j = (p - i) / nx;
        if (i < i0) i0 = i;
        if (i > i1) i1 = i;
        if (j < j0) j0 = j;
        if (j > j1) j1 = j;
      }
      if (i1 >= 0) {
        const F = fine ? fine.width / nx : 1;
        const W = nx * F;
        const H = ny * F;
        const grid = fine ? fine.winner : winner;
        // The box, a lattice spot wider each side (refined edges can reach
        // past the lattice's).
        const x0 = Math.max(0, (i0 - 1) * F);
        const y0 = Math.max(0, (j0 - 1) * F);
        const x1 = Math.min(W, (i1 + 2) * F);
        const y1 = Math.min(H, (j1 + 2) * F);
        const bw = x1 - x0;
        const bh = y1 - y0;
        const mask = new Uint8Array(bw * bh);
        for (let y = 0; y < bh; y++) {
          for (let x = 0; x < bw; x++) if (grid[(y0 + y) * W + x0 + x] === k) mask[y * bw + x] = 1;
        }
        const [[minLat, minLng], [maxLat, maxLng]] = bounds;
        const dLat = (maxLat - minLat) / H;
        const dLng = (maxLng - minLng) / W;
        // Drop specks under a lattice spot's worth of pixels around.
        loops = latticeOutline(mask, bw, bh)
          .filter((loop) => loop.length > 4 * F)
          .map((loop) => smoothOutlineLoop(loop.map(([i, j]) => [maxLat - (y0 + j) * dLat, minLng + (x0 + i) * dLng])));
      }
    }
    regions.areaOutlines.set(slug, loops);
  }
  return regions.areaOutlines.get(slug);
}

// What the map says about a spot: the neighbourhood it's coloured as (or
// null), and the umbrella neighbourhoods it's inside. A plain function of the
// result's data (not a method), so it works on a result sent from a worker.
export function regionAt(regions, lat, lng) {
  const { nx, ny, bounds, winner, share, names, slugs, outlines } = regions;
  const [[minLat, minLng], [maxLat, maxLng]] = bounds;
  const i = Math.floor(((lng - minLng) / (maxLng - minLng)) * nx);
  const j = Math.floor(((maxLat - lat) / (maxLat - minLat)) * ny);
  if (i < 0 || i >= nx || j < 0 || j >= ny) return null;
  const p = j * nx + i;
  const within = outlines.filter((o) => o.inside[p]).map((o) => o.name);
  const k = winner[p];
  if (k < 0 && !within.length) return null;
  return k < 0 ? { name: null, within } : { name: names[k], slug: slugs[k], pct: share[p], within };
}

// The outline of the cells set in `mask` (nx by ny), as closed loops of
// lattice corners [i, j]: every cell edge with the mask on one side only,
// chained end to end.
function latticeOutline(mask, nx, ny) {
  const on = (i, j) => i >= 0 && j >= 0 && i < nx && j < ny && mask[j * nx + i] === 1;
  const next = new Map(); // corner "i,j" -> list of corners it connects to
  const link = (a, b) => {
    const ka = `${a[0]},${a[1]}`;
    if (!next.has(ka)) next.set(ka, []);
    next.get(ka).push(b);
  };
  // Directed edges, cell on the left, so each loop walks one way round.
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      if (!on(i, j)) continue;
      if (!on(i, j - 1)) link([i, j], [i + 1, j]);
      if (!on(i + 1, j)) link([i + 1, j], [i + 1, j + 1]);
      if (!on(i, j + 1)) link([i + 1, j + 1], [i, j + 1]);
      if (!on(i - 1, j)) link([i, j + 1], [i, j]);
    }
  }
  const loops = [];
  for (const [startKey, list] of next) {
    while (list.length) {
      const loop = [startKey.split(',').map(Number)];
      let cur = list.pop();
      let guard = 0;
      while (`${cur[0]},${cur[1]}` !== startKey && guard++ < 1e6) {
        loop.push(cur);
        const out = next.get(`${cur[0]},${cur[1]}`);
        if (!out?.length) break;
        cur = out.pop();
      }
      if (loop.length > 2) loops.push(loop);
    }
  }
  return loops;
}

// The coloured areas as an image, for an image overlay. Each spot is as
// solid as its share: a third of the drawings (the lowest that shows,
// FALLBACK_SHARE) is faint, every drawing is full strength, evenly in
// between, so a neighbourhood's agreed core reads darker than its contested
// edges the way its heatmap does. The colour shifts too: a light tint of the
// area's colour (mixed SHADE_LIGHT with white) where few agree, the colour
// itself at SHADE_MID of the way up, and a deeper shade (mixed SHADE_DARK
// with black) where all agree.
const SHARE_ALPHA_MIN = 0.25;
const SHADE_LIGHT = 0.65;
const SHADE_MID = 0.5;
const SHADE_DARK = 0.25;
// The image is drawn REFINE times finer than the lattice, every pixel shaded
// by its neighbourhood's share read smoothly between hex centers
// (result.shareAt), so the shading is a gradient rather than lattice blocks.
// Spots whose neighbours all have the same colour keep the lattice's
// neighbourhood; along the edges of the areas each fine pixel's neighbourhood
// is worked out again (result.winnerAt), so an edge drawn as a straight line
// stays straight. That takes a moment on a phone, so the map first shows the
// plain lattice image (refine = false) and swaps in the refined one when it's
// ready.
const REFINE = 4;
// Contested ground in the refined image: a diagonal stripe STRIPE_WIDTH fine
// pixels wide every STRIPE_EVERY, in the other neighbourhood's colour, mixed
// in from STRIPE_MIN_MIX (a bare majority) to STRIPE_MAX_MIX (all its
// drawings). The stripes are part of the image, so they line up exactly
// with the colours and scale with the map.
const STRIPE_EVERY = 4;
const STRIPE_WIDTH = 1;
const STRIPE_MIN_MIX = 0.35;
const STRIPE_MAX_MIX = 0.75;
function stripeRGBA(rgb, otherPct, out, o) {
  const t = Math.max(0, Math.min(1, (otherPct - 50) / 50));
  const mix = STRIPE_MIN_MIX + (STRIPE_MAX_MIX - STRIPE_MIN_MIX) * t;
  for (let c = 0; c < 3; c++) out[o + c] = Math.round(out[o + c] + (rgb[c] - out[o + c]) * mix);
  out[o + 3] = Math.max(out[o + 3], Math.round(255 * (SHARE_ALPHA_MIN + (1 - SHARE_ALPHA_MIN) * mix)));
}
const onStripe = (fx, fy) => (fx + fy) % STRIPE_EVERY < STRIPE_WIDTH;
function shadeRGBA(rgb, pct, out, o) {
  const t = Math.max(0, Math.min(1, (pct - 33) / 67));
  const light = t < SHADE_MID ? SHADE_LIGHT * (1 - t / SHADE_MID) : 0;
  const dark = t > SHADE_MID ? (SHADE_DARK * (t - SHADE_MID)) / (1 - SHADE_MID) : 0;
  for (let c = 0; c < 3; c++) {
    const v = rgb[c];
    out[o + c] = Math.round((v + (255 - v) * light) * (1 - dark));
  }
  out[o + 3] = Math.round(255 * (SHARE_ALPHA_MIN + (1 - SHARE_ALPHA_MIN) * t));
}
// The image's pixels ({ width, height, data: RGBA }), lattice-sized when
// refine is false. No DOM, so it runs in the worker (allPlaces.worker.js).
export function allPlacesPixels(result, refine = true) {
  const { nx, ny, winner, colors, share, bounds, winnerAt, shareAt, otherOf, otherShare } = result;
  const F = refine && winnerAt ? REFINE : 1;
  const W = nx * F;
  const H = ny * F;
  const data = new Uint8ClampedArray(W * H * 4);
  // Which neighbourhood each refined pixel shows, for tracing hover outlines
  // that match the image (areaOutline).
  const fineWinner = F > 1 ? new Int16Array(W * H).fill(-1) : null;
  const rgb = colors.map((hex) =>
    hex ? [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)] : null
  );
  const [[minLat, minLng], [maxLat, maxLng]] = bounds;
  const fLng = (maxLng - minLng) / W;
  const fLat = (maxLat - minLat) / H;
  const candidates = [];
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const p = j * nx + i;
      const k = winner[p];
      let edge = false;
      candidates.length = 0;
      if (F > 1) {
        for (let dj = -1; dj <= 1; dj++) {
          for (let di = -1; di <= 1; di++) {
            const ii = i + di;
            const jj = j + dj;
            if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
            const q = jj * nx + ii;
            const n = winner[q];
            if (n !== k || otherOf[q] !== otherOf[p]) edge = true;
            if (n >= 0 && !candidates.includes(n)) candidates.push(n);
            if (otherOf[q] >= 0 && !candidates.includes(otherOf[q])) candidates.push(otherOf[q]);
          }
        }
      }
      if (!edge) {
        if (k < 0 || !rgb[k]) continue;
        if (F === 1) {
          shadeRGBA(rgb[k], share[p], data, p * 4);
          continue;
        }
        for (let y = 0; y < F; y++) {
          const fy = j * F + y;
          const lat = maxLat - (fy + 0.5) * fLat;
          for (let x = 0; x < F; x++) {
            const fx = i * F + x;
            const lng = minLng + (fx + 0.5) * fLng;
            const o = (fy * W + fx) * 4;
            fineWinner[fy * W + fx] = k;
            shadeRGBA(rgb[k], shareAt(k, lng, lat), data, o);
            if (otherOf[p] >= 0 && rgb[otherOf[p]] && onStripe(fx, fy)) stripeRGBA(rgb[otherOf[p]], otherShare[p], data, o);
          }
        }
        continue;
      }
      for (let y = 0; y < F; y++) {
        const fy = j * F + y;
        const lat = maxLat - (fy + 0.5) * fLat;
        for (let x = 0; x < F; x++) {
          const fx = i * F + x;
          const hit = winnerAt(minLng + (fx + 0.5) * fLng, lat, candidates);
          if (!hit || !rgb[hit[0]]) continue;
          fineWinner[fy * W + fx] = hit[0];
          const o = (fy * W + fx) * 4;
          shadeRGBA(rgb[hit[0]], hit[1], data, o);
          if (hit[2] >= 0 && rgb[hit[2]] && onStripe(fx, fy)) stripeRGBA(rgb[hit[2]], hit[3], data, o);
        }
      }
    }
  }
  return { width: W, height: H, data, winner: fineWinner };
}

// The outline of the hex cells passing test(index), as closed loops of
// [lat, lng] along the hex edges. Works on rotated grids (the city-wide one).
function hexOutlineLoops(params, counts, test) {
  const { r, rMinX, rMinY, nx, angle = 0, lng0, lat0 } = params;
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  const proj = makeLocalProjector(lng0, lat0);

  // Every hex edge of the cells that pass; an edge two of them share is
  // inside the area, so only edges seen once are the outline. Vertices are
  // keyed in the unrotated grid frame, where shared corners match exactly.
  const key = (x, y) => `${Math.round(x * 100)},${Math.round(y * 100)}`;
  const edges = new Map();
  const points = new Map();
  for (let i = 0; i < counts.length; i++) {
    if (!test(i)) continue;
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
  if (!outline.length) return [];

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
  return loops;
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
  const loops = hexOutlineLoops(params, counts, inMajority);
  if (!loops.length) return null;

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

// Outlines traced along the lattice (or hex grid) come out as staircases.
// For drawing, smooth a closed loop of [lat, lng]: take the midpoint of each
// edge (turns stairs into diagonals), drop points within SMOOTH_TOLERANCE
// cells of a straight line (Douglas-Peucker), then round each corner only
// slightly, cutting at most SMOOTH_CORNER cells from it, so straight edges
// stay straight and the shape isn't pulled in. The traced loop itself stays
// as is for labels and hit tests.
const SMOOTH_TOLERANCE = 0.75;
const SMOOTH_CORNER = 0.75;
export function smoothOutlineLoop(loop) {
  if (!loop || loop.length < 4) return loop;
  const [lat0, lng0] = loop[0];
  const kx = Math.cos(lat0 * DEG) * METERS_PER_DEG_LAT;
  const ky = METERS_PER_DEG_LAT;
  const pts = loop.map(([lat, lng]) => [(lng - lng0) * kx, (lat - lat0) * ky]);
  const n = pts.length;

  const lengths = [];
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    lengths.push(Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const step = [...lengths].sort((a, b) => a - b)[Math.floor(n / 2)] || 1;

  let mids = pts.map((a, i) => {
    const b = pts[(i + 1) % n];
    return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  });

  // Douglas-Peucker on the closed loop: split it at the point farthest from
  // the first, simplify each half.
  const tolerance = step * SMOOTH_TOLERANCE;
  const distToSegment = (p, a, b) => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
  };
  const simplify = (line) => {
    const keep = new Uint8Array(line.length);
    keep[0] = keep[line.length - 1] = 1;
    const stack = [[0, line.length - 1]];
    while (stack.length) {
      const [s, e] = stack.pop();
      let far = -1;
      let farD = tolerance;
      for (let i = s + 1; i < e; i++) {
        const d = distToSegment(line[i], line[s], line[e]);
        if (d > farD) {
          farD = d;
          far = i;
        }
      }
      if (far >= 0) {
        keep[far] = 1;
        stack.push([s, far], [far, e]);
      }
    }
    return line.filter((_, i) => keep[i]);
  };
  let split = 0;
  let splitD = -1;
  for (let i = 1; i < mids.length; i++) {
    const d = Math.hypot(mids[i][0] - mids[0][0], mids[i][1] - mids[0][1]);
    if (d > splitD) {
      splitD = d;
      split = i;
    }
  }
  const simplified = [
    ...simplify(mids.slice(0, split + 1)).slice(0, -1),
    ...simplify([...mids.slice(split), mids[0]]).slice(0, -1),
  ];
  if (simplified.length >= 4) mids = simplified;

  const out = [];
  const maxCut = step * SMOOTH_CORNER;
  for (let i = 0; i < mids.length; i++) {
    const a = mids[i];
    const b = mids[(i + 1) % mids.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const t = len ? Math.min(0.25, maxCut / len) : 0;
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    out.push([b[0] + (a[0] - b[0]) * t, b[1] + (a[1] - b[1]) * t]);
  }
  return out.map(([x, y]) => [lat0 + y / ky, lng0 + x / kx]);
}
