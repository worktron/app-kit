import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { Box } from '@mui/material';
import {
  clamp,
  doubleTap,
  fitted,
  glide,
  isZoomed,
  pair,
  refit,
  rest,
  settle,
  stretched,
  wheelFactor,
  wheelPixels,
  zoomAround,
  type Size,
  type Spot,
  type View,
} from './zoom';

/*
 * One thing on a page that zooms by itself, as a photo does in Photos: a picture, a playing video, a drawing. Moved here
 * from metamax's photo zoom (client/src/features/phone/ZoomPhoto.tsx), which took an <img> alone.
 *
 * Fitted whole to its box, two fingers pinch it about the point between them, one finger moves it while zoomed and it
 * glides on a little when let go, and a double tap zooms in on where it landed or back out to fitted. Only the content
 * moves: its box lets the browser scroll the page by a finger at fitted and nothing once zoomed, and never zoom it.
 *
 * On a computer a trackpad's pinch zooms about the pointer, two fingers or a mouse's drag move it while zoomed, and a
 * double click zooms in and out. Chrome and Firefox send a pinch as wheel events with Control held. Safari, and the web
 * view of a Mac app's window, send `gesture*` events of their own and may send the Control wheels too, so those are not
 * counted while one of its pinches is under way. iOS sends the same `gesture*` events beside a finger pinch's touches, so
 * they are not counted while a finger is down: there the touches are the pinch. Every one of them is prevented, so the
 * page and the window never zoom; a plain scroll at fitted is left to the page.
 *
 * The content is React's alone to mount: where it sits is written straight to one element around it, never drawn by
 * React, so a zoom, a new size or a new box renders nothing and a playing video plays on.
 */

/** A pinch as Safari sends it, which TypeScript's DOM types leave out: how far from where it began, and the pointer. */
type SafariPinch = Event & { scale: number; clientX: number; clientY: number };

/** A double click this soon after a touch is the browser's echo of a double tap, already zoomed by it. */
const TOUCH_ECHO_MS = 1000;
/** Two taps this close in time and place are a double tap (PhotoSwipe's 300ms and 25px, src/js/gestures/gestures.js). */
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_PX = 30;
/** A touch that moves less than this is a tap. */
const TAP_PX = 10;
/** A finger held down this long is holding, not tapping. */
const HOLD_MS = 500;
/** A mouse held down that moves less than this is a click. */
const CLICK_PX = 3;
/** How long a release's settle or glide takes. */
const SETTLE_MS = 350;
/** The speed at release is read over the drag's last moments. */
const SPEED_WINDOW_MS = 100;

const NOTHING: Size = { width: 0, height: 0 };

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/** Where the content is drawn now, mid-motion included, so a touch catches it there. */
const shown = (content: HTMLElement): View => {
  const m = new DOMMatrix(getComputedStyle(content).transform);
  return { scale: m.a, x: m.e, y: m.f };
};

/**
 * Gives `box` and the `content` in it the zoom. `measure` fits the content to the box again, at either one's new size,
 * keeping the zoom; `stop` takes the zoom off.
 */
