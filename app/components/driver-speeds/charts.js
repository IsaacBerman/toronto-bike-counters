'use client';

import {
  ResponsiveContainer, BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Cell, ReferenceLine,
} from 'recharts';
import { INK, INK2, INK3, GRID, RAMP, pct, pctTick, shareAxis } from './speeds';

export const tooltipBox = {
  background: '#ffffff',
  border: `1px solid ${GRID}`,
  borderRadius: 6,
  fontSize: 12,
  color: INK,
  padding: '6px 9px',
  boxShadow: '0 4px 14px rgba(0,0,0,0.08)',
};

export function Stat({ label, value, sub }) {
  return (
    <div>
      <p className="text-xs font-bold" style={{ color: INK3 }}>{label}</p>
      <p className="text-xl font-bold tabular-nums" style={{ color: INK }}>{value}</p>
      {sub && <p className="text-xs" style={{ color: INK2 }}>{sub}</p>}
    </div>
  );
}

export function ShareBars({ rows }) {
  return (
    <div className="flex flex-col gap-1">
      {rows.map(([label, share]) => (
        <div key={label} className="grid grid-cols-[7.5rem_1fr_3rem] items-center gap-2 text-xs">
          <span style={{ color: INK2 }}>{label}</span>
          <span className="h-2.5 rounded-r" style={{ width: `${(share || 0) * 100}%`, background: RAMP[3] }} />
          <span className="text-right font-semibold tabular-nums" style={{ color: INK }}>{pct(share)}</span>
        </div>
      ))}
    </div>
  );
}

// Share of drivers in each speed bin. Bins from `highlightFrom` on are
// coloured; the rest stay grey.
export function Histogram({ bins, labels, highlightFrom = null, height = 150 }) {
  const total = bins.reduce((s, v) => s + v, 0) || 1;
  const data = bins.map((v, i) => ({ label: labels[i], share: v / total, i }));
  const y = shareAxis(data.map((d) => d.share));
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: 0 }} barCategoryGap={1}>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis dataKey="label" tick={{ fontSize: 10, fill: INK3 }} tickLine={false} axisLine={{ stroke: GRID }} interval="preserveStartEnd" />
        <YAxis tick={{ fontSize: 10, fill: INK3 }} tickLine={false} axisLine={false} tickFormatter={pctTick} domain={y.domain} ticks={y.ticks} width={44} />
        <Tooltip
          cursor={{ fill: 'rgba(0,0,0,0.04)' }}
          content={({ active, payload }) => (active && payload?.length ? (
            <div style={tooltipBox}>
              <b>{payload[0].payload.label} km/h</b>: {pct(payload[0].payload.share)}
            </div>
          ) : null)}
        />
        <Bar dataKey="share" radius={[2, 2, 0, 0]} isAnimationActive={false}>
          {data.map((d) => (
            <Cell key={d.i} fill={highlightFrom != null && d.i >= highlightFrom ? RAMP[3] : '#b9b6a8'} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

// One line over time. `data` rows are { label, value }. `marker` draws a
// dashed line at one label, as { x, text }.
export function TrendLine({ data, format, color = RAMP[3], height = 150, name, minMax = 0.01, marker = null }) {
  // Shares get round percent steps; anything else lets Recharts choose.
  const y = format === pctTick ? shareAxis(data.map((d) => d.value)) : null;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: marker ? 18 : 6, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis dataKey="label" tick={{ fontSize: 10, fill: INK3 }} tickLine={false} axisLine={{ stroke: GRID }} minTickGap={24} />
        {/* A floor on the range, so an all-zero series doesn't print one tick five times. */}
        <YAxis tick={{ fontSize: 10, fill: INK3 }} tickLine={false} axisLine={false} tickFormatter={format} width={46}
          domain={y ? y.domain : data.some((d) => d.value > 0) ? [0, 'auto'] : [0, minMax]} ticks={y ? y.ticks : undefined} />
        <Tooltip
          cursor={{ stroke: INK3, strokeWidth: 1 }}
          content={({ active, payload }) => (active && payload?.length ? (
            <div style={tooltipBox}>
              <b>{payload[0].payload.label}</b><br />{name}: {format(payload[0].value)}
            </div>
          ) : null)}
        />
        {marker && (
          <ReferenceLine x={marker.x} stroke={INK} strokeDasharray="4 3"
            label={{ value: marker.text, position: 'top', fontSize: 10, fill: INK2 }} />
        )}
        <Line dataKey="value" stroke={color} strokeWidth={2} dot={data.length < 30 ? { r: 3, fill: color, strokeWidth: 0 } : false} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>
  );
}
