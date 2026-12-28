import Link from 'next/link';
import SiteHeader from './components/site-header';
import { NoAds } from './components/ad-slot';
import NotFoundCounter from './components/not-found-counter';

export const metadata = {
  title: 'Page not found | Observing the City',
};

export default function NotFound() {
  return (
    <>
      <NoAds />
      <SiteHeader width="max-w-3xl" />
      <div style={{ background: 'var(--paper)' }}>
        <div className="container mx-auto px-4 max-w-3xl pt-4 pb-12 sm:pb-16">
          <h1 className="dd-title text-4xl sm:text-5xl mb-6" style={{ color: 'var(--ink)' }}>
            Page not found
          </h1>
          <div className="dd-panel-ruled p-6 sm:p-8 flex flex-col-reverse sm:flex-row sm:items-center gap-6 sm:gap-10" style={{ color: 'var(--ink-2)' }}>
            <div className="flex-1">
              <p className="text-base leading-relaxed mb-5">There&rsquo;s nothing at this address. The link may be old or mistyped.</p>
              <Link href="/" className="dd-btn dd-btn-primary">
                Go to the homepage
              </Link>
            </div>
            <div className="flex justify-center shrink-0">
              <NotFoundCounter />
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
