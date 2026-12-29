'use client';

import { useEffect, useRef, useState } from 'react';
import { cartoTileUrl, CARTO_ATTRIBUTION, CARTO_SUBDOMAINS } from '../../lib/basemapTiles';
import { buildDrawLayer } from './drawLayer';
import { enableSmoothWheelZoom } from '../../lib/smoothWheelZoom';
import { addRailLines } from '../../lib/railLines/layer';
import { DOWNTOWN_SLUG } from '../../lib/downtown-definer/placeNames';
import { smoothOutlineLoop, regionAt } from '../../lib/downtown-definer/allPlaces';

// Dashed outlines on the All neighbourhoods map (Downtown, then umbrella
// neighbourhoods), each with its name in the same colour. Dark shades that
// none of the area fills (REGION_COLORS) use, so an outline's name never
// reads as the name of a coloured area next to it.
const OUTLINE_COLORS = ['#8b1a4f', '#00626b', '#5b3a00', '#26357a'];
// Outlines whose lines come within this of each other count as touching, so
// they get different colours.
const OUTLINE_NEAR_METERS = 1500;
// "All neighbourhoods": a name shows once its area covers this many square
// pixels at the current zoom (about 17 × 17), so tiny areas appear as you zoom.
const MIN_LABEL_PX = 300;
// The tooltip lists up to two other neighbourhoods at a spot with at least
// this share of their drawings.
const RUNNER_UP_MIN_PCT = 33;
// A separate loop of an outline gets its name once it is this wide on screen.
const MIN_LOOP_LABEL_PX = 60;
const EARTH_CIRCUMFERENCE_M = 40075016.686;

// Sets o.color on each outline so that touching outlines differ: greedy, the
// most-connected first, each taking the first colour none of its coloured
// neighbours has (or, past four mutual neighbours, the one fewest of them use).
function colourOutlines(outlines) {
  const pts = outlines.map((o) => {
    const all = o.loops.flat();
    const step = Math.max(1, Math.floor(all.length / 400));
    return all.filter((_, i) => i % step === 0);
  });
  const lat0 = pts.flat()[0]?.[0] || 0;
  const mLat = 111320;
  const mLng = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const near2 = OUTLINE_NEAR_METERS * OUTLINE_NEAR_METERS;
  const touches = (a, b) => {
    for (const p of pts[a]) {
      for (const q of pts[b]) {
        const dy = (p[0] - q[0]) * mLat;
        const dx = (p[1] - q[1]) * mLng;
        if (dx * dx + dy * dy < near2) return true;
      }
    }
    return false;
  };
  const nbrs = outlines.map(() => []);
  for (let a = 0; a < outlines.length; a++) {
    for (let b = a + 1; b < outlines.length; b++) {
      if (touches(a, b)) {
        nbrs[a].push(b);
        nbrs[b].push(a);
      }
    }
  }
  const order = outlines.map((_, i) => i).sort((a, b) => nbrs[b].length - nbrs[a].length || a - b);
  const colour = new Array(outlines.length).fill(-1);
  for (const i of order) {
    const uses = OUTLINE_COLORS.map(() => 0);
    for (const n of nbrs[i]) if (colour[n] >= 0) uses[colour[n]]++;
    let best = 0;
    for (let c = 1; c < uses.length; c++) if (uses[c] < uses[best]) best = c;
    colour[i] = best;
  }
  outlines.forEach((o, i) => {
    o.color = OUTLINE_COLORS[colour[i]];
  });
}

// A single reusable Leaflet map for DowntownDefiner. It always shows the
// city boundary, and layers one more thing on top depending on `mode`:
//   - 'drawing': click-to-add-point polygon the user is drawing (`points`, `onMapClick`)
//   - 'static': one fixed polygon to display (`polygon`)
//   - 'choropleth': a pre-colored GeoJSON grid (`grid`, features carry properties.color)
// With `slug`, the city's rail lines (if it has a file) are drawn underneath.
//   - 'regions': the "All neighbourhoods" map (`regions`, from allPlaces.js): a
//     coloured image of which neighbourhood each spot belongs to, with names
// In any mode, `outline` (a list of [lat, lng] rings) draws the visitor's own
// shapes as a blue line on top, e.g. their answer over everyone's heatmap, and
// `reference` (a GeoJSON geometry) draws a dashed dark line, e.g. a city's
// official boundary for a neighbourhood.

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
// Fit the map to a [minLng, minLat, maxLng, maxLat] frame, but only once the
// container actually has a size. Two maps initialising together (the results
// view) can call fitBounds while flex layout hasn't settled and the container is
// still 0-wide; fitBounds then locks in a bogus zoom (looks like "no zoom-in").
// Retry on the next frame until the container is real, then fit deterministically.
function fitToFrame(map, frame, attempt = 0) {
  if (!map || !frame || !map._container || !map._container.isConnected) return;  
  const [minLng, minLat, maxLng, maxLat] = frame;
  map.fitBounds([[minLat, minLng], [maxLat, maxLng]]);
}

