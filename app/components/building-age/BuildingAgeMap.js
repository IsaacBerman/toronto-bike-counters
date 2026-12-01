'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, X } from 'lucide-react';
import { cartoTileUrl, CARTO_ATTRIBUTION, CARTO_SUBDOMAINS } from '../../lib/basemapTiles';
import { ERAS, HEIGHTS, UNKNOWN_COLOR, builtAlpha, eraColor, heightBin, heightColor } from './eras';
import { buildingsInBoundary } from './boundaryStats';

const TILES = '/building-age/toronto.pmtiles';
const FIRST_YEAR = 1800;
const LAST_YEAR = 2026;

// Where a date came from: the `s` and `os` codes in the tiles, set by
// scripts/build-building-age.py (S_2003 = 1 ... S_OSM_SITE = 14).
const SOURCES = [
  null,
  'U of T construction dates map',
  '3D Massing (new since 2016)',
  'estimate from building height',
  'Heritage Register',
  'City building inventory',
  'Apartment Building Registration',
  'Registered Condominiums',
  'building permit',
  'Wikidata',
  'TOBuilt (ACO Toronto)',
  'Wikipedia',
  'Wikipedia',
  'building permit (new storey added)',
  'OpenStreetMap (site rebuilt since 2016)',
];

// The year the older part of a two-date building stood from.
function oldFrom(props) {
  return props.oy || ERAS[props.oe]?.from || null;
}

function describe(props, mode) {
  const text = describeDate(props);
  const main = SOURCES[props.s];
  const old = SOURCES[props.os];
  let src = null;
  if (main && old && old !== main) src = `Sources: ${old} (older part), ${main}`;
  else if (main || old) src = `Source: ${main || old}`;
  const height = mode === 'height' && props.h ? `<br>Height ${props.h} m` : '';
  return `${text}${height}${src ? `<br><span style="opacity:0.7;font-size:11px">${src}</span>` : ''}`;
}

function describeDate(props) {
  let main = null;
  if (props.y) main = String(props.y);
  else if (props.af) main = `after ${props.af}`;
  else if (props.g) main = 'after 2003 (estimate)';
  else if (ERAS[props.e]) main = ERAS[props.e].label;
  // The older part: an exact year, or only its era.
  let old = props.oy ? String(props.oy) : null;
  if (!old && ERAS[props.oe]) old = props.oe === 0 ? 'before 1901' : ERAS[props.oe].label;
  if (old) {
    return main
      ? `Building includes elements from ${old}, and ${main}`
      : `Building includes elements from ${old}`;
  }
  return main ? `Built ${main}` : 'Construction date unknown';
}

// Diagonal stripes in an era's colour, laid over a building's fill when it
// keeps an older building (a heritage facade under a newer one).
function stripeCanvas(createPattern, color) {
  return createPattern(8, 8, (canvas, ctx) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    for (const o of [-8, 0, 8]) {
      ctx.moveTo(o, 8);
      ctx.lineTo(o + 8, 0);
    }
    ctx.stroke();
  });
}

// protomaps-leaflet's PolygonSymbolizer drops its pattern when styled per
// feature, so the stripes get a minimal painter of their own.
class StripeSymbolizer {
  constructor(canvas, opacity) {
    this.canvas = canvas;
    this.opacity = opacity;
  }

  before() {}

  draw(ctx, geom, z, f) {
    const pattern = ctx.createPattern(this.canvas, 'repeat');
    if (!pattern) return;
    ctx.globalAlpha = this.opacity(f);
    ctx.fillStyle = pattern;
    ctx.beginPath();
    for (const ring of geom) {
      for (let i = 0; i < ring.length; i++) {
        if (i === 0) ctx.moveTo(ring[i].x, ring[i].y);
        else ctx.lineTo(ring[i].x, ring[i].y);
      }
    }
    ctx.fill();
  }
}

const STRIPE_SWATCH = `repeating-linear-gradient(-45deg, ${ERAS[0].color} 0 2px, ${ERAS[8].color} 2px 6px)`;

