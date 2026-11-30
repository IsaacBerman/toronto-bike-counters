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
