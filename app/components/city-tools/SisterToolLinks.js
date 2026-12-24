'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';

// The three crowdsourced city maps share one cities table, so a city's slug
// works in all of them. Each tool's results header has "Try new city" plus a
// "More maps" menu linking to the other two tools for the same city, to keep
// people on the site. A menu, not one button per tool: short phone labels
// didn't say what the tools were, and full ones took a second row above the
// map. Names match the site header's menu.
const TOOLS = [
  { key: 'downtown', path: '/downtown-definer', label: 'Define the Neighbourhoods' },
  { key: 'live', path: '/where-would-you-live', label: 'Where Would You Live?' },
  { key: 'subway', path: '/next-subway-line', label: 'Next Subway Line' },
];

// Also offered: the All neighbourhoods map (Define the Neighbourhoods' city
// overview). Inside that tool, `onAllNeighbourhoods` opens it in place; the
// other tools link to /downtown-definer/<city>/all. `allNeighbourhoods={false}`
// leaves it out (on the map itself, or before a city has enough drawings).
export default function SisterToolLinks({ current, slug, onNewCity, allNeighbourhoods = true, onAllNeighbourhoods }) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef(null);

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
    <div className="dd-btn-row flex items-center flex-wrap gap-2">
      <button onClick={onNewCity} className="dd-btn dd-btn-ghost">
        Try new city
      </button>
      {/* Above Leaflet's panes and controls (up to z 1000), so the menu isn't
          drawn under the map. */}
      <div className="relative flex" ref={menuRef} style={{ zIndex: 1100 }}>
        {/* The same pop-up face as the site header's tools menu (.dd-popup). */}
        <button
          type="button"
          className="dd-popup"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((wasOpen) => !wasOpen)}
        >
          More maps
        </button>
        {open && (
          <div role="menu" className="dd-menu absolute left-0 top-full mt-1 max-w-[calc(100vw-2rem)]" style={{ minWidth: '13rem' }}>
            {allNeighbourhoods &&
              (onAllNeighbourhoods ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    onAllNeighbourhoods();
                  }}
                  className="dd-menu-item w-full text-left"
                  style={{ paddingLeft: '0.75rem' }}
                >
                  All Neighbourhoods Map
                </button>
              ) : (
                <Link
                  role="menuitem"
                  href={`/downtown-definer/${slug}/all`}
                  onClick={() => setOpen(false)}
                  className="dd-menu-item"
                  style={{ paddingLeft: '0.75rem' }}
                >
                  All Neighbourhoods Map
                </Link>
              ))}
            {TOOLS.filter((t) => t.key !== current).map((t) => (
              <Link
                key={t.key}
                role="menuitem"
                href={`${t.path}/${slug}`}
                onClick={() => setOpen(false)}
                className="dd-menu-item"
                // The header's items leave room for a check mark; these have none.
                style={{ paddingLeft: '0.75rem' }}
              >
                {t.label}
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
