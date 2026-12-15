'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AdSlot from '../ad-slot';
import { BETWEEN_AD_SLOT, FOOTER_AD_SLOT } from '../ad-slots';
import SpeedMap from './SpeedMap';
import CameraTable from './CameraTable';
import CameraComparison from './CameraComparison';
import Detail from './Detail';
import { Segmented, SchoolTrend, Rankings, CameraTickets, WardTable } from './Sections';
import {
  INK, INK2, INK3, PAPER, RAMP, BAND_LABELS, decodeMap, schoolRecent, todayDay,
} from './speeds';

const LAYERS = [
  ['street', 'Street speed counts'],
  ['school', 'Speed display signs'],
  ['mobile', 'Mobile speed signs'],
  ['camera', 'Speed cameras'],
];

function Swatch({ kind }) {
  if (kind === 'camera') {
    return <span className="inline-block w-2.5 h-2.5 mx-0.5" style={{ background: INK, outline: '1.5px solid #fff', transform: 'rotate(45deg)' }} />;
  }
  const size = { street: 9, school: 11, mobile: 7 }[kind];
  return (
    <span
      className="inline-block rounded-full"
      style={{ width: size, height: size, background: RAMP[2], border: kind === 'school' ? `1.5px solid ${INK}` : '1px solid #fff' }}
    />
  );
}

