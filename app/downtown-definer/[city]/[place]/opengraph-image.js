import { ImageResponse } from 'next/og';
import { OgBrand, ogFonts, OG_FONT } from '../../../components/og-card';
import { cityDisplayName } from '../../../lib/cityDisplayName';
import { getPlaceMeta } from '../../../lib/downtown-definer/placeMeta';
import { ALL_URL_SLUG } from '../../../lib/downtown-definer/placeNames';

export const alt = 'Define the Neighbourhoods map tool';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

function prettify(slug) {
  return decodeURIComponent(slug)
    .split('-')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

// Same card as the tool's, with the neighbourhood's name as the question.
export default async function OgImage({ params }) {
  const { city, place } = await params;
  const isAll = place === ALL_URL_SLUG;
  const [meta, cityName] = await Promise.all([
    isAll ? null : getPlaceMeta(city, decodeURIComponent(place)),
    cityDisplayName(city),
  ]);
  const name = meta?.name || prettify(place);
  const question = isAll ? `Where are ${cityName.short}'s neighbourhoods?` : `Where is ${name}?`;
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          background: '#f3f2ec',
          fontFamily: OG_FONT,
          padding: '64px',
        }}
      >
        <OgBrand />
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div style={{ fontSize: question.length > 28 ? '80px' : '104px', fontWeight: 800, color: '#16150f', lineHeight: 1, letterSpacing: '-0.03em' }}>
            {question}
          </div>
          <div style={{ display: 'flex', fontSize: '40px', fontWeight: 600, color: '#57554b', marginTop: '20px' }}>
            {cityName.display}
          </div>
        </div>
        <div style={{ display: 'flex', fontSize: '24px', fontWeight: 400, color: '#8a887c' }}>
          observingthecity.ca/downtown-definer
        </div>
      </div>
    ),
    { ...size, fonts: await ogFonts() }
  );
}
