// Build the driver speeds page's data from the City's open data.
//
// Inputs (all City of Toronto Open Data):
//   - Traffic Volumes - Midblock Vehicle Speed, Volume and Classification
//     Counts: the summary CSV (one row per count) and the raw 15-minute speed
//     bins for 2015 onward.
//   - School Safety Zone Watch Your Speed Program: sign locations (with the
//     posted limit) and monthly speed summaries.
//   - Mobile Watch Your Speed Program: one row per sign deployment. It has no
//     coordinates, so each one is placed on the street centreline between its
//     two cross streets.
//   - Automated Speed Enforcement: camera locations and monthly charges.
//   - Toronto Centreline (TCL), used to place the mobile signs and the older
//     camera sites, and to lay out speed limits.
//   - Traffic and Parking By-Law Schedules (Chapter 950): Schedule 35 and
//     Schedule 45 (Part 2) list posted speed limits street by street. See
//     speed-limits.mjs.
//
// Outputs:
//   public/speeding/summary.json  small, imported by the page at build time
//   public/speeding/map.json      every location, fetched by the map
//
// Run `npm run build:speeding` when the City republishes (monthly), then
// commit the JSON. Pass --cache <dir> to keep the downloads (about 2 GB)
// between runs.
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { Readable } from 'stream';
import { fileURLToPath } from 'url';
import Papa from 'papaparse';
import { readSpeedRules, layLimits } from './speed-limits.mjs';
import { booleanPointInPolygon, point } from '@turf/turf';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'public', 'speeding');
const CKAN = 'https://ckan0.cf.opendata.inter.prod-toronto.ca/api/3/action/package_show?id=';
const PORTAL = 'https://open.toronto.ca/dataset/';

const PKG = {
  midblock: 'traffic-volumes-midblock-vehicle-speed-volume-and-classification-counts',
  schoolSigns: 'school-safety-zone-watch-your-speed-program-locations',
  schoolMonthly: 'safety-zone-watch-your-speed-program-monthly-summary',
  mobile: 'mobile-watch-your-speed-program-speed-summary',
  aseLocations: 'automated-speed-enforcement-locations',
  aseCharges: 'automated-speed-enforcement-ase-charges',
  centreline: 'toronto-centreline-tcl',
  bylaws: 'traffic-and-parking-by-law-schedules',
};

// Day 0 for every compact date column.
const EPOCH = Date.UTC(2015, 0, 1);
const FIRST_YEAR = 2015;
// Month 0 for the school sign series.
const SCHOOL_EPOCH = [2017, 1];
// Month 0 for the camera ticket series.
const ASE_EPOCH = [2020, 7];

// Raw midblock bins, in file order. Lower bounds in km/h.
const MIDBLOCK_BINS = ['1_19', '20_25', '26_30', '31_35', '36_40', '41_45', '46_50', '51_55', '56_60', '61_65', '66_70', '71_75', '76_80', '81_160'];
// Watch Your Speed bins: spd_00 is 0–4 km/h, spd_05 5–9, ... spd_100_and_above.
const WYS_BINS = [...Array.from({ length: 20 }, (_, i) => `spd_${String(i * 5).padStart(2, '0')}`), 'spd_100_and_above'];

const args = process.argv.slice(2);
const cacheArg = args.indexOf('--cache');
const CACHE = cacheArg !== -1 ? path.resolve(args[cacheArg + 1]) : null;
if (CACHE) fs.mkdirSync(CACHE, { recursive: true });

// ---------- helpers ----------

const dayOf = (iso) => {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m || Number(m[1]) < 1990) return null;
  return Math.round((Date.UTC(+m[1], +m[2] - 1, +m[3]) - EPOCH) / 86400000);
};
const monthIndex = (iso, [y0, m0]) => {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})/);
  return m ? (Number(m[1]) - y0) * 12 + Number(m[2]) - m0 : null;
};
const num = (v) => {
  if (v == null || v === '' || v === 'None') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
// 1e-5 degrees is about a metre. Offsets keep the numbers short.
const lat5 = (lat) => Math.round((lat - 43) * 1e5);
const lon5 = (lon) => Math.round((lon + 80) * 1e5);
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const i = Math.floor(s.length / 2);
  return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2;
};
const round1 = (v) => (v == null ? null : Math.round(v * 10) / 10);
// Sign names arrive HTML-escaped, sometimes twice ("1&amp;#x2F;2").
function decodeHtml(s) {
  let out = String(s || '');
  for (let i = 0; i < 2; i += 1) {
    out = out
      .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
  }
  return out.replace(/\s+/g, ' ').trim();
}

