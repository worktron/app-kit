/*
 * The app's one update line (tauri/window/lines.tsx): which update it offers when the site has a newer deploy, the Mac
 * window has found a release, or a newer build of the app is installed, alone or together; what it says for each, in
 * an app and in a browser tab; and what its button does.
 */
import { afterEach, beforeEach, expect, mock, test } from 'bun:test';
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { NewBuildLine, UPDATE_LINE_HEIGHT } from '../web/lines';
import { PROVIDER_LOAD_WAIT_MS, SIGN_IN_NOT_LOADED, SIGN_OUT_FAILED, SignInGate, useSignOut, type UpdateLineSetting } from '../web/sign-in/SignInGate';
import { standInSignIn } from '../authentication/stand-in';
import { nameApp } from '../web/title';
import { request } from '../web/fetch';
import { forgetNewBuild, holdNewBuild, lookForNewBuild } from '../web/new-build';
import {
  MAY_RESTART,
  NEWER_BUILD_EVENT,
  NEWER_BUILD_FLAG,
  UPDATE_ASKS_FLAG,
  UPDATE_EVENT,
  UPDATE_FLAG,
  UPDATED_EVENT,
  UPDATED_FLAG,
  UpdateLine,
  restartsTheApp,
  updateMessage,
  useUpdate,
} from '../tauri/window';

const page = window as unknown as Record<string, unknown>;
const realFetch = globalThis.fetch;
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';

const tell = (flag: string, event: string, value: unknown) => {
  page[flag] = value;
  window.dispatchEvent(new Event(event));
};
const release = (state: unknown) => tell(UPDATE_FLAG, UPDATE_EVENT, state);
const installed = () => tell(NEWER_BUILD_FLAG, NEWER_BUILD_EVENT, true);

/** Runs the page as the app's Tauri window, on a Mac unless an iPhone's agent is given. */
const inTheApp = (agent = MAC) => {
  Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {}, configurable: true });
  Object.defineProperty(navigator, 'userAgent', { value: agent, configurable: true });
};

/** The page is a built one, and the index page names another build: a newer deploy is waiting. */
const deployed = async () => {
  document.head.innerHTML = '<script type="module" src="/assets/index-a.js"></script>';
  globalThis.fetch = mock(async () => new Response('<script type="module" src="/assets/index-b.js"></script>')) as unknown as typeof fetch;
};

const reload = mock(() => {});
const opened: string[] = [];

beforeEach(() => {
  reload.mockClear();
  opened.length = 0;
  // Every test file shares one page, and the sign-in gate two tests here draw reads its address: one left on the page
  // that signs an app in would have it go there. Set before the address below stands in for the page's own.
  window.history.replaceState(null, '', '/');
  Object.defineProperty(window.location, 'reload', { value: reload, configurable: true });
  Object.defineProperty(window.location, 'href', {
    configurable: true,
    get: () => 'https://app.example.com/',
    set: (to: string) => {
      opened.push(to);
    },
  });
});

afterEach(() => {
  cleanup();
  globalThis.fetch = realFetch;
  document.head.innerHTML = '';
  delete page[UPDATE_FLAG];
  delete page[NEWER_BUILD_FLAG];
  delete page[UPDATE_ASKS_FLAG];
  delete page[UPDATED_FLAG];
  delete page[MAY_RESTART];
  sessionStorage.clear();
  forgetNewBuild();
  delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  delete (navigator as { userAgent?: unknown }).userAgent;
  delete (window.location as { reload?: unknown }).reload;
  delete (window.location as { href?: unknown }).href;
});

test('with nothing newer, the line draws nothing, and a state the page does not know draws nothing either', () => {
  inTheApp();
  render(<UpdateLine appName="Atlas" scheme="com.example.app" />);
  // The line is drawn into the page's body, outside the rendered container, so the whole page is asked.
  expect(screen.queryByRole('status')).toBeNull();
  act(() => release('something newer'));
  expect(screen.queryByRole('status')).toBeNull();
});

