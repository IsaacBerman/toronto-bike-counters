import Link from 'next/link';
import AdSlot from './ad-slot';
import { CITY_PICKER_PAGES, FOOTER_AD_INLINE, FOOTER_AD_SLOT } from './ad-slots';
import { SOCIAL_LINKS, SocialIcon } from './social-links';

export default function SiteFooter() {
  return (
    <>
    {/* Auto format: it's below all the content, so any size is fine. Pages
        with a sources note place it above that note themselves. */}
    {/* The city map tools' search screens show their ad under the search box
        on phones instead (see CITY_PICKER_PAGES). */}
    <AdSlot slot={FOOTER_AD_SLOT} skip={FOOTER_AD_INLINE} skipOnPhone={CITY_PICKER_PAGES} />
    <footer style={{ background: 'var(--panel)', borderTop: '1px solid var(--line)' }}>
      <div className="container mx-auto px-4 max-w-6xl py-6 flex items-center justify-between gap-3 flex-wrap">
        <span className="text-sm" style={{ color: 'var(--ink-3)' }}>
          © {new Date().getFullYear()} Observing the City
        </span>
        <nav className="flex items-center gap-4 sm:gap-5 flex-wrap">
          <Link href="/about" className="dd-link-accent text-sm">
            About
          </Link>
          <Link href="/privacy" className="dd-link-accent text-sm">
            Privacy
          </Link>
          <Link href="/contact" className="dd-link-accent text-sm">
            Contact
          </Link>
          <span className="flex items-center gap-3.5">
            {SOCIAL_LINKS.map((link) => (
              <a
                key={link.key}
                href={link.href}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Observing the City on ${link.label}`}
                title={link.label}
                className="hover:opacity-60"
                style={{ color: 'var(--ink-2)' }}
              >
                <SocialIcon link={link} />
              </a>
            ))}
          </span>
        </nav>
      </div>
    </footer>
    </>
  );
}
