// Manual/local PlowTO ingest, same as the hourly cron. Reads DATABASE_URL
// (or NEW_DATABASE_URL) from the environment or .env.local.
//
//   node scripts/ingest-plows.mjs            # last 12 h
//   node scripts/ingest-plows.mjs --backfill # full 24 h snapshot

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);

// NEW_DATABASE_URL (the current Neon DB) wins over any older DATABASE_URL line.
if (!process.env.DATABASE_URL) {
  const env = {};
  for (const line of fs.readFileSync(path.join(root, '.env.local'), 'utf8').split('\n')) {
    const m = line.match(/^(NEW_DATABASE_URL|DATABASE_URL)="?([^"]+)"?$/);
    if (m) env[m[1]] = m[2];
  }
  process.env.DATABASE_URL = env.NEW_DATABASE_URL || env.DATABASE_URL;
}

const { runIngest } = await import('../app/lib/plow/ingest.js');
const backfill = process.argv.includes('--backfill');
const r = await runIngest({ source: 'script', buckets: backfill ? [0, 1, 2] : [0, 1], heartbeat: true });
console.log(JSON.stringify(r, null, 2));
process.exit(r.ok ? 0 : 1);
