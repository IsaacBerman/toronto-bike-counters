import SiteHeader from '../components/site-header';
import { SOCIAL_LINKS, SocialIcon } from '../components/social-links';

export const metadata = {
  title: 'Contact | Observing the City',
  description: 'Email Observing the City with feedback, data corrections or ideas.',
};

export default function ContactPage() {
  return (
    <>
      <SiteHeader width="max-w-3xl" />
      <div className="min-h-screen" style={{ background: 'var(--paper)' }}>
        <div className="container mx-auto px-4 max-w-3xl pt-4 pb-12 sm:pb-16">
          <h1 className="dd-title text-4xl sm:text-5xl mb-6" style={{ color: 'var(--ink)' }}>
            Contact
          </h1>

          <div className="dd-panel-ruled p-6 sm:p-8 space-y-5" style={{ color: 'var(--ink-2)' }}>
            <p className="text-base leading-relaxed">
              This is a one-person project, and email is the best way to reach me.
            </p>

            <div className="pt-2">
              <p className="dd-kicker mb-1" style={{ color: 'var(--ink-3)' }}>
                Email
              </p>
              <a
                href="mailto:observingthecity@gmail.com"
                className="dd-title text-xl"
                style={{ color: 'var(--accent)' }}
              >
                observingthecity@gmail.com
              </a>
            </div>

            <div className="pt-2">
              <p className="dd-kicker mb-2" style={{ color: 'var(--ink-3)' }}>
                Elsewhere
              </p>
              <ul className="space-y-2">
                {SOCIAL_LINKS.map((link) => (
                  <li key={link.key}>
                    <a
                      href={link.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2.5 font-semibold hover:opacity-70"
                      style={{ color: 'var(--ink)' }}
                    >
                      <SocialIcon link={link} />
                      {link.label}
                      <span className="font-normal" style={{ color: 'var(--ink-3)' }}>
                        {link.handle}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </div>

            <div className="pt-2">
              <a
                href="https://buymeacoffee.com/observingthecity"
                target="_blank"
                rel="noopener noreferrer"
                className="dd-btn dd-btn-accent"
              >
                Support the project
              </a>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
