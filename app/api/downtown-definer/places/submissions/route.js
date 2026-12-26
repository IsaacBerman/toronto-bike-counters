import { NextResponse } from 'next/server';
import { getCityBySlug } from '../../../../lib/downtown-definer/db';
import {
  getPlaceBySlug,
  getPlaceByKey,
  insertPlace,
  countPlacesCreatedBy,
  insertPlaceSubmission,
  countRecentPlaceSubmissionsByIp,
  promoteIfReady,
  getPlaceHeatmapCaches,
  savePlaceHeatmapCache,
} from '../../../../lib/downtown-definer/places-db';
import {
  clipPolygonToPlace,
  pointsToPolygonGeometry,
  incrementCompactCounts,
  PLACE_ALGO_VERSION,
} from '../../../../lib/downtown-definer/geo';
import { placeCellMeters, placeWindowAround, METERS_PER_DEG_LAT, DEG } from '../../../../lib/downtown-definer/heatmapGrid';
import { fitPlaceWindow } from '../../../../lib/downtown-definer/placeWindow';
import {
  matchKey,
  slugifyPlace,
  cleanPlaceName,
  placeNameError,
  isDowntownName,
} from '../../../../lib/downtown-definer/placeNames';
import {
  getSubmitterIdentity,
  getClientIpHash,
  withSubmittedCity,
  IDENTITY_COOKIE,
  SUBMITTED_CITIES_COOKIE,
} from '../../../../lib/downtown-definer/identity';

// A drawing of one neighbourhood (downtown still goes to /submissions). Either
// `placeSlug` names a listed place, or `newPlaceName` adds one: a name that
// matches an existing place (by match key: case, accents, punctuation, "the",
// "St"/"Saint" and so on) is counted for that place instead of creating a
// duplicate. A new place starts pending, reachable by link, and joins the
// dropdown once PENDING_THRESHOLD different people have drawn it.

const SUBMISSIONS_PER_IP_PER_DAY = 500;
const NEW_PLACES_PER_SUBMITTER_PER_DAY = 20;

function isValidPoints(points) {
  return (
    Array.isArray(points) &&
    points.length >= 3 &&
    points.length <= 500 &&
    points.every(
      (point) => Array.isArray(point) && point.length === 2 && Number.isFinite(point[0]) && Number.isFinite(point[1])
    )
  );
}

function setCookies(response, request, citySlug, newCookieValue) {
  response.cookies.set(SUBMITTED_CITIES_COOKIE, withSubmittedCity(request, citySlug), {
    httpOnly: false,
    sameSite: 'lax',
    maxAge: 60 * 60 * 24 * 365,
    path: '/',
  });
  if (newCookieValue) {
    response.cookies.set(IDENTITY_COOKIE, newCookieValue, {
      httpOnly: false,
      sameSite: 'lax',
      maxAge: 60 * 60 * 24 * 365,
      path: '/',
    });
  }
}

// Box for a newly added place, centred on the first drawing and at least
// twice its size, so later drawings that are bigger or a little off still fit.
function windowForDrawing(points, cityBbox) {
  let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
  for (const [lat, lng] of points) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
  }
  const center = [(minLng + maxLng) / 2, (minLat + maxLat) / 2];
  const w = (maxLng - minLng) * Math.cos(center[1] * DEG) * METERS_PER_DEG_LAT;
  const h = (maxLat - minLat) * METERS_PER_DEG_LAT;
  const half = Math.min(8000, Math.max(2500, Math.max(w, h)));
  return placeWindowAround(center, half, cityBbox);
}

function placeInfo(place) {
  return { slug: place.slug, name: place.name, status: place.status };
}

