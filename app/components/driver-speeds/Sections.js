'use client';

import { useMemo, useState } from 'react';
import {
  ResponsiveContainer, LineChart, Line, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine,
} from 'recharts';
import {
  INK, INK2, INK3, GRID, BLUE, RAMP, pct, pctTick, kmh, fmtDay, monthLabel, schoolRecent, todayDay,
} from './speeds';
import { tooltipBox } from './charts';

export function Panel({ title, controls, children, className = '' }) {
  return (
    <section className={`dd-panel-ruled p-4 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <h2 className="font-bold text-base" style={{ color: INK }}>{title}</h2>
        {controls && <div className="flex flex-wrap items-center gap-2">{controls}</div>}
      </div>
      {children}
    </section>
  );
}

export function Segmented({ value, onChange, options }) {
  return (
    <div className="dd-seg">
      {options.map(([key, label, disabled]) => (
        <button
          key={key}
          type="button"
          onClick={() => onChange(key)}
          aria-pressed={value === key}
          disabled={disabled}
          className="dd-seg-btn disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {label}
        </button>
      ))}
    </div>
  );
}

// Signs reporting fewer than this many in a month are left out of the
// citywide line; the early months had only a handful.
const MIN_SIGNS = 50;
const CAMERAS_OFF = 'Nov 2025';

export function SchoolTrend({ summary }) {
  const data = useMemo(() => summary.schoolMonthly
    .filter(([, signs]) => signs >= MIN_SIGNS)
    .map(([m, signs, vol, o10, o20]) => ({
      label: monthLabel(m, summary.schoolEpoch), signs, o10: o10 / vol, o20: o20 / vol,
    })), [summary]);
  const hasCameraLine = data.some((d) => d.label === CAMERAS_OFF);
  return (
    <Panel title="School zone signs, citywide: drivers over the limit by month">
      <ResponsiveContainer width="100%" height={280}>
        <LineChart data={data} margin={{ top: 22, right: 12, bottom: 0, left: 4 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: 11, fill: INK3 }} tickLine={false} axisLine={{ stroke: GRID }} minTickGap={40} />
          <YAxis
            tick={{ fontSize: 11, fill: INK3 }} tickLine={false} axisLine={false} width={44}
            tickFormatter={pctTick}
            label={{ value: 'Share of all vehicles', angle: -90, position: 'insideLeft', offset: -2, style: { fontSize: 11, fill: INK3, textAnchor: 'middle' } }}
          />
          <Tooltip
            cursor={{ stroke: INK3, strokeWidth: 1 }}
            content={({ active, payload }) => (active && payload?.length ? (
              <div style={tooltipBox}>
                <b>{payload[0].payload.label}</b>
                <div>10+ km/h over: {pct(payload[0].payload.o10)}</div>
                <div>20+ km/h over: {pct(payload[0].payload.o20)}</div>
                <div style={{ color: INK3 }}>{payload[0].payload.signs} signs reporting</div>
              </div>
            ) : null)}
          />
          {hasCameraLine && (
            <ReferenceLine x={CAMERAS_OFF} stroke={INK3} strokeDasharray="3 3"
              label={{ value: 'Speed cameras removed', position: 'top', fontSize: 11, fill: INK2 }} />
          )}
          <Line dataKey="o10" name="10+ km/h over" stroke={RAMP[2]} strokeWidth={2} dot={false} isAnimationActive={false} />
          <Line dataKey="o20" name="20+ km/h over" stroke={RAMP[5]} strokeWidth={2} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
      <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-xs" style={{ color: INK2 }}>
        <span className="inline-flex items-center gap-1.5"><span className="inline-block w-4" style={{ height: 2, background: RAMP[2] }} />10+ km/h over the limit</span>
        <span className="inline-flex items-center gap-1.5"><span className="inline-block w-4" style={{ height: 2, background: RAMP[5] }} />20+ km/h over</span>
      </div>
    </Panel>
  );
}

const SHOW = 20;

export function Rankings({ data, ward, wardNames, lastMonth, onSelect }) {
  const [tab, setTab] = useState('school');
  const [all, setAll] = useState(false);

  const schoolRows = useMemo(() => data.school
    .filter((s) => !ward || s.ward === ward)
    .map((s) => ({ s, r: schoolRecent(s, lastMonth) }))
    .filter((x) => x.r && x.r.vol >= 5000)
    .sort((a, b) => b.r.o10 - a.r.o10), [data, ward, lastMonth]);

  const since = todayDay() - 3 * 365;
  const streetRows = useMemo(() => data.streets
    .filter((s) => !ward || s.ward === ward)
    .map((s) => ({ s, c: s.counts[s.counts.length - 1] }))
    .filter((x) => x.c.day >= since)
    .sort((a, b) => b.c.p85 - a.c.p85), [data, ward, since]);

  const rows = tab === 'school' ? schoolRows : streetRows;
  const shown = all ? rows : rows.slice(0, SHOW);
  const th = 'py-1.5 px-2 font-bold text-right';
  return (
    <Panel
      title={`${tab === 'school' ? 'School zone signs' : 'Street speed counts'}${ward ? `, Ward ${ward} ${wardNames[ward]}` : ''}`}
      controls={<Segmented value={tab} onChange={(v) => { setTab(v); setAll(false); }} options={[['school', 'School zone signs'], ['streets', 'Street counts']]} />}
    >
      <p className="text-xs mb-2" style={{ color: INK3 }}>
        {tab === 'school'
          ? 'Last 12 months, signs that measured at least 5,000 vehicles.'
          : 'Latest count at each spot from the last 3 years, highest 85th percentile speed first.'}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-xs tabular-nums">
          <thead>
            <tr style={{ color: INK3 }}>
              <th className="py-1.5 pr-2 font-bold text-left">{tab === 'school' ? 'Sign' : 'Street'}</th>
              <th className={th}>Ward</th>
              {tab === 'school' ? (
                <>
                  <th className={th}>Limit</th>
                  <th className={th}>10+ over</th>
                  <th className={th}>20+ over</th>
                  <th className={th}>85th pct.</th>
                </>
              ) : (
                <>
                  <th className={th}>Counted</th>
                  <th className={th}>Average</th>
                  <th className={th}>85th pct.</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {shown.map((x) => (
              <tr
                key={x.s.key}
                onClick={() => onSelect(x.s.key, true)}
                className="cursor-pointer hover:bg-[var(--paper)]"
                style={{ borderTop: `1px solid ${GRID}`, color: INK }}
              >
                <td className="py-1.5 pr-2">{x.s.name}</td>
                <td className="py-1.5 px-2 text-right" style={{ color: INK2 }}>{x.s.ward || ''}</td>
                {tab === 'school' ? (
                  <>
                    <td className="py-1.5 px-2 text-right" style={{ color: INK2 }}>{x.s.limit}</td>
                    <td className="py-1.5 px-2 text-right font-bold">{pct(x.r.o10)}</td>
                    <td className="py-1.5 px-2 text-right">{pct(x.r.o20)}</td>
                    <td className="py-1.5 px-2 text-right">{kmh(x.r.p85)}</td>
                  </>
                ) : (
                  <>
                    <td className="py-1.5 px-2 text-right whitespace-nowrap" style={{ color: INK2 }}>{fmtDay(x.c.day, { year: 'numeric', month: 'short' })}</td>
                    <td className="py-1.5 px-2 text-right">{kmh(x.c.avg)}</td>
                    <td className="py-1.5 px-2 text-right font-bold">{kmh(x.c.p85)}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > SHOW && (
        <button type="button" className="dd-btn mt-3" onClick={() => setAll((v) => !v)}>
          {all ? 'Show fewer' : `Show all ${rows.length.toLocaleString()}`}
        </button>
      )}
    </Panel>
  );
}

export function CameraTickets({ summary }) {
  const data = summary.cameraMonthly
    .slice(0, summary.cameraLastMonth + 1)
    .map((v, m) => ({ label: monthLabel(m, summary.cameraEpoch), value: v }));
  return (
    <Panel title={`Speed camera tickets by month · ${summary.cameraTotal.toLocaleString()} in all`}>
      <ResponsiveContainer width="100%" height={240}>
        <BarChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: -6 }} barCategoryGap={1}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: 11, fill: INK3 }} tickLine={false} axisLine={{ stroke: GRID }} minTickGap={40} />
          <YAxis tick={{ fontSize: 11, fill: INK3 }} tickLine={false} axisLine={false} tickFormatter={(v) => `${Math.round(v / 1000)}k`} />
          <Tooltip
            cursor={{ fill: 'rgba(0,0,0,0.04)' }}
            content={({ active, payload }) => (active && payload?.length ? (
              <div style={tooltipBox}><b>{payload[0].payload.label}</b>: {payload[0].value.toLocaleString()} tickets</div>
            ) : null)}
          />
          <Bar dataKey="value" fill={BLUE} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
      <p className="text-xs mt-2" style={{ color: INK3 }}>
        Charges laid by the City&rsquo;s automated speed enforcement cameras, {summary.cameraSites} sites on the map.
      </p>
    </Panel>
  );
}

export function WardTable({ summary, ward, onWard }) {
  const th = 'py-1.5 px-2 font-bold text-right';
  return (
    <Panel title="By ward">
      <div className="overflow-x-auto">
        <table className="w-full text-xs tabular-nums">
          <thead>
            <tr style={{ color: INK3 }}>
              <th className="py-1.5 pr-2 font-bold text-left">Ward</th>
              <th className={th}>School zones: 10+ over</th>
              <th className={th}>Signs</th>
              <th className={th}>Street counts: median 85th</th>
              <th className={th}>Counts</th>
              <th className={th}>Mobile signs: median 85th</th>
              <th className={th}>Signs</th>
            </tr>
          </thead>
          <tbody>
            {summary.wards.map(([n, signs, o10, nStreet, street85, nMobile, mobile85]) => (
              <tr
                key={n}
                onClick={() => onWard(ward === n ? 0 : n)}
                className="cursor-pointer hover:bg-[var(--paper)]"
                style={{ borderTop: `1px solid ${GRID}`, color: INK, fontWeight: ward === n ? 700 : 400 }}
              >
                <td className="py-1.5 pr-2">{n}. {summary.wardNames[n]}</td>
                <td className="py-1.5 px-2 text-right font-bold">{o10 == null ? '—' : pct(o10 / 1000)}</td>
                <td className="py-1.5 px-2 text-right" style={{ color: INK2 }}>{signs}</td>
                <td className="py-1.5 px-2 text-right">{kmh(street85)}</td>
                <td className="py-1.5 px-2 text-right" style={{ color: INK2 }}>{nStreet}</td>
                <td className="py-1.5 px-2 text-right">{kmh(mobile85)}</td>
                <td className="py-1.5 px-2 text-right" style={{ color: INK2 }}>{nMobile}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs mt-2" style={{ color: INK3 }}>
        School zones: last 12 months. Street counts and mobile signs: last 3 years. Click a ward to filter the page.
      </p>
    </Panel>
  );
}
