// OpenRailwayMap's rail overlay, served through our own cached route
// (app/api/rail-tiles) instead of straight from tiles.openrailwaymap.org. Their
// volunteer servers blocked the site's direct traffic and asked for a tile
// cache, so each tile is fetched from them at most about once a month per edge
// region.
export const RAIL_TILE_URL = '/api/rail-tiles/{z}/{x}/{y}.png';
export const RAIL_ATTRIBUTION =
  'Rail overlay © <a href="https://www.openrailwaymap.org/">OpenRailwayMap</a> (CC-BY-SA)';
export const RAIL_MAX_ZOOM = 19;
