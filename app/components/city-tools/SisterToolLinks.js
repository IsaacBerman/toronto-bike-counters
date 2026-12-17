import Link from 'next/link';

// The three crowdsourced city maps share one cities table, so a city's slug
// works in all of them. Each tool's results header has "Try another city" plus
// links to the other two tools for the same city, to keep people on the site.
// On phones the labels shorten and the padding tightens so the row fits on
// one line (see .dd-btn-row in globals.css).
const TOOLS = [
  { key: 'downtown', path: '/downtown-definer', label: 'Define downtown', short: 'Downtown' },
  { key: 'live', path: '/where-would-you-live', label: 'Where would you live', short: 'Where to live' },
  { key: 'subway', path: '/next-subway-line', label: 'Draw a subway line', short: 'Subway line' },
];

function Label({ full, short }) {
  return (
    <>
      <span className="sm:hidden">{short}</span>
      <span className="hidden sm:inline">{full}</span>
    </>
  );
}

export default function SisterToolLinks({ current, slug, onNewCity }) {
  return (
    <div className="dd-btn-row flex items-center flex-wrap gap-2">
      <button onClick={onNewCity} className="dd-btn dd-btn-ghost">
        <Label full="Try another city" short="New city" />
      </button>
      {TOOLS.filter((t) => t.key !== current).map((t) => (
        <Link key={t.key} href={`${t.path}/${slug}`} className="dd-btn dd-btn-ghost">
          <Label full={t.label} short={t.short} />
        </Link>
      ))}
    </div>
  );
}
