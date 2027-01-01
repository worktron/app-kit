import { useEffect, useRef, useState } from 'react';
import { Box, CircularProgress, Typography } from '@mui/material';
import { asksServer, SERVER_ANSWER_WAIT_MS } from './connection';
import { isInstalledApp } from './installed-app';
import { lookForNewBuild, unsavedInput } from './new-build';
import { heldBelow, pullPastTopTakes } from './pull-past-top';

/*
 * Pull down from the top of the page and let go to reload it, in an installed app only: the iPhone app or a web app
 * opened from the home screen, which have no browser controls, so without it a stuck page or a new deploy means killing
 * the app. A browser tab keeps its own reload and Safari's own pull.
 *
 * Touch events, not pointer events: once the browser takes a vertical drag as a scroll it cancels the pointer, but touch
 * events keep coming. The listeners are passive and take nothing from the page, so iOS's own bounce draws the pull. A
 * pull starts only with the page at its top, outside a scrolled element, a field, a menu or a dialog, and only when the
 * finger moves down more than sideways, so a row swipe never turns into one.
 *
 * The server is asked before the page is loaded again, since a page loaded with no connection gives way to the browser's
 * own page saying so.
 */

/** Finger travel is halved, so the mark lags the finger. */
const RESISTANCE = 0.5;
/** Mark travel at which letting go refreshes: 128 pixels of finger. */
export const PULL_DISTANCE = 64;
const MAX_PULL = 96;
/** How far the finger moves before its direction is told. */
const DIRECTION_PX = 8;

// Something zoomed in (PinchZoom.tsx) moves under the finger instead.
const NOT_PULLED_IN = '.MuiModal-root, [role="dialog"], [role="menu"], [data-zoomed], input, textarea, select, [contenteditable="true"]';

/**
 * Whether a touch on `target` may start a pull: the page at its top, nothing under the finger scrolled or open, and no
 * pull past the top (pull-past-top.ts) taking it, since that pull opens what is above the page instead.
 */
export function pullMayStart(target: EventTarget | null): boolean {
  if ((document.scrollingElement?.scrollTop ?? 0) > 0) return false;
  return !heldBelow(target, NOT_PULLED_IN, null) && !pullPastTopTakes(target);
}

export interface PullToRefreshProps {
  /**
   * What a pull does instead of reloading the page, for an app that fetches everything again in place. The mark spins
   * until a promise it returns settles, and the page is looked at for a newer deploy at once. A second pull while it
   * has not settled reloads the page once the server answers, so a refresh that hangs never leaves the page without
   * one. A promise that rejects, or a throw, leaves the mark saying the refresh failed, for a few seconds, so the
   * person knows to pull again.
   */
  onPull?: () => unknown;
  /** Where the mark sits below the top of the page: the height of the app's bar. The top safe area is added. */
  top?: number | string;
  /** A pull neither starts nor goes on while this answers true, as during a drag of the app's own. */
  ignoreWhile?: () => boolean;
}

type Shown = { pull: number; state: 'pulling' | 'refreshing' | 'reloading' | 'kept' | 'failed' };

/**
 * Pull to refresh for an installed app. Mount it once, outside the app's ErrorBoundary, so a crashed page can still be
 * pulled. Anywhere but an installed app it draws nothing and listens to nothing. A pull never reloads over text typed
 * into a field, nor while the server does not answer: the mark says so and the page stays.
 */
