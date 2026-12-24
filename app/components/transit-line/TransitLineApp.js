'use client';

import { useEffect, useMemo, useState, useRef } from 'react';
import LineMap from './LineMap';
import ShareButton from './ShareButton';
import CityMap from '../downtown-definer/CityMap';
import CityPicker from '../city-picker/CityPicker';
import SisterToolLinks from '../city-tools/SisterToolLinks';
import AdSlot from '../ad-slot';
import { CITY_PICKER_AD_SLOT } from '../ad-slots';
import CompactToggle from '../CompactToggle';
import { displayCityName, resolveCitySlug } from '../../lib/cities-client';
import { decodeLine, encodeLine, MAX_STATIONS } from '../../lib/transit-line/lines';
import { STATION_RADIUS_M } from '../../lib/transit-line/lineHeat';
import { lineWordFor, lineTitle, lineWordInSentence, GENERIC_TITLE_WORD } from '../../lib/transit-line/term';
import { colorForIntensity, opacityForIntensity, NO_DATA_COLOR } from '../../lib/downtown-definer/heatmapGrid';
import { expandZoneLayout, zoneIdAt } from '../../lib/where-would-you-live/zoneGrid';

// Mirrors identity.js — duplicated as literals so this client component never
// imports the server-only identity module.
const IDENTITY_COOKIE = 'dd_identity';
const SUBMITTED_CITIES_COOKIE = 'tl_submitted';

