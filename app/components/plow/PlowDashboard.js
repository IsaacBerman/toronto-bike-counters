'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ResponsiveContainer, BarChart, Bar, LineChart, Line, XAxis, YAxis, Tooltip, Legend, CartesianGrid,
} from 'recharts';
import { cartoTileUrl, CARTO_ATTRIBUTION, CARTO_SUBDOMAINS } from '../../lib/basemapTiles';

const TYPES = ['plow', 'salt', 'sidewalk', 'cycle'];
const TYPE_LABEL = { plow: 'Street plow', salt: 'Salter', sidewalk: 'Sidewalk', cycle: 'Bike lane' };
const TYPE_COLOR = { plow: '#2a78d6', salt: '#e8590c', sidewalk: '#2f9e44', cycle: '#7048e8' };
// Vehicle feed type names -> colours.
const FLEET_COLOR = {
  'street plow': TYPE_COLOR.plow, 'street salter': TYPE_COLOR.salt,
  'sidewalk plow': TYPE_COLOR.sidewalk, cycle: TYPE_COLOR.cycle,
};

// Hours since the last pass, dark (recent) to light (old).
const AGE_BREAKS = [2, 6, 12, 24, 48, Infinity];
const AGE_COLORS = ['#0d366b', '#1c5cab', '#2a78d6', '#5598e7', '#86b6ef', '#c4dbf6'];
const AGE_LABELS = ['< 2 h', '2–6 h', '6–12 h', '12–24 h', '24–48 h', '48 h +'];
const ageColor = (h) => AGE_COLORS[AGE_BREAKS.findIndex((b) => h < b)];

