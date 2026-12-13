// Small drawings of each tool's data for the homepage cards. Runs at build
// time (the homepage is static), so the previews follow the data on every
// deploy. Everything is drawn in "Toronto north": the map is turned 17°
// clockwise so the street grid runs straight up and across.
import fs from 'fs';
import path from 'path';
import { LINES } from '../slow-zones/stations';
import { ERAS } from '../../components/building-age/eras';
import { CANDIDATE_COLORS_2026, NO_RESULT_COLOR } from '../../components/elections/results';
import buildingAgeCells from './building-age.json';

export const W = 400;
export const H = 150;
const PAD = 8;

const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(process.cwd(), rel), 'utf8'));

const TILT = (17 * Math.PI) / 180;
const LAT0 = 43.72;
const LON0 = -79.39;
const KX = Math.cos((LAT0 * Math.PI) / 180);
const COS = Math.cos(TILT);
const SIN = Math.sin(TILT);

// lon/lat -> kilometres-ish plane, turned to Toronto north.
function turn([lon, lat]) {
  const x = (lon - LON0) * KX;
  const y = lat - LAT0;
  return [x * COS + y * SIN, -x * SIN + y * COS];
}

// A projection that fits the given lon/lat points into the preview box.
function fitTo(points, pad = PAD) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of points) {
    const [x, y] = turn(p);
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
    y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  const k = Math.min((W - 2 * pad) / (x1 - x0), (H - 2 * pad) / (y1 - y0));
  const ox = (W - k * (x1 - x0)) / 2;
  const oy = (H - k * (y1 - y0)) / 2;
  const project = (p) => {
    const [x, y] = turn(p);
    return [ox + k * (x - x0), H - (oy + k * (y - y0))];
  };
  project.k = k;
  return project;
}

const r1 = (n) => Math.round(n * 10) / 10;

function ringPath(ring, project, minStep = 0.8) {
  let d = '';
  let last = null;
  for (const p of ring) {
    const [x, y] = project(p);
    if (last && Math.hypot(x - last[0], y - last[1]) < minStep) continue;
    d += `${last ? 'L' : 'M'}${r1(x)} ${r1(y)}`;
    last = [x, y];
  }
  return `${d}Z`;
}

function geometryPath(geom, project, minStep) {
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  return polys.flatMap((poly) => poly.map((ring) => ringPath(ring, project, minStep))).join('');
}

function linePath(points, project) {
  return points.map((p, i) => {
    const [x, y] = project(p);
    return `${i ? 'L' : 'M'}${r1(x)} ${r1(y)}`;
  }).join('');
}

// Shared base: the city outline and the projection fitted to it.
const boundary = readJson('public/tts/city-boundary.geojson').geometry.geometries[0];
const cityProject = fitTo(boundary.coordinates[0]);
const cityPath = ringPath(boundary.coordinates[0], cityProject, 1.2);

// Square bins on the Toronto-north grid.
function binned(points, project, size) {
  const bins = new Map();
  for (const [lon, lat, value] of points) {
    const [x, y] = project([lon, lat]);
    const key = `${Math.round(x / size)}:${Math.round(y / size)}`;
    let b = bins.get(key);
    if (!b) bins.set(key, (b = { x: Math.round(x / size) * size, y: Math.round(y / size) * size, n: 0, values: [] }));
    b.n += 1;
    b.values.push(value);
  }
  return [...bins.values()];
}

function elections() {
  const data = readJson('public/elections/mayor-2026.json');
  const wards = data.wardOutlines.features.map((f) => {
    const ward = data.wards[String(f.properties.w)];
    let fill = NO_RESULT_COLOR;
    if (ward) {
      let best = 0;
      ward.totals.forEach((t, i) => { if (t > ward.totals[best]) best = i; });
      const name = data.candidates[ward.cand[best]];
      fill = CANDIDATE_COLORS_2026[name] ?? NO_RESULT_COLOR;
    }
    return { d: geometryPath(f.geometry, cityProject, 1), fill };
  });
  return { wards };
}

