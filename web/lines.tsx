import { Box, Button } from '@mui/material';
import type { SxProps, Theme } from '@mui/material/styles';
import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useServerReachable } from './connection';
import { isAppWindow } from './installed-app';
import { useNewBuild } from './new-build';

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
    const body = document.body;
    const before = body.style.paddingBottom;
    const own = getComputedStyle(body).paddingBottom || '0px';
    const room = () => {
      root.style.setProperty(UPDATE_LINE_HEIGHT, `${drawn.getBoundingClientRect().height}px`);
      body.style.paddingBottom = `calc(${own} + var(${UPDATE_LINE_HEIGHT}))`;
    };
    room();
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(room);
    watch?.observe(drawn);
    return () => {
      watch?.disconnect();
      root.style.removeProperty(UPDATE_LINE_HEIGHT);
      body.style.paddingBottom = before;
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

/** What the sign-in gate says when it cannot go on, and what the person can do. The last action is the filled one. */
export interface SignInProblem {
  message: string;
  /** `run` settles once it is known whether it helped; until then no button takes another press. */
  actions: { label: string; run: () => Promise<void> }[];
}

/** The sign-in gate's line for a `SignInProblem`, in the update line's place, over the placeholder. */
export function SignInProblemLine({ message, actions }: SignInProblem) {
  const [running, setRunning] = useState(false);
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

/** A line while the server cannot be reached, gone once it answers again. */
export function ConnectionLine() {
  const reachable = useServerReachable();
  if (reachable) return null;
  return (
    <Box role="status" sx={line}>
      {unreachableMessage(navigator.onLine)}
    </Box>
  );
}