const tz = 'America/Toronto';
const fmtTime = (t) =>
  t ? new Date(t).toLocaleString('en-CA', { timeZone: tz, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '–';
const ago = (t) => {
  if (!t) return '–';
  const m = (Date.now() - new Date(t)) / 60000;
  return m < 90 ? `${Math.round(m)} min ago` : m < 2880 ? `${(m / 60).toFixed(1)} h ago` : `${Math.round(m / 1440)} d ago`;
};
const pct = (a, b) => (b ? Math.round((100 * (a || 0)) / b) : null);

function Section({ title, note, children }) {
  return (
    <section style={{ background: 'var(--panel)', border: '1px solid var(--line)', padding: 16, marginBottom: 16 }}>
      <h2 style={{ fontSize: 17, fontWeight: 700, margin: 0 }}>{title}</h2>
      {note && <p style={{ color: 'var(--ink-2)', fontSize: 13, margin: '4px 0 12px' }}>{note}</p>}
      {children}
    </section>
  );
}

function Stat({ label, value, sub, bad }) {
  return (
    <div style={{ border: '1px solid var(--line)', padding: '8px 12px', minWidth: 140, flex: '1 1 140px' }}>
      <div style={{ fontSize: 12, color: 'var(--ink-2)' }}>{label}</div>
      <div style={{ fontSize: 20, fontWeight: 700, color: bad ? '#c92a2a' : 'var(--ink)' }}>{value}</div>
      {sub && <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>{sub}</div>}
    </div>
  );
}

function TypePicker({ value, onChange }) {
  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
      {TYPES.map((t) => (
        <button
          key={t}
          onClick={() => onChange(t)}
          style={{
            padding: '4px 10px', fontSize: 13, border: `1px solid ${TYPE_COLOR[t]}`,
            background: value === t ? TYPE_COLOR[t] : 'transparent',
            color: value === t ? '#fff' : 'var(--ink)', cursor: 'pointer',
          }}
        >
          {TYPE_LABEL[t]}
        </button>
      ))}
    </div>
  );
}

const th = { textAlign: 'left', padding: '4px 8px', borderBottom: '1px solid var(--line-strong)', whiteSpace: 'nowrap' };
const td = { padding: '3px 8px', borderBottom: '1px solid var(--line)', whiteSpace: 'nowrap' };

export default function PlowDashboard({ data, token }) {
  const { polls, daily, hourly, wards, areas, totals } = data;
  const [wardType, setWardType] = useState('plow');

  const lastPoll = polls[0];
  const lastOk = polls.find((p) => p.ok);
  const hoursSinceOk = lastOk ? (Date.now() - new Date(lastOk.polled_at)) / 3.6e6 : Infinity;
  const errors24h = polls.filter((p) => !p.ok && Date.now() - new Date(p.polled_at) < 864e5).length;

  // Pivot long rows into one object per x value with a key per type.
  const dailyRows = useMemo(() => {
    const m = new Map();
    for (const r of daily) {
      const row = m.get(r.day) || { day: r.day };
      row[r.route_type] = r.km;
      m.set(r.day, row);
    }
    return [...m.values()];
  }, [daily]);

  const hourlyRows = useMemo(() => {
    const m = new Map();
    for (const r of hourly) {
      const k = new Date(r.hour).getTime();
      const row = m.get(k) || { t: k };
      row[r.route_type] = r.passes;
      m.set(k, row);
    }
    // Fill empty hours with zeros so quiet stretches read as zero, not a line across.
    const keys = [...m.keys()].sort((a, b) => a - b);
    if (!keys.length) return [];
    const out = [];
    for (let k = keys[0]; k <= keys[keys.length - 1]; k += 3.6e6) {
      out.push({ t: k, plow: 0, salt: 0, sidewalk: 0, cycle: 0, ...m.get(k) });
    }
    return out;
  }, [hourly]);

  const fleetRows = useMemo(
    () =>
      polls
        .filter((p) => p.fleet)
        .map((p) => {
          const row = { t: new Date(p.polled_at).getTime() };
          for (const [k, v] of Object.entries(p.fleet)) row[k] = v.moving;
          return row;
        })
        .reverse(),
    [polls]
  );
  const fleetTypes = useMemo(() => [...new Set(fleetRows.flatMap((r) => Object.keys(r).filter((k) => k !== 't')))], [fleetRows]);

  const wardRows = useMemo(
    () =>
      wards
        .filter((w) => w.route_type === wardType)
        .map((w) => ({ ...w, p24: pct(w.km_24h, w.known_km), p72: pct(w.km_72h, w.known_km) }))
        .sort((a, b) => (a.p24 ?? -1) - (b.p24 ?? -1)),
    [wards, wardType]
  );
  const areaRows = areas.filter((a) => a.route_type === wardType);

  const tickDay = (t) =>
    new Date(t).toLocaleString('en-CA', { timeZone: tz, month: 'short', day: 'numeric', hour: 'numeric' });

  return (
    <main style={{ maxWidth: 1100, margin: '0 auto', padding: '20px 16px 60px' }}>
      <h1 style={{ fontSize: 26, fontWeight: 800, margin: '0 0 4px' }}>Plow tracking</h1>
      <p style={{ color: 'var(--ink-2)', fontSize: 14, margin: '0 0 16px' }}>
        Private. Hourly polls of the City&apos;s PlowTO feed, which only keeps the last 24 hours.
      </p>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
        <Stat label="Last successful poll" value={ago(lastOk?.polled_at)} sub={fmtTime(lastOk?.polled_at)} bad={hoursSinceOk > 26} />
        <Stat label="Most recent pass" value={ago(totals.last_pass)} sub={fmtTime(totals.last_pass)} />
        <Stat label="Errors, last 24 h" value={errors24h} bad={errors24h > 0} sub={lastPoll && !lastPoll.ok ? lastPoll.error?.slice(0, 60) : null} />
        <Stat label="Passes stored" value={totals.passes.toLocaleString()} sub={`since ${fmtTime(totals.first_pass)}`} />
        <Stat
          label="Segments known"
          value={totals.segments.toLocaleString()}
          sub={`${totals.segments_no_geom} no geometry · ${totals.segments_no_ward} no ward`}
          bad={totals.segments_no_geom > totals.segments * 0.02}
        />
        <Stat label="DB size" value={`${(totals.bytes / 1e6).toFixed(1)} MB`} />
      </div>

      <Section title="Km serviced per day" note="Each pass counts its segment's length, so a road done twice counts twice. Days are Toronto time.">
        <ResponsiveContainer width="100%" height={260}>
          <BarChart data={dailyRows}>
            <CartesianGrid stroke="var(--line)" vertical={false} />
            <XAxis dataKey="day" tick={{ fontSize: 11 }} />
            <YAxis tick={{ fontSize: 11 }} width={44} />
            <Tooltip />
            <Legend />
            {TYPES.map((t) => <Bar key={t} dataKey={t} name={TYPE_LABEL[t]} stackId="a" fill={TYPE_COLOR[t]} />)}
          </BarChart>
        </ResponsiveContainer>
      </Section>

      <Section title="Passes per hour, last 14 days" note="Gaps or a flat line during a storm mean polls were missed or the feed stopped.">
        <ResponsiveContainer width="100%" height={240}>
          <LineChart data={hourlyRows}>
            <CartesianGrid stroke="var(--line)" vertical={false} />
            <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tickFormatter={tickDay} tick={{ fontSize: 11 }} minTickGap={60} />
            <YAxis tick={{ fontSize: 11 }} width={44} />
            <Tooltip labelFormatter={fmtTime} />
            <Legend />
            {TYPES.map((t) => <Line key={t} dataKey={t} name={TYPE_LABEL[t]} stroke={TYPE_COLOR[t]} dot={false} strokeWidth={1.5} />)}
          </LineChart>
        </ResponsiveContainer>
      </Section>

      <Section title="Vehicles moving at poll time" note="From the vehicle feed (speed > 0). Only logged on polls that touched the DB.">
        <ResponsiveContainer width="100%" height={220}>
          <LineChart data={fleetRows}>
            <CartesianGrid stroke="var(--line)" vertical={false} />
            <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tickFormatter={tickDay} tick={{ fontSize: 11 }} minTickGap={60} />
            <YAxis tick={{ fontSize: 11 }} width={44} />
            <Tooltip labelFormatter={fmtTime} />
            <Legend />
            {fleetTypes.map((t) => <Line key={t} dataKey={t} stroke={FLEET_COLOR[t] || '#888'} dot={fleetRows.length < 30} strokeWidth={1.5} />)}
          </LineChart>
        </ResponsiveContainer>
      </Section>

      <Section title="Map" note="Each segment's most recent pass in the window, shaded by how long ago it was.">
        <PlowMap token={token} />
      </Section>

      <Section
        title="Coverage by ward"
        note="Known km = every segment of this type seen so far this winter, so early on it's only what's been serviced. Sorted lowest 24 h share first."
      >
        <TypePicker value={wardType} onChange={setWardType} />
        <div style={{ overflowX: 'auto' }}>
          <table style={{ borderCollapse: 'collapse', fontSize: 13, width: '100%' }}>
            <thead>
              <tr>
                <th style={th}>Ward</th><th style={th}>Known km</th><th style={th}>24 h km</th><th style={th}>24 h %</th>
                <th style={th}>72 h %</th><th style={th}>Median h since pass</th>
              </tr>
            </thead>
            <tbody>
              {wardRows.map((w) => (
                <tr key={w.ward}>
                  <td style={td}>{w.ward}</td>
                  <td style={td}>{w.known_km}</td>
                  <td style={td}>{w.km_24h ?? 0}</td>
                  <td style={td}>
                    <span style={{ display: 'inline-block', width: 60, background: 'var(--line)', marginRight: 6, verticalAlign: 'middle' }}>
                      <span style={{ display: 'block', height: 8, width: `${w.p24 ?? 0}%`, background: TYPE_COLOR[wardType] }} />
                    </span>
                    {w.p24 ?? 0}%
                  </td>
                  <td style={td}>{w.p72 ?? 0}%</td>
                  <td style={td}>{w.median_hours_since?.toFixed(1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <h3 style={{ fontSize: 14, fontWeight: 700, margin: '16px 0 4px' }}>By contract area</h3>
        <table style={{ borderCollapse: 'collapse', fontSize: 13 }}>
          <thead><tr><th style={th}>Area</th><th style={th}>Known km</th><th style={th}>24 h km</th><th style={th}>24 h %</th></tr></thead>
          <tbody>
            {areaRows.map((a) => (
              <tr key={a.area}>
                <td style={td}>{a.area}</td><td style={td}>{a.known_km}</td><td style={td}>{a.km_24h ?? 0}</td>
                <td style={td}>{pct(a.km_24h, a.known_km) ?? 0}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section title="Poll log" note="Quiet hourly polls aren't written (keeps the DB asleep); one heartbeat a day at noon is.">
        <div style={{ overflowX: 'auto', maxHeight: 420 }}>
          <table style={{ borderCollapse: 'collapse', fontSize: 12, width: '100%' }}>
            <thead>
              <tr>
                <th style={th}>Polled</th><th style={th}>Source</th><th style={th}>Result</th><th style={th}>Rows in feed</th>
                <th style={th}>New passes</th><th style={th}>New segs</th><th style={th}>Newest pass</th><th style={th}>ms</th><th style={th}>Error</th>
              </tr>
            </thead>
            <tbody>
              {polls.slice(0, 150).map((p, i) => (
                <tr key={i} style={{ color: p.ok ? 'var(--ink)' : '#c92a2a' }}>
                  <td style={td}>{fmtTime(p.polled_at)}</td><td style={td}>{p.source}</td><td style={td}>{p.kind}</td>
                  <td style={td}>{p.rows_fetched ?? '–'}</td><td style={td}>{p.new_passes ?? '–'}</td><td style={td}>{p.new_segments ?? '–'}</td>
                  <td style={td}>{fmtTime(p.newest_pass)}</td><td style={td}>{p.duration_ms}</td>
                  <td style={{ ...td, whiteSpace: 'normal' }}>{p.error}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </main>
  );
}

function PlowMap({ token }) {
  const elRef = useRef(null);
  const mapRef = useRef(null);
  const layerRef = useRef(null);
  const LRef = useRef(null);
  const [type, setType] = useState('plow');
  const [hours, setHours] = useState(24);
  const [status, setStatus] = useState('loading');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    import('leaflet').then((mod) => {
      import('leaflet/dist/leaflet.css');
      if (cancelled || mapRef.current) return;
      const L = mod.default || mod;
      LRef.current = L;
      const map = L.map(elRef.current, { preferCanvas: true }).setView([43.715, -79.38], 11);
      L.tileLayer(cartoTileUrl('light_all'), {
        attribution: CARTO_ATTRIBUTION, subdomains: CARTO_SUBDOMAINS, maxZoom: 19,
      }).addTo(map);
      fetch('/tts/wards25.geojson')
        .then((r) => r.json())
        .then((g) => {
          L.geoJSON(g, {
            style: { color: '#555', weight: 1, fill: false, dashArray: '3 3' },
            interactive: false,
          }).addTo(map);
        })
        .catch(() => {});
      mapRef.current = map;
      setReady(true);
    });
    return () => {
      cancelled = true;
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    setStatus('loading');
    fetch(`/plow/${token}/segments?type=${type}&hours=${hours}`)
      .then((r) => r.json())
      .then((fc) => {
        if (cancelled) return;
        const L = LRef.current;
        layerRef.current?.remove();
        const now = Date.now();
        layerRef.current = L.geoJSON(fc, {
          style: (f) => ({ color: ageColor((now - new Date(f.properties.t)) / 3.6e6), weight: 2.5, opacity: 0.9 }),
          onEachFeature: (f, l) =>
            l.bindTooltip(
              `Centreline ${f.properties.id}<br>Last pass ${fmtTime(f.properties.t)} (${ago(f.properties.t)})` +
                `<br>${f.properties.n} pass${f.properties.n === 1 ? '' : 'es'} in window · ward ${f.properties.ward ?? '?'} · ${f.properties.area ?? '?'}`
            ),
        }).addTo(mapRef.current);
        setStatus(`${fc.features.length.toLocaleString()} segments`);
      })
      .catch((e) => !cancelled && setStatus(`error: ${e.message}`));
    return () => { cancelled = true; };
  }, [ready, type, hours, token]);

  return (
    <div>
      <TypePicker value={type} onChange={setType} />
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8, fontSize: 13 }}>
        Window:
        {[[24, '24 h'], [72, '3 days'], [168, '7 days'], [720, '30 days'], [24 * 200, 'Winter']].map(([h, l]) => (
          <button
            key={h}
            onClick={() => setHours(h)}
            style={{
              padding: '3px 9px', border: '1px solid var(--ink-2)', cursor: 'pointer',
              background: hours === h ? 'var(--ink)' : 'transparent', color: hours === h ? 'var(--paper)' : 'var(--ink)',
            }}
          >
            {l}
          </button>
        ))}
        <span style={{ color: 'var(--ink-3)', marginLeft: 8 }}>{status}</span>
      </div>
      <div ref={elRef} style={{ height: 560, width: '100%', border: '1px solid var(--line)' }} />
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 12, marginTop: 6 }}>
        {AGE_LABELS.map((l, i) => (
          <span key={l} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span style={{ width: 18, height: 4, background: AGE_COLORS[i], display: 'inline-block' }} />
            {l}
          </span>
        ))}
      </div>
    </div>
  );
}
