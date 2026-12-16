import { NextResponse } from 'next/server';
import { getCityBySlug } from '../../../lib/downtown-definer/db';
import { getTransitLineByHash } from '../../../lib/transit-line/db';
import {
  getSubmitterIdentity,
  readSubmittedCitiesFor,
  IDENTITY_COOKIE,
  TRANSIT_SUBMITTED_CITIES_COOKIE,
} from '../../../lib/downtown-definer/identity';

// Whether this visitor (by identity cookie) already drew a line for this city,
// and the line itself, so the client can go straight to the results.
export async function GET(request) {
  const citySlug = request.nextUrl.searchParams.get('city');
  if (!citySlug) {
    return NextResponse.json({ error: 'A city is required.' }, { status: 400 });
  }

  // No entry in the submitted-cities cookie means this browser never drew a
  // line here — answer without touching the database. A lost cookie still
  // self-heals: submitting returns a 409 that restores it.
  if (!readSubmittedCitiesFor(request, TRANSIT_SUBMITTED_CITIES_COOKIE).includes(citySlug)) {
    return NextResponse.json({ submitted: false, line: null, resident: null });
  }

  const city = await getCityBySlug(citySlug);
  if (!city) {
    return NextResponse.json({ error: 'City not found.' }, { status: 404 });
  }

  const { hash, newCookieValue } = getSubmitterIdentity(request);
  const existing = await getTransitLineByHash(city.id, hash);

  const response = NextResponse.json({
    submitted: !!existing,
    line: existing?.line || null,
    resident: existing?.resident ?? null,
  });
  if (newCookieValue) {
    response.cookies.set(IDENTITY_COOKIE, newCookieValue, {
      httpOnly: false,
      sameSite: 'lax',
      maxAge: 60 * 60 * 24 * 365,
      path: '/',
    });
  }
  return response;
}
