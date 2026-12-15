// What the City's speed data shows around each speed camera, shared by the
// camera panel and the camera table.
import { dayDate, metres } from './speeds';

// Ontario's ban took the last cameras down on November 14, 2025.
export const BAN_DAY = Math.round((Date.UTC(2025, 10, 14) - Date.UTC(2015, 0, 1)) / 86400000);
// Speed data counted as "around" a camera: on the same street, within one of
// these distances in metres.
export const RADII = [200, 400, 800];

// "Parkside Dr. South of Algonquin Ave." -> "parkside"
export function streetKey(s) {
  const base = String(s || '').toLowerCase().replace(/[.']/g, '')
    .split(/\s+(?:near|north of|south of|east of|west of|between|at)\s+|:/)[0].trim();
  return base.split(/\s+/)[0];
}

export function mentions(key, text) {
  const k = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\b${k}\\b`, 'i').test(text);
}

// Speed display sign months count from January 2017.
export function signMonth(day) {
  const d = dayDate(day);
  return (d.getUTCFullYear() - 2017) * 12 + d.getUTCMonth();
}

// When the camera was up, by day and by sign month. A camera without an end
// date was still running at the ban.
export function cameraTimes(item) {
  const periods = item.placements.map(([a, b]) => [a, b < 0 ? BAN_DAY : b]);
  const removed = Math.max(...periods.map(([, b]) => b));
  return {
    periods,
    removed,
    withCamera: (d) => periods.some(([a, b]) => d >= a && d <= b),
    // Whole months only: the months it went up and came down are left out.
    monthPeriods: periods.map(([a, b]) => [signMonth(a), signMonth(b)]),
    removedMonth: signMonth(removed),
  };
}

// Permanent speed display signs on the camera's street, within `radius`.
export function signsNear(item, school, radius) {
  const key = streetKey(item.name);
  return school.filter((z) => z.months.length
    && metres(z, item) < radius
    && mentions(key, `${z.name} ${z.address}`));
}

// How many months either side of removal the comparison uses, so a camera
// moved in 2020 isn't judged on six years of other changes.
export const WINDOW = 12;

// The signs' monthly data pooled, split into the last months with the camera
// up and the first months after it came out. Shares are of all vehicles the
// signs measured.
export function signComparison(item, signs) {
  const t = cameraTimes(item);
  const inCamera = (m) => t.monthPeriods.some(([a, b]) => m > a && m < b);
  const byMonth = new Map();
  for (const z of signs) {
    for (const x of z.months) {
      const row = byMonth.get(x.m) || { m: x.m, vol: 0, o10: 0 };
      row.vol += x.vol;
      row.o10 += x.o10;
      byMonth.set(x.m, row);
    }
  }
  const series = [...byMonth.values()].sort((a, b) => a.m - b.m).map((r) => ({ ...r, share: r.o10 / r.vol }));
  const sum = (rows) => {
    const vol = rows.reduce((s, r) => s + r.vol, 0);
    return vol ? { vol, share: rows.reduce((s, r) => s + r.o10, 0) / vol, months: rows.length } : null;
  };
  return {
    series,
    before: sum(series.filter((r) => inCamera(r.m) && r.m >= t.removedMonth - WINDOW)),
    after: sum(series.filter((r) => r.m > t.removedMonth && r.m <= t.removedMonth + WINDOW)),
    removedMonth: t.removedMonth,
    monthPeriods: t.monthPeriods,
  };
}

// The smallest distance with sign data from both with the camera and after.
export function cameraSignSummary(item, school) {
  for (const radius of RADII) {
    const signs = signsNear(item, school, radius);
    if (!signs.length) continue;
    const cmp = signComparison(item, signs);
    if (cmp.before && cmp.after) return { radius, signs, ...cmp };
  }
  return null;
}

// Cameras still running when the ban took them down. The City's end date for
// these is the day before.
export const atBan = (item) => cameraTimes(item).removed >= BAN_DAY - 1;

// Speed display signs on the same street as a camera removed at the ban
// (within 400 m) against signs more than 1 km from any camera, over the same
// calendar months a year apart. Only signs with data in both years, so the
// two groups hold the same signs throughout.
export const NEAR = 400;
export const FAR = 1000;
export function banComparison(data) {
  const banMonth = signMonth(BAN_DAY);
  const last = Math.max(...data.school.flatMap((z) => z.months.map((x) => x.m)));
  const a0 = banMonth + 1;
  const a1 = Math.min(last, a0 + WINDOW - 1);
  const b0 = a0 - 12;
  const b1 = a1 - 12;
  const ban = data.cameras.filter(atBan);
  const has = (z, from, to) => z.months.some((x) => x.m >= from && x.m <= to);
  const pool = (signs, from, to) => {
    let vol = 0;
    let o10 = 0;
    for (const z of signs) for (const x of z.months) if (x.m >= from && x.m <= to) { vol += x.vol; o10 += x.o10; }
    return vol ? o10 / vol : null;
  };
  const both = data.school.filter((z) => has(z, b0, b1) && has(z, a0, a1));
  const near = both.filter((z) => ban.some((c) => metres(c, z) < NEAR && mentions(streetKey(c.name), `${z.name} ${z.address}`)));
  const far = both.filter((z) => data.cameras.every((c) => metres(c, z) >= FAR));
  const groups = [near, far].map((signs) => ({ signs: signs.length, before: pool(signs, b0, b1), after: pool(signs, a0, a1) }));
  const series = [];
  for (let m = b0 - 12; m <= a1; m += 1) series.push({ m, near: pool(near, m, m), far: pool(far, m, m) });
  return { near: groups[0], far: groups[1], series, banMonth, b0, b1, a0, a1 };
}