// The portal drops the odd connection, so retry a few times.
async function fetchRetry(url, tries = 4) {
  for (let i = 1; ; i += 1) {
    try {
      return await fetch(url);
    } catch (err) {
      if (i >= tries) throw err;
      await new Promise((r) => setTimeout(r, 2000 * i));
    }
  }
}

async function packageMeta(id) {
  const res = await fetchRetry(CKAN + id);
  if (!res.ok) throw new Error(`CKAN ${id}: ${res.status}`);
  return (await res.json()).result;
}

// Looked up by name each run because the City's download URLs change when a
// file is re-uploaded.
async function resourceUrl(id, test) {
  const meta = await packageMeta(id);
  const r = meta.resources.find(test);
  if (!r) throw new Error(`${id}: no matching resource`);
  return { url: r.url, name: r.name, refreshed: meta.last_refreshed };
}

async function download(url, file) {
  const cached = CACHE && path.join(CACHE, file);
  if (cached && fs.existsSync(cached)) return cached;
  const target = cached || path.join(fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'speeding-')), file);
  console.log(`  downloading ${file}`);
  const res = await fetchRetry(url);
  if (!res.ok) throw new Error(`${file}: ${res.status}`);
  await new Promise((resolve, reject) => {
    const out = fs.createWriteStream(target);
    Readable.fromWeb(res.body).pipe(out).on('finish', resolve).on('error', reject);
  });
  return target;
}

function readCsv(file) {
  // The City's dumps mix \r\n and \n, which throws off Papa's newline
  // detection and runs every row into the first one.
  const text = fs.readFileSync(file, 'utf8').replace(/\r\n?/g, '\n');
  const { data } = Papa.parse(text, { header: true, skipEmptyLines: true, newline: '\n' });
  return data;
}

// Calls onRow for every row without holding the file in memory.
function streamCsv(file, onRow) {
  return new Promise((resolve, reject) => {
    fs.createReadStream(file)
      .pipe(Papa.parse(Papa.NODE_STREAM_INPUT, { header: true, skipEmptyLines: true }))
      .on('data', onRow)
      .on('end', resolve)
      .on('error', reject);
  });
}

function requireColumns(rows, cols, label) {
  for (const c of cols) {
    if (!(c in rows[0])) throw new Error(`${label}: column "${c}" missing. The City changed the schema.`);
  }
}

// ---------- wards ----------

const wardFile = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'tts', 'wards25.geojson'), 'utf8'));
const WARDS = Object.fromEntries(wardFile.features.map((f) => [f.properties.ward, f.properties.name]));
function wardAt(lon, lat) {
  const p = point([lon, lat]);
  const f = wardFile.features.find((w) => booleanPointInPolygon(p, w));
  return f ? f.properties.ward : 0;
}

// ---------- street centreline, for placing signs and cameras ----------

