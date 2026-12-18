'use client';

import { useEffect, useRef, useState } from 'react';
import { cartoTileUrl, CARTO_ATTRIBUTION, CARTO_SUBDOMAINS } from '../../lib/basemapTiles';
import {
  accumulateLines,
  accumulateStations,
  paintCounts,
  overlapWidthPx,
  paintStations,
  stationRadiusPx,
  STATION_RADIUS_M,
  strokeWidthPx,
  metersPerPixelAt,
} from '../../lib/transit-line/lineHeat';
import { RAIL_TILE_URL, RAIL_ATTRIBUTION, RAIL_MAX_ZOOM } from '../../lib/railTiles';

// The basemap for this tool: CARTO's light style, so a yellow-to-red heatmap
// isn't competing with Voyager's coloured highways. Raster, like the rest of
// the drawing tools, because the share card composites the same tiles.
export const LINE_BASEMAP_STYLE = 'light_all';

const LINE_COLOR = '#2563eb';
// How long the map must be still before the heatmap redraws (see below).
const SETTLE_MS = 300;

// A Leaflet map for "Draw the Next Subway Line". Shows the city boundary and
// existing rail (OpenRailwayMap) for reference, then one of:
//   - 'drawing': the line being drawn. Tap to add a station at the end; drag a
//     station to move it (`stations`, `onMapClick`, `onStationMove`).
//   - 'heat': everyone's lines counted into a heatmap (`lines`), with the
//     visitor's own line on top when given (`yourLine`). `heatView` picks
//     what's counted: 'lines' (where lines run) or 'stations' (where they stop).
export default function LineMap({ boundary, bbox, mode, stations, onMapClick, onStationMove, lines, yourLine, heatLabel, heatView = 'lines', className }) {
  const mapRef = useRef(null);
  const leafletMapRef = useRef(null);
  const leafletRef = useRef(null);
  const boundaryLayerRef = useRef(null);
  const drawLayerRef = useRef(null);
  const yourLayerRef = useRef(null);
  const heatRef = useRef(null); // { canvas, counts, width, origin, dpr }
  // The previous heatmap, left showing until its replacement is drawn.
  const staleHeatRef = useRef(null);
  const railLayerRef = useRef(null);
  const onMapClickRef = useRef(onMapClick);
  const onStationMoveRef = useRef(onStationMove);
  const heatLabelRef = useRef(heatLabel);
  const initialBboxRef = useRef(bbox);
  const [mapReady, setMapReady] = useState(false);

  useEffect(() => {
    onMapClickRef.current = onMapClick;
    onStationMoveRef.current = onStationMove;
    heatLabelRef.current = heatLabel;
  }, [onMapClick, onStationMove, heatLabel]);

  // Init map once.
  useEffect(() => {
    let cancelled = false;
    import('leaflet').then((L) => {
      import('leaflet/dist/leaflet.css');
      if (cancelled || !mapRef.current || leafletMapRef.current) return;

      const map = L.map(mapRef.current, { zoomSnap: 0.25 });
      const frame = initialBboxRef.current;
      if (frame) {
        const [minLng, minLat, maxLng, maxLat] = frame;
        map.fitBounds([[minLat, minLng], [maxLat, maxLng]]);
      } else {
        map.setView([43.6532, -79.3832], 11);
      }
      L.tileLayer(cartoTileUrl(LINE_BASEMAP_STYLE), {
        attribution: CARTO_ATTRIBUTION,
        subdomains: CARTO_SUBDOMAINS,
        maxZoom: 20,
      }).addTo(map);
      railLayerRef.current = L.tileLayer(RAIL_TILE_URL, {
        attribution: RAIL_ATTRIBUTION,
        maxZoom: RAIL_MAX_ZOOM,
        opacity: 0.3,
      }).addTo(map);

      // The heatmap sits between the tiles (200) and the vector overlays (400),
      // so the boundary and your own line always draw on top of it.
      const heatPane = map.createPane('lineHeat');
      heatPane.style.zIndex = 350;
      heatPane.style.pointerEvents = 'none';

      map.on('click', (e) => onMapClickRef.current?.([e.latlng.lat, e.latlng.lng]));

      // Leaflet drops wheel input that arrives during a zoom animation (about
      // 250 ms), so with a scroll wheel most notches of a quick spin were
      // lost and the zoom lagged, then lurched. Hold that input and apply it
      // as soon as the animation ends instead.
      const wheel = map.scrollWheelZoom;
      const performZoom = wheel._performZoom;
      wheel._performZoom = function deferWhileAnimating() {
        if (map._animatingZoom) {
          clearTimeout(this._timer);
          this._timer = setTimeout(() => this._performZoom(), 30);
          return;
        }
        performZoom.call(this);
      };

      leafletRef.current = L;
      leafletMapRef.current = map;
      setMapReady(true);

      if (typeof ResizeObserver !== 'undefined' && mapRef.current) {
        const ro = new ResizeObserver(() => leafletMapRef.current?.invalidateSize());
        ro.observe(mapRef.current);
        map.once('unload', () => ro.disconnect());
      }
    });
    return () => {
      cancelled = true;
      if (leafletMapRef.current) {
        leafletMapRef.current.remove();
        leafletMapRef.current = null;
      }
      setMapReady(false);
    };
  }, []);

  // The rail overlay keeps its colours while drawing, where telling existing
  // subway lines from mainline rail matters. On the results map it's tinted
  // one blue-slate instead: OpenRailwayMap draws mainline rail in orange,
  // which reads as one more submitted line under the heatmap, and blue is
  // both the opposite of the heat colours and clearly not the basemap's grey
  // roads. Zoomed in, where the overlay is mostly streetcar tracks down the
  // middle of streets, the tint gets stronger so the tracks still stand out.
  useEffect(() => {
    const map = leafletMapRef.current;
    const rail = railLayerRef.current;
    if (!map || !rail) return undefined;
    const tint = 'grayscale(1) sepia(1) hue-rotate(175deg)';
    function style() {
      if (mode !== 'heat') {
        rail.setOpacity(0.3);
        rail.getContainer().style.filter = '';
        return;
      }
      const close = map.getZoom() >= 13.5;
      rail.setOpacity(close ? 0.45 : 0.35);
      rail.getContainer().style.filter = close
        ? `${tint} saturate(3) brightness(0.65)`
        : `${tint} saturate(2.2) brightness(0.8)`;
    }
    style();
    map.on('zoomend', style);
    return () => map.off('zoomend', style);
  }, [mode, mapReady]);

  // Boundary + fit.
  useEffect(() => {
    const L = leafletRef.current;
    const map = leafletMapRef.current;
    if (!L || !map || !boundary) return;
    if (boundaryLayerRef.current) boundaryLayerRef.current.remove();
    boundaryLayerRef.current = L.geoJSON(boundary, {
      style: { color: '#334155', weight: 2, fillOpacity: 0.03, interactive: false },
    }).addTo(map);
    if (bbox) {
      const [minLng, minLat, maxLng, maxLat] = bbox;
      map.fitBounds([[minLat, minLng], [maxLat, maxLng]]);
    }
  }, [boundary, bbox, mapReady]);

  // The line being drawn: one polyline, a dot per station, the last one
  // highlighted so it's clear where the next tap will connect from.
  useEffect(() => {
    const L = leafletRef.current;
    const map = leafletMapRef.current;
    if (!L || !map) return;
    if (drawLayerRef.current) {
      drawLayerRef.current.remove();
      drawLayerRef.current = null;
    }
    if (mode !== 'drawing' || !stations?.length) return;

    const group = L.layerGroup();
    const casing = L.polyline(stations, { color: '#ffffff', weight: 9, opacity: 0.9, interactive: false }).addTo(group);
    const line = L.polyline(stations, { color: LINE_COLOR, weight: 5, interactive: false }).addTo(group);
    const markers = [];
    stations.forEach((point, index) => {
      const isLast = index === stations.length - 1;
      const size = isLast ? 18 : 14;
      const icon = L.divIcon({
        className: 'dd-vertex',
        html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${isLast ? '#fbbf24' : '#ffffff'};border:3px solid ${LINE_COLOR};box-sizing:border-box;cursor:grab;"></div>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
      });
      const marker = L.marker(point, { icon, draggable: true, autoPan: true, keyboard: false });
      marker.on('drag', () => {
        const latlngs = markers.map((m) => m.getLatLng());
        line.setLatLngs(latlngs);
        casing.setLatLngs(latlngs);
      });
      marker.on('dragend', () => {
        const ll = marker.getLatLng();
        onStationMoveRef.current?.(index, [ll.lat, ll.lng]);
      });
      marker.addTo(group);
      markers.push(marker);
    });
    group.addTo(map);
    drawLayerRef.current = group;
  }, [mode, stations, mapReady]);

  // Your own line over the heatmap: thin, with a white casing so it reads on
  // top of any heat colour.
  useEffect(() => {
    const L = leafletRef.current;
    const map = leafletMapRef.current;
    if (!L || !map) return;
    if (yourLayerRef.current) {
      yourLayerRef.current.remove();
      yourLayerRef.current = null;
    }
    if (mode !== 'heat' || !yourLine || yourLine.length < 2) return;
    const latlngs = yourLine.map(([lng, lat]) => [lat, lng]);
    const group = L.layerGroup();
    L.polyline(latlngs, { color: '#ffffff', weight: 6, opacity: 0.95, interactive: false }).addTo(group);
    L.polyline(latlngs, { color: LINE_COLOR, weight: 3, interactive: false }).addTo(group);
    for (const ll of latlngs) {
      L.circleMarker(ll, { radius: 3.5, color: LINE_COLOR, weight: 2, fillColor: '#ffffff', fillOpacity: 1, interactive: false }).addTo(group);
    }
    group.addTo(map);
    yourLayerRef.current = group;
  }, [mode, yourLine, mapReady]);

  // The heatmap. Redrawn for the visible area (plus a margin, so a short pan
  // doesn't reveal an empty edge) once panning and zooming stop. A redraw
  // blocks the page for a few hundred ms, and redrawing after every wheel step
  // made scroll input pile up and then land all at once, so it waits until the
  // map has been still for SETTLE_MS. It's hidden while a zoom is under way,
  // so a stretched or misaligned drawing never shows.
  useEffect(() => {
    const L = leafletRef.current;
    const map = leafletMapRef.current;
    if (!L || !map || mode !== 'heat') {
      staleHeatRef.current?.remove();
      staleHeatRef.current = null;
      return undefined;
    }

    const pane = map.getPane('lineHeat');
    const canvas = L.DomUtil.create('canvas', '', pane);
    canvas.style.position = 'absolute';
    const tooltip = L.tooltip({ sticky: true, direction: 'top', offset: [0, -4], opacity: 1 });
    const list = lines || [];
    const byStation = heatView === 'stations';
    let timer = null;

    function redraw() {
      const size = map.getSize();
      if (!size.x || !size.y) return;
      // Full device resolution keeps strokes crisp, but the read-back cost
      // grows with pixel count, so big sets are drawn at 1x.
      const dpr = list.length > 3000 ? 1 : Math.min(window.devicePixelRatio || 1, 2);
      const pad = 0.2;
      const origin = L.point(-size.x * pad, -size.y * pad);
      const cssW = Math.round(size.x * (1 + 2 * pad));
      const cssH = Math.round(size.y * (1 + 2 * pad));
      const w = Math.round(cssW * dpr);
      const h = Math.round(cssH * dpr);

      const project = (lng, lat) => {
        const p = map.latLngToContainerPoint([lat, lng]);
        return [(p.x - origin.x) * dpr, (p.y - origin.y) * dpr];
      };
      const mpp = metersPerPixelAt(map.getCenter().lat, map.getZoom());
      const strokePx = strokeWidthPx(mpp) * dpr;
      const overlapPx = overlapWidthPx(mpp) * dpr;
      const radiusPx = stationRadiusPx(mpp) * dpr;
      const { counts } = byStation
        ? accumulateStations(list, w, h, project, radiusPx)
        : accumulateLines(list, w, h, project, strokePx);

      canvas.width = w;
      canvas.height = h;
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;
      const image = byStation
        ? paintStations(counts, w, h, list.length, radiusPx)
        : paintCounts(counts, w, h, list.length, strokePx, overlapPx);
      canvas.getContext('2d').putImageData(image, 0, 0);
      L.DomUtil.setPosition(canvas, map.containerPointToLayerPoint(origin));
      canvas.style.visibility = 'visible';
      heatRef.current = { counts, width: w, height: h, origin, dpr };
      staleHeatRef.current?.remove();
      staleHeatRef.current = null;
    }

    function schedule() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        redraw();
      }, SETTLE_MS);
    }
    function pause(e) {
      if (e?.type === 'zoomstart') canvas.style.visibility = 'hidden';
      if (timer) clearTimeout(timer);
      timer = null;
      if (map.hasLayer(tooltip)) map.removeLayer(tooltip);
    }
    // Small wheel ticks that don't add up to a zoom step fire no zoom event,
    // but the gesture isn't over: push a pending redraw back.
    function onWheel() {
      if (timer) schedule();
    }

    // What share of the lines pass under the pointer.
    function describeAt(e) {
      const heat = heatRef.current;
      if (!heat || !list.length) return null;
      const x = Math.floor((e.containerPoint.x - heat.origin.x) * heat.dpr);
      const y = Math.floor((e.containerPoint.y - heat.origin.y) * heat.dpr);
      if (x < 0 || y < 0 || x >= heat.width || y >= heat.height) return null;
      const n = heat.counts[y * heat.width + x];
      if (!n) return null;
      const pct = Math.max(1, Math.round((100 * n) / list.length));
      const label = heatLabelRef.current;
      return byStation
        ? `${pct}% of ${label || 'lines'} have a station within ${STATION_RADIUS_M} m (${n} of ${list.length})`
        : `${pct}% of ${label || 'lines'} pass here (${n} of ${list.length})`;
    }
    function onMove(e) {
      const text = describeAt(e);
      if (!text) {
        if (map.hasLayer(tooltip)) map.removeLayer(tooltip);
        return;
      }
      tooltip.setContent(text);
      tooltip.setLatLng(e.latlng);
      if (!map.hasLayer(tooltip)) tooltip.addTo(map);
    }
    function onOut() {
      if (map.hasLayer(tooltip)) map.removeLayer(tooltip);
    }

    // A redraw takes a noticeable moment, and React runs this effect before
    // the browser paints the click that changed `lines` or `heatView`. Waiting
    // for the next frame and then one more task lets the toggle show its new
    // state at once; the old heatmap stays up until this one replaces it.
    let firstTimer = null;
    let firstFrame = requestAnimationFrame(() => {
      firstFrame = null;
      firstTimer = setTimeout(() => {
        firstTimer = null;
        redraw();
      }, 0);
    });
    map.on('moveend zoomend resize', schedule);
    map.on('movestart zoomstart', pause);
    const container = map.getContainer();
    container.addEventListener('wheel', onWheel, { passive: true });
    map.on('mousemove click', onMove);
    map.on('mouseout', onOut);
    return () => {
      if (timer) clearTimeout(timer);
      if (firstFrame) cancelAnimationFrame(firstFrame);
      if (firstTimer) clearTimeout(firstTimer);
      map.off('moveend zoomend resize', schedule);
      map.off('movestart zoomstart', pause);
      container.removeEventListener('wheel', onWheel);
      map.off('mousemove click', onMove);
      map.off('mouseout', onOut);
      onOut();
      heatRef.current = null;
      // Keep the last drawn heatmap up until the next one is ready.
      if (canvas.style.visibility === 'visible') {
        staleHeatRef.current?.remove();
        staleHeatRef.current = canvas;
      } else {
        canvas.remove();
      }
    };
  }, [mode, lines, heatView, mapReady]);

  useEffect(() => () => staleHeatRef.current?.remove(), []);

  return (
    <div
      ref={mapRef}
      className={className || 'h-96 w-full rounded-sm border border-gray-200'}
      style={{ background: '#fafaf8' }}
    />
  );
}
