// The site's mark for missing, partial or estimated data: diagonal lines at
// the street grid's 17°. Drop inside an <svg>'s <defs> (or a Recharts chart)
// and fill with url(#id).
export default function HatchPattern({ id, color = '#16150f', background = 'none', opacity = 0.35, gap = 5, width = 1.2 }) {
  return (
    <pattern id={id} width={gap} height={gap} patternUnits="userSpaceOnUse" patternTransform="rotate(-17)">
      {background !== 'none' && <rect width={gap} height={gap} fill={background} />}
      <line x1="0" y1="0" x2="0" y2={gap} stroke={color} strokeWidth={width} strokeOpacity={opacity} />
    </pattern>
  );
}
