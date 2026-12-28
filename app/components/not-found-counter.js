// The 404 page's graphic: a bike counter post, like the ones on Bloor, with
// "404" on its display in seven-segment digits. Unlit segments show faintly.

// Segments: a top, b top right, c bottom right, d bottom, e bottom left,
// f top left, g middle.
const DIGITS = { 0: 'abcdef', 4: 'bcfg' };

function segments(x, y, w, h, t) {
  const m = y + h / 2;
  return {
    a: [x + t, y, w - 2 * t, t],
    b: [x + w - t, y + t, t, h / 2 - 1.5 * t],
    c: [x + w - t, m + t / 2, t, h / 2 - 1.5 * t],
    d: [x + t, y + h - t, w - 2 * t, t],
    e: [x, m + t / 2, t, h / 2 - 1.5 * t],
    f: [x, y + t, t, h / 2 - 1.5 * t],
    g: [x + t, m - t / 2, w - 2 * t, t],
  };
}

function Digit({ digit, x, y }) {
  const on = DIGITS[digit];
  return Object.entries(segments(x, y, 22, 40, 4.5)).map(([k, [sx, sy, sw, sh]]) => (
    <rect key={k} x={sx} y={sy} width={sw} height={sh} rx={1.5} fill="#ffb020" opacity={on.includes(k) ? 1 : 0.12} />
  ));
}

export default function NotFoundCounter() {
  return (
    <svg viewBox="0 0 120 240" width="120" height="240" role="img" aria-label="A bike counter display reading 404">
      {/* post */}
      <rect x="52" y="150" width="16" height="82" fill="var(--ink-2)" />
      <rect x="36" y="228" width="48" height="8" rx="2" fill="var(--ink-2)" />
      {/* housing */}
      <rect x="10" y="8" width="100" height="146" rx="8" fill="var(--ink)" />
      {/* bike */}
      <g fill="none" stroke="var(--paper)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="40" cy="44" r="11" />
        <circle cx="80" cy="44" r="11" />
        <path d="M40 44 L52 26 L70 26 L80 44 M52 26 L60 44 L70 26 M48 20 L56 20 M70 26 L67 19 L73 19" />
        <path d="M40 44 L60 44" />
      </g>
      {/* display */}
      <rect x="18" y="72" width="84" height="62" rx="3" fill="#0c0b08" />
      <text x="60" y="84" textAnchor="middle" fontSize="7.5" fontWeight="700" letterSpacing="1" fill="#ffb020" opacity="0.75">
        BIKES TODAY
      </text>
      <Digit digit={4} x={24} y={89} />
      <Digit digit={0} x={49} y={89} />
      <Digit digit={4} x={74} y={89} />
    </svg>
  );
}
