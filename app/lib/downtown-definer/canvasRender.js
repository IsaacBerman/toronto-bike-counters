// Client-only canvas rendering for the share card. Produces a single image with
// the user's polygon and the crowd heatmap side by side, each over a real (muted)
// street basemap with the area outside the city dimmed, under a bold "civic data"
// header. Basemap tiles come from CARTO Voyager, which shows major roads/labels
// and sends CORS headers, so the canvas stays untainted and toBlob() works.

import { CARTO_HOST, CARTO_KEY_QUERY, CARTO_SUBDOMAINS } from '../basemapTiles';
import { MARK_VIEWBOX, MARK_INNER } from '../../components/site-mark';

// The primitives below are exported so the "Where would you live?" share card
// can compose the same look without duplicating the mercator/tile/choropleth
// machinery. Only `export` was added — nothing here moved or changed.
export const MARGIN = 44;
export const HEADER_H = 150;
export const FOOTER_H = 72;
export const GAP = 24;

export const ACCENT = '#e8590c';
export const INK = '#16150f';
export const INK_2 = '#57554b';
export const PAPER = '#f3f2ec';
export const PANEL = '#ffffff';

const TILE = 256;
const TILE_SUBDOMAINS = CARTO_SUBDOMAINS.split('');

// ---- Web-mercator helpers ----

function lngLatToWorld(lng, lat, z) {
  const worldPx = TILE * 2 ** z;
  const x = ((lng + 180) / 360) * worldPx;
  const s = Math.max(-0.9999, Math.min(0.9999, Math.sin((lat * Math.PI) / 180)));
  const y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * worldPx;
  return [x, y];
}

// Fit the city bbox into a rect, remembering mercator origin/scale/zoom so the
// basemap tiles line up with the overlays.
export function setupMercator(bbox, rect) {
  const [minLng, minLat, maxLng, maxLat] = bbox;

  let z = 18;
  for (let zz = 0; zz <= 18; zz++) {
    const [xa, ya] = lngLatToWorld(minLng, maxLat, zz);
    const [xb, yb] = lngLatToWorld(maxLng, minLat, zz);
    if (Math.abs(xb - xa) >= rect.w || Math.abs(yb - ya) >= rect.h) {
      z = zz;
      break;
    }
  }

  const [xTL, yTL] = lngLatToWorld(minLng, maxLat, z);
  const [xBR, yBR] = lngLatToWorld(maxLng, minLat, z);
  const spanX = xBR - xTL;
  const spanY = yBR - yTL;
  const scale = Math.min(rect.w / spanX, rect.h / spanY);
  const ox = rect.x + (rect.w - spanX * scale) / 2;
  const oy = rect.y + (rect.h - spanY * scale) / 2;

  const project = (lng, lat) => {
    const [px, py] = lngLatToWorld(lng, lat, z);
    return [ox + (px - xTL) * scale, oy + (py - yTL) * scale];
  };

  return { z, xTL, yTL, xBR, yBR, scale, ox, oy, project };
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
}

// `style` is the CARTO raster style path; the transit line card uses the light
// style to match its live map.
export async function drawBasemap(ctx, m, rect, style = 'rastertiles/voyager') {
  const tileMinX = Math.floor(m.xTL / TILE);
  const tileMaxX = Math.floor(m.xBR / TILE);
  const tileMinY = Math.floor(m.yTL / TILE);
  const tileMaxY = Math.floor(m.yBR / TILE);
  const dest = TILE * m.scale;

  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.w, rect.h);
  ctx.clip();
  ctx.fillStyle = '#eef0f2';
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);

  const jobs = [];
  let sub = 0;
  for (let tx = tileMinX; tx <= tileMaxX; tx++) {
    for (let ty = tileMinY; ty <= tileMaxY; ty++) {
      const subdomain = TILE_SUBDOMAINS[sub++ % TILE_SUBDOMAINS.length];
      const url = `https://${subdomain}.${CARTO_HOST}/${style}/${m.z}/${tx}/${ty}@2x.png${CARTO_KEY_QUERY}`;
      const dx = m.ox + (tx * TILE - m.xTL) * m.scale;
      const dy = m.oy + (ty * TILE - m.yTL) * m.scale;
      jobs.push(
        loadImage(url)
          .then((img) => ctx.drawImage(img, dx, dy, dest, dest))
          .catch(() => {})
      );
    }
  }
  await Promise.all(jobs);
  ctx.restore();
}

