import { unstable_cache } from 'next/cache';
import { getPool } from '../db-pool.js';

// Name and drawing count of a neighbourhood, for its page title and whether
// search engines may index it. Cached a day in Next's data cache so page views
// don't wake the database.
export const INDEX_MIN_DRAWINGS = 10;

export const getPlaceMeta = unstable_cache(
  async (citySlug, placeSlug) => {
    try {
      const { rows } = await getPool().query(
        `SELECT p.name, p.status,
           (SELECT COUNT(*)::int FROM place_submissions s WHERE s.place_id = p.id) AS count
         FROM places p JOIN cities c ON c.id = p.city_id
         WHERE c.slug = $1 AND p.slug = $2 LIMIT 1`,
        [citySlug, placeSlug]
      );
      return rows[0] || null;
    } catch (error) {
      console.error('Place lookup failed:', error);
      return null;
    }
  },
  ['place-meta'],
  { revalidate: 86400 }
);
