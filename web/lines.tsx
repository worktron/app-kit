import { Box, Button } from '@mui/material';
import type { SxProps, Theme } from '@mui/material/styles';
import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useDeviceOnline, useServerReachable } from './connection';
import { isAppWindow } from './installed-app';
import { useNewBuild } from './new-build';
import { useSignInProblem } from './sign-in/problem';

/** The look of the quiet lines under an app's bar, shared with the Mac app's update line (tauri/window/lines.tsx). */
export const line = { display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 1, px: 2, py: 0.5, typography: 'body2', color: 'text.secondary' } as const;

/**
 * Who draws the update line inside the sign-in gate: the gate itself (`kit`), or the app, which said it draws its own
 * (`own`). Null outside any gate. The gate sets it around the app, so a line the app still places by hand draws nothing
 * where the gate draws one, and the two never show together.
 */
export const GateUpdateLine = createContext<'kit' | 'own' | null>(null);

/** Whether a line the app placed by hand should draw: only outside a gate, which otherwise draws it or leaves it to the app's own. */
export const usePlacedLineDraws = () => useContext(GateUpdateLine) === null;

/**
 * The CSS variable on `<html>` holding the update line's height while it shows, `0px` or unset otherwise. A page that is
 * exactly the window's height with a box scrolling inside sets that height to `calc(100dvh - var(--app-kit-update-line, 0px))`,
 * so the box ends above the line.
 */
export const UPDATE_LINE_HEIGHT = '--app-kit-update-line';

/**
 * The CSS variable on `<html>` holding the connection line's height once it has shown, unset before, and kept after the
 * line goes. A box scrolling inside a page exactly the window's height adds it to the room below its last row, as in
 * `padding-bottom: calc(24px + var(--app-kit-connection-line, 0px))`, so that row can be scrolled clear of the line. A
 * short screen stretched to the window's height has `margin-bottom: var(--app-kit-connection-line, 0px)`. A page that
 * scrolls as a whole gets the room by itself.
 */
export const CONNECTION_LINE_HEIGHT = '--app-kit-connection-line';

/**
 * The update line's place: pinned along the bottom edge of the window, over the page, at any scroll and on every screen,
 * clear of the iPhone's home bar, above the app's own bars and never on paper. Its background is the page's own, so
 * rows scrolling under it never show through.
 */
const pinned = (theme: Theme) =>
  ({
    position: 'fixed',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: theme.zIndex.appBar + 1,
    paddingBottom: 'calc(4px + env(safe-area-inset-bottom, 0px))',
    bgcolor: 'background.default',
    borderTop: 1,
    borderColor: 'divider',
    '@media print': { display: 'none' },
  }) as const;

/** The lines the page has room for below its last row now, each by the variable that holds its height. */
const rooms = new Set<string>();
/** The body's own bottom padding, without the lines' room: as the app wrote it on the element, and as it came out. */
let ownPadding = { written: '', drawn: '0px' };
/** The bottom padding `setRoom` last wrote on the body, as the browser gives it back. */
let roomWritten = '';
/** Whether the body's bottom padding still holds the lines' room, which the app's writing its own padding replaces. */
const roomStands = () => rooms.size > 0 && document.body.style.paddingBottom === roomWritten;

/**
 * Gives the page room below its last row for the line whose height `height` holds, or takes it away. Every line adds to
 * the body's one bottom padding through here, since they come and go in any order, and a padding the app wrote meanwhile
 * is the one the room is added to.
 */
function setRoom(height: string, given: boolean) {
  const { body } = document;
  const fresh = !roomStands();
  if (rooms.has(height) === given && (!fresh || rooms.size === 0)) return;
  if (fresh) ownPadding = { written: body.style.paddingBottom, drawn: getComputedStyle(body).paddingBottom || '0px' };
  if (given) rooms.add(height);
  else rooms.delete(height);
  body.style.paddingBottom = rooms.size > 0 ? `calc(${[ownPadding.drawn, ...[...rooms].map((name) => `var(${name})`)].join(' + ')})` : ownPadding.written;
  roomWritten = body.style.paddingBottom;
}

