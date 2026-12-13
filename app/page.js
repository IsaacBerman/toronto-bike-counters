import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import HomePreview from './components/home-preview';
import { homePreviews } from './lib/home-previews';
import SiteMark from './components/site-mark';

export const metadata = {
  title: 'Observing the City',
  description: 'Toronto transportation data dashboards and mapping tools',
};

// The whole card is the link. On hover it lifts, its top rule and title take
// the accent, and an arrow slides in, so it reads as something to click.
function ProjectCard({ href, title, preview, data }) {
  return (
    <Link href={href} className="dd-card block dd-panel-ruled">
      <div className="dd-card-preview">
        <HomePreview name={preview} data={data} />
      </div>
      <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-5">
        <h2 className="dd-card-title dd-title text-2xl">{title}</h2>
        <ArrowRight
          size={20}
          strokeWidth={2.5}
          aria-hidden="true"
          className="dd-card-arrow mt-1 shrink-0"
        />
      </div>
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
  { href: '/building-age', title: 'Toronto Building Age', preview: 'buildingAge' },
  { href: '/council-boards', title: 'Toronto Council Appointments', preview: 'councilBoards' },
  { href: '/downtown-definer', title: 'Where is Downtown?', preview: 'downtownDefiner' },
  { href: '/where-would-you-live', title: 'Where Would You Live?', preview: 'whereWouldYouLive' },
  { href: '/video-counter', title: 'Video Traffic Counter', preview: 'videoCounter' },
];

export default function Home() {
  const data = homePreviews();
  return (
    <div className="min-h-screen" style={{ background: 'var(--paper)' }}>
      <div className="dd-grid-bg">
        <div className="container mx-auto px-4 max-w-4xl pt-20 pb-14">
          <div className="flex justify-end mb-8">
            <a
              href="https://buymeacoffee.com/observingthecity"
              target="_blank"
              rel="noopener noreferrer"
              className="dd-btn dd-btn-accent"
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
        <div className="grid sm:grid-cols-2 gap-5">
          {PROJECTS.map((p) => (
            <ProjectCard key={p.href} {...p} data={data} />
          ))}
        </div>
      </div>
    </div>
  );
}
