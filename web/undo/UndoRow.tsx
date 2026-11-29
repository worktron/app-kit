import { useEffect, useId, useRef, useState, type ElementType } from 'react';
import { Box, Button, ListItem, type SxProps, type Theme } from '@mui/material';
import { ApiError, request } from '../fetch';
import { UNDO_PATH, UNDO_WORDS } from './names';

/** The act the line stands for: the id the page made for it, what happened, and when Undo ends once the server said. */
export type UndoLineAct = {
  id: string;
  /** What happened, the server's words when it has answered: "Removed Dish soap." */
  words: string;
  /** When Undo stops working, as the server's record has it (`endsAt` from `record` or `open`); unknown until it answers. */
  endsAt?: string | number | Date;
};

export type UndoRowProps = {
  act: UndoLineAct;
  /**
   * The removal or change still on its way to the server. Undo waits for it, since an undo that arrives first finds
   * nothing to undo. One the server refused (a 4xx) changed nothing, so the line hands the row back at once, Undo
   * pressed or not. One whose answer never came (unreachable, a 5xx) may have been written, so the line stays, and
   * Undo asks the server; when it has no such act, the line calls `onUndone` for the app to draw the list again from
   * the server, which alone knows whether the item is there.
   */
  pending?: Promise<unknown>;
  /** The removed row's height in pixels, read as it went, so the line holds the slot and nothing below it moves. */
  height?: number;
  /** Whether the keyboard was on the removed row; only then does the line take it, onto Undo. Never after a reload. */
  takeFocus?: boolean;
  /**
   * Called once the item is back, and after a lost answer when only the server knows where it is: the app draws its
   * list again from the server.
   */
  onUndone?: () => void;
  /** The element the line is, `li` unless given, for a list that is not a `ul`. */
  component?: ElementType;
  /** The app's own row shape, such as its left padding, over the kit's. */
  sx?: SxProps<Theme>;
};

type Shown = { state: 'ready' } | { state: 'undoing' } | { state: 'undone' } | { state: 'failed'; why: string } | { state: 'changed' } | { state: 'ended' };

/** The longest a timer holds: an end further off is checked again then. */
const LONGEST_TIMER_MS = 2_147_483_647;

/** Whether the server answered a removal with a refusal (a 4xx), so nothing was written; a lost answer or a 5xx may have been. */
function refused(error: unknown): boolean {
  return error instanceof ApiError && error.status >= 400 && error.status < 500;
}

/** Whether the pointer is over the element, or the keyboard is inside it: the line never changes under either. */
function inUse(element: HTMLElement | null): boolean {
  if (!element) return false;
  if (element.contains(document.activeElement)) return true;
  try {
    return element.matches(':hover');
  } catch {
    return false;
  }
}

/**
 * The line in a removed or changed item's own slot: what happened, in the row's quiet tone, then Undo. Undo waits for
 * the removal to reach the server, then sends `POST /api/undo/<id>`; the line says Undoing…, then hands back to the
 * app, or says why not (the server did not answer, with Try again; the item was changed since). Once the act's time is
 * up it says it can no longer be undone and loses Undo, but only once the pointer and the keyboard have left it.
 */