const ABBR = {
  road: 'rd', drive: 'dr', street: 'st', avenue: 'ave', av: 'ave', crescent: 'cres', cr: 'cres', crct: 'cres',
  cresent: 'cres', trail: 'trl', tr: 'trl', boulevard: 'blvd', court: 'crt', ct: 'crt', circle: 'cir',
  circ: 'cir', place: 'pl', square: 'sq', parkway: 'pkwy', terrace: 'ter', ln: 'lane', gardens: 'gdns',
  gate: 'gt', heights: 'hts', mount: 'mt', saint: 'st', east: 'e', west: 'w', north: 'n', south: 's',
  grv: 'grove', pk: 'park', hwy: 'highway',
};
function normStreet(s) {
  const base = String(s || '').toLowerCase().replace(/[.']/g, ' ').split(/[/(]/)[0];
  return base.split(/[\s,]+/).filter(Boolean).map((t) => ABBR[t] || t).join(' ');
}

async function loadCentreline() {
  const { url } = await resourceUrl(PKG.centreline, (r) => r.format === 'CSV' && /4326/.test(r.name));
  const file = await download(url, 'centreline-4326.csv');
  const namesAt = new Map();
  const pointAt = new Map();
  const segments = [];
  await streamCsv(file, (r) => {
    let g;
    try { g = JSON.parse(r.geometry); } catch { return; }
    const cs = g.type === 'MultiLineString' ? g.coordinates.flat() : g.coordinates;
    if (!cs?.length) return;
    const name = normStreet(r.LINEAR_NAME_FULL);
    segments.push({
      id: r.CENTRELINE_ID, nameId: Number(r.LINEAR_NAME_ID) || null, name, type: r.FEATURE_CODE_DESC,
      from: r.FROM_INTERSECTION_ID, to: r.TO_INTERSECTION_ID, cs,
    });
    for (const [id, pt] of [[r.FROM_INTERSECTION_ID, cs[0]], [r.TO_INTERSECTION_ID, cs[cs.length - 1]]]) {
      if (!namesAt.has(id)) namesAt.set(id, new Set());
      namesAt.get(id).add(name);
      pointAt.set(id, pt);
    }
  });
  const byName = new Map();
  for (const [id, names] of namesAt) {
    for (const n of names) {
      if (!byName.has(n)) byName.set(n, []);
      byName.get(n).push(id);
    }
  }
  const allNames = new Set(byName.keys());

  // A street as written in a dataset -> the centreline names it could mean.
  // Tries the exact name, then the name with a direction (St Clair Ave ->
  // St Clair Ave E/W), then any street type on the same base name.
  const variantCache = new Map();
  const variants = (raw) => {
    const a = normStreet(raw);
    if (variantCache.has(a)) return variantCache.get(a);
    let out = new Set();
    if (allNames.has(a)) out.add(a);
    if (!out.size) for (const d of ['e', 'w', 'n', 's']) if (allNames.has(`${a} ${d}`)) out.add(`${a} ${d}`);
    if (!out.size) {
      const base = a.includes(' ') ? a.slice(0, a.lastIndexOf(' ')) : a;
      if (base.length > 3) out = new Set([...allNames].filter((n) => n.slice(0, n.lastIndexOf(' ')) === base));
    }
    variantCache.set(a, out);
    return out;
  };
  const meet = (a, b) => {
    const A = variants(a);
    const B = variants(b);
    const hits = [];
    for (const n of A) for (const id of byName.get(n) || []) {
      for (const m of namesAt.get(id)) if (B.has(m)) { hits.push(id); break; }
    }
    return hits;
  };
  const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);

  // Returns [[lon, lat], precision]: 2 = midway between both cross streets,
  // 1 = at one cross street, 0 = not found.
  return { segments, locate: function locate(street, from, to) {
    const A = from ? meet(street, from) : [];
    const B = to ? meet(street, to) : [];
    if (A.length && B.length) {
      let best = null;
      for (const x of A) for (const y of B) {
        const d = dist(pointAt.get(x), pointAt.get(y));
        if (!best || d < best[0]) best = [d, x, y];
      }
      // About 2.5 km. Further apart usually means the wrong pair of
      // intersections on a long street.
      if (best[0] < 0.03) {
        const p = pointAt.get(best[1]);
        const q = pointAt.get(best[2]);
        return [[(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], 2];
      }
    }
    const one = A[0] || B[0];
    return one ? [pointAt.get(one), 1] : [null, 0];
  } };
}

// ---------- posted speed limits ----------

// Streets the by-law doesn't list take Ontario's default inside a city,
// 50 km/h. Only arterials get it here: most local streets and many
// collectors are in the 30 km/h areas, where an entry that failed to lay
// would otherwise show as 50. Those are left blank rather than guessed.
const DEFAULT_LIMIT = 50;
const DEFAULT_TYPES = new Set(['Minor Arterial', 'Major Arterial']);
// Street types a point can be matched to.
const ROAD_TYPES = new Set(['Local', 'Collector', 'Minor Arterial', 'Major Arterial']);

// Returns limitFor({ id, lon, lat, street }): the limit as a number, negative
// when it is the default rather than a by-law entry, 0 when unknown.
async function loadLimits(segments) {
  console.log('Speed limits');
  const { url } = await resourceUrl(PKG.bylaws, (r) => r.format === 'JSON');
  const file = await download(url, 'bylaw-schedules.json');
  const rules = await readSpeedRules(file);
  const { limits, laid, missed, missedStreets, missedSegments } = layLimits(rules, segments, normStreet);
  console.log(`  ${rules.length} by-law entries, ${laid} placed, ${missed} not; ${limits.size} street segments`);

  const code = (seg) => {
    const l = limits.get(seg.id);
    if (l) return l.limit;
    return DEFAULT_TYPES.has(seg.type) && !missedStreets.has(seg.name) && !missedSegments.has(seg.id) ? -DEFAULT_LIMIT : 0;
  };
  const byId = new Map(segments.map((x) => [x.id, x]));
  // Grid of segments by the cells their points fall in, about 200 m a side.
  const CELL = 0.002;
  const grid = new Map();
  const cellKey = (lon, lat) => `${Math.floor(lon / CELL)},${Math.floor(lat / CELL)}`;
  for (const seg of segments) {
    const keys = new Set(seg.cs.map(([lon, lat]) => cellKey(lon, lat)));
    for (const k of keys) (grid.get(k) || grid.set(k, []).get(k)).push(seg);
  }
  // Metres from a point to a segment's line.
  const toLine = (lon, lat, cs) => {
    const kx = 111320 * Math.cos((lat * Math.PI) / 180);
    const ky = 110540;
    let best = Infinity;
    for (let i = 1; i < cs.length; i += 1) {
      const ax = (cs[i - 1][0] - lon) * kx; const ay = (cs[i - 1][1] - lat) * ky;
      const bx = (cs[i][0] - lon) * kx; const by = (cs[i][1] - lat) * ky;
      const dx = bx - ax; const dy = by - ay;
      const t = dx || dy ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy))) : 0;
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    }
    return best;
  };
  const firstWord = (s) => normStreet(String(s || '').split(/\s+(?:near|north of|south of|east of|west of|between|at)\s+/i)[0]).split(' ')[0];

  // `text` (optional): free text naming the street, such as a sign's
  // address ("Opposite 101 Parkside Dr"); a segment counts as named when its
  // street's first word appears in it.
  return function limitFor({ id, lon, lat, street, text }) {
    if (id && byId.has(String(id))) return code(byId.get(String(id)));
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return 0;
    const word = firstWord(street);
    const textWords = normStreet(text || '').split(' ');
    const cx = Math.floor(lon / CELL); const cy = Math.floor(lat / CELL);
    const near = [];
    for (let dx = -1; dx <= 1; dx += 1) for (let dy = -1; dy <= 1; dy += 1) {
      for (const seg of grid.get(`${cx + dx},${cy + dy}`) || []) near.push(seg);
    }
    let best = null;
    for (const seg of new Set(near)) {
      if (!ROAD_TYPES.has(seg.type) && !limits.has(seg.id)) continue;
      const d = toLine(lon, lat, seg.cs);
      const first = seg.name.split(' ')[0];
      // In free text, the street named first is the one the point is on
      // ("Birchmount Rd 18m s of Pinegrove Ave").
      const at = text ? textWords.indexOf(seg.name.split(' ').find((w) => w !== 'the') || first) : -1;
      const named = text ? at >= 0 : word && first === word;
      // The named street within 80 m, else any street within 25 m.
      if (named ? d > 80 : d > 25) continue;
      const score = d - (named ? 1000 : 0) + (at > 0 ? at * 100 : 0);
      if (!best || score < best[0]) best = [score, seg];
    }
    return best ? code(best[1]) : 0;
  };
}

