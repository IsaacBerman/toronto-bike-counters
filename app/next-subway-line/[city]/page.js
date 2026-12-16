import SiteHeader from '../../components/site-header';
import TransitLineApp from '../../components/transit-line/TransitLineApp';
import TilePreconnect from '../../components/downtown-definer/TilePreconnect';
import { cityRobots } from '../../lib/topCities';
import { cityLineTerm } from '../../lib/transit-line/cityTerm';
import { lineTitle, lineWordInSentence, GENERIC_TITLE_WORD } from '../../lib/transit-line/term';

function prettifyCity(slug) {
  return slug
    .split('-')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

export async function generateMetadata({ params }) {
  const { city } = await params;
  // The city's own word for its trains ("Tube" in London, "MRT" in Taipei).
  // Until the city is stored, the slug and the generic wording stand in.
  const [info, robots] = await Promise.all([
    cityLineTerm(city),
    // Only the most-used cities are indexable (see lib/topCities.js).
    cityRobots('transit', city),
  ]);
  const name = info?.name || prettifyCity(city);
  const title = lineTitle(info?.term.word || GENERIC_TITLE_WORD, name);
  const sentenceWord = info ? lineWordInSentence(info.term) : 'subway or metro';
  const description = `Map tool for drawing where ${name}'s next ${sentenceWord} line should go, aggregated into a heatmap of everyone’s lines.`;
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
  const info = await cityLineTerm(city);
  return (
    <>
      <TilePreconnect />
      <SiteHeader current="next-subway-line" width="max-w-4xl lg:max-w-6xl" />
      <TransitLineApp initialCitySlug={city} initialTerm={info?.term || null} />
    </>
  );
}
