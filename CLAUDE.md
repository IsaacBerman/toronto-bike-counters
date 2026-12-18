# Observing the City

## Homepage icons

Every page on the homepage has a 32×32 pixel icon in `app/components/pixel-icons.js`, inspired by Mac OS 8 Finder icons. A new page gets a new icon there, drawn to the rules written at the top of that file. Draw fills only; the file adds the outline and top-left shading itself. In development it warns in the server log when an icon breaks a rule it can test. Fix every warning, then look at the icon zoomed in and next to the others on the homepage.

## Ads

Ads go around the data, never in it. Use `AdSlot` from `app/components/ad-slot.js` with an ID from `app/components/ad-slots.js`; never paste AdSense's `<ins>` snippet or turn on Auto ads.

- Footer ad: on every page. On pages that end with a sources or "about the data" note, it sits just above that note (`<AdSlot slot={FOOTER_AD_SLOT} inline />`) and the page is listed in `FOOTER_AD_INLINE` in `ad-slots.js` so the site footer skips it. Otherwise the site footer shows it. Never both.
- "Between" ad: at most one per page, `format="horizontal" inline`, at a break between two separate sections that each have their own heading. Never inside a panel, chart, map, table or tool, never between a control and what it drives (a chart and the map that selects it), and never above the first chart.
- No more than two ads on a page, footer included. No anchor, vignette, side-rail, sticky or pop-up ads.
- Tool pages (map drawers, games, the video counter) get the footer ad only. The exception is the city map drawers (Downtown Definer, Where Would You Live, Next Subway Line): on their city search screen on phones the ad sits under the search box (`CITY_PICKER_AD_SLOT`, `phoneOnly`) in place of the footer ad; desktop keeps the footer ad there, and every screen size gets the footer ad once a city is open. `/admin`, `/plow` and `/family-feud/admin` get none; add any other private page to `NO_ADS` in `ad-slot.js`.
- New placements get their own ad unit in AdSense so earnings can be compared by spot.
