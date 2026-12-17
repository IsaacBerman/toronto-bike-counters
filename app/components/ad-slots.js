// AdSense ad unit IDs.
export const FOOTER_AD_SLOT = '1405400798';
// Pages that end with a sources note show the footer ad just above it
// instead, so the site footer leaves these out. The three city map tools are
// here too: on their city search screen (the bare path) the ad sits under the
// search box instead; once a city is open the URL gains /<city> and the
// footer ad comes back.
export const FOOTER_AD_INLINE = [
  '/bike-counters',
  '/council-boards',
  '/downtown-definer',
  '/driver-speeds',
  '/elections',
  '/intersection-counts',
  '/next-subway-line',
  '/slow-zones',
  '/transform-toronto',
  '/vision-zero',
  '/where-would-you-live',
];
// "Between": one per long dashboard, at a break between two separate
// sections. Never inside a panel, or between a chart and the map that drives
// it.
export const BETWEEN_AD_SLOT = '4773391358';
// Under the city search box on the city map tools (Downtown Definer, Where
// Would You Live, Next Subway Line), shown only while picking a city.
export const CITY_PICKER_AD_SLOT = '7827583072';
