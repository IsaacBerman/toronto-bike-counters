import SiteHeader from '../../../components/site-header';
import DowntownDefinerApp from '../../../components/downtown-definer/DowntownDefinerApp';
import TilePreconnect from '../../../components/downtown-definer/TilePreconnect';
import { cityDisplayName } from '../../../lib/cityDisplayName';
import { cityRobots } from '../../../lib/topCities';
import { getPlaceMeta, INDEX_MIN_DRAWINGS } from '../../../lib/downtown-definer/placeMeta';
import { ALL_URL_SLUG } from '../../../lib/downtown-definer/placeNames';

function prettify(slug) {
  return decodeURIComponent(slug)
    .split('-')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

export async function generateMetadata({ params }) {
  const { city, place } = await params;
  const { short: cityName } = await cityDisplayName(city);
  if (place === ALL_URL_SLUG) {
    const title = `All neighbourhoods in ${cityName}`;
    const description = `One map of ${cityName}'s neighbourhoods, each drawn where most people put it.`;
    const cityRobot = await cityRobots('downtown', city);
    return {
      title,
      description,
      robots: cityRobot || undefined,
      openGraph: {
        title: `${title} — Observing the City`,
        description,
        url: `https://www.observingthecity.ca/downtown-definer/${city}/${ALL_URL_SLUG}`,
        siteName: 'Observing the City',
        type: 'website',
      },
      twitter: { card: 'summary_large_image', title: `${title} — Observing the City`, description },
    };
  }
  const meta = await getPlaceMeta(city, decodeURIComponent(place));
  const name = meta?.name || prettify(place);
  // Indexable only in the most-used cities, and only once enough people have
  // drawn it that the page has something to show.
  const cityRobot = await cityRobots('downtown', city);
  const robots =
    cityRobot || !meta || meta.status !== 'visible' || meta.count < INDEX_MIN_DRAWINGS
      ? { index: false, follow: true }
      : undefined;
  const title = `Where is ${name}, ${cityName}?`;
  const description = `Map tool for drawing where you think ${name} in ${cityName} is, aggregated into a heatmap of everyone's drawings.`;
  return {
    title,
    description,
    robots,
    openGraph: {
      title: `${title} — Observing the City`,
      description,
      url: `https://www.observingthecity.ca/downtown-definer/${city}/${place}`,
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

export default async function NeighbourhoodPage({ params }) {
  const { city, place } = await params;
  return (
    <>
      <TilePreconnect />
      <SiteHeader current="downtown-definer" width="max-w-4xl lg:max-w-6xl" />
      <DowntownDefinerApp initialCitySlug={city} initialPlaceSlug={place} />
    </>
  );
}
