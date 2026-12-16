import { unstable_cache } from 'next/cache';
import { query } from '../db-pool.js';
import { lineWordFor, shortCityName } from './term.js';

// The city's short name and its word for rapid transit, for the server-rendered
// title and link card of /next-subway-line/<city>. Cached for a day in Next's
// data cache (shared across instances), so page views and link-card renders
// don't wake the database. Null when the slug isn't a stored city yet; the page
// then falls back to the generic title and the client fills in the rest.
const lookup = unstable_cache(
  async (slug) => {
    const rows = await query('SELECT name, label, bbox FROM cities WHERE slug = $1 LIMIT 1', [slug]);
    const row = rows[0];
    if (!row) return null;
    return { name: shortCityName(row.label, row.name), term: lineWordFor(row.bbox) };
  },
  ['transit-line-city-term'],
  { revalidate: 86400 }
);

export async function cityLineTerm(slug) {
  try {
    return await lookup(slug);
  } catch (error) {
    console.error('City line term lookup failed:', error);
    return null;
  }
}
