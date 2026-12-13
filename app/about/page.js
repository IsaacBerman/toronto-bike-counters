import SiteHeader from '../components/site-header';

export const metadata = {
  title: 'About | Observing the City',
  description:
    'Observing the City is a one-person project that turns Toronto open data into maps and dashboards anyone can use.',
};

export default function AboutPage() {
  return (
    <>
      <SiteHeader width="max-w-3xl" />
      <div className="min-h-screen" style={{ background: 'var(--paper)' }}>
        <div className="container mx-auto px-4 max-w-3xl pt-4 pb-12 sm:pb-16">
          <h1 className="dd-title text-4xl sm:text-5xl mb-6" style={{ color: 'var(--ink)' }}>
            About
          </h1>

          <div className="dd-panel-ruled p-6 sm:p-8 space-y-5" style={{ color: 'var(--ink-2)' }}>
            <p className="text-base leading-relaxed">
             I started Observing the City because a lot of public data is hard to actually use. The City puts plenty of it on open data portals and APIs, but most people never see it. When someone does look at it, it&rsquo;s usually for a staff report that ends up as a PDF in a committee agenda. I wanted to put it somewhere people could find it.
            </p>

            <p className="text-sm leading-relaxed">
              I run the site myself and pay for the hosting, with some help from readers. If you
              spot a mistake or know a dataset that should be on here, email me. The{' '}
              <a href="/contact" className="dd-link-accent">
                contact page
              </a>{' '}
              has my email.
            </p>
          </div>
        </div>
      </div>
    </>
  );
}
