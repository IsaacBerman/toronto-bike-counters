'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import CityMap from './CityMap';
import ShareButton from './ShareButton';
import CityPicker from '../city-picker/CityPicker';
import SisterToolLinks from '../city-tools/SisterToolLinks';
import AdSlot from '../ad-slot';
import { CITY_PICKER_AD_SLOT } from '../ad-slots';
import { displayCityName, resolveCitySlug } from '../../lib/cities-client';
import { expandCompactGrid } from '../../lib/downtown-definer/heatmapGrid';
import {
  matchKey,
  cleanPlaceName,
  placeNameError,
  isDowntownName,
  DOWNTOWN_SLUG,
  PLACE_NAME_MAX,
  ALL_URL_SLUG,
} from '../../lib/downtown-definer/placeNames';
import PlacePicker from './PlacePicker';
import { placesForAll, allPlacesAvailable, downtownOutline, makePlaceSampler } from '../../lib/downtown-definer/allPlaces';
import { computeAllPlacesInBackground } from '../../lib/downtown-definer/allPlacesClient';
import MapDrawingLoader from './MapDrawingLoader';

const TOOL_NAME = 'Define the Neighbourhoods';
const BASE_PATH = '/downtown-definer';
const ALL = '__all';
const ADD = '__add';
// Mirrors places-db.js's PENDING_THRESHOLD (not imported: that module is server-only).
const PENDING_THRESHOLD = 2;

// Mirrors identity.js's IDENTITY_COOKIE — duplicated as a literal here so
// this client component never imports the server-only identity module.
const IDENTITY_COOKIE = 'dd_identity';
// Mirrors identity.js's SUBMITTED_CITIES_COOKIE (same reason). Set by both
// submissions APIs; lists the city slugs this browser has drawn anything in
// (downtown or a neighbourhood).
const SUBMITTED_CITIES_COOKIE = 'dd_submitted';