// The legend is also the filter: pick an era (or height band) to dim the rest.
function Legend({ mode, picked, onPick }) {
  const items = mode === 'height' ? HEIGHTS : ERAS;
  return (
    <div>
      <div className="flex w-full" role="group" aria-label={mode === 'height' ? 'Filter by height' : 'Filter by era built'}>
        {items.map((era, i) => {
          const on = picked === null || picked === i;
          return (
            <button
              key={era.label}
              type="button"
              onClick={() => onPick(picked === i ? null : i)}
              aria-pressed={picked === i}
              title={era.label}
              className="flex-1 text-left"
              style={{ opacity: on ? 1 : 0.35, minWidth: 0 }}
            >
              <span className="block h-3" style={{ background: era.color }} />
              <span
                className="block text-[11px] sm:text-xs mt-1 tabular-nums truncate"
                style={{ color: picked === i ? 'var(--ink)' : 'var(--ink-2)', fontWeight: picked === i ? 700 : 500 }}
              >
                {era.short}
              </span>
            </button>
          );
        })}
      </div>
      <div className="flex items-center justify-between mt-2 text-xs" style={{ color: 'var(--ink-3)' }}>
        <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-3 h-3" style={{ background: UNKNOWN_COLOR }} />
            {mode === 'height' ? 'No height' : 'Unknown'}
          </span>
          {mode === 'age' && (
            <span className="flex items-center gap-1.5">
              <span className="inline-block w-3 h-3" style={{ background: STRIPE_SWATCH }} />
              Older building kept inside a newer one
            </span>
          )}
        </span>
        {picked !== null && (
          <button type="button" className="dd-link-accent" onClick={() => onPick(null)}>
            Show all
          </button>
        )}
      </div>
    </div>
  );
}

// "Built by" slider: the map shows only what stood by the chosen year.
function YearSlider({ year, onYear, playing, onPlay }) {
  const value = year ?? LAST_YEAR;
  return (
    <div className="flex items-center gap-3 mt-4">
      <button
        type="button"
        onClick={onPlay}
        className="dd-btn dd-btn-ghost shrink-0"
        style={{ padding: '0.35rem 0.5rem' }}
        aria-label={playing ? 'Pause' : 'Play through the years'}
      >
        {playing ? <Pause size={16} /> : <Play size={16} />}
      </button>
      <input
        type="range"
        min={FIRST_YEAR}
        max={LAST_YEAR}
        step={1}
        value={value}
        onChange={(e) => {
          const v = Number(e.target.value);
          onYear(v >= LAST_YEAR ? null : v);
        }}
        className="flex-1 min-w-0"
        style={{ accentColor: 'var(--accent)' }}
        aria-label="Show buildings built by year"
      />
      <span className="text-sm tabular-nums shrink-0 text-right" style={{ width: '7.5rem', color: 'var(--ink)' }}>
        {year === null ? 'All years' : `Built by ${year}`}
      </span>
    </div>
  );
}

const pct = (n) => `${Math.round(n * 100)}%`;

