// Era index → label and colour. The index is the `e` property on every
// building in public/building-age/toronto.pmtiles and must match ERA_STARTS in
// scripts/build-building-age.py. Violet is oldest, yellow newest.
export const ERAS = [
  { label: 'Before 1901', short: '<1901', color: '#5b3fd6' },
  { label: '1901–1915', short: '1901', color: '#8a2fd0' },
  { label: '1916–1930', short: '1916', color: '#b42cb8' },
  { label: '1931–1945', short: '1931', color: '#d6409a' },
  { label: '1946–1960', short: '1946', color: '#ec5f7a' },
  { label: '1961–1975', short: '1961', color: '#f7835a' },
  { label: '1976–2003', short: '1976', color: '#fca93e' },
  { label: '2004–2014', short: '2004', color: '#fbd02f' },
  { label: '2015–2025', short: '2015', color: '#eef55a' },
];

export const UNKNOWN_COLOR = '#4a4a4a';

export function eraColor(e) {
  return ERAS[e]?.color ?? UNKNOWN_COLOR;
}
