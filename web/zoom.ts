/*
 * Where something zoomed sits in its box (PinchZoom.tsx): it is drawn at the size that fits it whole in the box, and
 * moved and scaled from its top left corner. `scale` 1 is fitted, centered; `x` and `y` are where its top left corner
 * is in the box, in pixels. From metamax's photo zoom (client/src/features/phone/photoZoom.ts).
 */

export interface View {
  scale: number;
  x: number;
  y: number;
}
export interface Size {
  width: number;
  height: number;
}
export interface Spot {
  x: number;
  y: number;
}

/** The farthest it zooms, from fitted. */
export const MOST = 5;
/** Where a double tap zooms to, from fitted. */
export const DOUBLE_TAP = 2.5;
/** How far a pinch may go past the limits while the fingers are down; it springs back on release. */
const STRETCH = 1.3;

/** The size at which `natural` fits whole in the box: the box's own while the natural size is not known yet. */
export function fitted(natural: Size, box: Size): Size {
  if (!(natural.width > 0 && natural.height > 0)) return { width: box.width, height: box.height };
  const k = Math.min(box.width / natural.width, box.height / natural.height);
  return { width: natural.width * k, height: natural.height * k };
}

/** Fitted and centered: where everything starts. */
export const rest = (content: Size, box: Size): View => ({ scale: 1, x: (box.width - content.width) / 2, y: (box.height - content.height) / 2 });

/** Whether a view is zoomed in from fitted, past what rounding leaves. */
export const isZoomed = (v: View) => v.scale > 1.001;

/** Scaled by `factor` with `at` kept where it is on screen. */
export const zoomAround = (v: View, factor: number, at: Spot): View => ({
  scale: v.scale * factor,
  x: at.x - (at.x - v.x) * factor,
  y: at.y - (at.y - v.y) * factor,
});

/** Within what a pinch may reach while the fingers are down. */
export const stretched = (scale: number) => Math.min(MOST * STRETCH, Math.max(1 / STRETCH, scale));

/** Along one side: centered while the content is narrower than the box, else its edges kept outside the box's. */
const along = (at: number, length: number, room: number) => (length <= room ? (room - length) / 2 : Math.min(0, Math.max(room - length, at)));

/** The view with the content kept in the box: no gap at an edge it is wide enough to cover. */
export const clamp = (v: View, content: Size, box: Size): View => ({
  scale: v.scale,
  x: along(v.x, content.width * v.scale, box.width),
  y: along(v.y, content.height * v.scale, box.height),
});

/** Where a release comes to rest: the scale back within fitted and the most, about `at`, then kept in the box. */
export function settle(v: View, at: Spot, content: Size, box: Size): View {
  const scale = Math.min(MOST, Math.max(1, v.scale));
  return scale <= 1 ? rest(content, box) : clamp(zoomAround(v, scale / v.scale, at), content, box);
}

/** A double tap: in to DOUBLE_TAP about where it landed, or from any zoom back to fitted. */
export function doubleTap(v: View, at: Spot, content: Size, box: Size): View {
  if (isZoomed(v)) return rest(content, box);
  return clamp(zoomAround(v, DOUBLE_TAP / v.scale, at), content, box);
}

/**
 * The view once the content or its box has a new size, as when a phone turns or a shared window is resized: as far
 * zoomed in as before, with the same part of the content in the middle of the box.
 */
export function refit(v: View, was: { content: Size; box: Size }, content: Size, box: Size): View {
  if (!isZoomed(v) || !was.content.width || !was.content.height) return rest(content, box);
  const across = (was.box.width / 2 - v.x) / was.content.width;
  const down = (was.box.height / 2 - v.y) / was.content.height;
  return clamp({ scale: v.scale, x: box.width / 2 - across * content.width, y: box.height / 2 - down * content.height }, content, box);
}

/**
 * How far a drag carries on past its release, in milliseconds of its speed there: PhotoSwipe's 0.995 a millisecond
 * decay, summed (src/js/gestures/drag-handler.js).
 */
export const GLIDE_MS = 200;

/** Where a drag let go at `speed` (pixels a millisecond) glides to, kept in the box. */
export const glide = (v: View, speed: Spot, content: Size, box: Size): View =>
  clamp({ scale: v.scale, x: v.x + speed.x * GLIDE_MS, y: v.y + speed.y * GLIDE_MS }, content, box);

/** Two touches' distance apart and the point between them. */
export function pair(a: Spot, b: Spot): { distance: number; middle: Spot } {
  return { distance: Math.hypot(a.x - b.x, a.y - b.y), middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
}

/** A wheel event's distance in pixels: Firefox counts a mouse's in lines, and a setting of Windows' in pages. */
export const wheelPixels = (delta: number, deltaMode: number) => delta * (deltaMode === 1 ? 20 : deltaMode === 2 ? 400 : 1);

/**
 * How far one wheel event with Control zooms: a trackpad pinch, as Chrome and Safari send one, or Control with a mouse
 * wheel. Chrome sends a pinch step as `deltaY = 100 · ln(1 / scale)`, so `exp(-deltaY / 100)` is the pinch's own scale.
 * A mouse notch (about 100 pixels) or a line-mode delta is held to 50 pixels a step, about 1.6 times, as PhotoSwipe and
 * panzoom hold theirs, so one notch never leaps.
 */
export const wheelFactor = (deltaY: number, deltaMode: number) => Math.exp(-Math.max(-50, Math.min(50, wheelPixels(deltaY, deltaMode))) / 100);
