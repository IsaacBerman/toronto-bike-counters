// Shared, dependency-free line helpers for "Draw the Next Subway Line". Safe
// to import on the client and the server.
//
// A submission is ONE line: an ordered list of stations. Lines are stored as
// drawn ([lng, lat], 5 decimals, about 1 m) and sent to the browser all at
// once, delta-encoded as integers, so the heatmap and every filter on it are
// computed client-side from a single cached response.

export const MIN_STATIONS = 2;
export const MAX_STATIONS = 60;
// Longer than any real line (Line 1 is ~38 km; the longest metro lines in the
// world are ~70 km). Anything past this is a scribble, not a proposal.
export const MAX_LINE_KM = 150;

const SCALE = 1e5;

export const round5 = (n) => Math.round(n * SCALE) / SCALE;

// [[lng, lat], ...] -> [x0, y0, dx1, dy1, ...] in 1e-5 degree integers.
export function encodeLine(coords) {
  const out = [];
  let px = 0;
  let py = 0;
  for (const [lng, lat] of coords) {
    const x = Math.round(lng * SCALE);
    const y = Math.round(lat * SCALE);
    out.push(x - px, y - py);
    px = x;
    py = y;
  }
  return out;
}

export function decodeLine(encoded) {
  const coords = [];
  let x = 0;
  let y = 0;
  for (let i = 0; i + 1 < encoded.length; i += 2) {
    x += encoded[i];
    y += encoded[i + 1];
    coords.push([x / SCALE, y / SCALE]);
  }
  return coords;
}

// Great-circle length of [[lng, lat], ...] in km.
export function lineLengthKm(coords) {
  let km = 0;
  for (let i = 1; i < coords.length; i++) {
    const [lng1, lat1] = coords[i - 1];
    const [lng2, lat2] = coords[i];
    const toRad = Math.PI / 180;
    const dLat = (lat2 - lat1) * toRad;
    const dLng = (lng2 - lng1) * toRad;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) ** 2;
    km += 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(a)));
  }
  return km;
}

// Drawn stations arrive from the client as [lat, lng] (Leaflet order).
// Returns the line as [[lng, lat], ...] rounded to storage precision, or null
// when the input isn't a usable line.
export function stationsToLine(stations) {
  if (!Array.isArray(stations)) return null;
  if (stations.length < MIN_STATIONS || stations.length > MAX_STATIONS) return null;
  const coords = [];
  for (const point of stations) {
    if (!Array.isArray(point) || point.length !== 2) return null;
    const [lat, lng] = point;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
    const next = [round5(lng), round5(lat)];
    const prev = coords[coords.length - 1];
    // Two taps on the same spot add nothing to a line.
    if (prev && prev[0] === next[0] && prev[1] === next[1]) continue;
    coords.push(next);
  }
  return coords.length >= MIN_STATIONS ? coords : null;
}
