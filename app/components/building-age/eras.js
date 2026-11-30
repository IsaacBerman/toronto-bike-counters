// Era index → label and colour. The index is the `e` property on every
// building in public/building-age/toronto.pmtiles and must match ERA_STARTS in
// scripts/build-building-age.py. Violet is oldest, yellow newest.
export const ERAS = [
  { label: 'Before 1901', short: '<1901', color: '#5b3fd6', from: 1793, to: 1900 },
  { label: '1901–1915', short: '1901', color: '#8a2fd0', from: 1901, to: 1915 },
  { label: '1916–1930', short: '1916', color: '#b42cb8', from: 1916, to: 1930 },
  { label: '1931–1945', short: '1931', color: '#d6409a', from: 1931, to: 1945 },
  { label: '1946–1960', short: '1946', color: '#ec5f7a', from: 1946, to: 1960 },
  { label: '1961–1975', short: '1961', color: '#f7835a', from: 1961, to: 1975 },
  { label: '1976–2003', short: '1976', color: '#fca93e', from: 1976, to: 2003 },
  { label: '2004–2014', short: '2004', color: '#fbd02f', from: 2004, to: 2014 },
  { label: '2015–2025', short: '2015', color: '#eef55a', from: 2015, to: 2026 },
];

export const UNKNOWN_COLOR = '#4a4a4a';

export function eraColor(e) {
  return ERAS[e]?.color ?? UNKNOWN_COLOR;
}

// How visible a building is when the map shows only what stood by `year`
// (null: no year chosen). A known year is in or out. An era-only building is
// faded while `year` falls inside its era, since it may or may not have been
// built yet. Undated buildings are never filtered.
export function builtAlpha(props, year) {
  if (year === null) return 1;
  if (props.y) return props.y <= year ? 1 : 0;
  const era = ERAS[props.e];
  if (!era) return 1; // undated buildings stay as they are
  const to = props.g || props.af ? 2026 : era.to; // open-ended "after" dates
  if (to <= year) return 1;
  return era.from <= year ? 0.3 : 0;
}

// Height mode: tallest part of each building, in metres (the `h` property).
export const HEIGHTS = [
  { label: 'Under 5 m', short: '<5 m', color: '#1d3557', from: 0 },
  { label: '5–10 m', short: '5', color: '#1f5a85', from: 5 },
  { label: '10–20 m', short: '10', color: '#1f82a3', from: 10 },
  { label: '20–40 m', short: '20', color: '#2aa8a8', from: 20 },
  { label: '40–80 m', short: '40', color: '#5cc79a', from: 40 },
  { label: '80–150 m', short: '80', color: '#b3e383', from: 80 },
  { label: '150 m and up', short: '150', color: '#f4f47c', from: 150 },
];

export function heightBin(h) {
  if (!h) return -1;
  let b = 0;
  HEIGHTS.forEach((x, i) => {
    if (h >= x.from) b = i;
  });
  return b;
}

export function heightColor(h) {
  return HEIGHTS[heightBin(h)]?.color ?? UNKNOWN_COLOR;
}
