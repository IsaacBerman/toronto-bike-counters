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
  const live = process.env.NODE_ENV === 'production';
  // In development, NEXT_PUBLIC_AD_PLACEHOLDERS=1 shows where each slot sits.
  // Otherwise local pages look like an ad-blocked visitor's: nothing there.
  const placeholder = !live && process.env.NEXT_PUBLIC_AD_PLACEHOLDERS === '1';

  useEffect(() => {
    if (!live) return;
    try {
      (window.adsbygoogle = window.adsbygoogle || []).push({});
    } catch {
      // Blocked by an ad blocker, or the script hasn't loaded. Nothing to do.
    }
  }, [live]);

  if (!live && !placeholder) return null;
  // The block takes no space and shows no label until AdSense fills it (see
  // .dd-ad in globals.css), so a blocked or empty slot leaves no gap.
  return (
    <div className={`dd-ad ${inline ? 'dd-ad-inline' : 'dd-ad-band container mx-auto px-4 max-w-6xl'} ${placeholder ? 'dd-ad-placeholder' : ''}`}>
      <p className="dd-ad-label text-xs mb-1.5" style={{ color: 'var(--ink-3)' }}>{label}</p>
      {live ? (
        <ins
          className="adsbygoogle"
          style={{ display: 'block' }}
          data-ad-client={CLIENT}
          data-ad-slot={slot}
          data-ad-format={format}
          data-full-width-responsive="true"
        />
      ) : (
        <div
          className="flex items-center justify-center text-xs"
          style={{ minHeight: format === 'horizontal' ? 90 : 100, border: '1px dashed var(--line)', color: 'var(--ink-3)' }}
        >
          Ad slot {slot}
        </div>
      )}
    </div>
  );
}
