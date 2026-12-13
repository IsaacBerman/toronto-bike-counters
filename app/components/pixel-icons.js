// 16×16 pixel icons for the homepage, drawn with a few primitives and
// rendered as crisp SVG rects, one run of same-coloured pixels per rect.

const C = {
  k: '#16150f', // ink
  w: '#ffffff',
  l: '#d6d3c6', // light grey
  g: '#8a887c', // grey
  o: '#e8590c', // accent
  y: '#f8c300', // Line 1 yellow
  b: '#2a78d6',
  s: '#9fb9da',
  n: '#1f8a4c',
  m: '#cfe0c0', // pale green
  r: '#c62828',
  p: '#854a90',
  v: '#5b3fd6', // building eras, oldest to newest
  q: '#d6409a',
  f: '#f7835a',
  e: '#fbd02f',
};

function canvas() {
  const g = Array.from({ length: 16 }, () => Array(16).fill(null));
  const px = (x, y, c) => { x = Math.floor(x); y = Math.floor(y); if (x >= 0 && x < 16 && y >= 0 && y < 16) g[y][x] = c; };
  const rect = (x, y, w, h, c) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) px(i, j, c); };
  const box = (x, y, w, h, c) => { rect(x, y, w, 1, c); rect(x, y + h - 1, w, 1, c); rect(x, y, 1, h, c); rect(x + w - 1, y, 1, h, c); };
  const line = (x0, y0, x1, y1, c) => {
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      px(x0, y0, c);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  };
  const ring = (cx, cy, r, c) => {
    for (let y = -r - 1; y <= r + 1; y++) for (let x = -r - 1; x <= r + 1; x++) {
      const d = Math.hypot(x, y);
      if (d > r - 0.5 && d <= r + 0.5) px(cx + x, cy + y, c);
    }
  };
  const disc = (cx, cy, r, c) => {
    for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (Math.hypot(x, y) <= r + 0.3) px(cx + x, cy + y, c);
  };
  return { g, px, rect, box, line, ring, disc };
}

