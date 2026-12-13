// The site's own basemap: CARTO's vector tiles (OpenMapTiles schema) drawn in
// the site's colours with protomaps-leaflet, so every map sits on the same
// paper, ink and line colours as the pages around it.
//
// Same key and free tier as the raster tiles (see basemapTiles.js). Tiles stop
// at z14 and are overzoomed past it.
//
// Not used by Building Age (it wants a dark map) or the downtown-definer
// family, whose share cards composite raster tiles in canvasRender.js.
import { CARTO_ATTRIBUTION, CARTO_KEY_QUERY } from './basemapTiles';

const TILE_URL = `https://tiles.basemaps.cartocdn.com/vectortiles/carto.streets/v1/{z}/{x}/{y}.mvt${CARTO_KEY_QUERY}`;

export const BASEMAP_COLORS = {
  land: '#f3f2ec',
  water: '#cfd9da',
  park: '#e2e6d3',
  wood: '#d9e0c9',
  grey: '#eae8e0',
  building: '#e9e6dc',
  road: '#ffffff',
  casing: '#dcd9cd',
  motorwayCasing: '#c9c4b3',
  rail: '#bebbb0',
  path: '#d3d0c3',
  label: '#57554b',
  labelFaint: '#8a887c',
  waterLabel: '#6c858a',
};

// Width that grows with zoom, interpolated between [zoom, px] stops.
const ramp = (stops) => (z) => {
  if (z <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    const [z1, w1] = stops[i];
    const [z0, w0] = stops[i - 1];
    if (z <= z1) return w0 * (w1 / w0) ** ((z - z0) / (z1 - z0));
  }
  return stops[stops.length - 1][1];
};

const MAJOR = new Set(['primary', 'secondary', 'trunk']);
const isClass = (...names) => (z, f) => names.includes(f.props.class);

function fontFamily() {
  if (typeof document === 'undefined') return 'sans-serif';
  const v = getComputedStyle(document.documentElement).getPropertyValue('--font-libre-franklin').trim();
  return v ? `${v}, sans-serif` : 'system-ui, sans-serif';
}

