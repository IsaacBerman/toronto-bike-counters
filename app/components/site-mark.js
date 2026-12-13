// The site mark: a bike whose wheels are a pair of eyes, looking ahead. The
// same markup feeds the header, the homepage and the icons
// (scripts/build-logo.mjs).
export const MARK_VIEWBOX = '2 4 120 64';
export const MARK_INNER = `<path d="M27 43 L56 43 L47 20 Z M47 20 L83 20 L56 43 M83 20 L95 43 M83 20 L85 11 L93 11 M47 20 L45 13 M39 12 L51 12" fill="none" stroke="#16150f" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="56" cy="43" r="3.5" fill="#16150f"/><circle cx="27" cy="43" r="19" fill="#fff" stroke="#16150f" stroke-width="5.5"/><circle cx="95" cy="43" r="19" fill="#fff" stroke="#16150f" stroke-width="5.5"/><circle cx="33" cy="41" r="8.5" fill="#e8590c"/><circle cx="101" cy="41" r="8.5" fill="#e8590c"/><circle cx="34" cy="41" r="4.2" fill="#16150f"/><circle cx="102" cy="41" r="4.2" fill="#16150f"/><circle cx="35.5" cy="39" r="1.4" fill="#fff"/><circle cx="103.5" cy="39" r="1.4" fill="#fff"/>`;

export default function SiteMark({ className, width }) {
  return (
    <svg
      viewBox={MARK_VIEWBOX}
      width={width}
      height={width ? Math.round((width * 64) / 120) : undefined}
      className={className}
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: MARK_INNER }}
    />
  );
}
