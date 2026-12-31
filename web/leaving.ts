/**
 * Whether the page is being left for another one, which is on its way. Until it arrives this page still runs, and
 * Safari's engine has already cancelled what it was downloading, so an import fails that no deploy removed. A reload
 * then would cancel the move and bring the old page back, so the kit does not reload by itself a page that is being left.
 * The page's requests are cancelled too, so one that fails then does not say the server cannot be reached (fetch.ts).
 */

/** The window, with the Navigation API where the browser has it. */
type Leavable = EventTarget & { navigation?: EventTarget };

/** What only a page that is still here hears: the leaving was called off, as by a download, a mail link or Stay. */
const STILL_HERE = ['click', 'keydown', 'popstate', 'pageshow'];

/**
 * How long a page counts as being left, unless a sign it is still here comes first. A leaving that was called off can send
 * no sign at all, and the page must not stop reloading for good. The page cannot tell that from a next page that takes
 * longer to answer, so after this long it may reload over that one too, as any page did before.
 */
export const LEAVING_MS = 60_000;

/** When the page began to be left, and the navigate event that said so, which the app can still cancel. */
let leaving: { at: number; navigate?: Event } | null = null;

/**
 * Whether the page is being left, once watchLeaving has been called, as reloadOnFailedLoad does. An app that reads by
 * itself asks this first: Safari refuses a request that starts while the page is being left, and logs it as an error.
 */
export const pageLeaving = () => leaving !== null && Date.now() - leaving.at < LEAVING_MS && !leaving.navigate?.defaultPrevented;

/** Watches for the page being left. Returns the function that stops watching. */
export function watchLeaving(win: Leavable = window): () => void {
  const left = () => void (leaving = { at: Date.now() });
  const stayed = () => void (leaving = null);
  const navigates = (event: Event) => {
    if (goesToAnotherPage(event)) leaving = { at: Date.now(), navigate: event };
  };
  win.addEventListener('beforeunload', left);
  // An iPhone never sends beforeunload. Only the move's own page sends this one, never one the browser's bar or the app
  // around a web view starts, so both are needed. A load the app around a web view starts can send neither, so a page whose
  // code failed also asks the server for a newer build before it reloads (preload.ts, crash-reload.ts).
  win.navigation?.addEventListener('navigate', navigates);
  // Captured, so the click that starts a move is heard before the move, and one the app stops is heard too.
  for (const name of STILL_HERE) win.addEventListener(name, stayed, true);
  return () => {
    win.removeEventListener('beforeunload', left);
    win.navigation?.removeEventListener('navigate', navigates);
    for (const name of STILL_HERE) win.removeEventListener(name, stayed, true);
    stayed();
  };
}

/** Whether a navigate event is a move to another page, neither within this one nor a file to download. */
function goesToAnotherPage(event: Event): boolean {
  if (!('destination' in event) || typeof event.destination !== 'object' || event.destination === null) return false;
  if ('sameDocument' in event.destination && event.destination.sameDocument === true) return false;
  return !('downloadRequest' in event) || event.downloadRequest === null;
}
