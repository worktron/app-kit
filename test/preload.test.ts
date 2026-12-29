import { afterAll, afterEach, beforeAll, expect, test, setSystemTime } from 'bun:test';
import { afterFailure, forgetReload, RELOAD_GUARD_MS } from '../web/crash-reload';
import { LEAVING_MS } from '../web/leaving';
import { holdNewBuild, unsavedInput } from '../web/new-build';
import { reloadOnFailedLoad } from '../web/preload';
import type { KeyValueStore } from '../web/storage';

const OLDER = '/assets/index-older.js';
const NEWER = '/assets/index-newer.js';

// The simulated page is a built one, running the older build.
const script = document.createElement('script');
script.type = 'module';
script.src = OLDER;
beforeAll(() => document.head.append(script));
afterAll(() => script.remove());
afterEach(forgetReload);

function memory(): KeyValueStore {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
  };
}

/** A window with the Navigation API, as Safari and Chrome have it. */
const browserWindow = () => Object.assign(new EventTarget(), { navigation: new EventTarget() });

/** The Navigation API's event for a move to another page, or for what `over` says. */
const navigate = (over: { sameDocument?: boolean; downloadRequest?: string | null } = {}) =>
  Object.assign(new Event('navigate', { cancelable: true }), { destination: { sameDocument: over.sameDocument ?? false }, downloadRequest: over.downloadRequest ?? null });

/**
 * Watches a window, does `before` to it, then fails `files` of a screen's code at once with the server serving what
 * `look` answers, and waits for the page's decision, which it logs before it acts: how often it reloaded, what it said,
 * and how often it asked the server.
 */
async function failsAfter(
  before: (win: ReturnType<typeof browserWindow>) => void = () => {},
  { look = () => Promise.resolve<string | null>(NEWER), store = memory(), files = 1 }: { look?: () => Promise<string | null>; store?: KeyValueStore; files?: number } = {},
) {
  const win = browserWindow();
  let reloads = 0;
  let asked = 0;
  const said: string[] = [];
  const log = console.info;
  const decided = new Promise<void>((resolve) => {
    console.info = (line: string) => {
      said.push(line);
      resolve();
    };
  });
  const stop = reloadOnFailedLoad({ win, store: () => store, look: () => (asked++, look()), reload: () => reloads++ });
  try {
    before(win);
    const events = Array.from({ length: files }, () => new Event('vite:preloadError', { cancelable: true }));
    for (const event of events) win.dispatchEvent(event);
    // The error always goes on to whatever asked for the code.
    expect(events.some((event) => event.defaultPrevented)).toBe(false);
    await decided;
    // The reload, when there is one, comes in the same step as its line.
    await Promise.resolve();
    return { reloads, asked, said };
  } finally {
    stop();
    console.info = log;
  }
}

test('a screen whose code is gone after a deploy reloads the page once, and a second failure on the build it landed on does not', async () => {
  const store = memory();
  expect(await failsAfter(undefined, { store })).toEqual({
    reloads: 1,
    asked: 1,
    said: [`[app-kit] screen code failed to load on an older build, reloading: the server serves a newer build, ${NEWER}`],
  });
  // A cache answered the reload with the older page, a fresh page whose code is still gone: the error boundary shows it.
  forgetReload();
  expect(await failsAfter(undefined, { store })).toEqual({
    reloads: 0,
    asked: 1,
    said: [`[app-kit] screen code failed to load, not reloading: the page already reloaded once toward ${NEWER}`],
  });
});

test('a failure long after the last reload reloads onto a build deployed since', async () => {
  const store = memory();
  store.setItem('app-kit.crashReload', JSON.stringify({ to: OLDER, at: Date.now() - RELOAD_GUARD_MS - 1 }));
  expect((await failsAfter(undefined, { store })).reloads).toBe(1);
});

test('the crash a failed load brings on shares its reload, so the page reloads once and never shows the crash', async () => {
  let reloads = 0;
  const store = memory();
  const options = { store: () => store, look: () => Promise.resolve<string | null>(NEWER), reload: () => reloads++ };
  const log = console.info;
  console.info = () => {};
  const win = browserWindow();
  const stop = reloadOnFailedLoad({ win, ...options });
  try {
    win.dispatchEvent(new Event('vite:preloadError'));
    expect(await afterFailure('crash', options)).toBe(true);
    // A crash drawn only after the reload was asked for is told the same.
    expect(await afterFailure('crash', options)).toBe(true);
  } finally {
    stop();
    console.info = log;
  }
  expect(reloads).toBe(1);
});

