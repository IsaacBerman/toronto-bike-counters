'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import dynamic from 'next/dynamic';
import BikeLoader from './bikeLoader';
import { uncoverLink } from './link-cover';
import { loadCounterSeries, fetchLiveBikeshare, mergeBikeshare, processBikeshareCounter, loadBikeshareHourlyData, processBikeshareHourlyData, getCurrentESTTime, bikeshareMonthlyBreakdown, USER_TYPES, BIKE_TYPES } from '../lib/dataUtils';
import CounterChart from './counterChart';
import HourlyBarChart from './hourlyBarChart';
import StationMap, { STATION_BANDS, STATION_OUTLINE } from './stationMap';
import StationDetail from './stationDetail';
import TripTypeBreakdownChart from './tripTypeBreakdownChart';
import AdSlot from './ad-slot';
import { FOOTER_AD_SLOT } from './ad-slots';

// Leaflet and the counter coordinates are only needed once a permanent counter
// is selected, which is never the case on the default Bike Share view.
const CounterMap = dynamic(() => import('./counterMap'), {
  ssr: false,
  loading: () => (
    <p className="text-sm" style={{ color: 'var(--ink-3)' }}>Loading map…</p>
  ),
});

// Loaded only when the Ward breakdown tab is opened: it brings leaflet, turf
// and a 150 KB ward file that the rest of this page never touches.
const BikeShareWards = dynamic(() => import('./bike-share-wards/BikeShareWards'), {
  ssr: false,
  loading: () => (
    <p className="p-6 text-sm" style={{ color: 'var(--ink-3)' }}>
      Loading ward data…
    </p>
  ),
});

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));

// Bike Share first, then working counters, then retired ones, by name.
function sortCounters(list) {
  return [...list].sort((a, b) => {
    if (a.location === "Bike Share Toronto") return -1;
    if (b.location === "Bike Share Toronto") return 1;

    if (a.isOperational && !b.isOperational) return -1;
    if (!a.isOperational && b.isOperational) return 1;

    return a.location.localeCompare(b.location);
  });
}

// Same daily series, so swapping one for the other would only redraw the chart.
const sameSeries = (a, b) => a.length === b.length
  && a[a.length - 1]?.datetime === b[b.length - 1]?.datetime
  && a[a.length - 1]?.trips === b[b.length - 1]?.trips;