test('in the Mac app, a deploy alone is the app\'s update, and Update reloads the page', async () => {
  inTheApp();
  await deployed();
  render(<UpdateLine appName="Atlas" scheme="com.example.app" reloadsItself={false} />);
  act(() => lookForNewBuild());
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Atlas has an update.Update'));
  screen.getByRole('button', { name: 'Update' }).click();
  expect(reload).toHaveBeenCalledTimes(1);
  expect(opened).toEqual([]);
});

test("in a Mac app whose Update asks the releases first, a deploy's Update goes to the app, which installs a release or reloads", async () => {
  inTheApp();
  page[UPDATE_ASKS_FLAG] = true;
  await deployed();
  render(<UpdateLine appName="Atlas" scheme="com.example.app" reloadsItself={false} />);
  act(() => lookForNewBuild());
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Atlas has an update.Update'));
  screen.getByRole('button', { name: 'Update' }).click();
  expect(opened).toEqual(['com.example.app://update']);
  expect(reload).not.toHaveBeenCalled();
});

test('a release found beside a deploy is one line, whose Update installs the release', async () => {
  inTheApp();
  await deployed();
  render(<UpdateLine appName="Atlas" scheme="com.example.app" reloadsItself={false} />);
  act(() => lookForNewBuild());
  await waitFor(() => expect(screen.getByRole('status')).toBeTruthy());
  act(() => release('available'));
  expect(screen.getAllByRole('status')).toHaveLength(1);
  expect(screen.getByRole('status').textContent).toBe('Atlas has an update.Update');
  screen.getByRole('button', { name: 'Update' }).click();
  expect(opened).toEqual(['com.example.app://update']);
  expect(reload).not.toHaveBeenCalled();
});

test('while the release installs the line says so and offers nothing, and a failure offers Try again', () => {
  inTheApp();
  page[UPDATE_FLAG] = 'installing';
  render(<UpdateLine appName="Atlas" scheme="com.example.app" />);
  expect(screen.getByRole('status').textContent).toBe('Updating Atlas. It restarts once the new version is in place.');
  expect(screen.queryByRole('button')).toBeNull();
  act(() => release('failed'));
  expect(screen.getByRole('status').textContent).toBe('Atlas could not update.Try again');
  screen.getByRole('button', { name: 'Try again' }).click();
  expect(opened).toEqual(['com.example.app://update']);
  // Once the window has nothing to offer again, the line goes.
  act(() => release(undefined));
  expect(screen.queryByRole('status')).toBeNull();
});

test('a newer build installed over the running app is its update, and Update restarts into it', () => {
  inTheApp();
  render(<UpdateLine appName="Atlas" scheme="com.example.app" />);
  act(() => installed());
  expect(screen.getByRole('status').textContent).toBe('Atlas has an update.Update');
  act(() => release('available'));
  screen.getByRole('button', { name: 'Update' }).click();
  expect(opened).toEqual(['com.example.app://restart']);
});

test('an install under way comes before a newer build on disk, which the install itself puts there before it restarts', () => {
  inTheApp();
  const { result } = renderHook(() => useUpdate());
  act(() => release('installing'));
  act(() => installed());
  expect(result.current).toBe('installing');
});

test('a deploy reloads the hidden page by itself only while it is the one update', async () => {
  inTheApp();
  await deployed();
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  try {
    page[UPDATE_FLAG] = 'available';
    render(<UpdateLine appName="Atlas" scheme="com.example.app" />);
    act(() => lookForNewBuild());
    await waitFor(() => expect(screen.getByRole('status')).toBeTruthy());
    const hide = () => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    // A release is offered: the page waits for its Update, which loads the newest page anyway.
    hide();
    expect(reload).not.toHaveBeenCalled();
    // The release is gone, so the deploy is the one update: the page, still hidden, loads it at once.
    act(() => release(undefined));
    expect(reload).toHaveBeenCalledTimes(1);
  } finally {
    delete (document as { visibilityState?: unknown }).visibilityState;
  }
});

