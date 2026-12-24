import { NextResponse } from 'next/server';
import { getCityBySlug } from '../../../../lib/downtown-definer/db';
import { getPlaceBySlug } from '../../../../lib/downtown-definer/places-db';
import { onePlacePayload } from '../../../../lib/downtown-definer/placesBundle';

// One neighbourhood, pending ones included (they work by direct link before
// they're in the dropdown). Also what the page fetches, cache-busted, right
// after someone submits a drawing, so they see it counted.
const EDGE_CACHE = { 'Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=604800' };

export async function GET(request) {
  const params = request.nextUrl.searchParams;
  const citySlug = params.get('city');
  const placeSlug = params.get('place');
  if (!citySlug || !placeSlug) {
    return NextResponse.json({ error: 'A city and a neighbourhood are required.' }, { status: 400 });
  }
  const city = await getCityBySlug(citySlug);
  if (!city) return NextResponse.json({ error: 'City not found.' }, { status: 404 });
  const place = await getPlaceBySlug(city.id, placeSlug);
  if (!place || place.status === 'hidden') {
    return NextResponse.json({ error: 'Neighbourhood not found.' }, { status: 404 });
  }
  const payload = await onePlacePayload(city, place);
  return NextResponse.json({ place: payload }, { headers: EDGE_CACHE });
}
