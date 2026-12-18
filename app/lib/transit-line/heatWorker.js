// Draws the Next Subway Line heatmap off the main thread. A drawing takes a
// few hundred ms with a big set of lines, and on the main thread that froze
// dragging and zooming until it finished. LineMap sends the lines once, then a
// request per drawing; the worker sends back the coloured pixels and the
// per-pixel counts (for the hover tooltip).
//
// Messages in:
//   { type: 'lines', lines }
//   { type: 'draw', id, w, h, zoom, left, top, dpr, byStation, strokePx, overlapPx, radiusPx }
//     left/top: the drawing's top-left corner in Leaflet's global pixel
//     coordinates at `zoom` (layer point + pixel origin).
// Messages out:
//   { id, w, h, pixels: ArrayBuffer, counts: ArrayBuffer }  or  { id, error }
import { accumulateLines, accumulateStations, paintCounts, paintStations } from './lineHeat';

let lines = [];

// Leaflet's EPSG:3857 projection to global pixels at a (possibly fractional)
// zoom, the same numbers map.project() gives.
const MAX_LAT = 85.0511287798;
function projector(zoom, left, top, dpr) {
  const world = 256 * 2 ** zoom;
  return (lng, lat) => {
    const s = Math.sin((Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * Math.PI) / 180);
    const x = (world * (lng + 180)) / 360;
    const y = world * (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI));
    return [(x - left) * dpr, (y - top) * dpr];
  };
}

self.onmessage = (event) => {
  const m = event.data;
  if (m.type === 'lines') {
    lines = m.lines || [];
    return;
  }
  if (m.type !== 'draw') return;
  try {
    const { id, w, h, zoom, left, top, dpr, byStation, strokePx, overlapPx, radiusPx } = m;
    const project = projector(zoom, left, top, dpr);
    const { counts } = byStation
      ? accumulateStations(lines, w, h, project, radiusPx)
      : accumulateLines(lines, w, h, project, strokePx);
    const image = byStation
      ? paintStations(counts, w, h, lines.length, radiusPx)
      : paintCounts(counts, w, h, lines.length, strokePx, overlapPx);
    const pixels = image.data.buffer;
    self.postMessage({ id, w, h, pixels, counts: counts.buffer }, [pixels, counts.buffer]);
  } catch (error) {
    self.postMessage({ id: m.id, error: String(error) });
  }
};
