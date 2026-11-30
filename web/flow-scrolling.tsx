import { useEffect, useRef, useSyncExternalStore } from 'react';
import { Box, type SxProps, type Theme } from '@mui/material';
// Only names React Flow 12 and 13 both export: 13 renamed the store hooks (useStore, useStoreApi) an add-on would
// usually reach for, and four of the apps that draw with React Flow are on 12 (test/flow-scrolling.test.ts holds it).
import { useReactFlow } from '@xyflow/react';
import { local, read, write } from './storage';

/*
 * How a React Flow drawing takes the wheel, a trackpad's two fingers and a pinch, chosen once per app in each browser.
 *
 * Trackpad: two fingers move the drawing at the fingers' speed (React Flow's own panOnScrollSpeed is 0.5, half of it),
 * a pinch zooms, and Cmd with the wheel zooms. Mouse: the wheel zooms, and a pinch zooms. A drag moves the drawing in
 * both. It is a choice rather than a guess from the events, since a Magic Mouse or a smooth-scrolling mouse reaches a
 * Mac's browser as a trackpad does.
 *
 * Chrome and Firefox report a trackpad pinch as a wheel event with ctrlKey, which React Flow zooms on. Safari, and the
 * web view a Mac app's window runs in, report it as Safari's own gesture events (gesturestart, gesturechange,
 * gestureend), which React Flow ignores, so the switch zooms on those itself. Whether current Safari also sends the
 * pinch as Control wheels is reported both ways (WebKit bug 230545), so while a Safari pinch is under way the drawing
 * takes no Control wheel, and each pinch zooms once. A touch screen gets none of this: iPhone Safari sends a pinch as
 * touches, which React Flow handles, and as gesture events too, which would zoom it twice. metamax's photo zoom
 * (client/src/features/phone/ZoomPhoto.tsx) handles Safari's pinch the same way.
 */

export type FlowScrollMode = 'trackpad' | 'mouse';

/** Where this browser keeps the choice, for every drawing in the app. */
export const FLOW_SCROLL_KEY = 'app-kit:flow-scrolling';

/** The choice before anyone makes one. */
export const FLOW_SCROLL_START: FlowScrollMode = 'trackpad';

type Listener = () => void;
const listeners = new Set<Listener>();

/** A choice this page could not store, as where a browser blocks storage: it holds until the page is left. */
let unstored: FlowScrollMode | null = null;

/** The choice: one this page could not store, else the stored one, else the start. */
export function flowScrollMode(): FlowScrollMode {
  if (unstored) return unstored;
  return read(local, FLOW_SCROLL_KEY) === 'mouse' ? 'mouse' : FLOW_SCROLL_START;
}

/**
 * Stores the choice and tells every drawing on this page. Other tabs hear it from the browser's storage event, which
 * never fires in the page that wrote the value.
 */
export function chooseFlowScrollMode(mode: FlowScrollMode): void {
  write(local, FLOW_SCROLL_KEY, mode);
  unstored = read(local, FLOW_SCROLL_KEY) === mode ? null : mode;
  for (const listener of listeners) listener();
}

function onOtherTab(event: StorageEvent) {
  if (event.key !== FLOW_SCROLL_KEY && event.key !== null) return;
  // Another tab could store it, so this page's storage works: the stored choice is the one.
  unstored = null;
  for (const listener of listeners) listener();
}

function subscribe(listener: Listener): () => void {
  if (listeners.size === 0) window.addEventListener('storage', onOtherTab);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener('storage', onOtherTab);
  };
}

/** What a drawing passes React Flow for the choice: spread onto `<ReactFlow>`. */
export type FlowScrollProps = {
  panOnScroll: boolean;
  panOnScrollSpeed: number;
  zoomOnScroll: boolean;
  zoomOnPinch: boolean;
  zoomActivationKeyCode: string;
  minZoom: number;
  maxZoom: number;
};

/** The drawing's smallest and largest zoom, which the switch holds a Safari pinch to and React Flow everything else. */
export type FlowZoomLimits = { minZoom: number; maxZoom: number };

export type FlowScrolling = {
  mode: FlowScrollMode;
  choose: (mode: FlowScrollMode) => void;
  /** Spread onto `<ReactFlow>`, in place of the drawing's own scroll, pinch and zoom limit props. */
  props: FlowScrollProps;
};

/** React Flow's props for a choice, at the drawing's zoom limits. */
export function flowScrollProps(mode: FlowScrollMode, limits: FlowZoomLimits): FlowScrollProps {
  return {
    panOnScroll: mode === 'trackpad',
    panOnScrollSpeed: 1,
    zoomOnScroll: mode === 'mouse',
    zoomOnPinch: true,
    // Held, the wheel zooms while two fingers otherwise move the drawing. React Flow's own default, named so an app's
    // older setting cannot change it.
    zoomActivationKeyCode: 'Meta',
    minZoom: limits.minZoom,
    maxZoom: limits.maxZoom,
  };
}

/**
 * The remembered Trackpad or Mouse choice and the props that give a React Flow drawing it. Pass the drawing's zoom
 * limits here rather than to `<ReactFlow>`: the props carry them, and the switch holds a Safari pinch to them.
 */
export function useFlowScrolling(limits: FlowZoomLimits): FlowScrolling {
  const mode = useSyncExternalStore(subscribe, flowScrollMode, () => FLOW_SCROLL_START);
  return { mode, choose: chooseFlowScrollMode, props: flowScrollProps(mode, limits) };
}

const FINE_POINTER = '(any-pointer: fine)';

function subscribePointer(listener: Listener): () => void {
  const query = window.matchMedia(FINE_POINTER);
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
}

