import { NextResponse } from 'next/server';
import { getCityBySlug } from '../../../lib/downtown-definer/db';
import { transitLinesSignature, getTransitLinesForCity } from '../../../lib/transit-line/db';
import { encodeLine } from '../../../lib/transit-line/lines';
import { liveCityView } from '../../../lib/where-would-you-live/cityView';
import { cachedZoneLayout } from '../../../lib/where-would-you-live/zoneCache';
import { resolveOriginZone } from '../../../lib/where-would-you-live/zones';

// Same caching contract as the heatmaps: a day at the edge, a week
// stale-while-revalidate, so each edge region wakes the DB at most about once a
// day per city. The submitter still sees their own line immediately — their
// post-submit fetch cache-busts with a timestamp + no-store.
const EDGE_CACHE = { 'Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=604800' };

// Per warm instance, reused while the count is unchanged.
const memo = new Map(); // slug -> { signature, payload, ts }
const MEMO_TTL_MS = 30 * 60 * 1000;
const MEMO_MAX_CITIES = 24;
// About 2 MB of JSON before gzip at ~100 bytes a line.
const MAX_LINES_SENT = 20000;

function remember(slug, signature, payload) {
  memo.set(slug, { signature, payload, ts: Date.now() });
  if (memo.size > MEMO_MAX_CITIES) memo.delete(memo.keys().next().value);
}

// Every line in the city in one payload, delta-encoded, with each line's
// residency answer (r: true / false / null) and home zone (z). The browser
// draws the heatmap and applies every filter itself, so filtering by where
// people live costs no extra requests or stored grids.
export async function GET(request) {
  const citySlug = request.nextUrl.searchParams.get('city');
  if (!citySlug) {
    return NextResponse.json({ error: 'A city is required.' }, { status: 400 });
  }

  const row = await getCityBySlug(citySlug);
  if (!row) {
    return NextResponse.json({ error: 'City not found.' }, { status: 404 });
  }
  const city = await liveCityView(row);

  const signature = await transitLinesSignature(city.id);
  const cached = memo.get(citySlug);
  if (cached && signature && cached.signature === signature && Date.now() - cached.ts < MEMO_TTL_MS) {
    return NextResponse.json(cached.payload, { headers: EDGE_CACHE });
  }

  const zoneLayout = cachedZoneLayout(city);
  const all = await getTransitLinesForCity(city.id);
  // Past MAX_LINES_SENT an even sample stands in for the whole set. Every
  // number on the page is a share of the lines shown, so a sample this large
  // gives the same map while the payload and the browser's drawing work stop
  // growing with the count.
  const submissions =
    all.length > MAX_LINES_SENT
      ? Array.from({ length: MAX_LINES_SENT }, (_, i) => all[Math.floor((i * all.length) / MAX_LINES_SENT)])
      : all;
  const lines = submissions.map((s) => {
    const entry = { c: encodeLine(s.line) };
    if (s.resident != null) entry.r = s.resident;
    // Re-derived from the stored square center, so a change to the zone layout
    // re-homes old answers instead of pointing them at whatever square now
    // holds their old id.
    const zone = s.resident ? resolveOriginZone(zoneLayout, s) : null;
    if (zone != null) entry.z = zone;
    return entry;
  });

  const payload = { lines, total: all.length, zoneLayout };
  if (signature) remember(citySlug, signature, payload);
  return NextResponse.json(payload, { headers: EDGE_CACHE });
}
