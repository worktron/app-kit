import { afterEach, expect, mock, spyOn, test, jest } from 'bun:test';
import { MenuItem, Select, TextField } from '@mui/material';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { markReachable, markUnreachable, resetConnection } from '../web/connection';
import { NewBuildLine } from '../web/lines';
import { LEAVING_MS, watchLeaving } from '../web/leaving';
import { builtEntry, forgetNewBuild, holdNewBuild, IDLE_MS, isNewBuild, loadWaitingBuild, lookForNewBuild, runningEntry, unsavedInput, useNewBuild, watchChoices } from '../web/new-build';
import { pageRuns } from './dom';

const realFetch = globalThis.fetch;

afterEach(() => {
  cleanup();
  forgetNewBuild();
  resetConnection();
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

test("the copy of a multi-line field MUI measures its height with is nobody's text, and a read-only one in reach still is", () => {
  document.body.innerHTML = '<textarea></textarea><textarea aria-hidden="true" readonly tabindex="-1">x</textarea>';
  expect(unsavedInput()).toBe(false);
  document.querySelector('textarea')!.value = 'half a note';
  expect(unsavedInput()).toBe(true);
  for (const inReach of ['readonly', 'aria-hidden="true" tabindex="-1"', 'aria-hidden="true" readonly']) {
    document.body.innerHTML = `<textarea ${inReach}>half a note</textarea>`;
    expect(unsavedInput()).toBe(true);
  }
});

test('a field whose words the app keeps elsewhere holds nothing back, marked on it or on what is around it', () => {
  const stop = watchChoices();
  try {
    document.body.innerHTML =
      '<input type="date" value="2026-11-11" data-kept-elsewhere><form data-kept-elsewhere="true"><textarea>a draft</textarea><input type="checkbox" id="kept"></form>';
    document.getElementById('kept')!.dispatchEvent(new Event('change', { bubbles: true }));
    expect(unsavedInput()).toBe(false);
    // React writes a false value out as the word, which marks nothing.
    document.body.innerHTML = '<textarea data-kept-elsewhere="false">half a note</textarea>';
    expect(unsavedInput()).toBe(true);
    document.body.innerHTML = '<textarea data-kept-elsewhere>a draft</textarea><textarea>half a note</textarea>';
    expect(unsavedInput()).toBe(true);
  } finally {
    stop();
  }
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

/** A settings page's drop-down menu, MUI's own, as the Text size and Appearance rows draw theirs. */
function Menu({ value, multiple }: { value?: string; multiple?: boolean }) {
  return (
    <Select {...(value === undefined ? { defaultValue: multiple ? ['same'] : 'same' } : { value })} multiple={multiple} inputProps={{ 'aria-label': 'Appearance' }}>
      <MenuItem value="same">Same as the device</MenuItem>
      <MenuItem value="light">Light</MenuItem>
      <MenuItem value="dark">Dark</MenuItem>
    </Select>
  );
}

/** Runs `body` with the person's choices watched, as useNewBuild watches them. */
async function watched(body: () => Promise<void>) {
  const stop = watchChoices();
  try {
    await body();
  } finally {
    stop();
  }
}
/** After every timer already due, so what a press noted has been noted. */
const later = () => act(() => new Promise<void>((resolve) => setTimeout(resolve)));
const menu = () => screen.getByRole('combobox');
const option = (name: string) => screen.getByRole('option', { name });
/** A mouse's press and release, which is also how a browser reports a tap once the finger is up. */
const press = (target: Element) => {
  fireEvent.mouseDown(target);
  fireEvent.mouseUp(target);
  fireEvent.click(target);
};
const tap = (target: Element) => {
  fireEvent.touchStart(target);
  fireEvent.touchEnd(target);
  press(target);
};

test('a drop-down menu nobody touched holds nothing back, nor does one opened and left as it was', async () => {
  await watched(async () => {
    const { rerender } = render(<Menu value="same" />);
    expect(unsavedInput()).toBe(false);
    press(menu());
    press(option('Same as the device'));
    await later();
    expect(unsavedInput()).toBe(false);
    fireEvent.keyDown(menu(), { key: 'ArrowDown' });
    fireEvent.keyDown(option('Same as the device'), { key: 'Escape' });
    await later();
    expect(unsavedInput()).toBe(false);
    // The app's own change, as when the server's answer comes in, is nobody's choice.
    rerender(<Menu value="dark" />);
    await later();
    expect(unsavedInput()).toBe(false);
  });
});

test('text typed beside a menu nobody touched still holds the reload back', () => {
  render(
    <>
      <Menu />
      <textarea aria-label="Note" />
    </>,
  );
  expect(unsavedInput()).toBe(false);
  fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'half a note' } });
  expect(unsavedInput()).toBe(true);
});

const ways: [string, () => void][] = [
  ['by mouse', () => (press(menu()), press(option('Dark')))],
  ['by mouse, held down on the menu and let go on an option', () => (fireEvent.mouseDown(menu()), fireEvent.click(option('Dark')))],
  ['by touch', () => (tap(menu()), tap(option('Dark')))],
  ['by Enter', () => (fireEvent.keyDown(menu(), { key: 'Enter' }), fireEvent.keyDown(option('Dark'), { key: 'Enter' }))],
  ['by Space', () => (fireEvent.keyDown(menu(), { key: ' ' }), fireEvent.keyDown(option('Dark'), { key: ' ' }))],
  ['by its first letter, with the menu closed', () => (act(() => menu().focus()), fireEvent.keyDown(menu(), { key: 'd' }))],
];
for (const [how, choose] of ways)
  test(`an option the person chose ${how} holds the reload back, as a plain select they changed does`, async () => {
    await watched(async () => {
      render(<Menu />);
      choose();
      // Asked at once, before any timer runs, and after.
      expect(unsavedInput()).toBe(true);
      await later();
      expect(menu().textContent).toBe('Dark');
      expect(unsavedInput()).toBe(true);
      cleanup();
      expect(unsavedInput()).toBe(false);
    });
  });

test('a menu that takes several options holds the reload back once one is added, while still open', async () => {
  await watched(async () => {
    render(<Menu multiple />);
    expect(unsavedInput()).toBe(false);
    press(menu());
    press(option('Dark'));
    await later();
    expect(unsavedInput()).toBe(true);
  });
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

test('a hidden page with an empty multi-line field loads the newer build, and one with a word in the field does not', async () => {
  await withNewerBuildServed(async (reload) => {
    const { result } = renderHook(() => useNewBuild());
    lookForNewBuild();
    await waitFor(() => expect(result.current).toBe(true));
    render(<TextField label="Plan" multiline minRows={2} />);
    const field = screen.getByLabelText('Plan') as HTMLTextAreaElement;
    // MUI's copy, which it measures with, holds a letter.
    expect((field.nextElementSibling as HTMLTextAreaElement).value).toBe('x');
    fireEvent.change(field, { target: { value: 'water' } });
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(reload).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: '' } });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(reload).toHaveBeenCalledTimes(1);
  });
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

test('a function the app gives is asked only once nothing else stands in the way, and its no is the last word before the load', async () => {
  await withNewerBuildServed(async (reload) => {
    const { result } = renderHook(() => useNewBuild());
    lookForNewBuild();
    await waitFor(() => expect(result.current).toBe(true));
    let saving = true;
    const held = mock(() => saving);
    const letGo = holdNewBuild(held);
    const hide = () => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    // Typed text and a hold in place each keep the page by themselves, so the function is not asked.
    document.body.innerHTML = '<textarea>half a note</textarea>';
    hide();
    document.body.innerHTML = '';
    const recording = holdNewBuild();
    hide();
    expect(loadWaitingBuild()).toBe(false);
    recording();
    expect(held).not.toHaveBeenCalled();
    // Asked now, it holds both loads.
    hide();
    expect(loadWaitingBuild()).toBe(false);
    expect(held).toHaveBeenCalledTimes(2);
    expect(reload).not.toHaveBeenCalled();
    saving = false;
    hide();
    expect(held).toHaveBeenCalledTimes(3);
    expect(reload).toHaveBeenCalledTimes(1);
    letGo();
    expect(loadWaitingBuild()).toBe(true);
    expect(held).toHaveBeenCalledTimes(3);
  });
});

test('a function that throws keeps the page, and says so', async () => {
  await withNewerBuildServed(async (reload) => {
    const { result } = renderHook(() => useNewBuild());
    lookForNewBuild();
    await waitFor(() => expect(result.current).toBe(true));
    const error = console.error;
    const said = mock(() => {});
    console.error = said;
    try {
      holdNewBuild(() => {
        throw new Error('no storage');
      });
      expect(loadWaitingBuild()).toBe(false);
    } finally {
      console.error = error;
    }
    expect(said).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });
});

/** Says the browser has no connection, or has one again, as navigator.onLine does. */
function browserOnline(online: boolean) {
  Object.defineProperty(navigator, 'onLine', { value: online, configurable: true });
}

test('with no connection a move stays in place and logs why, and the first move once it is back loads the newer build', async () => {
  await withNewerBuildServed(async (reload) => {
    const said: unknown[] = [];
    console.info = (line: unknown) => said.push(line);
    const { result } = renderHook(() => useNewBuild());
    lookForNewBuild();
    await waitFor(() => expect(result.current).toBe(true));
    const inPlace = `[app-kit] a newer build waits, offline: moving to ${window.location.pathname + window.location.search} in place`;
    try {
      browserOnline(false);
      expect(loadWaitingBuild()).toBe(false);
      expect(said).toEqual([inPlace]);
      // The browser has a network, but the server did not answer the page's last request.
      browserOnline(true);
      markUnreachable();
      expect(loadWaitingBuild()).toBe(false);
      expect(said).toEqual([inPlace, inPlace]);
      expect(reload).not.toHaveBeenCalled();
      markReachable();
      expect(loadWaitingBuild()).toBe(true);
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      delete (navigator as { onLine?: unknown }).onLine;
    }
  });
});

for (const [how, answer] of [
  ['no answer', () => Promise.reject(new TypeError('Failed to fetch'))],
  ['a 502 from a proxy', () => Promise.resolve(new Response('', { status: 502 }))],
] as const)
  test(`after a look that got ${how}, a move stays in place and looks again, and loads the newer build once the server is back`, async () => {
    await withNewerBuildServed(async (reload) => {
      const { result } = renderHook(() => useNewBuild());
      lookForNewBuild();
      await waitFor(() => expect(result.current).toBe(true));
      const served = globalThis.fetch;
      const failing = mock(answer);
      globalThis.fetch = failing as unknown as typeof fetch;
      lookForNewBuild();
      // The answer is ready at once, so the look has ended by the next turn of the event loop.
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(loadWaitingBuild()).toBe(false);
      expect(failing).toHaveBeenCalledTimes(2);
      expect(reload).not.toHaveBeenCalled();
      await new Promise((resolve) => setTimeout(resolve, 0));
      globalThis.fetch = served;
      // The first move after the server is back still opens in place, and its look finds the server answering.
      expect(loadWaitingBuild()).toBe(false);
      await waitFor(() => expect(loadWaitingBuild()).toBe(true));
      expect(reload).toHaveBeenCalledTimes(1);
    });
  });

test('a look answered late does not hide that a newer one got no answer', async () => {
  await withNewerBuildServed(async (reload) => {
    const { result } = renderHook(() => useNewBuild());
    lookForNewBuild();
    await waitFor(() => expect(result.current).toBe(true));
    const page = await (await globalThis.fetch('/')).text();
    let answerLate: (answer: Response) => void = () => {};
    globalThis.fetch = mock(() => new Promise<Response>((resolve) => (answerLate = resolve))) as unknown as typeof fetch;
    lookForNewBuild();
    globalThis.fetch = mock(() => Promise.reject(new TypeError('Failed to fetch'))) as unknown as typeof fetch;
    lookForNewBuild();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const late = new Response(page);
    const read = spyOn(late, 'text');
    answerLate(late);
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    await read.mock.results[0]!.value;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(loadWaitingBuild()).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});

test('a look that got no answer counts while a newer one still waits for its own', async () => {
  await withNewerBuildServed(async (reload) => {
    const { result } = renderHook(() => useNewBuild());
    lookForNewBuild();
    await waitFor(() => expect(result.current).toBe(true));
    let fail: (reason: Error) => void = () => {};
    globalThis.fetch = mock(() => new Promise<Response>((_resolve, reject) => (fail = reject))) as unknown as typeof fetch;
    lookForNewBuild();
    globalThis.fetch = mock(() => new Promise<Response>(() => {})) as unknown as typeof fetch;
    lookForNewBuild();
    fail(new TypeError('Failed to fetch'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(loadWaitingBuild()).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});

test('with no connection a page hidden or left idle keeps its screen, and loads the newer build once it is back', async () => {
  await withNewerBuildServed(async (reload) => {
    let unmount = () => {};
    try {
      const page = renderHook((reloadsItself: boolean) => useNewBuild({ reloadsItself }), { initialProps: false });
      unmount = page.unmount;
      lookForNewBuild();
      await waitFor(() => expect(page.result.current).toBe(true));
      // The idle time starts and ends on the fake clock, as in the test of a page being left below.
      jest.useFakeTimers();
      page.rerender(true);
      browserOnline(false);
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      jest.advanceTimersByTime(IDLE_MS);
      expect(reload).not.toHaveBeenCalled();
      browserOnline(true);
      jest.advanceTimersByTime(IDLE_MS);
      expect(reload).toHaveBeenCalledTimes(1);
      document.dispatchEvent(new Event('visibilitychange'));
      expect(reload).toHaveBeenCalledTimes(2);
    } finally {
      unmount();
      jest.useRealTimers();
      delete (navigator as { onLine?: unknown }).onLine;
    }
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
