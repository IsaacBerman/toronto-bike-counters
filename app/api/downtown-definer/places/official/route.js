import { NextResponse } from 'next/server';
import { getCityBySlug } from '../../../../lib/downtown-definer/db';
import { getPlaceBySlug, getOfficialBoundary } from '../../../../lib/downtown-definer/places-db';

// The City's official boundary for a neighbourhood, where one is on file
// (Toronto). The page only asks for it after the visitor has drawn that
// neighbourhood, so it never shapes the drawing. Boundaries don't change, so
// it's cached for a week.
const EDGE_CACHE = { 'Cache-Control': 'public, s-maxage=604800, stale-while-revalidate=2592000' };

export async function GET(request) {
  const params = request.nextUrl.searchParams;
  const city = await getCityBySlug(params.get('city') || '');
  if (!city) return NextResponse.json({ error: 'City not found.' }, { status: 404 });
  const place = await getPlaceBySlug(city.id, params.get('place') || '');
  if (!place) return NextResponse.json({ error: 'Neighbourhood not found.' }, { status: 404 });
  const boundary = place.has_official ? await getOfficialBoundary(place.id) : null;
  return NextResponse.json(
    { boundary, source: boundary ? 'City of Toronto Open Data, Neighbourhoods' : null },
    { headers: EDGE_CACHE }
  );
}