test('in a browser tab the line is the page that changed, with Reload', async () => {
  await deployed();
  render(<UpdateLine appName="Atlas" scheme="com.example.app" reloadsItself={false} />);
  act(() => lookForNewBuild());
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Atlas has changed since this page loaded.Reload'));
  screen.getByRole('button', { name: 'Reload' }).click();
  expect(reload).toHaveBeenCalledTimes(1);
});

test("the website's own line speaks of an update in the iPhone app and in a web app opened from the home screen", async () => {
  inTheApp(IPHONE);
  await deployed();
  const iphone = render(<NewBuildLine appName="Atlas" reloadsItself={false} />);
  act(() => lookForNewBuild());
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Atlas has an update.Update'));
  iphone.unmount();
  delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  const realMatchMedia = window.matchMedia;
  Object.defineProperty(window, 'matchMedia', { value: (query: string) => ({ matches: query === '(display-mode: standalone)' }), configurable: true });
  try {
    render(<NewBuildLine appName="Atlas" reloadsItself={false} />);
    act(() => lookForNewBuild());
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Atlas has an update.Update'));
  } finally {
    Object.defineProperty(window, 'matchMedia', { value: realMatchMedia, configurable: true });
  }
});

test("the line's words are the ones an app drawing its own lines gets", () => {
  expect(updateMessage('Atlas', 'available', true)).toEqual({ message: 'Atlas has an update.', action: 'Update' });
  expect(updateMessage('Atlas', 'restart', true)).toEqual({ message: 'Atlas has an update.', action: 'Update' });
  expect(updateMessage('Atlas', 'deploy', true)).toEqual({ message: 'Atlas has an update.', action: 'Update' });
  expect(updateMessage('Atlas', 'deploy', false)).toEqual({ message: 'Atlas has changed since this page loaded.', action: 'Reload' });
  expect(updateMessage('Atlas', 'installing', true).action).toBeNull();
  expect(updateMessage('Atlas', 'failed', true).action).toBe('Try again');
});

test('every update but a deploy restarts the app, so the line draws it as a band with Update filled, and a deploy as the quiet line', () => {
  expect(restartsTheApp('available')).toBe(true);
  expect(restartsTheApp('restart')).toBe(true);
  expect(restartsTheApp('installing')).toBe(true);
  expect(restartsTheApp('failed')).toBe(true);
  expect(restartsTheApp('deploy')).toBe(false);

  inTheApp();
  page[UPDATE_FLAG] = 'available';
  render(<UpdateLine appName="Atlas" scheme="com.example.app" />);
  expect(screen.getByRole('button', { name: 'Update' }).className).toContain('MuiButton-contained');
});

/** The sign-in gate with nobody to sign in, drawing the app, and a line the app still places by hand inside it. */
const gate = (updateLine: UpdateLineSetting, placed: React.ReactNode = <UpdateLine appName="Placed" scheme="com.example.app" />) => (
  <SignInGate provider={null} placeholder={null} signedOut={null} updateLine={updateLine}>
    <main>{placed}</main>
  </SignInGate>
);

test('the sign-in gate draws the update line itself, with the name the app gave nameApp, pinned along the bottom of the window', () => {
  nameApp('Atlas');
  inTheApp();
  page[UPDATE_FLAG] = 'available';
  render(gate({ scheme: 'com.example.app' }));
  const line = screen.getByRole('status');
  // One line, the gate's: the one the app placed inside the gate draws nothing.
  expect(line.textContent).toBe('Atlas has an update.Update');
  // Drawn into the page's body, so no box of the app scrolls it away; where it sits on screen is the browser test's.
  expect(line.parentElement).toBe(document.body);
  screen.getByRole('button', { name: 'Update' }).click();
  expect(opened).toEqual(['com.example.app://update']);
});

test("the gate's deploy line is the quiet line, and a placed NewBuildLine inside the gate draws nothing beside it", async () => {
  nameApp('Atlas');
  await deployed();
  render(gate({ scheme: null, reloadsItself: false }, <NewBuildLine appName="Placed" reloadsItself={false} />));
  act(() => lookForNewBuild());
  await waitFor(() => expect(screen.getAllByRole('status').map((line) => line.textContent)).toEqual(['Atlas has changed since this page loaded.Reload']));
});

