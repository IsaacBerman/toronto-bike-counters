// 32×32 pixel icons for the homepage, inspired by Mac OS 8 Finder icons
// (not copies of them). Rendered as crisp SVG rects, one run of
// same-coloured pixels per rect.
//
// RULES FOR EVERY ICON. A new page's icon follows all of these; checkIcon()
// below warns in development about the ones code can test (marked *).
//
//  1. Grid. 32×32, shown only at whole multiples of that (64px on the
//     homepage) so every pixel stays square.
//  2. Subject. One physical object, or a tight group that reads as one
//     (three people at a table), seen straight on from the front or side like
//     the rest of the set. Not a chart, a map tile or a screenshot of the
//     page. A Toronto detail is welcome (Line 1 yellow, the TTC train front).
//  3. Silhouette.* The object has its own shape and leaves empty space round
//     it; it must not fill the square like a tile. Its longer side spans
//     about 24–30px so the set looks evenly sized.
//  4. Margin.* Keep coloured fills off the outermost row and column, so the
//     outline has room to go round them. Black may touch the edge.
//  5. Fills only. Draw flat colour fills. Do not draw the outer outline or
//     any shading: finish() adds a 1px black outline round the whole
//     silhouette and lights every fill from the top left (lighter edge top
//     and left, darker edge bottom and right), the same way for every icon.
//     Draw black yourself only for inside lines and details (a slot, a door,
//     a window frame).
//  6. Overlaps. A part lying on top of another fill (the pencil on the map)
//     draws its own black outline, since finish() only outlines against
//     empty space.
//  7. Colour.* Use only the keys in C. A new colour is added there with its
//     light and dark shades. Keep loud colours to small areas; let white,
//     greys and one or two accents carry the icon.
//  8. Never: anti-aliasing, gradients, dithering, soft or drop shadows,
//     letters or numbers, emoji.
//  9. Check. Look at it zoomed in and beside the rest of the set on the
//     homepage before calling it done; it should match their weight and
//     level of detail.

const N = 32;

// Fill colours, each with the lighter edge it takes facing the light (top and
// left) and the darker edge facing away (bottom and right).
const C = {
  k: ['#16150f'], // ink, also the outline
  w: ['#ffffff', '#ffffff', '#c9c6b8'],
  l: ['#dddbd2', '#ffffff', '#a8a596'], // light grey
  g: ['#8a887c', '#b4b2a6', '#5e5c52'], // grey
  d: ['#4a4840', '#74726a', '#2e2d27'], // dark grey
  o: ['#e8590c', '#ff8a4c', '#a83d05'], // accent
  y: ['#f8c300', '#ffe266', '#b38c00'], // Line 1 yellow
  b: ['#2a78d6', '#6aa6ee', '#1a4f91'],
  s: ['#9fb9da', '#d2e0f1', '#6d8bb3'], // glass, water
  n: ['#1f8a4c', '#4fbb7b', '#135c32'],
  m: ['#cfe0c0', '#eef6e6', '#9fb68c'], // pale green
  r: ['#c62828', '#ec5b5b', '#8a1717'],
  p: ['#854a90', '#b47cbf', '#5a2f62'],
  v: ['#5b3fd6', '#8a73ec', '#3b2797'], // building eras, oldest to newest
  q: ['#d6409a', '#ef7cc0', '#99286b'],
  f: ['#f7835a', '#ffb091', '#c2552f'],
  e: ['#fbd02f', '#ffe680', '#c09a0c'],
  h: ['#f2c79b', '#fde3c8', '#c89a6c'], // skin
  i: ['#f4a3b5', '#ffd0da', '#c4707f'], // eraser
  t: ['#a07a0c', '#cda33a', '#6e5306'], // wood
};

function canvas() {
  const g = Array.from({ length: N }, () => Array(N).fill(null));
  const px = (x, y, c) => { x = Math.floor(x); y = Math.floor(y); if (x >= 0 && x < N && y >= 0 && y < N) g[y][x] = c; };
  // Paint every pixel whose centre passes the test.
  const shape = (test, c) => { for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (test(x + 0.5, y + 0.5)) g[y][x] = c; };
  const rect = (x, y, w, h, c) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) px(i, j, c); };
  const box = (x, y, w, h, c) => { rect(x, y, w, 1, c); rect(x, y + h - 1, w, 1, c); rect(x, y, 1, h, c); rect(x + w - 1, y, 1, h, c); };
  const line = (x0, y0, x1, y1, c, thick = 1) => {
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      rect(x0, y0, thick, thick, c);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  };
  const disc = (cx, cy, r, c) => shape((x, y) => Math.hypot(x - cx, y - cy) <= r, c);
  const ring = (cx, cy, r, t, c) => shape((x, y) => { const d = Math.hypot(x - cx, y - cy); return d <= r && d > r - t; }, c);
  // Triangle with its apex at (ax, top), widening to x0..x1 at the bottom.
  const tri = (ax, top, x0, x1, bottom, c) => shape((x, y) => {
    if (y < top || y > bottom) return false;
    const k = (y - top) / (bottom - top);
    return x >= ax - (ax - x0) * k && x <= ax + (x1 - ax) * k;
  }, c);
  return { g, px, shape, rect, box, line, disc, ring, tri };
}

