'use client';

import { useEffect, useState } from 'react';

// Phones in portrait (narrow) or landscape (short, touch). Bar charts with
// many bars leave each bar only a few pixels wide there, so they give back
// the side margins and most of the gaps between bars when this is true.
const COMPACT_QUERY = '(max-width: 767px), (max-height: 500px) and (pointer: coarse)';

export default function useCompactChart() {
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(COMPACT_QUERY);
    const update = () => setCompact(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return compact;
}
