import { unstable_cache } from 'next/cache';
import { query } from './db-pool.js';
import { shortCityName } from './transit-line/term.js';

// A city's names for server-rendered titles and link cards, from the stored
// city rather than its URL slug (which has lost its commas and capitals:
// "indianapolis-indiana-united-states"). `short` is the city alone
// ("Indianapolis"), for sentences; `display` is what the pages show
// ("Indianapolis, Indiana"): the admin label if set, else the stored name cut
// at its second comma. Cached a day in Next's data cache so page views and
// link-card renders don't wake the database.
const lookup = unstable_cache(
  async (slug) => {
    const rows = await query('SELECT name, label FROM cities WHERE slug = $1 LIMIT 1', [slug]);
    const row = rows[0];
    if (!row) return null;
    const parts = String(row.name || '').split(',').map((p) => p.trim());
    const display = row.label || (parts.length > 2 ? parts.slice(0, 2).join(', ') : parts.join(', '));
    return { short: shortCityName(row.label, row.name), display: titleCaseIfLower(display) };
  },
  ['city-display-name'],
  { revalidate: 86400 }
);

function titleCaseIfLower(name) {
  if (name !== name.toLowerCase()) return name;
  return name.replace(/(^|[\s-])(\p{L})/gu, (m, sep, ch) => sep + ch.toUpperCase());
}

// Last resort when the city isn't stored yet (or the DB can't be reached):
// the slug with dashes as spaces, as before.
function fromSlug(slug) {
  const name = decodeURIComponent(slug)
    .split('-')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
  return { short: name, display: name };
}

export async function cityDisplayName(slug) {
  try {
    return (await lookup(slug)) || fromSlug(slug);
  } catch (error) {
    console.error('City name lookup failed:', error);
    return fromSlug(slug);
  }
}
