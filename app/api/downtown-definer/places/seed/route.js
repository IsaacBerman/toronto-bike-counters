import { NextResponse } from 'next/server';
import { getCityBySlug } from '../../../../lib/downtown-definer/db';
import { buildPlacesBundle } from '../../../../lib/downtown-definer/placesBundle';
import { ensureCitySeeded } from '../../../../lib/downtown-definer/placeSeeds';

// Fetches a city's starting neighbourhood list from OpenStreetMap the first
// time anyone opens it, then returns the same bundle as /places. A GET with
// the same edge cache, so the many visitors who load a not-yet-seeded bundle
// in the first day all get the seeded one from the CDN instead of each
// running (or re-checking) the seed.
export const maxDuration = 60;
const EDGE_CACHE = { 'Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=604800' };
// When OpenStreetMap couldn't be reached, cache the unseeded answer only
// briefly so the city gets its list soon after Overpass recovers.
const SHORT_CACHE = { 'Cache-Control': 'public, s-maxage=600' };

export async function GET(request) {
  const citySlug = request.nextUrl.searchParams.get('city');
  if (!citySlug) return NextResponse.json({ error: 'A city is required.' }, { status: 400 });
  const city = await getCityBySlug(citySlug);
  if (!city) return NextResponse.json({ error: 'City not found.' }, { status: 404 });
  const seeded = await ensureCitySeeded(city);
  const payload = await buildPlacesBundle(city);
  return NextResponse.json(payload, { headers: seeded ? EDGE_CACHE : SHORT_CACHE });
}
