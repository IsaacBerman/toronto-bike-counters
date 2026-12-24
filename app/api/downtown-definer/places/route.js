import { NextResponse } from 'next/server';
import { getCityBySlug } from '../../../lib/downtown-definer/db';
import { buildPlacesBundle } from '../../../lib/downtown-definer/placesBundle';

// Downtown + every visible neighbourhood for a city, grids included, in one
// response. Edge-cached for a day like the downtown heatmap was (one more
// drawing barely changes a map, and each edge region then wakes the DB at most
// about once a day per city). A submitter sees their own drawing right away
// through a cache-busted fetch of /places/one.
const EDGE_CACHE = { 'Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=604800' };

export async function GET(request) {
  const citySlug = request.nextUrl.searchParams.get('city');
  if (!citySlug) return NextResponse.json({ error: 'A city is required.' }, { status: 400 });
  const city = await getCityBySlug(citySlug);
  if (!city) return NextResponse.json({ error: 'City not found.' }, { status: 404 });
  const payload = await buildPlacesBundle(city);
  return NextResponse.json(payload, { headers: EDGE_CACHE });
}