function attachZoom(el: HTMLElement, content: HTMLElement, natural: () => Size, onTap: () => void): { measure: () => void; stop: () => void } {
  let box = NOTHING;
  let size = NOTHING;
  let view: View = { scale: 1, x: 0, y: 0 };

  let pinch: { distance: number; middle: Spot; from: View; now: { distance: number; middle: Spot } } | null = null;
  /**
   * Where it settles about once the last finger lifts: after a pinch let go by one finger while the other stays, or a
   * touch that caught it on its way back within its limits.
   */
  let unsettled: Spot | null = null;
  /** One finger, or a mouse with its button down, moving the content. */
  let pan: { last: Spot; samples: { p: Spot; t: number }[] } | null = null;
  let down: { p: Spot; t: number; moved: boolean } | null = null;
  let lastTap: { p: Spot; t: number } | null = null;
  /** The last tap, until it is known not to be the first half of a double tap. */
  let tapWaits: ReturnType<typeof setTimeout> | null = null;
  /** Fingers down now, and when the last came down: Safari's pinch events and a double click stand aside for them. */
  let touching = 0;
  let touchedAt = -Infinity;
  /** A pinch of Safari's under way: where it began, about the pointer then, and its scale so far. */
  let safariPinch: { from: View; at: Spot; began: number; scale: number } | null = null;
  let mouseDown: Spot | null = null;
  let still: ReturnType<typeof setTimeout> | undefined;

  const draw = (v: View, ms = 0) => {
    view = v;
    content.style.transition = ms && !reducedMotion() ? `transform ${ms}ms cubic-bezier(0.2, 0.8, 0.3, 1)` : 'none';
    content.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.scale})`;
    // A layer of its own only while it moves: kept at rest, the browser could go on enlarging what it drew at fitted,
    // leaving text and lines it draws itself, as in an SVG drawing, soft while zoomed.
    content.style.willChange = 'transform';
    clearTimeout(still);
    still = setTimeout(() => (content.style.willChange = 'auto'), SETTLE_MS * 2);
    el.toggleAttribute('data-zoomed', isZoomed(v));
    el.style.touchAction = isZoomed(v) ? 'none' : 'pan-x pan-y';
    el.style.cursor = mouseDown && pan ? 'grabbing' : isZoomed(v) ? 'grab' : 'zoom-in';
  };

  const measure = () => {
    const room = { width: el.clientWidth, height: el.clientHeight };
    // Not on the page just now, as in a hidden panel: it comes back as it was.
    if (!room.width || !room.height) return;
    const fits = fitted(natural(), room);
    if (room.width === box.width && room.height === box.height && fits.width === size.width && fits.height === size.height) return;
    const next = refit(view, { content: size, box }, fits, room);
    box = room;
    size = fits;
    content.style.width = `${fits.width}px`;
    content.style.height = `${fits.height}px`;
    draw(next);
    // A pinch under way goes on from here.
    if (pinch) pinch = { ...pinch.now, from: view, now: pinch.now };
    if (safariPinch) safariPinch = { ...safariPinch, from: view, began: safariPinch.scale };
  };

  /** Where a touch or the pointer is in the box. */
  const spot = (e: { clientX: number; clientY: number }): Spot => {
    const r = el.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  /** The fingers that came down on the box: one on a button elsewhere on the page is no half of a pinch. */
  const fingers = (e: TouchEvent): Spot[] => Array.from(e.touches).filter((t) => el.contains(t.target as Node)).map(spot);

  const startPinch = (a: Spot, b: Spot) => {
    const now = pair(a, b);
    pinch = { ...now, from: view, now };
    pan = null;
    down = null;
    unsettled = null;
  };
  const startPan = (p: Spot, t: number) => {
    pan = { last: p, samples: [{ p, t }] };
  };
  const movePan = (p: Spot, t: number) => {
    if (!pan) return;
    const moved = { scale: view.scale, x: view.x + p.x - pan.last.x, y: view.y + p.y - pan.last.y };
    // After a pinch it follows the finger from wherever the pinch left it, and settles on release.
    draw(unsettled ? moved : clamp(moved, size, box));
    pan.last = p;
    pan.samples.push({ p, t });
    while (pan.samples.length > 2 && t - pan.samples[0]!.t > SPEED_WINDOW_MS) pan.samples.shift();
  };
  const endPan = (t: number) => {
    if (!pan) return;
    const first = pan.samples[0]!;
    const last = pan.samples[pan.samples.length - 1]!;
    pan = null;
    const ms = last.t - first.t;
    if (t - last.t < SPEED_WINDOW_MS && ms > 0) draw(glide(view, { x: (last.p.x - first.p.x) / ms, y: (last.p.y - first.p.y) / ms }, size, box), SETTLE_MS);
  };

  /** Whether the view is one a release could leave: its scale within the limits and no gap at an edge. */
  const atRest = () => {
    const r = settle(view, { x: 0, y: 0 }, size, box);
    return Math.abs(r.scale - view.scale) < 0.001 && Math.hypot(r.x - view.x, r.y - view.y) < 0.5;
  };

  const secondOf = (tap: { p: Spot; t: number }) =>
    !!lastTap && tap.t - lastTap.t < DOUBLE_TAP_MS && Math.hypot(tap.p.x - lastTap.p.x, tap.p.y - lastTap.p.y) < DOUBLE_TAP_PX;
  /** The waiting tap was a single one after all. */
  const tapWasSingle = () => {
    if (tapWaits === null) return;
    clearTimeout(tapWaits);
    tapWaits = null;
    onTap();
  };

  const onStart = (e: TouchEvent) => {
    const on = fingers(e);
    touching = on.length;
    touchedAt = e.timeStamp;
    // Caught mid-glide or mid-settle: it stops under the finger.
    draw(shown(content));
    if (on.length >= 2) {
      tapWasSingle();
      lastTap = null;
      startPinch(on[0]!, on[1]!);
      e.preventDefault();
      return;
    }
    const p = on[0];
    if (!p) return;
    down = { p, t: e.timeStamp, moved: false };
    if (!atRest()) unsettled = p;
    // The waiting tap's other half may be this touch, which says so as it lifts.
    if (!secondOf(down)) tapWasSingle();
    else if (tapWaits !== null) clearTimeout(tapWaits);
    if (isZoomed(view)) startPan(p, e.timeStamp);
  };

  const onMove = (e: TouchEvent) => {
    const on = fingers(e);
    if (pinch && on.length >= 2) {
      e.preventDefault();
      const now = pair(on[0]!, on[1]!);
      const scale = stretched(pinch.from.scale * (now.distance / Math.max(1, pinch.distance)));
      const v = zoomAround(pinch.from, scale / pinch.from.scale, pinch.middle);
      pinch.now = now;
      draw({ scale: v.scale, x: v.x + now.middle.x - pinch.middle.x, y: v.y + now.middle.y - pinch.middle.y });
      return;
    }
    const p = on[0];
    if (!p) return;
    if (down && !down.moved && Math.hypot(p.x - down.p.x, p.y - down.p.y) > TAP_PX) {
      down.moved = true;
      tapWasSingle();
    }
    if (!pan) return;
    e.preventDefault();
    movePan(p, e.timeStamp);
  };

  const onEnd = (e: TouchEvent) => {
    const on = fingers(e);
    touching = on.length;
    if (pinch) {
      // One of three lifted: the two left go on pinching from here.
      if (on.length >= 2) {
        startPinch(on[0]!, on[1]!);
        return;
      }
      const { middle } = pinch.now;
      pinch = null;
      // One finger still down: it moves the content on from where the pinch left it, and the settle waits for it to
      // lift, so the content never jumps under the finger.
      if (on.length === 1) {
        unsettled = middle;
        if (isZoomed(view)) startPan(on[0]!, e.timeStamp);
        return;
      }
      draw(settle(view, middle, size, box), SETTLE_MS);
      return;
    }
    if (on.length) return;
    if (unsettled) {
      const about = unsettled;
      unsettled = null;
      pan = null;
      draw(settle(view, about, size, box), SETTLE_MS);
    } else endPan(e.timeStamp);
    const tap = down && !down.moved && e.timeStamp - down.t < HOLD_MS ? down : null;
    down = null;
    if (!tap) {
      tapWasSingle();
      lastTap = null;
      return;
    }
    if (secondOf(tap)) {
      if (tapWaits !== null) clearTimeout(tapWaits);
      tapWaits = null;
      lastTap = null;
      e.preventDefault();
      draw(doubleTap(view, tap.p, size, box), SETTLE_MS);
      return;
    }
    lastTap = tap;
    tapWaits = setTimeout(tapWasSingle, Math.max(0, DOUBLE_TAP_MS - (e.timeStamp - tap.t)));
  };

  const onCancel = () => {
    tapWasSingle();
    touching = 0;
    pinch = null;
    unsettled = null;
    pan = null;
    down = null;
    lastTap = null;
    draw(settle(view, { x: box.width / 2, y: box.height / 2 }, size, box), SETTLE_MS);
  };

  const onWheel = (e: WheelEvent) => {
    if (e.ctrlKey) {
      e.preventDefault();
      // The same pinch, sent again as a Control wheel: Safari's own events are already zooming it.
      if (safariPinch) return;
      const at = spot(e);
      draw(settle(zoomAround(view, wheelFactor(e.deltaY, e.deltaMode), at), at, size, box));
      return;
    }
    // At fitted there is nothing to move: the scroll is the page's.
    if (!isZoomed(view)) return;
    e.preventDefault();
    draw(clamp({ scale: view.scale, x: view.x - wheelPixels(e.deltaX, e.deltaMode), y: view.y - wheelPixels(e.deltaY, e.deltaMode) }, size, box));
  };

  const onPinchStart = (e: Event) => {
    e.preventDefault();
    if (touching) return;
    draw(shown(content));
    const { scale } = e as SafariPinch;
    safariPinch = { from: view, at: spot(e as SafariPinch), began: scale, scale };
  };
  const onPinchChange = (e: Event) => {
    e.preventDefault();
    if (touching || !safariPinch) return;
    safariPinch.scale = (e as SafariPinch).scale;
    const { from, at, began, scale } = safariPinch;
    draw(zoomAround(from, stretched(from.scale * (scale / began)) / from.scale, at));
  };
  const onPinchEnd = (e: Event) => {
    e.preventDefault();
    if (!safariPinch) return;
    const { at } = safariPinch;
    safariPinch = null;
    draw(settle(view, at, size, box), SETTLE_MS);
  };

  const onMouseMove = (e: MouseEvent) => {
    if (!mouseDown) return;
    // Let go where the page could not hear it.
    if (!(e.buttons & 1)) {
      onMouseUp(e);
      return;
    }
    const p = spot(e);
    if (!pan) {
      if (Math.hypot(p.x - mouseDown.x, p.y - mouseDown.y) < CLICK_PX) return;
      // Caught mid-glide where it is; a zoom under way is taken as done instead, since part of one is no place to stop.
      const now = shown(content);
      if (Math.abs(now.scale - view.scale) < 0.001) draw(now);
      if (!isZoomed(view)) return;
      startPan(mouseDown, e.timeStamp);
    }
    movePan(p, e.timeStamp);
  };
  const onMouseUp = (e: MouseEvent) => {
    window.removeEventListener('mousemove', onMouseMove);
    window.removeEventListener('mouseup', onMouseUp);
    mouseDown = null;
    if (!pan) return;
    draw(view);
    endPan(e.timeStamp);
  };
  // Nothing is taken until the mouse moves, so a click stays a click and the two of a double click never stop a motion.
  const onMouseDown = (e: MouseEvent) => {
    if (e.button !== 0 || e.ctrlKey || touching || !isZoomed(view)) return;
    mouseDown = spot(e);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };
  /** The browser's own drag of a picture, which would take the mouse from this one. */
  const onDragStart = (e: Event) => e.preventDefault();

  const onDoubleClick = (e: MouseEvent) => {
    if (e.timeStamp - touchedAt < TOUCH_ECHO_MS) return;
    draw(doubleTap(view, spot(e), size, box), SETTLE_MS);
  };

  const listeners: [string, (e: never) => void][] = [
    ['wheel', onWheel],
    ['gesturestart', onPinchStart],
    ['gesturechange', onPinchChange],
    ['gestureend', onPinchEnd],
    ['mousedown', onMouseDown],
    ['dragstart', onDragStart],
    ['dblclick', onDoubleClick],
    ['touchstart', onStart],
    ['touchmove', onMove],
    ['touchend', onEnd],
    ['touchcancel', onCancel],
  ];
  for (const [name, listener] of listeners) el.addEventListener(name, listener as EventListener, { passive: false });
  draw(rest(size, box));
  measure();
  // The box's own size, however it changes: a phone turned, a window resized, a side bar opened.
  const watch = new ResizeObserver(measure);
  watch.observe(el);

  return {
    measure,
    stop: () => {
      watch.disconnect();
      clearTimeout(still);
      if (tapWaits !== null) clearTimeout(tapWaits);
      for (const [name, listener] of listeners) el.removeEventListener(name, listener as EventListener);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    },
  };
}

export interface PinchZoomProps {
  /** What zooms: one element, such as an `<img>` or a `<video>`. It is sized to fill what it is given, whole. */
  children: ReactNode;
  /**
   * The content's own size, such as a picture's `naturalWidth` and `naturalHeight` or a video's `videoWidth` and
   * `videoHeight`: 0 until it is known, when the content is given the whole box. It may change at any time, and the
   * zoom and the part in the middle stay.
   */
  width: number;
  height: number;
  /**
   * A single tap by a finger: no drag, no pinch, no press and hold, and not the first half of a double tap, so it comes 300 milliseconds
   * after the finger came down. A mouse's click is not one.
   */
  onTap?: () => void;
}

/**
 * Something on a page that zooms by itself: a pinch, a double tap or double click, and a drag while zoomed, with
 * fingers, a trackpad or a mouse. It fills its parent, which needs a size, and carries `data-zoomed` while zoomed in.
 */
export function PinchZoom({ children, width, height, onTap }: PinchZoomProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const zoom = useRef<{ measure: () => void; stop: () => void } | null>(null);
  const latest = useRef({ width, height, onTap });
  latest.current = { width, height, onTap };

  useLayoutEffect(() => {
    zoom.current = attachZoom(boxRef.current!, contentRef.current!, () => latest.current, () => latest.current.onTap?.());
    return () => zoom.current?.stop();
  }, []);
  useLayoutEffect(() => zoom.current?.measure(), [width, height]);

  return (
    <Box
      ref={boxRef}
      data-pinch-zoom=""
      sx={{
        position: 'relative',
        width: '100%',
        height: '100%',
        overflow: 'hidden',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        WebkitTouchCallout: 'none',
      }}
    >
      <Box
        ref={contentRef}
        sx={{
          position: 'absolute',
          left: 0,
          top: 0,
          transformOrigin: '0 0',
          // Whole within its place even before its size is known, or while a new one is on its way.
          '& > *': { display: 'block', width: '100%', height: '100%', maxWidth: 'none', maxHeight: 'none', objectFit: 'contain' },
        }}
      >
        {children}
      </Box>
    </Box>
  );
}