// ---------- midblock speed counts ----------

async function buildStreets(limitFor) {
  console.log('Street speed counts');
  const summary = await resourceUrl(PKG.midblock, (r) => r.name === 'svc_summary_data.csv');
  const rows = readCsv(await download(summary.url, 'svc_summary_data.csv'));
  requireColumns(rows, ['count_id', 'count_type', 'count_date_start', 'centreline_id', 'avg_85th_percentile_speed'], 'svc summary');

  const counts = new Map();
  for (const r of rows) {
    if (r.count_type !== 'ATR_SPEED_VOLUME') continue;
    const day = dayOf(r.count_date_start);
    const p85 = num(r.avg_85th_percentile_speed);
    const lat = num(r.latitude);
    const lon = num(r.longitude);
    if (day == null || day < 0 || p85 == null || lat == null || lon == null) continue;
    counts.set(r.count_id, {
      r, day, lat, lon, p85,
      bins: new Array(MIDBLOCK_BINS.length).fill(0),
    });
  }
  console.log(`  ${counts.size} speed counts since ${FIRST_YEAR}`);

  // Raw 15-minute bins, summed per count, give the share of drivers over each
  // speed.
  const meta = await packageMeta(PKG.midblock);
  const rawFiles = meta.resources
    .filter((r) => /^svc_raw_data_speed_(\d{4})_(\d{4})$/.test(r.name) && Number(r.name.slice(-4)) >= FIRST_YEAR);
  for (const res of rawFiles) {
    const file = await download(res.url, `${res.name}.csv`);
    let first = true;
    await streamCsv(file, (row) => {
      if (first) {
        requireColumns([row], ['count_id', ...MIDBLOCK_BINS.map((b) => `vol_${b}kph`)], res.name);
        first = false;
      }
      const c = counts.get(row.count_id);
      if (!c) return;
      MIDBLOCK_BINS.forEach((b, i) => { c.bins[i] += Number(row[`vol_${b}kph`]) || 0; });
    });
  }

  // One location per centreline segment.
  const places = new Map();
  for (const c of counts.values()) {
    const key = c.r.centreline_id || `${c.r.location_name}@${c.lat.toFixed(4)},${c.lon.toFixed(4)}`;
    if (!places.has(key)) places.set(key, []);
    places.get(key).push(c);
  }
  const out = [];
  for (const list of places.values()) {
    list.sort((a, b) => a.day - b.day);
    const last = list[list.length - 1];
    out.push([
      last.r.location_name.trim(),
      lat5(last.lat),
      lon5(last.lon),
      wardAt(last.lon, last.lat),
      list.map((c) => {
        const total = c.bins.reduce((s, v) => s + v, 0);
        return [
          c.day,
          num(c.r.count_duration) ?? 0,
          Math.round((num(c.r.avg_speed) ?? 0) * 10),
          Math.round(c.p85 * 10),
          Math.round((num(c.r.avg_95th_percentile_speed) ?? 0) * 10),
          Math.round(num(c.r.avg_daily_vol) ?? 0),
          total ? c.bins : null,
        ];
      }),
      limitFor({ id: last.r.centreline_id, lon: last.lon, lat: last.lat, street: last.r.location_name }),
    ]);
  }
  return { rows: out, refreshed: summary.refreshed };
}