// Outline the silhouette, then light the fills from the top left.
function finish(g) {
  const at = (x, y) => (x < 0 || y < 0 || x >= N || y >= N ? null : g[y][x]);

  // An empty pixel touching a coloured one becomes outline. Black parts are
  // already their own outline, so they do not get a second one.
  const ink = [];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    if (g[y][x]) continue;
    const near = [at(x, y - 1), at(x - 1, y), at(x + 1, y), at(x, y + 1)];
    if (near.some((c) => c && c !== 'k')) ink.push([x, y]);
  }
  for (const [x, y] of ink) g[y][x] = 'k';

  // A pixel against the outline on its top or left takes the light shade, on
  // its bottom or right the dark one. A run only 1px thick has the outline on
  // both sides and stays its plain colour.
  const edge = (x, y) => { const c = at(x, y); return !c || c === 'k'; };
  const out = g.map((row) => row.slice());
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const c = g[y][x];
    if (!c || c === 'k') continue;
    const lit = edge(x, y - 1) + edge(x - 1, y);
    const dark = edge(x, y + 1) + edge(x + 1, y);
    if (lit > dark) out[y][x] = `${c}+`;
    else if (dark > lit) out[y][x] = `${c}-`;
  }
  return out;
}

function fill(code) {
  const [base, light, dark] = C[code[0]];
  if (code[1] === '+') return light ?? base;
  if (code[1] === '-') return dark ?? base;
  return base;
}

