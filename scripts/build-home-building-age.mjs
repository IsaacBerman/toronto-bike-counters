// Pulls a coarse grid of building eras out of the Building Age tiles for the
// homepage card preview. Rerun after rebuilding toronto.pmtiles.
//   node scripts/build-home-building-age.mjs
import fs from 'fs';
import { gunzipSync } from 'zlib';
import { PMTiles } from 'pmtiles';
import { VectorTile } from '@mapbox/vector-tile';
import Pbf from 'pbf';

const FILE = 'public/building-age/toronto.pmtiles';
const OUT = 'app/lib/home-previews/building-age.json';
const Z = 12;
const CELL = 0.006; // degrees of latitude per output cell (~650 m)

const fd = fs.openSync(FILE, 'r');
const source = {
  getKey: () => FILE,
  getBytes: async (offset, length) => {
    const buf = Buffer.alloc(length);
    fs.readSync(fd, buf, 0, length, offset);
    return { data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + length) };
  },
};
const pm = new PMTiles(source);
const lon2x = (lon) => Math.floor(((lon + 180) / 360) * 2 ** Z);
const lat2y = (lat) => {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** Z);
};
const cells = new Map(); // key -> era counts
for (let x = lon2x(-79.65); x <= lon2x(-79.1); x++) {
  for (let y = lat2y(43.86); y <= lat2y(43.57); y++) {
    const t = await pm.getZxy(Z, x, y);
    if (!t) continue;
    let bytes = new Uint8Array(t.data);
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = gunzipSync(bytes);
    const vt = new VectorTile(new Pbf(bytes));
    const layer = vt.layers.g;
    if (!layer) continue;
    for (let i = 0; i < layer.length; i++) {
      const f = layer.feature(i);
      const e = f.properties.e;
      if (!(e >= 0)) continue;
      const g = f.toGeoJSON(x, y, Z).geometry;
      const ring = g.type === 'Polygon' ? g.coordinates[0] : g.coordinates[0][0];
      const lon = ring.reduce((s, p) => s + p[0], 0) / ring.length;
      const lat = ring.reduce((s, p) => s + p[1], 0) / ring.length;
      const key = `${Math.round(lon / (CELL * 1.38))}:${Math.round(lat / CELL)}`;
      let c = cells.get(key);
      if (!c) cells.set(key, (c = { n: 0, lon: 0, lat: 0, eras: {} }));
      c.n++;
      c.lon += lon;
      c.lat += lat;
      c.eras[e] = (c.eras[e] || 0) + 1;
    }
  }
}
const out = [];
for (const c of cells.values()) {
  if (c.n < 3) continue;
  const e = Number(Object.entries(c.eras).sort((a, b) => b[1] - a[1])[0][0]);
  out.push([+(c.lon / c.n).toFixed(4), +(c.lat / c.n).toFixed(4), e]);
}
fs.writeFileSync(OUT, JSON.stringify(out));
console.log(`${out.length} cells -> ${OUT}`);