// ---------- school zone signs ----------

function wysBins(r) {
  return WYS_BINS.map((b) => num(r[b]) ?? 0);
}
// Drivers at or above a speed, from 5 km/h bins labelled by their lower bound.
function atOrAbove(bins, speed) {
  let s = 0;
  bins.forEach((v, i) => { if (i * 5 >= speed) s += v; });
  return s;
}

async function buildSchool(limitFor) {
  console.log('Speed display signs');
  const locRes = await resourceUrl(PKG.schoolSigns, (r) => /Locations - 4326\.csv$/.test(r.name));
  const monRes = await resourceUrl(PKG.schoolMonthly, (r) => /Monthly Summary\.csv$/.test(r.name) && !/Stationary/.test(r.name));
  const locs = readCsv(await download(locRes.url, 'wys-school-locations.csv'));
  const months = readCsv(await download(monRes.url, 'wys-school-monthly.csv'));
  requireColumns(locs, ['sign_id', 'speed_limit', 'geometry', 'ward_no'], 'school sign locations');
  requireColumns(months, ['sign_id', 'month', 'volume', 'pct_85', ...WYS_BINS], 'school monthly');

  const signs = new Map();
  for (const r of locs) {
    let g;
    try { g = JSON.parse(r.geometry); } catch { continue; }
    const [lon, lat] = g.type === 'MultiPoint' ? g.coordinates[0] : g.coordinates;
    // The limit is the by-law's at the sign (an entry, or Ontario's default
    // where the by-law lists none). The sign's own listed limit is used only
    // where the by-law gives nothing: some list 30 on a 50 km/h arterial.
    const listed = num(r.speed_limit);
    const code = limitFor({ lon, lat, text: `${r.sign_name || ''} ${r.address || ''}` });
    signs.set(r.sign_id, {
      r, lon, lat,
      listed,
      limit: Math.abs(code) || listed,
      source: code > 0 ? 1 : code < 0 ? 2 : 0,
      months: [],
    });
  }

  let lastMonth = -1;
  for (const r of months) {
    const s = signs.get(r.sign_id);
    const m = monthIndex(r.month, SCHOOL_EPOCH);
    const vol = num(r.volume);
    if (!s || m == null || m < 0 || !vol) continue;
    s.months.push({ m, vol, p85: num(r.pct_85), bins: wysBins(r) });
    lastMonth = Math.max(lastMonth, m);
  }

  const out = [];
  for (const [id, s] of signs) {
    if (!s.months.length || !s.limit) continue;
    s.months.sort((a, b) => a.m - b.m);
    // Speed distribution over the sign's latest 12 months of data.
    const recent = s.months.filter((x) => x.m > s.months[s.months.length - 1].m - 12);
    const bins = new Array(WYS_BINS.length).fill(0);
    for (const x of recent) x.bins.forEach((v, i) => { bins[i] += v; });
    out.push([
      Number(id),
      decodeHtml(s.r.sign_name || s.r.address),
      decodeHtml(s.r.address),
      String(s.r.dir || '').trim(),
      s.limit,
      lat5(s.lat),
      lon5(s.lon),
      num(s.r.ward_no) ?? wardAt(s.lon, s.lat),
      dayOf(s.r.start_date),
      dayOf(s.r.end_date) ?? -1,
      s.months.map((x) => [
        x.m,
        x.vol,
        x.p85 ?? -1,
        atOrAbove(x.bins, s.limit + 10),
        atOrAbove(x.bins, s.limit + 20),
      ]),
      bins,
      s.listed ?? 0,
      s.source,
    ]);
  }
  const moved = out.filter((r) => r[12] && r[12] !== r[4]).length;
  console.log(`  ${out.length} signs with data, last month ${lastMonth}; ${moved} use a by-law limit that differs from the sign's listed one`);
  return { rows: out, lastMonth, refreshed: monRes.refreshed };
}

