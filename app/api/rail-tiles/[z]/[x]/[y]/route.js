import { RAIL_NATIVE_MAX_ZOOM } from '../../../../../lib/railTiles';

// Edge runtime: billed for CPU time only, not the time spent waiting on
// OpenRailwayMap. As a regular (non-Fluid) function, every cache miss was
// billed for its whole wait, which ran to ~18 GB-hours on its first day.
export const runtime = 'edge';

// Caching proxy for OpenRailwayMap tiles (see app/lib/railTiles.js). Rail
// changes slowly, so a tile stays at the edge and in the browser for 30 days
// (a returning visitor doesn't ask again) and keeps being served for a year
// after that while it refreshes in the background. Zooms past
// RAIL_NATIVE_MAX_ZOOM are refused: the maps stretch zoom-16 tiles instead.
const CACHED = {
  'Content-Type': 'image/png',
  'Cache-Control': 'public, max-age=2592000, s-maxage=2592000, stale-while-revalidate=31536000',
};
const SUBDOMAINS = ['a', 'b', 'c'];

function badRequest() {
  return new Response('Bad tile', { status: 400 });
}

export async function GET(request, { params }) {
  const { z: zs, x: xs, y: ys } = await params;
  const z = Number(zs);
  const x = Number(xs);
  const y = Number(String(ys).replace(/\.png$/, ''));
  if (![z, x, y].every(Number.isInteger) || z < 0 || z > RAIL_NATIVE_MAX_ZOOM) return badRequest();
  const max = 2 ** z;
  if (x < 0 || y < 0 || x >= max || y >= max) return badRequest();

  // Only our own pages: keeps this from becoming a free mirror of their tiles.
  const referer = request.headers.get('referer');
  if (referer) {
    let host = '';
    try {
      host = new URL(referer).hostname;
    } catch {}
    if (host !== 'localhost' && !host.endsWith('observingthecity.ca') && !host.endsWith('.vercel.app')) {
      return new Response('Forbidden', { status: 403 });
    }
  }

  const sub = SUBDOMAINS[(x + y) % SUBDOMAINS.length];
  let upstream;
  try {
    upstream = await fetch(`https://${sub}.tiles.openrailwaymap.org/standard/${z}/${x}/${y}.png`, {
      headers: { 'User-Agent': 'observingthecity.ca tile cache (https://www.observingthecity.ca)' },
      cache: 'no-store',
    });
  } catch {
    return new Response('Upstream failed', { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
  // Never cache an error or a non-image (a block page), or it would stick for
  // a month.
  const type = upstream.headers.get('content-type') || '';
  if (!upstream.ok || !type.startsWith('image/')) {
    return new Response('Upstream failed', { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
  return new Response(upstream.body, { headers: CACHED });
}
