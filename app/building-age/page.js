import SiteHeader from '../components/site-header';
import BuildingAgeMap from '../components/building-age/BuildingAgeMap';

const DESCRIPTION = 'Map of every building in Toronto, coloured by when it was built.';

export const metadata = {
  title: 'Toronto Building Age',
  description: DESCRIPTION,
  alternates: { canonical: '/building-age' },
  openGraph: {
    title: 'Toronto Building Age',
    description: DESCRIPTION,
    url: 'https://www.observingthecity.ca/building-age',
    siteName: 'Observing the City',
    locale: 'en_CA',
    type: 'website',
  },
};

const link = (href, text) => (
  <a href={href} target="_blank" rel="noopener noreferrer" className="dd-link-accent">
    {text}
  </a>
);

export default function BuildingAgePage() {
  return (
    <>
      <SiteHeader current="building-age" width="max-w-7xl" />
      <div className="container mx-auto px-4 max-w-7xl py-8">
        <h1 className="dd-title text-4xl sm:text-5xl mb-6" style={{ color: 'var(--ink)' }}>
          Toronto Building Age
        </h1>
        <BuildingAgeMap />
        <div className="mt-6 text-sm max-w-3xl" style={{ color: 'var(--ink-3)' }}>
          <p className="mb-1">Sources:</p>
          <ul className="space-y-1">
            <li>
              Before 2004:{' '}
              {link('https://doi.org/10.5683/SP3/UCAWTY', 'Toronto Building Construction Dates (Pre-1901 – 2003)')}{' '}
              (Marcel Fortin, U of T Map &amp; Data Library, CC BY-NC 4.0)
            </li>
            <li>
              2000–2025:{' '}
              {link('https://open.toronto.ca/dataset/building-permits-cleared-permits/', 'Cleared Building Permits')}, located with{' '}
              {link('https://open.toronto.ca/dataset/address-points-municipal-toronto-one-address-repository/', 'Address Points')}
            </li>
            <li>
              2002–2018:{' '}
              {link('https://open.toronto.ca/dataset/registered-residential-non-residential-condominiums/', 'Registered Condominiums')}{' '}
              (registration year)
            </li>
            <li>
              2016–2025:{' '}
              {link('https://open.toronto.ca/dataset/3d-massing/', '3D Massing')} (2016 and 2025 compared)
            </li>
            <li>
              All years, heritage properties:{' '}
              {link('https://open.toronto.ca/dataset/heritage-register/', 'Heritage Register')}
            </li>
            <li>
              All years, City-owned buildings:{' '}
              {link('https://gis.toronto.ca/arcgis/rest/services/cot_geospatial29/FeatureServer/2', 'City building inventory')}
            </li>
            <li>
              All years, landmarks:{' '}
              {link('https://en.wikipedia.org/wiki/List_of_tallest_buildings_in_Toronto', 'Wikipedia')},{' '}
              {link('https://www.wikidata.org/', 'Wikidata')} and{' '}
              {link('https://www.openstreetmap.org/copyright', 'OpenStreetMap')}
            </li>
            <li>
              All years:{' '}
              {link('https://www.acotoronto.ca/tobuilt.php', 'TOBuilt')} (ACO Toronto)
            </li>
            <li>
              TTC stations: opening dates from {link('https://www.wikidata.org/', 'Wikidata')}
            </li>
            <li>
              All years, apartments:{' '}
              {link('https://open.toronto.ca/dataset/apartment-building-registration/', 'Apartment Building Registration')}
            </li>
            <li>
              Building footprints:{' '}
              {link('https://open.toronto.ca/dataset/3d-massing/', '3D Massing')} (2025), and{' '}
              {link('https://www.openstreetmap.org/copyright', 'OpenStreetMap')} for Mirvish Village, Bloor and Dufferin, and TTC stations
            </li>
          </ul>
        </div>
      </div>
    </>
  );
}
