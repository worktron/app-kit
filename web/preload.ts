import { afterFailure } from './crash-reload';
import { watchLeaving } from './leaving';
import type { KeyValueStore } from './storage';

/**
 * A tab open across a deploy asks for screen code that no longer exists, and Vite says so with `vite:preloadError`.
 * The page then asks the server which build it serves, and reloads once when that is a newer one (afterFailure). A
 * download fails for other reasons, which a reload would not mend: Safari's engine cancels it as the page is being left,
 * and a reload then would cancel the move. The page is not always told it is being left: one that an app's window leaves
 * by a load of its own is told nothing, so only a newer build the server names is reason to reload. The error goes on to
 * whatever asked for the code, so an error boundary shows it when there is no reload. Call it once, before the app
 * renders. Returns the function that stops listening.
 */
export function reloadOnFailedLoad({
  win = window,
  ...options
}: {
  win?: EventTarget & { navigation?: EventTarget };
  store?: () => KeyValueStore;
  look?: (signal: AbortSignal) => Promise<string | null>;
  reload?: () => void;
} = {}): () => void {
  const stopWatching = watchLeaving(win);
  const failed = () => void afterFailure('screen code failed to load', options);
  win.addEventListener('vite:preloadError', failed);
  return () => {
    stopWatching();
    win.removeEventListener('vite:preloadError', failed);
  };
}