test("an app that draws its own line tells the gate 'own': the gate draws none, and a placed line inside draws none either", () => {
  nameApp('Atlas');
  inTheApp();
  page[UPDATE_FLAG] = 'available';
  render(gate('own'));
  expect(screen.queryByRole('status')).toBeNull();
});

test('a placed line outside any gate draws, pinned the same way, as for an app with no gate', () => {
  inTheApp();
  page[UPDATE_FLAG] = 'available';
  render(<UpdateLine appName="Placed" scheme="com.example.app" />);
  expect(screen.getByRole('status').parentElement).toBe(document.body);
  expect(screen.getByRole('status').textContent).toBe('Placed has an update.Update');
});

test("with no scheme given the gate, an update that restarts the app is said with no button, and the console names the setting", () => {
  nameApp('Atlas');
  inTheApp();
  page[UPDATE_FLAG] = 'available';
  const errors = mock(() => {});
  const realError = console.error;
  console.error = errors;
  try {
    render(gate({ scheme: null }));
    expect(screen.getByRole('status').textContent).toBe('Atlas has an update.');
    expect(screen.queryByRole('button')).toBeNull();
    expect(String((errors.mock.calls as unknown[][])[0]?.[0])).toContain("updateLine has no scheme");
  } finally {
    console.error = realError;
  }
});