function bikeCounters() {
  const { counters } = readJson('public/cycling-counts.json');
  // Average daily volume per reporting counter, by week, over the last three
  // years. An average rather than a sum, so counters coming and going don't
  // show up as jumps.
  const weeks = new Map();
  for (const c of counters) {
    c.dates.forEach((date, i) => {
      const t = Date.parse(`${date}T00:00:00Z`);
      const week = Math.floor(t / (7 * 86400000));
      let w = weeks.get(week);
      if (!w) weeks.set(week, (w = { sum: 0, n: 0 }));
      w.sum += c.volumes[i];
      w.n += 1;
    });
  }
  const keys = [...weeks.keys()].sort((a, b) => a - b);
  const last = keys[keys.length - 1];
  const span = 156;
  const series = [];
  for (let k = last - span + 1; k <= last; k++) {
    const w = weeks.get(k);
    series.push(w && w.n ? w.sum / w.n : null);
  }
  const max = Math.max(...series.filter((v) => v != null));
  const bw = (W - 2 * PAD) / span;
  const bars = series.map((v, i) => (v == null ? null : {
    x: r1(PAD + i * bw),
    y: r1(H - PAD - ((H - 2 * PAD) * v) / max),
    w: r1(Math.max(bw - 0.6, 0.8)),
    h: r1(((H - 2 * PAD) * v) / max),
  })).filter(Boolean);
  // A missing week is drawn as a hatched gap, the same way the charts mark
  // missing data.
  const gaps = series.map((v, i) => (v == null ? { x: r1(PAD + i * bw), w: r1(bw) } : null)).filter(Boolean);
  return { bars, gaps, base: H - PAD };
}

function intersectionCounts() {
  const { intersections } = readJson('public/tmc-counts.json');
  const rows = intersections
    .filter((i) => Number(i.counts[0][0].slice(0, 4)) >= 2018)
    .map((i) => {
      const c = i.counts[0];
      const total = c.slice(2, 7).reduce((a, b) => a + b, 0);
      return { lon: i.lon, lat: i.lat, total, bikes: c[6] / Math.max(total, 1) };
    })
    .sort((a, b) => b.total - a.total)
    .slice(0, 450);
  const max = rows[0]?.total || 1;
  const dots = rows.map((r) => {
    const [x, y] = cityProject([r.lon, r.lat]);
    return { x: r1(x), y: r1(y), r: r1(1 + 5.5 * Math.sqrt(r.total / max)), bike: r.bikes > 0.08 };
  }).reverse();
  return { dots };
}

function transformToronto() {
  const wards = readJson('public/tts/wards25.geojson');
  const share = readJson('public/tts/mode-share.json').datasets.all['2022'];
  const GREEN = new Set(['B', 'G', 'J', 'W', 'C', 'E']);
  const values = {};
  for (const [ward, buckets] of Object.entries(share)) {
    let green = 0, total = 0;
    for (const b of ['lt1', '1to2', '2to5']) {
      for (const [mode, n] of Object.entries(buckets[b] || {})) {
        total += n;
        if (GREEN.has(mode)) green += n;
      }
    }
    values[ward] = total ? green / total : 0;
  }
  const vs = Object.values(values);
  const lo = Math.min(...vs), hi = Math.max(...vs);
  const ramp = (t) => {
    const a = [238, 240, 228], b = [31, 111, 74];
    return `rgb(${a.map((c, i) => Math.round(c + (b[i] - c) * t)).join(',')})`;
  };
  return {
    wards: wards.features.map((f) => ({
      d: geometryPath(f.geometry, cityProject, 1),
      fill: ramp(((values[f.properties.ward] ?? lo) - lo) / (hi - lo || 1)),
    })),
  };
}

function slowZones() {
  const all = Object.values(LINES).flatMap((l) => l.stations.map(([, lat, lon]) => [lon, lat]));
  const project = fitTo([...all, [-79.62, 43.64], [-79.2, 43.8]], 14);
  return {
    outline: ringPath(boundary.coordinates[0], project, 1.2),
    lines: Object.values(LINES).map((l) => ({
      color: l.color,
      d: linePath(l.stations.map(([, lat, lon]) => [lon, lat]), project),
      stations: l.stations.map(([, lat, lon]) => project([lon, lat]).map(r1)),
    })),
  };
}

function visionZero() {
  const raw = readJson('public/vision-zero-ksi.json');
  const points = [];
  for (const row of raw.rows) {
    const [, , fatal, , , , lat, lon] = row;
    if (lat == null) continue;
    points.push([lon / 1e5 - 80, 43 + lat / 1e5, fatal]);
  }
  const size = 6;
  const bins = binned(points, cityProject, size);
  const max = Math.max(...bins.map((b) => b.n));
  return {
    cells: bins.map((b) => {
      const s = r1(Math.max(1.2, (size - 0.8) * Math.sqrt(b.n / max) * 1.6));
      const side = Math.min(s, size - 0.6);
      return { x: r1(b.x - side / 2), y: r1(b.y - side / 2), s: side, fatal: b.values.some(Boolean) };
    }),
  };
}

