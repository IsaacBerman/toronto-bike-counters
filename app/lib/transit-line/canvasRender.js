// Client-only share card for "Draw the Next Subway Line" (each city's own word), built from the same
// primitives as the downtown card so the tools look like one family: muted
// street basemap, the area outside the city dimmed, bold header.
//
// Two panels: the visitor's own line, and everyone's lines as a heatmap (or the
// filtered group's, when a filter is on, with the panel label saying which).
import {
  MARGIN,
  HEADER_H,
  FOOTER_H,
  GAP,
  ACCENT,
  INK,
  setupMercator,
  drawBasemap,
  drawBoundaryMask,
  drawPanelLabel,
  INK_2,
  createCanvas,
  drawFrame,
  drawMark,
  cardFont,
} from '../downtown-definer/canvasRender';
import { drawLineHeat, strokeWidthPx, overlapWidthPx, stationRadiusPx, metersPerPixelAt } from './lineHeat';

export { canvasToFile } from '../downtown-definer/canvasRender';

const LINE_COLOR = '#2563eb';
const BASEMAP = 'light_all';

function clipTo(ctx, rect) {
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.w, rect.h);
  ctx.clip();
}

function drawYourLine(ctx, m, rect, line) {
  const pts = line.map(([lng, lat]) => m.project(lng, lat));
  ctx.save();
  clipTo(ctx, rect);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 11;
  ctx.stroke();
  ctx.strokeStyle = LINE_COLOR;
  ctx.lineWidth = 6;
  ctx.stroke();
  for (const [x, y] of pts) {
    ctx.beginPath();
    ctx.arc(x, y, 6, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = LINE_COLOR;
    ctx.stroke();
  }
  ctx.restore();
}

async function drawPanel(ctx, rect, { bbox, boundary, line, lines, label, labelColor, heatView }) {
  const m = setupMercator(bbox, rect);
  await drawBasemap(ctx, m, rect, BASEMAP);
  drawBoundaryMask(ctx, m, rect, boundary);
  if (lines?.length) {
    const centerLat = (bbox[1] + bbox[3]) / 2;
    const mpp = metersPerPixelAt(centerLat, m.z) / m.scale;
    // A touch heavier than on screen: the card is usually seen shrunk.
    drawLineHeat(
      ctx, rect, lines, m.project, strokeWidthPx(mpp) * 1.4,
      heatView === 'stations' ? stationRadiusPx(mpp) : null,
      overlapWidthPx(mpp) * 1.4
    );
  }
  if (line) drawYourLine(ctx, m, rect, line);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
  drawPanelLabel(ctx, rect, label, labelColor);
}

// yourLine and every entry of `lines` are [[lng, lat], ...].
// Header: the logo, then "The Next Tube Line" big (the city's own word, as on
// the page) with the city name small beneath it.
async function drawLineHeader(ctx, titleWord, cityName) {
  const markH = 52;
  const markW = await drawMark(ctx, MARGIN, 30, markH);
  const x = MARGIN + markW + 22;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = INK;
  ctx.font = cardFont(800, 54);
  ctx.fillText(`The Next ${titleWord} Line`, x, 84);
  ctx.fillStyle = INK_2;
  ctx.font = cardFont(600, 26);
  ctx.fillText(cityName, x, 124);
}

export async function renderShareCard({ cityName, titleWord = 'Subway', boundary, bbox, yourLine, lines, heatLabel, heatView, lineCount }) {
  const hasYours = yourLine && yourLine.length >= 2;
  const W = hasYours ? 1680 : 1080;
  const H = hasYours ? 1000 : 1080;
  const { canvas, ctx } = await createCanvas(W, H);

  const panelTop = HEADER_H + 16;
  const panelH = H - FOOTER_H - 16 - panelTop;
  const crowdLabel = heatLabel || (heatView === 'stations' ? "Everyone's stations" : "Everyone's lines");

  if (hasYours) {
    const panelW = (W - MARGIN * 2 - GAP) / 2;
    await drawPanel(ctx, { x: MARGIN, y: panelTop, w: panelW, h: panelH }, {
      bbox, boundary, line: yourLine, label: 'My line', labelColor: ACCENT,
    });
    await drawPanel(ctx, { x: MARGIN + panelW + GAP, y: panelTop, w: panelW, h: panelH }, {
      bbox, boundary, lines, label: crowdLabel, labelColor: INK, heatView,
    });
  } else {
    await drawPanel(ctx, { x: MARGIN, y: panelTop, w: W - MARGIN * 2, h: panelH }, {
      bbox, boundary, lines, label: crowdLabel, labelColor: INK, heatView,
    });
  }

  drawFrame(ctx, W, H, `Based on ${lineCount} submission${lineCount === 1 ? '' : 's'}`);
  await drawLineHeader(ctx, titleWord, cityName);
  return canvas;
}
