import SiteHeader from '../../components/site-header';
import TransitLineApp from '../../components/transit-line/TransitLineApp';
import TilePreconnect from '../../components/downtown-definer/TilePreconnect';
import { cityRobots } from '../../lib/topCities';

function prettifyCity(slug) {
  return slug
    .split('-')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

export async function generateMetadata({ params }) {
  const { city } = await params;
  const name = prettifyCity(city);
  // Only the most-used cities are indexable (see lib/topCities.js).
  const robots = await cityRobots('transit', city);
  const title = `Draw the Next Subway Line for ${name}`;
  const description = `Map tool for drawing where ${name}'s next subway or metro line should go, aggregated into a heatmap of everyone’s lines.`;
  return {
    title,
    description,
    robots,
    openGraph: {
      title: `${title} — Observing the City`,
      description,
      url: `https://www.observingthecity.ca/next-subway-line/${city}`,
      siteName: 'Observing the City',
      type: 'website',
    },
    twitter: {
      card: 'summary_large_image',
      title: `${title} — Observing the City`,
      description,
    },
  };
}

export default async function NextTransitLineCityPage({ params }) {
  const { city } = await params;
  return (
    <>
      <TilePreconnect />
      <SiteHeader current="next-subway-line" width="max-w-4xl lg:max-w-6xl" />
      <TransitLineApp initialCitySlug={city} />
    </>
  );
}