/** Whether a mouse or trackpad is attached: a phone, or an iPad with none, has no choice to make. */
const hasFinePointer = () => window.matchMedia(FINE_POINTER).matches;

/** Safari's gesture event, which TypeScript's DOM types leave out. */
type SafariGesture = Event & { scale: number; clientX: number; clientY: number };

/** Whether this browser sends a trackpad pinch as Safari's gesture events, off touch screens. */
const takesSafariPinch = () => 'GestureEvent' in window && navigator.maxTouchPoints === 0;

/**
 * Zooms the drawing on Safari's pinch, around the point under the fingers, held to the zoom limits. Attached to the
 * drawing's own element (React Flow's `.react-flow`), found from the switch's.
 */
function useSafariPinch(anchor: React.RefObject<HTMLElement | null>, limits: FlowZoomLimits) {
  const flow = useReactFlow();
  const { minZoom, maxZoom } = limits;
  useEffect(() => {
    const drawing = anchor.current?.closest<HTMLElement>('.react-flow');
    if (!drawing || !takesSafariPinch()) return;
    let pinch: { from: { x: number; y: number; zoom: number }; at: { x: number; y: number } } | null = null;

    const pointIn = (event: SafariGesture) => {
      const box = drawing.getBoundingClientRect();
      return { x: event.clientX - box.left, y: event.clientY - box.top };
    };
    const onStart = (event: Event) => {
      event.preventDefault();
      pinch = { from: flow.getViewport(), at: pointIn(event as SafariGesture) };
    };
    const onChange = (event: Event) => {
      if (!pinch) return;
      // Safari's own zoom of the page is the default this stops.
      event.preventDefault();
      const { from, at } = pinch;
      const zoom = Math.min(maxZoom, Math.max(minZoom, from.zoom * (event as SafariGesture).scale));
      // The point of the drawing that was under the fingers as the pinch began stays under them as they move.
      const now = pointIn(event as SafariGesture);
      const ratio = zoom / from.zoom;
      flow.setViewport({ x: now.x - (at.x - from.x) * ratio, y: now.y - (at.y - from.y) * ratio, zoom });
    };
    const onEnd = (event: Event) => {
      if (!pinch) return;
      event.preventDefault();
      pinch = null;
    };
    // Before React Flow's own listener, further in: the same pinch sent again as Control wheels zooms nothing more.
    const onWheel = (event: WheelEvent) => {
      if (!pinch || !event.ctrlKey) return;
      event.preventDefault();
      event.stopPropagation();
    };

    drawing.addEventListener('gesturestart', onStart);
    drawing.addEventListener('gesturechange', onChange);
    drawing.addEventListener('gestureend', onEnd);
    drawing.addEventListener('wheel', onWheel, { capture: true, passive: false });
    return () => {
      drawing.removeEventListener('gesturestart', onStart);
      drawing.removeEventListener('gesturechange', onChange);
      drawing.removeEventListener('gestureend', onEnd);
      drawing.removeEventListener('wheel', onWheel, { capture: true });
    };
  }, [anchor, flow, minZoom, maxZoom]);
}

const WORDS: Record<FlowScrollMode, string> = { trackpad: 'Trackpad', mouse: 'Mouse' };

export type FlowScrollSwitchProps = {
  scrolling: FlowScrolling;
  sx?: SxProps<Theme>;
};

/**
 * The Trackpad or Mouse switch, for a drawing's row of zoom buttons, inside `<ReactFlow>`. It also gives the drawing
 * Safari's pinch, so it stays in place even where it draws nothing: a phone, or an iPad with no trackpad, has no
 * choice to make and keeps React Flow's own pinch and drag.
 */
export function FlowScrollSwitch({ scrolling, sx }: FlowScrollSwitchProps) {
  const fine = useSyncExternalStore(subscribePointer, hasFinePointer, () => false);
  const anchor = useRef<HTMLDivElement>(null);
  useSafariPinch(anchor, scrolling.props);
  return (
    <Box ref={anchor} sx={fine ? undefined : { display: 'none' }} data-flow-scroll-switch="">
      {fine ? (
        <Box
          role="group"
          aria-label="Scrolling"
          className="nopan"
          sx={[
            {
              display: 'flex',
              border: '1px solid',
              borderColor: 'divider',
              borderRadius: '10px',
              overflow: 'hidden',
              bgcolor: 'background.paper',
            },
            ...(Array.isArray(sx) ? sx : [sx]),
          ]}
        >
          {(['trackpad', 'mouse'] as const).map((mode) => {
            const picked = scrolling.mode === mode;
            return (
              <Box
                key={mode}
                component="button"
                type="button"
                aria-pressed={picked}
                onClick={() => scrolling.choose(mode)}
                sx={{
                  height: 32,
                  // An iPad with a trackpad shows it too, and its screen still takes a finger.
                  '@media (any-pointer: coarse)': { height: 44 },
                  px: 1.25,
                  border: 0,
                  borderLeft: '1px solid',
                  borderColor: 'divider',
                  '&:first-of-type': { borderLeft: 0 },
                  bgcolor: picked ? 'action.selected' : 'transparent',
                  color: picked ? 'text.primary' : 'text.secondary',
                  fontFamily: 'inherit',
                  fontSize: 13,
                  // One weight for both, so picking one never changes either button's width under the pointer.
                  fontWeight: 500,
                  cursor: picked ? 'default' : 'pointer',
                  '&:hover': picked ? undefined : { bgcolor: 'action.hover' },
                  '&:focus-visible': { outline: '2px solid', outlineColor: 'text.primary', outlineOffset: -2 },
                }}
              >
                {WORDS[mode]}
              </Box>
            );
          })}
        </Box>
      ) : null}
    </Box>
  );
}
