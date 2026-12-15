import SiteHeader from '../components/site-header';
import DriverSpeedsContent from '../components/driver-speeds/DriverSpeedsContent';
// The citywide numbers are read at build time so the page's HTML carries them.
// The map's locations are larger and load in the browser.
import summary from '../../public/speeding/summary.json';

const DESCRIPTION =
  'How fast drivers go on Toronto streets: City speed counts, permanent and mobile speed display signs, '
  + 'and speed camera tickets, on one map.';

export const metadata = {
  title: 'Toronto Driver Speeds',
  description: DESCRIPTION,
  alternates: { canonical: '/driver-speeds' },
  openGraph: {
    title: 'Toronto Driver Speeds',
    description: DESCRIPTION,
    url: 'https://www.observingthecity.ca/driver-speeds',
    siteName: 'Observing the City',
    locale: 'en_CA',
    type: 'website',
  },
};

export default function DriverSpeedsPage() {
  return (
    <>
      <SiteHeader current="driver-speeds" width="max-w-6xl" />
      <DriverSpeedsContent summary={summary} />
    </>
  );
}