test("a sign-in that never loads takes the place of an app's own update line too, drawn outside the gate", async () => {
  nameApp('Atlas');
  inTheApp();
  page[UPDATE_FLAG] = 'available';
  function OwnLine() {
    const update = useUpdate();
    return update ? <p role="status">{updateMessage('Atlas', update, true).message}</p> : null;
  }
  const realSetTimeout = globalThis.setTimeout;
  let runOut = () => {};
  globalThis.setTimeout = ((run: () => void, ms: number) => (ms === PROVIDER_LOAD_WAIT_MS ? ((runOut = run), 0) : realSetTimeout(run, ms))) as typeof setTimeout;
  const provider = standInSignIn({ loaded: false });
  try {
    render(
      <>
        <SignInGate provider={provider} placeholder={<p>Atlas</p>} signedOut={<h1>Sign in</h1>} updateLine="own">
          <p>The app</p>
        </SignInGate>
        <OwnLine />
      </>,
    );
    expect(screen.getByRole('status').textContent).toBe('Atlas has an update.');
    await act(async () => runOut());
    expect(screen.getByRole('status').textContent).toContain(SIGN_IN_NOT_LOADED);
    act(() => provider.finishLoading());
    expect(screen.getByRole('status').textContent).toBe('Atlas has an update.');
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
});

test("a sign-out that did not work takes the update line's place, one line at a time, and the update line is back after it", async () => {
  nameApp('Atlas');
  inTheApp();
  page[UPDATE_FLAG] = 'available';
  document.body.style.paddingBottom = '12px';
  function App() {
    const signOut = useSignOut();
    return <button onClick={() => signOut?.()}>Sign out</button>;
  }
  // The first sign-out fails, and the one after it works; both let go of the person.
  let tries = 0;
  const standIn = standInSignIn({ person: { id: 'p1', email: 'ana@example.com' } });
  const useSession = () => ({
    ...standIn.useSession(),
    signOut: async () => {
      standIn.endSession();
      if (tries++ === 0) throw new Error('refused');
    },
  });
  try {
    render(
      <SignInGate provider={{ ...standIn, useSession }} placeholder={<p>Atlas</p>} signedOut={<h1>Sign in</h1>} updateLine={{ scheme: 'com.example.app' }}>
        <App />
      </SignInGate>,
    );
    expect(screen.getByRole('status').textContent).toContain('Atlas has an update.');
    await act(async () => screen.getByRole('button', { name: 'Sign out' }).click());
    // getByRole fails on two.
    expect(screen.getByRole('status').textContent).toContain(SIGN_OUT_FAILED);
    expect(document.documentElement.style.getPropertyValue(UPDATE_LINE_HEIGHT)).toMatch(/px$/);
    expect(document.body.style.paddingBottom).toBe(`calc(12px + var(${UPDATE_LINE_HEIGHT}))`);
    await act(async () => screen.getByRole('button', { name: 'Try again' }).click());
    expect(screen.getByRole('heading').textContent).toBe('Sign in');
    expect(screen.getByRole('status').textContent).toContain('Atlas has an update.');
    expect(document.body.style.paddingBottom).toBe(`calc(12px + var(${UPDATE_LINE_HEIGHT}))`);
  } finally {
    cleanup();
    document.body.style.paddingBottom = '';
  }
});

test('while the line shows, the page has room below its last row the height of the line, and gives it back when the line goes', () => {
  inTheApp();
  document.body.style.paddingBottom = '12px';
  try {
    render(<UpdateLine appName="Atlas" scheme="com.example.app" />);
    expect(document.documentElement.style.getPropertyValue(UPDATE_LINE_HEIGHT)).toBe('');
    act(() => release('available'));
    expect(document.documentElement.style.getPropertyValue(UPDATE_LINE_HEIGHT)).toMatch(/^\d+(\.\d+)?px$/);
    expect(document.body.style.paddingBottom).toBe(`calc(12px + var(${UPDATE_LINE_HEIGHT}))`);
    act(() => release(null));
    expect(screen.queryByRole('status')).toBeNull();
    expect(document.documentElement.style.getPropertyValue(UPDATE_LINE_HEIGHT)).toBe('');
    expect(document.body.style.paddingBottom).toBe('12px');
  } finally {
    document.body.style.paddingBottom = '';
  }
});

test('a bottom padding the app gives the page while the line shows is the one left when the line goes', () => {
  inTheApp();
  document.body.style.paddingBottom = '12px';
  try {
    render(<UpdateLine appName="Atlas" scheme="com.example.app" />);
    act(() => release('available'));
    document.body.style.paddingBottom = '20px';
    act(() => release(null));
    expect(document.body.style.paddingBottom).toBe('20px');
  } finally {
    document.body.style.paddingBottom = '';
  }
});

test('the gate will not compile without updateLine, so an app moving to this version says how it wants the line', () => {
  // Typecheck holds this: the line below is an error, which @ts-expect-error requires, so the setting being optional
  // would fail typecheck here.
  // @ts-expect-error updateLine is required
  const missing = <SignInGate provider={null} placeholder={null} signedOut={null}>{null}</SignInGate>;
  expect(missing.props).not.toHaveProperty('updateLine');
});

test('after the app restarts from an older version, the quiet line says it updated, and OK puts that away for the run', () => {
  inTheApp();
  render(<UpdateLine appName="Atlas" scheme="com.example.app" />);
  expect(screen.queryByRole('status')).toBeNull();
  act(() => tell(UPDATED_FLAG, UPDATED_EVENT, '0.1.20'));
  expect(screen.getByRole('status').textContent).toBe('Atlas updated to 0.1.20.OK');
  // It asks nothing of the person, so it is the quiet line, not the band.
  expect(restartsTheApp('updated')).toBe(false);
  expect(screen.getByRole('button', { name: 'OK' }).className).not.toContain('MuiButton-contained');
  act(() => screen.getByRole('button', { name: 'OK' }).click());
  expect(screen.queryByRole('status')).toBeNull();
  expect(opened).toEqual([]);
  expect(reload).not.toHaveBeenCalled();
  // A page that loads again in the same run is told the same version, and stays quiet.
  cleanup();
  render(<UpdateLine appName="Atlas" scheme="com.example.app" />);
  expect(screen.queryByRole('status')).toBeNull();
});

test('a release found comes before the note that the app updated, and the note shows with no scheme given the gate', () => {
  nameApp('Atlas');
  inTheApp();
  page[UPDATED_FLAG] = '0.1.20';
  const { result } = renderHook(() => useUpdate());
  expect(result.current).toBe('updated');
  act(() => release('available'));
  expect(result.current).toBe('available');
  cleanup();
  delete page[UPDATE_FLAG];
  render(gate({ scheme: null }));
  expect(screen.getByRole('status').textContent).toBe('Atlas updated to 0.1.20.OK');
  act(() => screen.getByRole('button', { name: 'OK' }).click());
  expect(screen.queryByRole('status')).toBeNull();
});

test('the page tells the Mac window a restart would lose nothing only with no hold and nothing entered', () => {
  inTheApp();
  renderHook(() => useUpdate());
  const mayRestart = page[MAY_RESTART] as () => string;
  expect(mayRestart()).toBe('yes');
  const letGo = holdNewBuild();
  expect(mayRestart()).toBe('held');
  letGo();
  const field = document.createElement('input');
  field.value = 'a STOP not yet sent';
  document.body.append(field);
  try {
    expect(mayRestart()).toBe('entered');
  } finally {
    field.remove();
  }
  expect(mayRestart()).toBe('yes');
});

test("the app's own function is asked last of all, and its answer is the page's", () => {
  inTheApp();
  renderHook(() => useUpdate());
  const mayRestart = page[MAY_RESTART] as () => string;
  let saving = true;
  const held = mock(() => saving);
  holdNewBuild(held);
  const field = document.createElement('input');
  field.value = 'a STOP not yet sent';
  document.body.append(field);
  try {
    expect(mayRestart()).toBe('entered');
  } finally {
    field.remove();
  }
  expect(held).not.toHaveBeenCalled();
  expect(mayRestart()).toBe('held');
  saving = false;
  expect(mayRestart()).toBe('yes');
  expect(held).toHaveBeenCalledTimes(2);
});

test('a request that changes something holds the restart until it is answered or fails, and one that only reads does not', async () => {
  inTheApp();
  renderHook(() => useUpdate());
  const mayRestart = page[MAY_RESTART] as () => string;
  const answers: ReturnType<typeof Promise.withResolvers<Response>>[] = [];
  globalThis.fetch = mock(() => {
    const answer = Promise.withResolvers<Response>();
    answers.push(answer);
    return answer.promise;
  }) as unknown as typeof fetch;
  const reading = request('/api/reports');
  expect(mayRestart()).toBe('yes');
  const saving = request('/api/reports/7', { method: 'PATCH', body: '{}' });
  const uploading = request('/api/files', { method: 'post', body: 'a file' });
  expect(mayRestart()).toBe('held');
  await waitFor(() => expect(answers).toHaveLength(3));
  answers[1]!.resolve(new Response('{}'));
  await saving;
  expect(mayRestart()).toBe('held');
  answers[2]!.resolve(new Response('{"error":"Too large"}', { status: 413 }));
  await expect(uploading).rejects.toThrow('Too large');
  expect(mayRestart()).toBe('yes');
  answers[0]!.resolve(new Response('[]'));
  await reading;
});

for (const [options, answer] of [
  [{ reloadsItself: false }, 'held'],
  [{ reloadsItself: false, restartsWhileAway: true }, 'yes'],
  [{ reloadsItself: true, restartsWhileAway: false }, 'held'],
  [{ restartsWhileAway: false }, 'held'],
] as const)
  test(`with ${JSON.stringify(options)} the page answers the restart "${answer}", from the hook, the line and the gate alike`, () => {
    inTheApp();
    const mayRestart = () => (page[MAY_RESTART] as () => string)();
    renderHook(() => useUpdate(options));
    expect(mayRestart()).toBe(answer);
    cleanup();
    delete page[MAY_RESTART];
    render(<UpdateLine appName="Atlas" scheme="atlas" {...options} />);
    expect(mayRestart()).toBe(answer);
    cleanup();
    delete page[MAY_RESTART];
    render(gate({ scheme: 'atlas', ...options }));
    expect(mayRestart()).toBe(answer);
  });

test('the line has words for every update, the note that the app updated among them', () => {
  page[UPDATED_FLAG] = '0.1.20';
  expect(updateMessage('Atlas', 'updated', true)).toEqual({ message: 'Atlas updated to 0.1.20.', action: 'OK' });
});
