export const ZOOM_MIN = 1;
export const ZOOM_MAX = 8;
export const ZOOM_STEP = 1.4;

/** `x` and `y` move the picture from the middle of its box, in screen pixels. */
export interface ZoomView {
  scale: number;
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export const FITTED: ZoomView = { scale: 1, x: 0, y: 0 };

/** Keeps a picture from being dragged past its own edges; one smaller than the box stays in the middle. */
export function clampView(view: ZoomView, picture: Size, box: Size): ZoomView {
  const scale = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, view.scale));
  if (scale === ZOOM_MIN) return FITTED;
  const limit = (value: number, size: number, within: number) => {
    const most = Math.max(0, (size * scale - within) / 2);
    return Math.min(most, Math.max(-most, value));
  };
  return { scale, x: limit(view.x, picture.width, box.width), y: limit(view.y, picture.height, box.height) };
}

/** Zooms so that the spot under `at` (measured from the middle of the box) stays under it. */
export function zoomAt(view: ZoomView, scale: number, at: { x: number; y: number }, picture: Size, box: Size): ZoomView {
  const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, scale));
  const ratio = next / view.scale;
  return clampView({ scale: next, x: at.x - (at.x - view.x) * ratio, y: at.y - (at.y - view.y) * ratio }, picture, box);
}