// ---------- mobile signs ----------

async function buildMobile(locate, limitFor) {
  console.log('Mobile signs');
  const res = await resourceUrl(PKG.mobile, (r) => r.name === 'Mobile Watch Your Speed Program - Speed Summary.csv');
  const rows = readCsv(await download(res.url, 'wys-mobile.csv'));
  requireColumns(rows, ['location', 'from_street', 'to_street', 'installation_date', 'volume', 'pct_85', ...WYS_BINS], 'mobile summary');

  const places = new Map();
  const found = [0, 0, 0];
  for (const r of rows) {
    const install = dayOf(r.installation_date);
    const vol = num(r.volume);
    if (install == null || install < 0 || !vol) continue;
    const key = [r.location, r.from_street, r.to_street].map(normStreet).join('|');
    let p = places.get(key);
    if (!p) {
      const [pt, precision] = locate(r.location, r.from_street, r.to_street);
      found[precision] += 1;
      if (!pt) { places.set(key, null); continue; }
      p = { r, pt, precision, deployments: [] };
      places.set(key, p);
    }
    if (!p) continue;
    p.deployments.push([
      String(r.direction || '').trim(),
      install,
      dayOf(r.removal_date) ?? -1,
      num(r.days_with_data) ?? 0,
      vol,
      num(r.pct_50) ?? -1,
      num(r.pct_85) ?? -1,
      num(r.pct_95) ?? -1,
      wysBins(r),
    ]);
  }
  const out = [];
  for (const p of places.values()) {
    if (!p || !p.deployments.length) continue;
    p.deployments.sort((a, b) => a[1] - b[1]);
    out.push([
      decodeHtml(p.r.location),
      decodeHtml(p.r.from_street),
      decodeHtml(p.r.to_street),
      lat5(p.pt[1]),
      lon5(p.pt[0]),
      num(p.r.ward_no) ?? wardAt(p.pt[0], p.pt[1]),
      p.precision,
      p.deployments,
      limitFor({ lon: p.pt[0], lat: p.pt[1], street: p.r.location }),
    ]);
  }
  console.log(`  ${out.length} places (${found[2]} between cross streets, ${found[1]} at one, ${found[0]} not placed)`);
  return { rows: out, refreshed: res.refreshed };
}

// ---------- speed cameras ----------

