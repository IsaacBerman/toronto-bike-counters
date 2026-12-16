// What a city calls its rapid transit, for the page title ("Draw the Next Tube
// Line for London"). Dependency-free, so the server (metadata, link cards) and
// the client (the page heading, share card) pick the same word.
//
// Decided by WHERE the city is, from its bbox center, because there are
// thousands of cities and their stored names are inconsistent (some carry a
// country, some don't, some are in the local language):
//   1. Within a known system's reach: that system's own name. Suburbs inside
//      the radius get it too (Laval says Métro, Oakland says BART).
//   2. The US, Canada, Japan, Korea, Taiwan: their usual word.
//   3. Everywhere else: Metro, the most widely understood word.
//
// `generic` words are lowercased mid-sentence ("Where should Paris's next
// metro line go?"); names (Tube, BART, U-Bahn) keep their capitals.

export const GENERIC_TITLE_WORD = 'Subway or Metro';

const SUBWAY = { word: 'Subway', generic: true };
const METRO = { word: 'Metro', generic: true };
const LIGHT_RAIL = { word: 'Light Rail', generic: true };
const MRT = { word: 'MRT', generic: false };
const UBAHN = { word: 'U-Bahn', generic: false };

// [lat, lng, radius km, word, 'reach'?]. Only cities whose word differs from their
// region's default need an entry.
const SYSTEMS = [
  // Canada
  [45.5, -73.57, 30, { word: 'Métro', generic: true }], // Montreal, Laval, Longueuil
  [49.25, -123.0, 30, { word: 'SkyTrain', generic: false }], // Vancouver, Burnaby, Surrey
  [51.05, -114.07, 25, { word: 'C-Train', generic: false }],
  [53.55, -113.49, 25, { word: 'LRT', generic: false }], // Edmonton
  [45.42, -75.7, 25, { word: 'O-Train', generic: false }], // Ottawa
  [43.46, -80.5, 15, { word: 'ION', generic: false }], // Kitchener-Waterloo
  // United States
  [41.88, -87.63, 30, { word: 'L', generic: false }], // Chicago
  [42.36, -71.06, 20, { word: 'T', generic: false }], // Boston
  [38.9, -77.04, 30, METRO], // Washington
  [34.05, -118.24, 40, METRO], // Los Angeles
  [39.29, -76.61, 15, METRO], // Baltimore
  [25.76, -80.19, 25, { word: 'Metrorail', generic: false }], // Miami
  [33.75, -84.39, 25, { word: 'MARTA', generic: false }],
  [37.79, -122.35, 25, { word: 'BART', generic: false }], // SF, Oakland, Berkeley
  [47.61, -122.33, 25, { word: 'Link', generic: false }], // Seattle
  [45.52, -122.68, 20, { word: 'MAX', generic: false }], // Portland
  [32.78, -96.8, 20, { word: 'DART', generic: false }], // Dallas
  [40.76, -111.89, 20, { word: 'TRAX', generic: false }], // Salt Lake City
  [40.44, -80.0, 15, { word: 'T', generic: false }], // Pittsburgh
  [41.5, -81.69, 15, { word: 'Rapid', generic: false }], // Cleveland
  [32.72, -117.16, 20, { word: 'Trolley', generic: true }], // San Diego
  [29.76, -95.37, 25, { word: 'METRORail', generic: false }], // Houston
  [39.74, -104.99, 20, LIGHT_RAIL], // Denver
  [44.97, -93.18, 25, LIGHT_RAIL], // Minneapolis-Saint Paul
  [33.45, -112.07, 25, LIGHT_RAIL], // Phoenix
  [38.58, -121.49, 15, LIGHT_RAIL], // Sacramento
  [35.23, -80.84, 15, LIGHT_RAIL], // Charlotte
  // Elsewhere
  [51.507, -0.128, 30, { word: 'Tube', generic: false }], // London
  [55.86, -4.25, 15, SUBWAY], // Glasgow
  [-34.6, -58.38, 20, { word: 'Subte', generic: false }], // Buenos Aires
  // Reach only: Shenzhen's and Zhuhai's bboxes cover Hong Kong, but they say Metro.
  [22.32, 114.17, 20, { word: 'MTR', generic: false }, 'reach'], // Hong Kong
  [25.04, 121.56, 30, MRT], // Taipei, New Taipei
  [22.63, 120.3, 20, MRT], // Kaohsiung
  [1.35, 103.82, 30, MRT], // Singapore
  [3.14, 101.69, 25, MRT], // Kuala Lumpur
  [-6.2, 106.85, 25, MRT], // Jakarta
  [14.6, 120.98, 25, MRT], // Manila
  [13.75, 100.5, 25, MRT], // Bangkok
  [39.9, 116.4, 40, SUBWAY], // Beijing
  [52.52, 13.4, 25, UBAHN], // Berlin
  [53.55, 9.99, 20, UBAHN], // Hamburg
  [48.14, 11.58, 20, UBAHN], // Munich
  [48.21, 16.37, 20, UBAHN], // Vienna
  [50.11, 8.68, 15, UBAHN], // Frankfurt
  [49.45, 11.08, 15, UBAHN], // Nuremberg
];