export async function POST(request) {
  const body = await request.json().catch(() => null);
  const citySlug = body?.citySlug;
  const points = body?.points;
  if (!citySlug || !isValidPoints(points) || (!body.placeSlug && !body.newPlaceName)) {
    return NextResponse.json({ error: 'A city, a neighbourhood and at least 3 points are required.' }, { status: 400 });
  }

  const city = await getCityBySlug(citySlug);
  if (!city) return NextResponse.json({ error: 'City not found.' }, { status: 404 });

  const { hash, newCookieValue } = getSubmitterIdentity(request);
  const ipHash = getClientIpHash(request);
  if ((await countRecentPlaceSubmissionsByIp(ipHash)) >= SUBMISSIONS_PER_IP_PER_DAY) {
    return NextResponse.json(
      { error: 'Too many submissions from your network today. Please try again tomorrow.' },
      { status: 429 }
    );
  }

  let place;
  if (body.newPlaceName) {
    const name = cleanPlaceName(body.newPlaceName);
    const nameError = placeNameError(name, city.name);
    if (nameError) return NextResponse.json({ error: nameError }, { status: 400 });
    if (isDowntownName(name, city.name)) {
      return NextResponse.json({ error: 'Downtown is already on the list.', downtown: true }, { status: 400 });
    }
    const key = matchKey(name);
    place = await getPlaceByKey(city.id, key);
    if (place?.status === 'hidden') {
      return NextResponse.json({ error: "That name can't be added." }, { status: 400 });
    }
    if (!place) {
      if ((await countPlacesCreatedBy(hash)) >= NEW_PLACES_PER_SUBMITTER_PER_DAY) {
        return NextResponse.json({ error: "You've added a lot of neighbourhoods today. Try again tomorrow." }, { status: 429 });
      }
      const window = windowForDrawing(points, city.bbox);
      place = await insertPlace({
        cityId: city.id,
        slug: slugifyPlace(name),
        name,
        key,
        kind: 'user',
        status: 'pending',
        window,
        cellM: placeCellMeters(window),
        createdByHash: hash,
      });
      if (!place) return NextResponse.json({ error: 'Something went wrong.' }, { status: 500 });
    }
  } else {
    place = await getPlaceBySlug(city.id, String(body.placeSlug));
    if (!place || place.status === 'hidden') {
      return NextResponse.json({ error: 'Neighbourhood not found.' }, { status: 404 });
    }
  }

  // Grow the place's box first if this drawing reaches past it, so it isn't
  // cut off (this re-clips the earlier drawings and drops the cached grid).
  place = await fitPlaceWindow(city, place, pointsToPolygonGeometry(points));
  const clipped = clipPolygonToPlace(points, city.boundary, place.grid_window);
  if (!clipped) {
    return NextResponse.json(
      { error: `Your shape is outside the area mapped for ${place.name}.`, place: placeInfo(place) },
      { status: 400 }
    );
  }

  const inserted = await insertPlaceSubmission({
    placeId: place.id,
    submitterHash: hash,
    rawPolygon: pointsToPolygonGeometry(points),
    clippedPolygon: clipped,
    ipHash,
  });
  if (!inserted) {
    const conflict = NextResponse.json(
      { error: `You've already drawn ${place.name}.`, place: placeInfo(place) },
      { status: 409 }
    );
    setCookies(conflict, request, city.slug, newCookieValue);
    return conflict;
  }

  // Fold the vote into the cached grid when the cache is current; otherwise
  // the next view rebuilds it from the drawings.
  try {
    const cache = (await getPlaceHeatmapCaches([place.id])).get(place.id);
    if (cache && cache.algo_version === PLACE_ALGO_VERSION && cache.counts?.params) {
      incrementCompactCounts(cache.counts, clipped);
      await savePlaceHeatmapCache(place.id, cache.submission_count + 1, PLACE_ALGO_VERSION, cache.counts);
    }
  } catch (error) {
    console.error('Place heatmap incremental update failed:', error);
  }

  if (place.status === 'pending') await promoteIfReady(place.id);
  const updated = (await getPlaceBySlug(city.id, place.slug)) || place;

  const response = NextResponse.json({ success: true, place: placeInfo(updated) });
  setCookies(response, request, city.slug, newCookieValue);
  return response;
}
