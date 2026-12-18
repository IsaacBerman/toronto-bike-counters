// Client-only line heatmap. Every submitted line is stroked onto a canvas and
// the strokes are COUNTED per pixel, so where many people drew the same
// corridor the band turns darker and wider, and a corridor nobody shares
// stays a thin pale stroke. Used by the live map and the share card.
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

// The same yellow-to-red ramp as Where is downtown, so the drawing tools read
// as one family. Its first three steps vanish on a light basemap, so it starts
// at the fourth (#fed976, still yellow). The busiest 15% (TOP_BAND) gets one step darker than the
// downtown ramp goes, an oxblood red, so the favourite corridor is a different
// shade from the strong runners-up rather than a slightly darker red.
const RAMP = HEATMAP_RAMP.slice(3);
// Below this the colour stays the ramp's first step, yellow, as the faint end
// of the downtown heatmap does. Spread over the whole ramp, the faint haze of
// lightly shared spots came out light orange, which reads as peach on the map.
const YELLOW_BELOW = 0.3;
const TOP_BAND = 0.85;
const TOP_RGB = [0x5c, 0x00, 0x19];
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

// Station view: how far from a spot a station counts as "here". About two
// blocks: wide enough that stops a few doors apart agree, narrow enough that
// neighbouring downtown stations stay separate.
export const STATION_RADIUS_M = 250;
export function stationRadiusPx(metersPerPixel) {
  return Math.max(2, STATION_RADIUS_M / metersPerPixel);
}

// Width in CSS px over which overlap is measured: the same ~150 m as a stroke
// but without the 4px floor. Zoomed out, the floor makes a stroke wider than
// 150 m on the ground; measuring overlap at that width counted proposals on
// nearby parallel streets as one route, so the whole-city view smeared
// corridors into murky bands that separate one zoom level in.
export function overlapWidthPx(metersPerPixel) {
  return Math.min(14, 150 / metersPerPixel);
}

export function metersPerPixelAt(lat, zoom) {
  return (40075016.686 * Math.cos((lat * Math.PI) / 180)) / 2 ** (zoom + 8);
}

