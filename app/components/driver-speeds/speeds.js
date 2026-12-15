// Shared constants and decoding for the driver speeds page. The data comes
// from scripts/build-speeding.mjs.

export const INK = '#16150f';
export const INK2 = '#57554b';
export const INK3 = '#8a887c';
export const GRID = '#e5e3da';
export const PAPER = '#f3f2ec';
export const BLUE = '#2a78d6';

// 85th percentile speed, one hue light to dark. Checked with the dataviz
// palette validator as an ordinal ramp on white and on the paper colour.
export const RAMP = ['#eb9a62', '#e27a40', '#d25c24', '#b04213', '#852d0a', '#511904'];
const BREAKS = [30, 40, 50, 60, 70];
export const BAND_LABELS = ['Under 30', '30–39', '40–49', '50–59', '60–69', '70+'];
export function bandOf(speed) {
  let i = 0;
  while (i < BREAKS.length && speed >= BREAKS[i]) i += 1;
  return i;
}
export const speedColor = (speed) => RAMP[bandOf(speed)];

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const EPOCH = Date.UTC(2015, 0, 1);
export const dayDate = (d) => new Date(EPOCH + d * 86400000);
export const fmtDay = (d, opts = { year: 'numeric', month: 'short', day: 'numeric' }) => (
  d == null || d < 0 ? '' : dayDate(d).toLocaleDateString('en-CA', { ...opts, timeZone: 'UTC' })
);
export const todayDay = () => Math.floor((Date.now() - EPOCH) / 86400000);

// Months counted from an epoch like "2017-01".
export function monthLabel(m, epoch) {
  const [y0, m0] = epoch.split('-').map(Number);
  const t = y0 * 12 + (m0 - 1) + m;
  return `${MONTHS[t % 12]} ${Math.floor(t / 12)}`;
}

export function pct(share) {
  if (share == null || !Number.isFinite(share)) return '—';
  const v = share * 100;
  return `${v > 0 && v < 10 ? v.toFixed(1) : Math.round(v)}%`;
}
// Axis ticks as percentages, with a decimal only when the step needs one, so
// small shares don't come out as 0%, 0%, 1%, 1%.
export const pctTick = (v) => `${+(v * 100).toFixed(2)}%`;

// A 0-to-top range for shares with four even steps, never smaller than 1%,
// so tiny or all-zero values still get distinct, round ticks.
export function shareAxis(values) {
  const max = Math.max(0, ...values.filter((v) => Number.isFinite(v)));
  const tops = [0.01, 0.02, 0.04, 0.05, 0.08, 0.1, 0.12, 0.16, 0.2, 0.3, 0.4, 0.6, 0.8, 1];
  const top = tops.find((t) => t >= max * 1.05) ?? 1;
  return { domain: [0, top], ticks: [0, top / 4, top / 2, (3 * top) / 4, top] };
}
export const kmh = (v) => (v == null || v < 0 ? '—' : `${Math.round(v)} km/h`);

// ----- speed bins -----

// Street counts: bins by lower bound, from the build's midblockBins list.
export const STREET_BIN_LABELS = ['1–19', '20–25', '26–30', '31–35', '36–40', '41–45', '46–50', '51–55', '56–60', '61–65', '66–70', '71–75', '76–80', '81+'];
// Lower bound of each bin. "Over 40" is the bins from 41 km/h up.
const STREET_LOWER = [1, 20, 26, 31, 36, 41, 46, 51, 56, 61, 66, 71, 76, 81];
export function streetShareOver(bins, speed) {
  if (!bins) return null;
  const total = bins.reduce((s, v) => s + v, 0);
  if (!total) return null;
  const from = STREET_LOWER.findIndex((lo) => lo > speed);
  // The top bin is 81+, so nothing past 80 can be told apart.
  return from < 0 ? null : bins.slice(from).reduce((s, v) => s + v, 0) / total;
}