export function UndoRow({ act, pending, height, takeFocus = false, onUndone, component = 'li', sx }: UndoRowProps) {
  const [shown, setShown] = useState<Shown>({ state: 'ready' });
  const [due, setDue] = useState(false);
  const row = useRef<HTMLElement>(null);
  const undoButton = useRef<HTMLButtonElement>(null);
  const done = useRef(onUndone);
  done.current = onUndone;

  // Only as the line first appears: a later render never takes the keyboard.
  const focusAtFirst = useRef(takeFocus);
  useEffect(() => {
    if (focusAtFirst.current) undoButton.current?.focus();
  }, []);
  const said = useId();

  // A removal the server refused left the item as it was: the screen says so by drawing its row again. One whose
  // answer was lost may have been written, so the line stays with Undo, which asks the server.
  useEffect(() => {
    if (!pending) return;
    let current = true;
    pending.catch((error: unknown) => {
      if (!current) return;
      const why = error instanceof Error ? error.message : String(error);
      if (!refused(error)) {
        console.log(`[app-kit undo] the act ${act.id} got no answer, so the line stays and Undo will ask the server: ${why}`);
        return;
      }
      console.log(`[app-kit undo] the server refused the act ${act.id}, so its row is drawn again: ${why}`);
      setShown({ state: 'undone' });
      done.current?.();
    });
    return () => {
      current = false;
    };
  }, [pending, act.id]);

  const endsAt = act.endsAt === undefined ? undefined : new Date(act.endsAt).getTime();
  useEffect(() => {
    if (endsAt === undefined || Number.isNaN(endsAt)) return;
    let timer: ReturnType<typeof setTimeout>;
    const wait = () => {
      const left = endsAt - Date.now();
      if (left <= 0) return setDue(true);
      timer = setTimeout(wait, Math.min(left, LONGEST_TIMER_MS));
    };
    wait();
    return () => clearTimeout(timer);
  }, [endsAt]);

  // The time is up: the line says so once nothing is on it, and waits for the pointer or the keyboard to leave.
  useEffect(() => {
    if (!due || (shown.state !== 'ready' && shown.state !== 'failed')) return;
    const element = row.current;
    const settle = () => {
      if (!inUse(element)) setShown({ state: 'ended' });
    };
    settle();
    if (!element) return;
    // focusout fires before the next element has focus, so the check waits a task.
    const later = () => setTimeout(settle, 0);
    element.addEventListener('pointerleave', settle);
    element.addEventListener('focusout', later);
    return () => {
      element.removeEventListener('pointerleave', settle);
      element.removeEventListener('focusout', later);
    };
  }, [due, shown.state]);

  const send = async () => {
    setShown({ state: 'undoing' });
    let answered = true;
    try {
      await pending;
    } catch (error) {
      // Refused: the effect above has handed the row back.
      if (refused(error)) return;
      answered = false;
    }
    try {
      await request(`${UNDO_PATH}/${encodeURIComponent(act.id)}`, { method: 'POST' });
      setShown({ state: 'undone' });
      done.current?.();
    } catch (error) {
      // The removal's answer was lost and the server has no such act: it was never written, or written and finished
      // since, or still on its way. Only the server knows, so the line claims nothing and the app draws the list again
      // from it: the row, nothing, or the server's own line for the act.
      if (!answered && error instanceof ApiError && error.status === 404) {
        console.log(`[app-kit undo] the server has no act ${act.id} after a lost answer, so the list is drawn again from the server`);
        // Until the app's list replaces the line, it says so, with Try again, which asks and draws the list again.
        setShown({ state: 'failed', why: UNDO_WORDS.unknown });
        done.current?.();
        return;
      }
      if (error instanceof ApiError && error.status === 409) return setShown({ state: 'changed' });
      // 410 while the clock has yet to finish it, 404 once it has.
      if (error instanceof ApiError && (error.status === 410 || error.status === 404)) return setShown({ state: 'ended' });
      if (error instanceof ApiError && error.status === 0) return setShown({ state: 'failed', why: UNDO_WORDS.unreachable });
      setShown({ state: 'failed', why: UNDO_WORDS.failed(error instanceof Error ? error.message : String(error)) });
    }
  };

  const after =
    shown.state === 'undoing'
      ? UNDO_WORDS.undoing
      : shown.state === 'undone'
        ? UNDO_WORDS.undone
        : shown.state === 'failed'
          ? shown.why
          : shown.state === 'changed'
            ? UNDO_WORDS.changed
            : shown.state === 'ended'
              ? UNDO_WORDS.ended
              : null;
  const action = shown.state === 'ready' ? UNDO_WORDS.undo : shown.state === 'failed' ? UNDO_WORDS.tryAgain : null;

  return (
    <ListItem
      ref={row}
      component={component}
      data-undo-act={act.id}
      // Whether its time is up, so a test can wait for that fact rather than for time.
      data-undo-due={due ? 'true' : 'false'}
      sx={[
        { gap: 1.5, color: 'text.secondary', boxSizing: 'border-box' },
        // Held to the removed row's height: the kit's own padding goes, so a row shorter than the kit's stays that height.
        height === undefined ? {} : { minHeight: height, py: 0 },
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    >
      <Box id={said} role="status" sx={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {act.words}
        {after && ` ${after}`}
      </Box>
      {action && (
        <Button ref={undoButton} aria-describedby={said} onClick={() => void send()}>
          {action}
        </Button>
      )}
    </ListItem>
  );
}
