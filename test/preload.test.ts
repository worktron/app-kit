import { expect, test, setSystemTime } from 'bun:test';
import { LEAVING_MS } from '../web/leaving';
import { reloadOnFailedLoad, RELOAD_GUARD_MS } from '../web/preload';
import type { KeyValueStore } from '../web/storage';

function memory(): KeyValueStore {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
  };
}

const failedLoad = () => new Event('vite:preloadError', { cancelable: true });

test('a screen whose code fails to load reloads the page once, and a second failure right after shows instead', () => {
  const win = new EventTarget();
  const store = memory();
  let reloads = 0;
  reloadOnFailedLoad({ win, store: () => store, reload: () => reloads++ });

  const first = failedLoad();
  win.dispatchEvent(first);
  expect(reloads).toBe(1);
  expect(first.defaultPrevented).toBe(true);

  // The same tab after the reload, still failing: not a deploy, so the error goes on to the error boundary.
  const second = failedLoad();
  win.dispatchEvent(second);
  expect(reloads).toBe(1);
  expect(second.defaultPrevented).toBe(false);
});

test('a failure long after the last reload reloads again', () => {
  const win = new EventTarget();
  const store = memory();
  store.setItem('app-kit.preloadReloadAt', String(Date.now() - RELOAD_GUARD_MS - 1));
  let reloads = 0;
  reloadOnFailedLoad({ win, store: () => store, reload: () => reloads++ });
  win.dispatchEvent(failedLoad());
  expect(reloads).toBe(1);
});

/** A window with the Navigation API, as Safari and Chrome have it. */
const browserWindow = () => Object.assign(new EventTarget(), { navigation: new EventTarget() });

/** The Navigation API's event for a move to another page, or for what `over` says. */
const navigate = (over: { sameDocument?: boolean; downloadRequest?: string | null } = {}) =>
  Object.assign(new Event('navigate', { cancelable: true }), { destination: { sameDocument: over.sameDocument ?? false }, downloadRequest: over.downloadRequest ?? null });

/** Watches a window, does `before` to it, then fails a screen's code: how often the page reloaded, and the event. */
function failsAfter(before: (win: ReturnType<typeof browserWindow>) => void) {
  const win = browserWindow();
  const store = memory();
  let reloads = 0;
  const quiet = console.info;
  console.info = () => {};
  const stop = reloadOnFailedLoad({ win, store: () => store, reload: () => reloads++ });
  try {
    before(win);
    const event = failedLoad();
    win.dispatchEvent(event);
    return { reloads, defaultPrevented: event.defaultPrevented };
  } finally {
    stop();
    console.info = quiet;
  }
}

test('a page being left for another never reloads, as a Mac says it is being left and as an iPhone does', () => {
  expect(failsAfter((win) => win.dispatchEvent(new Event('beforeunload')))).toEqual({ reloads: 0, defaultPrevented: false });
  expect(failsAfter((win) => win.navigation.dispatchEvent(navigate()))).toEqual({ reloads: 0, defaultPrevented: false });
});

test('a move within the page, or a file downloaded, is not leaving it', () => {
  expect(failsAfter((win) => win.navigation.dispatchEvent(navigate({ sameDocument: true }))).reloads).toBe(1);
  expect(failsAfter((win) => win.navigation.dispatchEvent(navigate({ downloadRequest: 'list.csv' }))).reloads).toBe(1);
});

for (const act of ['click', 'keydown', 'popstate', 'pageshow'])
  test(`a leaving that was called off ends at the next ${act}, so code that is really gone reloads the page again`, () => {
    const after = failsAfter((win) => {
      win.dispatchEvent(new Event('beforeunload'));
      win.dispatchEvent(new Event(act));
    });
    expect(after.reloads).toBe(1);
  });

test('a move the app cancels is not leaving, even when it cancels after the kit heard it', () => {
  const after = failsAfter((win) => {
    win.navigation.addEventListener('navigate', (event) => event.preventDefault());
    win.navigation.dispatchEvent(navigate());
  });
  expect(after.reloads).toBe(1);
});

test('a leaving that never ends and sends no sign of it stops counting after a minute', () => {
  try {
    const after = failsAfter((win) => {
      setSystemTime(new Date('2026-01-01T12:00:00Z'));
      win.dispatchEvent(new Event('beforeunload'));
      setSystemTime(new Date(Date.now() + LEAVING_MS));
    });
    expect(after.reloads).toBe(1);
  } finally {
    setSystemTime();
  }
});
