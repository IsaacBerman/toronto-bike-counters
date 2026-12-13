// The drawing at the top of each homepage card. Geometry comes from
// app/lib/home-previews, computed at build time.
import { W, H } from '../lib/home-previews';

const INK = '#16150f';
const LINE = '#d6d3c6';
const ACCENT = '#e8590c';

// Diagonal hatching at the street grid's 17°, used site-wide for missing,
// partial or estimated data.
function Hatch({ id, color = INK, opacity = 0.35, gap = 4 }) {
  return (
    <pattern id={id} width={gap} height={gap} patternUnits="userSpaceOnUse" patternTransform="rotate(-17)">
      <line x1="0" y1="0" x2="0" y2={gap} stroke={color} strokeWidth="1" strokeOpacity={opacity} />
    </pattern>
  );
}

function Frame({ children, label }) {
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="dd-preview"
      role="img"
      aria-label={label}
      preserveAspectRatio="xMidYMid meet"
    >
      {children}
    </svg>
  );
}

function City({ d, fill = 'none', stroke = LINE }) {
  return <path d={d} fill={fill} stroke={stroke} strokeWidth="1" strokeLinejoin="round" />;
}

const PREVIEWS = {
  elections: ({ data }) => (
    <Frame label="Map of wards coloured by winner">
      {data.elections.wards.map((w, i) => (
        <path key={i} d={w.d} fill={w.fill} stroke="#fff" strokeWidth="0.8" strokeLinejoin="round" />
      ))}
    </Frame>
  ),

  bikeCounters: ({ data }) => {
    const { bars, gaps, base } = data.bikeCounters;
    return (
      <Frame label="Weekly bike counts over three years">
        <defs><Hatch id="hp-bike-gap" color={INK} opacity={0.3} /></defs>
        {gaps.map((g, i) => (
          <rect key={`g${i}`} x={g.x} y={base - 40} width={g.w} height={40} fill="url(#hp-bike-gap)" />
        ))}
        {bars.map((b, i) => (
          <rect key={i} x={b.x} y={b.y} width={b.w} height={b.h} fill={ACCENT} />
        ))}
        <line x1="8" x2={W - 8} y1={base + 0.5} y2={base + 0.5} stroke={INK} strokeWidth="1" />
      </Frame>
    );
  },

  intersectionCounts: ({ data }) => (
    <Frame label="Map of intersection counts">
      <City d={data.city} fill="#fff" />
      {data.intersectionCounts.dots.map((d, i) => (
        <circle
          key={i}
          cx={d.x}
          cy={d.y}
          r={d.r}
          fill={d.bike ? '#ff35de' : '#006fa9'}
          fillOpacity={d.bike ? 0.8 : 0.22}
          stroke="#fff"
          strokeWidth="0.4"
        />
      ))}
    </Frame>
  ),

  transformToronto: ({ data }) => (
    <Frame label="Map of wards shaded by share of short trips by walking, cycling or transit">
      {data.transformToronto.wards.map((w, i) => (
        <path key={i} d={w.d} fill={w.fill} stroke="#fff" strokeWidth="0.8" strokeLinejoin="round" />
      ))}
    </Frame>
  ),

  slowZones: ({ data }) => (
    <Frame label="Subway map">
      <City d={data.slowZones.outline} fill="#fff" />
      {data.slowZones.lines.map((l, i) => (
        <path key={i} d={l.d} fill="none" stroke={l.color} strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
      ))}
      {data.slowZones.lines.flatMap((l, i) =>
        l.stations.map(([x, y], j) => <circle key={`${i}-${j}`} cx={x} cy={y} r="1.2" fill="#fff" />)
      )}
    </Frame>
  ),

  visionZero: ({ data }) => (
    <Frame label="Map of serious and fatal collisions">
      <City d={data.city} fill="#fff" />
      {data.visionZero.cells.map((c, i) => (
        <rect key={i} x={c.x} y={c.y} width={c.s} height={c.s} fill={c.fatal ? '#b3261e' : INK} fillOpacity={c.fatal ? 0.9 : 0.35} />
      ))}
    </Frame>
  ),

  buildingAge: ({ data }) => (
    <Frame label="Map of building ages">
      <City d={data.city} fill="#2b2a24" stroke="#2b2a24" />
      {data.buildingAge.cells.map((c, i) => (
        <rect key={i} x={c.x} y={c.y} width={c.s} height={c.s} fill={c.color} />
      ))}
    </Frame>
  ),

  councilBoards: ({ data }) => (
    <Frame label="Grid of councillors and the boards they sit on">
      {data.councilBoards.dots.map((d, i) => (
        <rect
          key={i}
          x={d.x}
          y={d.y}
          width={data.councilBoards.w}
          height={data.councilBoards.h}
          fill={d.state === 'lead' ? ACCENT : d.state === 'on' ? INK : '#e9e7de'}
        />
      ))}
    </Frame>
  ),

  downtownDefiner: ({ data }) => (
    <Frame label="A drawn outline of downtown">
      <defs><Hatch id="hp-downtown" color={ACCENT} opacity={0.7} gap={3.5} /></defs>
      <City d={data.downtownDefiner.outline} fill="#fff" />
      {data.downtownDefiner.wards.map((d, i) => (
        <path key={i} d={d} fill="none" stroke={LINE} strokeWidth="1" />
      ))}
      <path d={data.downtownDefiner.loop} fill="url(#hp-downtown)" stroke={ACCENT} strokeWidth="2.2" strokeLinejoin="round" />
    </Frame>
  ),

  whereWouldYouLive: ({ data }) => (
    <Frame label="Overlapping drawn areas on a city map">
      <City d={data.city} fill="#fff" />
      {data.whereWouldYouLive.blobs.map((d, i) => (
        <path key={i} d={d} fill={ACCENT} fillOpacity="0.16" stroke={ACCENT} strokeOpacity="0.55" strokeWidth="1" />
      ))}
    </Frame>
  ),

  videoCounter: () => (
    <Frame label="Vehicles crossing a counting line">
      <defs><Hatch id="hp-video" color={INK} opacity={0.18} gap={5} /></defs>
      <rect x="8" y="40" width={W - 16} height="78" fill="url(#hp-video)" />
      <line x1="8" x2={W - 8} y1="40" y2="40" stroke={INK} strokeWidth="1" />
      <line x1="8" x2={W - 8} y1="118" y2="118" stroke={INK} strokeWidth="1" />
      <line x1="8" x2={W - 8} y1="79" y2="79" stroke={INK} strokeWidth="1" strokeDasharray="10 8" strokeOpacity="0.5" />
      <line x1="232" x2="232" y1="28" y2="130" stroke={ACCENT} strokeWidth="2.5" />
      {[
        [48, 47, 54, 24], [150, 86, 42, 24], [214, 49, 46, 23], [318, 88, 28, 22],
      ].map(([x, y, w, h], i) => (
        <rect key={i} x={x} y={y} width={w} height={h} fill="none" stroke={i === 2 ? ACCENT : INK} strokeWidth="1.6" />
      ))}
      {[0, 1, 2, 3].map((i) => (
        <line key={i} x1={W - 66 + i * 8} x2={W - 66 + i * 8} y1="10" y2="26" stroke={INK} strokeWidth="2" />
      ))}
      <line x1={W - 70} x2={W - 38} y1="24" y2="12" stroke={ACCENT} strokeWidth="2" />
    </Frame>
  ),
};

export default function HomePreview({ name, data }) {
  const Preview = PREVIEWS[name];
  return Preview ? <Preview data={data} /> : null;
}
