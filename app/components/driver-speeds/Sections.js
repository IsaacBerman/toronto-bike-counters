'use client';

import { useMemo, useState } from 'react';
import {
  ResponsiveContainer, LineChart, Line, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine,
} from 'recharts';
import {
  INK, INK2, INK3, GRID, BLUE, RAMP, pct, pctTick, kmh, fmtDay, monthLabel, schoolRecent, todayDay, streetShareOver,
} from './speeds';
import { tooltipBox } from './charts';
import { useSort, SortHeader } from './SortTable';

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
    <Panel title="Speed display signs, citywide: drivers over the limit by month">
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

const LEFT = 'py-1.5 pr-2';
const RIGHT = 'py-1.5 px-2 text-right';

const SCHOOL_COLS = [
  { key: 'name', label: 'Sign', text: true, left: true, value: (x) => x.s.name },
  { key: 'ward', label: 'Ward', value: (x) => x.s.ward || null },
  { key: 'limit', label: 'Limit', value: (x) => x.s.limit },
  { key: 'o10', label: '10+ over', value: (x) => x.r.o10 },
  { key: 'o20', label: '20+ over', value: (x) => x.r.o20 },
  { key: 'p85', label: '85th pct.', value: (x) => x.r.p85 },
];
const STREET_COLS = [
  { key: 'name', label: 'Street', text: true, left: true, value: (x) => x.s.name },
  { key: 'ward', label: 'Ward', value: (x) => x.s.ward || null },
  { key: 'limit', label: 'Limit', value: (x) => x.s.limit },
  { key: 'o10', label: '10+ over', value: (x) => x.o10 },
  { key: 'day', label: 'Counted', value: (x) => x.c.day },
  { key: 'avg', label: 'Average', value: (x) => x.c.avg },
  { key: 'p85', label: '85th pct.', value: (x) => x.c.p85 },
];