function buildingAge() {
  const size = 6;
  const bins = binned(buildingAgeCells, cityProject, size);
  return {
    cells: bins.map((b) => {
      const counts = {};
      for (const e of b.values) counts[e] = (counts[e] || 0) + 1;
      const e = Number(Object.entries(counts).sort((a, c) => c[1] - a[1])[0][0]);
      return { x: r1(b.x - size / 2 + 0.3), y: r1(b.y - size / 2 + 0.3), s: size - 0.6, color: ERAS[e].color };
    }),
  };
}

function councilBoards() {
  const data = readJson('app/components/council-boards/data.json');
  const members = Object.entries(data.members)
    .sort((a, b) => (a[1].ward ?? 0) - (b[1].ward ?? 0))
    .map(([name]) => name);
  const boards = [...data.boards].sort((a, b) => b.members.length - a.members.length);
  const cols = members.length;
  const rows = boards.length;
  const gx = (W - 2 * PAD) / cols;
  const gy = (H - 2 * PAD) / rows;
  const dots = [];
  boards.forEach((board, j) => {
    const on = new Map(board.members.map((m) => [m.name, m.role]));
    members.forEach((name, i) => {
      const role = on.get(name);
      dots.push({
        x: r1(PAD + i * gx + 0.6),
        y: r1(PAD + j * gy + 0.5),
        state: on.has(name) ? (role ? 'lead' : 'on') : 'off',
      });
    });
  });
  return { dots, w: r1(gx - 1.2), h: r1(gy - 1) };
}

// Downtown and the wards around it.
function downtownDefiner() {
  const wards = readJson('public/tts/wards25.geojson');
  const project = fitTo([[-79.47, 43.625], [-79.31, 43.70]], 4);
  const loop = [
    [-79.4115, 43.6372], [-79.4128, 43.6512], [-79.4092, 43.6668], [-79.3870, 43.6717],
    [-79.3635, 43.6735], [-79.3560, 43.6610], [-79.3555, 43.6505], [-79.3640, 43.6435],
    [-79.3800, 43.6400], [-79.3990, 43.6355],
  ];
  return {
    wards: wards.features.map((f) => geometryPath(f.geometry, project, 1)),
    outline: ringPath(boundary.coordinates[0], project, 1),
    loop: smoothLoop(loop.map(project)),
  };
}

// A closed curve through the points, so a drawn shape looks hand-drawn.
function smoothLoop(pts) {
  const n = pts.length;
  let d = '';
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    if (i === 0) d += `M${r1(p1[0])} ${r1(p1[1])}`;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${r1(c1[0])} ${r1(c1[1])} ${r1(c2[0])} ${r1(c2[1])} ${r1(p2[0])} ${r1(p2[1])}`;
  }
  return `${d}Z`;
}

// Overlapping drawn areas, the way the heatmap of everyone's answers builds.
function whereWouldYouLive() {
  const shapes = [
    { c: [-79.40, 43.660], rx: 0.045, ry: 0.022 },
    { c: [-79.43, 43.650], rx: 0.03, ry: 0.02 },
    { c: [-79.37, 43.672], rx: 0.035, ry: 0.02 },
    { c: [-79.33, 43.676], rx: 0.03, ry: 0.016 },
    { c: [-79.41, 43.690], rx: 0.03, ry: 0.018 },
    { c: [-79.39, 43.705], rx: 0.02, ry: 0.025 },
    { c: [-79.46, 43.655], rx: 0.03, ry: 0.016 },
    { c: [-79.38, 43.650], rx: 0.05, ry: 0.015 },
  ];
  return {
    blobs: shapes.map(({ c, rx, ry }, i) => {
      const pts = [];
      for (let a = 0; a < 9; a++) {
        const t = (a / 9) * Math.PI * 2;
        const wobble = 1 + 0.18 * Math.sin(a * 2.3 + i * 1.7);
        pts.push(cityProject([c[0] + 1.7 * rx * wobble * Math.cos(t), c[1] + 1.7 * ry * wobble * Math.sin(t)]));
      }
      return smoothLoop(pts);
    }),
  };
}

export function homePreviews() {
  return {
    city: cityPath,
    elections: elections(),
    bikeCounters: bikeCounters(),
    intersectionCounts: intersectionCounts(),
    transformToronto: transformToronto(),
    slowZones: slowZones(),
    visionZero: visionZero(),
    buildingAge: buildingAge(),
    councilBoards: councilBoards(),
    downtownDefiner: downtownDefiner(),
    whereWouldYouLive: whereWouldYouLive(),
  };
}

export { cityProject };
