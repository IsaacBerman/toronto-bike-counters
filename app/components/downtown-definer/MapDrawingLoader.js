'use client';

import { REGION_COLORS } from '../../lib/downtown-definer/allPlaces';

// Shown while the All neighbourhoods map is worked out: made-up neighbourhood
// outlines draw themselves one after another and fill in with the map's
// colours, then a dashed downtown goes round them, and it all fades and
// starts again. Styles (.dd-mapload*) are in globals.css; with reduced motion
// the finished sketch just sits there.

const P = {
  A: [12, 22], B: [92, 12], C: [162, 20], D: [228, 26], E: [222, 92], F: [230, 140],
  G: [152, 148], H: [82, 146], I: [10, 136], J: [14, 80], K: [86, 70], L: [150, 82], M: [112, 112],
};
// Each area as its corners and a colour index, drawn in this order.
const AREAS = [
  ['ABKJ', 0],
  ['BCLK', 1],
  ['CDEL', 2],
  ['JKHI', 3],
  ['KLMH', 6],
  ['LEFGM', 4],
  ['MGH', 5],
];

const pathOf = (corners) => `M${[...corners].map((c) => P[c].join(',')).join('L')}Z`;

export default function MapDrawingLoader() {
  return (
    <div
      className="h-96 lg:h-[36rem] w-full rounded-sm flex flex-col items-center justify-center gap-3 text-sm"
      style={{ color: 'var(--ink-3)' }}
      aria-busy="true"
    >
      <svg className="dd-mapload" viewBox="0 0 240 160" width="240" height="160" aria-hidden="true">
        <g className="dd-mapload-streets">
          {[40, 80, 120].map((y) => (
            <line key={`h${y}`} x1="0" y1={y} x2="240" y2={y} />
          ))}
          {[50, 100, 150, 200].map((x) => (
            <line key={`v${x}`} x1={x} y1="0" x2={x} y2="160" />
          ))}
        </g>
        {AREAS.map(([corners, c], i) => (
          <path
            key={corners}
            className="dd-mapload-area"
            d={pathOf(corners)}
            pathLength="1"
            fill={REGION_COLORS[c]}
            style={{ animationDelay: `${i * 0.22}s` }}
          />
        ))}
        <ellipse
          className="dd-mapload-downtown"
          cx="118"
          cy="118"
          rx="40"
          ry="24"
          pathLength="1"
          style={{ animationDelay: `${AREAS.length * 0.22}s` }}
        />
      </svg>
      Drawing the map…
    </div>
  );
}
