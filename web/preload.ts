import { pageLeaving, watchLeaving } from './leaving';
import { read, session, write, type KeyValueStore } from './storage';

const KEY = 'app-kit.preloadReloadAt';

/** A second failure this soon after the reload is not a deploy, so the page shows the failure instead of reloading again. */
export const RELOAD_GUARD_MS = 30_000;

/**
 * A tab open across a deploy asks for screen code that no longer exists, and Vite says so with `vite:preloadError`.
 * The page then reloads once, onto the new build. A page being left does not: its download was cancelled, not missing,
 * and a reload would cancel the move. Call it once, before the app renders.
 * Returns the function that stops listening.
 */
export function reloadOnFailedLoad(
  { win = window, store = session, reload = () => window.location.reload() }: { win?: EventTarget & { navigation?: EventTarget }; store?: () => KeyValueStore; reload?: () => void } = {},
): () => void {
  const stopWatching = watchLeaving(win);
  const failed = (event: Event) => {
    if (pageLeaving()) {
      console.info('[app-kit] screen code failed to load, not reloading: the page is being left');
      return;
    }
    const last = Number(read(store, KEY) ?? 0);
    if (Date.now() - last < RELOAD_GUARD_MS) return;
    write(store, KEY, String(Date.now()));
    // Stops Vite throwing the error, since the page is going.
    event.preventDefault();
    reload();
  };
  win.addEventListener('vite:preloadError', failed);
  return () => {
    stopWatching();
    win.removeEventListener('vite:preloadError', failed);
  };
}