// Minimal reader for the one-sheet charges workbook, so the build needs no
// spreadsheet library.
function readXlsx(file) {
  const unzip = (part) => execFileSync('unzip', ['-p', file, part], { maxBuffer: 1 << 28 }).toString('utf8');
  const decode = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
  const strings = [...unzip('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)]
    .map((m) => decode(m[1].replace(/<[^>]+>/g, '')));
  const sheet = unzip('xl/worksheets/sheet1.xml');
  return [...sheet.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((row) => {
    const cells = [];
    for (const c of row[1].matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = c[1].match(/r="([A-Z]+)\d+"/)?.[1];
      const col = ref ? [...ref].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : cells.length;
      let v = c[2]?.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? c[2]?.match(/<t[^>]*>([\s\S]*?)<\/t>/)?.[1] ?? '';
      if (/t="s"/.test(c[1]) && v !== '') v = strings[Number(v)];
      cells[col] = decode(String(v));
    }
    return cells;
  });
}
const excelDay = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 30000) return null;
  return new Date(Date.UTC(1899, 11, 30) + n * 86400000).toISOString().slice(0, 10);
};

async function buildCameras(locate, limitFor) {
  console.log('Speed cameras');
  const chargesRes = await resourceUrl(PKG.aseCharges, (r) => r.format === 'XLSX');
  const rows = readXlsx(await download(chargesRes.url, 'ase-charges.xlsx'));
  const header = rows[0];
  if (!/site code/i.test(header[0] || '') || !/location/i.test(header[1] || '')) {
    throw new Error('ASE charges: unexpected header. The City changed the workbook.');
  }
  // Month columns start after the enforcement dates.
  const monthCols = [];
  header.forEach((h, i) => {
    const iso = excelDay(h);
    if (iso && i >= 5) monthCols.push([i, monthIndex(iso, ASE_EPOCH)]);
  });
  const lastMonth = Math.max(...monthCols.map(([, m]) => m));

  const locMeta = await packageMeta(PKG.aseLocations);
  const geo = locMeta.resources.find((r) => r.format === 'GeoJSON' && /4326/.test(r.name));
  const locFile = await download(geo.url, 'ase-locations.geojson');
  const known = new Map();
  for (const f of JSON.parse(fs.readFileSync(locFile, 'utf8')).features) {
    // Points come as MultiPoint, [[lon, lat]].
    const c = f.geometry.type === 'MultiPoint' ? f.geometry.coordinates[0] : f.geometry.coordinates;
    known.set(normStreet(f.properties.location).replace(/\b(near|of)\b/g, ''), c);
  }

  const sites = new Map();
  let placed = 0;
  let missed = 0;
  for (const r of rows.slice(1)) {
    const start = excelDay(r[3]);
    if (!r[0] || !start) continue;
    const name = String(r[1] || '').trim().replace(/\s+/g, ' ');
    const key = normStreet(name).replace(/\b(near|of)\b/g, '');
    let site = sites.get(key);
    if (!site) {
      let pt = known.get(key);
      if (!pt) {
        // "Kipling Ave. North of Rexdale Blvd.", "X Near Y", "X between Y and Z"
        const m = name.match(/^(.*?)\s+(?:near|north of|south of|east of|west of|at|between)\s+(.*?)(?:\s+and\s+(.*))?$/i);
        if (m) [pt] = locate(m[1], m[2], m[3] || null);
      }
      if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) { missed += 1; sites.set(key, null); continue; }
      placed += 1;
      site = { name, ward: num(r[2]) ?? 0, pt, placements: [], tickets: new Map() };
      sites.set(key, site);
    }
    if (!site) continue;
    site.placements.push([dayOf(start), dayOf(excelDay(r[4])) ?? -1]);
    for (const [col, m] of monthCols) {
      const v = num(r[col]);
      if (v != null) site.tickets.set(m, (site.tickets.get(m) || 0) + v);
    }
  }
  console.log(`  ${placed} sites placed, ${missed} not placed`);

  const out = [];
  const monthly = new Array(lastMonth + 1).fill(0);
  for (const s of sites.values()) {
    if (!s) continue;
    const ms = [...s.tickets.keys()].sort((a, b) => a - b);
    const first = ms.length ? ms[0] : 0;
    const series = ms.length ? Array.from({ length: ms[ms.length - 1] - first + 1 }, (_, i) => s.tickets.get(first + i) ?? 0) : [];
    for (const [m, v] of s.tickets) monthly[m] += v;
    out.push([s.name, s.ward || wardAt(s.pt[0], s.pt[1]), lat5(s.pt[1]), lon5(s.pt[0]), s.placements, first, series,
      limitFor({ lon: s.pt[0], lat: s.pt[1], street: s.name })]);
  }
  // Charges for sites the workbook lists but that couldn't be placed still
  // count toward the city total.
  for (const r of rows.slice(1)) {
    const key = normStreet(String(r[1] || '').trim().replace(/\s+/g, ' ')).replace(/\b(near|of)\b/g, '');
    if (!r[0] || !excelDay(r[3]) || sites.get(key)) continue;
    for (const [col, m] of monthCols) {
      const v = num(r[col]);
      if (v != null) monthly[m] += v;
    }
  }
  return { rows: out, monthly, refreshed: chargesRes.refreshed };
}

// ---------- page summary ----------

