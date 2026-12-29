// Works out the "All neighbourhoods" map off the main thread (see
// allPlacesClient.js): first the areas and the lattice-sized image, then the
// refined image with finer edges and shading.
import { computeAllPlaces, allPlacesPixels, allPlacesData } from './allPlaces.js';

self.onmessage = (e) => {
  const { places, bbox } = e.data;
  const result = computeAllPlaces(places, bbox);
  if (!result) {
    self.postMessage({ type: 'result', result: null });
    return;
  }
  const coarse = allPlacesPixels(result, false);
  self.postMessage({ type: 'result', result: allPlacesData(result), pixels: coarse }, [coarse.data.buffer]);
  const fine = allPlacesPixels(result, true);
  self.postMessage({ type: 'refined', pixels: fine }, [fine.data.buffer, fine.winner.buffer]);
};