// ---- Overlay drawing ----

export function polygonRings(geometry) {
  if (!geometry) return [];
  if (geometry.type === 'Polygon') return [geometry.coordinates];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates;
  return [];
}

export function traceRings(ctx, project, rings) {
  ctx.beginPath();
  for (const ring of rings) {
    ring.forEach(([lng, lat], index) => {
      const [x, y] = project(lng, lat);
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
  }
}

// Clipped to the panel: when the panel is framed on one neighbourhood, the
// city boundary runs far outside it, and the even-odd fill (and the outline)
// would otherwise wash over the neighbouring panel.
export function drawBoundaryMask(ctx, m, rect, boundary) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.w, rect.h);
  ctx.clip();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.w, rect.h);
  for (const rings of polygonRings(boundary)) {
    for (const ring of rings) {
      ring.forEach(([lng, lat], index) => {
        const [x, y] = m.project(lng, lat);
        if (index === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.closePath();
    }
  }
  ctx.fillStyle = 'rgba(243, 242, 236, 0.72)';
  ctx.fill('evenodd');

  ctx.strokeStyle = INK;
  ctx.lineWidth = 2.5;
  for (const rings of polygonRings(boundary)) {
    traceRings(ctx, m.project, rings);
    ctx.stroke();
  }
  ctx.restore();
}

function drawUserPolygon(ctx, m, rect, points) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.w, rect.h);
  ctx.clip();
  traceRings(ctx, m.project, [points.map(([lat, lng]) => [lng, lat])]);
  ctx.fillStyle = 'rgba(232, 89, 12, 0.32)';
  ctx.fill();
  ctx.strokeStyle = ACCENT;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.restore();
}

