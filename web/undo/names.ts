/*
 * What the undo piece's two halves share: the route the page sends an undo to, how long an act stays undoable unless
 * the app says otherwise, the answers the route gives, and the words the line adds after the app's own. No imports, so
 * the server half takes it without React.
 */

/** Where the app mounts the kit's undo route, and where the line sends an undo: `POST /api/undo/<act id>`. */
export const UNDO_PATH = '/api/undo';

/** How long an act stays undoable unless its kind sets its own time: ten minutes. */
export const UNDO_KEEP_MS = 10 * 60_000;

/** How often the server finishes the acts whose time is up, unless the app sets its own: once a minute. */
export const UNDO_CLOCK_MS = 60_000;

/**
 * What the undo route answers, in the body's `state`: undone (200, also for an act already undone), changed (409: the
 * item was changed since, so nothing was put back), ended (410: its time is up). An act that is not there, or is
 * another person's, is 404; the line takes that as ended too, since the clock deletes an act it has finished.
 */
export type UndoState = 'undone' | 'changed' | 'ended';

/** The words the line adds after the app's own, so every app says the same thing. */
export const UNDO_WORDS = {
  undo: 'Undo',
  undoing: 'Undoing…',
  undone: 'Undone.',
  tryAgain: 'Try again',
  unreachable: 'Undo failed: the server did not answer.',
  failed: (why: string) => `Undo failed: ${why}`,
  changed: 'Not undone: it was changed since.',
  /** After a removal's answer was lost, the server has no record of it: the app's list, drawn again, shows where it is. */
  unknown: 'Not undone: the server has no record of it.',
  ended: 'It can no longer be undone.',
} as const;