function readCookie(name) {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]+)`));
  return match ? decodeURIComponent(match[1]) : null;
}

// Whether this browser drew a line for the city, per the cookie. When false the
// status call is skipped entirely: no function invocation, no DB wake.
function hasSubmittedCity(slug) {
  return (readCookie(SUBMITTED_CITIES_COOKIE) || '').split('|').includes(slug);
}

// This browser's own copy of the line it submitted ([[lng, lat], ...]), so
// repeat visits go straight to the results without a status call. The status
// endpoint is the fallback for when localStorage was cleared.
const STORED_PREFIX = 'tl_line:';

function readStoredLine(slug) {
  try {
    const line = JSON.parse(localStorage.getItem(STORED_PREFIX + slug) || 'null');
    return Array.isArray(line) && line.length >= 2 ? line : null;
  } catch {
    return null;
  }
}

function storeLine(slug, line) {
  try {
    localStorage.setItem(STORED_PREFIX + slug, JSON.stringify(line));
  } catch {
    // Best-effort: the status endpoint remains the fallback.
  }
}

function clearAllStored() {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(STORED_PREFIX)) localStorage.removeItem(key);
    }
  } catch {}
}

const stationsToLngLat = (stations) => stations.map(([lat, lng]) => [lng, lat]);

const FILTERS = [
  { key: 'all', label: 'Everyone', short: 'All' },
  { key: 'resident', label: 'Live in the city', short: 'In city' },
  { key: 'outside', label: 'Live outside it', short: 'Outside' },
];

export default function TransitLineApp({ initialCitySlug, initialTerm }) {
  const [phase, setPhase] = useState('picking-city');
  const [cityLoading, setCityLoading] = useState(false);
  const [cityError, setCityError] = useState(null);
  const [selectedCity, setSelectedCity] = useState(null);

  const [stations, setStations] = useState([]); // [lat, lng], in order
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState(null);
  const [viewingResults, setViewingResults] = useState(false);

  const [zoneLayout, setZoneLayout] = useState(null);
  const [myZone, setMyZone] = useState(null);

  const [results, setResults] = useState(null);
  const [filter, setFilter] = useState('all');
  const [selectedZones, setSelectedZones] = useState([]);
  const [zonePaintMode, setZonePaintMode] = useState(false);
  const [showMine, setShowMine] = useState(true);
  const [heatView, setHeatView] = useState('lines'); // 'lines' | 'stations'
  const [devIdentity, setDevIdentity] = useState(null);

  useEffect(() => {
    setDevIdentity(readCookie(IDENTITY_COOKIE));
  }, [phase]);

  useEffect(() => {
    if (initialCitySlug) loadCityBySlug(initialCitySlug);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialCitySlug]);

  // The zone squares for the "where do you live?" step. A week-cached response
  // shared with "Where would you live?" (same boundary, same squares), fetched
  // while the visitor is still drawing so the step opens ready.
  useEffect(() => {
    if ((phase !== 'drawing' && phase !== 'home') || zoneLayout || !selectedCity) return undefined;
    let cancelled = false;
    fetch(`/api/where-would-you-live/zones?city=${selectedCity.slug}&v=2`)
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled) setZoneLayout(d.zoneLayout || null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [phase, zoneLayout, selectedCity]);

  // Backspace removes the last station.
  useEffect(() => {
    if (phase !== 'drawing') return undefined;
    function handleKeyDown(e) {
      if (e.key === 'Backspace' && document.activeElement?.tagName !== 'INPUT') {
        setStations((s) => s.slice(0, -1));
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [phase]);

// The address follows the visitor: a move to another city or neighbourhood is
// a new history entry (so the back button returns to the exact page before),
// a correction of the current one replaces it, and nothing changes when it's
// already right. While the back button is being followed, nothing is pushed.
  const poppingRef = useRef(false);
  function updateUrl(slug) {
    if (typeof window === 'undefined') return;
    const path = slug ? `/next-subway-line/${slug}` : '/next-subway-line';
    if (path === window.location.pathname) return;
    if (poppingRef.current) window.history.replaceState(window.history.state, '', path);
    else window.history.pushState(window.history.state, '', path);
  }

  // Back and forward: show whatever city the address now names.
  const onPopRef = useRef(null);
  onPopRef.current = async () => {
    const slug = window.location.pathname.slice('/next-subway-line'.length).split('/').filter(Boolean)[0] || null;
    poppingRef.current = true;
    try {
      if (!slug) {
        if (selectedCity) resetToCityPicker();
      } else if (slug !== selectedCity?.slug) {
        await loadCityBySlug(slug);
      }
    } finally {
      poppingRef.current = false;
    }
  };
  useEffect(() => {
    const onPop = () => onPopRef.current?.();
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Transit is a metro question: where "Where would you live?" has set a wider
  // boundary for a city stored as its small core (Melbourne), use it here too.
  async function resolveWideCity(city) {
    try {
      const data = await fetch(`/api/where-would-you-live/boundary?city=${city.slug}&v=2`).then((r) => r.json());
      if (data?.override && data.boundary && data.bbox) {
        return { ...city, boundary: data.boundary, bbox: data.bbox };
      }
    } catch {
      // The standard boundary still works.
    }
    return city;
  }

  async function enterCity(rawCity) {
    const city = await resolveWideCity(rawCity);
    setSelectedCity({ ...city, name: city.label || displayCityName(city.name) });
    setZoneLayout(null);
    updateUrl(city.slug);

    const stored = readStoredLine(city.slug);
    if (stored) {
      await goToResults(city, stored);
      return;
    }
    const status = hasSubmittedCity(city.slug)
      ? await fetch(`/api/transit-line/status?city=${city.slug}`)
          .then((r) => r.json())
          .catch(() => ({ submitted: false }))
      : { submitted: false };
    if (status.submitted && status.line) {
      storeLine(city.slug, status.line);
      await goToResults(city, status.line);
    } else {
      setStations([]);
      setMyZone(null);
      setPhase('drawing');
    }
  }

  async function loadCityBySlug(slug) {
    setCityError(null);
    setCityLoading(true);
    try {
      const { city, error } = await resolveCitySlug(slug);
      if (error) {
        setCityError(error);
        setPhase('picking-city');
        updateUrl(null);
        return;
      }
      await enterCity(city);
    } finally {
      setCityLoading(false);
    }
  }

  // `fresh` cache-busts the edge cache so a just-submitted line shows up for
  // its submitter; everyone else reads the shared CDN copy.
  async function goToResults(city, yourLine, fresh, viewOnly) {
    const url = fresh
      ? `/api/transit-line/lines?city=${city.slug}&t=${Date.now()}`
      : `/api/transit-line/lines?city=${city.slug}`;
    const data = await fetch(url, fresh ? { cache: 'no-store' } : undefined)
      .then((r) => r.json())
      .catch(() => ({}));
    const entries = (data.lines || []).map((entry) => ({
      line: decodeLine(entry.c),
      resident: entry.r ?? null,
      zone: entry.z ?? null,
    }));
    let total = data.total ?? entries.length;
    // The shared copy is cached for up to a day, so it may not have this
    // browser's own line yet. Add it, so a reload never drops it from the
    // heatmap or the count. Skipped when the payload is truncated, since the
    // line could then be present server-side but not sent.
    const mine = yourLine ?? readStoredLine(city.slug);
    if (mine && entries.length >= total) {
      const key = encodeLine(mine).join(',');
      if (!entries.some((e) => encodeLine(e.line).join(',') === key)) {
        entries.push({ line: mine, resident: null, zone: null });
        total += 1;
      }
    }
    setResults({
      entries,
      total,
      zoneLayout: data.zoneLayout || null,
      yourLine: viewOnly ? null : yourLine ?? readStoredLine(city.slug),
      viewOnly: !!viewOnly,
    });
    setFilter('all');
    setSelectedZones([]);
    setZonePaintMode(false);
    setShowMine(true);
    setPhase('results');
  }

  async function showResults() {
    if (!selectedCity) return;
    setViewingResults(true);
    try {
      await goToResults(selectedCity, null, false, true);
    } finally {
      setViewingResults(false);
    }
  }

  async function handleSubmit() {
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await fetch('/api/transit-line/submissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ citySlug: selectedCity.slug, stations }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSubmitError(data.error || 'Something went wrong.');
        if (res.status === 409) {
          // Already drew one from this browser: show that one, not this drawing.
          const status = await fetch(`/api/transit-line/status?city=${selectedCity.slug}`)
            .then((r) => r.json())
            .catch(() => null);
          if (status?.line) storeLine(selectedCity.slug, status.line);
          await goToResults(selectedCity, status?.line || null);
        }
        return;
      }
      storeLine(selectedCity.slug, stationsToLngLat(stations));
      setMyZone(null);
      setPhase('home');
    } catch {
      setSubmitError('Something went wrong.');
    } finally {
      setSubmitting(false);
    }
  }

  // The optional second step. The line is already saved, so a failed amendment
  // isn't worth holding the results back for.
  async function finishHome(answer) {
    setSubmitting(true);
    try {
      if (answer) {
        await fetch('/api/transit-line/submissions', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ citySlug: selectedCity.slug, ...answer }),
        }).catch(() => {});
      }
      await goToResults(selectedCity, stationsToLngLat(stations), true);
    } finally {
      setSubmitting(false);
    }
  }

  function resetToCityPicker() {
    setPhase('picking-city');
    setSelectedCity(null);
    setStations([]);
    setZoneLayout(null);
    setMyZone(null);
    setResults(null);
    setSubmitError(null);
    setCityError(null);
    updateUrl(null);
  }

  function resetDevIdentity() {
    document.cookie = `${IDENTITY_COOKIE}=; Max-Age=0; path=/`;
    document.cookie = `${SUBMITTED_CITIES_COOKIE}=; Max-Age=0; path=/`;
    clearAllStored();
    setDevIdentity(null);
  }

  // ---- results: filters, all client-side over the one payload ----

  const entries = results?.entries;
  const counts = useMemo(() => {
    const c = { all: 0, resident: 0, outside: 0, zones: {} };
    for (const e of entries || []) {
      c.all++;
      if (e.resident === true) c.resident++;
      if (e.resident === false) c.outside++;
      if (e.zone != null) c.zones[e.zone] = (c.zones[e.zone] || 0) + 1;
    }
    return c;
  }, [entries]);
  const declaredCount = Object.values(counts.zones).reduce((sum, n) => sum + n, 0);

  const shownLines = useMemo(() => {
    if (!entries) return [];
    if (selectedZones.length) {
      const set = new Set(selectedZones);
      return entries.filter((e) => set.has(e.zone)).map((e) => e.line);
    }
    if (filter === 'resident') return entries.filter((e) => e.resident === true).map((e) => e.line);
    if (filter === 'outside') return entries.filter((e) => e.resident === false).map((e) => e.line);
    return entries.map((e) => e.line);
  }, [entries, filter, selectedZones]);

  const cityName = selectedCity?.name || 'the city';
  // The city's own word for its trains, from where it is ("Tube" in London,
  // "MRT" in Taipei). A deep link gets it from the server so the heading is
  // right on first paint; with no city yet the heading says "Subway or Metro".
  const term = useMemo(
    () => (selectedCity?.bbox ? lineWordFor(selectedCity.bbox) : initialTerm || null),
    [selectedCity?.bbox, initialTerm]
  );
  const sentenceWord = term ? lineWordInSentence(term) : 'subway or metro';
  const zoneFilterOn = selectedZones.length > 0;
  const Noun = heatView === 'stations' ? 'Stations' : 'Lines';
  // Whose lines, as a possessive in front of the Lines / Stations toggle.
  const headingOwner = zoneFilterOn
    ? `The highlighted area${selectedZones.length === 1 ? "'s" : "s'"}`
    : filter === 'resident'
      ? `${cityName} residents'`
      : filter === 'outside'
        ? 'Non-residents\''
        : "Everyone's";
  const tooltipLabel = zoneFilterOn
    ? 'lines from the highlighted area'
    : filter === 'resident'
      ? `lines by people in ${cityName}`
      : filter === 'outside'
        ? `lines by people outside ${cityName}`
        : 'lines';
  const shareLabel = zoneFilterOn
    ? `${Noun} from the marked area`
    : filter === 'resident'
      ? `${Noun} by people in ${cityName}`
      : filter === 'outside'
        ? `${Noun} by people outside ${cityName}`
        : null;

  const pickerZones = useMemo(() => {
    if (!zoneLayout) return [];
    return expandZoneLayout(zoneLayout).map((zone) => ({
      ...zone,
      color: zone.id === myZone ? '#e8590c' : '#94a3b8',
      fillOpacity: zone.id === myZone ? 0.35 : 0.06,
      label: zone.id === myZone ? 'You live around here' : 'Pick this area',
    }));
  }, [zoneLayout, myZone]);

  const resultsLayout = results?.zoneLayout;
  const resultZones = useMemo(() => {
    if (!resultsLayout || !declaredCount) return [];
    const max = Math.max(1, ...Object.values(counts.zones));
    return expandZoneLayout(resultsLayout).map((zone) => {
      const n = counts.zones[zone.id] || 0;
      return {
        ...zone,
        color: n ? colorForIntensity(n / max) : NO_DATA_COLOR,
        fillOpacity: n ? opacityForIntensity(n / max) * 0.75 : 0.06,
        label: n
          ? `${n} line${n === 1 ? '' : 's'} from here. Click to filter the map to them`
          : 'No lines from here yet',
      };
    });
  }, [resultsLayout, counts, declaredCount]);

  const zoneAt = useMemo(() => {
    if (!resultsLayout) return null;
    return (lat, lng) => zoneIdAt(resultsLayout, lng, lat);
  }, [resultsLayout]);

  // A tap toggles one zone; a sweep replaces the selection with what it covered.
  function handleZonePaint(ids, wasDrag) {
    const usable = ids.filter((id) => (counts.zones[id] || 0) > 0);
    if (!wasDrag && ids.length === 1) {
      const [id] = ids;
      if (!(counts.zones[id] > 0)) return;
      setSelectedZones((current) =>
        current.includes(id) ? current.filter((z) => z !== id) : [...current, id]
      );
      return;
    }
    if (usable.length) setSelectedZones(usable);
  }

  const total = results?.total ?? 0;
  const sampled = results && results.entries.length < total;

  return (
    <div style={{ background: 'var(--paper)' }}>
      <div className="container mx-auto px-4 max-w-4xl lg:max-w-6xl pt-4 pb-10">
        <div className="mb-6">
          <h1 className="dd-title text-4xl sm:text-5xl" style={{ color: 'var(--ink)' }}>
            {lineTitle(term?.word || GENERIC_TITLE_WORD)}
          </h1>
        </div>

        {process.env.NODE_ENV !== 'production' && (
          <div
            className="text-xs p-2.5 mb-4 flex items-center justify-between gap-2 rounded-sm"
            style={{ background: '#fff7ed', border: '1px solid #fed7aa' }}
          >
            <span style={{ color: 'var(--ink-2)' }}>
              Dev mode — test identity: <code>{devIdentity || 'not set yet'}</code>
            </span>
            <button onClick={resetDevIdentity} className="dd-link-accent shrink-0">
              New test identity
            </button>
          </div>
        )}

        <div className="dd-panel-ruled p-5">
          {phase === 'picking-city' && (
            <div className="flex flex-col gap-3">
              <CityPicker onCity={enterCity} />
              {cityLoading && <p className="text-sm" style={{ color: 'var(--ink-3)' }}>Loading…</p>}
              {cityError && <p className="text-sm" style={{ color: 'var(--accent)' }}>{cityError}</p>}
            </div>
          )}

          {phase === 'drawing' && selectedCity && (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h2 className="dd-title text-lg" style={{ color: 'var(--ink)' }}>
                  The next {sentenceWord} line for {selectedCity.name}
                </h2>
                <div className="flex items-center gap-3">
                  <button onClick={showResults} disabled={viewingResults} className="dd-btn dd-btn-ghost">
                    {viewingResults ? 'Loading…' : 'Show results'}
                  </button>
                  <button onClick={resetToCityPicker} className="dd-btn dd-btn-ghost">
                    Change city
                  </button>
                </div>
              </div>
              <p className="text-sm" style={{ color: 'var(--ink-2)' }}>
                Tap the map to place stations along where you think the next {sentenceWord} line should be.
                Drag a station to move it.
              </p>
              <LineMap
                slug={selectedCity.slug}
                mode="drawing"
                boundary={selectedCity.boundary}
                bbox={selectedCity.bbox}
                stations={stations}
                onMapClick={(point) =>
                  setStations((s) => (s.length >= MAX_STATIONS ? s : [...s, point]))
                }
                onStationMove={(index, point) =>
                  setStations((s) => s.map((existing, i) => (i === index ? point : existing)))
                }
                className="h-96 lg:h-[34rem] w-full rounded-sm border border-gray-200"
              />
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    onClick={() => setStations((s) => s.slice(0, -1))}
                    disabled={stations.length === 0}
                    className="dd-btn dd-btn-ghost"
                  >
                    ↶ Undo station
                  </button>
                  <button
                    onClick={() => setStations([])}
                    disabled={stations.length === 0}
                    className="dd-btn dd-btn-ghost"
                  >
                    Clear
                  </button>
                  <button
                    onClick={handleSubmit}
                    disabled={stations.length < 2 || submitting}
                    className="dd-btn dd-btn-primary ml-auto"
                  >
                    {submitting ? 'Submitting…' : 'Submit line'}
                  </button>
                </div>
                <span className="text-sm font-mono" style={{ color: 'var(--ink-3)' }}>
                  {stations.length} station{stations.length === 1 ? '' : 's'}
                  {stations.length === 1 && ', place at least one more'}
                  {stations.length >= MAX_STATIONS && `, the most a line can have`}
                </span>
              </div>
              {submitError && <p className="text-sm" style={{ color: 'var(--accent)' }}>{submitError}</p>}
            </div>
          )}

          {phase === 'home' && selectedCity && (
            <div className="flex flex-col gap-3">
              <div className="flex items-baseline justify-between flex-wrap gap-2">
                <h2 className="dd-title text-lg" style={{ color: 'var(--ink)' }}>
                  Where do you live?
                </h2>
                <span className="dd-kicker" style={{ color: 'var(--ink-3)' }}>
                  Optional
                </span>
              </div>
              <p className="text-sm" style={{ color: 'var(--ink-2)' }}>
                Your line is saved. Tap the square you live in so results can be filtered by where people
                live. Only the square is stored, and they&rsquo;re a few kilometres across.
              </p>
              <CityMap
                slug={selectedCity.slug}
                mode="zones"
                boundary={selectedCity.boundary}
                bbox={selectedCity.bbox}
                zones={pickerZones}
                selectedZoneIds={myZone == null ? [] : [myZone]}
                onZoneClick={(id) => setMyZone((current) => (current === id ? null : id))}
                className="h-96 lg:h-[34rem] w-full rounded-sm border border-gray-200"
              />
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm" style={{ color: myZone == null ? 'var(--ink-3)' : 'var(--ink)' }}>
                  {pickerZones.length === 0
                    ? 'Loading areas…'
                    : myZone == null
                      ? 'No area picked yet'
                      : 'You live around the highlighted square'}
                </span>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  onClick={() => finishHome({ resident: false })}
                  disabled={submitting}
                  className="dd-btn dd-btn-ghost"
                >
                  I live outside {selectedCity.name}
                </button>
                <button onClick={() => finishHome(null)} disabled={submitting} className="dd-btn dd-btn-ghost">
                  Skip
                </button>
                <button
                  onClick={() => finishHome({ resident: true, zoneId: myZone })}
                  disabled={submitting || myZone == null}
                  className="dd-btn dd-btn-primary ml-auto"
                >
                  {submitting ? 'Loading…' : 'Submit and show results'}
                </button>
              </div>
            </div>
          )}

          {phase === 'results' && selectedCity && results && (
            <div className="flex flex-col gap-4">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h2 className="dd-title text-lg" style={{ color: 'var(--ink)' }}>
                  {selectedCity.name}
                  <span className="font-mono font-normal text-sm ml-2" style={{ color: 'var(--ink-3)' }}>
                    {total} submission{total === 1 ? '' : 's'}
                  </span>
                </h2>
                <div className="flex items-center flex-wrap gap-2">
                  {results.viewOnly && (
                    <button
                      onClick={() => {
                        setStations([]);
                        setPhase('drawing');
                      }}
                      className="dd-btn dd-btn-primary dd-btn-row"
                    >
                      Draw your line
                    </button>
                  )}
                  <SisterToolLinks current="subway" slug={selectedCity.slug} onNewCity={resetToCityPicker} />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <CompactToggle
                  ariaLabel="Whose lines"
                  options={FILTERS.map((f) => ({ ...f, count: f.key === 'all' ? total : counts[f.key] }))}
                  value={zoneFilterOn ? null : filter}
                  onChange={(key) => {
                    setFilter(key);
                    setSelectedZones([]);
                  }}
                />
              </div>

              <div>
                <p className="dd-kicker mb-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1" style={{ color: 'var(--ink-2)' }}>
                  <span>{headingOwner}</span>
                  <CompactToggle
                    ariaLabel="Show lines or stations"
                    options={[
                      { key: 'lines', label: 'Lines' },
                      { key: 'stations', label: 'Stations' },
                    ]}
                    value={heatView}
                    onChange={setHeatView}
                  />
                </p>
                {shownLines.length ? (
                  <div className="relative">
                    <LineMap
                      slug={selectedCity.slug}
                      mode="heat"
                      boundary={selectedCity.boundary}
                      bbox={selectedCity.bbox}
                      lines={shownLines}
                      yourLine={showMine ? results.yourLine : null}
                      heatLabel={tooltipLabel}
                      heatView={heatView}
                      className="h-96 lg:h-[36rem] w-full rounded-sm"
                    />
                    {/* Over the map's top-right corner (zoom buttons are top-left),
                        so it takes no room above the map. */}
                    {results.yourLine && (
                      <label
                        className="absolute top-2.5 right-2.5 z-[1000] flex items-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-bold cursor-pointer"
                        style={{
                          color: 'var(--ink)',
                          background: 'color-mix(in srgb, var(--panel) 92%, transparent)',
                          border: '1px solid var(--line)',
                          boxShadow: '0 1px 3px rgba(22, 21, 15, 0.12)',
                        }}
                      >
                        <input type="checkbox" checked={showMine} onChange={(e) => setShowMine(e.target.checked)} />
                        Show my line
                      </label>
                    )}
                  </div>
                ) : (
                  <div
                    className="h-96 lg:h-[36rem] w-full rounded-sm flex items-center justify-center text-sm"
                    style={{ background: 'var(--panel)', border: '1px solid var(--line)', color: 'var(--ink-3)' }}
                  >
                    No lines in this group yet.
                  </div>
                )}
              </div>

              <p className="text-xs -mt-1" style={{ color: 'var(--ink-3)' }}>
                <span className="dd-hover-only">Hover over</span>
                <span className="dd-touch-only">Tap</span>{' '}
                {heatView === 'stations'
                  ? `a spot to see the share of lines with a station within ${STATION_RADIUS_M} m.`
                  : 'a line to see the share of lines that pass there.'}
                {sampled && ` Drawn from an even sample of ${results.entries.length.toLocaleString()} of ${total.toLocaleString()} lines.`}
              </p>

              {resultZones.length > 0 && (
                <div className="flex flex-col gap-2 pt-4" style={{ borderTop: '1px solid var(--line)' }}>
                  <div className="flex items-baseline justify-between flex-wrap gap-2">
                    <p className="dd-kicker" style={{ color: 'var(--ink-2)' }}>
                      Filter by where people live
                    </p>
                    {zoneFilterOn && (
                      <button onClick={() => setSelectedZones([])} className="dd-link-accent text-sm">
                        Clear this filter
                      </button>
                    )}
                  </div>
                  <p className="text-xs" style={{ color: 'var(--ink-3)' }}>
                    Click an area to show only lines drawn by people who live there. Switch to &ldquo;Drag to
                    select&rdquo; to sweep across several and combine them.
                  </p>
                  <CompactToggle
                    className="self-start"
                    ariaLabel="What dragging the map does"
                    options={[
                      { key: false, label: 'Drag to pan' },
                      { key: true, label: 'Drag to select' },
                    ]}
                    value={zonePaintMode}
                    onChange={setZonePaintMode}
                  />
                  <CityMap
                    slug={selectedCity.slug}
                    mode="zones"
                    boundary={selectedCity.boundary}
                    bbox={selectedCity.bbox}
                    zones={resultZones}
                    selectedZoneIds={selectedZones}
                    zoneAt={zoneAt}
                    onZoneClick={(id) => handleZonePaint([id], false)}
                    onZonePaint={handleZonePaint}
                    zonePaintActive={zonePaintMode}
                    className="h-72 lg:h-[26rem] w-full rounded-sm"
                  />
                </div>
              )}

              {!results.viewOnly && shownLines.length > 0 && (
                <ShareButton
                  cityName={selectedCity.name}
                  lineWord={sentenceWord}
                  titleWord={term?.word || GENERIC_TITLE_WORD}
                  citySlug={selectedCity.slug}
                  boundary={selectedCity.boundary}
                  bbox={selectedCity.bbox}
                  yourLine={results.yourLine}
                  lines={shownLines}
                  heatLabel={shareLabel}
                  heatView={heatView}
                  lineCount={zoneFilterOn || filter !== 'all' ? shownLines.length : total}
                />
              )}
            </div>
          )}
        </div>
        {phase === 'picking-city' && <AdSlot slot={CITY_PICKER_AD_SLOT} format="horizontal" inline phoneOnly />}
      </div>
    </div>
  );
}
