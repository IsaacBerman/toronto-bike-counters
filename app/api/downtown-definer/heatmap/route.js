import { NextResponse } from 'next/server';
import { getCityBySlug } from '../../../lib/downtown-definer/db';
import { getDowntownGridPayload } from '../../../lib/downtown-definer/downtownGrid';

// Downtown only. The page now loads every neighbourhood (downtown included)
// from /places in one request; this route stays for pages loaded before that
// change and for anything else that links here.
//
// Let Vercel's edge cache the heatmap so repeat views of a popular city are
// served from the CDN — no function invocation, no DB query. With large
// samples one more vote barely changes the map, so even a day of staleness is
// invisible to viewers, and each edge region hits the function (and wakes the
// DB) at most about once a day per city — the measured ~4 heatmap cache
// misses/min at 1h TTL were what kept the Neon compute from ever suspending.
// The submitter still sees their own vote immediately (their post-submit
// fetch cache-busts with a timestamp + no-store).
const EDGE_CACHE = { 'Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=604800' };

export async function GET(request) {
  const citySlug = request.nextUrl.searchParams.get('city');
  if (!citySlug) {
    return NextResponse.json({ error: 'A city is required.' }, { status: 400 });
  }

  const city = await getCityBySlug(citySlug); // boundary is served from the in-memory city cache
  if (!city) {
    return NextResponse.json({ error: 'City not found.' }, { status: 404 });
  }

  const payload = await getDowntownGridPayload(city);
  return NextResponse.json(payload, { headers: EDGE_CACHE });
}
