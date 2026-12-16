import { ImageResponse } from 'next/og';

export const alt = 'Draw the Next Subway Line map tool';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function OgImage() {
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
          padding: '64px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
          <div style={{ width: '28px', height: '28px', background: '#e8590c' }} />
          <div style={{ fontSize: '26px', fontWeight: 700, color: '#16150f', letterSpacing: '0.02em' }}>
            OBSERVING THE CITY
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div style={{ fontSize: '96px', fontWeight: 800, color: '#16150f', lineHeight: 1.05, letterSpacing: '-0.03em' }}>
            Draw the Next Subway Line
          </div>
        </div>

        <div style={{ display: 'flex', fontSize: '24px', color: '#8a887c' }}>
          observingthecity.ca/next-subway-line
        </div>
      </div>
    ),
    { ...size }
  );
}