function km(lat1, lng1, lat2, lng2) {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLng = (lng2 - lng1) * toRad;
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(a)));
}

// The US-Mexico border as [lng, lat] points, west to east, close enough to
// tell which side a city's center is on (El Paso and Ciudad Juárez are the
// tightest pair, and land the right way round).
const MEXICO_BORDER = [
  [-117.2, 32.53], [-114.72, 32.72], [-114.81, 32.49], [-111.07, 31.33], [-108.21, 31.33],
  [-108.21, 31.78], [-106.53, 31.78], [-104.9, 30.6], [-104.4, 29.57], [-103.3, 28.98],
  [-102.4, 29.77], [-101.4, 29.77], [-100.3, 28.2], [-99.5, 27.5], [-99.1, 26.4],
  [-98.2, 26.05], [-97.15, 25.95],
];

function borderLatAt(lng) {
  for (let i = 1; i < MEXICO_BORDER.length; i++) {
    const [x0, y0] = MEXICO_BORDER[i - 1];
    const [x1, y1] = MEXICO_BORDER[i];
    if (lng >= Math.min(x0, x1) && lng <= Math.max(x0, x1)) {
      return x1 === x0 ? Math.max(y0, y1) : y0 + ((lng - x0) * (y1 - y0)) / (x1 - x0);
    }
  }
  return null;
}

// Rough, good enough to tell which side of a border a city's center is.
function isUsOrCanada(lat, lng) {
  if (lat < 24.4 || lat > 72 || lng < -170 || lng > -52) return false;
  const border = lng >= -117.2 && lng <= -97.15 ? borderLatAt(lng) : null;
  if (border != null && lat < border) return false; // Mexico
  if (lat < 25.9 && lng > -97.15 && lng < -86.6) return false; // Gulf coast of Mexico, Yucatán
  return true;
}
const isTaiwan = (lat, lng) => lat > 21.8 && lat < 25.4 && lng > 119.9 && lng < 122.1;
const isJapan = (lat, lng) => lat > 24 && lat < 46 && lng > 122.9 && lng < 146;
const isKorea = (lat, lng) => lat > 33 && lat < 43 && lng > 124.5 && lng < 131;

// bbox: [minLng, minLat, maxLng, maxLat]. Returns { word, generic }.
export function lineWordFor(bbox) {
  if (!Array.isArray(bbox) || bbox.length !== 4) return SUBWAY;
  const lat = (bbox[1] + bbox[3]) / 2;
  const lng = (bbox[0] + bbox[2]) / 2;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return SUBWAY;

  // A system applies when the city's center is within its reach, or when the
  // system sits inside the city's bbox. The second catches cities whose bbox
  // is stretched by far-off islands (San Francisco's Farallones, Jakarta's
  // Thousand Islands), which drags the center away from the city itself.
  let best = null;
  for (const [sLat, sLng, radius, term, reachOnly] of SYSTEMS) {
    const d = km(lat, lng, sLat, sLng);
    const inside = !reachOnly && sLng >= bbox[0] && sLng <= bbox[2] && sLat >= bbox[1] && sLat <= bbox[3];
    if ((d <= radius || inside) && (!best || d < best.d)) best = { d, term };
  }
  if (best) return best.term;
  if (isTaiwan(lat, lng)) return MRT;
  if (isUsOrCanada(lat, lng) || isJapan(lat, lng) || isKorea(lat, lng)) return SUBWAY;
  return METRO;
}

// "Draw the Next Tube Line", optionally "… for London".
export function lineTitle(word, cityName) {
  const title = `Draw the Next ${word} Line`;
  return cityName ? `${title} for ${cityName}` : title;
}

// The word as it reads mid-sentence: "next metro line", "next Tube line".
export function lineWordInSentence(term) {
  return term.generic ? term.word.toLowerCase() : term.word;
}

// The plain city name for titles: "Paris" from "Paris, Île-de-France, France",
// "Belgrade" from "City of Belgrade, Serbia", "Hong Kong" from "香港 Hong Kong".
export function shortCityName(label, name) {
  const raw = (label || name || '').split(',')[0].trim();
  // A trailing "City" is usually part of the name (Kansas City, Salt Lake
  // City), so only these geocoder spellings are trimmed.
  const FIXES = {
    'glasgow city': 'Glasgow',
    'taoyuan city': 'Taoyuan',
    'daerah khusus ibukota jakarta': 'Jakarta',
  };
  let city = FIXES[raw.toLowerCase()] || raw.replace(/^city of\s+/i, '').trim();
  // Names stored with a non-Latin prefix and an English name after it.
  const latin = city.match(/[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .'-]*$/);
  if (latin && latin.index > 0) city = latin[0].trim();
  // Title-case names saved in lower case ("halifax", "tel aviv", "São paulo"),
  // leaving particles like "de" alone.
  if (city.slice(1) === city.slice(1).toLowerCase()) {
    const SMALL = new Set(['de', 'da', 'do', 'del', 'la', 'le', 'di', 'am', 'an', 'upon']);
    city = city
      .split(' ')
      .map((w, i) => (i > 0 && SMALL.has(w) ? w : w.replace(/^\p{L}/u, (ch) => ch.toUpperCase())))
      .join(' ');
  }
  return city || raw;
}