// lines: [[lng, lat], ...][]; project(lng, lat) -> [x, y] in canvas pixels.
// Returns { counts: Uint16Array(width * height), max }.
export function accumulateLines(lines, width, height, project, lineWidth) {
  return accumulate(lines, width, height, (ctx, line) => {
    ctx.lineWidth = lineWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    line.forEach(([lng, lat], k) => {
      const [x, y] = project(lng, lat);
      if (k === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  });
}

// The station view. Every point of a line is a station someone tapped, so each
// line's stations are drawn as discs of `radius` px and filled as ONE path:
// overlapping discs from the same line fill once, so a pixel's count is the
// number of lines with a station within that radius, and one person's
// closely spaced stops can't make a hot spot alone.
export function accumulateStations(lines, width, height, project, radius) {
  return accumulate(lines, width, height, (ctx, line) => {
    ctx.beginPath();
    for (const [lng, lat] of line) {
      const [x, y] = project(lng, lat);
      ctx.moveTo(x + radius, y);
      ctx.arc(x, y, radius, 0, Math.PI * 2);
    }
    ctx.fill();
  });
}

function accumulate(lines, width, height, draw) {
  const counts = new Uint16Array(width * height);
  if (!lines.length || width <= 0 || height <= 0) return { counts, max: 0 };

  // OffscreenCanvas where there's no document: the map draws in a worker.
  let canvas;
  if (typeof document === 'undefined') {
    canvas = new OffscreenCanvas(width, height);
  } else {
    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  for (let start = 0; start < lines.length; start += BATCH) {
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'lighter';

    const end = Math.min(lines.length, start + BATCH);
    for (let i = start; i < end; i++) {
      const line = lines[i];
      if (!line || line.length < 2) continue;
      const style = CHANNEL_STYLES[Math.floor((i - start) / PER_CHANNEL)];
      ctx.strokeStyle = style;
      ctx.fillStyle = style;
      draw(ctx, line);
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

// One running-mean pass of radius r, across (dx = 1) or down (dx = width).
function boxPass(src, dst, width, height, r, across) {
  const span = 2 * r + 1;
  const lines = across ? height : width;
  const len = across ? width : height;
  const step = across ? 1 : width;
  for (let l = 0; l < lines; l++) {
    const base = across ? l * width : l;
    let sum = 0;
    // Edges clamp to the nearest pixel.
    for (let k = -r; k <= r; k++) sum += src[base + Math.min(len - 1, Math.max(0, k)) * step];
    for (let i = 0; i < len; i++) {
      dst[base + i * step] = sum / span;
      const add = Math.min(len - 1, i + r + 1);
      const drop = Math.max(0, i - r);
      sum += src[base + add * step] - src[base + drop * step];
    }
  }
}

// Gaussian-ish blur (three box passes each way) with the given sigma in px.
function blur(counts, width, height, sigma) {
  let a = Float32Array.from(counts);
  let b = new Float32Array(counts.length);
  const r = Math.max(1, Math.round(Math.sqrt(4 * sigma * sigma + 1) / 2 - 0.5));
  for (let pass = 0; pass < 3; pass++) {
    boxPass(a, b, width, height, r, true);
    boxPass(b, a, width, height, r, false);
  }
  return a;
}

// A light [1, 2, 1] smoothing across and then down: each stroke at its own
// width, with soft edges.
function smooth(counts, width, height) {
  const tmp = new Float32Array(counts.length);
  const out = new Float32Array(counts.length);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const c = counts[row + x];
      const l = x > 0 ? counts[row + x - 1] : c;
      const r = x < width - 1 ? counts[row + x + 1] : c;
      tmp[row + x] = (l + 2 * c + r) / 4;
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const c = tmp[i];
      const u = y > 0 ? tmp[i - width] : c;
      const d = y < height - 1 ? tmp[i + width] : c;
      out[i] = (u + 2 * c + d) / 4;
    }
  }
  return out;
}

// Colour the counts into an ImageData-sized RGBA buffer. Settled by testing
// palettes, curves and widths on made-up maps from 8 to 5,000 lines:
//
// - Two layers, and each spot takes the stronger: every stroke at its own
//   width, and a blur about 150 m wide that only counts where lines
//   overlap. The blur is measured in "lines near here" (1 at a lone stroke's
//   centre), and fades in between one and two, so a lone stroke never widens
//   and any overlap spreads into a wider band, on a map of 8 lines or 5,000.
// - Colour follows (share of the busiest spot, counted as at least MIN_SCALE
//   lines) ^ 0.4, yellow up to YELLOW_BELOW. A straight share left
//   every corridor but the top one the same pale colour; a log scale made
//   every corridor look like the favourite. The busiest 15% is oxblood.
// - Busier spots are drawn more solidly, so colours don't wash out.
// - A spot only one line passes is always drawn yellow and faint, on any map
//   size, so one person's outlier never reads as a corridor.
// - With more than 400 lines, spots crossed by fewer than 1 in 400 of them
//   fade further: with thousands of lines, scribbles otherwise haze the city.
const CURVE = 0.4;
const NOISE_FLOOR = 1 / 400;
// The scale never treats fewer than this many overlapping lines as the
// busiest spot. Without it, a map of a dozen different ideas paints every lone
// line strong red and the places where two lines merely cross turn darkest. With
// it, a lone line stays yellow and the deepest red needs about six lines on the
// same route. Maps with real corridors are unchanged.
const MIN_SCALE = 8;
// Abramowitz-Stegun approximation, good to 1e-7.
function erf(x) {
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return x < 0 ? -y : y;
}
// Colour position for a spot only one line passes: the yellow end of the ramp.
const LONE_T = 0;

// overlapPx: blur width for the overlap measure (overlapWidthPx, scaled like
// strokePx). Defaults to the stroke width.
export function paintCounts(counts, width, height, total, strokePx, overlapPx = strokePx) {
  // Centre value of one stroke after that blur, so `near` reads as "lines
  // near here" (1 at a lone stroke's centre); 0.3829 when the two are equal.
  const SINGLE_PEAK = erf(strokePx / (2 * Math.SQRT2 * overlapPx));
  const sharp = smooth(counts, width, height);
  const near = blur(counts, width, height, overlapPx);
  const v = new Float32Array(counts.length);
  let max = 0;
  for (let p = 0; p < v.length; p++) {
    const n = near[p] / SINGLE_PEAK;
    near[p] = n;
    const wide = n * Math.min(1, Math.max(0, n - 1));
    v[p] = Math.max(sharp[p], wide);
    if (v[p] > max) max = v[p];
  }
  return colour(v, near, width, height, total, max);
}

// Station counts are already "lines with a station within the radius", so
// they only need a slight blur to soften the disc edges.
export function paintStations(counts, width, height, total, radiusPx) {
  const v = blur(counts, width, height, Math.max(1, radiusPx * 0.24));
  let max = 0;
  for (let p = 0; p < v.length; p++) if (v[p] > max) max = v[p];
  return colour(v, v, width, height, total, max);
}

// v: the value to colour; near: how many lines are near (for the lone fade).
function colour(v, near, width, height, total, max) {
  const image = new ImageData(width, height);
  if (!max) return image;
  max = Math.max(max, MIN_SCALE);
  const floor = total * NOISE_FLOOR;
  // Lone strokes keep at most this share of their opacity: 55% on a tiny map,
  // down to 35% from 100 lines on.
  const loneKeep = 0.55 - 0.2 * Math.min(1, Math.max(0, (total - 10) / 90));
  const out = image.data;
  const last = RAMP_RGB.length - 1;
  for (let p = 0, q = 0; p < v.length; p++, q += 4) {
    const n = v[p];
    if (n < 0.08) continue;
    let t = Math.min(1, n / max) ** CURVE;
    let alpha = Math.min(1, 0.12 + t);
    // A spot only one person drew near is an outlier: always the palest
    // colour and faint, blending back to normal as a second line runs
    // alongside. Measured over the stroke-wide neighbourhood, not the pixel,
    // so two lone lines merely crossing don't make a red dot.
    if (near[p] < 2) {
      const single = Math.min(1, 2 - near[p]);
      t = t * (1 - single) + LONE_T * single;
      alpha *= 1 - single * (1 - loneKeep);
    }
    if (floor > 1 && n < floor) alpha *= n / floor;
    const [r, g, b] = t >= TOP_BAND
      ? TOP_RGB
      : t < YELLOW_BELOW
        ? RAMP_RGB[0]
        : RAMP_RGB[1 + Math.round(((t - YELLOW_BELOW) / (TOP_BAND - YELLOW_BELOW)) * (last - 1))];
    out[q] = r;
    out[q + 1] = g;
    out[q + 2] = b;
    out[q + 3] = Math.round(255 * alpha);
  }
  return image;
}

// Draw the whole heatmap into `rect` of an existing canvas (the share card).
// `project` maps [lng, lat] to that canvas's coordinates. `stationPx`, when
// given, draws the station view with that radius instead of the lines.
export function drawLineHeat(ctx, rect, lines, project, lineWidth, stationPx, overlapPx = lineWidth) {
  const w = Math.round(rect.w);
  const h = Math.round(rect.h);
  const local = (lng, lat) => {
    const [x, y] = project(lng, lat);
    return [x - rect.x, y - rect.y];
  };
  const { counts, max } = stationPx
    ? accumulateStations(lines, w, h, local, stationPx)
    : accumulateLines(lines, w, h, local, lineWidth);
  if (!max) return;
  const heat = stationPx
    ? paintStations(counts, w, h, lines.length, stationPx)
    : paintCounts(counts, w, h, lines.length, lineWidth, overlapPx);
  const off = document.createElement('canvas');
  off.width = w;
  off.height = h;
  off.getContext('2d').putImageData(heat, 0, 0);
  ctx.drawImage(off, rect.x, rect.y);
}