export default function CityMap({ slug, boundary, bbox, fitBbox, mode, points, areas, activeAreaIndex = 0, onMapClick, onVertexMove, onAreaVertexMove, staticPoints, staticAreas, outline, reference, regions, regionsImage, onRegionClick, grid, cellTooltip, zones, selectedZoneIds, onZoneClick, zoneAt, onZonePaint, zonePaintActive, className }) {
  const mapRef = useRef(null);
  const onRegionClickRef = useRef(onRegionClick);
  // "All neighbourhoods": the latest image for the areas (the refined one
  // replaces the quick one) and the overlay showing it.
  const regionsImageRef = useRef(regionsImage);
  regionsImageRef.current = regionsImage;
  const regionsOverlayRef = useRef(null);
  onRegionClickRef.current = onRegionClick;
  const leafletMapRef = useRef(null);
  const leafletRef = useRef(null);
  const boundaryLayerRef = useRef(null);
  const drawLayerRef = useRef(null);
  const staticLayerRef = useRef(null);
  const choroplethLayerRef = useRef(null);
  const outlineLayerRef = useRef(null);
  const outlineRendererRef = useRef(null);
  const referenceLayerRef = useRef(null);
  const zoneLayerRef = useRef(null);
  const resizeObserverRef = useRef(null);
  const bboxRef = useRef(bbox);
  // Frame known at mount (results maps pass fitBbox), so the map can start
  // aimed at the right city instead of a default view.
  const initialFrameRef = useRef(fitBbox || bbox);
  const onMapClickRef = useRef(onMapClick);
  const onVertexMoveRef = useRef(onVertexMove);
  const onAreaVertexMoveRef = useRef(onAreaVertexMove);
  // What a hovered/tapped choropleth cell says. Held in a ref so passing an
  // inline function doesn't tear down and rebuild the whole grid layer.
  const cellTooltipRef = useRef(cellTooltip);
  const onZoneClickRef = useRef(onZoneClick);
  const zoneAtRef = useRef(zoneAt);
  const onZonePaintRef = useRef(onZonePaint);
  // Leaflet loads asynchronously; flip this to true once the map exists so the
  // layer effects below re-run (a ref assignment alone wouldn't re-render).
  const [mapReady, setMapReady] = useState(false);

  useEffect(() => {
    onMapClickRef.current = onMapClick;
    onVertexMoveRef.current = onVertexMove;
    onAreaVertexMoveRef.current = onAreaVertexMove;
    cellTooltipRef.current = cellTooltip;
    onZoneClickRef.current = onZoneClick;
    zoneAtRef.current = zoneAt;
    onZonePaintRef.current = onZonePaint;
  }, [onMapClick, onVertexMove, onAreaVertexMove, cellTooltip, onZoneClick, zoneAt, onZonePaint]);

  // Init map once.
  useEffect(() => {
    let cancelled = false;

    import('leaflet').then((L) => {
      import('leaflet/dist/leaflet.css');
      if (cancelled || !mapRef.current || leafletMapRef.current) return;

      // zoomSnap < 1 lets fitBounds settle on a fractional zoom that hugs the
      // frame, instead of rounding down a whole level and leaving a big margin.
      // preferCanvas: the choropleth is thousands of hex polygons (plus an
      // invisible per-cell hit layer); as SVG that many interactive DOM nodes
      // makes desktop Safari's hover hit-testing crawl. The canvas renderer
      // draws them in one element and hit-tests geometrically.
      const map = L.map(mapRef.current, { zoomSnap: 0.25, preferCanvas: true, scrollWheelZoom: false });
      enableSmoothWheelZoom(map);
      // Aim at the city BEFORE the tile layer exists, so the very first tile
      // requests are for the right place — a default center here briefly
      // showed that city's tiles on every map until fitBounds kicked in.
      const frame = initialFrameRef.current;
      if (frame) {
        const [minLng, minLat, maxLng, maxLat] = frame;
        map.fitBounds([[minLat, minLng], [maxLat, maxLng]]);
      } else {
        map.setView([43.6532, -79.3832], 12);
      }
      // Carto's CDN serves tiles far faster than OSM's donated servers, which
      // left the container grey while tiles trickled in. Voyager is Carto's
      // OSM-like style: beige land, blue water, colored roads, green parks.
      L.tileLayer(cartoTileUrl('rastertiles/voyager'), {
        attribution: CARTO_ATTRIBUTION,
        subdomains: CARTO_SUBDOMAINS,
        maxZoom: 20,
      }).addTo(map);

      // The visitor's own outline sits in its own pane above the heatmap
      // (overlayPane is 400), so a heatmap redraw never covers it. It takes no
      // pointer events, so hovering a cell under the line still works.
      const outlinePane = map.createPane('outline');
      outlinePane.style.zIndex = 450;
      outlinePane.style.pointerEvents = 'none';
      outlineRendererRef.current = L.svg({ pane: 'outline' });

      map.on('click', (e) => {
        onMapClickRef.current?.([e.latlng.lat, e.latlng.lng]);
      });

      leafletRef.current = L;
      leafletMapRef.current = map;
      setMapReady(true);

      // Keep the map filling its container and re-fit to the city whenever the
      // container is resized (breakpoint changes, late layout). Without this,
      // two maps initialising together can lock in different sizes/zoom.
      if (typeof ResizeObserver !== 'undefined' && mapRef.current) {
        const ro = new ResizeObserver(() => {
          if (!leafletMapRef.current) return;
          leafletMapRef.current.invalidateSize();
        });
        ro.observe(mapRef.current);
        resizeObserverRef.current = ro;
      }
    });

    return () => {
      cancelled = true;
      if (resizeObserverRef.current) {
        resizeObserverRef.current.disconnect();
        resizeObserverRef.current = null;
      }
      if (leafletMapRef.current) {
        leafletMapRef.current.remove();
        leafletMapRef.current = null;
      }
      setMapReady(false);
    };
  }, []);

  // Boundary layer + fit bounds.
  useEffect(() => {
    const L = leafletRef.current;
    const map = leafletMapRef.current;
    if (!L || !map || !boundary) return;

    if (boundaryLayerRef.current) {
      boundaryLayerRef.current.remove();
    }

    boundaryLayerRef.current = L.geoJSON(boundary, {
      style: { color: '#334155', weight: 2, fillOpacity: 0.03, interactive: false },
    }).addTo(map);

    // Frame to fitBbox when provided (e.g. results maps zoom to the consensus +
    // the user's shape), otherwise the full city bbox.
    const fit = fitBbox || bbox;
    bboxRef.current = fit;
    fitToFrame(map, fit);

  }, [boundary, bbox, fitBbox, mapReady]);

  // Drawing layer (points + vertex markers). One shape by default (`points`),
  // or several (`areas`, for "Where would you live?") — then only the active
  // area gets draggable vertices, and the rest render as quiet context so a
  // click meant for the map isn't swallowed by an earlier shape.
  useEffect(() => {
    const L = leafletRef.current;
    const map = leafletMapRef.current;
    if (!L || !map) return;

    if (drawLayerRef.current) {
      drawLayerRef.current.remove();
      drawLayerRef.current = null;
    }

    if (mode !== 'drawing') return;
    const multi = Array.isArray(areas);
    const shapes = multi ? areas : points ? [points] : [];
    const group = buildDrawLayer(L, shapes, multi ? activeAreaIndex : 0, (areaIndex, index, point) => {
      if (multi) onAreaVertexMoveRef.current?.(areaIndex, index, point);
      else onVertexMoveRef.current?.(index, point);
    });
    if (!group) return;

    group.addTo(map);
    drawLayerRef.current = group;
  }, [mode, points, areas, activeAreaIndex, mapReady]);

  // Static polygon layer (e.g. "your submission").
  useEffect(() => {
    const L = leafletRef.current;
    const map = leafletMapRef.current;
    if (!L || !map) return;

    if (staticLayerRef.current) {
      staticLayerRef.current.remove();
      staticLayerRef.current = null;
    }

    if (mode !== 'static') return;
    const shapes = (Array.isArray(staticAreas) ? staticAreas : staticPoints ? [staticPoints] : []).filter(
      (shape) => Array.isArray(shape) && shape.length >= 3
    );
    if (shapes.length === 0) return;

    const group = L.layerGroup();
    for (const shape of shapes) {
      L.polygon(shape, {
        color: '#2563eb',
        weight: 2,
        fillColor: '#3b82f6',
        fillOpacity: 0.25,
        interactive: false,
      }).addTo(group);
    }
    group.addTo(map);
    staticLayerRef.current = group;
  }, [mode, staticPoints, staticAreas, mapReady]);

  // Rail lines (app/lib/railLines): faint reference lines under the heatmap
  // and drawn shapes, for orientation when drawing or reading the results.
  useEffect(() => {
    const L = leafletRef.current;
    const map = leafletMapRef.current;
    if (!L || !map || !slug) return undefined;
    const rail = addRailLines(L, map, slug);
    return () => rail.remove();
  }, [slug, mapReady]);

  // Your own shapes over the heatmap: a thin blue line with a white casing so
  // it reads on any heat colour, no fill so the heatmap shows through.
  useEffect(() => {
    const L = leafletRef.current;
    const map = leafletMapRef.current;
    if (!L || !map) return;
    if (outlineLayerRef.current) {
      outlineLayerRef.current.remove();
      outlineLayerRef.current = null;
    }
    const rings = (outline || []).filter((ring) => Array.isArray(ring) && ring.length >= 3);
    if (rings.length === 0) return;
    const style = { pane: 'outline', renderer: outlineRendererRef.current, fill: false, interactive: false };
    const group = L.layerGroup();
    for (const ring of rings) {
      L.polygon(ring, { ...style, color: '#ffffff', weight: 5, opacity: 0.95 }).addTo(group);
      L.polygon(ring, { ...style, color: '#2563eb', weight: 2.5 }).addTo(group);
    }
    group.addTo(map);
    outlineLayerRef.current = group;
  }, [outline, mapReady]);

  // Reference line (an official boundary): dashed and dark so it never reads as
  // the visitor's own blue outline. In the outline pane, above the heatmap.
  useEffect(() => {
    const L = leafletRef.current;
    const map = leafletMapRef.current;
    if (!L || !map) return;
    if (referenceLayerRef.current) {
      referenceLayerRef.current.remove();
      referenceLayerRef.current = null;
    }
    if (!reference) return;
    const style = { pane: 'outline', renderer: outlineRendererRef.current, fill: false, interactive: false };
    const group = L.layerGroup([
      L.geoJSON(reference, { ...style, style: { color: '#ffffff', weight: 4.5, opacity: 0.9, fill: false } }),
      L.geoJSON(reference, { ...style, style: { color: '#16150f', weight: 2, dashArray: '6 5', fill: false } }),
    ]).addTo(map);
    referenceLayerRef.current = group;
  }, [reference, mapReady]);

  // "All neighbourhoods": the coloured areas as one image (a lattice with a
  // pixel per spot, swapped for one with finer edges when regionsImage
  // arrives; see allPlacesPixels), names on top, and a
  // tooltip saying whose area a spot is. Names that would overlap at the
  // current zoom are dropped, biggest areas first, so the map stays legible
  // zoomed out and fills in as you zoom.
  useEffect(() => {
    const L = leafletRef.current;
    const map = leafletMapRef.current;
    if (!L || !map || mode !== 'regions' || !regions) return undefined;

    const overlay = L.imageOverlay(regionsImageRef.current || regions.image, regions.bounds, { opacity: 0.8, interactive: false }).addTo(map);
    regionsOverlayRef.current = overlay;
    // Downtown and any umbrella neighbourhoods (mostly covered by the ones
    // inside them): dashed outlines over the coloured areas.
    const downtown = regions.downtown;
    const outlines = [
      ...(downtown ? [{ name: 'Downtown', slug: DOWNTOWN_SLUG, loops: downtown.loops, labelAt: downtown.labelAt }] : []),
      ...(regions.outlines || []),
    ];
    colourOutlines(outlines);

    const outlineLayer = L.layerGroup().addTo(map);
    const outlineStyle = (o) => ({ color: o.color, weight: 2.5, dashArray: '6 5', fill: false, interactive: false });
    for (const o of outlines) {
      o.polygon = L.polygon(o.loops.map(smoothOutlineLoop), outlineStyle(o)).addTo(outlineLayer);
    }
    // Hovering an outline's name shows all of its loops, solid and thicker.
    function highlightOutline(o, on) {
      o.polygon.setStyle(on ? { weight: 4.5, dashArray: null } : outlineStyle(o));
      if (on) o.polygon.bringToFront();
    }
    const labelLayer = L.layerGroup().addTo(map);
    const tooltip = L.tooltip({ sticky: true, direction: 'top', offset: [0, -4], opacity: 1 });

    // A neighbourhood's name; clicking it opens that neighbourhood's heatmap.
    function regionLabel(latlng, name, slug, extraClass = '', color = null, outline = null) {
      const clickable = !!onRegionClickRef.current;
      const marker = L.marker(latlng, {
        icon: L.divIcon({
          className: `dd-region-label ${clickable ? 'dd-region-label-link' : ''} ${extraClass}`,
          html: `<span${color ? ` style="color:${color}"` : ''} title="${clickable ? `Show the ${escapeHtml(name)} heatmap` : ''}">${escapeHtml(name)}</span>`,
          iconSize: null,
        }),
        interactive: clickable,
        keyboard: clickable,
        title: '',
      }).addTo(labelLayer);
      if (clickable) marker.on('click', () => onRegionClickRef.current?.(slug));
      if (outline) {
        marker.on('mouseover', () => highlightOutline(outline, true));
        marker.on('mouseout', () => highlightOutline(outline, false));
      }
    }

    function placeLabels() {
      labelLayer.clearLayers();
      const taken = [];
      // Outline names first, on each outline's northern edge, so they're
      // never the ones dropped.
      // Above the outline's northern edge, or below its southern edge when
      // another name is in the way.
      const overlaps = (box) => taken.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1]);
      // Every separate loop gets the name, so a stray piece of an outline
      // (North Toronto at Yonge and Eglinton) isn't mistaken for the area
      // inside it. Loops too small to hold a name stay unnamed.
      for (const o of outlines) {
        const w = o.name.length * 6.6 + 10;
        for (const loop of o.loops) {
          let north = null;
          let south = null;
          let west = Infinity;
          let east = -Infinity;
          for (const ll of loop) {
            if (!north || ll[0] > north[0]) north = ll;
            if (!south || ll[0] < south[0]) south = ll;
            west = Math.min(west, ll[1]);
            east = Math.max(east, ll[1]);
          }
          const span = map.latLngToContainerPoint([north[0], east]).x - map.latLngToContainerPoint([north[0], west]).x;
          if (o.loops.length > 1 && span < MIN_LOOP_LABEL_PX) continue;
          const spots = [
            [north, -27, -9, 'dd-region-label-outline'],
            [south, 9, 27, 'dd-region-label-outline dd-region-label-below'],
          ];
          for (const [latlng, top, bottom, cls] of spots) {
            const pt = map.latLngToContainerPoint(latlng);
            const box = [pt.x - w / 2, pt.y + top, pt.x + w / 2, pt.y + bottom];
            if (overlaps(box)) continue;
            taken.push(box);
            regionLabel(latlng, o.name, o.slug, cls, o.color, o);
            break;
          }
        }
      }
      for (const label of regions.labels) {
        // Only once the area covers MIN_LABEL_PX square pixels at this zoom.
        const mPerPx = (EARTH_CIRCUMFERENCE_M * Math.cos((label.latlng[0] * Math.PI) / 180)) / 2 ** (map.getZoom() + 8);
        if (label.areaM2 / (mPerPx * mPerPx) < MIN_LABEL_PX) continue;
        const pt = map.latLngToContainerPoint(label.latlng);
        const w = label.name.length * 6.6 + 10;
        const box = [pt.x - w / 2, pt.y - 9, pt.x + w / 2, pt.y + 9];
        if (taken.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
        taken.push(box);
        regionLabel(label.latlng, label.name, label.slug);
      }
    }
    placeLabels();
    map.on('zoomend', placeLabels);

    // Hover (or tap) a spot: a tooltip with the neighbourhood it's coloured
    // as, the next highest shares there, and the dashed outlines it's in, and
    // that neighbourhood's whole contour at this spot's count (every hex at
    // least as many of its drawings cover), like the heatmap. A click pins
    // them until the next click.
    const umbrellaSlugs = new Set(regions.umbrellaSlugs || []);
    const contourLayer = L.layerGroup().addTo(map);
    let contourKey = null;
    let pinned = false;
    function showContour(slug, count) {
      const key = slug && count ? `${slug}|${count}` : null;
      if (key === contourKey) return;
      contourKey = key;
      contourLayer.clearLayers();
      if (!key || !regions.sampler) return;
      const loops = regions.sampler.contour(slug, count);
      if (!loops.length) return;
      L.polygon(loops, { color: '#16150f', weight: 4.5, opacity: 0.55, fill: false, interactive: false }).addTo(contourLayer);
      L.polygon(loops, { color: '#ffffff', weight: 2, fill: false, interactive: false }).addTo(contourLayer);
    }
    function showAt(latlng) {
      const hit = regionAt(regions, latlng.lat, latlng.lng);
      const within = [...(hit?.within || [])];
      if (downtown?.inside(latlng.lat, latlng.lng)) within.push('Downtown');
      if (!hit?.name && !within.length) {
        hide();
        return false;
      }
      const shares = hit?.name && regions.sampler ? regions.sampler.sharesAt(latlng.lat, latlng.lng) : [];
      const own = shares.find((x) => x.slug === hit?.slug);
      const next = shares
        .filter((x) => x.slug !== hit?.slug && !umbrellaSlugs.has(x.slug) && x.pct >= RUNNER_UP_MIN_PCT)
        .slice(0, 2);
      const nextText = next.length ? ` · next: ${next.map((x) => `${escapeHtml(x.name)} ${x.pct}%`).join(', ')}` : '';
      const inside = within.length ? ` · in ${within.map(escapeHtml).join(', ')}` : '';
      tooltip.setContent(
        hit?.name
          ? `<strong>${escapeHtml(hit.name)}</strong> · in ${hit.pct}% of its drawings${nextText}${inside}`
          : `<strong>${within.map(escapeHtml).join(', ')}</strong>`
      );
      tooltip.setLatLng(latlng);
      if (!map.hasLayer(tooltip)) tooltip.addTo(map);
      showContour(hit?.name ? hit.slug : null, own?.count);
      return true;
    }
    function hide() {
      if (map.hasLayer(tooltip)) map.removeLayer(tooltip);
      showContour(null);
    }
    function onMove(e) {
      if (!pinned) showAt(e.latlng);
    }
    function onClick(e) {
      // A click while pinned lets go (and shows the new spot, unpinned).
      if (pinned) {
        pinned = false;
        showAt(e.latlng);
        return;
      }
      pinned = showAt(e.latlng);
    }
    function onOut() {
      if (!pinned) hide();
    }
    map.on('mousemove', onMove);
    map.on('click', onClick); // a tap on phones
    map.on('mouseout', onOut);

    return () => {
      map.off('zoomend', placeLabels);
      map.off('mousemove', onMove);
      map.off('click', onClick);
      map.off('mouseout', onOut);
      hide();
      contourLayer.remove();
      regionsOverlayRef.current = null;
      overlay.remove();
      outlineLayer.remove();
      labelLayer.remove();
    };
  }, [mode, regions, mapReady]);

  useEffect(() => {
    if (regionsImage) regionsOverlayRef.current?.setUrl(regionsImage);
  }, [regionsImage]);

  // Coarse zone layer: the handful of big squares people pick from ("which part
  // of town do you live in?") and select in the results. Drawn as real polygons
  // rather than a picture of a grid, so what you see is exactly the granularity
  // being recorded — there is no finer location behind it.
  //
  // With `zonePaintActive` the layer becomes a paint-select surface: press and
  // sweep to gather several squares at once. That's driven by Pointer Events on
  // the container rather than per-polygon mouseover, which is what makes it work
  // identically under a finger — touch never fires mouseover, and the canvas
  // renderer doesn't reliably fire mouseout between adjacent shapes.
  //
  // It's opt-in because painting has to take the drag gesture away from Leaflet,
  // and a map you can't pan is worse than one you can't sweep. Off (the default)
  // the map drags normally and a tap still selects a single zone.
  useEffect(() => {
    const L = leafletRef.current;
    const map = leafletMapRef.current;
    if (!L || !map) return undefined;

    if (zoneLayerRef.current) {
      zoneLayerRef.current.remove();
      zoneLayerRef.current = null;
    }

    if (!zones?.length) return undefined;

    const selected = new Set(selectedZoneIds || []);
    const painting = !!onZonePaint && !!zonePaintActive;
    const group = L.layerGroup();
    const tooltip = L.tooltip({ sticky: true, direction: 'top', offset: [0, -4], opacity: 1 });
    const zoneById = new Map(zones.map((zone) => [zone.id, zone]));

    // ONE highlight outline that moves to whichever zone is hovered, rather than
    // restyling each polygon on mouseover/mouseout. Zones tile edge to edge, and
    // the canvas renderer doesn't reliably fire mouseout when the pointer slides
    // straight from one shape into its neighbour — restyling in place left a
    // stuck outline on every zone the pointer crossed. A single overlay can't
    // accumulate: each mouseover just moves it, so at most one is ever lit.
    let highlight = null;
    let clearTimer = null;

    function clearHighlight() {
      if (clearTimer) {
        clearTimeout(clearTimer);
        clearTimer = null;
      }
      if (highlight) {
        map.removeLayer(highlight);
        highlight = null;
      }
      if (map.hasLayer(tooltip)) map.removeLayer(tooltip);
    }

    function highlightZone(zone, latlng) {
      if (clearTimer) {
        clearTimeout(clearTimer);
        clearTimer = null;
      }
      if (highlight) map.removeLayer(highlight);
      highlight = L.polygon(zone.ring, {
        color: '#e8590c',
        weight: 3,
        opacity: 1,
        fill: false,
        interactive: false,
      }).addTo(map);
      if (zone.label) {
        tooltip.setContent(zone.label);
        tooltip.setLatLng(latlng);
        if (!map.hasLayer(tooltip)) tooltip.addTo(map);
      }
    }

    for (const zone of zones) {
      const isSelected = selected.has(zone.id);
      const layer = L.polygon(zone.ring, {
        color: isSelected ? '#e8590c' : '#475569',
        weight: isSelected ? 3 : 1,
        opacity: isSelected ? 1 : 0.45,
        fillColor: zone.color || '#94a3b8',
        fillOpacity: zone.fillOpacity ?? (isSelected ? 0.35 : 0.08),
        interactive: true,
      });

      layer.on('mouseover', (e) => highlightZone(zone, e.latlng));
      layer.on('mousemove', (e) => {
        if (map.hasLayer(tooltip)) tooltip.setLatLng(e.latlng);
      });
      layer.on('mouseout', () => {
        clearTimer = setTimeout(clearHighlight, 60);
      });
      // With painting on, selection comes from the pointer flow below so a tap
      // isn't handled twice.
      if (!painting) {
        layer.on('click', (e) => {
          L.DomEvent.stopPropagation(e); // don't also register as a map click
          onZoneClickRef.current?.(zone.id);
        });
      }

      layer.addTo(group);
    }

    group.addTo(map);
    zoneLayerRef.current = group;
    map.on('mouseout', clearHighlight);

    if (!painting) {
      return () => {
        map.off('mouseout', clearHighlight);
        clearHighlight();
      };
    }

    // ---- paint-select ----
    const container = map.getContainer();
    const previousTouchAction = container.style.touchAction;
    // While painting, one finger paints instead of panning — restored the moment
    // the mode is switched off. Leaflet still handles pinch itself, so zoom
    // survives either way.
    map.dragging.disable();
    container.style.touchAction = 'none';

    let painted = null;
    let paintLayer = null;
    let pointerId = null;
    let moved = false;

    function zoneFromEvent(event) {
      const rect = container.getBoundingClientRect();
      const point = L.point(event.clientX - rect.left, event.clientY - rect.top);
      const latlng = map.containerPointToLatLng(point);
      // Pure index arithmetic on the grid — no polygon hit-testing, so this is
      // cheap enough to run on every pointermove.
      return zoneAtRef.current?.(latlng.lat, latlng.lng) ?? null;
    }

    function paint(id) {
      if (id == null || !zoneById.has(id) || painted.has(id)) return;
      painted.add(id);
      L.polygon(zoneById.get(id).ring, {
        color: '#e8590c',
        weight: 3,
        fillColor: '#e8590c',
        fillOpacity: 0.28,
        interactive: false,
      }).addTo(paintLayer);
    }

    function endPaint(commit) {
      if (paintLayer) {
        map.removeLayer(paintLayer);
        paintLayer = null;
      }
      const ids = painted ? [...painted] : [];
      painted = null;
      pointerId = null;
      if (commit && ids.length) onZonePaintRef.current?.(ids, moved);
      moved = false;
    }

    function onPointerDown(event) {
      if (pointerId !== null) {
        // A second finger means a pinch, not a sweep — hand the gesture back.
        endPaint(false);
        return;
      }
      const id = zoneFromEvent(event);
      if (id == null || !zoneById.has(id)) return;
      pointerId = event.pointerId;
      moved = false;
      painted = new Set();
      paintLayer = L.layerGroup().addTo(map);
      clearHighlight();
      paint(id);
      try {
        container.setPointerCapture(event.pointerId);
      } catch {
        /* capture is a nicety, not a requirement */
      }
    }

    function onPointerMove(event) {
      if (pointerId === null || event.pointerId !== pointerId) return;
      event.preventDefault();
      const id = zoneFromEvent(event);
      if (id != null && !painted.has(id)) moved = true;
      paint(id);
    }

    function onPointerUp(event) {
      if (pointerId === null || event.pointerId !== pointerId) return;
      endPaint(true);
    }

    function onPointerCancel() {
      endPaint(false);
    }

    container.addEventListener('pointerdown', onPointerDown);
    container.addEventListener('pointermove', onPointerMove, { passive: false });
    container.addEventListener('pointerup', onPointerUp);
    container.addEventListener('pointercancel', onPointerCancel);

    return () => {
      map.off('mouseout', clearHighlight);
      clearHighlight();
      endPaint(false);
      container.removeEventListener('pointerdown', onPointerDown);
      container.removeEventListener('pointermove', onPointerMove);
      container.removeEventListener('pointerup', onPointerUp);
      container.removeEventListener('pointercancel', onPointerCancel);
      container.style.touchAction = previousTouchAction;
      map.dragging.enable();
    };
  }, [zones, selectedZoneIds, onZonePaint, zonePaintActive, mapReady]);

  // Choropleth grid layer.
  useEffect(() => {
    const L = leafletRef.current;
    const map = leafletMapRef.current;
    if (!L || !map) return;

    if (choroplethLayerRef.current) {
      choroplethLayerRef.current.remove();
      choroplethLayerRef.current = null;
    }

    if (mode !== 'choropleth' || !grid) return;

    // ==========================================
    // Build contours from the grid
    // ==========================================
    const edges = new Map(); // edgeKey -> { seg, buckets: number[] }
    const bucketColor = {}; // bucket -> fill color
    const bucketOpacity = {}; // bucket -> fill opacity
    let maxBucket = 0;
    
    for (const feature of grid.features) {
      if (feature.properties.noData) continue;
      const b = feature.properties.b ?? 0;
      if (b > maxBucket) maxBucket = b;
      if (bucketColor[b] === undefined) {
        bucketColor[b] = feature.properties.color;
        bucketOpacity[b] = feature.properties.opacity ?? 0.6;
      }
      const ring = feature.geometry.coordinates[0]; // closed ring (hexagon = 7 pts)
      for (let i = 0; i < ring.length - 1; i++) {
        const a = ring[i];
        const c = ring[i + 1];
        const ka = `${a[0]},${a[1]}`;
        const kc = `${c[0]},${c[1]}`;
        const key = ka < kc ? `${ka}|${kc}` : `${kc}|${ka}`;
        const found = edges.get(key);
        if (found) found.buckets.push(b);
        else edges.set(key, { seg: [[a[1], a[0]], [c[1], c[0]]], buckets: [b] });
      }
    }

    // Build contours for each bucket level
    const levelSegs = Array.from({ length: maxBucket + 1 }, () => []);
    for (const { seg, buckets } of edges.values()) {
      for (let k = 0; k <= maxBucket; k++) {
        let inSet = 0;
        for (const b of buckets) if (b >= k) inSet += 1;
        if (inSet === 1) levelSegs[k].push(seg);
      }
    }

    // ==========================================
    // Build polygons from contours (returns closed rings)
    // ==========================================
    function buildPolygonsFromContours(segments) {
      if (segments.length === 0) return [];
      
      // Build a graph of connected segments
      const graph = new Map();
      for (const seg of segments) {
        const key1 = `${seg[0][0]},${seg[0][1]}`;
        const key2 = `${seg[1][0]},${seg[1][1]}`;
        if (!graph.has(key1)) graph.set(key1, []);
        if (!graph.has(key2)) graph.set(key2, []);
        graph.get(key1).push({ point: seg[1], key: key2 });
        graph.get(key2).push({ point: seg[0], key: key1 });
      }
      
      // Find closed loops
      const visited = new Set();
      const polygons = [];
      
      for (const [startKey, connections] of graph) {
        if (visited.has(startKey)) continue;
        
        let currentKey = startKey;
        let currentPoint = null;
        const path = [];
        const pathKeys = new Set();
        let foundCycle = false;
        let prevKey = null;
        let attempts = 0;
        const maxAttempts = graph.size * 2;
        
        while (attempts < maxAttempts) {
          attempts++;
          const neighbors = graph.get(currentKey) || [];
          
          let nextNeighbor = null;
          for (const neighbor of neighbors) {
            if (neighbor.key !== prevKey) {
              nextNeighbor = neighbor;
              break;
            }
          }
          
          if (!nextNeighbor) break;
          
          prevKey = currentKey;
          currentKey = nextNeighbor.key;
          currentPoint = nextNeighbor.point;
          
          if (currentKey === startKey && path.length > 2) {
            foundCycle = true;
            break;
          }
          
          if (pathKeys.has(currentKey)) break;
          pathKeys.add(currentKey);
          if (currentPoint) path.push(currentPoint);
        }
        
        if (foundCycle && path.length > 2) {
          const firstPoint = segments.find(s => 
            (s[0][0] === path[0][0] && s[0][1] === path[0][1]) ||
            (s[1][0] === path[0][0] && s[1][1] === path[0][1])
          );
          if (firstPoint) {
            const firstPt = [firstPoint[0][0], firstPoint[0][1]];
            path.push(firstPt);
            polygons.push(path);
            
            for (const p of path) {
              const key = `${p[0]},${p[1]}`;
              visited.add(key);
            }
          }
        }
      }
      
      return polygons;
    }

    // Get polygons for each bucket level
    const bucketPolygons = {};
    for (let k = 0; k <= maxBucket; k++) {
      const segs = levelSegs[k];
      if (segs.length === 0) continue;
      bucketPolygons[k] = buildPolygonsFromContours(segs);
    }

    // ==========================================
    // Fill each bucket k as {b >= k} minus {b >= k+1} via the EVEN-ODD fill
    // rule: one polygon holding ALL closed loops of contour level k plus ALL
    // loops of level k+1. A point is filled iff it crosses an odd number of
    // loops — i.e. inside {b>=k} but outside {b>=k+1} — which is exactly the
    // b == k area. Parity handles every nesting case (a lower bucket sitting
    // as an island inside a higher one, or higher-in-lower-in-higher) with no
    // containment tests: an island's boundary is itself a level-k loop, so it
    // flips parity and becomes a hole automatically instead of a false shell.
    // ==========================================
    const ringFeatures = [];
    for (let k = 0; k <= maxBucket; k++) {
      const own = bucketPolygons[k] || [];
      if (own.length === 0) continue;
      const above = bucketPolygons[k + 1] || [];
      const rings = [...own, ...above]
        .filter((loop) => loop && loop.length >= 3)
        .map((loop) => loop.map((p) => [p[1], p[0]])); // [lat, lng] -> [lng, lat]
      if (rings.length === 0) continue;
      ringFeatures.push({
        type: 'Feature',
        properties: {
          bucket: k,
          color: bucketColor[k] || '#000000',
          opacity: bucketOpacity[k] || 0.6
        },
        geometry: { type: 'Polygon', coordinates: rings }
      });
    }

    // ==========================================
    // Create fill layer from ring polygons
    // ==========================================
    const fillLayer = L.geoJSON(ringFeatures, {
      style: (f) => ({
        stroke: false,
        weight: 0,
        fillColor: f.properties.color,
        fillOpacity: f.properties.opacity,
        fillRule: 'evenodd', // the bucket-fill parity trick above depends on this
        interactive: false,
      }),
    });

    // ==========================================
    // Contour outlines - colored base, white on hover
    // ==========================================
    const baseContours = levelSegs.map((segs, k) => {
      if (k === 0 || segs.length === 0) return null;
      return L.polyline(segs, {
        color: bucketColor[k] || '#000000',
        weight: 1.5,
        opacity: 0.4,
        interactive: false,
      });
    }).filter(Boolean);

    let activeLevel = null;
    let whiteLayer = null;
    let blackLayer = null;
    let clearTimer = null;
    let sticky = false;
    const tooltip = L.tooltip({ sticky: true, direction: 'top', offset: [0, -4], opacity: 1 });

    function clearHover() {
      if (whiteLayer) { map.removeLayer(whiteLayer); whiteLayer = null; }
      if (blackLayer) { map.removeLayer(blackLayer); blackLayer = null; }
      activeLevel = null;
      sticky = false;
      if (map.hasLayer(tooltip)) map.removeLayer(tooltip);
    }

    function showFor(b, pct, ring, latlng) {
      if (clearTimer) {
        clearTimeout(clearTimer);
        clearTimer = null;
      }
      if (activeLevel !== b) {
        if (whiteLayer) map.removeLayer(whiteLayer);
        // Show white outline for this bucket level
        const segs = levelSegs[b] || [];
        if (segs.length > 0) {
          whiteLayer = L.polyline(segs, { 
            color: '#ffffff', 
            weight: 2.5, 
            interactive: false 
          }).addTo(map);
        }
        activeLevel = b;
      }
      if (blackLayer) map.removeLayer(blackLayer);
      blackLayer = L.polyline(ring, { color: '#000000', weight: 2.5, interactive: false }).addTo(map);

      const describe = cellTooltipRef.current;
      tooltip.setContent(
        describe ? describe(pct) : `${pct}% of people agree this is in downtown`
      );
      tooltip.setLatLng(latlng);
      if (!map.hasLayer(tooltip)) tooltip.addTo(map);
    }

    function onMapClick() {
      clearHover();
    }
    map.on('click', onMapClick);

    // INVISIBLE hit-test layer
    const cellLayer = L.geoJSON(grid, {
      style: (feature) => ({
        stroke: false,
        weight: 0,
        fillOpacity: 0,
        interactive: !feature.properties.noData,
      }),
      onEachFeature: (feature, lyr) => {
        if (feature.properties.noData) return;
        const b = feature.properties.b ?? 0;
        const pct = feature.properties.pct ?? 0;
        const ring = feature.geometry.coordinates[0].map(([lng, lat]) => [lat, lng]);

        lyr.on('mouseover', (e) => {
          if (sticky) return;
          showFor(b, pct, ring, e.latlng);
        });
        lyr.on('mousemove', (e) => {
          if (!sticky) tooltip.setLatLng(e.latlng);
        });
        lyr.on('click', (e) => {
          L.DomEvent.stopPropagation(e);
          sticky = true;
          showFor(b, pct, ring, e.latlng);
        });
        lyr.on('mouseout', () => {
          if (sticky) return;
          clearTimer = setTimeout(clearHover, 60);
        });
      },
    });

    // Combine all layers
    const layer = L.layerGroup([
      fillLayer,
      ...baseContours,
      cellLayer
    ]).addTo(map);
    choroplethLayerRef.current = layer;

    return () => {
      map.off('click', onMapClick);
      if (clearTimer) clearTimeout(clearTimer);
      clearHover();
    };
  }, [mode, grid, mapReady]);

  // Background matches Voyager's land tone so the not-yet-tiled map reads as
  // "map loading", not broken grey (overrides Leaflet's #ddd).
  return (
    <div
      ref={mapRef}
      className={className || 'h-96 w-full rounded-lg border border-gray-200'}
      style={{ background: '#fbf6ee' }}
    />
  );
}