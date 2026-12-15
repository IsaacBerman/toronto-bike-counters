'use client';

import { useMemo, useState } from 'react';
import {
  ResponsiveContainer, BarChart, Bar, ScatterChart, Scatter, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine, Cell,
} from 'recharts';
import {
  INK, INK2, INK3, GRID, BLUE, fmtDay, dayDate, pct, pctTick, monthLabel, metres, todayDay,
} from './speeds';
import { tooltipBox } from './charts';
import { Segmented } from './Sections';

const BEFORE = '#9a978a';
const AFTER = '#e8590c';
// Ontario's ban took the last cameras down on November 14, 2025.
const BAN_DAY = Math.round((Date.UTC(2025, 10, 14) - Date.UTC(2015, 0, 1)) / 86400000);
// Speed data counted as "around" a camera: same street, within one of these
// distances in metres.
const RADII = [200, 400, 800];
const OVER = 10;

// Bin edges in km/h. Street counts: 1-19, 20-25, 26-30 ... 76-80, 81+.
const STREET_EDGES = [0.5, 19.5, 25.5, 30.5, 35.5, 40.5, 45.5, 50.5, 55.5, 60.5, 65.5, 70.5, 75.5, 80.5, 100.5];
// Speed signs: 0-4, 5-9 ... 95-99, 100+.
const SIGN_EDGES = [...Array.from({ length: 21 }, (_, i) => i * 5 - 0.5), 120];

