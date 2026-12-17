import './globals.css';
import localFont from 'next/font/local';
import { Analytics } from '@vercel/analytics/next';
import SiteFooter from './components/site-footer';

// Self-hosted Libre Franklin (variable, latin subset) — next/font/google
// downloads from Google at build time, which intermittently breaks Turbopack
// builds on Vercel ("Can't resolve
// '@vercel/turbopack-next/internal/font/google/font'").
const libreFranklin = localFont({
  src: './fonts/libre-franklin-latin.woff2',
  weight: '100 900',
  variable: '--font-libre-franklin',
  display: 'swap',
});

export const metadata = {
  metadataBase: new URL('https://www.observingthecity.ca'),
  title: 'Observing the City',
  description: 'Toronto transportation data dashboards and mapping tools',
}

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={libreFranklin.variable}>
       <head>
        <script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-6437776129058819"
     crossorigin="anonymous"></script>
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
        <link rel="icon" href="/icon-48.png" type="image/png" sizes="48x48" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
      </head>
      {/* Flex column + a growing content wrapper keeps the footer at the
          bottom of the screen on short pages, like the city search screens. */}
      <body className="antialiased min-h-dvh flex flex-col">
        <div className="flex-1">{children}</div>
        <SiteFooter />
        {/* Billed per pageview on Pro ($0.03/1k) but only while Analytics is
            enabled in the Vercel dashboard — that toggle is the on/off switch. */}
        <Analytics />
      </body>
    </html>
  )
}