export function drawChoropleth(ctx, m, rect, grid) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.w, rect.h);
  ctx.clip();

  // Group cells by color+opacity (bucket) and fill each group in a single path,
  // so shared hex edges are interior — no anti-aliased seams, no stroke needed.
  const groups = new Map();
  for (const feature of grid.features) {
    if (feature.properties.noData) continue;
    const { color, opacity } = feature.properties;
    const key = `${color}|${opacity}`;
    let g = groups.get(key);
    if (!g) {
      g = { color, opacity: opacity ?? 0.8, features: [] };
      groups.set(key, g);
    }
    g.features.push(feature);
  }

  for (const g of groups.values()) {
    ctx.globalAlpha = g.opacity;
    ctx.fillStyle = g.color;
    ctx.beginPath();
    for (const feature of g.features) {
      for (const rings of polygonRings(feature.geometry)) {
        for (const ring of rings) {
          ring.forEach(([lng, lat], index) => {
            const [x, y] = m.project(lng, lat);
            if (index === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.closePath();
        }
      }
    }
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.restore();
}

export function drawPanelLabel(ctx, rect, label, color) {
  ctx.font = cardFont(700, 20);
  ctx.textBaseline = 'middle';
  const text = label.toUpperCase();
  const padX = 12;
  const w = ctx.measureText(text).width + padX * 2;
  const h = 34;
  const x = rect.x + 12;
  const y = rect.y + 12;
  ctx.fillStyle = PANEL;
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x, y, w, h);
  ctx.fillStyle = color;
  ctx.fillText(text, x + padX, y + h / 2 + 1);
  ctx.textBaseline = 'alphabetic';
}

async function drawPanel(ctx, rect, { bbox, boundary, points, grid, label, labelColor }) {
  const m = setupMercator(bbox, rect);
  await drawBasemap(ctx, m, rect);
  drawBoundaryMask(ctx, m, rect, boundary);
  if (points) drawUserPolygon(ctx, m, rect, points);
  if (grid) drawChoropleth(ctx, m, rect, grid);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
  drawPanelLabel(ctx, rect, label, labelColor);
}

// The site loads Libre Franklin through next/font, which registers it under a
// generated family name, so canvas text has to ask for that name (it's in the
// --font-libre-franklin variable) or it silently falls back to a system font.
export function cardFont(weight, px) {
  let family = 'system-ui, sans-serif';
  if (typeof document !== 'undefined') {
    const v = getComputedStyle(document.documentElement).getPropertyValue('--font-libre-franklin').trim();
    if (v) family = `${v}, system-ui, sans-serif`;
  }
  return `${weight} ${px}px ${family}`;
}

// The bike-with-eyes logo, as an image the canvas can draw. A data: URI, so
// it never taints the canvas.
let markPromise = null;
export function loadMark() {
  if (!markPromise) {
    markPromise = new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${MARK_VIEWBOX}" width="240" height="128">${MARK_INNER}</svg>`
      )}`;
    }).catch(() => {
      markPromise = null;
      return null;
    });
  }
  return markPromise;
}

// Logo at (x, y), `h` tall (the mark is 120 x 64). Returns its width.
export async function drawMark(ctx, x, y, h) {
  const w = Math.round((h * 120) / 64);
  const img = await loadMark();
  if (img) ctx.drawImage(img, x, y, w, h);
  return w;
}

// White header band with its rule, and the footer line: caption on the left,
// site address on the right.
export function drawFrame(ctx, W, H, subtitle) {
  ctx.fillStyle = PANEL;
  ctx.fillRect(0, 0, W, HEADER_H);

  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = INK_2;
  ctx.font = cardFont(600, 22);
  ctx.fillText(subtitle, MARGIN, H - 30);
  ctx.textAlign = 'right';
  ctx.fillStyle = ACCENT;
  ctx.fillText('observingthecity.ca', W - MARGIN, H - 30);
  ctx.textAlign = 'left';

  ctx.strokeStyle = INK;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(0, HEADER_H);
  ctx.lineTo(W, HEADER_H);
  ctx.stroke();
}

// Header for the downtown and "where would you live" cards: logo and the
// tool's name as a small kicker, the city big below.
export async function drawChrome(ctx, W, H, kicker, title, subtitle) {
  drawFrame(ctx, W, H, subtitle);
  const markW = await drawMark(ctx, MARGIN, 34, 30);

  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = ACCENT;
  ctx.font = cardFont(700, 22);
  ctx.fillText(kicker.toUpperCase(), MARGIN + markW + 12, 58);

  ctx.fillStyle = INK;
  ctx.font = cardFont(800, 54);
  ctx.fillText(title, MARGIN, 118);
}

export async function createCanvas(W, H) {
  if (document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      /* fonts optional */
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, W, H);
  return { canvas, ctx };
}

// Single share image. With a user polygon it renders two panels side by side
// (My downtown | Everyone's downtown); without one it renders just the heatmap.
// `placeName` swaps "downtown" for a neighbourhood ("My Leslieville"), and
// `frame` ([minLng, minLat, maxLng, maxLat]) frames the panels on that
// neighbourhood instead of the whole city.
export async function renderShareCard({ cityName, boundary, bbox, frame, yourPoints, grid, submissionCount, score, placeName }) {
  const noun = placeName || 'downtown';
  const hasYours = yourPoints && yourPoints.length >= 3;
  const yourLabel = score != null ? `My ${noun} · Score: ${score}` : `My ${noun}`;
  const everyoneLabel = `Everyone's ${noun}`;
  const panelBbox = frame || bbox;
  const W = hasYours ? 1680 : 1080;
  const H = hasYours ? 1000 : 1080;
  const { canvas, ctx } = await createCanvas(W, H);

  const panelTop = HEADER_H + 16;
  const panelH = H - FOOTER_H - 16 - panelTop;

  if (hasYours) {
    const panelW = (W - MARGIN * 2 - GAP) / 2;
    await drawPanel(ctx, { x: MARGIN, y: panelTop, w: panelW, h: panelH }, {
      bbox: panelBbox,
      boundary,
      points: yourPoints,
      label: yourLabel,
      labelColor: ACCENT,
    });
    await drawPanel(ctx, { x: MARGIN + panelW + GAP, y: panelTop, w: panelW, h: panelH }, {
      bbox: panelBbox,
      boundary,
      grid,
      label: everyoneLabel,
      labelColor: INK,
    });
  } else {
    await drawPanel(ctx, { x: MARGIN, y: panelTop, w: W - MARGIN * 2, h: panelH }, {
      bbox: panelBbox,
      boundary,
      grid,
      label: everyoneLabel,
      labelColor: INK,
    });
  }

  await drawChrome(
    ctx,
    W,
    H,
    `Where is ${noun}?`,
    cityName,
    `Based on ${submissionCount} drawing${submissionCount === 1 ? '' : 's'}`
  );

  return canvas;
}

export function canvasToFile(canvas, filename) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Could not generate image.'));
        return;
      }
      resolve(new File([blob], filename, { type: 'image/png' }));
    }, 'image/png');
  });
}