const ICONS = {
  elections: ({ rect, box, px }) => {
    rect(6, 1, 5, 5, 'w'); box(6, 1, 5, 5, 'k');
    px(7, 3, 'p'); px(8, 3, 'p'); px(8, 4, 'n'); px(9, 4, 'n');
    rect(1, 6, 15, 9, 'w'); box(1, 6, 15, 9, 'k');
    rect(1, 6, 15, 2, 'k'); rect(5, 6, 7, 1, 'g');
    rect(4, 10, 9, 2, 'o');
  },
  bikeCounters: ({ ring, line, px, rect }) => {
    ring(3, 11, 3, 'k'); ring(12, 11, 3, 'k');
    line(3, 11, 7, 11, 'o'); line(7, 11, 5, 6, 'o'); line(3, 11, 5, 6, 'o');
    line(5, 6, 10, 6, 'o'); line(10, 6, 7, 11, 'o'); line(10, 6, 12, 11, 'k');
    rect(4, 5, 3, 1, 'k'); line(10, 6, 10, 4, 'k'); rect(10, 3, 3, 1, 'k');
    px(3, 11, 'k'); px(12, 11, 'k'); px(7, 11, 'k');
  },
  intersectionCounts: ({ rect, px }) => {
    rect(0, 0, 16, 16, 'm');
    rect(6, 0, 4, 16, 'g'); rect(0, 6, 16, 4, 'g');
    for (let i = 0; i < 16; i += 3) { px(7, i, 'w'); px(i, 7, 'w'); }
    rect(6, 6, 4, 4, 'g');
    for (const x of [6, 8]) { px(x, 4, 'w'); px(x, 11, 'w'); }
    for (const y of [6, 8]) { px(4, y, 'w'); px(11, y, 'w'); }
    rect(8, 12, 2, 3, 'o'); rect(1, 8, 3, 2, 'b');
  },
  transformToronto: ({ g, ring }) => {
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const dx = x - 7.5, dy = y - 7.5;
      if (Math.hypot(dx, dy) > 6.8) continue;
      const a = (Math.atan2(dx, -dy) / (2 * Math.PI) + 1) % 1;
      g[y][x] = a < 0.42 ? 'n' : a < 0.62 ? 'b' : a < 0.7 ? 'y' : 'l';
    }
    ring(7.5, 7.5, 7, 'k');
  },
  slowZones: ({ rect, box, px }) => {
    rect(2, 1, 12, 14, 'y'); box(2, 1, 12, 14, 'k');
    px(2, 1, null); px(13, 1, null); px(3, 2, 'k'); px(12, 2, 'k');
    rect(4, 3, 8, 5, 's'); box(4, 3, 8, 5, 'k');
    rect(4, 10, 2, 2, 'w'); rect(10, 10, 2, 2, 'w');
    rect(7, 9, 2, 4, 'k');
    rect(3, 15, 2, 1, 'k'); rect(11, 15, 2, 1, 'k');
  },
  visionZero: ({ line, rect, g }) => {
    for (let y = 2; y < 15; y++) {
      const half = Math.floor(((y - 2) * 7) / 12);
      for (let x = 7 - half; x <= 8 + half; x++) g[y][x] = 'w';
    }
    line(7, 1, 0, 14, 'r'); line(8, 1, 15, 14, 'r'); rect(0, 14, 16, 2, 'r');
    line(7, 2, 1, 13, 'r'); line(8, 2, 14, 13, 'r');
    rect(7, 5, 2, 5, 'k'); rect(7, 11, 2, 2, 'k');
  },
  buildingAge: ({ rect, box, px }) => {
    const bands = ['v', 'q', 'f', 'e'];
    bands.forEach((c, i) => rect(3, 12 - i * 3.5 + 0.5 | 0, 10, 4, c));
    rect(3, 1, 10, 3, 'e');
    box(3, 1, 10, 15, 'k');
    for (let y = 3; y < 13; y += 3) for (const x of [5, 7, 9]) rect(x, y, 2, 2, 'w');
    rect(7, 13, 2, 3, 'k');
    px(8, 0, 'k');
  },
  councilBoards: ({ rect, box }) => {
    const people = [[1, 'p'], [6, 'o'], [11, 'n']];
    for (const [x, c] of people) {
      rect(x + 1, 4, 2, 2, 'f');
      rect(x, 7, 4, 4, c);
    }
    rect(0, 11, 16, 3, 't'); box(0, 11, 16, 3, 'k');
    rect(1, 14, 1, 2, 'k'); rect(14, 14, 1, 2, 'k');
  },
  downtownDefiner: ({ rect, ring, line, px }) => {
    rect(0, 1, 15, 13, 'w');
    for (let i = 1; i < 15; i += 4) { rect(i, 1, 1, 13, 'l'); rect(0, i, 15, 1, 'l'); }
    rect(0, 11, 15, 3, 's');
    ring(6, 7, 4, 'o');
    line(10, 15, 15, 10, 'y'); line(11, 15, 15, 11, 'y');
    px(10, 15, 'k'); px(15, 10, 'k'); px(9, 15, 'k');
  },
  whereWouldYouLive: ({ rect, box, line, g }) => {
    for (let y = 1; y < 8; y++) for (let x = 8 - y; x <= 7 + y; x++) g[y][x] = 'o';
    line(0, 8, 7, 1, 'k'); line(8, 1, 15, 8, 'k');
    rect(2, 8, 12, 7, 'w'); box(2, 8, 12, 8, 'k');
    rect(4, 10, 3, 3, 's'); box(4, 10, 3, 3, 'k');
    rect(9, 10, 3, 6, 'k');
  },
  videoCounter: ({ rect, box, px }) => {
    rect(1, 5, 10, 8, 'k');
    rect(11, 6, 4, 6, 'g'); box(11, 6, 4, 6, 'k');
    rect(3, 7, 5, 5, 'g'); rect(4, 8, 3, 3, 's'); rect(5, 9, 1, 1, 'w');
    rect(2, 2, 2, 2, 'r');
    rect(6, 2, 4, 3, 'k'); px(9, 2, 'g');
  },
};
// Council table top.
C.t = '#a07a0c';

export default function PixelIcon({ name, size = 48 }) {
  const cv = canvas();
  ICONS[name](cv);
  const rects = [];
  cv.g.forEach((row, y) => {
    let x = 0;
    while (x < 16) {
      const c = row[x];
      let w = 1;
      while (x + w < 16 && row[x + w] === c) w++;
      if (c) rects.push(<rect key={`${x}-${y}`} x={x} y={y} width={w} height={1} fill={C[c]} />);
      x += w;
    }
  });
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} shapeRendering="crispEdges" aria-hidden="true" className="dd-pixel">
      {rects}
    </svg>
  );
}
