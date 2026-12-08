import SiteHeader from '../components/site-header';
import ByElectionsContent from '../components/by-elections/ByElectionsContent';

// Live results for the December 7, 2026 federal by-elections. Not linked from
// the home page or the menu.
const TITLE = 'December 7, 2026 Federal By-election Results';
const DESCRIPTION = 'Live results for the six federal by-elections: Scarborough North, Brantford–Brant South, '
  + 'Laurier–Sainte-Marie, Rosemont–La Petite-Patrie, Saint-Hyacinthe–Bagot–Acton and Yorkton–Melville.';

export const metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: '/by-elections' },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: 'https://www.observingthecity.ca/by-elections',
    siteName: 'Observing the City',
    locale: 'en_CA',
    type: 'website',
  },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION },
};

export default function ByElectionsPage() {
  return (
    <>
      <SiteHeader current="elections" width="max-w-7xl" />
      <ByElectionsContent />
    </>
  );
}
