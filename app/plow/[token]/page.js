import { notFound } from 'next/navigation';
import { getDashboard } from '../../lib/plow/db';
import PlowDashboard from '../../components/plow/PlowDashboard';

// Private page: the URL token must match PLOW_PAGE_TOKEN (an env var, since
// the repo is public). Not linked anywhere, not in the sitemap, noindex.
export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Plow tracking',
  robots: { index: false, follow: false, nocache: true },
};

function isValidToken(token) {
  const expected = process.env.PLOW_PAGE_TOKEN;
  return Boolean(expected) && token === expected;
}

export default async function Page({ params }) {
  const { token } = await params;
  if (!isValidToken(token)) notFound();
  const data = await getDashboard();
  return <PlowDashboard data={JSON.parse(JSON.stringify(data))} token={token} />;
}
