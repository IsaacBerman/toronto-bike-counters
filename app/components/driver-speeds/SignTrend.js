'use client';

import {
  ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine, ReferenceArea,
} from 'recharts';
import { INK, INK2, INK3, GRID, pct, pctTick, shareAxis, monthLabel } from './speeds';
import { tooltipBox } from './charts';

const SITE = '#e8590c';
const CITY = '#b9b6a8';

// Monthly share of drivers 10+ km/h over the limit at the signs near a camera,
// with the citywide line behind it, the camera's time shaded and the removal
// month marked.
export default function SignTrend({ series, citywide, monthPeriods, removedMonth, epoch }) {
  if (!series.length) return null;
  const first = series[0].m;
  const last = series[series.length - 1].m;
  const city = new Map(citywide.map((r) => [r.m, r.share]));
  const data = [];
  for (let m = first; m <= last; m += 1) {
    const s = series.find((r) => r.m === m);
    data.push({ m, site: s ? s.share : null, city: city.get(m) ?? null });
  }
  const y = shareAxis(data.flatMap((d) => [d.site, d.city]).filter((v) => v != null));
  // Ticks on each January, or every six months on a short series.
  let ticks = data.filter((d) => d.m % 12 === 0).map((d) => d.m);
  if (ticks.length < 3) ticks = data.filter((d) => d.m % 6 === 0).map((d) => d.m);
  const tickLabel = (m) => (ticks.length >= 3 && m % 12 === 0 && data.length > 30 ? String(2017 + m / 12) : monthLabel(m, epoch));

  return (
    <>
      <ResponsiveContainer width="100%" height={180}>
        <LineChart data={data} margin={{ top: 16, right: 8, bottom: 0, left: -12 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          {monthPeriods.map(([a, b]) => (
            <ReferenceArea key={a} x1={Math.max(a, first)} x2={Math.min(b, last)} fill={INK} fillOpacity={0.06} ifOverflow="hidden" />
          ))}
          <XAxis type="number" dataKey="m" domain={[first, last]} ticks={ticks} tickFormatter={tickLabel}
            tick={{ fontSize: 10, fill: INK3 }} tickLine={false} axisLine={{ stroke: GRID }} />
          <YAxis domain={y.domain} ticks={y.ticks} tickFormatter={pctTick} tick={{ fontSize: 10, fill: INK3 }} tickLine={false} axisLine={false} width={48} />
          <ReferenceLine x={removedMonth} ifOverflow="extendDomain" stroke={INK} strokeDasharray="4 3"
            label={{ value: 'Camera removed', position: 'top', fontSize: 10, fill: INK2 }} />
          <Tooltip
            cursor={{ stroke: INK3, strokeWidth: 1 }}
            content={({ active, payload }) => (active && payload?.length ? (
              <div style={tooltipBox}>
                <b>{monthLabel(payload[0].payload.m, epoch)}</b>
                <div>Here: {pct(payload[0].payload.site)}</div>
                <div style={{ color: INK3 }}>Citywide: {pct(payload[0].payload.city)}</div>
              </div>
            ) : null)}
          />
          <Line dataKey="city" stroke={CITY} strokeWidth={1.5} dot={false} isAnimationActive={false} connectNulls />
          <Line dataKey="site" stroke={SITE} strokeWidth={2.25} dot={data.length < 24 ? { r: 2.5, fill: SITE, strokeWidth: 0 } : false} isAnimationActive={false} connectNulls={false} />
        </LineChart>
      </ResponsiveContainer>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs" style={{ color: INK2 }}>
        <span className="inline-flex items-center gap-1.5"><span className="inline-block w-4" style={{ height: 2.5, background: SITE }} />Here</span>
        <span className="inline-flex items-center gap-1.5"><span className="inline-block w-4" style={{ height: 2, background: CITY }} />Citywide</span>
        <span className="inline-flex items-center gap-1.5"><span className="inline-block w-3 h-3" style={{ background: INK, opacity: 0.08 }} />Camera up</span>
      </div>
    </>
  );
}
