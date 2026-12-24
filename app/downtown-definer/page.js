import SiteHeader from '../components/site-header';
import DowntownDefinerApp from '../components/downtown-definer/DowntownDefinerApp';
import TilePreconnect from '../components/downtown-definer/TilePreconnect';

export const metadata = {
  title: 'Define the Neighbourhoods',
  description: 'Map tool for drawing where you think downtown and each neighbourhood of a city are, aggregated into heatmaps of everyone’s drawings.',
  openGraph: {
    title: 'Define the Neighbourhoods — Observing the City',
    description: 'Map tool for drawing where you think downtown and each neighbourhood of a city are, aggregated into heatmaps of everyone’s drawings.',
    url: 'https://www.observingthecity.ca/downtown-definer',
    siteName: 'Observing the City',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Define the Neighbourhoods — Observing the City',
    description: 'Map tool for drawing where you think downtown and each neighbourhood of a city are, aggregated into heatmaps of everyone’s drawings.',
  },
};

export default function DowntownDefinerPage() {
  return (
    <>
      <TilePreconnect />
      <SiteHeader current="downtown-definer" width="max-w-4xl lg:max-w-6xl" />
      <DowntownDefinerApp />
    </>
  );
}
