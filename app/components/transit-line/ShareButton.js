'use client';

import { useEffect, useRef, useState } from 'react';
import { renderShareCard, canvasToFile } from '../../lib/transit-line/canvasRender';
import { XIcon, BlueskyIcon, FacebookIcon } from '../downtown-definer/ShareButton';

const BASE_URL = 'https://www.observingthecity.ca/next-subway-line';

export default function ShareButton({ cityName, lineWord = 'subway', titleWord = 'Subway', citySlug, boundary, bbox, yourLine, lines, heatLabel, lineCount }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const filesRef = useRef(null);

  // The image follows the filter on screen, so a new filter means a new image.
  useEffect(() => {
    filesRef.current = null;
  }, [lines, heatLabel, yourLine, lineWord, titleWord]);

  const shareUrl = citySlug ? `${BASE_URL}/${citySlug}` : BASE_URL;
  const text = `Where should ${cityName}'s next ${lineWord} line go? I drew mine. See everyone's:`;
  const links = {
    x: `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(shareUrl)}`,
    bluesky: `https://bsky.app/intent/compose?text=${encodeURIComponent(`${text} ${shareUrl}`)}`,
    facebook: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl)}`,
  };

  async function buildFiles() {
    if (filesRef.current) return filesRef.current;
    const canvas = await renderShareCard({ cityName, titleWord, boundary, bbox, yourLine, lines, heatLabel, lineCount });
    const file = await canvasToFile(canvas, `${cityName}-next-${lineWord.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-line.png`);
    filesRef.current = [file];
    return filesRef.current;
  }

  async function withImages(action) {
    setBusy(true);
    setError(null);
    try {
      await action(await buildFiles());
    } catch (err) {
      console.error('Transit line share:', err);
      setError(`Could not generate the image: ${err?.message || err}`);
    } finally {
      setBusy(false);
    }
  }

  function handleDownload() {
    return withImages(async (files) => {
      files.forEach((file) => {
        const url = URL.createObjectURL(file);
        const a = document.createElement('a');
        a.href = url;
        a.download = file.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
      });
    });
  }

  function handleNativeShare() {
    return withImages(async (files) => {
      if (navigator.canShare?.({ files })) {
        try {
          await navigator.share({ files, title: `The next ${lineWord} line for ${cityName}`, text });
        } catch (err) {
          if (err?.name !== 'AbortError') throw err;
        }
      } else {
        await handleDownload();
      }
    });
  }

  const canNativeShare = typeof navigator !== 'undefined' && !!navigator.canShare;

  return (
    <div className="pt-4" style={{ borderTop: '1px solid var(--line)' }}>
      <p className="dd-kicker mb-3" style={{ color: 'var(--ink-2)' }}>
        Share your line
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <a href={links.x} target="_blank" rel="noopener noreferrer" className="dd-btn dd-btn-primary">
          <XIcon /> Post
        </a>
        <a href={links.bluesky} target="_blank" rel="noopener noreferrer" className="dd-btn dd-btn-ghost">
          <BlueskyIcon /> Bluesky
        </a>
        <a href={links.facebook} target="_blank" rel="noopener noreferrer" className="dd-btn dd-btn-ghost">
          <FacebookIcon /> Facebook
        </a>

        <span className="mx-1 hidden sm:inline" style={{ color: 'var(--line)' }}>
          |
        </span>

        {canNativeShare ? (
          <button onClick={handleNativeShare} disabled={busy} className="dd-btn dd-btn-accent">
            {busy ? 'Preparing…' : '↗ Share image'}
          </button>
        ) : (
          <button onClick={handleDownload} disabled={busy} className="dd-btn dd-btn-accent">
            {busy ? 'Preparing…' : '↓ Download image'}
          </button>
        )}
        {canNativeShare && (
          <button onClick={handleDownload} disabled={busy} className="dd-btn dd-btn-ghost">
            ↓ Download
          </button>
        )}
      </div>
      <p className="text-xs mt-3 leading-relaxed" style={{ color: 'var(--ink-3)' }}>
        Posting opens a pre-filled message linking back here. To include the picture, attach the downloaded image
        (or use &ldquo;Share image&rdquo; on mobile).
      </p>
      {error && <p className="text-sm mt-2" style={{ color: 'var(--accent)' }}>{error}</p>}
    </div>
  );
}