export function Rankings({ data, ward, wardNames, lastMonth, onSelect }) {
  const [tab, setTab] = useState('school');
  const [all, setAll] = useState(false);

  const schoolRows = useMemo(() => data.school
    .filter((s) => !ward || s.ward === ward)
    .map((s) => ({ s, r: schoolRecent(s, lastMonth) }))
    .filter((x) => x.r && x.r.vol >= 5000), [data, ward, lastMonth]);

  const since = todayDay() - 3 * 365;
  const streetRows = useMemo(() => data.streets
    .filter((s) => !ward || s.ward === ward)
    .map((s) => {
      const c = s.counts[s.counts.length - 1];
      return { s, c, o10: s.limit && c.bins ? streetShareOver(c.bins, s.limit + 10) : null };
    })
    .filter((x) => x.c.day >= since), [data, ward, since]);

  const school = useSort(schoolRows, SCHOOL_COLS, 'o10');
  const street = useSort(streetRows, STREET_COLS, 'p85');
  const { sorted: rows, sort, onSort } = tab === 'school' ? school : street;
  const shown = all ? rows : rows.slice(0, SHOW);
  return (
    <Panel
      title={`${tab === 'school' ? 'Speed display signs' : 'Street speed counts'}${ward ? `, Ward ${ward} ${wardNames[ward]}` : ''}`}
      controls={<Segmented value={tab} onChange={(v) => { setTab(v); setAll(false); }} options={[['school', 'Speed display signs'], ['streets', 'Street counts']]} />}
    >
      <p className="text-xs mb-2" style={{ color: INK3 }}>
        {tab === 'school'
          ? 'Last 12 months, signs that measured at least 5,000 vehicles.'
          : 'Latest count at each spot from the last 3 years.'}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-xs tabular-nums">
          <thead>
            <SortHeader columns={tab === 'school' ? SCHOOL_COLS : STREET_COLS} sort={sort} onSort={onSort} color={INK3} />
          </thead>
          <tbody>
            {shown.map((x) => (
              <tr
                key={x.s.key}
                onClick={() => onSelect(x.s.key, true)}
                className="cursor-pointer hover:bg-[var(--paper)]"
                style={{ borderTop: `1px solid ${GRID}`, color: INK }}
              >
                <td className={LEFT}>{x.s.name}</td>
                <td className={RIGHT} style={{ color: INK2 }}>{x.s.ward || ''}</td>
                {tab === 'school' ? (
                  <>
                    <td className={RIGHT} style={{ color: INK2 }}>{x.s.limit}</td>
                    <td className={`${RIGHT} font-bold`}>{pct(x.r.o10)}</td>
                    <td className={RIGHT}>{pct(x.r.o20)}</td>
                    <td className={RIGHT}>{kmh(x.r.p85)}</td>
                  </>
                ) : (
                  <>
                    <td className={RIGHT} style={{ color: x.s.limitDefault ? INK3 : INK2 }} title={x.s.limitDefault ? 'Ontario default; not in the City by-law' : undefined}>
                      {x.s.limit ?? '—'}
                    </td>
                    <td className={RIGHT}>{x.o10 == null ? '—' : pct(x.o10)}</td>
                    <td className={`${RIGHT} whitespace-nowrap`} style={{ color: INK2 }}>{fmtDay(x.c.day, { year: 'numeric', month: 'short' })}</td>
                    <td className={RIGHT}>{kmh(x.c.avg)}</td>
                    <td className={`${RIGHT} font-bold`}>{kmh(x.c.p85)}</td>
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
  const [cumulative, setCumulative] = useState(false);
  let running = 0;
  const data = summary.cameraMonthly
    .slice(0, summary.cameraLastMonth + 1)
    .map((v, m) => {
      running += v;
      return { label: monthLabel(m, summary.cameraEpoch), value: cumulative ? running : v };
    });
  return (
    <Panel
      title="Speed camera tickets"
      controls={<Segmented value={cumulative ? 'total' : 'month'} onChange={(v) => setCumulative(v === 'total')} options={[['month', 'By month'], ['total', 'Cumulative']]} />}
    >
      <ResponsiveContainer width="100%" height={240}>
        <BarChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: 12 }} barCategoryGap={1}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: 11, fill: INK3 }} tickLine={false} axisLine={{ stroke: GRID }} minTickGap={40} />
          <YAxis
            tick={{ fontSize: 11, fill: INK3 }} tickLine={false} axisLine={false} width={48}
            tickFormatter={(v) => (v >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : `${Math.round(v / 1000)}k`)}
            label={{ value: 'Tickets', angle: -90, position: 'left', offset: 0, style: { fontSize: 11, fill: INK3, textAnchor: 'middle' } }}
          />
          <Tooltip
            cursor={{ fill: 'rgba(0,0,0,0.04)' }}
            content={({ active, payload }) => (active && payload?.length ? (
              <div style={tooltipBox}><b>{payload[0].payload.label}</b>: {payload[0].value.toLocaleString()} tickets{cumulative ? ' so far' : ''}</div>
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

const WARD_COLS = [
  { key: 'n', label: 'Ward', left: true, value: (w) => w[0] },
  { key: 'o10', label: 'Speed display signs: 10+ over', value: (w) => w[2] },
  { key: 'signs', label: 'Signs', value: (w) => w[1] },
  { key: 'street85', label: 'Street counts: median 85th', value: (w) => w[4] },
  { key: 'nStreet', label: 'Counts', value: (w) => w[3] },
  { key: 'mobile85', label: 'Mobile signs: median 85th', value: (w) => w[6] },
  { key: 'nMobile', label: 'Signs', value: (w) => w[5] },
];

export function WardTable({ summary, ward, onWard }) {
  const { sorted, sort, onSort } = useSort(summary.wards, WARD_COLS, 'n', 'asc');
  return (
    <Panel title="By ward">
      <div className="overflow-x-auto">
        <table className="w-full text-xs tabular-nums">
          <thead>
            <SortHeader columns={WARD_COLS} sort={sort} onSort={onSort} color={INK3} />
          </thead>
          <tbody>
            {sorted.map(([n, signs, o10, nStreet, street85, nMobile, mobile85]) => (
              <tr
                key={n}
                onClick={() => onWard(ward === n ? 0 : n)}
                className="cursor-pointer hover:bg-[var(--paper)]"
                style={{ borderTop: `1px solid ${GRID}`, color: INK, fontWeight: ward === n ? 700 : 400 }}
              >
                <td className={LEFT}>{n}. {summary.wardNames[n]}</td>
                <td className={`${RIGHT} font-bold`}>{o10 == null ? '—' : pct(o10 / 1000)}</td>
                <td className={RIGHT} style={{ color: INK2 }}>{signs}</td>
                <td className={RIGHT}>{kmh(street85)}</td>
                <td className={RIGHT} style={{ color: INK2 }}>{nStreet}</td>
                <td className={RIGHT}>{kmh(mobile85)}</td>
                <td className={RIGHT} style={{ color: INK2 }}>{nMobile}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs mt-2" style={{ color: INK3 }}>
        Speed display signs: last 12 months. Street counts and mobile signs: last 3 years. Click a ward to filter the page.
      </p>
    </Panel>
  );
}
