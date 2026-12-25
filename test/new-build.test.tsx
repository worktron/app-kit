import { afterEach, expect, mock, test, jest } from 'bun:test';
import { cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { NewBuildLine } from '../web/lines';
import { LEAVING_MS, watchLeaving } from '../web/leaving';
import { builtEntry, forgetNewBuild, holdNewBuild, IDLE_MS, isNewBuild, loadWaitingBuild, lookForNewBuild, runningEntry, unsavedInput, useNewBuild, watchChoices } from '../web/new-build';
import { pageRuns } from './dom';

const realFetch = globalThis.fetch;

afterEach(() => {
  cleanup();
  forgetNewBuild();
  globalThis.fetch = realFetch;
  document.body.innerHTML = '';
  pageRuns(null);
});

test('the built entry is the module script under /assets an index page names', () => {
  const html = '<head><script type="module" crossorigin src="/assets/index-Ab12.js"></script></head>';
  expect(builtEntry(html)).toBe('/assets/index-Ab12.js');
  expect(builtEntry('<script type="module" src="/src/main.tsx"></script>')).toBeNull();
});

test('the running entry is read from the page itself', () => {
  pageRuns('/assets/index-Ab12.js');
  expect(runningEntry()).toBe('/assets/index-Ab12.js');
  pageRuns('/src/main.tsx');
  expect(runningEntry()).toBeNull();
});

test('a new build is a different built entry, never a page from the dev server', () => {
  expect(isNewBuild('/assets/a.js', '/assets/b.js')).toBe(true);
  expect(isNewBuild('/assets/a.js', '/assets/a.js')).toBe(false);
  expect(isNewBuild(null, '/assets/b.js')).toBe(false);
  expect(isNewBuild('/assets/a.js', null)).toBe(false);
});

test('a field with text in it holds back the reload that loses it', () => {
  document.body.innerHTML = '<input type="text" id="title"><textarea></textarea><input type="checkbox">';
  expect(unsavedInput()).toBe(false);
  (document.getElementById('title') as HTMLInputElement).value = 'Call the dentist';
  expect(unsavedInput()).toBe(true);
  // A number, a date or a phone number is as much typed as text.
  document.body.innerHTML = '<input type="number" value="42"><input type="checkbox" value="on">';
  expect(unsavedInput()).toBe(true);
});

test('a choice the person changed holds back the reload, and one only shown does not', () => {
  const stop = watchChoices();
  try {
    document.body.innerHTML = '<input type="checkbox" id="done"><select id="list"><option>Home</option><option>Work</option></select>';
    expect(unsavedInput()).toBe(false);
    const list = document.getElementById('list') as HTMLSelectElement;
    list.value = 'Work';
    list.dispatchEvent(new Event('change', { bubbles: true }));
    expect(unsavedInput()).toBe(true);
    // Gone from the page with its screen, the choice holds nothing back.
    list.remove();
    expect(unsavedInput()).toBe(false);
    (document.getElementById('done') as HTMLInputElement).click();
    expect(unsavedInput()).toBe(true);
  } finally {
    stop();
  }
});

test('a pull to refresh looks for a newer build at once, without the minute between looks', async () => {
  pageRuns('/assets/index-a.js');
  const looked = mock(async () => new Response('<script type="module" src="/assets/index-b.js"></script>'));
  globalThis.fetch = looked as unknown as typeof fetch;
  const { result } = renderHook(() => useNewBuild());
  // Back in front within the minute since the page loaded: no look.
  window.dispatchEvent(new Event('focus'));
  expect(looked).not.toHaveBeenCalled();
  lookForNewBuild();
  await waitFor(() => expect(result.current).toBe(true));
  expect(looked).toHaveBeenCalledTimes(1);
});

test('a hidden page with a newer build reloads by itself, but never over typed text', async () => {
  pageRuns('/assets/index-a.js');
  globalThis.fetch = mock(async () => new Response('<script type="module" src="/assets/index-b.js"></script>')) as unknown as typeof fetch;
  const reload = mock(() => {});
  Object.defineProperty(window.location, 'reload', { value: reload, configurable: true });
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  try {
    const { result } = renderHook(() => useNewBuild());
    lookForNewBuild();
    await waitFor(() => expect(result.current).toBe(true));
    document.body.innerHTML = '<textarea>half a note</textarea>';
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(reload).not.toHaveBeenCalled();
    // Nothing typed any more: hidden again, it loads the newer build.
    document.body.innerHTML = '<textarea></textarea>';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(reload).toHaveBeenCalledTimes(1);
  } finally {
    delete (window.location as { reload?: unknown }).reload;
    delete (document as { visibilityState?: unknown }).visibilityState;
  }
});

test('an app whose view a reload would lose turns the reload by itself off, and keeps the line', async () => {
  pageRuns('/assets/index-a.js');
  globalThis.fetch = mock(async () => new Response('<script type="module" src="/assets/index-b.js"></script>')) as unknown as typeof fetch;
  const reload = mock(() => {});
  Object.defineProperty(window.location, 'reload', { value: reload, configurable: true });
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  try {
    const { result } = renderHook(() => useNewBuild({ reloadsItself: false }));
    // The kit's own line, which an app may draw beside its use of the hook, takes the same option.
    render(<NewBuildLine appName="Atlas" reloadsItself={false} />);
    lookForNewBuild();
    await waitFor(() => expect(result.current).toBe(true));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Atlas has changed since this page loaded.'));
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(reload).not.toHaveBeenCalled();
  } finally {
    delete (window.location as { reload?: unknown }).reload;
    delete (document as { visibilityState?: unknown }).visibilityState;
  }
});

/** A page on build a whose server now serves build b, with the page's reload counted, for `body` to run in. */
async function withNewerBuildServed(body: (reload: ReturnType<typeof mock>) => Promise<void>) {
  pageRuns('/assets/index-a.js');
  globalThis.fetch = mock(async () => new Response('<script type="module" src="/assets/index-b.js"></script>')) as unknown as typeof fetch;
  const reload = mock(() => {});
  Object.defineProperty(window.location, 'reload', { value: reload, configurable: true });
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  const info = console.info;
  console.info = () => {};
  try {
    await body(reload);
  } finally {
    console.info = info;
    delete (window.location as { reload?: unknown }).reload;
    delete (document as { visibilityState?: unknown }).visibilityState;
  }
}

test('a move to another screen loads a newer build once one is found, even over text in the fields', async () => {
  await withNewerBuildServed(async (reload) => {
    const { result } = renderHook(() => useNewBuild());
    // Nothing found yet: the app draws the next screen in place.
    expect(loadWaitingBuild()).toBe(false);
    lookForNewBuild();
    await waitFor(() => expect(result.current).toBe(true));
    // The screen being left holds a note, which an in-place move would throw away as well.
    document.body.innerHTML = '<textarea>half a note</textarea>';
    expect(loadWaitingBuild()).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

test('a page from the dev server never finds a newer build, so a move never loads', async () => {
  await withNewerBuildServed(async (reload) => {
    pageRuns('/src/main.tsx');
    renderHook(() => useNewBuild());
    lookForNewBuild();
    await Promise.resolve();
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(loadWaitingBuild()).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});

test('while the app holds, a newer build loads neither on a move nor while hidden, and loads once every hold is let go', async () => {
  await withNewerBuildServed(async (reload) => {
    const { result } = renderHook(() => useNewBuild());
    lookForNewBuild();
    await waitFor(() => expect(result.current).toBe(true));
    const recording = holdNewBuild();
    const saving = holdNewBuild();
    expect(loadWaitingBuild()).toBe(false);
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(reload).not.toHaveBeenCalled();
    // Let go twice, the second time does nothing: the other hold is still in place.
    recording();
    recording();
    expect(loadWaitingBuild()).toBe(false);
    saving();
    expect(loadWaitingBuild()).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

test('a page being left for another never loads a newer build by itself, since that would cancel the move', async () => {
  await withNewerBuildServed(async (reload) => {
    const win = new EventTarget();
    const stop = watchLeaving(win);
    try {
      const { result } = renderHook(() => useNewBuild());
      lookForNewBuild();
      await waitFor(() => expect(result.current).toBe(true));
      win.dispatchEvent(new Event('beforeunload'));
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      expect(reload).not.toHaveBeenCalled();
      // The move was called off, so the page hidden again loads the newer build.
      win.dispatchEvent(new Event('pageshow'));
      document.dispatchEvent(new Event('visibilitychange'));
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      stop();
    }
  });
});

test('a page nobody touches loads no newer build while it is being left, and does once the leaving no longer counts', async () => {
  await withNewerBuildServed(async (reload) => {
    const win = new EventTarget();
    const stop = watchLeaving(win);
    let unmount = () => {};
    try {
      const page = renderHook((reloadsItself: boolean) => useNewBuild({ reloadsItself }), { initialProps: false });
      unmount = page.unmount;
      lookForNewBuild();
      await waitFor(() => expect(page.result.current).toBe(true));
      // The idle time starts and ends on the fake clock: one begun on the real clock could not be cleared under the fake
      // one, and would run on into the next file, whose tests wait for every timer to finish.
      jest.useFakeTimers();
      page.rerender(true);
      // A key press starts the wait again: without that, the page would load the newer build before it is left below.
      jest.advanceTimersByTime(LEAVING_MS);
      window.dispatchEvent(new Event('keydown'));
      jest.advanceTimersByTime(IDLE_MS - LEAVING_MS / 2);
      win.dispatchEvent(new Event('beforeunload'));
      jest.advanceTimersByTime(LEAVING_MS / 2);
      expect(reload).not.toHaveBeenCalled();
      jest.advanceTimersByTime(IDLE_MS);
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      unmount();
      jest.useRealTimers();
      stop();
    }
  });
});
