'use client';

import {
  INK, INK2, INK3, GRID, BLUE, fmtDay, kmh, pct, monthLabel, metres,
  STREET_BIN_LABELS, SIGN_BIN_LABELS, streetShareOver, signShareAtOrAbove, schoolRecent,
} from './speeds';
import { Stat, ShareBars, Histogram, TrendLine } from './charts';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts';
import { tooltipBox } from './charts';

function Head({ title, kind, ward, wardNames }) {
  return (
    <div className="mb-3">
      <p className="text-xs font-bold" style={{ color: INK3 }}>
        {kind}{ward ? ` · Ward ${ward} ${wardNames[ward] || ''}` : ''}
      </p>
      <h3 className="font-bold text-lg leading-snug" style={{ color: INK }}>{title}</h3>
    </div>
  );
}

const Sub = ({ children }) => <p className="text-xs font-bold mt-4 mb-1.5" style={{ color: INK3 }}>{children}</p>;

function StreetDetail({ item, wardNames }) {
  const last = item.counts[item.counts.length - 1];
  const days = Math.max(1, Math.round(last.hours / 24));
  return (
    <>
      <Head title={item.name} kind="Street speed count" ward={item.ward} wardNames={wardNames} />
      <p className="text-xs mb-3" style={{ color: INK2 }}>
        Latest count {fmtDay(last.day)}, {days} {days === 1 ? 'day' : 'days'}, both directions
      </p>
      <div className="grid grid-cols-2 gap-3">
        <Stat label="85% of drivers at or under" value={kmh(last.p85)} />
        <Stat label="Average speed" value={kmh(last.avg)} />
        <Stat label="95% at or under" value={kmh(last.p95)} />
        <Stat label="Vehicles a day" value={last.vol ? last.vol.toLocaleString() : '—'} />
      </div>
      {last.bins && (
        <>
          <Sub>Drivers over</Sub>
          <ShareBars rows={[30, 40, 50, 60].map((s) => [`${s} km/h`, streetShareOver(last.bins, s)])} />
          <Sub>Speeds, km/h</Sub>
          <Histogram bins={last.bins} labels={STREET_BIN_LABELS} />
        </>
      )}
      {item.counts.length > 1 && (
        <>
          <Sub>Every count here, 85th percentile speed</Sub>
          <TrendLine
            name="85th percentile"
            format={(v) => `${Math.round(v)}`}
            data={item.counts.map((c) => ({ label: fmtDay(c.day, { year: 'numeric', month: 'short' }), value: c.p85 }))}
          />
        </>
      )}
    </>
  );
}

function SchoolDetail({ item, wardNames, lastMonth, schoolEpoch }) {
  const recent = schoolRecent(item, lastMonth);
  const over10 = item.limit + 10;
  return (
    <>
      <Head title={item.name} kind="School zone speed sign" ward={item.ward} wardNames={wardNames} />
      <p className="text-xs mb-3" style={{ color: INK2 }}>
        {item.address}{item.dir ? `, ${item.dir}` : ''} · Limit listed for this sign: <b>{item.limit} km/h</b>
        {item.end >= 0 ? ` · Removed ${fmtDay(item.end)}` : ''}
      </p>
      {recent ? (
        <>
          <p className="text-xs font-bold mb-2" style={{ color: INK3 }}>Last 12 months of data</p>
          <div className="grid grid-cols-2 gap-3">
            <Stat label={`${item.limit + 10}+ km/h (10+ over)`} value={pct(recent.o10)} />
            <Stat label={`${item.limit + 20}+ km/h (20+ over)`} value={pct(recent.o20)} />
            <Stat label="85% of drivers at or under" value={kmh(recent.p85)} />
            <Stat label="Vehicles measured" value={recent.vol.toLocaleString()} />
          </div>
        </>
      ) : (
        <p className="text-sm" style={{ color: INK2 }}>No data in the last 12 months.</p>
      )}
      <Sub>Speeds, km/h, latest 12 months the sign reported</Sub>
      <Histogram bins={item.bins} labels={SIGN_BIN_LABELS} highlightFrom={over10 / 5} />
      <p className="text-xs" style={{ color: INK3 }}>Coloured: {over10} km/h or faster</p>
      {item.months.length > 1 && (
        <>
          <Sub>Drivers 10+ km/h over, by month</Sub>
          <TrendLine
            name="10+ over"
            format={(v) => `${Math.round(v * 100)}%`}
            data={item.months.map((x) => ({ label: monthLabel(x.m, schoolEpoch), value: x.o10 / x.vol }))}
          />
        </>
      )}
    </>
  );
}