function rules(P) {
  const { PolygonSymbolizer, LineSymbolizer, CenteredTextSymbolizer, LineLabelSymbolizer } = P;
  const C = BASEMAP_COLORS;
  const family = fontFamily();

  const road = (classes, minzoom, stops, color = C.road) => ({
    dataLayer: 'transportation',
    minzoom,
    filter: (z, f) => classes.includes(f.props.class) && f.props.brunnel !== 'tunnel',
    symbolizer: new LineSymbolizer({ color, width: ramp(stops), lineCap: 'round', lineJoin: 'round' }),
  });
  const casing = (classes, minzoom, stops, color = C.casing) => ({
    dataLayer: 'transportation',
    minzoom,
    filter: (z, f) => classes.includes(f.props.class) && f.props.brunnel !== 'tunnel',
    symbolizer: new LineSymbolizer({
      color,
      width: (z) => ramp(stops)(z) + (z >= 13 ? 2 : 1.2),
      lineCap: 'round',
      lineJoin: 'round',
    }),
  });

  const paintRules = [
    { dataLayer: 'landcover', filter: isClass('wood', 'forest'), symbolizer: new PolygonSymbolizer({ fill: C.wood }) },
    { dataLayer: 'landcover', filter: isClass('grass', 'farmland', 'wetland'), symbolizer: new PolygonSymbolizer({ fill: C.park }) },
    { dataLayer: 'park', symbolizer: new PolygonSymbolizer({ fill: C.park }) },
    {
      dataLayer: 'landuse',
      filter: isClass('cemetery', 'pitch', 'playground', 'stadium'),
      symbolizer: new PolygonSymbolizer({ fill: C.park }),
    },
    {
      dataLayer: 'landuse',
      filter: isClass('industrial', 'railway', 'hospital', 'school', 'university', 'college'),
      symbolizer: new PolygonSymbolizer({ fill: C.grey }),
    },
    { dataLayer: 'water', symbolizer: new PolygonSymbolizer({ fill: C.water }) },
    {
      dataLayer: 'waterway',
      minzoom: 12,
      symbolizer: new LineSymbolizer({ color: C.water, width: ramp([[12, 1], [16, 3]]) }),
    },
    { dataLayer: 'building', minzoom: 15, symbolizer: new PolygonSymbolizer({ fill: C.building }) },

    // Casings first, then fills, minor to major.
    casing(['minor', 'service'], 14, [[14, 1.5], [18, 10]]),
    casing(['tertiary'], 12, [[12, 1], [18, 12]]),
    casing(['primary', 'secondary', 'trunk'], 10, [[10, 0.8], [18, 16]]),
    casing(['motorway'], 8, [[8, 0.8], [18, 18]], C.motorwayCasing),
    road(['minor', 'service'], 13, [[13, 0.6], [18, 10]]),
    road(['tertiary'], 11, [[11, 0.6], [18, 12]]),
    road(['primary', 'secondary', 'trunk'], 9, [[9, 0.5], [18, 16]]),
    road(['motorway'], 7, [[7, 0.6], [18, 18]]),
    {
      dataLayer: 'transportation',
      minzoom: 15,
      filter: isClass('path', 'track'),
      symbolizer: new LineSymbolizer({ color: C.path, width: 1, dash: [3, 2] }),
    },
    {
      dataLayer: 'transportation',
      minzoom: 10,
      // Mainline rail only. Streetcar track (class transit) runs down the
      // middle of streets and would draw over them.
      filter: (z, f) => f.props.class === 'rail' && f.props.brunnel !== 'tunnel' && f.props.service == null,
      symbolizer: new LineSymbolizer({ color: C.rail, width: ramp([[10, 0.6], [16, 1.5]]) }),
    },
  ];

  const halo = { stroke: C.land, width: 2.5 };
  const labelRules = [
    {
      dataLayer: 'place',
      filter: isClass('city', 'town'),
      maxzoom: 11,
      symbolizer: new CenteredTextSymbolizer({
        fontFamily: family, fontWeight: 700, fontSize: 13, fill: C.label, ...halo,
      }),
    },
    {
      dataLayer: 'place',
      minzoom: 12,
      filter: isClass('suburb', 'neighbourhood', 'quarter'),
      symbolizer: new CenteredTextSymbolizer({
        fontFamily: family,
        fontWeight: 600,
        fontSize: 10,
        letterSpacing: 1,
        textTransform: 'uppercase',
        fill: C.labelFaint,
        ...halo,
      }),
      sort: (a, b) => (a.rank ?? 9) - (b.rank ?? 9),
    },
    {
      dataLayer: 'water_name',
      symbolizer: new CenteredTextSymbolizer({
        fontFamily: family, fontWeight: 500, fontSize: 11, fontStyle: 'italic', fill: C.waterLabel, stroke: C.water, width: 2,
      }),
    },
    {
      dataLayer: 'transportation_name',
      minzoom: 12,
      filter: (z, f) => MAJOR.has(f.props.class) || f.props.class === 'motorway' || (z >= 14 && ['tertiary', 'minor'].includes(f.props.class)),
      symbolizer: new LineLabelSymbolizer({
        fontFamily: family, fontWeight: 500, fontSize: 10.5, fill: C.label, stroke: '#ffffff', width: 2.5,
      }),
    },
  ];
  return { paintRules, labelRules };
}

// Adds the basemap to a Leaflet map. Loads protomaps-leaflet on demand, so
// this returns before the layer is on the map.
//   labels: 'inline' draws place and street names into the base layer;
//           'above' puts them on their own pane over the data (z 450), for
//           maps whose fills would otherwise cover them.
export async function addBasemap(L, map, { labels = 'inline' } = {}) {
  let removed = false;
  map.once('unload', () => { removed = true; });
  if (typeof window !== 'undefined' && !window.L) window.L = L.default || L;
  const P = await import('protomaps-leaflet');
  if (removed) return null;
  const { paintRules, labelRules } = rules(P);
  const common = { url: TILE_URL, maxDataZoom: 14, maxZoom: 20 };

  const base = P.leafletLayer({
    ...common,
    attribution: CARTO_ATTRIBUTION,
    backgroundColor: BASEMAP_COLORS.land,
    paintRules,
    labelRules: labels === 'inline' ? labelRules : [],
  });
  base.addTo(map);

  let top = null;
  if (labels === 'above') {
    if (!map.getPane('basemap-labels')) {
      map.createPane('basemap-labels');
      // Above the overlay pane (400), below markers (600) and tooltips (650).
      map.getPane('basemap-labels').style.zIndex = 450;
      map.getPane('basemap-labels').style.pointerEvents = 'none';
    }
    // Same credit as the base layer, so Leaflet lists it once.
    top = P.leafletLayer({ ...common, attribution: CARTO_ATTRIBUTION, pane: 'basemap-labels', paintRules: [], labelRules });
    top.addTo(map);
  }
  return { base, labels: top };
}
