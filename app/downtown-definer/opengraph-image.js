import { ImageResponse } from 'next/og';
import { OgBrand, ogFonts, OG_FONT } from '../components/og-card';

export const alt = 'Define the Neighbourhoods map tool';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function OgImage() {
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
          <div style={{ fontSize: '104px', fontWeight: 800, color: '#16150f', lineHeight: 1, letterSpacing: '-0.03em' }}>
            Define the Neighbourhoods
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
