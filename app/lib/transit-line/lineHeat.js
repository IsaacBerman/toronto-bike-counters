// Client-only line heatmap. Every submitted line is stroked onto a canvas and
// the strokes are COUNTED per pixel, so where many people drew the same
// corridor the line glows hotter, and a corridor nobody shares stays a thin
// pale stroke. Used by the live map and the share card.
//
// How the counting works: each line is stroked in rgb(1,0,0) with the
// 'lighter' (additive) blend, so after a batch the red channel of a pixel is
// the number of lines through it. One stroke() per line means a line that
// crosses itself still counts once. A channel tops out at 255, so each pass
// fills red, then green, then blue with 255 lines apiece (765 per pass) before
// the canvas is read back once and summed into a 16-bit array. Reading back is
// the slow part, so packing three channels per read keeps a few thousand lines
// to a handful of reads.
import { HEATMAP_RAMP } from '../downtown-definer/heatmapGrid';

const PER_CHANNEL = 255;
const BATCH = PER_CHANNEL * 3;
const CHANNEL_STYLES = ['rgb(1,0,0)', 'rgb(0,1,0)', 'rgb(0,0,1)'];

// The pale end of the shared ramp disappears on a light basemap, so a single
// line starts a few steps in.
const RAMP = HEATMAP_RAMP.slice(3);
const RAMP_RGB = RAMP.map((hex) => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
]);

// Stroke width in CSS px for the current scale. Strokes are a fixed ground
// width (~150 m) so two people tracing the same street land on each other,
// but never thinner than 4px (still visible zoomed out) or wider than 14px
// (zoomed in, separate proposals on parallel streets stay separate).
export function strokeWidthPx(metersPerPixel) {
  return Math.max(4, Math.min(14, 150 / metersPerPixel));
}

export function metersPerPixelAt(lat, zoom) {
  return (40075016.686 * Math.cos((lat * Math.PI) / 180)) / 2 ** (zoom + 8);
}

// lines: [[lng, lat], ...][]; project(lng, lat) -> [x, y] in canvas pixels.
// Returns { counts: Uint16Array(width * height), max }.
export function accumulateLines(lines, width, height, project, lineWidth) {
  const counts = new Uint16Array(width * height);
  if (!lines.length || width <= 0 || height <= 0) return { counts, max: 0 };

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  for (let start = 0; start < lines.length; start += BATCH) {
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineWidth = lineWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const end = Math.min(lines.length, start + BATCH);
    for (let i = start; i < end; i++) {
      const line = lines[i];
      if (!line || line.length < 2) continue;
      ctx.strokeStyle = CHANNEL_STYLES[Math.floor((i - start) / PER_CHANNEL)];
      ctx.beginPath();
      line.forEach(([lng, lat], k) => {
        const [x, y] = project(lng, lat);
        if (k === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    }

    const data = ctx.getImageData(0, 0, width, height).data;
    for (let p = 0, q = 0; p < counts.length; p++, q += 4) {
      const a = data[q + 3];
      if (!a) continue;
      // Re-premultiply: an anti-aliased edge pixel comes back from
      // getImageData with its colour divided by its coverage, which would
      // turn a half-covered "1" into a 2.
      counts[p] += Math.round(((data[q] + data[q + 1] + data[q + 2]) * a) / 255);
    }
  }

  let max = 0;
  for (let p = 0; p < counts.length; p++) if (counts[p] > max) max = counts[p];
  return { counts, max };
}

// Colour the counts into an ImageData-sized RGBA buffer. Colour and opacity
// both rise with the share of the busiest corridor.
export function paintCounts(counts, max, width, height) {
  const image = new ImageData(width, height);
  if (!max) return image;
  const out = image.data;
  const last = RAMP_RGB.length - 1;
  for (let p = 0, q = 0; p < counts.length; p++, q += 4) {
    const n = counts[p];
    if (!n) continue;
    const t = n / max;
    const [r, g, b] = RAMP_RGB[Math.round(t * last)];
    out[q] = r;
    out[q + 1] = g;
    out[q + 2] = b;
    out[q + 3] = Math.round(255 * (0.55 + 0.4 * t));
  }
  return image;
}

// Draw the whole heatmap into `rect` of an existing canvas (the share card).
// `project` maps [lng, lat] to that canvas's coordinates.
export function drawLineHeat(ctx, rect, lines, project, lineWidth) {
  const w = Math.round(rect.w);
  const h = Math.round(rect.h);
  const local = (lng, lat) => {
    const [x, y] = project(lng, lat);
    return [x - rect.x, y - rect.y];
  };
  const { counts, max } = accumulateLines(lines, w, h, local, lineWidth);
  if (!max) return;
  const off = document.createElement('canvas');
  off.width = w;
  off.height = h;
  off.getContext('2d').putImageData(paintCounts(counts, max, w, h), 0, 0);
  ctx.drawImage(off, rect.x, rect.y);
}
