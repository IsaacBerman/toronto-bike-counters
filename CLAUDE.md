# Observing the City

## Homepage icons

Every page on the homepage has a 32×32 pixel icon in `app/components/pixel-icons.js`, inspired by Mac OS 8 Finder icons. A new page gets a new icon there, drawn to the rules written at the top of that file. Draw fills only; the file adds the outline and top-left shading itself. In development it warns in the server log when an icon breaks a rule it can test. Fix every warning, then look at the icon zoomed in and next to the others on the homepage.

## Ads

Ads go around the data, never in it. Use `AdSlot` from `app/components/ad-slot.js` with an ID from `app/components/ad-slots.js`; never paste AdSense's `<ins>` snippet or turn on Auto ads.

- Footer ad: already on every page through the site footer. Don't add another at the bottom.
- "Between" ad: at most one per page, `format="horizontal" inline`, at a break between two separate sections that each have their own heading. Never inside a panel, chart, map, table or tool, never between a control and what it drives (a chart and the map that selects it), and never above the first chart.
- No more than two ads on a page, footer included. No anchor, vignette, side-rail, sticky or pop-up ads.
- Tool pages (map drawers, games, the video counter) get the footer ad only. `/admin`, `/plow` and `/family-feud/admin` get none; add any other private page to `NO_ADS` in `ad-slot.js`.
- New placements get their own ad unit in AdSense so earnings can be compared by spot.
