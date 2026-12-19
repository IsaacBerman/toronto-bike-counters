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
import { RAIL_TILE_URL, RAIL_ATTRIBUTION, RAIL_MAX_ZOOM, RAIL_NATIVE_MAX_ZOOM } from '../../lib/railTiles';
import { enableSmoothWheelZoom } from '../../lib/smoothWheelZoom';

// The basemap for this tool: CARTO's light style, so a yellow-to-red heatmap
// isn't competing with Voyager's coloured highways. Raster, like the rest of
// the drawing tools, because the share card composites the same tiles.
export const LINE_BASEMAP_STYLE = 'light_all';

const LINE_COLOR = '#2563eb';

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
  const heatRef = useRef(null); // { counts, width, height, originLayer, dpr, zoom }
  // Background thread that draws the heatmap (heatWorker.js); null where it
  // can't run, and then the page draws it itself.
  const workerRef = useRef(undefined);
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

      // Scroll and trackpad zoom are smooth (enableSmoothWheelZoom below);
      // Leaflet's own steps responded once, stalled, then jumped.
      const map = L.map(mapRef.current, { zoomSnap: 0.25, scrollWheelZoom: false });
      enableSmoothWheelZoom(map);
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
        maxNativeZoom: RAIL_NATIVE_MAX_ZOOM,
        opacity: 0.3,
      }).addTo(map);

      // The heatmap sits between the tiles (200) and the vector overlays (400),
      // so the boundary and your own line always draw on top of it.
      const heatPane = map.createPane('lineHeat');
      heatPane.style.zIndex = 350;
      heatPane.style.pointerEvents = 'none';

      map.on('click', (e) => onMapClickRef.current?.([e.latlng.lat, e.latlng.lng]));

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
  // doesn't reveal an empty edge) after every pan or zoom, and hidden while a
  // zoom animates so stretched pixels never show.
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
    let frame = null;
    // Each drawing request gets an id; a result whose id is no longer the
    // latest (the lines changed, or a zoom started) is dropped.
    let requestId = 0;

    let worker = workerRef.current;
    if (worker === undefined) {
      try {
        worker = typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined'
          ? new Worker(new URL('../../lib/transit-line/heatWorker.js', import.meta.url))
          : null;
      } catch {
        worker = null;
      }
      workerRef.current = worker;
    }
    if (worker) worker.postMessage({ type: 'lines', lines: list });

    function show(job, image, counts) {
      canvas.width = job.w;
      canvas.height = job.h;
      canvas.style.width = `${job.cssW}px`;
      canvas.style.height = `${job.cssH}px`;
      canvas.getContext('2d').putImageData(image, 0, 0);
      L.DomUtil.setPosition(canvas, job.originLayer);
      canvas.style.visibility = 'visible';
      heatRef.current = { counts, width: job.w, height: job.h, originLayer: job.originLayer, dpr: job.dpr, zoom: job.zoom, cssW: job.cssW, cssH: job.cssH };
      staleHeatRef.current?.remove();
      staleHeatRef.current = null;
    }

    let pendingJob = null;
    if (worker) {
      worker.onmessage = (event) => {
        const msg = event.data;
        if (!pendingJob || msg.id !== pendingJob.id) return;
        const job = pendingJob;
        pendingJob = null;
        if (msg.error) {
          // The worker couldn't draw (an older browser without a 2D
          // OffscreenCanvas): draw on the page from now on.
          worker.terminate();
          workerRef.current = null;
          worker = null;
          drawHere(job);
          return;
        }
        show(job, new ImageData(new Uint8ClampedArray(msg.pixels), msg.w, msg.h), new Uint16Array(msg.counts));
      };
    }

    function drawHere(job) {
      const project = (lng, lat) => {
        const p = map.project([lat, lng], job.zoom);
        return [(p.x - job.left) * job.dpr, (p.y - job.top) * job.dpr];
      };
      const { counts } = byStation
        ? accumulateStations(list, job.w, job.h, project, job.radiusPx)
        : accumulateLines(list, job.w, job.h, project, job.strokePx);
      const image = byStation
        ? paintStations(counts, job.w, job.h, list.length, job.radiusPx)
        : paintCounts(counts, job.w, job.h, list.length, job.strokePx, job.overlapPx);
      show(job, image, counts);
    }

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
      const zoom = map.getZoom();
      const originLayer = map.containerPointToLayerPoint(origin);
      const topLeft = originLayer.add(map.getPixelOrigin());
      const mpp = metersPerPixelAt(map.getCenter().lat, zoom);
      const job = {
        id: ++requestId, w, h, cssW, cssH, dpr, zoom, originLayer,
        left: topLeft.x, top: topLeft.y,
        strokePx: strokeWidthPx(mpp) * dpr,
        overlapPx: overlapWidthPx(mpp) * dpr,
        radiusPx: stationRadiusPx(mpp) * dpr,
      };
      if (!worker) {
        drawHere(job);
        return;
      }
      pendingJob = job;
      worker.postMessage({
        type: 'draw', id: job.id, w, h, zoom, left: job.left, top: job.top, dpr, byStation,
        strokePx: job.strokePx, overlapPx: job.overlapPx, radiusPx: job.radiusPx,
      });
    }

    // After a drag that stays inside the area already drawn (it reaches 20%
    // of the map's size past each edge), the drawing still covers the view:
    // no redraw needed.
    function stillCovered() {
      const heat = heatRef.current;
      if (!heat || canvas.style.visibility !== 'visible' || heat.zoom !== map.getZoom()) return false;
      const topLeft = map.containerPointToLayerPoint([0, 0]);
      const size = map.getSize();
      return topLeft.x >= heat.originLayer.x && topLeft.y >= heat.originLayer.y
        && topLeft.x + size.x <= heat.originLayer.x + heat.cssW
        && topLeft.y + size.y <= heat.originLayer.y + heat.cssH;
    }

    // Redraw a moment after a pan or zoom ends, cancelled if another starts.
    function schedule(e) {
      if (e?.type === 'moveend' && stillCovered()) return;
      if (frame) clearTimeout(frame);
      frame = setTimeout(() => {
        frame = null;
        redraw();
      }, 150);
    }
    function cancel() {
      if (frame) clearTimeout(frame);
      frame = null;
    }
    function hide() {
      cancel();
      pendingJob = null; // drawn for the old zoom
      canvas.style.visibility = 'hidden';
      if (map.hasLayer(tooltip)) map.removeLayer(tooltip);
    }

    // What share of the lines pass under the pointer.
    function describeAt(e) {
      const heat = heatRef.current;
      if (!heat || !list.length) return null;
      const x = Math.floor((e.layerPoint.x - heat.originLayer.x) * heat.dpr);
      const y = Math.floor((e.layerPoint.y - heat.originLayer.y) * heat.dpr);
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
    map.on('zoomstart', hide);
    map.on('movestart', cancel);
    map.on('mousemove click', onMove);
    map.on('mouseout', onOut);
    return () => {
      cancel();
      pendingJob = null;
      if (worker) worker.onmessage = null;
      if (firstFrame) cancelAnimationFrame(firstFrame);
      if (firstTimer) clearTimeout(firstTimer);
      map.off('moveend zoomend resize', schedule);
      map.off('zoomstart', hide);
      map.off('movestart', cancel);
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

  useEffect(() => () => {
    staleHeatRef.current?.remove();
    workerRef.current?.terminate();
    workerRef.current = undefined;
  }, []);

  return (
    <div
      ref={mapRef}
      className={className || 'h-96 w-full rounded-sm border border-gray-200'}
      style={{ background: '#fafaf8' }}
    />
  );
}
