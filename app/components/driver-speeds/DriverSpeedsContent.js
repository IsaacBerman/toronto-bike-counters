'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AdSlot from '../ad-slot';
import { BETWEEN_AD_SLOT, FOOTER_AD_SLOT } from '../ad-slots';
import SpeedMap from './SpeedMap';
import Detail from './Detail';
import { Panel, Segmented, SchoolTrend, Rankings, CameraTickets, WardTable } from './Sections';
import {
  INK, INK2, INK3, PAPER, RAMP, BAND_LABELS, decodeMap, schoolRecent, todayDay, monthLabel, pct, kmh,
} from './speeds';

const LAYERS = [
  ['street', 'Street speed counts'],
  ['school', 'School zone signs'],
  ['mobile', 'Mobile speed signs'],
  ['camera', 'Former speed cameras'],
];

function Tile({ label, value, sub }) {
  return (
    <div className="dd-panel-ruled p-4">
      <p className="text-xs font-bold mb-1" style={{ color: INK3 }}>{label}</p>
      <p className="dd-title text-3xl sm:text-4xl" style={{ color: INK }}>{value}</p>
      {sub && <p className="text-xs mt-1.5" style={{ color: INK2 }}>{sub}</p>}
    </div>
  );
}

function Swatch({ kind }) {
  if (kind === 'camera') {
    return <span className="inline-block w-2 h-2 mx-0.5" style={{ border: `2px solid ${INK}`, transform: 'rotate(45deg)', background: '#fff' }} />;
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
        if (c.day >= since) out.push({ key: s.key, kind: 'street', lat: s.lat, lon: s.lon, name: s.name, p85: c.p85 });
      }
    }
    if (layers.has('school')) {
      for (const z of data.school) {
        if (!inWard(z) || !z.months.length) continue;
        const end = z.months[z.months.length - 1].m;
        if (period === '3y' && end < lastMonth - 36) continue;
        const r = schoolRecent(z, end);
        if (r?.p85) out.push({ key: z.key, kind: 'school', lat: z.lat, lon: z.lon, name: z.name, p85: r.p85 });
      }
    }
    if (layers.has('mobile')) {
      for (const p of data.mobile) {
        if (!inWard(p)) continue;
        const d = p.deployments[p.deployments.length - 1];
        if (d.install >= since && d.p85 > 0) out.push({ key: p.key, kind: 'mobile', lat: p.lat, lon: p.lon, name: `${p.name}, ${p.from} to ${p.to}`, p85: d.p85 });
      }
    }
    if (layers.has('camera')) {
      for (const c of data.cameras) {
        if (inWard(c)) out.push({ key: c.key, kind: 'camera', lat: c.lat, lon: c.lon, name: c.name });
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

  const latest = summary.schoolMonthly[summary.schoolMonthly.length - 1];
  const [, latestSigns, latestVol, latestO10, latestO20] = latest;
  const thisYear = summary.streetYears[summary.streetYears.length - 1];
  const item = selected ? byKey.get(selected) : null;
  const kindLabel = { street: 'Street count', school: 'School zone sign', mobile: 'Mobile sign', camera: 'Former camera' };

  return (
    <div className="min-h-screen" style={{ background: 'var(--paper)' }}>
      <div className="container mx-auto px-4 max-w-6xl pt-4 pb-12">
        <h1 className="dd-title text-4xl sm:text-5xl mb-4" style={{ color: INK }}>Toronto Driver Speeds</h1>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          <Tile
            label={`School zones, ${monthLabel(latest[0], summary.schoolEpoch)}`}
            value={pct(latestO10 / latestVol)}
            sub={`of drivers 10+ km/h over the limit, at ${latestSigns} signs`}
          />
          <Tile
            label={`School zones, ${monthLabel(latest[0], summary.schoolEpoch)}`}
            value={pct(latestO20 / latestVol)}
            sub="of drivers 20+ km/h over the limit"
          />
          <Tile
            label={`Street speed counts, ${thisYear[0]}`}
            value={kmh(thisYear[2])}
            sub={`median 85th percentile speed, ${thisYear[1]} counts`}
          />
          <Tile
            label="Speed camera tickets"
            value={summary.cameraTotal.toLocaleString()}
            sub={`${monthLabel(0, summary.cameraEpoch)} to ${monthLabel(summary.cameraLastMonth, summary.cameraEpoch)}`}
          />
        </div>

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
              onSelect={select}
            />
          </div>
        </div>

        <AdSlot slot={BETWEEN_AD_SLOT} format="horizontal" inline />

        <div className="flex flex-col gap-6">
          <SchoolTrend summary={summary} />
          {data && (
            <Rankings data={data} ward={ward} wardNames={summary.wardNames} lastMonth={lastMonth} onSelect={select} />
          )}
          <WardTable summary={summary} ward={ward} onWard={setWard} />
          <CameraTickets summary={summary} />
        </div>

        <AdSlot slot={FOOTER_AD_SLOT} inline />

        <Panel title="About the data" className="mt-6">
          <div className="text-xs flex flex-col gap-2" style={{ color: INK2 }}>
            <p>
              <b>85th percentile speed</b> is the speed 85% of drivers were at or under. Traffic engineers use it as the
              typical top speed on a street.
            </p>
            <p>
              <b>Street speed counts</b> are the City&rsquo;s tube counts, usually two or three days at a spot, both
              directions together. The City doesn&rsquo;t publish posted limits for them, so they show speeds, not
              speeding. Counts since 2015.
            </p>
            <p>
              <b>School zone signs</b> are the permanent speed display signs in school and community safety zones. The
              limit is the one the City lists for each sign. They measure weekdays 7 AM to 9 PM all year, and some
              school zone limits only apply at certain times, so the share over the limit can be higher than the share
              breaking the law at that moment. &ldquo;10+ over&rdquo; is from 5 km/h speed bins, so it counts drivers at
              the limit plus 10 or faster.
            </p>
            <p>
              <b>Mobile speed signs</b> are put up for a few weeks at a time on residential streets. The City gives the
              street and cross streets; each is placed between its cross streets on the City&rsquo;s street map. A few
              hundred couldn&rsquo;t be placed and aren&rsquo;t shown.
            </p>
            <p>
              <b>Speed cameras</b> are the City&rsquo;s automated speed enforcement sites and the tickets each one
              issued, through November 2025.
            </p>
            <p style={{ color: INK3 }}>
              Source: City of Toronto Open Data,{' '}
              <a className="dd-link-accent" href={summary.sources.streets.url} target="_blank" rel="noopener noreferrer">speed counts</a>,{' '}
              <a className="dd-link-accent" href={summary.sources.school.url} target="_blank" rel="noopener noreferrer">school zone signs</a>,{' '}
              <a className="dd-link-accent" href={summary.sources.mobile.url} target="_blank" rel="noopener noreferrer">mobile signs</a>,{' '}
              <a className="dd-link-accent" href={summary.sources.cameras.url} target="_blank" rel="noopener noreferrer">speed camera charges</a>.
              Updated {summary.builtAt}.
            </p>
          </div>
        </Panel>
      </div>
    </div>
  );
}
