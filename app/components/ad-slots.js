// AdSense ad unit IDs.
export const FOOTER_AD_SLOT = '1405400798';
// Pages that end with a sources note show the footer ad just above it
// instead, so the site footer leaves these out.
export const FOOTER_AD_INLINE = [
  '/bike-counters',
  '/council-boards',
  '/driver-speeds',
  '/elections',
  '/intersection-counts',
  '/slow-zones',
  '/transform-toronto',
  '/vision-zero',
];
// "Between": one per long dashboard, at a break between two separate
// sections. Never inside a panel, or between a chart and the map that drives
// it.
export const BETWEEN_AD_SLOT = '4773391358';
// Under the city search box on the city map tools (Downtown Definer, Where
// Would You Live, Next Subway Line), on phones only, while picking a city:
// there it's in view on load instead of below an empty gap. On desktop it sat
// awkwardly against the search box, so desktop gets the footer ad instead.
// Once a city is open the URL gains /<city> and the footer ad shows everywhere.
export const CITY_PICKER_PAGES = ['/downtown-definer', '/next-subway-line', '/where-would-you-live'];
export const CITY_PICKER_AD_SLOT = '7827583072';
