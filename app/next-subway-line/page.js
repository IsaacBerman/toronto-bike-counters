import SiteHeader from '../components/site-header';
import TransitLineApp from '../components/transit-line/TransitLineApp';
import TilePreconnect from '../components/downtown-definer/TilePreconnect';

const DESCRIPTION = 'Map tool for drawing where the next subway or metro line should go, aggregated into a heatmap of everyone’s lines.';

export const metadata = {
  title: 'Draw the Next Subway Line',
  description: DESCRIPTION,
  openGraph: {
    title: 'Draw the Next Subway Line — Observing the City',
    description: DESCRIPTION,
    url: 'https://www.observingthecity.ca/next-subway-line',
    siteName: 'Observing the City',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Draw the Next Subway Line — Observing the City',
    description: DESCRIPTION,
  },
};

export default function NextTransitLinePage() {
  return (
    <>
      <TilePreconnect />
      <SiteHeader current="next-subway-line" width="max-w-4xl lg:max-w-6xl" />
      <TransitLineApp />
    </>
  );
}