test('several files of one screen failing at once ask the server once and reload once', async () => {
  expect(await failsAfter(undefined, { files: 3 })).toMatchObject({ reloads: 1, asked: 1 });
});

test('typed text does not hold the reload back, since a move to another screen leaves it too', async () => {
  const field = document.createElement('textarea');
  document.body.append(field);
  field.value = 'half a note';
  try {
    expect(unsavedInput()).toBe(true);
    expect((await failsAfter()).reloads).toBe(1);
  } finally {
    field.remove();
  }
});

test('a hold of the app\'s keeps the page when a screen\'s code is gone after a deploy, and letting it go reloads again', async () => {
  const recording = holdNewBuild();
  try {
    expect(await failsAfter()).toEqual({
      reloads: 0,
      asked: 1,
      said: ['[app-kit] screen code failed to load, not reloading: the app holds back every load of a newer build (holdNewBuild)'],
    });
  } finally {
    recording();
  }
  expect((await failsAfter()).reloads).toBe(1);
});

test('a download cancelled while the server serves this same build never reloads, whatever the page was told', async () => {
  expect(await failsAfter(undefined, { look: () => Promise.resolve(OLDER) })).toMatchObject({
    reloads: 0,
    said: [`[app-kit] screen code failed to load, not reloading: the server serves this build, ${OLDER}`],
  });
});

test('a server that cannot be reached, or whose page names no build, does not reload', async () => {
  expect(await failsAfter(undefined, { look: () => Promise.reject(new TypeError('Load failed')) })).toMatchObject({
    reloads: 0,
    said: ['[app-kit] screen code failed to load, not reloading: the server did not say which build it serves'],
  });
  expect(await failsAfter(undefined, { look: () => Promise.resolve(null) })).toMatchObject({
    reloads: 0,
    said: ['[app-kit] screen code failed to load, not reloading: the index page the server sent names no built entry'],
  });
});

test('a page being left for another never reloads onto a newer build, as a Mac says it is being left and as an iPhone does', async () => {
  const said = ['[app-kit] screen code failed to load, not reloading: the page is being left'];
  expect(await failsAfter((win) => win.dispatchEvent(new Event('beforeunload')))).toMatchObject({ reloads: 0, said });
  expect(await failsAfter((win) => win.navigation.dispatchEvent(navigate()))).toMatchObject({ reloads: 0, said });
});

test('a move within the page, or a file downloaded, is not leaving it', async () => {
  expect((await failsAfter((win) => win.navigation.dispatchEvent(navigate({ sameDocument: true })))).reloads).toBe(1);
  forgetReload();
  expect((await failsAfter((win) => win.navigation.dispatchEvent(navigate({ downloadRequest: 'list.csv' })))).reloads).toBe(1);
});

for (const act of ['click', 'keydown', 'popstate', 'pageshow'])
  test(`a leaving that was called off ends at the next ${act}, so code that is really gone reloads the page again`, async () => {
    const after = await failsAfter((win) => {
      win.dispatchEvent(new Event('beforeunload'));
      win.dispatchEvent(new Event(act));
    });
    expect(after.reloads).toBe(1);
  });

test('a move the app cancels is not leaving, even when it cancels after the kit heard it', async () => {
  const after = await failsAfter((win) => {
    win.navigation.addEventListener('navigate', (event) => event.preventDefault());
    win.navigation.dispatchEvent(navigate());
  });
  expect(after.reloads).toBe(1);
});

test('a leaving that never ends and sends no sign of it stops counting after a minute', async () => {
  try {
    const after = await failsAfter((win) => {
      setSystemTime(new Date('2026-01-01T12:00:00Z'));
      win.dispatchEvent(new Event('beforeunload'));
      setSystemTime(new Date(Date.now() + LEAVING_MS));
    });
    expect(after.reloads).toBe(1);
  } finally {
    setSystemTime();
  }
});