function summarise({ streets, school, mobile, cameras }) {
  const builtDay = dayOf(new Date().toISOString());

  // School zones, citywide, by month.
  const byMonth = [];
  for (const s of school.rows) {
    for (const [m, vol, , o10, o20] of s[10]) {
      const row = (byMonth[m] ||= { m, vol: 0, o10: 0, o20: 0, signs: 0 });
      row.vol += vol;
      row.o10 += o10;
      row.o20 += o20;
      row.signs += 1;
    }
  }
  const schoolMonthly = byMonth.filter(Boolean).map((r) => [r.m, r.signs, r.vol, r.o10, r.o20]);

  // Street counts by year.
  const years = {};
  for (const s of streets.rows) {
    for (const c of s[4]) {
      const y = new Date(EPOCH + c[0] * 86400000).getUTCFullYear();
      (years[y] ||= []).push(c[3] / 10);
    }
  }
  const streetYears = Object.entries(years).map(([y, v]) => [Number(y), v.length, round1(median(v))]);

  // By ward.
  const wardRows = Object.fromEntries(Object.keys(WARDS).map((w) => [w, {
    schoolVol: 0, schoolO10: 0, schoolSigns: 0, street: [], mobile: [],
  }]));
  const last12 = school.lastMonth - 11;
  for (const s of school.rows) {
    const w = wardRows[s[7]];
    if (!w) continue;
    let used = false;
    for (const [m, vol, , o10] of s[10]) {
      if (m < last12) continue;
      w.schoolVol += vol;
      w.schoolO10 += o10;
      used = true;
    }
    if (used) w.schoolSigns += 1;
  }
  const since = builtDay - 3 * 365;
  for (const s of streets.rows) {
    const w = wardRows[s[3]];
    if (w) for (const c of s[4]) if (c[0] >= since) w.street.push(c[3] / 10);
  }
  for (const p of mobile.rows) {
    const w = wardRows[p[5]];
    if (w) for (const d of p[7]) if (d[1] >= since && d[6] > 0) w.mobile.push(d[6]);
  }
  const wards = Object.entries(wardRows).map(([n, w]) => [
    Number(n),
    w.schoolSigns,
    w.schoolVol ? Math.round((w.schoolO10 / w.schoolVol) * 1000) : null,
    w.street.length,
    round1(median(w.street)),
    w.mobile.length,
    round1(median(w.mobile)),
  ]);

  const ticketTotal = cameras.monthly.reduce((s, v) => s + v, 0);
  const lastTicketMonth = cameras.monthly.findLastIndex((v) => v > 0);

  return {
    schoolMonthly,
    streetYears,
    wards,
    cameraMonthly: cameras.monthly,
    cameraTotal: ticketTotal,
    cameraLastMonth: lastTicketMonth,
    cameraSites: cameras.rows.length,
    counts: {
      streetPlaces: streets.rows.length,
      streetCounts: streets.rows.reduce((s, r) => s + r[4].length, 0),
      schoolSigns: school.rows.length,
      mobilePlaces: mobile.rows.length,
      mobileDeployments: mobile.rows.reduce((s, r) => s + r[7].length, 0),
    },
  };
}

// ---------- main ----------

async function main() {
  const { locate, segments } = await loadCentreline();
  const limitFor = await loadLimits(segments);
  const streets = await buildStreets(limitFor);
  const school = await buildSchool(limitFor);
  const mobile = await buildMobile(locate, limitFor);
  const cameras = await buildCameras(locate, limitFor);
  const builtAt = new Date().toISOString().slice(0, 10);
  const common = {
    builtAt,
    epoch: '2015-01-01',
    schoolEpoch: '2017-01',
    cameraEpoch: '2020-07',
    wardNames: WARDS,
  };
  const summary = {
    ...common,
    schoolLastMonth: school.lastMonth,
    sources: {
      streets: { url: PORTAL + PKG.midblock, refreshed: streets.refreshed },
      school: { url: PORTAL + PKG.schoolMonthly, refreshed: school.refreshed },
      mobile: { url: PORTAL + PKG.mobile, refreshed: mobile.refreshed },
      cameras: { url: PORTAL + PKG.aseCharges, refreshed: cameras.refreshed },
      limits: { url: PORTAL + PKG.bylaws },
    },
    ...summarise({ streets, school, mobile, cameras }),
  };
  const map = {
    ...common,
    midblockBins: MIDBLOCK_BINS,
    streets: streets.rows,
    school: school.rows,
    mobile: mobile.rows,
    cameras: cameras.rows,
  };

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'summary.json'), JSON.stringify(summary));
  fs.writeFileSync(path.join(OUT_DIR, 'map.json'), JSON.stringify(map));
  for (const f of ['summary.json', 'map.json']) {
    console.log(`Wrote public/speeding/${f} (${(fs.statSync(path.join(OUT_DIR, f)).size / 1024).toFixed(0)} KB)`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