// Shares of building footprint area inside a drawn boundary.
function BoundaryPanel({ result, year, mode, onClose }) {
  let body;
  if (result.status === 'loading') body = <p className="text-sm">Measuring…</p>;
  else if (result.status === 'error') body = <p className="text-sm">{result.message}</p>;
  else {
    const items = result.items;
    const total = items.reduce((s, b) => s + b.a, 0);
    if (!total) body = <p className="text-sm">No buildings inside this boundary.</p>;
    else {
      const byEra = ERAS.map((_, i) => items.reduce((s, b) => s + (b.e === i ? b.a : 0), 0));
      const dated = byEra.reduce((s, a) => s + a, 0);
      const rowItems = mode === 'height' ? HEIGHTS : ERAS;
      const byRow = mode === 'height'
        ? HEIGHTS.map((_, i) => items.reduce((s, b) => s + (heightBin(b.h) === i ? b.a : 0), 0))
        : byEra;
      const unknown = total - byRow.reduce((s, a) => s + a, 0);
      const withH = items.filter((b) => b.h);
      const hArea = withH.reduce((s, b) => s + b.a, 0);
      const avgH = hArea ? withH.reduce((s, b) => s + b.h * b.a, 0) / hArea : 0;
      let sure = 0;
      let maybe = 0;
      for (const b of items) {
        if (!ERAS[b.e] || year === null) continue;
        const alpha = builtAlpha(b, year);
        if (alpha === 1) sure += b.a;
        else if (alpha > 0) maybe += b.a;
      }
      body = (
        <>
          {year !== null && dated > 0 && (
            <p className="mb-3">
              <span className="text-2xl font-bold tabular-nums">{pct(sure / dated)}</span> built by {year}
              {maybe > 0 && (
                <span className="block text-xs" style={{ color: 'var(--ink-3)' }}>
                  up to {pct((sure + maybe) / dated)} counting buildings dated only to a range
                </span>
              )}
            </p>
          )}
          <table className="w-full text-sm tabular-nums">
            <tbody>
              {rowItems.map((era, i) => (
                <tr key={era.label}>
                  <td className="py-0.5 pr-2">
                    <span className="inline-block w-3 h-3 mr-2 align-middle" style={{ background: era.color }} />
                    {era.label}
                  </td>
                  <td className="py-0.5 w-24">
                    <span className="block h-2" style={{ width: pct(byRow[i] / total), background: era.color }} />
                  </td>
                  <td className="py-0.5 pl-2 text-right">{pct(byRow[i] / total)}</td>
                </tr>
              ))}
              <tr>
                <td className="py-0.5 pr-2">
                  <span className="inline-block w-3 h-3 mr-2 align-middle" style={{ background: UNKNOWN_COLOR }} />
                  {mode === 'height' ? 'No height' : 'Unknown'}
                </td>
                <td className="py-0.5 w-24">
                  <span className="block h-2" style={{ width: pct(unknown / total), background: UNKNOWN_COLOR }} />
                </td>
                <td className="py-0.5 pl-2 text-right">{pct(unknown / total)}</td>
              </tr>
            </tbody>
          </table>
          {avgH > 0 && (
            <p className="text-sm mt-2 tabular-nums">Average height {Math.round(avgH)} m</p>
          )}
          <p className="text-xs mt-2" style={{ color: 'var(--ink-3)' }}>
            Share of building footprint area{year !== null ? '. Built by year counts dated buildings only' : ''}.
          </p>
        </>
      );
    }
  }
  return (
    <div
      role="dialog"
      aria-label="Buildings inside your boundary"
      className="dd-panel absolute top-3 right-3 z-[1000] p-3 sm:p-4"
      style={{ width: 'min(20rem, calc(100% - 1.5rem))', maxHeight: 'calc(100% - 1.5rem)', overflowY: 'auto', color: 'var(--ink)' }}
    >
      <div className="flex items-center justify-between mb-2">
        <div className="dd-kicker" style={{ color: 'var(--ink-2)' }}>Inside your boundary</div>
        <button type="button" onClick={onClose} aria-label="Close and clear boundary" className="p-1">
          <X size={16} />
        </button>
      </div>
      {body}
    </div>
  );
}

