// Step 1 of the rail-line build (see build.mjs): prints the cities to cover,
// as JSON [{ slug, bbox }], most-used first.
//   node scripts/rail-lines/cities.mjs [--top 100] [slug ...] > cities.json
// Needs NEW_DATABASE_URL in .env.local.
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const args = process.argv.slice(2);
const topIndex = args.indexOf('--top');
const top = topIndex >= 0 ? Number(args[topIndex + 1]) : 100;
const named = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--top');

const env = {};
for (const line of fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8').split('\n')) {
  const i = line.indexOf('=');
  if (i > 0 && !line.startsWith('#')) env[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^"|"$/g, '');
}

const pool = new pg.Pool({ connectionString: env.NEW_DATABASE_URL });
const { rows } = named.length
  ? await pool.query('SELECT slug, bbox, boundary FROM cities WHERE slug = ANY($1)', [named])
  : await pool.query(
      `SELECT c.slug, c.bbox, c.boundary FROM cities c JOIN (
         SELECT city_id, COUNT(*) AS n FROM (
           SELECT city_id FROM submissions
           UNION ALL SELECT city_id FROM live_submissions
           UNION ALL SELECT city_id FROM transit_line_submissions
         ) a GROUP BY city_id
       ) t ON t.city_id = c.id
       ORDER BY t.n DESC, c.slug
       LIMIT $1`,
      [top]
    );
await pool.end();
// The box around the city, leaving out far-off islands that stretch the stored
// bbox (Kaohsiung's reaches the Spratly Islands, San Francisco's the
// Farallons): the largest part of the boundary plus any part within 10 km of
// it.
const NEAR_KM = 10;
function mainBox(boundary, fallback) {
  if (!boundary) return fallback;
  const polys = boundary.type === 'Polygon' ? [boundary.coordinates] : boundary.coordinates;
  const boxes = polys.map((p) => {
    const xs = p[0].map((q) => q[0]);
    const ys = p[0].map((q) => q[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  });
  // Largest by the size of its box, not its outline: Pratas atoll's outline
  // (lagoon included) outweighs Kaohsiung's own, but its box doesn't.
  const sizes = boxes.map((b) => (b[2] - b[0]) * (b[3] - b[1]));
  const main = boxes[sizes.indexOf(Math.max(...sizes))];
  const kmPerLng = 111.32 * Math.cos((((main[1] + main[3]) / 2) * Math.PI) / 180);
  const gapKm = (b) => {
    const dx = Math.max(0, b[0] - main[2], main[0] - b[2]) * kmPerLng;
    const dy = Math.max(0, b[1] - main[3], main[1] - b[3]) * 110.57;
    return Math.hypot(dx, dy);
  };
  const box = [...main];
  for (const b of boxes) {
    if (gapKm(b) > NEAR_KM) continue;
    box[0] = Math.min(box[0], b[0]);
    box[1] = Math.min(box[1], b[1]);
    box[2] = Math.max(box[2], b[2]);
    box[3] = Math.max(box[3], b[3]);
  }
  return box;
}

process.stdout.write(JSON.stringify(rows.map(({ slug, bbox, boundary }) => ({ slug, bbox: mainBox(boundary, bbox) }))) + '\n');
