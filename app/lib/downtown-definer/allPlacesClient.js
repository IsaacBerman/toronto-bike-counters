// Runs the "All neighbourhoods" computation in a web worker so the page never
// blocks on it. Calls onResult(regions) with the areas and the quick
// lattice-sized image (regions.image), then onRefined(url, fine) with the
// image with finer edges and shading, and fine = { width, winner }: which
// neighbourhood each of its pixels shows. Returns a function that cancels it. Without
// worker support it runs on the main thread instead.

import { computeAllPlaces, allPlacesPixels, allPlacesData } from './allPlaces.js';

// Pixels to an image URL, encoded off the main thread by toBlob.
function pixelsToUrl({ width, height, data }) {
  return new Promise((resolve) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0);
    canvas.toBlob((blob) => resolve(blob ? URL.createObjectURL(blob) : canvas.toDataURL('image/png')), 'image/png');
  });
}

export function computeAllPlacesInBackground(places, bbox, { onResult, onRefined }) {
  let cancelled = false;
  let gotResult = false;
  let worker = null;
  let timer = null;
  // Keep each step's order even though the image encoding is async.
  let chain = Promise.resolve();
  const handle = (type, result, pixels) => {
    chain = chain.then(async () => {
      if (cancelled) return;
      if (type === 'result') {
        if (!result) return onResult(null);
        const image = await pixelsToUrl(pixels);
        if (!cancelled) onResult({ ...result, image });
      } else {
        const url = await pixelsToUrl(pixels);
        if (!cancelled) onRefined(url, { width: pixels.width, winner: pixels.winner });
      }
    });
  };

  const onMainThread = () => {
    timer = setTimeout(() => {
      const result = computeAllPlaces(places, bbox);
      if (!result) return handle('result', null);
          handle('result', allPlacesData(result), allPlacesPixels(result, false));
      timer = setTimeout(() => handle('refined', null, allPlacesPixels(result, true)), 0);
    }, 0);
  };

  try {
    worker = new Worker(new URL('./allPlaces.worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      if (e.data.type === 'result') gotResult = true;
      handle(e.data.type, e.data.result, e.data.pixels);
      if (e.data.type === 'refined' || !e.data.result) worker.terminate();
    };
    worker.onerror = () => {
      worker.terminate();
      worker = null;
      // Only redo it if the areas never arrived; a failed refine just
      // leaves the quick image up.
      if (!cancelled && !gotResult) onMainThread();
    };
    worker.postMessage({ places, bbox });
  } catch {
    worker = null;
    onMainThread();
  }

  return () => {
    cancelled = true;
    clearTimeout(timer);
    worker?.terminate();
  };
}