export default function BuildingAgeMap() {
  const elRef = useRef(null);
  const mapRef = useRef(null);
  const layerRef = useRef(null);
  const pickedRef = useRef(null);
  const modeRef = useRef('age');
  const yearRef = useRef(null);
  const frameRef = useRef(0);
  const leafletRef = useRef(null);
  const drawRef = useRef(null); // { points: [latlng], group }
  const drawingRef = useRef(false);
  const [picked, setPicked] = useState(null);
  const [mode, setMode] = useState('age');
  const [drawing, setDrawing] = useState(false);
  const [pointCount, setPointCount] = useState(0);
  const [result, setResult] = useState(null);
  const [year, setYear] = useState(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const L = await import('leaflet');
      // Wait for Leaflet's stylesheet: if the map is built before it lands
      // (common on a client-side visit from the homepage), Leaflet sizes the
      // map wrong and the building layer draws nothing until a reload.
      await import('leaflet/dist/leaflet.css');
      // protomaps-leaflet extends the global L rather than importing it.
      window.L = L;
      const { leafletLayer, PolygonSymbolizer, createPattern } = await import('protomaps-leaflet');
      if (cancelled || !elRef.current || mapRef.current) return;

      const map = L.map(elRef.current, {
        center: [43.6555, -79.392],
        zoom: 15,
        minZoom: 11,
        maxZoom: 19,
        maxBounds: [[43.45, -79.9], [43.98, -78.9]],
        zoomSnap: 0.5,
      });
      mapRef.current = map;
      leafletRef.current = L;

      L.tileLayer(cartoTileUrl('dark_nolabels'), {
        attribution: CARTO_ATTRIBUTION,
        subdomains: CARTO_SUBDOMAINS,
        maxZoom: 20,
      }).addTo(map);

      const layer = leafletLayer({
        url: TILES,
        maxDataZoom: 16,
        attribution: 'City of Toronto · U of T Map & Data Library',
        paintRules: [
          // Zoomed out: an 80 m grid coloured by each cell's main era.
          {
            dataLayer: 'g',
            maxzoom: 13,
            symbolizer: new PolygonSymbolizer({
              fill: (z, f) => (modeRef.current === 'height' ? heightColor(f?.props.h) : eraColor(f?.props.e)),
              opacity: (z, f) => {
                const p = pickedRef.current;
                if (modeRef.current === 'height') {
                  if (!f?.props.h) return 0;
                  return (p === null || heightBin(f.props.h) === p ? 0.85 : 0.08) * builtAlpha(f.props, yearRef.current);
                }
                if (!(f?.props.e >= 0)) return 0;
                return (p === null || f?.props.e === p ? 0.85 : 0.08) * builtAlpha(f.props, yearRef.current);
              },
              perFeature: true,
            }),
          },
          {
            dataLayer: 'b',
            minzoom: 14,
            symbolizer: new PolygonSymbolizer({
              fill: (z, f) => (modeRef.current === 'height' ? heightColor(f?.props.h) : eraColor(f?.props.e)),
              opacity: (z, f) => {
                const p = pickedRef.current;
                if (modeRef.current === 'height') {
                  const b = heightBin(f?.props.h);
                  return (p === null || b === p || b < 0 ? 1 : 0.12) * builtAlpha(f.props, yearRef.current);
                }
                return (p === null || f?.props.e === p || f?.props.oe === p || f?.props.e < 0 ? 1 : 0.12) * builtAlpha(f.props, yearRef.current);
              },
              perFeature: true,
            }),
          },
          // Stripes of the original building's era, one rule per era.
          ...ERAS.map((era, i) => ({
            dataLayer: 'b',
            minzoom: 14,
            filter: (z, f) => f.props.oe === i,
            symbolizer: new StripeSymbolizer(stripeCanvas(createPattern, era.color), (f) => {
              if (modeRef.current === 'height') return 0;
              const p = pickedRef.current;
              // The older part stood from its own year, before the newer one.
              const y = yearRef.current;
              const shown = y === null || oldFrom(f.props) <= y ? 1 : 0;
              return (p === null || f?.props.e === p || f?.props.oe === p ? 1 : 0.12) * shown;
            }),
          })),
        ],
        labelRules: [],
      });
      layer.addTo(map);
      layerRef.current = layer;
      // Once on screen, size the map to its container and draw the buildings.
      requestAnimationFrame(() => {
        if (cancelled) return;
        map.invalidateSize();
        layer.rerenderTiles();
      });

      // Street names above the buildings.
      map.createPane('labels');
      map.getPane('labels').style.zIndex = 450;
      map.getPane('labels').style.pointerEvents = 'none';
      L.tileLayer(cartoTileUrl('dark_only_labels'), {
        subdomains: CARTO_SUBDOMAINS,
        pane: 'labels',
        maxZoom: 20,
      }).addTo(map);

      const tip = L.tooltip({ direction: 'top', offset: [0, -6], opacity: 1 });
      const show = (e) => {
        if (drawingRef.current) return;
        const hits = layer.queryTileFeaturesDebug(e.latlng.lng, e.latlng.lat, 1).get('');
        const layerName = map.getZoom() >= 14 ? 'b' : 'g';
        // Skip buildings the year slider has hidden.
        const visible = (props) => {
          const y = yearRef.current;
          const from = oldFrom(props);
          return builtAlpha(props, y) > 0 || (from && y !== null && from <= y);
        };
        const f = hits?.find((h) => h.layerName === layerName && visible(h.feature.props));
        if (!f) {
          map.closeTooltip(tip);
          return;
        }
        const fp = f.feature.props;
        let content;
        if (layerName === 'b') content = describe(fp, modeRef.current);
        else if (modeRef.current === 'height') content = fp.h ? `Average height ${fp.h} m` : null;
        else content = ERAS[fp.e] ? `Mostly ${ERAS[fp.e].label}` : null;
        if (!content) {
          map.closeTooltip(tip);
          return;
        }
        tip.setLatLng(e.latlng).setContent(content);
        if (!map.hasLayer(tip)) tip.addTo(map);
      };
      map.on('mousemove', show);
      map.on('click', (e) => {
        if (drawingRef.current) addPointRef.current(e.latlng);
        else show(e);
      });
      map.on('dblclick', () => {
        if (drawingRef.current) finishRef.current();
      });
      map.on('mouseout', () => map.closeTooltip(tip));

      if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(() => map.invalidateSize());
        ro.observe(elRef.current);
      }
    })();
    return () => {
      cancelled = true;
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
  }, []);

  // --- drawing a boundary ---------------------------------------------------
  const addPointRef = useRef(() => {});
  const finishRef = useRef(() => {});

  const clearDrawing = useCallback(() => {
    drawRef.current?.group.remove();
    drawRef.current = null;
    setPointCount(0);
  }, []);

  const startDrawing = () => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!L || !map) return;
    clearDrawing();
    setResult(null);
    drawRef.current = { points: [], group: L.layerGroup().addTo(map) };
    drawingRef.current = true;
    setDrawing(true);
    map.doubleClickZoom.disable();
    map.getContainer().style.cursor = 'crosshair';
    map.closeTooltip();
  };

  const stopDrawing = useCallback(() => {
    drawingRef.current = false;
    setDrawing(false);
    const map = mapRef.current;
    if (map) {
      map.doubleClickZoom.enable();
      map.getContainer().style.cursor = '';
    }
  }, []);

  const redrawShape = (closed) => {
    const L = leafletRef.current;
    const d = drawRef.current;
    d.group.clearLayers();
    const style = { color: '#ffffff', weight: 2, dashArray: closed ? null : '4 4', fillOpacity: closed ? 0.06 : 0, interactive: false };
    if (closed) L.polygon(d.points, style).addTo(d.group);
    else L.polyline(d.points, style).addTo(d.group);
    if (closed) return;
    d.points.forEach((p, i) => {
      const m = L.circleMarker(p, { radius: i === 0 ? 6 : 4, color: '#ffffff', weight: 2, fillColor: '#111', fillOpacity: 1, bubblingMouseEvents: false });
      // Clicking the first point closes the shape.
      if (i === 0) m.on('click', (e) => {
        L.DomEvent.stop(e);
        finishRef.current();
      });
      m.addTo(d.group);
    });
  };

  addPointRef.current = (latlng) => {
    const d = drawRef.current;
    const map = mapRef.current;
    if (!d || !map) return;
    // A double-click also sends two clicks: ignore repeats on the same spot.
    const last = d.points[d.points.length - 1];
    if (last && map.latLngToContainerPoint(last).distanceTo(map.latLngToContainerPoint(latlng)) < 6) return;
    d.points.push(latlng);
    setPointCount(d.points.length);
    redrawShape(false);
  };

  finishRef.current = async () => {
    const d = drawRef.current;
    if (!d || d.points.length < 3) return;
    stopDrawing();
    redrawShape(true);
    setResult({ status: 'loading' });
    try {
      const items = await buildingsInBoundary(TILES, d.points.map((p) => [p.lng, p.lat]));
      if (drawRef.current === d) setResult({ status: 'done', items });
    } catch (err) {
      if (drawRef.current !== d) return;
      setResult({
        status: 'error',
        message: err.message === 'too big' ? 'That area is too large. Draw a smaller boundary.' : 'Could not read the buildings. Try again.',
      });
    }
  };

  const cancelBoundary = () => {
    stopDrawing();
    clearDrawing();
    setResult(null);
  };

  useEffect(() => {
    if (!drawing) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') cancelBoundary();
      if (e.key === 'Enter') finishRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Redraw at most once a frame while the slider is dragged or playing.
  const redraw = useCallback(() => {
    if (frameRef.current) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = 0;
      layerRef.current?.rerenderTiles();
    });
  }, []);

  useEffect(() => {
    pickedRef.current = picked;
    yearRef.current = year;
    modeRef.current = mode;
    redraw();
  }, [picked, year, mode, redraw]);

  useEffect(() => {
    if (!playing) return undefined;
    const id = setInterval(() => {
      setYear((y) => {
        const next = (y ?? FIRST_YEAR - 2) + 2;
        if (next >= LAST_YEAR) {
          setPlaying(false);
          return null;
        }
        return next;
      });
    }, 150);
    return () => clearInterval(id);
  }, [playing]);

  const togglePlay = () => {
    if (!playing && year === null) setYear(FIRST_YEAR);
    setPlaying((p) => !p);
  };

  return (
    <div>
      <div className="dd-panel p-3 sm:p-4 mb-3">
        <div className="flex gap-4 mb-2" role="group" aria-label="Colour buildings by">
          {[['age', 'Year built'], ['height', 'Height']].map(([m, label]) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => {
                setMode(m);
                setPicked(null);
              }}
              className="dd-kicker"
              style={{
                color: mode === m ? 'var(--ink)' : 'var(--ink-3)',
                borderBottom: mode === m ? '2px solid var(--ink)' : '2px solid transparent',
                paddingBottom: 2,
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <Legend mode={mode} picked={picked} onPick={setPicked} />
        <YearSlider
          year={year}
          onYear={(y) => {
            setPlaying(false);
            setYear(y);
          }}
          playing={playing}
          onPlay={togglePlay}
        />
      </div>
      <div className="relative">
        <div
          ref={elRef}
          className="w-full rounded-sm overflow-hidden"
          style={{ height: 'min(78vh, 820px)', background: '#0e0e0e' }}
        />
        {result && <BoundaryPanel result={result} year={year} mode={mode} onClose={cancelBoundary} />}
      </div>
      <div className="flex flex-wrap items-center gap-3 mt-3 text-sm" style={{ color: 'var(--ink-3)' }}>
        {drawing ? (
          <>
            <button type="button" className="dd-btn dd-btn-primary" onClick={() => finishRef.current()} disabled={pointCount < 3}>
              Finish boundary
            </button>
            <button type="button" className="dd-btn dd-btn-ghost" onClick={cancelBoundary}>
              Cancel
            </button>
            <span>Click the map to add points. Click the first point or double-click to finish.</span>
          </>
        ) : (
          <>
            <button type="button" className="dd-btn dd-btn-primary" onClick={startDrawing}>
              {result ? 'Draw a new boundary' : 'Draw a boundary'}
            </button>
            {result && (
              <button type="button" className="dd-btn dd-btn-ghost" onClick={cancelBoundary}>
                Clear
              </button>
            )}
            {!result && <span>See what share of the buildings inside it come from each period.</span>}
          </>
        )}
      </div>
    </div>
  );
}
