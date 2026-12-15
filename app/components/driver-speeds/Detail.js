'use client';

import {
  INK, INK2, INK3, GRID, fmtDay, kmh, pct, pctTick, monthLabel, metres,
  STREET_BIN_LABELS, SIGN_BIN_LABELS, streetShareOver, signShareAtOrAbove, schoolRecent, limitText,
} from './speeds';
import { Stat, ShareBars, Histogram, TrendLine } from './charts';
import CameraDetail from './CameraDetail';
import { BAN_DAY, cameraTimes, mentions, signMonth, streetKey } from './cameraData';

function Head({ title }) {
  return (
    <div className="mb-3">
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
        {item.limit && <><br />{limitText(item)}</>}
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
          <ShareBars rows={item.limit
            ? [0, 10, 20].map((o) => [`${item.limit + o} km/h${o ? ` (${o}+ over)` : ' (the limit)'}`, streetShareOver(last.bins, item.limit + o)])
              .filter(([, v]) => v != null)
            : [30, 40, 50, 60].map((s) => [`${s} km/h`, streetShareOver(last.bins, s)])}
          />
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

function SchoolDetail({ item, wardNames, lastMonth, schoolEpoch, cameras }) {
  const recent = schoolRecent(item, lastMonth);
  // Where the line marks the cameras coming out: the nearest camera on this
  // street within 400 m, or the citywide ban if there isn't one.
  const camera = cameras
    .filter((c) => metres(c, item) < 400 && mentions(streetKey(c.name), `${item.name} ${item.address}`))
    .sort((a, b) => metres(a, item) - metres(b, item))[0];
  const removedMonth = camera ? cameraTimes(camera).removedMonth : signMonth(BAN_DAY);
  // The first month on the chart at or after removal, since the line sits on a label.
  const markerMonth = item.months.find((x) => x.m >= removedMonth)?.m;
  const marker = markerMonth != null
    ? { x: monthLabel(markerMonth, schoolEpoch), text: camera ? 'Camera removed' : 'Speed cameras removed' }
    : null;
  const over10 = item.limit + 10;
  return (
    <>
      <Head title={item.name} kind="Speed display sign" ward={item.ward} wardNames={wardNames} />
      <p className="text-xs mb-3" style={{ color: INK2 }}>
        {item.address}{item.dir ? `, ${item.dir}` : ''}{item.end >= 0 ? ` · Removed ${fmtDay(item.end)}` : ''}
        <br />{limitText(item)}
        {item.listedLimit && item.listedLimit !== item.limit ? ` · The sign's record lists ${item.listedLimit} km/h` : ''}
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
            format={pctTick}
            data={item.months.map((x) => ({ label: monthLabel(x.m, schoolEpoch), value: x.o10 / x.vol }))}
            marker={marker}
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
        {item.limit && <><br />{limitText(item)}</>}
      </p>
      <div className="grid grid-cols-2 gap-3">
        <Stat label="85% of drivers at or under" value={kmh(last.p85)} />
        <Stat label="Median speed" value={kmh(last.p50)} />
        <Stat label="95% at or under" value={kmh(last.p95)} />
        <Stat label="Vehicles measured" value={last.vol.toLocaleString()} />
      </div>
      <Sub>Drivers at or above</Sub>
      <ShareBars rows={item.limit
        ? [10, 20].map((o) => [`${item.limit + o} km/h (${o}+ over)`, signShareAtOrAbove(last.bins, item.limit + o)])
        : [40, 50, 60].map((s) => [`${s} km/h`, signShareAtOrAbove(last.bins, s)])}
      />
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
  // Keyed so the distance and source choices reset for each camera.
  return <CameraDetail key={item.key} item={item} {...rest} />;
}