const ICONS = {
  // A ballot going into a ballot box.
  elections: ({ rect, box, line }) => {
    rect(10, 2, 12, 13, 'w');
    line(12, 7, 14, 9, 'n', 2); line(14, 9, 19, 4, 'n', 2);
    rect(3, 13, 26, 4, 'l');
    rect(4, 17, 24, 12, 'w');
    rect(3, 17, 26, 1, 'k');
    rect(8, 14, 16, 2, 'k');
    rect(8, 21, 16, 4, 'o'); box(8, 21, 16, 4, 'k');
  },

  bikeCounters: ({ ring, line, rect, px }) => {
    ring(7.5, 23.5, 7.3, 2, 'k'); ring(24.5, 23.5, 7.3, 2, 'k');
    px(7, 23, 'k'); px(24, 23, 'k');
    // 2px tubes; the bottom bracket sits well forward of the rear hub so the
    // rear triangle stays open.
    const tube = (a, b, c, d) => line(a, b, c, d, 'o', 2);
    tube(7, 22, 15, 22);  // chainstay
    tube(7, 22, 12, 11);  // seatstay
    tube(12, 11, 15, 22); // seat tube
    tube(12, 11, 22, 11); // top tube
    tube(22, 11, 15, 22); // down tube
    line(22, 11, 24, 22, 'o', 2); // fork
    line(22, 11, 21, 7, 'o', 2);  // stem
    line(12, 11, 11, 8, 'o', 2);  // seat post
    rect(8, 7, 6, 2, 'k');        // saddle
    rect(19, 6, 6, 2, 'k');       // handlebar
  },

  // A traffic signal: counts are taken at signalled intersections.
  intersectionCounts: ({ rect, disc, px }) => {
    rect(14, 27, 4, 4, 'g');
    rect(10, 1, 12, 27, 'y');
    for (const [x, y] of [[10, 1], [21, 1], [10, 27], [21, 27]]) px(x, y, null);
    [['r', 6], ['y', 14], ['n', 22]].forEach(([c, y]) => {
      disc(16, y, 4, 'k');
      disc(16, y, 3, c === 'y' ? 'o' : c);
      rect(7, y - 4, 3, 2, 'd'); rect(22, y - 4, 3, 2, 'd'); // visor wings
    });
  },

  transformToronto: ({ shape }) => {
    shape((x, y) => {
      const dx = x - 16, dy = y - 16;
      return Math.hypot(dx, dy) <= 14;
    }, 'l');
    shape((x, y) => {
      const dx = x - 16, dy = y - 16;
      if (Math.hypot(dx, dy) > 14) return false;
      const a = (Math.atan2(dx, -dy) / (2 * Math.PI) + 1) % 1;
      return a < 0.42;
    }, 'n');
    shape((x, y) => {
      const dx = x - 16, dy = y - 16;
      if (Math.hypot(dx, dy) > 14) return false;
      const a = (Math.atan2(dx, -dy) / (2 * Math.PI) + 1) % 1;
      return a >= 0.42 && a < 0.62;
    }, 'b');
    shape((x, y) => {
      const dx = x - 16, dy = y - 16;
      if (Math.hypot(dx, dy) > 14) return false;
      const a = (Math.atan2(dx, -dy) / (2 * Math.PI) + 1) % 1;
      return a >= 0.62 && a < 0.7;
    }, 'y');
  },

  // The front of a Line 1 train.
  slowZones: ({ rect, box, px }) => {
    rect(4, 2, 24, 25, 'y');
    for (const [x, y] of [[4, 2], [5, 2], [4, 3], [27, 2], [26, 2], [27, 3]]) px(x, y, null);
    rect(9, 3, 14, 3, 'k');
    rect(11, 4, 10, 1, 'o');
    rect(7, 7, 18, 9, 's'); box(7, 7, 18, 9, 'k');
    rect(8, 8, 4, 2, 'w');
    rect(7, 19, 5, 3, 'w'); box(7, 19, 5, 3, 'k');
    rect(20, 19, 5, 3, 'w'); box(20, 19, 5, 3, 'k');
    rect(14, 17, 4, 8, 'd');
    rect(6, 27, 6, 3, 'k'); rect(20, 27, 6, 3, 'k');
  },

  visionZero: ({ tri, rect }) => {
    tri(16, 1, 1, 31, 29, 'r');
    tri(16, 8, 6, 26, 26, 'w');
    rect(15, 12, 3, 8, 'k');
    rect(15, 22, 3, 3, 'k');
  },

  // Floors in era colours, one row of windows per floor.
  buildingAge: ({ rect, px }) => {
    ['e', 'f', 'q', 'v'].forEach((c, i) => {
      const y = 5 + i * 6;
      rect(8, y, 16, 6, c);
      for (const x of [11, 15, 19]) if (!(i === 3 && x === 15)) rect(x, y + 1, 2, 3, 's');
    });
    rect(14, 25, 4, 5, 'd');
    rect(15, 2, 2, 3, 'g'); px(15, 1, 'r'); px(16, 1, 'r');
  },

  // Three members behind a council table.
  councilBoards: ({ rect, disc }) => {
    const people = [[6, 'p'], [16, 'o'], [26, 'n']];
    for (const [cx, c] of people) {
      disc(cx, 8, 3.5, 'h');
      rect(cx - 4, 13, 8, 9, c);
    }
    rect(1, 20, 30, 4, 't');
    rect(3, 24, 3, 6, 't'); rect(26, 24, 3, 6, 't');
  },

  // A folded street map with a ring drawn on it, and a pencil.
  downtownDefiner: ({ rect, ring, px }) => {
    rect(1, 4, 9, 20, 'w'); rect(10, 3, 9, 20, 'l'); rect(19, 4, 9, 20, 'w');
    rect(1, 18, 9, 6, 's'); rect(10, 17, 9, 6, 's'); rect(19, 18, 9, 6, 's');
    rect(1, 11, 27, 1, 'g'); rect(5, 4, 1, 14, 'g'); rect(23, 4, 1, 14, 'g');
    rect(10, 3, 1, 20, 'k'); rect(19, 4, 1, 20, 'k');
    ring(14, 11, 6, 2, 'o');
    // Pencil across the map's corner: pink eraser, metal band, yellow body,
    // sharpened wood and a graphite point, from top right to bottom left.
    // `along` runs down its axis, `across` measures off it. It lies on top of
    // the map, so it gets its own outline rather than the automatic one.
    const pencil = (x, y) => {
      const along = x - y, across = Math.abs(x + y - 44);
      if (along >= 12 && along <= 15 && across <= 2) return 'i';
      if (along >= 9 && along <= 11 && across <= 2) return 'l';
      if (along >= -5 && along <= 8 && across <= 2) return 'y';
      if (along >= -9 && along <= -6 && across <= (along + 10) / 2) return 'h';
      if (along >= -11 && along <= -10 && across === 0) return 'k';
      return null;
    };
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      if (pencil(x, y)) continue;
      if ([[0, -1], [-1, 0], [1, 0], [0, 1]].some(([dx, dy]) => pencil(x + dx, y + dy))) px(x, y, 'k');
    }
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      const c = pencil(x, y);
      if (c) px(x, y, c);
    }
  },

  whereWouldYouLive: ({ tri, rect, box }) => {
    rect(21, 4, 4, 7, 'r');
    tri(16, 2, 1, 31, 14, 'o');
    rect(5, 15, 22, 15, 'w');
    rect(3, 14, 26, 1, 'k');
    rect(8, 18, 6, 6, 's'); box(8, 18, 6, 6, 'k'); rect(10, 18, 1, 6, 'k'); rect(8, 20, 6, 1, 'k');
    rect(18, 19, 5, 11, 'd');
    rect(21, 24, 1, 1, 'y');
  },

  // A route map board on two legs: the existing line in Line 1 yellow, a new
  // line drawn across it in the accent, with stations.
  nextSubwayLine: ({ rect, line, box, px }) => {
    rect(2, 4, 28, 17, 'w');
    rect(7, 21, 3, 9, 'g'); rect(22, 21, 3, 9, 'g');
    rect(4, 11, 24, 2, 'y');
    line(5, 17, 25, 6, 'o', 2);
    const station = (x, y) => { box(x, y, 4, 4, 'k'); rect(x + 1, y + 1, 2, 2, 'w'); };
    station(4, 16); station(16, 10); station(23, 5);
    px(9, 11, 'k'); px(9, 12, 'k'); px(24, 11, 'k'); px(24, 12, 'k');
  },

  // A speedometer with the needle near the red.
  driverSpeeds: ({ disc, shape, line }) => {
    disc(16, 16, 14, 'd');
    disc(16, 16, 11.5, 'w');
    // Screen angles, y down: the dial sweeps clockwise from bottom left
    // (135°) over the top to bottom right (405°, i.e. 45°).
    const deg = (x, y) => (Math.atan2(y - 16, x - 16) * 180) / Math.PI;
    shape((x, y) => {
      const d = Math.hypot(x - 16, y - 16);
      const a = deg(x, y);
      return d <= 11.5 && d > 8.5 && a > -15 && a < 45;
    }, 'r');
    for (let a = 135; a <= 405; a += 45) {
      const r = (a * Math.PI) / 180;
      line(Math.round(16 + Math.cos(r) * 8), Math.round(16 + Math.sin(r) * 8), Math.round(16 + Math.cos(r) * 10), Math.round(16 + Math.sin(r) * 10), 'k');
    }
    line(16, 16, 24, 10, 'o', 2);
    disc(16.5, 16.5, 2.2, 'k');
    shape((x, y) => y > 25 && Math.hypot(x - 16, y - 16) <= 11.5, 'l');
  },

  // A film-reel camcorder.
  videoCounter: ({ rect, disc, ring, shape }) => {
    disc(9, 7, 5, 'd'); disc(20, 7, 5, 'd');
    ring(9, 7, 2, 1, 'l'); ring(20, 7, 2, 1, 'l');
    rect(3, 12, 20, 14, 'g');
    rect(23, 16, 3, 6, 'd');
    shape((x, y) => x >= 26 && x <= 30 && Math.abs(y - 19) <= 3 + (x - 26) * 0.6, 'd');
    rect(5, 14, 3, 3, 'r');
    rect(6, 20, 13, 3, 'l');
    rect(8, 26, 3, 4, 'd'); rect(15, 26, 3, 4, 'd');
  },
};

