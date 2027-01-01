/*
 * The names the page half, the worker (worker.js) and the Vite plugin (vite.js) of the offline copy share. The two plain
 * JavaScript files cannot import this one, since Node refuses TypeScript inside node_modules and a browser runs the worker
 * as it is, so test/web-offline-names.test.ts reads them and holds each copy to these.
 *
 * A worker already on someone's device runs until every window of the app has closed, beside a page of a newer version, so
 * the cache names, the page's key and the attribute stay as they are once released.
 */

/** Where the app's site serves the kit's offline worker. A worker's address is its identity, so it never changes. */
export const OFFLINE_WORKER_ADDRESS = '/offline-worker.js';

/** The meta tag the Vite plugin writes into a built page that has the offline worker, whose content is its address. */
export const OFFLINE_WORKER_META = 'app-kit-offline-worker';

/** What the name of every cache holding a copy starts with; the rest is the build's entry, so there is one per build. */
export const COPY_PREFIX = 'app-kit-offline:';

/** The key the page is kept under in its build's cache, put there last, so a cache that has it is whole. */
export const COPY_PAGE = '/';

/** The attribute on the html element of a page that was opened from its copy. */
export const FROM_COPY_ATTRIBUTE = 'data-from-copy';

/**
 * The folder of built files on the page's own site. Each is named after what it holds, but for one an app put in
 * public/assets/, so the worker carries the list of those its build made.
 */
export const BUILT_FILES = '/assets/';

/** Where Clerk serves its scripts on its own host. */
export const CLERK_SCRIPTS = '/npm/@clerk/';

/** What every log line of the page half and the worker starts with. */
export const OFFLINE_LOG_PREFIX = '[offline copy]';

/** The offline worker this page's build was given, or null for a page built without one and on the dev server. */
export function offlineWorkerAddress(doc: Document = document): string | null {
  return doc.querySelector<HTMLMetaElement>(`meta[name="${OFFLINE_WORKER_META}"]`)?.content || null;
}