/**
 * The page gains room below its last row the height of the line, so nothing is out of reach under it, and
 * `UPDATE_LINE_HEIGHT` says that height. The room is added to the body's own bottom padding while the line shows, and
 * taken away again when it goes, so nothing on the page moves as it appears.
 */
function useRoomBelow(element: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const drawn = element.current;
    if (!drawn) return;
    const root = document.documentElement;
    const room = () => root.style.setProperty(UPDATE_LINE_HEIGHT, `${drawn.getBoundingClientRect().height}px`);
    room();
    setRoom(UPDATE_LINE_HEIGHT, true);
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(room);
    watch?.observe(drawn);
    return () => {
      watch?.disconnect();
      root.style.removeProperty(UPDATE_LINE_HEIGHT);
      setRoom(UPDATE_LINE_HEIGHT, false);
    };
  }, [element]);
}

/** A line pinned along the bottom of the window (see `pinned`), drawn into the page's body so no scrolling box of the app holds it. */
export function PinnedLine({ sx, children }: { sx?: SxProps<Theme>; children: ReactNode }) {
  const element = useRef<HTMLDivElement>(null);
  useRoomBelow(element);
  return createPortal(
    <Box ref={element} role="status" data-app-kit-update-line="" sx={[line, pinned, ...(Array.isArray(sx) ? sx : [sx])]}>
      {children}
    </Box>,
    document.body,
  );
}

/**
 * The look of a line for a step waiting on the person, as an update that restarts the app or a sign-out that did not
 * work: the quiet line's shape on a band across the window, a faint tint of the theme's primary color with a hairline of
 * it along its top edge, and its words at full strength. The tint lies over the page's own background, so rows scrolling
 * under the pinned band never show through it. The color is read through the theme's CSS variables when it has them, as
 * the kit's own looks do, so the band follows the light or dark scheme the filled button follows.
 */
export const band = (theme: Theme) => {
  const colors = (theme.vars ?? theme).palette;
  const tint = theme.alpha(colors.primary.main, 0.16);
  return {
    color: 'text.primary',
    pt: 0.75,
    paddingBottom: 'calc(6px + env(safe-area-inset-bottom, 0px))',
    bgcolor: colors.background.default,
    backgroundImage: `linear-gradient(${tint}, ${tint})`,
    borderTop: `1px solid ${theme.alpha(colors.primary.main, 0.45)}`,
  };
};

/** The sign-in gate's line for its `SignInProblem`, in the update line's place, over the placeholder. */
export function SignInProblemLine() {
  const problem = useSignInProblem();
  const [running, setRunning] = useState(false);
  if (!problem) return null;
  const { message, actions } = problem;
  return (
    <PinnedLine sx={band}>
      {message}
      {actions.map(({ label, run }, index) => (
        <Button
          key={label}
          size="small"
          variant={index === actions.length - 1 ? 'contained' : 'text'}
          disableElevation
          disabled={running}
          sx={{ flexShrink: 0, '@media (pointer: coarse)': { minHeight: 44 } }}
          onClick={() => {
            setRunning(true);
            void run().finally(() => setRunning(false));
          }}
        >
          {label}
        </Button>
      ))}
    </PinnedLine>
  );
}

/**
 * What the line for a newer deploy says, and its button, which reloads the page. In an app (`isAppWindow`), where
 * people do not think of a page, it is the app's update; in a browser tab, the page has changed. Kept to the kit: an
 * app drawing its own line takes these words from `updateMessage` in app-kit/tauri/window.
 */
export function newBuildMessage(appName: string, inApp: boolean): { message: string; action: string } {
  return inApp
    ? { message: `${appName} has an update.`, action: 'Update' }
    : { message: `${appName} has changed since this page loaded.`, action: 'Reload' };
}

/**
 * A quiet line once a newer build is deployed, with a button that reloads the page: "<App> has an update." with Update
 * in an app, "<App> has changed since this page loaded." with Reload in a browser tab, pinned along the bottom of the
 * window. The sign-in gate draws the update line itself (its `updateLine`), so an app places this only where it has no
 * gate; inside one it draws nothing. An app that draws its own lines uses `useNewBuild` instead. `reloadsItself={false}`
 * is useNewBuild's option of that name.
 */
