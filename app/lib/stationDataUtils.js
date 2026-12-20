// lib/stationDataUtils.js

export async function fetchStationList() {
  try {
    const response = await fetch(
      'https://api.raccoon.bike/stations?system=bike_share_toronto'
    );
    if (!response.ok) throw new Error('Failed to fetch stations');
    const data = await response.json();
    return data.data || [];
  } catch (error) {
    console.error('Error loading stations:', error);
    return [];
  }
}

// NEW: Fetch activity for ALL stations at once
export async function fetchAllStationsActivity(startDate, endDate) {
  try {
    const startStr = formatDateForAPI(startDate);
    const endStr = formatDateForAPI(endDate);
    
    // Use station=all to get all stations in one request
    const url = `https://api.raccoon.bike/activity?system=bike_share_toronto&feed=station&start=${startStr}&end=${endStr}&frequency=d&station=all&key=YIOJaaLtLdazfrG7GVwcyAybB2WfpmSaxtCUx6gxLBw`;
    
    const response = await fetch(url);
    if (!response.ok) throw new Error('Failed to fetch station activity');
    const data = await response.json();
    
    // The data will be an array with all stations' activity
    // Each item has: { station_id, datetime, trips, returns }
    return data.data || [];
  } catch (error) {
    console.error('Error loading station activity:', error);
    return [];
  }
}

// Individual station fetch (kept for the detail view).
//
// Days the City's trip archive covers come from it (see
// scripts/build-bikeshare-stations.mjs); only days after it come from
// bikeraccoon. bikeraccoon infers trips from dock counts, so it also counts
// rebalancing moves, which swamp the rider trips at some stations. Archive
// rows carry departures only, so their `returns` is null. `archiveEnd` is the
// archive's last day, or null if this station has no archive file.
export async function fetchStationActivity(stationId, startDate, endDate) {
  const archive = await fetchStationArchive(stationId);
  const archived = [];
  let raccoonStart = startDate;
  if (archive) {
    const first = formatDateKey(startDate);
    archive.trips.forEach((trips, i) => {
      const date = addDays(archive.start, i);
      if (date >= first) archived.push({ station_id: String(stationId), datetime: `${date}T00:00:00`, trips, returns: null });
    });
    const after = new Date(`${addDays(archive.end, 1)}T00:00:00`);
    if (after > raccoonStart) raccoonStart = after;
  }
  const archiveEnd = archive?.end ?? null;
  if (raccoonStart > endDate) return { rows: archived, archiveEnd };

  try {
    const startStr = formatDateForAPI(raccoonStart);
    const endStr = formatDateForAPI(endDate);
    const url = `https://api.raccoon.bike/activity?system=bike_share_toronto&feed=station&start=${startStr}&end=${endStr}&frequency=d&station=${stationId}&key=YIOJaaLtLdazfrG7GVwcyAybB2WfpmSaxtCUx6gxLBw`;

    const response = await fetch(url);
    if (!response.ok) throw new Error('Failed to fetch station activity');
    const data = await response.json();
    return { rows: archived.concat(data.data || []), archiveEnd };
  } catch (error) {
    console.error('Error loading station activity:', error);
    return { rows: archived, archiveEnd };
  }
}

// Daily trips summed over several stations, as { rows, archiveEnd } with rows
// shaped like fetchStationActivity's. Archive days come from each station's
// file as above; the days after the archive come from one station=all
// bikeraccoon request filtered to these stations, rather than one request per
// station. A station with no archive file opened after the archive ends, so
// the raccoon range covers it.
export async function fetchStationsActivity(stationIds, startDate, endDate) {
  const ids = new Set(stationIds.map(String));
  const archives = await Promise.all([...ids].map(fetchStationArchive));
  const first = formatDateKey(startDate);
  const totals = new Map();
  const add = (date, trips) => totals.set(date, (totals.get(date) || 0) + (trips || 0));

  let archiveEnd = null;
  for (const archive of archives) {
    if (!archive) continue;
    archive.trips.forEach((trips, i) => {
      const date = addDays(archive.start, i);
      if (date >= first) add(date, trips);
    });
    if (!archiveEnd || archive.end > archiveEnd) archiveEnd = archive.end;
  }

  // No archive at all (files missing): fall back to per-station requests
  // rather than asking bikeraccoon for every station over the whole range.
  if (!archiveEnd) {
    const results = await Promise.all([...ids].map((id) => fetchStationActivity(id, startDate, endDate)));
    for (const { rows } of results) rows.forEach((row) => add(row.datetime.split('T')[0], row.trips));
  } else {
    const raccoonStart = new Date(`${addDays(archiveEnd, 1)}T00:00:00`);
    if (raccoonStart <= endDate) {
      // station=all is uncompressed and covers every station (13.7 MB for
      // 81 days in Dec 2026, growing daily), so small selections ask for
      // each station on its own in parallel instead.
      const recent = ids.size <= PER_STATION_LIMIT
        ? (await Promise.all([...ids].map((id) => fetchRaccoonStation(id, raccoonStart, endDate)))).flat()
        : await fetchAllStationsActivity(raccoonStart, endDate);
      for (const row of recent) {
        if (ids.has(String(row.station_id))) add(row.datetime.split('T')[0], row.trips);
      }
    }
  }

  const rows = [...totals]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, trips]) => ({ datetime: `${date}T00:00:00`, trips, returns: null }));
  return { rows, archiveEnd };
}

// Above this many stations, one station=all request beats many single ones.
const PER_STATION_LIMIT = 50;

// One station's bikeraccoon rows for a date range, or [] on failure.
async function fetchRaccoonStation(stationId, startDate, endDate) {
  try {
    const url = `https://api.raccoon.bike/activity?system=bike_share_toronto&feed=station&start=${formatDateForAPI(startDate)}&end=${formatDateForAPI(endDate)}&frequency=d&station=${encodeURIComponent(stationId)}&key=YIOJaaLtLdazfrG7GVwcyAybB2WfpmSaxtCUx6gxLBw`;
    const response = await fetch(url);
    if (!response.ok) throw new Error('Failed to fetch station activity');
    const data = await response.json();
    return data.data || [];
  } catch (error) {
    console.error('Error loading station activity:', error);
    return [];
  }
}

// { start, end, trips } for a station, or null if the archive has no trips
// from it (e.g. a station opened since the last build).
async function fetchStationArchive(stationId) {
  try {
    const response = await fetch(`/bikeshare-stations/${encodeURIComponent(stationId)}.json`);
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

function addDays(dateKey, days) {
  const date = new Date(`${dateKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function formatDateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatDateForAPI(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}${month}${day}00`;
}