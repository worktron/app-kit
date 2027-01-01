/*
 * The page half of the offline copy: the app opens from a copy kept on the device when there is no network. Once the app
 * has drawn, the page keeps itself: its own index page and the built files, fonts and Clerk scripts it loaded, in one
 * cache per build. The kit's offline worker (worker.js) answers a page load from it when the server does not. The index
 * page is kept with its mark already on it, since a kept page is only ever opened as the copy.
 *
 * The page keeps the copy rather than the worker, because only a page that has drawn is known to work: a build that
 * crashes as it opens never becomes the copy.
 */
import { useEffect } from 'react';
import { asksServer, markReachable, markUnreachable, onReconnect, SERVER_ANSWER_WAIT_MS } from '../connection';
import { builtEntry, lookForNewBuild, runningEntry } from '../new-build';
import { BUILT_FILES, CLERK_SCRIPTS, COPY_PAGE, COPY_PREFIX, FROM_COPY_ATTRIBUTE, OFFLINE_LOG_PREFIX, offlineWorkerAddress } from './names';

export { FROM_COPY_ATTRIBUTE } from './names';

/** Whether this page was opened from the copy kept on the device, because the server did not answer. */
export function openedFromCopy(doc: Document = document): boolean {
  return doc.documentElement.hasAttribute(FROM_COPY_ATTRIBUTE);
}

let started = false;

/**
 * Keeps a copy of the app on this device and opens it from there when the server does not answer. Call it in the
 * component that draws the app, inside the error boundary that would catch its crash, so only a page that drew is kept.
 * It needs the Vite plugin from `app-kit/web/offline/vite`; a build without the plugin deletes a copy kept before, which
 * is how an app takes this off. It does nothing on the dev server and in a browser with no service workers.
 */
export function useOfflineCopy(): void {
  useEffect(() => {
    if (started) return;
    started = true;
    void keepOfflineCopy();
  }, []);
}

const log = (line: string) => console.log(`${OFFLINE_LOG_PREFIX} ${line}`);

/** What useOfflineCopy does once the app has drawn. Never rejects: an app that cannot be kept still runs. */
export async function keepOfflineCopy(): Promise<void> {
  const entry = runningEntry();
  if (!entry) return;
  if (!('serviceWorker' in navigator) || !('caches' in window)) {
    log('not keeping a copy: this browser has no service worker for this page');
    return;
  }
  try {
    const worker = offlineWorkerAddress();
    if (!worker) {
      if (await dropCopiesBut(null)) log('deleted the copy: this build has no offline worker');
      return;
    }
    await navigator.serviceWorker.register(worker);
    if (openedFromCopy()) {
      await serverAnswers();
      // The copy may be older than what the server has now, and the page is told at once rather than a minute later.
      lookForNewBuild();
    }
    if (await keep(entry)) keepWhatLoadsLater(entry);
  } catch (error) {
    log(`could not keep a copy: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * Resolves once the server answers a page that was opened because it did not. Until then the kit knows the server cannot
 * be reached, so it looks again every few seconds and the app's line says so, even before the app has asked for anything.
 */
function serverAnswers(): Promise<void> {
  return new Promise((resolve) => {
    const back = () => {
      stop();
      resolve();
    };
    const stop = onReconnect(back);
    void asksServer({ signal: AbortSignal.timeout(SERVER_ANSWER_WAIT_MS) }).then((answered) => {
      if (!answered) return markUnreachable();
      markReachable();
      back();
    });
  });
}

const absolute = (address: string) => new URL(address, window.location.origin).href;

/** Whether a file is a built one, named after what it holds, so the one kept under its name is never out of date. */
function isBuilt(address: string): boolean {
  const url = new URL(address);
  return url.origin === window.location.origin && url.pathname.startsWith(BUILT_FILES);
}

/** Whether a file belongs in the copy: a built one, or a script of Clerk's from its own host. */
function isKept(address: string): boolean {
  const url = new URL(address);
  return isBuilt(address) || (url.origin !== window.location.origin && /^https?:$/.test(url.protocol) && url.pathname.startsWith(CLERK_SCRIPTS));
}

/** The built files an index page names: its scripts, styles and preloads. */
const filesNamed = (html: string) => [...html.matchAll(/\b(?:src|href)="([^"]+)"/g)].map((match) => absolute(match[1]!));

const loaded = (entries: PerformanceEntryList) => entries.map((entry) => absolute(entry.name));

const match = (cache: Cache, address: string) => cache.match(address, { ignoreVary: true });

async function fetched(address: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(address, init);
  if (!response.ok) throw new Error(`${address} answered ${response.status}`);
  return response;
}

/** The index page as it is kept: marked as the copy, with the server's headers but those that describe how it was sent. */
function asCopy(html: string, sent: Headers): Response {
  const marked = html.replace(/<html\b/i, `<html ${FROM_COPY_ATTRIBUTE}`);
  if (marked === html) throw new Error('the index page has no <html> tag to mark');
  const headers = new Headers(sent);
  headers.delete('Content-Encoding');
  headers.delete('Content-Length');
  return new Response(marked, { headers });
}

/**
 * Keeps this page's build whole, then deletes every other. Nothing is written until every file is in hand, and the page
 * goes in last, so a page closed or cut off partway leaves the copy from before. False when the server has moved on to
 * another build than the one running, whose files this page cannot vouch for: its own page keeps it.
 */
async function keep(entry: string): Promise<boolean> {
  const response = await fetched(COPY_PAGE, { cache: 'no-store' });
  const html = await response.text();
  const served = builtEntry(html);
  if (served !== entry) {
    log(`not keeping ${entry}: the server now serves ${served ?? 'a page with no built entry'}`);
    return false;
  }
  const page = asCopy(html, response.headers);
  const cache = await caches.open(COPY_PREFIX + entry);
  const files = [...new Set([...filesNamed(html), ...loaded(performance.getEntriesByType('resource'))])].filter(isKept);
  // Clerk changes its scripts under the same address, so those are kept afresh each time, all together.
  const fresh = await Promise.all(files.map(async (file) => (isBuilt(file) && (await match(cache, file)) ? null : ([file, await fetched(file)] as const))));
  for (const each of fresh) if (each) await cache.put(...each);
  await cache.put(COPY_PAGE, page);
  await dropCopiesBut(entry);
  log(`kept ${entry} with ${files.length} files`);
  return true;
}

/** Deletes the copy of every build but this one, and says whether there was any. */
async function dropCopiesBut(entry: string | null): Promise<boolean> {
  const others = (await caches.keys()).filter((name) => name.startsWith(COPY_PREFIX) && name !== COPY_PREFIX + entry);
  await Promise.all(others.map((name) => caches.delete(name)));
  return others.length > 0;
}

/** Adds what the page loads after it was kept, such as the code of a screen opened later, while its copy is the one kept. */
function keepWhatLoadsLater(entry: string) {
  const name = COPY_PREFIX + entry;
  const add = async (file: string) => {
    try {
      // Gone once another window kept a newer build; opening it would make it again, without its page.
      if (!(await caches.has(name))) return;
      const cache = await caches.open(name);
      if (await match(cache, file)) return;
      await cache.put(file, await fetched(file));
      log(`added ${file}`);
    } catch (error) {
      log(`could not add ${file}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const seen = new Set<string>();
  new PerformanceObserver((list) => {
    for (const file of loaded(list.getEntries())) {
      if (seen.has(file) || !isKept(file)) continue;
      seen.add(file);
      void add(file);
    }
  }).observe({ type: 'resource', buffered: true });
}
