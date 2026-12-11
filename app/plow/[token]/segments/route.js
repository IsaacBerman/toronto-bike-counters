import { NextResponse } from 'next/server';
import { getMapSegments } from '../../../lib/plow/db';
import { ROUTE_TYPES } from '../../../lib/plow/source';

export const dynamic = 'force-dynamic';

// Map data for the private plow page. Same token gate as the page.
export async function GET(request, { params }) {
  const { token } = await params;
  const expected = process.env.PLOW_PAGE_TOKEN;
  if (!expected || token !== expected) return new NextResponse('Not found', { status: 404 });
  const q = new URL(request.url).searchParams;
  const type = q.get('type') in ROUTE_TYPES ? q.get('type') : 'plow';
  const hours = Math.min(Math.max(Number(q.get('hours')) || 24, 1), 24 * 200);
  const fc = await getMapSegments(type, hours);
  return NextResponse.json(fc, {
    headers: { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex' },
  });
}
