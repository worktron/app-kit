/**
 * Whether the page is being left for another one, which is on its way. Until it arrives this page still runs, and
 * Safari's engine has already cancelled what it was downloading, so an import fails that no deploy removed. A reload
 * then would cancel the move and bring the old page back, so nothing in the kit reloads a page that is being left.
 */

/** The window, with the Navigation API where the browser has it. */
type Leavable = EventTarget & { navigation?: EventTarget };

/** What only a page that is still here hears: the leaving was called off, as by a download, a mail link or Stay. */
const STILL_HERE = ['click', 'keydown', 'popstate', 'pageshow'];

let leaving = false;

/** Whether the page is being left, once watchLeaving has been called. */
export const pageLeaving = () => leaving;

/** Watches for the page being left. Returns the function that stops watching. */
export function watchLeaving(win: Leavable = window): () => void {
  const left = () => void (leaving = true);
  const stayed = () => void (leaving = false);
  const navigates = (event: Event) => {
    if (goesToAnotherPage(event)) left();
  };
  win.addEventListener('beforeunload', left);
  // An iPhone never sends beforeunload. Only the move's own page sends this one, never one the browser's bar or the app
  // around a web view starts, so both are needed.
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