function MobileDetail({ item, wardNames }) {
  const deps = item.deployments;
  const last = deps[deps.length - 1];
  return (
    <>
      <Head title={`${item.name}, ${item.from} to ${item.to}`} kind="Mobile speed sign" ward={item.ward} wardNames={wardNames} />
      <p className="text-xs mb-3" style={{ color: INK2 }}>
        Latest: {fmtDay(last.install)}{last.removal >= 0 ? ` to ${fmtDay(last.removal)}` : ', still up'}
        {last.dir ? `, ${last.dir}` : ''}. {last.days} days of data.
        {item.precision === 1 && ' Shown at one cross street; the exact spot is approximate.'}
      </p>
      <div className="grid grid-cols-2 gap-3">
        <Stat label="85% of drivers at or under" value={kmh(last.p85)} />
        <Stat label="Median speed" value={kmh(last.p50)} />
        <Stat label="95% at or under" value={kmh(last.p95)} />
        <Stat label="Vehicles measured" value={last.vol.toLocaleString()} />
      </div>
      <Sub>Drivers at or above</Sub>
      <ShareBars rows={[40, 50, 60].map((s) => [`${s} km/h`, signShareAtOrAbove(last.bins, s)])} />
      <Sub>Speeds, km/h</Sub>
      <Histogram bins={last.bins} labels={SIGN_BIN_LABELS} />
      {deps.length > 1 && (
        <>
          <Sub>Every time a sign was put up here</Sub>
          <table className="w-full text-xs tabular-nums" style={{ color: INK2 }}>
            <tbody>
              {[...deps].reverse().map((d) => (
                <tr key={`${d.install}-${d.dir}`} style={{ borderTop: `1px solid ${GRID}` }}>
                  <td className="py-1">{fmtDay(d.install)}</td>
                  <td className="py-1">{d.dir}</td>
                  <td className="py-1 text-right font-semibold" style={{ color: INK }}>85%: {kmh(d.p85)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}

function CameraDetail({ item, wardNames, cameraEpoch, streets, onSelect }) {
  const data = item.tickets.map((v, i) => ({ label: monthLabel(item.first + i, cameraEpoch), value: v }));
  const nearby = streets
    .filter((s) => metres(s, item) < 250)
    .sort((a, b) => metres(a, item) - metres(b, item))
    .slice(0, 6);
  return (
    <>
      <Head title={item.name} kind="Former speed camera site" ward={item.ward} wardNames={wardNames} />
      <p className="text-xs mb-3" style={{ color: INK2 }}>
        Camera here {item.placements.map(([a, b]) => `${fmtDay(a)} to ${b >= 0 ? fmtDay(b) : 'removal'}`).join('; ')}
      </p>
      <Stat label="Tickets issued here" value={item.total.toLocaleString()} />
      {data.length > 0 && (
        <>
          <Sub>Tickets by month</Sub>
          <ResponsiveContainer width="100%" height={150}>
            <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: -18 }} barCategoryGap={1}>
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
      )}
      {nearby.length > 0 && (
        <>
          <Sub>Street speed counts within 250 m</Sub>
          <div className="flex flex-col">
            {nearby.map((s) => {
              const c = s.counts[s.counts.length - 1];
              return (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => onSelect(s.key)}
                  className="text-left text-xs py-1 cursor-pointer hover:underline"
                  style={{ color: INK2, borderTop: `1px solid ${GRID}` }}
                >
                  {s.name} · {s.counts.length} {s.counts.length === 1 ? 'count' : 'counts'}, latest {fmtDay(c.day)}: 85% at or under {kmh(c.p85)}
                </button>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}

export default function Detail({ item, ...rest }) {
  if (!item) {
    return (
      <p className="text-sm" style={{ color: INK2 }}>
        Click a point on the map, or search for a street, to see its speeds.
      </p>
    );
  }
  if (item.kind === 'street') return <StreetDetail item={item} {...rest} />;
  if (item.kind === 'school') return <SchoolDetail item={item} {...rest} />;
  if (item.kind === 'mobile') return <MobileDetail item={item} {...rest} />;
  return <CameraDetail item={item} {...rest} />;
}
