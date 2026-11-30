'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { cartoTileUrl, CARTO_ATTRIBUTION, CARTO_SUBDOMAINS } from '../../lib/basemapTiles';
import { ERAS, UNKNOWN_COLOR, builtAlpha, eraColor } from './eras';

const TILES = '/building-age/toronto.pmtiles';
const FIRST_YEAR = 1800;
const LAST_YEAR = 2026;

function describe(props) {
  let main = null;
  if (props.y) main = String(props.y);
  else if (props.af) main = `after ${props.af}`;
  else if (props.g) main = 'after 2003 (estimate)';
  else if (ERAS[props.e]) main = ERAS[props.e].label;
  if (props.oy) {
    return main
      ? `Building includes elements from ${props.oy}, and ${main}`
      : `Building includes elements from ${props.oy}`;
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

// The legend is also the filter: pick an era to dim the rest.
function Legend({ picked, onPick }) {
  return (
    <div>
      <div className="flex w-full" role="group" aria-label="Filter by era built">
        {ERAS.map((era, i) => {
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
            Unknown
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-3 h-3" style={{ background: STRIPE_SWATCH }} />
            Older building kept inside a newer one
          </span>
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

export default function BuildingAgeMap() {
  const elRef = useRef(null);
  const mapRef = useRef(null);
  const layerRef = useRef(null);
  const pickedRef = useRef(null);
  const yearRef = useRef(null);
  const frameRef = useRef(0);
  const [picked, setPicked] = useState(null);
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
              fill: (z, f) => eraColor(f?.props.e),
              opacity: (z, f) => {
                const p = pickedRef.current;
                return (p === null || f?.props.e === p ? 0.85 : 0.08) * builtAlpha(f.props, yearRef.current);
              },
              perFeature: true,
            }),
          },
          {
            dataLayer: 'b',
            minzoom: 14,
            symbolizer: new PolygonSymbolizer({
              fill: (z, f) => eraColor(f?.props.e),
              opacity: (z, f) => {
                const p = pickedRef.current;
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
              const p = pickedRef.current;
              // The older part stood from its own year, before the newer one.
              const y = yearRef.current;
              const shown = y === null || f.props.oy <= y ? 1 : 0;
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
        const hits = layer.queryTileFeaturesDebug(e.latlng.lng, e.latlng.lat, 1).get('');
        const layerName = map.getZoom() >= 14 ? 'b' : 'g';
        // Skip buildings the year slider has hidden.
        const visible = (props) => {
          const y = yearRef.current;
          return builtAlpha(props, y) > 0 || (props.oy && y !== null && props.oy <= y);
        };
        const f = hits?.find((h) => h.layerName === layerName && visible(h.feature.props));
        if (!f) {
          map.closeTooltip(tip);
          return;
        }
        tip.setLatLng(e.latlng).setContent(layerName === 'g' ? `Mostly ${ERAS[f.feature.props.e].label}` : describe(f.feature.props));
        if (!map.hasLayer(tip)) tip.addTo(map);
      };
      map.on('mousemove', show);
      map.on('click', show);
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
    redraw();
  }, [picked, year, redraw]);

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
        <div className="dd-kicker mb-2" style={{ color: 'var(--ink-2)' }}>Year built</div>
        <Legend picked={picked} onPick={setPicked} />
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
      <div
        ref={elRef}
        className="w-full rounded-sm overflow-hidden"
        style={{ height: 'min(78vh, 820px)', background: '#0e0e0e' }}
      />
    </div>
  );
}