// "Parkside Dr. South of Algonquin Ave." -> "parkside"
function streetKey(s) {
  const base = String(s || '').toLowerCase().replace(/[.']/g, '')
    .split(/\s+(?:near|north of|south of|east of|west of|between|at)\s+|:/)[0].trim();
  return base.split(/\s+/)[0];
}

// Share of vehicles faster than `speed`. Bins that straddle it count in
// proportion, which only happens when there's no posted limit to line up with.
function shareOver(bins, edges, speed) {
  const total = bins.reduce((s, v) => s + v, 0);
  if (!total) return null;
  let n = 0;
  bins.forEach((v, i) => {
    const a = edges[i]; const b = edges[i + 1];
    if (a >= speed) n += v;
    else if (b > speed) n += (v * (b - speed)) / (b - a);
  });
  return n / total;
}

function addBins(into, bins) {
  if (!into) return [...bins];
  bins.forEach((v, i) => { into[i] += v; });
  return into;
}

// Before/after speed distributions as step outlines, x in km/h from the limit.
function Distribution({ before, after, edges, limit, threshold }) {
  const W = 340; const H = 170; const L = 16; const R = 16; const T = 8; const B = 26;
  const x0 = limit ? limit - 30 : 15;
  const x1 = limit ? limit + 40 : 90;
  const sx = (v) => L + ((v - x0) / (x1 - x0)) * (W - L - R);
  const dens = (bins) => {
    const t = bins.reduce((s, v) => s + v, 0) || 1;
    return bins.map((v, i) => v / t / (edges[i + 1] - edges[i]));
  };
  const db = dens(before); const da = dens(after);
  const ymax = Math.max(...db, ...da) * 1.05 || 1;
  const sy = (d) => H - B - (d / ymax) * (H - T - B);
  const path = (d) => {
    const pts = [[sx(x0), H - B]];
    d.forEach((v, i) => {
      const a = Math.max(edges[i], x0); const b = Math.min(edges[i + 1], x1);
      if (b > a) pts.push([sx(a), sy(v)], [sx(b), sy(v)]);
    });
    pts.push([sx(x1), H - B]);
    return `M${pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' L')} Z`;
  };
  const ticks = [];
  for (let v = Math.ceil(x0 / 10) * 10; v <= x1; v += 10) ticks.push(v);
  const label = (v) => {
    if (!limit) return String(v);
    const d = v - limit;
    if (d === 0) return 'Limit';
    return d > 0 ? `+${d}` : `−${-d}`;
  };
  const zx = sx(threshold + 0.5);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Speed distribution with the camera and after removal">
      <rect x={zx} y={T} width={W - R - zx} height={H - B - T} fill={AFTER} fillOpacity={0.06} />
      <line x1={zx} x2={zx} y1={T} y2={H - B} stroke={AFTER} strokeWidth={1} strokeDasharray="4 3" />
      <path d={path(db)} fill={BEFORE} fillOpacity={0.4} stroke={BEFORE} strokeWidth={1.5} strokeLinejoin="round" />
      <path d={path(da)} fill={AFTER} fillOpacity={0.25} stroke={AFTER} strokeWidth={2.25} strokeLinejoin="round" />
      <line x1={L} x2={W - R} y1={H - B} y2={H - B} stroke={INK3} />
      {ticks.map((v) => (
        <g key={v}>
          <line x1={sx(v)} x2={sx(v)} y1={H - B} y2={H - B + 4} stroke={INK3} />
          <text x={sx(v)} y={H - 8} textAnchor="middle" fontSize={10} fontWeight={limit && v === limit ? 800 : 500} fill={limit && v === limit ? INK : INK3}>
            {label(v)}
          </text>
        </g>
      ))}
    </svg>
  );
}

function Key({ color, fill, title, sub }) {
  return (
    <div className="flex items-start gap-1.5 text-xs">
      <span className="inline-block w-3 h-3 mt-0.5 rounded-sm shrink-0" style={{ background: fill, border: `1.5px solid ${color}` }} />
      <span><b style={{ color: INK }}>{title}</b> <span style={{ color: INK2 }}>{sub}</span></span>
    </div>
  );
}

const Sub = ({ children }) => <p className="text-xs font-bold mt-4 mb-1.5" style={{ color: INK3 }}>{children}</p>;

export default function CameraDetail({ item, cameraEpoch, streets, mobile, school, onSelect }) {
  const key = streetKey(item.name);

  // Days the camera was there, and the day it came out for good.
  const periods = item.placements.map(([a, b]) => [a, b < 0 ? BAN_DAY : b]);
  const removed = Math.max(...periods.map(([, b]) => b));
  const withCamera = (d) => periods.some(([a, b]) => d >= a && d <= b);

  // The limit, from the City's nearest speed sign on the same street.
  const limitSign = useMemo(() => {
    const word = new RegExp(`\\b${key}\\b`, 'i');
    return school
      .filter((z) => word.test(`${z.name} ${z.address}`))
      .map((z) => ({ z, d: metres(z, item) }))
      .filter((x) => x.d < 600)
      .sort((a, b) => a.d - b.d)[0];
  }, [school, item, key]);
  const limit = limitSign?.z.limit ?? null;
  const threshold = limit ? limit + OVER : 60;

  const byRadius = useMemo(() => Object.fromEntries(RADII.map((radius) => {
    const near = (x) => streetKey(x.name) === key && metres(x, item) < radius;
    const streetPoints = [];
    let sb = null; let sa = null;
    for (const s of streets) {
      if (!near(s)) continue;
      for (const c of s.counts) {
        if (!c.bins) continue;
        const period = withCamera(c.day) ? 'before' : c.day > removed ? 'after' : null;
        if (!period) continue;
        if (period === 'before') sb = addBins(sb, c.bins); else sa = addBins(sa, c.bins);
        streetPoints.push({ day: c.day, period, share: shareOver(c.bins, STREET_EDGES, threshold), name: s.name, key: s.key });
      }
    }
    const signPoints = [];
    let mb = null; let ma = null;
    for (const p of mobile) {
      if (!near(p)) continue;
      for (const d of p.deployments) {
        const period = withCamera(d.install) ? 'before' : d.install > removed ? 'after' : null;
        if (!period) continue;
        if (period === 'before') mb = addBins(mb, d.bins); else ma = addBins(ma, d.bins);
        signPoints.push({ day: d.install, period, share: shareOver(d.bins, SIGN_EDGES, threshold), name: `${p.name}, ${p.from} to ${p.to}`, key: p.key });
      }
    }
    return [radius, {
      street: { before: sb, after: sa, points: streetPoints, edges: STREET_EDGES, label: 'Street counts' },
      sign: { before: mb, after: ma, points: signPoints, edges: SIGN_EDGES, label: 'Speed signs' },
    }];
  })), [streets, mobile, item, key, threshold]); // eslint-disable-line react-hooks/exhaustive-deps

  // Only offer distances that have some data. Start at the smallest one with
  // data from both before and after the camera came out.
  const hasData = (r) => ['street', 'sign'].some((k) => byRadius[r][k].points.length);
  const hasBoth = (r, k) => byRadius[r][k].before && byRadius[r][k].after;
  const radii = RADII.filter(hasData);
  const defaultRadius = radii.find((r) => hasBoth(r, 'street') || hasBoth(r, 'sign')) ?? radii[0];
  const [pickRadius, setPickRadius] = useState(null);
  const radius = radii.includes(pickRadius) ? pickRadius : defaultRadius;
  const sources = radius ? byRadius[radius] : null;

  const usable = sources ? ['street', 'sign'].filter((k) => sources[k].points.length) : [];
  const defaultSource = usable.find((k) => hasBoth(radius, k)) ?? usable[0];
  const [pick, setPick] = useState(null);
  const which = usable.includes(pick) ? pick : defaultSource;
  const src = which ? sources[which] : null;

  // Timeline runs to today and always includes the removal date, so the
  // dashed line shows which side every count is on.
  const timeDomain = src?.points.length
    ? [Math.min(removed, ...src.points.map((p) => p.day)) - 90, Math.max(todayDay(), ...src.points.map((p) => p.day))]
    : [0, 1];
  // Ticks on January 1, or on January and July when that would leave fewer
  // than three, labelled to match.
  const timeTicks = (() => {
    const [a, b] = timeDomain;
    const y0 = dayDate(a).getUTCFullYear(); const y1 = dayDate(b).getUTCFullYear();
    const at = (y, m) => Math.round((Date.UTC(y, m, 1) - Date.UTC(2015, 0, 1)) / 86400000);
    const years = [];
    for (let y = y0; y <= y1; y += 1) if (at(y, 0) >= a && at(y, 0) <= b) years.push(at(y, 0));
    if (years.length >= 3) return { ticks: years, opts: { year: 'numeric' } };
    const halves = [];
    for (let y = y0; y <= y1; y += 1) for (const m of [0, 6]) if (at(y, m) >= a && at(y, m) <= b) halves.push(at(y, m));
    return { ticks: halves, opts: { year: 'numeric', month: 'short' } };
  })();

  const tickets = item.tickets.map((v, i) => ({ label: monthLabel(item.first + i, cameraEpoch), value: v }));
  const nb = src?.points.filter((p) => p.period === 'before').length || 0;
  const na = src?.points.filter((p) => p.period === 'after').length || 0;
  const overLabel = limit ? `more than ${OVER} km/h over the ${limit} km/h limit` : `over ${threshold} km/h`;

  return (
    <>
      <div className="mb-3">
        <h3 className="font-bold text-lg leading-snug" style={{ color: INK }}>{item.name}</h3>
        <p className="text-xs mt-1" style={{ color: INK2 }}>
          {periods.map(([a, b]) => `${fmtDay(a)} to ${fmtDay(b)}`).join('; ')}
          {limit ? ` · Limit ${limit} km/h` : ''}
        </p>
      </div>

      {src ? (
        <>
          <div className="flex flex-col items-start gap-1.5 mb-2">
            <p className="text-xs font-bold" style={{ color: INK3 }}>Speeds on this street within</p>
            <div className="flex flex-wrap gap-1.5">
              {radii.length > 1 ? (
                <Segmented value={radius} onChange={setPickRadius} options={radii.map((r) => [r, `${r} m`])} />
              ) : (
                <span className="text-xs font-bold" style={{ color: INK }}>{radius} m</span>
              )}
              {usable.length > 1 && (
                <Segmented value={which} onChange={setPick} options={usable.map((k) => [k, sources[k].label])} />
              )}
            </div>
          </div>
          {src.before && src.after ? (
            <>
              <p className="text-2xl font-bold tabular-nums" style={{ color: INK }}>
                <span style={{ color: INK2 }}>{pct(shareOver(src.before, src.edges, threshold))}</span>
                {' → '}
                <span style={{ color: AFTER }}>{pct(shareOver(src.after, src.edges, threshold))}</span>
              </p>
              <p className="text-xs mb-2" style={{ color: INK2 }}>of drivers {overLabel}</p>
              <Distribution before={src.before} after={src.after} edges={src.edges} limit={limit} threshold={threshold} />
            </>
          ) : (
            <p className="text-xs mb-2" style={{ color: INK2 }}>
              {src.before ? 'No data here since the camera came out yet.' : 'No data here from while the camera was up.'}
            </p>
          )}
          <div className="flex flex-col gap-1 mt-2">
            <Key color={BEFORE} fill={`${BEFORE}66`} title="With camera" sub={`${nb} ${nb === 1 ? 'count' : 'counts'}`} />
            <Key color={AFTER} fill={`${AFTER}40`} title="After removal" sub={`${na} ${na === 1 ? 'count' : 'counts'}, after ${fmtDay(removed)}`} />
          </div>

          {src.points.length > 1 ? (
            <>
              <Sub>Each count, share {overLabel}</Sub>
            <ResponsiveContainer width="100%" height={160}>
              <ScatterChart margin={{ top: 14, right: 8, bottom: 0, left: -16 }}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis type="number" dataKey="day" domain={timeDomain} allowDataOverflow tick={{ fontSize: 10, fill: INK3 }} tickLine={false} axisLine={{ stroke: GRID }}
                  ticks={timeTicks.ticks} tickFormatter={(d) => fmtDay(Math.round(d), timeTicks.opts)} />
                <YAxis type="number" dataKey="share" tick={{ fontSize: 10, fill: INK3 }} tickLine={false} axisLine={false} tickFormatter={pctTick} />
                <ReferenceLine x={removed} ifOverflow="extendDomain" stroke={INK} strokeDasharray="4 3" label={{ value: 'Camera removed', position: 'top', fontSize: 10, fill: INK2 }} />
                <Tooltip
                  cursor={false}
                  content={({ active, payload }) => (active && payload?.length ? (
                    <div style={tooltipBox}>
                      <b>{payload[0].payload.name}</b><br />{fmtDay(payload[0].payload.day)}: {pct(payload[0].payload.share)}
                    </div>
                  ) : null)}
                />
                <Scatter data={src.points} onClick={(p) => p?.key && onSelect(p.key)} isAnimationActive={false}>
                  {src.points.map((p) => <Cell key={`${p.key}-${p.day}`} fill={p.period === 'after' ? AFTER : BEFORE} />)}
                </Scatter>
              </ScatterChart>
            </ResponsiveContainer>
            </>
          ) : (
            <p className="text-2xl font-bold tabular-nums mt-3" style={{ color: src.points[0].period === 'after' ? AFTER : INK2 }}>
              {pct(src.points[0].share)}
            </p>
          )}
          {!limit && (
            <p className="text-xs mt-1" style={{ color: INK3 }}>No City speed sign lists a limit near here, so this shows speeds in km/h.</p>
          )}
        </>
      ) : (
        <p className="text-sm" style={{ color: INK2 }}>No speed counts or speed signs on this street within {RADII[RADII.length - 1]} m of the camera, from while it was up or since.</p>
      )}

      <Sub>Tickets by month · {item.total.toLocaleString()} in all</Sub>
      <ResponsiveContainer width="100%" height={130}>
        <BarChart data={tickets} margin={{ top: 4, right: 4, bottom: 0, left: -18 }} barCategoryGap={1}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: 10, fill: INK3 }} tickLine={false} axisLine={{ stroke: GRID }} minTickGap={24} />
          <YAxis tick={{ fontSize: 10, fill: INK3 }} tickLine={false} axisLine={false} />
          <Tooltip
            cursor={{ fill: 'rgba(0,0,0,0.04)' }}
            content={({ active, payload }) => (active && payload?.length ? (
              <div style={tooltipBox}><b>{payload[0].payload.label}</b>: {payload[0].value.toLocaleString()} tickets</div>
            ) : null)}
          />
          <Bar dataKey="value" fill={BLUE} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </>
  );
}
