import { ImageResponse } from 'next/og';
import { OgBrand, ogFonts, OG_FONT } from '../og-card';

const SIZE = { width: 1200, height: 630 };

// The link card for /next-subway-line and its city pages, which pass their
// own title ("Draw the Next Tube Line for London"). The type steps down for
// longer titles so none runs past two lines.
export async function renderLineCard(title, path = '/next-subway-line') {
  const fontSize = title.length <= 30 ? 96 : title.length <= 44 ? 84 : 72;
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
          <div style={{ fontSize: `${fontSize}px`, fontWeight: 800, color: '#16150f', lineHeight: 1.05, letterSpacing: '-0.03em' }}>
            {title}
          </div>
        </div>

        <div style={{ display: 'flex', fontSize: '24px', fontWeight: 400, color: '#8a887c' }}>
          {`observingthecity.ca${path}`}
        </div>
      </div>
    ),
    { ...SIZE, fonts: await ogFonts() }
  );
}
