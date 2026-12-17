import { NextResponse } from 'next/server';
import { booleanIntersects, pointToLineDistance, polygonToLine, flatten } from '@turf/turf';
import { getCityBySlug } from '../../../lib/downtown-definer/db';
import {
  insertTransitLine,
  countRecentTransitLinesByIp,
  setTransitLineHome,
} from '../../../lib/transit-line/db';
import { stationsToLine, lineLengthKm, MAX_STATIONS, MAX_LINE_KM } from '../../../lib/transit-line/lines';
import { liveCityView } from '../../../lib/where-would-you-live/cityView';
import { cachedZoneLayout } from '../../../lib/where-would-you-live/zoneCache';
import { zoneCenterLngLat } from '../../../lib/where-would-you-live/zoneGrid';
import {
  getSubmitterIdentity,
  getClientIpHash,
  withSubmittedCityFor,
  IDENTITY_COOKIE,
  TRANSIT_SUBMITTED_CITIES_COOKIE,
} from '../../../lib/downtown-definer/identity';

// Same brake as the other drawing tools: identity is the browser cookie, so the
// IP cap only exists to slow scripted cookie-clearing.
const SUBMISSIONS_PER_IP_PER_DAY = 500;

// Readable by client JS (httpOnly: false) so the app can skip the status call
// entirely for cities this browser never drew a line for.
function markCitySubmitted(response, request, slug) {
  response.cookies.set(
    TRANSIT_SUBMITTED_CITIES_COOKIE,
    withSubmittedCityFor(request, TRANSIT_SUBMITTED_CITIES_COOKIE, slug),
    { httpOnly: false, sameSite: 'lax', maxAge: 60 * 60 * 24 * 365, path: '/' }
  );
}

// The city as this tool sees it. Transit is a metro question, so it uses the
// wider boundary "Where would you live?" sets for a few cities stored as their
// small central municipality — and the zone squares come from the same shape,
// so the two tools ask "where do you live?" over identical squares.
async function loadCity(slug) {
  const row = await getCityBySlug(slug);
  return row ? liveCityView(row) : null;
}

const NEAR_CITY_KM = 10;

// True when the line crosses the boundary or passes within NEAR_CITY_KM of it.
// Distance is the smaller of: each station to the boundary's edge, and each
// boundary vertex to the line, so a long segment skirting the city counts too.
function lineNearCity(line, boundary) {
  const lineFeature = { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } };
  const boundaryFeature = { type: 'Feature', properties: {}, geometry: boundary };
  if (booleanIntersects(lineFeature, boundaryFeature)) return true;

  // Cheap reject: bounding boxes more than ~NEAR_CITY_KM apart.
  // In degrees, using the longitude scale (the larger of the two) for both.
  const pad = NEAR_CITY_KM / (111 * Math.cos((line[0][1] * Math.PI) / 180));
  const [bx0, by0, bx1, by1] = bboxOf(boundary.type === 'Polygon' ? [boundary.coordinates] : boundary.coordinates);
  const [lx0, ly0, lx1, ly1] = bboxOf([[line]]);
  if (lx1 < bx0 - pad || lx0 > bx1 + pad || ly1 < by0 - pad || ly0 > by1 + pad) return false;

  const edges = flatten(polygonToLine(boundaryFeature)).features;
  for (const point of line) {
    for (const edge of edges) {
      if (pointToLineDistance(point, edge, { units: 'kilometers' }) <= NEAR_CITY_KM) return true;
    }
  }
  for (const edge of edges) {
    for (const vertex of edge.geometry.coordinates) {
      if (pointToLineDistance(vertex, lineFeature, { units: 'kilometers' }) <= NEAR_CITY_KM) return true;
    }
  }
  return false;
}

function bboxOf(polygons) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const poly of polygons) for (const ring of poly) for (const [x, y] of ring) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return [x0, y0, x1, y1];
}

export async function POST(request) {
  const body = await request.json().catch(() => null);
  const citySlug = body?.citySlug;
  const line = stationsToLine(body?.stations);

  if (!citySlug || !line) {
    return NextResponse.json(
      { error: `A city and a line of 2 to ${MAX_STATIONS} stations are required.` },
      { status: 400 }
    );
  }
  if (lineLengthKm(line) > MAX_LINE_KM) {
    return NextResponse.json(
      { error: `That line is longer than ${MAX_LINE_KM} km. Draw one line, not a network.` },
      { status: 400 }
    );
  }

  const city = await loadCity(citySlug);
  if (!city) {
    return NextResponse.json({ error: 'City not found.' }, { status: 404 });
  }

  // A line may run past the city limits (most real ones do), and needn't
  // enter them at all: regional rail extensions and suburban lines count if
  // they come within NEAR_CITY_KM. Lines drawn somewhere else entirely don't.
  if (!lineNearCity(line, city.boundary)) {
    return NextResponse.json(
      { error: `Your line doesn't come within ${NEAR_CITY_KM} km of the city.` },
      { status: 400 }
    );
  }

  const { hash, newCookieValue } = getSubmitterIdentity(request);

  const ipHash = getClientIpHash(request);
  const recentFromIp = await countRecentTransitLinesByIp(ipHash);
  if (recentFromIp >= SUBMISSIONS_PER_IP_PER_DAY) {
    return NextResponse.json(
      { error: 'Too many submissions from your network today. Please try again tomorrow.' },
      { status: 429 }
    );
  }

  const inserted = await insertTransitLine({ cityId: city.id, submitterHash: hash, line, ipHash });

  if (!inserted) {
    const conflict = NextResponse.json(
      { error: "You've already drawn a line for this city." },
      { status: 409 }
    );
    // A conflict means this browser already submitted and its submitted-cities
    // cookie was lost: restore it so the status fetch works again.
    markCitySubmitted(conflict, request, city.slug);
    return conflict;
  }

  const response = NextResponse.json({ success: true });
  markCitySubmitted(response, request, city.slug);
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

// The optional "where do you live?" step, amended onto the line just saved.
// { resident: false } for someone outside the city; { resident: true, zoneId }
// for someone inside it (the zone itself may be omitted).
export async function PATCH(request) {
  const body = await request.json().catch(() => null);
  const citySlug = body?.citySlug;
  const resident = body?.resident;
  const requestedZoneId = Number.isInteger(body?.zoneId) ? body.zoneId : null;

  if (!citySlug || typeof resident !== 'boolean') {
    return NextResponse.json({ error: 'A city and an answer are required.' }, { status: 400 });
  }

  const city = await loadCity(citySlug);
  if (!city) {
    return NextResponse.json({ error: 'City not found.' }, { status: 404 });
  }

  // The client sends a zone id; the server resolves the square's own center
  // from the authoritative layout, so nothing finer than a zone is ever stored.
  let zoneId = null;
  let zoneCenter = null;
  if (resident && requestedZoneId != null) {
    const layout = cachedZoneLayout(city);
    if (!layout.ids.includes(requestedZoneId)) {
      return NextResponse.json({ error: 'Unknown area.' }, { status: 400 });
    }
    zoneId = requestedZoneId;
    zoneCenter = zoneCenterLngLat(layout, zoneId);
  }

  const { hash } = getSubmitterIdentity(request);
  const updated = await setTransitLineHome(city.id, hash, resident, zoneId, zoneCenter);
  // No row to amend (lost identity cookie) or one already answered. The line
  // itself is saved either way, so this isn't worth stopping anyone over.
  return NextResponse.json({ success: updated });
}
