// Smooth scroll-wheel and trackpad zoom for a Leaflet map, in place of
// Leaflet's own scroll zoom.
//
// Leaflet's scroll zoom turns each burst of wheel input into a fixed step,
// animates it for 250 ms, and throws away input that arrives during that
// animation, so a scroll responds once, stalls, then jumps. Here every wheel
// event moves a target zoom, and each frame the map eases a share of the way
// toward it, keeping the point under the pointer fixed (the approach of the
// Leaflet.SmoothWheelZoom plugin). Scrolling and pinching follow the input
// continuously, and the map fires one zoomstart/movestart when the gesture
// begins and one zoomend/moveend once it has settled, so anything that
// redraws on those runs once per gesture.
//
// Create the map with `scrollWheelZoom: false`, then call this once.

// Zoom levels per pixel of wheel movement. A trackpad pinch arrives as wheel
// events with ctrlKey set and much smaller deltas, so it gets a higher rate.
const WHEEL_RATE = 1 / 200;
const PINCH_RATE = 1 / 60;
// Share of the remaining distance to the target zoom covered each frame.
const EASE = 0.25;
// The gesture ends once input has stopped for this long and the zoom has
// reached the target.
const IDLE_MS = 120;
const DONE = 0.002;

function wheelPixels(e) {
  if (e.deltaMode === 1) return e.deltaY * 16; // lines
  if (e.deltaMode === 2) return e.deltaY * 400; // pages
  return e.deltaY;
}

export function enableSmoothWheelZoom(map) {
  const container = map.getContainer();
  let active = false;
  let goal = 0;
  let zoom = 0;
  let anchorLatLng = null; // the ground under the pointer
  let anchorPoint = null; // where the pointer is, in container pixels
  let lastInput = 0;
  let frame = null;

  function step() {
    frame = null;
    const remaining = goal - zoom;
    const settled = Math.abs(remaining) < DONE;
    zoom = settled ? goal : zoom + remaining * EASE;

    // Centre that keeps anchorLatLng under anchorPoint at this zoom.
    const half = map.getSize().divideBy(2);
    const center = map.unproject(
      map.project(anchorLatLng, zoom).subtract(anchorPoint.subtract(half)),
      zoom,
    );
    map._move(center, zoom);

    if (settled && performance.now() - lastInput >= IDLE_MS) {
      active = false;
      map._moveEnd(true);
      return;
    }
    frame = requestAnimationFrame(step);
  }

  function onWheel(e) {
    if (!e.deltaY) return; // sideways scrolling isn't a zoom
    e.preventDefault(); // also stops a pinch from zooming the whole page
    if (map._animatingZoom) return; // a +/- button zoom is finishing

    if (!active) {
      active = true;
      map._stop();
      zoom = map.getZoom();
      goal = zoom;
      map._moveStart(true, false);
    }
    const rate = e.ctrlKey ? PINCH_RATE : WHEEL_RATE;
    goal = Math.min(map.getMaxZoom(), Math.max(map.getMinZoom(), goal - wheelPixels(e) * rate));
    // Re-anchor on the current pointer position, so moving the pointer
    // mid-gesture zooms toward the new spot without a jump.
    anchorPoint = map.mouseEventToContainerPoint(e);
    anchorLatLng = map.containerPointToLatLng(anchorPoint);
    lastInput = performance.now();
    if (!frame) frame = requestAnimationFrame(step);
  }

  container.addEventListener('wheel', onWheel, { passive: false });
  map.once('unload', () => {
    container.removeEventListener('wheel', onWheel);
    if (frame) cancelAnimationFrame(frame);
  });
}
