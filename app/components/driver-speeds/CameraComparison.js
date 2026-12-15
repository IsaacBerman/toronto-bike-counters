'use client';

import { useMemo } from 'react';
import {
  ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine,
} from 'recharts';
import { INK, INK2, INK3, GRID, RAMP, pct, pctTick, shareAxis, monthLabel } from './speeds';
import { tooltipBox } from './charts';
import { Panel } from './Sections';
import { banComparison, NEAR, FAR } from './cameraData';

const NEAR_COLOR = RAMP[2];
const FAR_COLOR = '#a19e90';

export default function CameraComparison({ data, epoch }) {
  const c = useMemo(() => banComparison(data), [data]);
  const span = (a, b) => `${monthLabel(a, epoch)}–${monthLabel(b, epoch)}`;
  const y = shareAxis(c.series.flatMap((d) => [d.near, d.far]).filter((v) => v != null));
  const ticks = c.series.filter((d) => d.m % 6 === 0).map((d) => d.m);
  const rows = [
    ['Same street as a removed camera, within 400 m', c.near, NEAR_COLOR],
    ['More than 1 km from any camera', c.far, FAR_COLOR],
  ];
  const th = 'py-1.5 px-2 font-bold text-right';

  return (
    <Panel title="Speed display signs near speed cameras and far from them: drivers 10+ km/h over the limit">
      <div className="overflow-x-auto mb-3">
        <table className="w-full text-xs tabular-nums">
          <thead>
            <tr style={{ color: INK3 }}>
              <th className="py-1.5 pr-2 font-bold text-left">Signs</th>
              <th className={th}>Count</th>
              <th className={th}>{span(c.b0, c.b1)}</th>
              <th className={th}>{span(c.a0, c.a1)}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, g, color]) => (
              <tr key={label} style={{ borderTop: `1px solid ${GRID}`, color: INK }}>
                <td className="py-1.5 pr-2">
                  <span className="inline-block w-3 mr-1.5 align-middle" style={{ height: 2.5, background: color }} />
                  {label}
                </td>
                <td className="py-1.5 px-2 text-right" style={{ color: INK2 }}>{g.signs}</td>
                <td className="py-1.5 px-2 text-right">{pct(g.before)}</td>
                <td className="py-1.5 px-2 text-right font-bold">{pct(g.after)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ResponsiveContainer width="100%" height={260}>
        <LineChart data={c.series} margin={{ top: 22, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis type="number" dataKey="m" domain={[c.series[0].m, c.series[c.series.length - 1].m]} ticks={ticks}
            tickFormatter={(m) => monthLabel(m, epoch)} tick={{ fontSize: 11, fill: INK3 }} tickLine={false} axisLine={{ stroke: GRID }} />
          <YAxis domain={y.domain} ticks={y.ticks} tickFormatter={pctTick} tick={{ fontSize: 11, fill: INK3 }}
            tickLine={false} axisLine={false} width={44} />
          <ReferenceLine x={c.banMonth} stroke={INK3} strokeDasharray="3 3"
            label={{ value: 'Speed cameras removed', position: 'top', fontSize: 11, fill: INK2 }} />
          <Tooltip
            cursor={{ stroke: INK3, strokeWidth: 1 }}
            content={({ active, payload }) => (active && payload?.length ? (
              <div style={tooltipBox}>
                <b>{monthLabel(payload[0].payload.m, epoch)}</b>
                <div>Near a camera: {pct(payload[0].payload.near)}</div>
                <div style={{ color: INK3 }}>Far from cameras: {pct(payload[0].payload.far)}</div>
              </div>
            ) : null)}
          />
          <Line dataKey="far" stroke={FAR_COLOR} strokeWidth={2} dot={false} isAnimationActive={false} />
          <Line dataKey="near" stroke={NEAR_COLOR} strokeWidth={2} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
      <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-xs" style={{ color: INK2 }}>
        <span className="inline-flex items-center gap-1.5"><span className="inline-block w-4" style={{ height: 2, background: NEAR_COLOR }} />Near a camera removed at the ban ({NEAR} m)</span>
        <span className="inline-flex items-center gap-1.5"><span className="inline-block w-4" style={{ height: 2, background: FAR_COLOR }} />Over {FAR / 1000} km from any camera</span>
      </div>
    </Panel>
  );
}
