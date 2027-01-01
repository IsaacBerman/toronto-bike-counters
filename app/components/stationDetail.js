// components/StationDetail.js
'use client';

import { useState, useEffect } from 'react';
import { fetchStationActivity, fetchStationsActivity, fetchStationList } from '../lib/stationDataUtils';
import CounterChart from './counterChart';
import HourlyBarChart from './hourlyBarChart';
import { loadStationHourlyData } from '../lib/dataUtils';

// One station (`stationId`), or the summed trips of several (`stationIds`,
// from the areas drawn on the station map). `hourly` swaps the daily history
// for the last two weeks by hour against the same weeks a year ago.
export default function StationDetail({ stationId, stationIds, onBack, hourly = false }) {
  const isGroup = Array.isArray(stationIds);
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [stationName, setStationName] = useState('');
  const [stationInfo, setStationInfo] = useState(null);
  const [archiveEnd, setArchiveEnd] = useState(null);
  const [hourlyData, setHourlyData] = useState(null);
  const stationKey = isGroup ? stationIds.join(',') : stationId;

  useEffect(() => {
    if (!hourly || !stationKey) return;
    let cancelled = false;
    setHourlyData(null);
    loadStationHourlyData(isGroup ? stationIds : [stationId]).then((result) => {
      if (!cancelled) setHourlyData(result);
    });
    return () => { cancelled = true; };
    // stationKey stands in for stationId/stationIds.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hourly, stationKey]);

  useEffect(() => {
    async function loadStationData() {
      if (isGroup ? stationIds.length === 0 : !stationId) return;

      setLoading(true);

      if (isGroup) {
        const endDate = new Date();
        const startDate = new Date(endDate);
        startDate.setFullYear(startDate.getFullYear() - 7);
        const { rows, archiveEnd } = await fetchStationsActivity(stationIds, startDate, endDate);
        setStationName(`${stationIds.length} ${stationIds.length === 1 ? 'station' : 'stations'}`);
        setStationInfo(null);
        setArchiveEnd(archiveEnd);
        setData(toChartData(rows));
        setLoading(false);
        return;
      }
      
      // Fetch station name from the stations list
      try {
        const stations = await fetchStationList();
        const station = stations.find(s => s.station_id === stationId);
        if (station) {
          setStationName(station.name || stationId);
          setStationInfo(station);
        } else {
          setStationName(stationId);
        }
      } catch (error) {
        console.error('Error fetching station name:', error);
        setStationName(stationId);
      }
      
      // Fetch activity data
      const endDate = new Date();
      const startDate = new Date(endDate);
      startDate.setFullYear(startDate.getFullYear() - 7);
      
      const { rows: activity, archiveEnd } = await fetchStationActivity(stationId, startDate, endDate);
      setArchiveEnd(archiveEnd);
      
      setData(toChartData(activity));
      setLoading(false);
    }
    loadStationData();
    // stationIds is a fresh array per selection, so its contents are the key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stationId, isGroup ? stationIds.join(',') : null]);

  if (loading && !hourly) {
    return (
      <div className="bg-white rounded-2xl shadow-lg p-8">
        <div className="text-center">
          <p className="text-black">Loading station data...</p>
        </div>
      </div>
    );
  }

  // Format station address if available
  const getStationAddress = () => {
    if (!stationInfo) return '';
    const parts = [];
    if (stationInfo.address) parts.push(stationInfo.address);
    if (stationInfo.cross_street) parts.push(stationInfo.cross_street);
    return parts.join(' • ');
  };

  return (
    <div className="bg-white rounded-2xl shadow-lg overflow-hidden">
      <div className="p-4 border-b border-gray-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
        <div>
          <h2 className="text-xl font-bold text-black">
            {stationName}
          </h2>
          <p className="text-sm text-black/70">
            {isGroup ? 'Combined trips from the stations in your areas' : `Station ID: ${stationId}`}
          </p>
          {getStationAddress() && (
            <p className="text-xs text-black/60 mt-0.5">
              {getStationAddress()}
            </p>
          )}
          <p className="text-xs text-black/50 mt-1">
            {hourly ? 'Last 2 weeks by hour, Eastern Time' : 'Last 7 years of activity'}
          </p>
        </div>
        <button
          onClick={onBack}
          className="dd-btn dd-btn-primary"
        >
          {hourly ? '← All stations' : '← Back to Map'}
        </button>
      </div>
      {hourly ? (
        <>
          <HourlyBarChart data={hourlyData} />
          <p className="text-xs px-4 pb-4" style={{ color: 'var(--ink-3)' }}>
            Hourly station trips are bikeraccoon estimates from dock counts, which also count
            bikes moved by staff.
          </p>
        </>
      ) : (
      <div className="p-4">
        {data.length > 0 ? (
          <>
            <CounterChart data={data}  />
            <p className="text-xs mt-2" style={{ color: 'var(--ink-3)' }}>
              {archiveEnd ? (
                <>
                  Trips to {formatLongDate(archiveEnd)} are rider trips from the{' '}
                  <a
                    href="https://open.toronto.ca/dataset/bike-share-toronto-ridership-data/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="dd-link-accent"
                  >
                    City of Toronto ridership data
                  </a>
                  . {formatLongDate(nextDateKey(archiveEnd))}–present are bikeraccoon estimates from dock counts, which also count
                  bikes moved by staff.
                </>
              ) : (
                <>
                  All days are bikeraccoon estimates from dock counts, which also count bikes
                  moved by staff.
                </>
              )}
            </p>
          </>
        ) : (
          <p className="text-center text-black/60 py-8">
            No data available for {isGroup ? 'these stations' : 'this station'}
          </p>
        )}
      </div>
      )}
    </div>
  );
}

// Activity rows -> CounterChart points, oldest first.
function toChartData(rows) {
  return rows.map(point => ({
    date: point.datetime.split('T')[0],
    volume: point.trips,
    timestamp: new Date(point.datetime).getTime()
  })).sort((a, b) => a.timestamp - b.timestamp);
}

// "2026-09-30" -> "2026-10-01"
function nextDateKey(dateKey) {
  const d = new Date(`${dateKey}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

// "2026-09-30" -> "September 30, 2026"
function formatLongDate(dateKey) {
  return new Date(`${dateKey}T00:00:00`).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}