function readCookie(name) {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]+)`));
  return match ? decodeURIComponent(match[1]) : null;
}

// Whether this browser has drawn anything in the city, per the cookie. When
// false we skip the status call entirely — no function invocation, no DB
// wake. The rare false negative (cookie cleared) is corrected at submit time
// by the 409 flow.
function hasSubmittedCity(slug) {
  return (readCookie(SUBMITTED_CITIES_COOKIE) || '').split('|').includes(slug);
}

// The browser's own copy of each shape it submitted: `dd_points:<city>` for
// downtown (the key it always had) and `dd_points:<city>:<place>` for a
// neighbourhood. "Your map" renders from these first, so this browser only
// ever shows a map it actually drew, and repeat visits skip the status call.
const STORED_POINTS_PREFIX = 'dd_points:';

function storageKey(citySlug, placeSlug) {
  return placeSlug === DOWNTOWN_SLUG ? STORED_POINTS_PREFIX + citySlug : `${STORED_POINTS_PREFIX}${citySlug}:${placeSlug}`;
}

function readAllStoredPoints(citySlug) {
  const result = {};
  try {
    for (const key of Object.keys(localStorage)) {
      let place = null;
      if (key === STORED_POINTS_PREFIX + citySlug) place = DOWNTOWN_SLUG;
      else if (key.startsWith(`${STORED_POINTS_PREFIX}${citySlug}:`)) place = key.slice(`${STORED_POINTS_PREFIX}${citySlug}:`.length);
      if (!place) continue;
      const points = JSON.parse(localStorage.getItem(key));
      if (Array.isArray(points) && points.length >= 3) result[place] = points;
    }
  } catch {
    // Best-effort: the status endpoint remains the fallback.
  }
  return result;
}

function storeSubmittedPoints(citySlug, placeSlug, points) {
  try {
    localStorage.setItem(storageKey(citySlug, placeSlug), JSON.stringify(points));
  } catch {
    // Best-effort: the status endpoint remains the fallback.
  }
}

function clearAllStoredPoints() {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(STORED_POINTS_PREFIX)) localStorage.removeItem(key);
    }
  } catch {}
}

// Converts a stored GeoJSON Polygon/MultiPolygon (outer ring, [lng, lat]) into
// the [lat, lng] point list the map and share card expect. Drops the closing
// duplicate vertex.
function polygonToPoints(geometry) {
  if (!geometry) return null;
  const ring =
    geometry.type === 'Polygon'
      ? geometry.coordinates[0]
      : geometry.type === 'MultiPolygon'
        ? geometry.coordinates[0]?.[0]
        : null;
  if (!ring || ring.length < 3) return null;
  const points = ring.map(([lng, lat]) => [lat, lng]);
  const first = points[0];
  const last = points[points.length - 1];
  if (points.length > 1 && first[0] === last[0] && first[1] === last[1]) {
    points.pop();
  }
  return points;
}

// Ray-casting point-in-polygon. point: [lng, lat]; polygon: array of [lng, lat].
function pointInPolygon(x, y, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i][0];
    const yi = polygon[i][1];
    const xj = polygon[j][0];
    const yj = polygon[j][1];
    if (((yi > y) !== (yj > y)) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

// Similarity between the user's drawing and the consensus area (union of the
// top 6 buckets), as Intersection-over-Union over equal-area grid cells,
// scaled 0-100. 100 = same shape in the same place; 0 = no overlap.
const CONSENSUS_MIN_BUCKET = 7; // buckets 7..12 = the 6 highest of 13
function computeSimilarityScore(yourPoints, grid) {
  if (!yourPoints || yourPoints.length < 3 || !grid?.features?.length) return null;
  const poly = yourPoints.map(([lat, lng]) => [lng, lat]);
  let intersection = 0;
  let union = 0;
  for (const f of grid.features) {
    const inConsensus = (f.properties.b ?? -1) >= CONSENSUS_MIN_BUCKET;
    const ring = f.geometry.coordinates[0];
    const cx = (ring[0][0] + ring[1][0] + ring[2][0] + ring[3][0]) / 4;
    const cy = (ring[0][1] + ring[1][1] + ring[2][1] + ring[3][1]) / 4;
    const inUser = pointInPolygon(cx, cy, poly);
    if (inUser || inConsensus) union++;
    if (inUser && inConsensus) intersection++;
  }
  if (union === 0) return 0;
  return Math.round((100 * intersection) / union);
}

// Frame for the results maps: the union of the "second-lowest contour" (cells in
// the 2nd-lowest bucket or higher — trims sparse 1-vote outliers) and the user's
// drawn shape, with a small margin. Returns [minLng, minLat, maxLng, maxLat] or null.
function computeResultsFrame(grid, yourPoints) {
  if (!grid?.features?.length) return null;
  const buckets = new Set();
  for (const f of grid.features) {
    if (!f.properties.noData && f.properties.b != null) buckets.add(f.properties.b);
  }
  const sorted = [...buckets].sort((a, b) => a - b);
  const level = sorted.length >= 2 ? sorted[1] : (sorted[0] ?? 0);

  let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
  const extend = (lng, lat) => {
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  };

  for (const f of grid.features) {
    if (f.properties.noData || (f.properties.b ?? -1) < level) continue;
    for (const [lng, lat] of f.geometry.coordinates[0]) extend(lng, lat);
  }
  if (yourPoints) {
    for (const [lat, lng] of yourPoints) extend(lng, lat);
  }
  if (minLng === Infinity) return null;

  const padLng = (maxLng - minLng) * 0.02 || 0.002;
  const padLat = (maxLat - minLat) * 0.02 || 0.002;
  return [minLng - padLng, minLat - padLat, maxLng + padLng, maxLat + padLat];
}

// Dropdown order: downtown, then neighbourhoods people have drawn (most
// drawings first), then the rest A to Z. The arrows step through the first
// two groups, which are the ones with a heatmap to look at.
function orderPlaces(places) {
  const downtown = places.find((p) => p.slug === DOWNTOWN_SLUG);
  const rest = places.filter((p) => p.slug !== DOWNTOWN_SLUG);
  const drawn = rest.filter((p) => p.count > 0).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const empty = rest.filter((p) => !p.count).sort((a, b) => a.name.localeCompare(b.name));
  return { downtown, drawn, empty };
}

function nounFor(place) {
  return place.slug === DOWNTOWN_SLUG ? 'downtown' : place.name;
}

function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

export default function DowntownDefinerApp({ initialCitySlug, initialPlaceSlug }) {
  const [phase, setPhase] = useState('picking-city'); // picking-city | drawing | results | adding | all
  // Only for the deep-link path (/downtown-definer/<slug>); the picker owns
  // its own loading and error state.
  const [cityLoading, setCityLoading] = useState(false);
  const [cityError, setCityError] = useState(null);

  const [selectedCity, setSelectedCity] = useState(null);
  const [places, setPlaces] = useState([]);
  const [placeSlug, setPlaceSlug] = useState(DOWNTOWN_SLUG);
  // Shapes this browser drew in the selected city, keyed by place slug.
  const [mine, setMine] = useState({});
  const [points, setPoints] = useState([]);
  const [newPlaceName, setNewPlaceName] = useState(null); // drawing a place not on the list yet
  const [addDraft, setAddDraft] = useState('');
  const [addError, setAddError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState(null);
  const [notice, setNotice] = useState(null);

  const [showMine, setShowMine] = useState(true);
  const [showOfficial, setShowOfficial] = useState(false);
  const [officialBoundaries, setOfficialBoundaries] = useState({});
  const [devIdentity, setDevIdentity] = useState(null);

  // Expanded heatmaps, keyed by slug + drawing count, so flipping back to a
  // place doesn't rebuild its cells.
  const expandedRef = useRef(new Map());
  const placesRef = useRef(places);
  placesRef.current = places;

  useEffect(() => {
    setDevIdentity(readCookie(IDENTITY_COOKIE));
  }, [phase]);

  const place = useMemo(() => places.find((p) => p.slug === placeSlug) || null, [places, placeSlug]);
  const ordered = useMemo(() => orderPlaces(places), [places]);
  const flipList = useMemo(
    () => [ordered.downtown, ...ordered.drawn].filter(Boolean),
    [ordered]
  );
  const allAvailable = useMemo(() => allPlacesAvailable(places), [places]);

// The address follows the visitor: a move to another city or neighbourhood is
// a new history entry (so the back button returns to the exact page before),
// a correction of the current one replaces it, and nothing changes when it's
// already right. While the back button is being followed, nothing is pushed.
  const poppingRef = useRef(false);
  function updateUrl(citySlug, slug) {
    if (typeof window === 'undefined') return;
    let path = BASE_PATH;
    if (citySlug) path += `/${citySlug}`;
    if (citySlug && slug === ALL) path += `/${ALL_URL_SLUG}`;
    else if (citySlug && slug && slug !== DOWNTOWN_SLUG && slug !== ADD) path += `/${encodeURIComponent(slug)}`;
    if (path === window.location.pathname) return;
    if (poppingRef.current) window.history.replaceState(window.history.state, '', path);
    else window.history.pushState(window.history.state, '', path);
  }

  // Back and forward: show whatever page the address now names.
  const onPopRef = useRef(null);
  onPopRef.current = async () => {
    const [citySlug, rawPlace] = window.location.pathname.slice(BASE_PATH.length).split('/').filter(Boolean);
    const placeSlug = rawPlace ? decodeURIComponent(rawPlace) : null;
    poppingRef.current = true;
    try {
      if (!citySlug) {
        if (selectedCityRef.current) resetToCityPicker();
      } else if (citySlug !== selectedCityRef.current?.slug) {
        await loadCityBySlug(citySlug, placeSlug);
      } else if (placeSlug === ALL_URL_SLUG) {
        if (allPlacesAvailable(placesRef.current)) {
          setPlaceSlug(ALL);
          setPhase('all');
        } else openPlace(DOWNTOWN_SLUG, 'flip');
      } else {
        openPlace(placeSlug || DOWNTOWN_SLUG, 'flip');
      }
    } finally {
      poppingRef.current = false;
    }
  };
  useEffect(() => {
    const onPop = () => onPopRef.current?.();
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Merge one place (from /places/one or a fresh fetch) into the list.
  function mergePlace(entry) {
    setPlaces((list) => {
      const i = list.findIndex((p) => p.slug === entry.slug);
      if (i < 0) return [...list, entry];
      const next = list.slice();
      next[i] = entry;
      return next;
    });
  }

  async function fetchBundle(citySlug, path = 'places') {
    const res = await fetch(`/api/downtown-definer/${path}?city=${encodeURIComponent(citySlug)}`);
    if (!res.ok) throw new Error('Could not load the neighbourhoods.');
    return res.json();
  }

  async function fetchOnePlace(citySlug, slug, fresh) {
    const url = `/api/downtown-definer/places/one?city=${encodeURIComponent(citySlug)}&place=${encodeURIComponent(slug)}${fresh ? `&t=${Date.now()}` : ''}`;
    const res = await fetch(url, fresh ? { cache: 'no-store' } : undefined);
    if (!res.ok) return null;
    const data = await res.json();
    return data.place || null;
  }

  async function fetchFreshDowntown(citySlug) {
    const res = await fetch(`/api/downtown-definer/heatmap?city=${encodeURIComponent(citySlug)}&t=${Date.now()}`, {
      cache: 'no-store',
    });
    const data = await res.json();
    return data?.grid ? data : null;
  }

  // Everything this browser drew in the city: its stored copies first, then
  // (cookie says it drew something here but some copy is missing) the status
  // endpoint.
  async function loadMine(citySlug) {
    const stored = readAllStoredPoints(citySlug);
    if (!hasSubmittedCity(citySlug)) return stored;
    const status = await fetch(`/api/downtown-definer/status?city=${encodeURIComponent(citySlug)}`)
      .then((r) => r.json())
      .catch(() => null);
    const result = { ...stored };
    if (status?.submitted && !result[DOWNTOWN_SLUG]) {
      const pts = polygonToPoints(status.yourPolygon);
      if (pts) result[DOWNTOWN_SLUG] = pts;
    }
    for (const [slug, geometry] of Object.entries(status?.places || {})) {
      if (!result[slug]) {
        const pts = polygonToPoints(geometry);
        if (pts) result[slug] = pts;
      }
    }
    return result;
  }

  // Show a place. `how`: 'flip' (dropdown, arrows) opens its heatmap when it
  // has one; 'draw' (a link, "Draw this", "Next") asks for a drawing first
  // unless this browser already drew it, so the heatmap never shapes an answer.
  function openPlace(slug, how, mineNow = mine, list = placesRef.current) {
    const target = list.find((p) => p.slug === slug);
    if (!target) return;
    setPlaceSlug(slug);
    setNewPlaceName(null);
    setSubmitError(null);
    setNotice(null);
    setShowOfficial(false);
    setPoints([]);
    updateUrl(selectedCityRef.current?.slug, slug);
    if (mineNow[slug]) setPhase('results');
    else if (how === 'flip' && target.count > 0) setPhase('results');
    else setPhase('drawing');
  }

  const selectedCityRef = useRef(null);

  async function enterCity(city, wantedPlace) {
    const shaped = { ...city, name: city.label || displayCityName(city.name) };
    selectedCityRef.current = shaped;
    setSelectedCity(shaped);
    setPlaces([]);
    setMine({});
    expandedRef.current = new Map();
    updateUrl(city.slug, wantedPlace);

    const [bundle, mineNow] = await Promise.all([
      fetchBundle(city.slug).catch(() => null),
      loadMine(city.slug),
    ]);
    let list = bundle?.places || [];
    if (!list.length) {
      setCityError('Could not load this city. Try again in a minute.');
      setPhase('picking-city');
      updateUrl(null);
      return;
    }

    // A link to the All neighbourhoods map. Before the city has enough
    // drawings for it, the link quietly opens downtown instead.
    if (wantedPlace === ALL_URL_SLUG) {
      if (allPlacesAvailable(list)) {
        setPlaces(list);
        setMine(mineNow);
        setPlaceSlug(ALL);
        setPhase('all');
        updateUrl(city.slug, ALL);
        return;
      }
      wantedPlace = null;
    }

    // A link to a neighbourhood that isn't in the list yet (pending, or added
    // after the cached list was made).
    let target = wantedPlace && list.some((p) => p.slug === wantedPlace) ? wantedPlace : null;
    if (wantedPlace && !target && wantedPlace !== DOWNTOWN_SLUG) {
      const one = await fetchOnePlace(city.slug, wantedPlace);
      if (one) {
        list = [...list, one];
        target = one.slug;
      } else {
        setNotice("That neighbourhood isn't on the list, so here's downtown.");
      }
    }
    // Neighbourhoods this browser drew that the cached list (up to a day old)
    // doesn't have, or has from before the drawing: fetch those fresh, so a
    // place you drew never shows up empty.
    const stale = Object.keys(mineNow).filter((slug) => {
      if (slug === DOWNTOWN_SLUG) return false;
      const entry = list.find((p) => p.slug === slug);
      return !entry || !entry.count;
    });
    if (stale.length) {
      const fresh = (await Promise.all(stale.map((slug) => fetchOnePlace(city.slug, slug, true)))).filter(Boolean);
      const bySlug = new Map(list.map((p) => [p.slug, p]));
      for (const p of fresh) bySlug.set(p.slug, p);
      list = [...bySlug.values()];
    }

    setPlaces(list);
    setMine(mineNow);
    openPlace(target || DOWNTOWN_SLUG, 'draw', mineNow, list);
    if (wantedPlace && !target) setNotice("That neighbourhood isn't on the list, so here's downtown.");

    // First visit to a city: fetch its starting neighbourhood list in the
    // background and merge it in without moving the visitor.
    if (!bundle.seeded) {
      fetchBundle(city.slug, 'places/seed')
        .then((seeded) => {
          if (selectedCityRef.current?.slug !== city.slug || !seeded?.places) return;
          setPlaces((current) => {
            const bySlug = new Map(seeded.places.map((p) => [p.slug, p]));
            for (const p of current) if (!bySlug.has(p.slug)) bySlug.set(p.slug, p);
            return [...bySlug.values()];
          });
        })
        .catch(() => {});
    }
  }

  // Deep link: /downtown-definer/<city>[/<place>]. Uses the cached city if
  // we have one, otherwise resolves the slug as a city name (fetching its
  // boundary).
  async function loadCityBySlug(slug, wantedPlace) {
    setCityError(null);
    setCityLoading(true);
    try {
      const { city, error } = await resolveCitySlug(slug);
      if (error) {
        setCityError(error);
        setPhase('picking-city');
        updateUrl(null);
        return;
      }
      await enterCity(city, wantedPlace);
    } finally {
      setCityLoading(false);
    }
  }

  useEffect(() => {
    if (initialCitySlug) loadCityBySlug(initialCitySlug, initialPlaceSlug ? decodeURIComponent(initialPlaceSlug) : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialCitySlug, initialPlaceSlug]);

  // Backspace removes the last point while drawing.
  useEffect(() => {
    if (phase !== 'drawing') return;
    function handleKeyDown(e) {
      if (e.key === 'Backspace' && !['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
        setPoints((p) => p.slice(0, -1));
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [phase]);

  const flip = useCallback(
    (direction) => {
      if (!flipList.length) return;
      const i = flipList.findIndex((p) => p.slug === placeSlug);
      const next = i < 0 ? (direction > 0 ? 0 : flipList.length - 1) : (i + direction + flipList.length) % flipList.length;
      openPlace(flipList[next].slug, 'flip');
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [flipList, placeSlug, mine]
  );

  // ← and → flip through neighbourhoods, except while typing, in the
  // dropdown (which has its own arrow keys) or on the map (Leaflet pans).
  useEffect(() => {
    if (!selectedCity || phase === 'picking-city' || phase === 'adding') return undefined;
    function onKey(e) {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (e.altKey || e.metaKey || e.ctrlKey) return;
      const el = document.activeElement;
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(el?.tagName)) return;
      if (el?.closest?.('.leaflet-container')) return;
      e.preventDefault();
      flip(e.key === 'ArrowRight' ? 1 : -1);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedCity, phase, flip]);

  function onSelect(value) {
    if (value === ADD) {
      setAddDraft('');
      setAddError(null);
      setPhase('adding');
      return;
    }
    if (value === ALL) {
      setPlaceSlug(ALL);
      setPhase('all');
      updateUrl(selectedCity.slug, ALL);
      return;
    }
    openPlace(value, 'flip');
  }

  // "Add a neighbourhood": a name that matches one on the list (any spelling
  // the match key folds together) goes to that one instead.
  function startAdding() {
    const name = cleanPlaceName(addDraft);
    const error = placeNameError(name, selectedCity.name);
    if (error) {
      setAddError(error);
      return;
    }
    if (isDowntownName(name, selectedCity.name)) {
      openPlace(DOWNTOWN_SLUG, 'draw');
      setNotice('Downtown is already on the list.');
      return;
    }
    const key = matchKey(name);
    const existing = places.find((p) => p.slug !== DOWNTOWN_SLUG && matchKey(p.name) === key);
    if (existing) {
      openPlace(existing.slug, 'draw');
      setNotice(`${existing.name} is already on the list.`);
      return;
    }
    setNewPlaceName(name);
    setPlaceSlug(null);
    setPoints([]);
    setSubmitError(null);
    setNotice(null);
    setPhase('drawing');
  }

  async function handleSubmit() {
    setSubmitting(true);
    setSubmitError(null);
    const city = selectedCity;
    try {
      const isDowntown = !newPlaceName && placeSlug === DOWNTOWN_SLUG;
      const res = await fetch(
        isDowntown ? '/api/downtown-definer/submissions' : '/api/downtown-definer/places/submissions',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            isDowntown
              ? { citySlug: city.slug, points }
              : newPlaceName
                ? { citySlug: city.slug, newPlaceName, points }
                : { citySlug: city.slug, placeSlug, points }
          ),
        }
      );
      const data = await res.json();

      if (!res.ok) {
        setSubmitError(data.error || 'Something went wrong.');
        if (res.status === 409) {
          // Already drawn from this browser: show its earlier map, not the new one.
          const slug = isDowntown ? DOWNTOWN_SLUG : data.place?.slug;
          const mineNow = await loadMine(city.slug);
          setMine(mineNow);
          if (slug && !places.some((p) => p.slug === slug)) {
            const one = await fetchOnePlace(city.slug, slug, true);
            if (one) mergePlace(one);
          }
          if (slug) {
            setNewPlaceName(null);
            setPlaceSlug(slug);
            updateUrl(city.slug, slug);
            setPhase(mineNow[slug] ? 'results' : 'drawing');
          }
        }
        return;
      }

      const slug = isDowntown ? DOWNTOWN_SLUG : data.place.slug;
      storeSubmittedPoints(city.slug, slug, points);
      const mineNow = { ...mine, [slug]: points };
      setMine(mineNow);
      // Fresh copy (cache-busted) so the new drawing is counted on screen.
      if (isDowntown) {
        const fresh = await fetchFreshDowntown(city.slug);
        if (fresh) {
          const current = places.find((p) => p.slug === DOWNTOWN_SLUG);
          mergePlace({ ...current, count: fresh.submissionCount, grid: fresh.grid });
        }
      } else {
        const fresh = await fetchOnePlace(city.slug, slug, true);
        if (fresh) mergePlace(fresh);
      }
      setNewPlaceName(null);
      setPlaceSlug(slug);
      setShowMine(true);
      updateUrl(city.slug, slug);
      setPhase('results');
    } catch {
      setSubmitError('Something went wrong.');
    } finally {
      setSubmitting(false);
    }
  }

  function resetToCityPicker() {
    selectedCityRef.current = null;
    setPhase('picking-city');
    setSelectedCity(null);
    setPlaces([]);
    setPlaceSlug(DOWNTOWN_SLUG);
    setPoints([]);
    setSubmitError(null);
    setCityError(null);
    setNotice(null);
    setNewPlaceName(null);
    updateUrl(null);
  }

  function resetDevIdentity() {
    document.cookie = `${IDENTITY_COOKIE}=; Max-Age=0; path=/`;
    // Also forget which cities "this submitter" submitted for (and its stored
    // shapes), so the fresh identity starts at the drawing phase instead of a
    // stale results view.
    document.cookie = `${SUBMITTED_CITIES_COOKIE}=; Max-Age=0; path=/`;
    clearAllStoredPoints();
    setMine({});
    setDevIdentity(null);
  }

  // The current place's heatmap, expanded (with its score and frame) once per
  // drawing count and drawing, so flipping back is instant and an unrelated
  // list update (the background seed merge) never re-frames the map.
  const results = useMemo(() => {
    if (phase !== 'results' || !place?.grid) return null;
    const yours = mine[place.slug] || null;
    const cacheKey = `${place.slug}:${place.count}:${yours ? yours.length : 0}`;
    let entry = expandedRef.current.get(cacheKey);
    if (!entry) {
      const grid = expandCompactGrid(place.grid, place.count);
      entry = {
        grid,
        yourPoints: yours,
        score: yours ? computeSimilarityScore(yours, grid) : null,
        frame: computeResultsFrame(grid, yours),
      };
      expandedRef.current.set(cacheKey, entry);
    }
    return entry;
  }, [phase, place, mine]);

  // The "All neighbourhoods" map, computed while it's on screen or once the
  // neighbourhood list opens with it offered (a head start on the click), in a
  // web worker so the page never blocks on it. The quick image comes with the
  // areas; the refined one (allRegionsImage) replaces it when ready. Results
  // are kept per places list and city, so coming back doesn't redo them.
  const [allRegionsState, setAllRegionsState] = useState(null);
  const allRegionsCache = useRef(new WeakMap());
  const allKey = selectedCity?.slug;
  const [allPrefetchKey, setAllPrefetchKey] = useState(null);
  const wantAll = phase === 'all' || (allPrefetchKey != null && allPrefetchKey === allKey);
  useEffect(() => {
    if (!wantAll || !selectedCity) return undefined;
    const byCity = allRegionsCache.current.get(places) || new Map();
    allRegionsCache.current.set(places, byCity);
    const cached = byCity.get(allKey);
    if (cached?.refined) {
      setAllRegionsState(cached);
      return undefined;
    }
    setAllRegionsState(cached || null);
    return computeAllPlacesInBackground(places, selectedCity.bbox, {
      onResult(result) {
        if (!result) {
          const entry = { places, key: allKey, regions: null, refined: true };
          byCity.set(allKey, entry);
          setAllRegionsState(entry);
          return;
        }
        const downtown = downtownOutline(places);
        // Frame the neighbourhoods and the downtown outline together.
        const frame = downtown
          ? [
              Math.min(result.frame[0], downtown.bounds[0]),
              Math.min(result.frame[1], downtown.bounds[1]),
              Math.max(result.frame[2], downtown.bounds[2]),
              Math.max(result.frame[3], downtown.bounds[3]),
            ]
          : result.frame;
        const entry = { places, key: allKey, regions: { ...result, frame, downtown, sampler: makePlaceSampler(places) }, image: result.image, refined: false };
        byCity.set(allKey, entry);
        setAllRegionsState(entry);
      },
      onRefined(image) {
        const prev = byCity.get(allKey);
        const entry = { ...prev, image, refined: true };
        byCity.set(allKey, entry);
        setAllRegionsState(entry);
      },
    });
  }, [wantAll, places, selectedCity, allKey]);
  const allCurrent = allRegionsState && allRegionsState.places === places && allRegionsState.key === allKey;
  const allRegions = allCurrent ? allRegionsState.regions : null;
  const allRegionsImage = allCurrent ? allRegionsState.image : null;
  const allRegionsPending = phase === 'all' && !allCurrent;

  // The official boundary is fetched (and shown) only after this browser has
  // drawn the place.
  async function toggleOfficial(checked) {
    setShowOfficial(checked);
    if (!checked || officialBoundaries[place.slug] !== undefined) return;
    const res = await fetch(
      `/api/downtown-definer/places/official?city=${encodeURIComponent(selectedCity.slug)}&place=${encodeURIComponent(place.slug)}`
    ).catch(() => null);
    const data = res?.ok ? await res.json() : null;
    setOfficialBoundaries((b) => ({ ...b, [place.slug]: data?.boundary || null }));
  }

  // "Next": the most-drawn place this browser hasn't drawn yet.
  const nextToDraw = useMemo(() => {
    const candidates = [ordered.downtown, ...ordered.drawn, ...ordered.empty].filter(Boolean);
    return candidates.find((p) => p.slug !== placeSlug && !mine[p.slug]) || null;
  }, [ordered, mine, placeSlug]);

  const drawingName = newPlaceName || (place ? nounFor(place) : 'downtown');
  const drawingFrame = newPlaceName ? null : place?.slug === DOWNTOWN_SLUG ? null : place?.window || null;
  const isDowntownPlace = place?.slug === DOWNTOWN_SLUG;

  const selectValue = phase === 'all' ? ALL : phase === 'adding' || newPlaceName ? ADD : placeSlug || DOWNTOWN_SLUG;
  const selectLabel =
    selectValue === ALL
      ? 'All neighbourhoods'
      : selectValue === ADD
        ? newPlaceName || 'Add a neighbourhood…'
        : place?.name || 'Downtown';

  const placeSelect = selectedCity && places.length > 0 && (
    <PlacePicker
      label={selectLabel}
      value={selectValue}
      ordered={ordered}
      allAvailable={allAvailable}
      allKey={ALL}
      addKey={ADD}
      onSelect={onSelect}
      onOpen={() => {
        if (allAvailable) setAllPrefetchKey(allKey);
      }}
      onAdd={(text) => {
        setAddDraft(text);
        setAddError(null);
        setPhase('adding');
      }}
    />
  );

  return (
    <div style={{ background: 'var(--paper)' }}>
      <div className="container mx-auto px-4 max-w-4xl lg:max-w-6xl pt-4 pb-10">
        <div className="mb-6 flex items-center gap-x-3 gap-y-2 flex-wrap">
          {selectedCity && placeSelect ? (
            <h1 className="dd-title text-3xl sm:text-5xl flex items-center gap-x-2 gap-y-1 flex-wrap" style={{ color: 'var(--ink)' }}>
              {phase === 'all' ? (
                placeSelect
              ) : (
                <>
                  <span>Where is</span>
                  {/* The "?" wraps with the pop-up, never onto a line of its own. */}
                  <span className="inline-flex items-center gap-x-2 min-w-0 max-w-full">
                    {placeSelect}
                    <span>?</span>
                  </span>
                </>
              )}
            </h1>
          ) : (
            <h1 className="dd-title text-4xl sm:text-5xl" style={{ color: 'var(--ink)' }}>
              {TOOL_NAME}
            </h1>
          )}
          {selectedCity && flipList.length > 1 && phase !== 'adding' && (
            <div className="dd-btn-row flex items-center gap-1.5">
              <button className="dd-btn dd-btn-ghost" onClick={() => flip(-1)} aria-label="Previous neighbourhood" title="Previous (←)">
                ←
              </button>
              <button className="dd-btn dd-btn-ghost" onClick={() => flip(1)} aria-label="Next neighbourhood" title="Next (→)">
                →
              </button>
            </div>
          )}
        </div>

        {process.env.NODE_ENV !== 'production' && (
          <div
            className="text-xs p-2.5 mb-4 flex items-center justify-between gap-2 rounded-sm"
            style={{ background: '#fff7ed', border: '1px solid #fed7aa' }}
          >
            <span style={{ color: 'var(--ink-2)' }}>
              Dev mode — test identity: <code>{devIdentity || 'not set yet'}</code> (keyed instead of your IP)
            </span>
            <button onClick={resetDevIdentity} className="dd-link-accent shrink-0">
              New test identity
            </button>
          </div>
        )}

        <div className="dd-panel-ruled p-5">
          {notice && (
            <p className="text-sm mb-3" style={{ color: 'var(--ink-2)' }}>
              {notice}
            </p>
          )}

          {phase === 'picking-city' && (
            <div className="flex flex-col gap-3">
              <p className="text-sm" style={{ color: 'var(--ink-2)' }}>
                Pick a city, then draw where you think downtown and its neighbourhoods are.
              </p>
              <CityPicker onCity={(city) => enterCity(city, null)} />
              {cityLoading && (
                <p className="text-sm" style={{ color: 'var(--ink-3)' }}>
                  Loading…
                </p>
              )}
              {cityError && <p className="text-sm" style={{ color: 'var(--accent)' }}>{cityError}</p>}
            </div>
          )}

          {phase === 'adding' && selectedCity && (
            <form
              className="flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                startAdding();
              }}
            >
              <h2 className="dd-title text-lg" style={{ color: 'var(--ink)' }}>
                Add a neighbourhood in {selectedCity.name}
              </h2>
              <p className="text-sm" style={{ color: 'var(--ink-2)' }}>
                Type its name, then draw it. It joins the list once {PENDING_THRESHOLD} people have drawn it.
              </p>
              <div className="flex items-center gap-2 flex-wrap">
                <input
                  className="dd-input"
                  autoFocus
                  maxLength={PLACE_NAME_MAX + 10}
                  placeholder="Neighbourhood name"
                  value={addDraft}
                  onChange={(e) => {
                    setAddDraft(e.target.value);
                    setAddError(null);
                  }}
                  style={{ minWidth: '16rem' }}
                />
                <button type="submit" className="dd-btn dd-btn-primary" disabled={!addDraft.trim()}>
                  Draw it
                </button>
                <button type="button" className="dd-btn dd-btn-ghost" onClick={() => openPlace(DOWNTOWN_SLUG, 'flip')}>
                  Cancel
                </button>
              </div>
              {addError && <p className="text-sm" style={{ color: 'var(--accent)' }}>{addError}</p>}
            </form>
          )}

          {phase === 'drawing' && selectedCity && (newPlaceName || place) && (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h2 className="dd-title text-lg" style={{ color: 'var(--ink)' }}>
                  {isDowntownPlace && !newPlaceName
                    ? <>Draw your definition of &ldquo;downtown&rdquo; for {selectedCity.name}</>
                    : <>Draw {drawingName}, {selectedCity.name}</>}
                </h2>
                <div className="flex items-center gap-3">
                  {!newPlaceName && place?.count > 0 && (
                    <button onClick={() => setPhase('results')} className="dd-btn dd-btn-ghost">
                      Show results
                    </button>
                  )}
                  <button onClick={resetToCityPicker} className="dd-btn dd-btn-ghost">
                    Change city
                  </button>
                </div>
              </div>
              <p className="text-sm" style={{ color: 'var(--ink-2)' }}>
                {!newPlaceName && place && !isDowntownPlace && !place.count && 'Nobody has drawn this one yet. '}
                Tap the map to place points. Drag any point to adjust it. Submit once you have at least 3.
              </p>
              <CityMap
                key={`draw-${newPlaceName || placeSlug}`}
                slug={selectedCity.slug}
                mode="drawing"
                boundary={selectedCity.boundary}
                bbox={selectedCity.bbox}
                fitBbox={drawingFrame}
                points={points}
                onMapClick={(point) => setPoints((p) => [...p, point])}
                onVertexMove={(index, point) =>
                  setPoints((p) => p.map((existing, i) => (i === index ? point : existing)))
                }
                className="h-96 lg:h-[34rem] w-full rounded-sm border border-gray-200"
              />
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setPoints((p) => p.slice(0, -1))}
                    disabled={points.length === 0}
                    className="dd-btn dd-btn-ghost"
                  >
                    ↶ Undo point
                  </button>
                  <button
                    onClick={handleSubmit}
                    disabled={points.length < 3 || submitting}
                    className="dd-btn dd-btn-primary ml-auto"
                  >
                    {submitting ? 'Submitting…' : `Submit ${drawingName}`}
                  </button>
                </div>
                <span className="text-sm font-mono" style={{ color: 'var(--ink-3)' }}>
                  {points.length} point{points.length === 1 ? '' : 's'}
                  {points.length > 0 && ', click and drag to edit an already-placed point'}
                </span>
              </div>
              {submitError && <p className="text-sm" style={{ color: 'var(--accent)' }}>{submitError}</p>}
            </div>
          )}

          {phase === 'results' && selectedCity && place && results && (
            <div className="flex flex-col gap-4">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h2 className="dd-title text-lg" style={{ color: 'var(--ink)' }}>
                  {isDowntownPlace ? selectedCity.name : `${place.name}, ${selectedCity.name}`}
                  <span className="font-mono font-normal text-sm ml-2" style={{ color: 'var(--ink-3)' }}>
                    {plural(place.count, 'drawing')}
                  </span>
                </h2>
                <SisterToolLinks
                  current="downtown"
                  slug={selectedCity.slug}
                  onNewCity={resetToCityPicker}
                  allNeighbourhoods={allAvailable}
                  onAllNeighbourhoods={() => onSelect(ALL)}
                />
              </div>

              {!results.yourPoints && (
                <div className="dd-btn-row flex items-center gap-2 flex-wrap">
                  {/* Short labels on phones so both buttons fit on one row. */}
                  <button className="dd-btn dd-btn-primary" onClick={() => openPlace(place.slug, 'draw')}>
                    <span className="hidden sm:inline">Draw your definition of {nounFor(place)}</span>
                    <span className="sm:hidden">Draw yours</span>
                  </button>
                  {allAvailable && (
                    <button className="dd-btn dd-btn-ghost" onClick={() => onSelect(ALL)}>
                      <span className="hidden sm:inline">View All Neighbourhoods</span>
                      <span className="sm:hidden">All neighbourhoods</span>
                    </button>
                  )}
                </div>
              )}

              {place.status === 'pending' && (
                <p className="text-sm" style={{ color: 'var(--ink-2)' }}>
                  {place.name} joins the list once {PENDING_THRESHOLD} people have drawn it (
                  {plural(place.count, 'drawing')} so far). Share the link to get it there.
                </p>
              )}

              <div>
                <p className="dd-kicker mb-1.5" style={{ color: 'var(--ink-2)' }}>
                  Everyone&apos;s {nounFor(place)}
                </p>
                <div className="relative">
                  <CityMap
                    slug={selectedCity.slug}
                    mode="choropleth"
                    boundary={selectedCity.boundary}
                    bbox={selectedCity.bbox}
                    fitBbox={results.frame}
                    grid={results.grid}
                    cellTooltip={isDowntownPlace ? undefined : (pct) => `${pct}% of people put this in ${place.name}`}
                    outline={showMine && results.yourPoints ? [results.yourPoints] : null}
                    reference={showOfficial && results.yourPoints ? officialBoundaries[place.slug] || null : null}
                    className="h-96 lg:h-[36rem] w-full rounded-sm"
                  />
                  {/* Over the map's top-right corner (zoom buttons are top-left),
                      so it takes no room above the map. */}
                  {results.yourPoints && (
                    <div
                      className="absolute top-2.5 right-2.5 z-[1000] flex flex-col items-end gap-1 rounded px-2.5 py-1.5 text-xs font-bold"
                      style={{
                        color: 'var(--ink)',
                        background: 'color-mix(in srgb, var(--panel) 92%, transparent)',
                        border: '1px solid var(--line)',
                        boxShadow: '0 1px 3px rgba(22, 21, 15, 0.12)',
                      }}
                    >
                      <div className="flex items-center gap-1.5">
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input type="checkbox" checked={showMine} onChange={(e) => setShowMine(e.target.checked)} />
                          Show your {nounFor(place)}
                        </label>
                        {/* Outside the label, so tapping the score to read its
                            explanation doesn't toggle the outline. */}
                        {results.score != null && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="dd-tip" style={{ color: 'var(--accent)' }}>
                              Score: {results.score}
                              {/* Opens below and right-aligned: centred above, it would
                                  run off the right edge of a phone screen. */}
                              <span
                                className="dd-tip-bubble"
                                style={{ top: 'calc(100% + 6px)', bottom: 'auto', left: 'auto', right: 0, transform: 'none' }}
                              >
                                {
                                  // A JS string, not JSX text, so HTML entities are never decoded.
                                  `How closely your drawing matches the area most people (over 50%) call ${nounFor(place)}: ` +
                                  'the area the two shapes share ÷ the area they cover together. ' +
                                  '100 = the same shape in the same place; 0 = no overlap.'
                                }
                              </span>
                            </span>
                          </>
                        )}
                      </div>
                      {place.hasOfficial && (
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input type="checkbox" checked={showOfficial} onChange={(e) => toggleOfficial(e.target.checked)} />
                          Show the City&apos;s boundary
                        </label>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <p className="text-xs -mt-1" style={{ color: 'var(--ink-3)' }}>
                <span className="dd-hover-only">Hover over</span>
                <span className="dd-touch-only">Tap</span> a cell to see the percentage of people who put it in{' '}
                {isDowntownPlace ? <>&ldquo;downtown&rdquo;</> : place.name}.
                {showOfficial && officialBoundaries[place.slug] && (
                  <> Dashed line: the City&apos;s official boundary for {place.name} (City of Toronto Open Data).</>
                )}
                {showOfficial && officialBoundaries[place.slug] === null && <> The City&apos;s boundary couldn&apos;t be loaded.</>}
              </p>

              {results.yourPoints && (nextToDraw || allAvailable) && (
                // Compact like the header row, with short labels on phones.
                <div className="dd-btn-row flex items-center gap-2 flex-wrap">
                  {nextToDraw && (
                    <button className="dd-btn dd-btn-primary" onClick={() => openPlace(nextToDraw.slug, 'draw')}>
                      {/* Whole labels in each span: .dd-btn is a flex box with a
                          gap, so a split label gets a gap on top of its space. */}
                      <span className="hidden sm:inline">Next: draw {nounFor(nextToDraw)} →</span>
                      <span className="sm:hidden">Draw {nounFor(nextToDraw)} →</span>
                    </button>
                  )}
                  {allAvailable && (
                    <button className="dd-btn dd-btn-ghost" onClick={() => onSelect(ALL)}>
                      <span className="hidden sm:inline">View All Neighbourhoods</span>
                      <span className="sm:hidden">All neighbourhoods</span>
                    </button>
                  )}
                  <button className="dd-btn dd-btn-ghost" onClick={() => onSelect(ADD)}>
                    <span className="hidden sm:inline">Add a neighbourhood</span>
                    <span className="sm:hidden">Add new</span>
                  </button>
                </div>
              )}

              {results.yourPoints && (
                <ShareButton
                  key={`${place.slug}:${place.count}`}
                  cityName={selectedCity.name}
                  citySlug={selectedCity.slug}
                  placeName={isDowntownPlace ? undefined : place.name}
                  placeSlug={isDowntownPlace ? undefined : place.slug}
                  frame={isDowntownPlace ? undefined : results.frame}
                  boundary={selectedCity.boundary}
                  bbox={selectedCity.bbox}
                  yourPoints={results.yourPoints}
                  grid={results.grid}
                  submissionCount={place.count}
                  score={results.score}
                />
              )}
            </div>
          )}

          {phase === 'results' && selectedCity && place && !results && (
            <div className="flex items-center gap-3 flex-wrap">
              <p className="text-sm" style={{ color: 'var(--ink-3)' }}>
                No drawings of {nounFor(place)} to show yet.
              </p>
              {!mine[place.slug] && (
                <button className="dd-btn dd-btn-primary" onClick={() => openPlace(place.slug, 'draw')}>
                  Draw your definition of {nounFor(place)}
                </button>
              )}
            </div>
          )}

          {phase === 'all' && selectedCity && (
            <div className="flex flex-col gap-4">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h2 className="dd-title text-lg" style={{ color: 'var(--ink)' }}>
                  {selectedCity.name}
                  <span className="font-mono font-normal text-sm ml-2" style={{ color: 'var(--ink-3)' }}>
                    {plural(placesForAll(places).length, 'neighbourhood')} drawn
                  </span>
                </h2>
                <SisterToolLinks current="downtown" slug={selectedCity.slug} onNewCity={resetToCityPicker} allNeighbourhoods={false} />
              </div>
              {allRegionsPending ? (
                <MapDrawingLoader />
              ) : allRegions ? (
                <CityMap
                  slug={selectedCity.slug}
                  mode="regions"
                  boundary={selectedCity.boundary}
                  bbox={selectedCity.bbox}
                  fitBbox={allRegions.frame}
                  regions={allRegions}
                  regionsImage={allRegionsImage}
                  onRegionClick={(slug) => openPlace(slug, 'flip')}
                  className="h-96 lg:h-[36rem] w-full rounded-sm"
                />
              ) : null}
              {allRegions && (
                <p className="text-sm" style={{ color: 'var(--ink-3)' }}>
                  <span className="dd-hint-hover">Hover over</span>
                  <span className="dd-hint-tap">Tap</span> an area to outline where more than half of respondents defined that neighbourhood. <span className="dd-hint-hover">Click</span>
                  <span className="dd-hint-tap">Tap</span> a name to see that neighbourhood&apos;s heatmap.
                </p>
              )}
              {!allRegionsPending && !allRegions && (
                <p className="text-sm" style={{ color: 'var(--ink-3)' }}>
                  Not enough drawings yet.
                </p>
              )}
            </div>
          )}
        </div>
        {phase === 'picking-city' && <AdSlot slot={CITY_PICKER_AD_SLOT} format="horizontal" inline phoneOnly />}
      </div>
    </div>
  );
}
