'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';

const CLIENT = 'ca-pub-6437776129058819';

// Pages that never show ads.
const NO_ADS = ['/admin', '/plow', '/family-feud/admin'];

// One AdSense unit. The loader script is in app/layout.js.
// `inline` puts it inside a page's own container, between sections, instead
// of in a full-width band of its own like the footer ad.
// `skip` lists more pages where this particular slot stays out.
export default function AdSlot({ slot, format = 'auto', inline = false, skip = [], label = 'Advertisement' }) {
  const pathname = usePathname() || '/';
  if (NO_ADS.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return null;
  if (skip.includes(pathname)) return null;
  // Keyed by path: client-side navigation keeps the layout mounted, and an
  // <ins> AdSense has already filled can't be filled again, so each page gets
  // a fresh one.
  return <AdUnit key={pathname} slot={slot} format={format} inline={inline} label={label} />;
}

function AdUnit({ slot, format, inline, label }) {
  // Horizontal units are about 90px tall; reserve that so the page doesn't jump.
  const minHeight = format === 'horizontal' ? 90 : 100;
  const live = process.env.NODE_ENV === 'production';

  useEffect(() => {
    if (!live) return;
    try {
      (window.adsbygoogle = window.adsbygoogle || []).push({});
    } catch {
      // Blocked by an ad blocker, or the script hasn't loaded. Nothing to do.
    }
  }, [live]);

  return (
    <div className={inline ? 'dd-ad my-8' : 'dd-ad container mx-auto px-4 max-w-6xl py-6'}>
      <p className="text-xs mb-1.5" style={{ color: 'var(--ink-3)' }}>{label}</p>
      {live ? (
        <ins
          className="adsbygoogle"
          style={{ display: 'block', minHeight }}
          data-ad-client={CLIENT}
          data-ad-slot={slot}
          data-ad-format={format}
          data-full-width-responsive="true"
        />
      ) : (
        // Stand-in during development, so the space it takes is visible.
        <div
          className="flex items-center justify-center text-xs"
          style={{ minHeight, border: '1px dashed var(--line)', color: 'var(--ink-3)' }}
        >
          Ad slot {slot}
        </div>
      )}
    </div>
  );
}
