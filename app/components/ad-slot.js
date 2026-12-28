'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { usePathname } from 'next/navigation';

const CLIENT = 'ca-pub-6437776129058819';

// Pages that never show ads.
const NO_ADS = ['/admin', '/plow', '/family-feud/admin'];

// Pages that aren't known up front, like the 404 page, render <NoAds /> to
// keep every ad off while they're shown. AdSense doesn't allow ads on error
// pages.
let suppressed = 0;
const listeners = new Set();
function setSuppressed(delta) {
  suppressed += delta;
  listeners.forEach((l) => l());
}
function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function useSuppressed() {
  return useSyncExternalStore(subscribe, () => suppressed > 0, () => false);
}
export function NoAds() {
  useEffect(() => {
    setSuppressed(1);
    return () => setSuppressed(-1);
  }, []);
  return null;
}

// One AdSense unit. The loader script is in app/layout.js.
// `inline` puts it inside a page's own container, between sections, instead
// of in a full-width band of its own like the footer ad.
// `skip` lists more pages where this particular slot stays out, and
// `skipOnPhone` pages where it stays out on phones only.
// `phoneOnly` shows it on phones only. Phone vs. desktop is known only after
// mount, so those slots render nothing until then.
const PHONE_QUERY = '(max-width: 639px)';

function useIsPhone() {
  const [isPhone, setIsPhone] = useState(null);
  useEffect(() => {
    setIsPhone(window.matchMedia(PHONE_QUERY).matches);
  }, []);
  return isPhone;
}

export default function AdSlot({ slot, format = 'auto', inline = false, skip = [], skipOnPhone = [], phoneOnly = false, label = 'Advertisement' }) {
  const pathname = usePathname() || '/';
  const isPhone = useIsPhone();
  const noAds = useSuppressed();
  if (noAds) return null;
  if (NO_ADS.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return null;
  if (skip.includes(pathname)) return null;
  if (phoneOnly || skipOnPhone.includes(pathname)) {
    if (isPhone === null) return null;
    if (phoneOnly && !isPhone) return null;
    if (!phoneOnly && isPhone) return null;
  }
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
    // A <NoAds /> page mounted in the same render: its effect has already
    // run, and this unit is about to be removed, so don't fill it.
    if (!live || suppressed > 0) return;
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
