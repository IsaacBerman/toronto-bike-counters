// OpenRailwayMap's rail overlay, served through our own cached route
// (app/api/rail-tiles) instead of straight from tiles.openrailwaymap.org. Their
// volunteer servers blocked the site's direct traffic and asked for a tile
// cache, so each tile is fetched from them at most about once a month per edge
// region.
export const RAIL_TILE_URL = '/api/rail-tiles/{z}/{x}/{y}.png';
export const RAIL_ATTRIBUTION =
  'Rail overlay © <a href="https://www.openrailwaymap.org/">OpenRailwayMap</a> (CC-BY-SA)';
export const RAIL_MAX_ZOOM = 19;
// Deepest zoom we fetch tiles for. Past it Leaflet stretches the zoom-16 tiles
// (maxNativeZoom). Each zoom level has four times the tiles of the one before,
// and every tile not yet cached runs the proxy while it waits on
// OpenRailwayMap, so stopping at 16 skips most of that cost. The overlay is
// faint, so the stretching barely shows.
export const RAIL_NATIVE_MAX_ZOOM = 16;
