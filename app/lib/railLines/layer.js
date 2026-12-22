// Rail lines drawn on the city maps, from the static files that
// scripts/rail-lines/build.mjs makes from OpenStreetMap (public/rail-lines/).
// It replaces OpenRailwayMap's tile overlay, which had to go through our own
// tile proxy and was most of the site's function cost. A city's file is one
// static download (no function runs), and the lines stay sharp at every zoom.
// Cities without a file (outside the most-used ones) show no rail lines.
//
// File format: { s, t, r } for rapid transit (subway, light rail, monorail),
// streetcar/tram, and mainline rail; each a list of lines, each line a flat
// [lng, lat, lng, lat, …] array.
import { RAIL_LINE_CITIES } from './cities';

const files = new Map(); // slug -> Promise of the parsed file (or null)

function loadFile(slug) {
  if (!RAIL_LINE_CITIES.has(slug)) return Promise.resolve(null);
  if (!files.has(slug)) {
    const request = fetch(`/rail-lines/${slug}.json`)
      .then((res) => (res.ok ? res.json() : null))
      .catch(() => null);
    files.set(slug, request);
    // Let a failed download be tried again next time.
    request.then((data) => data || files.delete(slug));
  }
  return files.get(slug);
}

function toLatLngs(lines) {
  return lines.map((flat) => {
    const out = new Array(flat.length / 2);
    for (let i = 0; i < flat.length; i += 2) out[i / 2] = [flat[i + 1], flat[i]];
    return out;
  });
}

// Looks, meant to sit in the basemap rather than on it: cool greys close to
// CARTO's own road and label colours, thin, round-ended like the basemap's
// lines. 'reference': rapid transit a little darker and heavier, streetcars
// lighter, mainline rail dashed (the usual railway look) so it isn't read as a
// road. 'tinted': the Next Subway Line results map, where everything is one
// blue-slate so no rail line reads as one more submitted line in the heat
// colours. Weights are at zoom 12 and scale with zoom (see widthAt).
const LOOKS = {
  reference: {
    s: { color: '#6b7a8f', weight: 1.6, opacity: 0.55 },
    t: { color: '#8a96a6', weight: 1, opacity: 0.5 },
    r: { color: '#8f949c', weight: 1, opacity: 0.55, dashArray: '5 4' },
  },
  tinted: {
    s: { color: '#5a77a3', weight: 1.6, opacity: 0.55 },
    t: { color: '#5a77a3', weight: 1, opacity: 0.45 },
    r: { color: '#5a77a3', weight: 1, opacity: 0.45, dashArray: '5 4' },
  },
};
const CLOSE_ZOOM = 13.5;

// Thinner zoomed out, where lines bunch together (Manhattan's parallel
// tracks merged into one thick band), heavier zoomed in: x0.6 at zoom 10 or
// less, x1 at 12, x1.6 at 15 or more.
function widthAt(zoom) {
  if (zoom <= 10) return 0.6;
  if (zoom <= 12) return 0.6 + ((zoom - 10) / 2) * 0.4;
  return Math.min(1.6, 1 + ((zoom - 12) / 3) * 0.6);
}

/**
 * Adds the city's rail lines to a Leaflet map, under the heatmap and drawn
 * shapes. Returns { setLook(look), remove() }; safe to call remove() before
 * the file has loaded. Draw order: rail, then tram, then rapid transit on top.
 */
export function addRailLines(L, map, slug, look = 'reference') {
  if (!map.getPane('rail')) {
    // Between the basemap tiles (200) and every heatmap and overlay pane.
    const pane = map.createPane('rail');
    pane.style.zIndex = 250;
    pane.style.pointerEvents = 'none';
  }
  let removed = false;
  let current = look;
  let layers = null;
  const renderer = L.canvas({ pane: 'rail', padding: 0.5 });

  function styleFor(kind) {
    const base = LOOKS[current]?.[kind] || LOOKS.reference[kind];
    const zoom = map.getZoom();
    const style = { ...base, weight: base.weight * widthAt(zoom), lineCap: 'round', lineJoin: 'round' };
    if (current === 'tinted' && zoom >= CLOSE_ZOOM) style.opacity = Math.min(1, base.opacity + 0.15);
    return style;
  }
  function restyle() {
    if (!layers) return;
    for (const [kind, layer] of Object.entries(layers)) layer.setStyle(styleFor(kind));
  }

  loadFile(slug).then((data) => {
    if (removed || !data) return;
    layers = {};
    for (const kind of ['r', 't', 's']) {
      if (!data[kind]?.length) continue;
      layers[kind] = L.polyline(toLatLngs(data[kind]), {
        ...styleFor(kind),
        pane: 'rail',
        renderer,
        interactive: false,
        smoothFactor: 1,
      }).addTo(map);
    }
  });
  map.on('zoomend', restyle);

  return {
    setLook(next) {
      current = next;
      restyle();
    },
    remove() {
      removed = true;
      map.off('zoomend', restyle);
      if (layers) for (const layer of Object.values(layers)) layer.remove();
      layers = null;
    },
  };
}
