import Link from 'next/link';
import PixelIcon from './components/pixel-icons';
import SiteMark from './components/site-mark';

export const metadata = {
  title: 'Observing the City',
  description: 'Toronto transportation data dashboards and mapping tools',
};

// Each tool is an icon in a folder window, the way a desktop of the 90s
// listed programs. Hover or focus selects it.
function ProjectIcon({ href, title, preview }) {
  return (
    <Link href={href} className="dd-icon">
      <PixelIcon name={preview} />
      <span className="dd-icon-label">{title}</span>
    </Link>
  );
}

const PROJECTS = [
  { href: '/elections', title: 'Toronto Election Results', preview: 'elections' },
  { href: '/bike-counters', title: 'Toronto Bicycle Counters', preview: 'bikeCounters' },
  { href: '/intersection-counts', title: 'Toronto Intersection Counts', preview: 'intersectionCounts' },
  { href: '/transform-toronto', title: 'TransformTO Tracking', preview: 'transformToronto' },
  { href: '/slow-zones', title: 'TTC Slow Zones', preview: 'slowZones' },
  { href: '/vision-zero', title: 'Toronto Vision Zero Dashboard', preview: 'visionZero' },
  { href: '/driver-speeds', title: 'Toronto Driver Speeds', preview: 'driverSpeeds' },
  { href: '/building-age', title: 'Toronto Building Age', preview: 'buildingAge' },
  { href: '/council-boards', title: 'Toronto Council Appointments', preview: 'councilBoards' },
  { href: '/downtown-definer', title: 'Define the Neighbourhoods', preview: 'downtownDefiner' },
  { href: '/where-would-you-live', title: 'Where Would You Live?', preview: 'whereWouldYouLive' },
  { href: '/next-subway-line', title: 'Draw the Next Subway Line', preview: 'nextSubwayLine' },
  { href: '/video-counter', title: 'Video Traffic Counter', preview: 'videoCounter' },
];

export default function Home() {
  return (
    <div className="min-h-screen" style={{ background: 'var(--paper)' }}>
      <div>
        <div className="container mx-auto px-4 max-w-4xl pt-6 pb-6">
          <div className="flex justify-end mb-1">
            <a
              href="https://buymeacoffee.com/observingthecity"
              target="_blank"
              rel="noopener noreferrer"
              className="dd-btn-retro"
            >
              Help Keep the Lights On
            </a>
          </div>
          <div className="flex items-center gap-4 sm:gap-5">
            <SiteMark className="dd-mark w-20 sm:w-28 h-auto shrink-0" />
            <h1 className="dd-title text-5xl sm:text-6xl" style={{ color: 'var(--ink)' }}>
              Observing the City
            </h1>
          </div>
        </div>
      </div>

      <div className="container mx-auto px-4 max-w-4xl pb-20">
        <div className="dd-window">
          {/* Mac OS 8 title bar: close box, grooves, zoom and collapse boxes. */}
          <div className="dd-window-bar" aria-hidden="true">
            <i className="dd-wbox" />
            <span className="dd-window-grooves" />
            <i className="dd-wbox dd-wbox-zoom" />
            <i className="dd-wbox dd-wbox-collapse" />
          </div>
          <div className="dd-window-well grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4">
            {PROJECTS.map((p) => (
              <ProjectIcon key={p.href} {...p} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