// `summary` is read on the server (app/driver-speeds/page.js); the map's
// locations load here.
export default function DriverSpeedsContent({ summary }) {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const [ward, setWard] = useState(0);
  const [period, setPeriod] = useState('3y');
  const [layers, setLayers] = useState(() => new Set(['street', 'school', 'camera']));
  const [selected, setSelected] = useState(null);
  const [focus, setFocus] = useState(null);
  const [query, setQuery] = useState('');
  const mapSection = useRef(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/speeding/map.json')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((raw) => { if (!cancelled) setData(decodeMap(raw)); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, []);

  const lastMonth = summary.schoolLastMonth;
  // Citywide speed display sign share 10+ over, for the camera panel's background line.
  const citywide = useMemo(() => summary.schoolMonthly
    .filter(([, signs]) => signs >= 50)
    .map(([m, , vol, o10]) => ({ m, share: o10 / vol })), [summary]);
  const byKey = useMemo(() => {
    const m = new Map();
    if (data) for (const list of Object.values(data)) for (const x of list) m.set(x.key, x);
    return m;
  }, [data]);

  // What each point shows on the map, after the ward and period filters.
  const points = useMemo(() => {
    if (!data) return [];
    const since = period === '3y' ? todayDay() - 3 * 365 : -Infinity;
    const out = [];
    const inWard = (x) => !ward || x.ward === ward;
    if (layers.has('street')) {
      for (const s of data.streets) {
        if (!inWard(s)) continue;
        const c = s.counts[s.counts.length - 1];
        if (c.day >= since) out.push({ key: s.key, kind: 'street', lat: s.lat, lon: s.lon, name: s.name, p85: c.p85, limit: s.limit });
      }
    }
    if (layers.has('school')) {
      for (const z of data.school) {
        if (!inWard(z) || !z.months.length) continue;
        const end = z.months[z.months.length - 1].m;
        if (period === '3y' && end < lastMonth - 36) continue;
        const r = schoolRecent(z, end);
        if (r?.p85) out.push({ key: z.key, kind: 'school', lat: z.lat, lon: z.lon, name: z.name, p85: r.p85, limit: z.limit });
      }
    }
    if (layers.has('mobile')) {
      for (const p of data.mobile) {
        if (!inWard(p)) continue;
        const d = p.deployments[p.deployments.length - 1];
        if (d.install >= since && d.p85 > 0) out.push({ key: p.key, kind: 'mobile', lat: p.lat, lon: p.lon, name: `${p.name}, ${p.from} to ${p.to}`, p85: d.p85, limit: p.limit });
      }
    }
    if (layers.has('camera')) {
      for (const c of data.cameras) {
        if (inWard(c)) out.push({ key: c.key, kind: 'camera', lat: c.lat, lon: c.lon, name: c.name, limit: c.limit });
      }
    }
    return out;
  }, [data, ward, period, layers, lastMonth]);

  // Frame the ward when one is picked; the whole city when it's cleared.
  const fitTo = useMemo(() => {
    if (!data) return null;
    if (!ward) return [];
    return [...data.streets, ...data.school].filter((x) => x.ward === ward);
  }, [data, ward]);

  const select = useCallback((key, scroll = false) => {
    setSelected(key);
    const item = byKey.get(key);
    if (item) setFocus({ lat: item.lat, lon: item.lon });
    if (scroll) mapSection.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [byKey]);
  // The map keeps its click handlers between renders, so it gets a stable
  // function that only changes when the data does.
  const selectFromMap = useCallback((key) => setSelected(key), []);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!data || q.length < 2) return [];
    const out = [];
    for (const list of [data.streets, data.school, data.mobile, data.cameras]) {
      for (const x of list) {
        const text = [x.name, x.address, x.from, x.to].filter(Boolean).join(' ').toLowerCase();
        if (text.includes(q)) out.push(x);
        if (out.length >= 40) break;
      }
    }
    return out.slice(0, 12);
  }, [data, query]);

  const toggleLayer = (k) => setLayers((prev) => {
    const next = new Set(prev);
    if (next.has(k)) next.delete(k); else next.add(k);
    return next;
  });

  const item = selected ? byKey.get(selected) : null;
  const kindLabel = { street: 'Street count', school: 'Speed display sign', mobile: 'Mobile sign', camera: 'Former camera' };

  return (
    <div className="min-h-screen" style={{ background: 'var(--paper)' }}>
      <div className="container mx-auto px-4 max-w-6xl pt-4 pb-12">
        <h1 className="dd-title text-4xl sm:text-5xl mb-6" style={{ color: INK }}>Toronto Driver Speeds</h1>
        <h2 className="dd-title text-3xl sm:text-4xl mb-3" style={{ color: INK }}>Speeds on your street</h2>

        <div
          ref={mapSection}
          className="sm:sticky top-0 z-[500] -mx-4 px-4 py-3 mb-4 flex flex-col gap-2 scroll-mt-0"
          style={{ background: PAPER, borderBottom: '1px solid var(--line)' }}
        >
          <div className="flex flex-wrap items-center gap-2">
            <select className="dd-select dd-select-chevron" value={ward} onChange={(e) => setWard(Number(e.target.value))} aria-label="Ward">
              <option value={0}>All wards</option>
              {Object.entries(summary.wardNames).map(([n, name]) => <option key={n} value={n}>{n}. {name}</option>)}
            </select>
            <Segmented value={period} onChange={setPeriod} options={[['3y', 'Last 3 years'], ['all', 'Since 2015']]} />
            <div className="relative flex-1 min-w-[12rem]">
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search a street"
                aria-label="Search a street"
                className="dd-input w-full"
              />
              {results.length > 0 && (
                <div className="dd-panel absolute left-0 right-0 top-full mt-1 z-[600] max-h-72 overflow-y-auto" style={{ background: '#fff' }}>
                  {results.map((x) => (
                    <button
                      key={x.key}
                      type="button"
                      onClick={() => { select(x.key); setQuery(''); }}
                      className="w-full text-left px-3 py-1.5 text-xs cursor-pointer hover:bg-[var(--paper)]"
                      style={{ color: INK }}
                    >
                      {x.kind === 'mobile' ? `${x.name}, ${x.from} to ${x.to}` : x.name}
                      <span className="ml-2" style={{ color: INK3 }}>{kindLabel[x.kind]}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {LAYERS.map(([k, label]) => (
              <button key={k} type="button" className="dd-key" aria-pressed={layers.has(k)} onClick={() => toggleLayer(k)}>
                <Swatch kind={k} />{label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid lg:grid-cols-[1fr_360px] gap-4 mb-2">
          <div>
            {failed ? (
              <p className="text-sm py-20 text-center" style={{ color: INK2 }}>The map data didn&rsquo;t load. Try reloading the page.</p>
            ) : (
              <SpeedMap points={points} selected={selected} onSelect={selectFromMap} focus={focus} fitTo={fitTo} />
            )}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-2 text-xs" style={{ color: INK2 }}>
              <span className="font-bold" style={{ color: INK3 }}>85th percentile speed, km/h</span>
              {BAND_LABELS.map((l, i) => (
                <span key={l} className="inline-flex items-center gap-1">
                  <span className="inline-block w-2.5 h-2.5 rounded-full" style={{ background: RAMP[i] }} />{l}
                </span>
              ))}
              {!data && !failed && <span style={{ color: INK3 }}>Loading map…</span>}
            </div>
          </div>
          <div className="dd-panel-ruled p-4 lg:max-h-[560px] lg:overflow-y-auto">
            <Detail
              item={item}
              wardNames={summary.wardNames}
              lastMonth={lastMonth}
              schoolEpoch={summary.schoolEpoch}
              cameraEpoch={summary.cameraEpoch}
              streets={data?.streets || []}
              mobile={data?.mobile || []}
              school={data?.school || []}
              cameras={data?.cameras || []}
              citywide={citywide}
              onSelect={select}
            />
          </div>
        </div>

        <div className="flex flex-col gap-6 mt-6">
          {data && (
            <Rankings data={data} ward={ward} wardNames={summary.wardNames} lastMonth={lastMonth} onSelect={select} />
          )}
          <WardTable summary={summary} ward={ward} onWard={setWard} />
        </div>

        <h2 className="dd-title text-3xl sm:text-4xl mt-14 mb-4" style={{ color: INK }}>After the speed cameras</h2>
        <div className="flex flex-col gap-6">
          {data && <CameraComparison data={data} epoch={summary.schoolEpoch} />}
          <SchoolTrend summary={summary} />
          <AdSlot slot={BETWEEN_AD_SLOT} format="horizontal" inline />
          {data && <CameraTable data={data} ward={ward} wardNames={summary.wardNames} onSelect={select} />}
          <CameraTickets summary={summary} />
        </div>

        <AdSlot slot={FOOTER_AD_SLOT} inline />

        <p className="text-xs mt-6" style={{ color: INK3 }}>
          Sources: City of Toronto Open Data,{' '}
          <a className="dd-link-accent" href={summary.sources.streets.url} target="_blank" rel="noopener noreferrer">speed counts</a>,{' '}
          <a className="dd-link-accent" href={summary.sources.school.url} target="_blank" rel="noopener noreferrer">speed display signs</a>,{' '}
          <a className="dd-link-accent" href={summary.sources.mobile.url} target="_blank" rel="noopener noreferrer">mobile signs</a>,{' '}
          <a className="dd-link-accent" href={summary.sources.cameras.url} target="_blank" rel="noopener noreferrer">speed camera charges</a>,{' '}
          <a className="dd-link-accent" href={summary.sources.limits.url} target="_blank" rel="noopener noreferrer">speed limit by-law schedules</a>.
          {' '}Updated {summary.builtAt}.
        </p>
      </div>
    </div>
  );
}
