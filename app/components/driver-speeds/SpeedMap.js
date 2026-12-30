'use client';

import { useEffect, useRef, useState } from 'react';
import { addBasemap } from '../../lib/basemap';
import { enableSmoothWheelZoom } from '../../lib/smoothWheelZoom';
import { INK, PAPER, speedColor, kmh } from './speeds';

const TORONTO = [[43.58, -79.64], [43.86, -79.12]];

// Drawn bottom to top, so the rarer layers sit on the busy ones.
const ORDER = ['mobile', 'street', 'school', 'camera'];
const STYLE = {
  mobile: { radius: 3, color: '#ffffff', weight: 0.5 },
  street: { radius: 4.5, color: '#ffffff', weight: 1 },
  school: { radius: 5.5, color: INK, weight: 1.5 },
};
const KIND_LABEL = {
  mobile: 'Mobile speed sign',
  street: 'Street speed count',
  school: 'Speed display sign',
  camera: 'Speed camera (removed)',
};

const cameraIcon = (L) => L.divIcon({
  className: '',
  iconSize: [16, 16],
  html: `<span style="display:block;width:11px;height:11px;margin:2.5px;background:${INK};border:2px solid #fff;box-shadow:0 0 0 1px ${INK};transform:rotate(45deg)"></span>`,
});

// `points` are { key, kind, lat, lon, name, p85 }. `fitTo` changes when the
// map should frame a new set of points (a ward was picked).
export default function SpeedMap({ points, selected, onSelect, focus, fitTo }) {
  const el = useRef(null);
  const mapRef = useRef(null);
  const LRef = useRef(null);
  const layerRef = useRef(null);
  const ringRef = useRef(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let disposed = false;
    import('leaflet').then((mod) => {
      if (disposed || !el.current) return;
      import('leaflet/dist/leaflet.css');
      const L = mod.default || mod;
      LRef.current = L;
      const map = L.map(el.current, { preferCanvas: true, zoomSnap: 0.5, scrollWheelZoom: false });
      map.fitBounds(TORONTO);
      enableSmoothWheelZoom(map);
      addBasemap(L, map);
      layerRef.current = L.layerGroup().addTo(map);
      // Hover labels: one at a time, none while the map moves, and none left
      // behind when the cursor leaves the map. Points don't always hear that
      // the mouse left while the map slides under it, so without this the
      // labels pile up.
      // "Moving" runs from the start of a drag or zoom to the end of the
      // glide after letting go, while points slide under a still cursor.
      const closeAll = () => layerRef.current?.eachLayer((l) => l.closeTooltip());
      let moving = false;
      map.on('movestart zoomstart', () => { moving = true; closeAll(); });
      map.on('moveend zoomend', () => { moving = false; });
      map.on('tooltipopen', (e) => {
        if (moving) { map.closeTooltip(e.tooltip); return; }
        layerRef.current?.eachLayer((l) => { if (l.getTooltip() !== e.tooltip) l.closeTooltip(); });
      });
      map.getContainer().addEventListener('mouseleave', closeAll);
      mapRef.current = map;
      setReady(true);
    });
    return () => {
      disposed = true;
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const L = LRef.current;
    const layer = layerRef.current;
    if (!ready || !L || !layer) return;
    layer.clearLayers();
    const icon = cameraIcon(L);
    for (const kind of ORDER) {
      for (const p of points) {
        if (p.kind !== kind) continue;
        const marker = kind === 'camera'
          ? L.marker([p.lat, p.lon], { icon, keyboard: false })
          : L.circleMarker([p.lat, p.lon], {
            ...STYLE[kind],
            fillColor: speedColor(p.p85),
            fillOpacity: 0.92,
          });
        const speed = (p.limit ? `<br>Limit ${p.limit} km/h` : '')
          + (kind === 'camera' ? '' : `<br>85% of drivers at or under ${kmh(p.p85)}`);
        marker.bindTooltip(
          `<b>${p.name}</b><br><span style="color:#57554b">${KIND_LABEL[kind]}</span>${speed}`,
          { direction: 'top', offset: [0, -4] },
        );
        // A click selects; it doesn't pin the label open.
        marker.off('click', marker._openTooltip, marker);
        marker.on('click', () => { marker.closeTooltip(); onSelect(p.key); });
        marker.addTo(layer);
      }
    }
  }, [ready, points, onSelect]);

  // Ring round the selected point.
  useEffect(() => {
    const L = LRef.current;
    const map = mapRef.current;
    if (!ready || !L || !map) return;
    ringRef.current?.remove();
    ringRef.current = null;
    const p = points.find((x) => x.key === selected);
    if (!p) return;
    ringRef.current = L.circleMarker([p.lat, p.lon], {
      radius: 11, color: INK, weight: 2.5, fill: false, interactive: false,
    }).addTo(map);
  }, [ready, points, selected]);

  useEffect(() => {
    if (!ready || !focus) return;
    mapRef.current?.setView([focus.lat, focus.lon], Math.max(mapRef.current.getZoom(), 15));
  }, [ready, focus]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !fitTo) return;
    if (!fitTo.length) { map.fitBounds(TORONTO); return; }
    map.fitBounds(fitTo.map((p) => [p.lat, p.lon]), { padding: [20, 20], maxZoom: 15 });
  }, [ready, fitTo]);

  return <div ref={el} className="h-[480px] lg:h-[560px] w-full rounded" style={{ background: PAPER }} />;
}