// The server (app/bike-counters/page.js) passes the Bike Share archive, the
// live days after it, and the permanent counters' names, so the page's HTML
// already shows the default Bike Share view. Each counter's daily data loads
// here after the page appears; until then a counter is a name-only stub.
export default function BicycleCountersContent({ archive = null, live = [], counterList = [] }) {
  const [initial] = useState(() => {
    const raw = mergeBikeshare(archive, live);
    const stubs = counterList.map((c) => ({ ...c, data: [], stub: true }));
    return { raw, counters: sortCounters([processBikeshareCounter(raw), ...stubs]) };
  });
  const [counters, setCounters] = useState(initial.counters);
  const loading = false;
  const [selectedCounter, setSelectedCounter] = useState('Bike Share Toronto');
  const [hourlyData, setHourlyData] = useState(null);
  const [viewMode, setViewMode] = useState('daily'); // 'daily' or 'hourly'
  const [currentEST, setCurrentEST] = useState(null);
  const [showStationDetail, setShowStationDetail] = useState(false);
  const [selectedStationId, setSelectedStationId] = useState(null);
  // Areas drawn on the station map, and the stations inside them when their
  // combined chart is open. Held here so the areas survive the chart.
  // A ref, not state: the map owns the live copy, and re-rendering this whole
  // page (and its trend chart) on every placed point made drawing lag.
  const stationAreasRef = useRef([[]]);
  const [selectedStationIds, setSelectedStationIds] = useState(null);
  const [showMap, setShowMap] = useState(true); // New state to control map visibility

  // Bike Share trip-type filters, and which of its two tabs is showing.
  const [rawBikeshare, setRawBikeshare] = useState(initial.raw);
  const [userType, setUserType] = useState('all');
  const [bikeType, setBikeType] = useState('all');
  const [bikeshareTab, setBikeshareTab] = useState('trends'); // 'trends' | 'breakdown' | 'wards'
  const [wardSel, setWardSel] = useState('city'); // ward number, or 'city'


  useEffect(() => {
    // Get current EST time on mount
    setCurrentEST(getCurrentESTTime());

    // A shared link's tab, ward and counter. Read here rather than with
    // useSearchParams, which would stop the page rendering on the server; a
    // linked counter shows once its data is in. This runs before the effect
    // below that writes the URL, so it sees the link first.
    const params = new URLSearchParams(window.location.search);
    const urlTab = params.get('tab');
    if (['trends', 'breakdown', 'wards'].includes(urlTab)) setBikeshareTab(urlTab);
    const urlWard = Number(params.get('ward'));
    if (Number.isInteger(urlWard) && urlWard >= 1 && urlWard <= 25) setWardSel(urlWard);

    let cancelled = false;
    async function fetchData() {
      try {
        // Every counter's series, and the live Bike Share days again in case
        // one has finished since the server rendered the page. The archive
        // came with the page, so it isn't downloaded twice.
        const [processedCSVData, freshLive] = await Promise.all([
          loadCounterSeries(),
          fetchLiveBikeshare(archive?.cutoff ?? null)
        ]);
        if (cancelled) return;
        const freshRaw = mergeBikeshare(archive, freshLive);

        // Each step below blocks the main thread. Letting a frame paint
        // between them keeps the page responsive.
        await nextFrame();
        const raw = sameSeries(freshRaw, initial.raw) ? initial.raw : freshRaw;
        const processedBikeshareData = processBikeshareCounter(raw);
        await nextFrame();
        if (cancelled) return;

        if (raw !== initial.raw) setRawBikeshare(raw);
        const sortedCounters = sortCounters([processedBikeshareData, ...processedCSVData]);
        setCounters(sortedCounters);

        const urlCounter = params.get('counter');
        if (urlCounter && sortedCounters.some(counter => counter.location === urlCounter)) {
          setSelectedCounter(urlCounter);
        }
      } catch (error) {
        console.error('Error loading data:', error);
      }
      if (!cancelled) setLinkReady(true);
    }

    fetchData();
    return () => { cancelled = true; };
  }, [initial, archive]);

  // A shared link's view is covered until the counters are in and the linked
  // one is picked (see LinkCover in app/bike-counters/page.js). This runs
  // after that render, so the cover comes off on the right view.
  const [linkReady, setLinkReady] = useState(false);
  useEffect(() => {
    if (linkReady) uncoverLink();
  }, [linkReady]);

  // The back and forward buttons still move the page.
  useEffect(() => {
    const onPop = () => {
      const q = new URLSearchParams(window.location.search);
      const urlTab = q.get('tab');
      if (['trends', 'breakdown', 'wards'].includes(urlTab)) setBikeshareTab(urlTab);
      const urlWard = Number(q.get('ward'));
      if (Number.isInteger(urlWard) && urlWard >= 1 && urlWard <= 25) setWardSel(urlWard);
      const urlCounter = q.get('counter');
      if (urlCounter && counters.some(counter => counter.location === urlCounter)) {
        setSelectedCounter(urlCounter);
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [counters]);

  useEffect(() => {
    async function fetchHourlyData() {
      if (selectedCounter === "Bike Share Toronto" && viewMode === 'hourly') {
        const hourlyDataResult = await loadBikeshareHourlyData();
        setHourlyData(hourlyDataResult);
      }
    }
    
    fetchHourlyData();
  }, [selectedCounter, viewMode]);

  useEffect(() => {
    if (selectedCounter && !loading) {
      const params = new URLSearchParams();
      params.set('counter', selectedCounter);
      if (bikeshareTab !== 'trends') params.set('tab', bikeshareTab);
      if (bikeshareTab === 'wards' && wardSel !== 'city') params.set('ward', String(wardSel));
      // The browser's own history call, not router.replace: Next.js keeps its
      // router in sync with it, and router.replace would re-fetch the whole
      // page from the server on every change.
      window.history.replaceState(null, '', `?${params.toString()}`);
    }
  }, [selectedCounter, loading, bikeshareTab, wardSel]);

  // Re-derive the Bike Share series whenever the trip-type filters change.
  const filteredBikeshare = useMemo(() => {
    if (!rawBikeshare.length) return null;
    return processBikeshareCounter(rawBikeshare, userType, bikeType);
  }, [rawBikeshare, userType, bikeType]);

  const monthlyBreakdown = useMemo(
    () => bikeshareMonthlyBreakdown(rawBikeshare),
    [rawBikeshare]
  );

  // Every counter except Bike Share, which is a city-wide total and has no one
  // place to sit on a map.
  const permanentCounters = useMemo(
    () => counters.filter((c) => c.location !== 'Bike Share Toronto'),
    [counters]
  );

  // The year the map totals up. Read off the data rather than the clock, so a
  // late-arriving export shows the last year that actually has counts instead
  // of an empty map every January.
  const latestYear = useMemo(() => {
    let max = 0;
    for (const counter of permanentCounters) {
      const last = counter.data[counter.data.length - 1];
      if (last) max = Math.max(max, Number(last.date.slice(0, 4)));
    }
    return max || new Date().getFullYear();
  }, [permanentCounters]);

  const handleCounterChange = (counterLocation) => {
    setSelectedCounter(counterLocation);
    // Reset to daily view when changing counters
    setViewMode('daily');
    // Reset station detail view when changing counters
    setShowStationDetail(false);
    setSelectedStationId(null);
    // Show map when switching counters
    setShowMap(true);
    // Back to the default, unfiltered Bike Share view
    setBikeshareTab('trends');
    setUserType('all');
    setBikeType('all');
  };

  const handleStationSelect = (stationId) => {
    setSelectedStationId(stationId);
    setSelectedStationIds(null);
    setShowStationDetail(true);
    // Hide map when showing station detail
    setShowMap(false);
  };

  const handleChartStations = (stationIds) => {
    setSelectedStationIds(stationIds);
    setSelectedStationId(null);
    setShowStationDetail(true);
    setShowMap(false);
  };

  const handleBackToMap = () => {
    setShowStationDetail(false);
    setSelectedStationId(null);
    setSelectedStationIds(null);
    // Show map when returning from station detail
    setShowMap(true);
  };

  // Handle view mode change
  const handleViewModeChange = () => {
    const newMode = viewMode === 'daily' ? 'hourly' : 'daily';
    setViewMode(newMode);
    
    // When switching to hourly, hide the map. An open station stays open
    // and shows its own hourly chart.
    if (newMode === 'hourly') {
      setShowMap(false);
    } else {
      // When switching back to daily, show the map
      setShowMap(true);
    }
  };

  if (loading) {
    return <BikeLoader label="Loading bicycle counter data..." />;
  }

  const isBikeShare = selectedCounter === "Bike Share Toronto";
  // Bike Share reads from the filtered series; every other counter is unfiltered.
  const selectedCounterData = isBikeShare && filteredBikeshare
    ? filteredBikeshare
    : counters.find(counter => counter.location === selectedCounter);

  const isFiltered = userType !== 'all' || bikeType !== 'all';
  const userLabel = USER_TYPES.find(t => t.value === userType)?.label;
  const bikeLabel = BIKE_TYPES.find(t => t.value === bikeType)?.label;
  // Names the active filter for the axis, e.g. "Member E-bike".
  const measureLabel = isBikeShare && isFiltered
    ? [userType !== 'all' ? userLabel.replace(/s$/, '') : null,
       bikeType !== 'all' ? bikeLabel : null].filter(Boolean).join(' ')
    : undefined;

  const fmtDay = (iso) => iso
    ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
    : '';

  // Add a helper to show EST time in the UI
  const getESTTimeDisplay = () => {
    if (!currentEST) return '';
    const hours = currentEST.hour;
    const minutes = new Date().toLocaleTimeString('en-US', { 
      timeZone: 'America/Toronto',
      minute: '2-digit',
      hour12: true 
    });
    return `EST ${hours}:${minutes}`;
  };

  return (
    <div className="min-h-screen pt-4 pb-10" style={{ background: 'var(--paper)' }}>
      <div className="container mx-auto px-4 max-w-7xl">
        {/* Header Section */}
        <div className="mb-6">
          <h1 className="dd-title text-4xl sm:text-5xl mb-2" style={{ color: 'var(--ink)' }}>
            Toronto Bicycle Counters
          </h1>
        </div>

        {/* Control Panel */}
        <div className="mb-4 dd-groupbox p-4">
          <div className="flex flex-col gap-3">
            <div>
              <label htmlFor="counterSelect" className="dd-kicker block mb-1.5" style={{ color: 'var(--ink-2)' }}>
                Select Counter
              </label>
              <select
                id="counterSelect"
                value={selectedCounter}
                onChange={(e) => handleCounterChange(e.target.value)}
                className="dd-select w-full sm:w-auto sm:min-w-[22rem] max-w-full"
              >
                <optgroup label="Bike Share" className="font-semibold text-gray-700">
                  {counters.filter(counter => counter.location === "Bike Share Toronto").map(counter => (
                    <option key={counter.location} value={counter.location} className="py-2 text-gray-900">
                      {counter.location}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Current Counters" className="font-semibold text-gray-700">
                  {counters.filter(counter => counter.isOperational && counter.location !== "Bike Share Toronto").map(counter => (
                    <option key={counter.location} value={counter.location} className="py-2 text-gray-900">
                      {counter.location}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Historic Counters" className="font-semibold text-gray-700">
                  {counters.filter(counter => !counter.isOperational).map(counter => (
                    <option key={counter.location} value={counter.location} className="py-2 text-gray-900">
                      {counter.location}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>

            {/* Bike Share only: tabs, then the controls for the active tab */}
            {isBikeShare && (
              <>
                <div className="dd-tabs" role="tablist">
                  {[
                    { id: 'trends', label: 'Daily trends' },
                    { id: 'breakdown', label: 'Trip type breakdown' },
                    { id: 'wards', label: 'Ward breakdown' }
                  ].map(tab => (
                    <button
                      key={tab.id}
                      role="tab"
                      aria-selected={bikeshareTab === tab.id}
                      onClick={() => setBikeshareTab(tab.id)}
                      className="dd-tab"
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {bikeshareTab === 'trends' && (
                  <div className="flex flex-wrap items-center gap-x-6 gap-y-3 pt-1">
                    {/* Daily / Hourly toggle */}
                    <div className="dd-seg" role="group">
                      {[['daily', 'Daily'], ['hourly', 'Hourly']].map(([mode, label]) => (
                        <button
                          key={mode}
                          type="button"
                          className="dd-seg-btn"
                          aria-pressed={viewMode === mode}
                          onClick={() => { if (viewMode !== mode) handleViewModeChange(); }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    {/* Trip-type filters — daily view only; the hourly feed has no splits */}
                    {viewMode === 'daily' && (
                      <>
                        <div className="flex items-center gap-2">
                          <label htmlFor="userTypeSelect" className="dd-kicker" style={{ color: 'var(--ink-2)' }}>
                            Rider
                          </label>
                          <select
                            id="userTypeSelect"
                            value={userType}
                            onChange={(e) => setUserType(e.target.value)}
                            className="dd-select dd-select-chevron"
                          >
                            {USER_TYPES.map(t => (
                              <option key={t.value} value={t.value}>{t.label}</option>
                            ))}
                          </select>
                        </div>
                        <div className="flex items-center gap-2">
                          <label htmlFor="bikeTypeSelect" className="dd-kicker" style={{ color: 'var(--ink-2)' }}>
                            Bike
                          </label>
                          <select
                            id="bikeTypeSelect"
                            value={bikeType}
                            onChange={(e) => setBikeType(e.target.value)}
                            className="dd-select dd-select-chevron"
                          >
                            {BIKE_TYPES.map(t => (
                              <option key={t.value} value={t.value}>{t.label}</option>
                            ))}
                          </select>
                        </div>
                        {isFiltered && (
                          <button
                            onClick={() => { setUserType('all'); setBikeType('all'); }}
                            className="text-sm underline"
                            style={{ color: 'var(--ink-3)' }}
                          >
                            Reset
                          </button>
                        )}
                      </>
                    )}
                  </div>
                )}
              </>
            )}
          </div>

          {/* A narrower filter covers less time than the full record — say so
              rather than letting the shorter series read as a decline. */}
          {isBikeShare && bikeshareTab === 'trends' && viewMode === 'daily' && isFiltered && selectedCounterData?.coverage && (
            <p className="text-xs mt-3" style={{ color: 'var(--ink-3)' }}>
              Showing {measureLabel.toLowerCase()} trips. This split is recorded from{' '}
              {fmtDay(selectedCounterData.coverage.from)} to {fmtDay(selectedCounterData.coverage.to)}.
              {bikeType !== 'all' && ' Bike model data starts in January 2024.'}
              {' '}The live feed only has totals, so filtered views stop at the end of the published data.
            </p>
          )}
        </div>

        {/* Chart Display */}
        {isBikeShare && bikeshareTab === 'wards' ? (
          <div className="dd-panel-ruled overflow-hidden">
            <div className="p-4" style={{ borderBottom: '1px solid var(--line)' }}>
              <h2 className="dd-title text-xl" style={{ color: 'var(--ink)' }}>
                Bike Share Toronto — Ward breakdown
              </h2>
            </div>
            <div className="p-4">
              <BikeShareWards embedded ward={wardSel} onSelectWard={setWardSel} />
            </div>
          </div>
        ) : isBikeShare && bikeshareTab === 'breakdown' ? (
          <div className="dd-panel-ruled overflow-hidden">
            <div className="p-4" style={{ borderBottom: '1px solid var(--line)' }}>
              <h2 className="dd-title text-xl" style={{ color: 'var(--ink)' }}>
                Bike Share Toronto — Trip type breakdown
              </h2>
            </div>
            <TripTypeBreakdownChart breakdown={monthlyBreakdown} />
          </div>
        ) : !selectedCounterData ? (
          <div className="text-center py-16 dd-panel">
            <p className="text-xl" style={{ color: 'var(--ink-3)' }}>Please select a counter to view data.</p>
          </div>
        ) : selectedCounterData.stub ? (
          <BikeLoader label="Loading bicycle counter data..." />
        ) : viewMode === 'hourly' && isBikeShare && !showStationDetail ? (
          <div className="dd-panel-ruled overflow-hidden">
            <div className="p-4" style={{ borderBottom: '1px solid var(--line)' }}>
              <h2 className="dd-title text-xl mb-1" style={{ color: 'var(--ink)' }}>
                {selectedCounterData.location} — Hourly Comparison (Last 2 Weeks)
              </h2>
              <p className="text-xs" style={{ color: 'var(--ink-3)' }}>
                Data shown in Eastern Time (EST/EDT).
              </p>
            </div>
            <HourlyBarChart data={hourlyData} />
          </div>
        ) : !showStationDetail ? (
          <div className="dd-panel-ruled overflow-hidden">
            <div className="p-4" style={{ borderBottom: '1px solid var(--line)' }}>
              <h2 className="dd-title text-xl" style={{ color: 'var(--ink)' }}>
                {selectedCounterData.location}
                {measureLabel && (
                  <span className="ml-2 text-base font-normal" style={{ color: 'var(--ink-2)' }}>
                    — {measureLabel} trips
                  </span>
                )}
              </h2>
            </div>
            <CounterChart
              data={selectedCounterData.data}
              title=""
              measureLabel={measureLabel}
            />
            {isBikeShare && (
              <p className="text-xs px-4 pb-4" style={{ color: 'var(--ink-3)' }}>
                Trips to September 30, 2026 are official counts from the{' '}
                <a
                  href="https://open.toronto.ca/dataset/bike-share-toronto-ridership-data/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="dd-link-accent"
                >
                  City of Toronto ridership data
                </a>
                . October 1, 2026–present are{' '}
                <a
                  href="https://github.com/mjarrett/bikeraccoon"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="dd-link-accent"
                >
                  bikeraccoon
                </a>
                {' '}estimates, inferred from{' '}
                <a
                  href="https://gbfs.org/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="dd-link-accent"
                >
                  GBFS
                </a>
                {' '}data.
                {/* Only when the chart is filtered by rider type. */}
                {userType !== 'all' && (
                  <>
                    {' '}Rider type is not shown for October 2021 to December 2023, where the
                    City&rsquo;s data is not accurate.
                  </>
                )}
              </p>
            )}
          </div>
        ) : null}

        {/* Counter map — the permanent counters' equivalent of the Bike Share
            station map above, sitting under the chart it drives. */}
        {!isBikeShare && selectedCounterData && (
          <div className="mt-6">
            <div className="dd-panel-ruled p-6">
              <h3 className="dd-title text-lg mb-1" style={{ color: 'var(--ink)' }}>
                Permanent Counter Map
              </h3>
              <p className="text-sm mb-4" style={{ color: 'var(--ink-2)' }}>
                Circle size and shade show how many bikes each counter has recorded so far
                in {latestYear}. Click one to chart it above.
              </p>
              <CounterMap
                counters={permanentCounters}
                selected={selectedCounter}
                onSelect={handleCounterChange}
                year={latestYear}
              />
            </div>
          </div>
        )}

        {/* Station Map - Only shown for Bike Share Toronto when in daily view and not showing station detail */}
        {isBikeShare && bikeshareTab === 'trends' && viewMode === 'daily' && showMap && !showStationDetail && (
          <div className="mt-6">
            <div className="dd-panel-ruled p-6">
              <h3 className="dd-title text-lg mb-4" style={{ color: 'var(--ink)' }}>
                Bike Share Station Map
              </h3>
             <div className="text-sm mb-2 space-y-1" style={{ color: 'var(--ink-2)' }}>
                <p>Circle size indicates average daily trips over last 2 weeks.</p>
                <p className="flex flex-wrap gap-x-4 gap-y-1">
                  {[...STATION_BANDS].reverse().map((b) => (
                    <span key={b.label} className="inline-flex items-center gap-1.5">
                      <span className="inline-block w-3 h-3 rounded-full" style={{ background: b.color, border: `1px solid ${STATION_OUTLINE}` }} />
                      {b.label}
                    </span>
                  ))}
                </p>
                <p>Click a station to view its history, or draw areas to chart the stations inside them together.</p>
              </div>
              <StationMap
                onStationSelect={handleStationSelect}
                initialAreas={stationAreasRef.current}
                onAreasChange={(next) => { stationAreasRef.current = next; }}
                onChartStations={handleChartStations}
              />
            </div>
          </div>
        )}

        {/* Station Detail View */}
        {isBikeShare && bikeshareTab === 'trends' && showStationDetail && (
          <div className="mt-6">
            <StationDetail 
              stationId={selectedStationId}
              stationIds={selectedStationIds ?? undefined}
              onBack={handleBackToMap}
              hourly={viewMode === 'hourly'}
            />
          </div>
        )}

        <AdSlot slot={FOOTER_AD_SLOT} inline />

        {/* Attribution Card */}
        <div className="mt-8">
          <div className="dd-panel p-6">
            <p className="text-sm" style={{ color: 'var(--ink-2)' }}>
              Data courtesy of{' '}
              <a
                href="https://open.toronto.ca/dataset/permanent-bicycle-counters/"
                target="_blank"
                rel="noopener noreferrer"
                className="dd-link-accent"
              >
                City of Toronto Open Data Portal
              </a>
              . Last Updated: October 16th, 2026
            </p>
            <p className="text-sm mt-1" style={{ color: 'var(--ink-2)' }}>
              Bike share ridership through September 30, 2026 from{' '}
              <a
                href="https://open.toronto.ca/dataset/bike-share-toronto-ridership-data/"
                target="_blank"
                rel="noopener noreferrer"
                className="dd-link-accent"
              >
                Bike Share Toronto Ridership Data
              </a>
              {' '}on the City of Toronto Open Data Portal. Days after that come from the{' '}
              <a
                href="https://github.com/mjarrett/bikeraccoon"
                target="_blank"
                rel="noopener noreferrer"
                className="dd-link-accent"
              >
                bikeraccoon api
              </a>
              {': '}estimates inferred from{' '}
              <a
                href="https://gbfs.org/"
                target="_blank"
                rel="noopener noreferrer"
                className="dd-link-accent"
              >
                GBFS
              </a>
              {' '}data.
            </p>
            <p className="text-xs mt-2" style={{ color: 'var(--ink-3)' }}>
              All times in Eastern Time (EST/EDT).
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}