export function NewBuildLine({ appName, reloadsItself = true }: { appName: string; reloadsItself?: boolean }) {
  return usePlacedLineDraws() ? <DeployLine appName={appName} reloadsItself={reloadsItself} /> : null;
}

function DeployLine({ appName, reloadsItself }: { appName: string; reloadsItself: boolean }) {
  const newBuild = useNewBuild({ reloadsItself });
  if (!newBuild) return null;
  const { message, action } = newBuildMessage(appName, isAppWindow());
  return (
    <PinnedLine>
      {message}
      <Button size="small" onClick={() => window.location.reload()}>
        {action}
      </Button>
    </PinnedLine>
  );
}

/** What the server-unreachable line says. */
export function unreachableMessage(online: boolean): string {
  return online ? 'Cannot reach the server. This page reconnects by itself.' : 'You are offline. This page reconnects by itself.';
}

/** The connection line's kept height, 0 before it has shown. */
const keptHeight = () => parseFloat(document.documentElement.style.getPropertyValue(CONNECTION_LINE_HEIGHT)) || 0;

/**
 * Gives the page the connection line's room, unless the page is exactly the window's height, which the room would make
 * scroll as a whole. Height alone decides, since nothing else says for sure how a screen is built: a screen that height
 * makes the room itself from `CONNECTION_LINE_HEIGHT`, inside its scrolling box or below a short screen stretched to it,
 * which is then the window's height and the line's.
 */
function fitConnectionRoom() {
  const root = document.documentElement;
  const drawn = Math.max(root.getBoundingClientRect().height, root.scrollHeight > window.innerHeight ? root.scrollHeight : 0);
  const own = drawn - (rooms.has(CONNECTION_LINE_HEIGHT) && roomStands() ? keptHeight() : 0);
  const makesItsOwn = [window.innerHeight, window.innerHeight + keptHeight()].some((height) => Math.abs(own - height) <= 1);
  setRoom(CONNECTION_LINE_HEIGHT, !makesItsOwn);
}

let fitsEachScreen = false;
/**
 * Keeps room for a connection line this tall until the page loads again. The room stays once the line goes, since taking
 * it away would shorten a page scrolled to its end, and the browser would move it under the finger. It follows the app
 * from screen to screen, so it is looked at again as the page's size changes, in the next frame, since changing a size
 * while the browser reports sizes is an error there.
 */
function keepConnectionRoom(height: number) {
  if (height > keptHeight()) document.documentElement.style.setProperty(CONNECTION_LINE_HEIGHT, `${height}px`);
  if (keptHeight() === 0) return;
  fitConnectionRoom();
  if (fitsEachScreen || typeof ResizeObserver === 'undefined') return;
  fitsEachScreen = true;
  const watch = new ResizeObserver(() => void requestAnimationFrame(fitConnectionRoom));
  watch.observe(document.documentElement);
  watch.observe(document.body);
}

/**
 * A line while the server cannot be reached, gone once it answers again. Its reason follows the device's connection. It is
 * pinned along the bottom of the window, over the page, right above the update line while that shows, so nothing on the
 * page moves as it comes and goes, wherever the app places it.
 */
export function ConnectionLine() {
  return useServerReachable() ? null : <DrawnConnectionLine />;
}

/** Above the update line, which keeps the window's edge and the home bar's room, so its button never moves. */
const aboveUpdateLine = {
  bottom: `var(${UPDATE_LINE_HEIGHT}, 0px)`,
  paddingBottom: `calc(4px + max(0px, env(safe-area-inset-bottom, 0px) - var(${UPDATE_LINE_HEIGHT}, 0px)))`,
} as const;

function DrawnConnectionLine() {
  const online = useDeviceOnline();
  const element = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const drawn = element.current;
    if (!drawn) return;
    const room = () => keepConnectionRoom(drawn.getBoundingClientRect().height);
    room();
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(room);
    // Its padding too, which takes in the home bar's room once the update line goes.
    watch?.observe(drawn, { box: 'border-box' });
    return () => watch?.disconnect();
  }, []);
  return createPortal(
    <Box ref={element} role="status" data-app-kit-connection-line="" sx={[line, pinned, aboveUpdateLine]}>
      {unreachableMessage(online)}
    </Box>,
    document.body,
  );
}
