'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Check } from 'lucide-react';
import SiteMark from './site-mark';

// The tools no longer fit on one line, so the nav collapses into a menu. The
// trigger shows the page you're on, which keeps the "you are here" cue the
// underlined tab used to give.
const PAGES = [
  { key: 'bike-counters', href: '/bike-counters', label: 'Bicycle Counters' },
  { key: 'intersection-counts', href: '/intersection-counts', label: 'Intersection Counts' },
  { key: 'slow-zones', href: '/slow-zones', label: 'TTC Slow Zones' },
  { key: 'vision-zero', href: '/vision-zero', label: 'Vision Zero' },
  { key: 'driver-speeds', href: '/driver-speeds', label: 'Driver Speeds' },
  { key: 'elections', href: '/elections', label: 'Election Results' },
  { key: 'building-age', href: '/building-age', label: 'Building Age' },
  { key: 'transform-toronto', href: '/transform-toronto', label: 'Transform Toronto' },
  { key: 'council-boards', href: '/council-boards', label: 'Council Appointments' },
  { key: 'downtown-definer', href: '/downtown-definer', label: 'Define the Neighbourhoods' },
  { key: 'where-would-you-live', href: '/where-would-you-live', label: 'Where Would You Live?' },
  { key: 'next-subway-line', href: '/next-subway-line', label: 'Next Subway Line' },
  { key: 'video-counter', href: '/video-counter', label: 'Video Counter' },
];

// width matches the page's own container so the logo lines up with the page title.
export default function SiteHeader({ current, width = 'max-w-6xl' }) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef(null);
  const currentPage = PAGES.find((page) => page.key === current);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event) => {
      if (!menuRef.current?.contains(event.target)) setOpen(false);
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    // Above Leaflet's panes and controls (up to z 1000) and the city tools'
    // "More maps" (1100) and place picker (1200) menus, so the tools menu is
    // never drawn under them.
    <header style={{ background: 'var(--panel)', borderBottom: '1px solid var(--line)', position: 'relative', zIndex: 1300 }}>
      <div className={`container mx-auto px-4 ${width} py-2 flex items-center justify-between gap-x-4 gap-y-1 flex-wrap`}>
        <Link href="/" className="flex items-center gap-2">
          <SiteMark width={38} className="dd-mark shrink-0" />
          <span className="dd-title text-base" style={{ color: 'var(--ink)' }}>
            Observing the City
          </span>
        </Link>

        <div className="flex items-center gap-2 sm:gap-3">
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              className="dd-popup"
              aria-haspopup="menu"
              aria-expanded={open}
              onClick={() => setOpen((wasOpen) => !wasOpen)}
            >
              {currentPage ? currentPage.label : 'Explore the tools'}
            </button>

            {open && (
              <div
                role="menu"
                // Anchored to the trigger's left edge and opening rightward. On
                // mobile the header wraps this group onto its own row at the
                // left, so a right-anchored menu ran off the side of the screen.
                className="dd-menu absolute left-0 z-50 mt-1 max-w-[calc(100vw-2rem)]"
                style={{ minWidth: '15rem' }}
              >
                {PAGES.map((page) => {
                  const active = page.key === current;
                  return (
                    <Link
                      key={page.key}
                      role="menuitem"
                      href={page.href}
                      onClick={() => setOpen(false)}
                      className="dd-menu-item"
                      aria-current={active ? 'page' : undefined}
                    >
                      {/* The current page gets a check mark, as in a Mac menu. */}
                      <Check size={13} strokeWidth={3} style={{ visibility: active ? 'visible' : 'hidden' }} aria-hidden="true" />
                      {page.label}
                    </Link>
                  );
                })}
              </div>
            )}
          </div>

          <a
            href="https://buymeacoffee.com/observingthecity"
            target="_blank"
            rel="noopener noreferrer"
            className="dd-btn-retro dd-btn-retro-sm"
          >
            <span className="hidden sm:inline">Help Keep the Lights On</span>
            <span className="sm:hidden">Help Out</span>
          </a>
        </div>
      </div>
    </header>
  );
}
