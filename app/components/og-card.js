import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MARK_VIEWBOX, MARK_INNER } from './site-mark';

// Shared pieces for the link cards (opengraph-image.js files): the site's
// title font and the logo + name header, so every card is branded the same
// way as the site header.
//
// The renderer behind next/og can't read the site's variable .woff2, so the
// cards use a static ExtraBold (800, the weight .dd-title uses) cut from
// Libre Franklin and subset to Latin.

export const OG_FONT = 'Libre Franklin';
export const OG_INK = '#16150f';
export const OG_PAPER = '#f3f2ec';

export async function ogFonts() {
  const [regular, extraBold] = await Promise.all([
    readFile(join(process.cwd(), 'app/fonts/libre-franklin-400.ttf')),
    readFile(join(process.cwd(), 'app/fonts/libre-franklin-800.ttf')),
  ]);
  return [
    { name: OG_FONT, data: regular, weight: 400, style: 'normal' },
    { name: OG_FONT, data: extraBold, weight: 800, style: 'normal' },
  ];
}

const MARK_SRC = `data:image/svg+xml;utf8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${MARK_VIEWBOX}">${MARK_INNER}</svg>`
)}`;

// The bike-with-eyes logo and "Observing the City", as in the site header.
export function OgBrand() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '18px' }}>
      {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
      <img src={MARK_SRC} width={90} height={48} />
      <div style={{ fontSize: '36px', fontWeight: 800, color: OG_INK, letterSpacing: '-0.02em' }}>
        Observing the City
      </div>
    </div>
  );
}
