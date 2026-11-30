// Reads the buildings inside a drawn boundary straight from the PMTiles file,
// at the full-detail zoom, so the numbers don't depend on what's on screen.
import { PMTiles } from 'pmtiles';
import Pbf from 'pbf';
import { VectorTile } from '@mapbox/vector-tile';

const Z = 16;
const MAX_TILES = 600; // about 115 km²
const CONCURRENCY = 8;

let archive = null;

function lngToX(lng) {
  return ((lng + 180) / 360) * 2 ** Z;
}

function latToY(lat) {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** Z;
}

function toLngLat(x, y) {
  const n = Math.PI - (2 * Math.PI * y) / 2 ** Z;
  return [(x / 2 ** Z) * 360 - 180, (180 / Math.PI) * Math.atan(Math.sinh(n))];
}

// ring: [[lng, lat], ...]
function inside(lng, lat, ring) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

// Clip a ring to the tile square, so a building split across tiles is
// counted once, a piece in each.
function clip(ring, size) {
  const edges = [
    (p) => p.x >= 0,
    (p) => p.x <= size,
    (p) => p.y >= 0,
    (p) => p.y <= size,
  ];
  const cut = [
    (a, b) => a.y + ((b.y - a.y) * (0 - a.x)) / (b.x - a.x),
    (a, b) => a.y + ((b.y - a.y) * (size - a.x)) / (b.x - a.x),
    (a, b) => a.x + ((b.x - a.x) * (0 - a.y)) / (b.y - a.y),
    (a, b) => a.x + ((b.x - a.x) * (size - a.y)) / (b.y - a.y),
  ];
  let pts = ring;
  for (let k = 0; k < 4 && pts.length; k++) {
    const keep = edges[k];
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[(i + pts.length - 1) % pts.length];
      const b = pts[i];
      if (keep(b) !== keep(a)) {
        const t = cut[k](a, b);
        out.push(k < 2 ? { x: k === 0 ? 0 : size, y: t } : { x: t, y: k === 2 ? 0 : size });
      }
      if (keep(b)) out.push(b);
    }
    pts = out;
  }
  return pts;
}

async function readTile(x, y, ring, out) {
  const tile = await archive.getZxy(Z, x, y);
  if (!tile?.data) return;
  const layer = new VectorTile(new Pbf(new Uint8Array(tile.data))).layers.b;
  if (!layer) return;
  const size = layer.extent;
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    // Signed sums: holes wind the other way and subtract themselves.
    let a = 0;
    let cx = 0;
    let cy = 0;
    for (const r of f.loadGeometry()) {
      const p = clip(r, size);
      for (let k = 0; k < p.length; k++) {
        const s = p[k];
        const t = p[(k + 1) % p.length];
        const c = s.x * t.y - t.x * s.y;
        a += c;
        cx += (s.x + t.x) * c;
        cy += (s.y + t.y) * c;
      }
    }
    if (Math.abs(a) < 1e-9) continue;
    const [lng, lat] = toLngLat(x + cx / (3 * a) / size, y + cy / (3 * a) / size);
    if (inside(lng, lat, ring)) out.push({ a: Math.abs(a) / 2, ...f.properties });
  }
}

// ring: [[lng, lat], ...]. Resolves to [{ a: area, e, y, g, af, oy, ... }].
// Areas share one unit, so only their ratios mean anything.
export async function buildingsInBoundary(url, ring) {
  if (!archive) archive = new PMTiles(new URL(url, window.location.href).href);
  const lngs = ring.map((p) => p[0]);
  const lats = ring.map((p) => p[1]);
  const x0 = Math.floor(lngToX(Math.min(...lngs)));
  const x1 = Math.floor(lngToX(Math.max(...lngs)));
  const y0 = Math.floor(latToY(Math.max(...lats)));
  const y1 = Math.floor(latToY(Math.min(...lats)));
  const tiles = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) tiles.push([x, y]);
  if (tiles.length > MAX_TILES) throw new Error('too big');

  const out = [];
  let next = 0;
  const worker = async () => {
    while (next < tiles.length) {
      const [x, y] = tiles[next++];
      await readTile(x, y, ring, out);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return out;
}