// The build's limit code: the limit, negative when it is Ontario's default
// for a street the by-law doesn't list, 0 when unknown.
const limitOf = (code) => (code ? { limit: Math.abs(code), limitDefault: code < 0 } : { limit: null, limitDefault: false });
export const limitText = (item) => (item.limit
  ? `Limit ${item.limit} km/h${item.limitDefault ? ' (Ontario default; not in the City by-law)' : ''}`
  : null);

// Speed display signs: 5 km/h bins by lower bound, so these count drivers at
// or above a speed.
export const SIGN_BIN_LABELS = Array.from({ length: 21 }, (_, i) => (i === 20 ? '100+' : String(i * 5)));
export function signShareAtOrAbove(bins, speed) {
  const total = bins.reduce((s, v) => s + v, 0);
  if (!total) return null;
  let n = 0;
  bins.forEach((v, i) => { if (i * 5 >= speed) n += v; });
  return n / total;
}

// ----- decoding -----

const ll = (la, lo) => [43 + la / 1e5, lo / 1e5 - 80];

export function decodeMap(raw) {
  const streets = raw.streets.map(([name, la, lo, ward, counts, limit], i) => {
    const [lat, lon] = ll(la, lo);
    return {
      kind: 'street', key: `s${i}`, name, lat, lon, ward, ...limitOf(limit),
      counts: counts.map(([day, hours, avg, p85, p95, vol, bins]) => ({
        day, hours, avg: avg / 10, p85: p85 / 10, p95: p95 / 10, vol, bins,
      })),
    };
  });
  // A sign's limit is the by-law's at the sign (source 1: an entry, 2:
  // Ontario's default), or the sign's own listed limit when the by-law gives
  // none (source 0). Its "10+ over" shares are measured against that limit.
  const school = raw.school.map(([id, name, address, dir, limit, la, lo, ward, start, end, months, bins, listed, source]) => {
    const [lat, lon] = ll(la, lo);
    return {
      kind: 'school', key: `z${id}`, id, name, address, dir, limit, lat, lon, ward, start, end, bins,
      listedLimit: listed || null, limitSource: source, limitDefault: source === 2,
      months: months.map(([m, vol, p85, o10, o20]) => ({ m, vol, p85, o10, o20 })),
    };
  });
  const mobile = raw.mobile.map(([name, from, to, la, lo, ward, precision, deps, limit], i) => {
    const [lat, lon] = ll(la, lo);
    return {
      kind: 'mobile', key: `m${i}`, name, from, to, lat, lon, ward, precision, ...limitOf(limit),
      deployments: deps.map(([dir, install, removal, days, vol, p50, p85, p95, bins]) => ({
        dir, install, removal, days, vol, p50, p85, p95, bins,
      })),
    };
  });
  const cameras = raw.cameras.map(([name, ward, la, lo, placements, first, tickets, limit], i) => {
    const [lat, lon] = ll(la, lo);
    return {
      kind: 'camera', key: `c${i}`, name, ward, lat, lon, placements, first, tickets, ...limitOf(limit),
      total: tickets.reduce((s, v) => s + v, 0),
    };
  });
  return { streets, school, mobile, cameras };
}

// A speed display sign's last 12 months of data, summed.
export function schoolRecent(sign, lastMonth) {
  let vol = 0; let o10 = 0; let o20 = 0; let p85w = 0; let p85vol = 0;
  for (const x of sign.months) {
    if (x.m <= lastMonth - 12) continue;
    vol += x.vol; o10 += x.o10; o20 += x.o20;
    if (x.p85 >= 0) { p85w += x.p85 * x.vol; p85vol += x.vol; }
  }
  if (!vol) return null;
  return { vol, o10: o10 / vol, o20: o20 / vol, p85: p85vol ? p85w / p85vol : null };
}

// Metres between two points; fine at city scale.
export function metres(a, b) {
  const dx = (a.lon - b.lon) * 80450;
  const dy = (a.lat - b.lat) * 111320;
  return Math.hypot(dx, dy);
}