export function PullToRefresh({ onPull, top = 0, ignoreWhile }: PullToRefreshProps) {
  const [shown, setShown] = useState<Shown | null>(null);
  const latest = useRef({ onPull, ignoreWhile });
  latest.current = { onPull, ignoreWhile };

  useEffect(() => {
    if (!isInstalledApp()) return;
    let start: { x: number; y: number } | null = null;
    // null until the finger has moved far enough to tell its direction.
    let pulling: boolean | null = null;
    let travel = 0;
    // The app's own refresh has not settled: the next pull reloads.
    let refreshing = false;
    // The server is being asked before a reload.
    let asking = false;
    // The app's own refresh finished while the server was asked.
    let refreshedMeanwhile = false;
    let stopped = false;
    let drawn: Shown['state'] | null = null;
    let noticeTimer: ReturnType<typeof setTimeout> | undefined;

    /** Whatever the mark shows next ends a notice, so a notice's timer never hides a pull or a refresh after it. */
    const show = (next: Shown | null) => {
      clearTimeout(noticeTimer);
      drawn = next?.state ?? null;
      setShown(next);
    };
    /** The mark spins for a refresh or a question under way, which no touch takes away. */
    const spinning = () => asking || drawn === 'refreshing';
    /** A mark that says why a pull did nothing, in words under it, held for a moment. */
    const notice = (state: 'kept' | 'failed') => {
      show({ pull: PULL_DISTANCE, state });
      noticeTimer = setTimeout(() => show(null), state === 'failed' ? 4_000 : 2_000);
    };
    const reset = () => {
      start = null;
      pulling = null;
      travel = 0;
      if (!spinning()) show(null);
    };
    const keepsText = () => {
      if (!unsavedInput()) return false;
      console.log('[app-kit] pull: released past the line, not reloaded, since a field holds typed text');
      notice('kept');
      return true;
    };
    const reload = async () => {
      if (keepsText()) return;
      console.log('[app-kit] pull: released past the line, asking the server before reloading');
      asking = true;
      refreshedMeanwhile = false;
      show({ pull: PULL_DISTANCE, state: 'reloading' });
      const answered = await asksServer({ signal: AbortSignal.timeout(SERVER_ANSWER_WAIT_MS) });
      asking = false;
      if (stopped) return;
      if (!answered) {
        console.log('[app-kit] pull: the server did not answer, so the page is not reloaded');
        if (refreshedMeanwhile) show(null);
        else notice('failed');
        return;
      }
      // The person may have typed, or started a drag, while the server was asked.
      if (keepsText()) return;
      if (latest.current.ignoreWhile?.()) {
        console.log('[app-kit] pull: not reloaded, the app started a drag');
        show(null);
        return;
      }
      console.log('[app-kit] pull: the server answered, reloading');
      window.location.reload();
    };
    const refresh = (onPull: () => unknown) => {
      console.log('[app-kit] pull: released past the line, refreshing in place');
      refreshing = true;
      show({ pull: PULL_DISTANCE, state: 'refreshing' });
      lookForNewBuild();
      // Run in the promise's executor, so the app's refresh starts at once and a throw from it is a failure like any other.
      void new Promise((resolve) => resolve(onPull())).then(
        () => {
          refreshing = false;
          refreshedMeanwhile = asking;
          if (!asking && drawn !== 'pulling') show(null);
        },
        (error: unknown) => {
          console.log('[app-kit] pull: the refresh failed', error);
          refreshing = false;
          if (!asking && drawn !== 'pulling') notice('failed');
        },
      );
    };

    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1 || latest.current.ignoreWhile?.() || !pullMayStart(e.target)) {
        reset();
        return;
      }
      start = { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY };
      pulling = null;
    };
    const onMove = (e: TouchEvent) => {
      if (!start || pulling === false) return;
      if (latest.current.ignoreWhile?.()) {
        if (pulling) console.log('[app-kit] pull: let go of, the app started a drag');
        reset();
        return;
      }
      const dx = e.touches[0]!.clientX - start.x;
      const dy = e.touches[0]!.clientY - start.y;
      if (pulling === null) {
        if (Math.abs(dx) < DIRECTION_PX && Math.abs(dy) < DIRECTION_PX) return;
        pulling = dy > Math.abs(dx);
        if (!pulling) return;
      }
      travel = Math.min(MAX_PULL, Math.max(0, dy * RESISTANCE));
      if (!spinning()) show({ pull: travel, state: 'pulling' });
    };
    const onEnd = () => {
      const past = pulling === true && travel >= PULL_DISTANCE;
      if (pulling && !past) console.log('[app-kit] pull: let go short of the line');
      reset();
      if (!past || asking) return;
      const { onPull } = latest.current;
      if (!onPull || refreshing) void reload();
      else refresh(onPull);
    };

    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchmove', onMove, { passive: true });
    window.addEventListener('touchend', onEnd);
    window.addEventListener('touchcancel', reset);
    return () => {
      stopped = true;
      clearTimeout(noticeTimer);
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', reset);
    };
  }, []);

  if (!shown) return null;
  const { pull, state } = shown;
  const armed = state !== 'pulling' || pull >= PULL_DISTANCE;
  const label = {
    pulling: armed ? 'Release to refresh' : 'Pull to refresh',
    refreshing: 'Refreshing',
    reloading: 'Reloading',
    kept: 'Not reloaded: a field holds typed text',
    failed: 'Refresh failed. Pull down to try again.',
  }[state];
  return (
    <Box
      role="status"
      aria-label={label}
      title={label}
      sx={{
        position: 'fixed',
        top: `calc(env(safe-area-inset-top, 0px) + ${typeof top === 'number' ? `${top}px` : top})`,
        left: '50%',
        zIndex: 1200,
        width: 32,
        height: 32,
        display: 'grid',
        placeItems: 'center',
        borderRadius: '50%',
        bgcolor: 'background.paper',
        border: 1,
        // Past the line the ring turns to the text's color: letting go refreshes.
        borderColor: armed ? 'text.primary' : 'divider',
        transform: `translate(-50%, ${pull - 24}px)`,
        opacity: Math.min(1, pull / PULL_DISTANCE),
        pointerEvents: 'none',
      }}
    >
      <CircularProgress
        size={16}
        thickness={5}
        variant={state === 'refreshing' || state === 'reloading' ? 'indeterminate' : 'determinate'}
        value={Math.min(100, (pull / PULL_DISTANCE) * 100)}
        sx={{ color: armed ? 'text.primary' : 'text.secondary' }}
      />
      {(state === 'kept' || state === 'failed') && (
        // A notice says what happened in words, under the mark: a phone shows no title.
        <Typography
          variant="body2"
          sx={{
            position: 'absolute',
            top: 40,
            left: '50%',
            transform: 'translateX(-50%)',
            width: 'max-content',
            // Wraps within the screen at the phone's largest Text Size, rather than running off it.
            maxWidth: 'calc(100vw - 32px)',
            textAlign: 'center',
            px: 1.5,
            py: 0.5,
            borderRadius: 1,
            border: 1,
            borderColor: 'divider',
            bgcolor: 'background.paper',
            color: 'text.primary',
          }}
        >
          {label}
        </Typography>
      )}
    </Box>
  );
}