// Warns about breaks of the rules code can test (3, 4 and 7 above). Runs on
// the raw fills, before finish() adds the outline and shading.
function checkIcon(name, g) {
  const problems = [];
  let filled = 0, x0 = N, y0 = N, x1 = -1, y1 = -1;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const c = g[y][x];
    if (!c) continue;
    filled++;
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    if (!C[c]) problems.push(`colour "${c}" at ${x},${y} is not in the palette`);
    if (c !== 'k' && (x === 0 || y === 0 || x === N - 1 || y === N - 1)) problems.push(`fill touches the edge at ${x},${y}`);
  }
  const span = Math.max(x1 - x0, y1 - y0) + 1;
  if (span < 24) problems.push(`only ${span}px across; aim for 24–30`);
  if (filled > N * N * 0.8) problems.push('fills the square like a tile; give it its own silhouette');
  if (problems.length) console.warn(`Pixel icon "${name}" breaks the icon rules:\n  ${[...new Set(problems)].slice(0, 6).join('\n  ')}`);
}

export default function PixelIcon({ name, size = 64 }) {
  if (!ICONS[name]) throw new Error(`No pixel icon named "${name}"; add one to ICONS following the rules at the top of pixel-icons.js`);
  const cv = canvas();
  ICONS[name](cv);
  if (process.env.NODE_ENV !== 'production') checkIcon(name, cv.g);
  const grid = finish(cv.g);
  const rects = [];
  grid.forEach((row, y) => {
    let x = 0;
    while (x < N) {
      const c = row[x];
      let w = 1;
      while (x + w < N && row[x + w] === c) w++;
      if (c) rects.push(<rect key={`${x}-${y}`} x={x} y={y} width={w} height={1} fill={fill(c)} />);
      x += w;
    }
  });
  return (
    <svg viewBox={`0 0 ${N} ${N}`} width={size} height={size} shapeRendering="crispEdges" aria-hidden="true" className="dd-pixel">
      {rects}
    </svg>
  );
}
