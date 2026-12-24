import { unstable_cache } from 'next/cache';
import { getPool } from './db-pool.js';

// The drawing tools have a page for every city anyone has looked up (thousands),
// and nearly all of them have no submissions. Those are thin pages to a search
// engine, so only the most-used cities are left indexable; the rest get
// noindex but still work and can be shared.
export const INDEXED_CITY_LIMIT = 100;

// One query per tool, cached for a day in Next's data cache (shared across
// function instances), so city page views don't wake the database.
const TABLES = {
  downtown: 'submissions',
  live: 'live_submissions',
  transit: 'transit_line_submissions',
};

// Downtown and every neighbourhood count together for "Define the
// Neighbourhoods": a city where people draw lots of neighbourhoods is as
// worth indexing as one with lots of downtowns.
async function topDowntownSlugs() {
  try {
    const { rows } = await getPool().query(
      `SELECT c.slug FROM cities c
       JOIN (
         SELECT city_id FROM submissions
         UNION ALL
         SELECT p.city_id FROM place_submissions ps JOIN places p ON p.id = ps.place_id
       ) s ON s.city_id = c.id
       GROUP BY c.slug
       ORDER BY COUNT(*) DESC, c.slug
       LIMIT $1`,
      [INDEXED_CITY_LIMIT]
    );
    return rows.map((r) => r.slug);
  } catch {
    // Neighbourhood tables not created yet: downtown drawings alone.
    return null;
  }
}

const topSlugs = unstable_cache(
  async (tool) => {
    if (tool === 'downtown') {
      const slugs = await topDowntownSlugs();
      if (slugs) return slugs;
    }
    const { rows } = await getPool().query(
      `SELECT c.slug FROM cities c
       JOIN ${TABLES[tool]} s ON s.city_id = c.id
       GROUP BY c.slug
       ORDER BY COUNT(*) DESC, c.slug
       LIMIT $1`,
      [INDEXED_CITY_LIMIT]
    );
    return rows.map((r) => r.slug);
  },
  ['top-city-slugs'],
  { revalidate: 86400 }
);

/**
 * Robots metadata for a tool's city page: undefined (indexable) for the top
 * cities, noindex for the rest. If the database can't be reached it errs on
 * the side of indexable, so a hiccup never hides the popular cities.
 */
export async function cityRobots(tool, slug) {
  try {
    const slugs = await topSlugs(tool);
    return slugs.includes(slug) ? undefined : { index: false, follow: true };
  } catch (error) {
    console.error(`Top cities lookup failed for ${tool}:`, error);
    return undefined;
  }
}
