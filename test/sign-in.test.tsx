import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useLayoutEffect, useState } from 'react';
import { request } from '../web/fetch';
import { markUnreachable, resetConnection } from '../web/connection';
import { ConnectionLine, unreachableMessage } from '../web/lines';
import {
  accountFor,
  GATE_SHOWS_ATTRIBUTE,
  GOOGLE_CALLBACK_PATH,
  GOOGLE_UNFINISHED,
  PROVIDER_LOAD_WAIT_MS,
  SESSION_ENDED,
  SIGN_IN_NOT_LOADED,
  SIGN_OUT_FAILED,
  SignInGate,
  useAppDrawn,
  usePerson,
  useSignIn,
  useSignOut,
} from '../web/sign-in/SignInGate';
import { googleCallback, lastAccount, lastAccountWith, lastSignedIn, rememberAccount, rememberAccountWith, rememberReturn, rememberSignedIn, takeReturn } from '../web/sign-in/remembered';
import { STAND_IN_CODE, standInSignIn, type StandInSignIn } from '../authentication/stand-in';
import { noAccountFor, SIGN_IN_UNREACHABLE } from '../web/sign-in/provider';

const realFetch = globalThis.fetch;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  cleanup();
  globalThis.fetch = realFetch;
  resetConnection();
});

/** The app's own sign-in screen, as small as can be. */
function SignInScreen() {
  const signIn = useSignIn();
  const [message, setMessage] = useState<string>();
  return (
    <main>
      <h1>Sign in</h1>
      {signIn.notice && <p role="alert">{signIn.notice}</p>}
      {message && <p>{message}</p>}
      {signIn.lastAccount && <button onClick={() => void signIn.google('remembered')}>Continue as {signIn.lastAccount}</button>}
      <button onClick={() => void signIn.google('choose')}>Use a different account</button>
      <button
        onClick={async () => {
          await signIn.sendEmailCode('ana@example.com');
          const outcome = await signIn.checkEmailCode(STAND_IN_CODE, 'ana@example.com');
          if (!outcome.ok) setMessage(outcome.message);
        }}
      >
        Email code
      </button>
      <button
        onClick={async () => {
          const outcome = await signIn.checkEmailCode('000000', 'ana@example.com');
          if (!outcome.ok) setMessage(outcome.message);
        }}
      >
        Wrong code
      </button>
    </main>
  );
}

function App({ drawn = true }: { drawn?: boolean }) {
  const signOut = useSignOut();
  const appDrawn = useAppDrawn();
  useLayoutEffect(() => {
    if (drawn) appDrawn();
  }, [drawn, appDrawn]);
  return (
    <main>
      <h1>The app at {window.location.pathname + window.location.search}</h1>
      <button onClick={() => signOut?.()}>Sign out</button>
      <button onClick={() => void request('/api/tasks').catch(() => undefined)}>Load tasks</button>
    </main>
  );
}

function draw(provider: StandInSignIn, app = <App />, waitForFirstDraw = false) {
  return render(
    <SignInGate updateLine="own" provider={provider} placeholder={<div role="progressbar">timescale</div>} signedOut={<SignInScreen />} waitForFirstDraw={waitForFirstDraw}>
      {app}
    </SignInGate>,
  );
}

const heading = () => screen.getByRole('heading').textContent;
const press = (name: string | RegExp) => act(async () => screen.getByRole('button', { name }).click());

test('the placeholder holds while the provider loads, then the sign-in screen', async () => {
  const provider = standInSignIn({ loaded: false });
  draw(provider);
  expect(screen.getByRole('progressbar')).toBeTruthy();
  act(() => provider.finishLoading());
  expect(heading()).toBe('Sign in');
});

test('while the app is held back until its first data, its connection line shows over the placeholder, and nothing else of it', () => {
  draw(standInSignIn({ person: { id: 'p1', email: 'ana@example.com' } }), <><ConnectionLine /><App drawn={false} /></>, true);
  act(() => markUnreachable());
  expect(screen.getByRole('progressbar')).toBeTruthy();
  expect(screen.queryByRole('heading')).toBeNull();
  expect(screen.getByRole('status').textContent).toBe(unreachableMessage(true));
});

test('signing in by emailed code lands on the address the person asked for, and remembers the account', async () => {
  window.history.replaceState(null, '', '/week?category=work');
  const provider = standInSignIn();
  draw(provider);
  expect(heading()).toBe('Sign in');
  await press('Email code');
  expect(heading()).toBe('The app at /week?category=work');
  expect(provider.calls.sendEmailCode).toEqual(['ana@example.com']);
  expect(lastAccount()).toBe('ana@example.com');
});

test('a wrong code says so and stays on the sign-in screen', async () => {
  draw(standInSignIn());
  await press('Wrong code');
  expect(screen.getByText(/did not match/)).toBeTruthy();
  expect(heading()).toBe('Sign in');
});

test('signing out goes straight to the sign-in screen, at the same address', async () => {
  window.history.replaceState(null, '', '/week');
  const provider = standInSignIn({ person: { id: 'p1', email: 'ana@example.com' } });
  draw(provider);
  await press('Sign out');
  expect(heading()).toBe('Sign in');
  expect(provider.calls.signOut).toBe(1);
  expect(window.location.pathname).toBe('/week');
});

test('a request the server refuses brings sign-in up over the current address, saying why', async () => {
  window.history.replaceState(null, '', '/events/42');
  globalThis.fetch = mock(async () => new Response('', { status: 401 })) as unknown as typeof fetch;
  const provider = standInSignIn({ person: { id: 'p1', email: 'ana@example.com' } });
  draw(provider);
  await press('Load tasks');
  await waitFor(() => expect(heading()).toBe('Sign in'));
  expect(screen.getByRole('alert').textContent).toBe(SESSION_ENDED);
  expect(window.location.pathname).toBe('/events/42');
  // Asked once more with a fresh token before giving up on the session.
  expect(provider.calls.tokens.map((t) => t.fresh)).toEqual([false, true]);
  // The person did not ask to be forgotten, so signing back in stays one tap.
  expect(screen.getByRole('button', { name: 'Continue as ana@example.com' })).toBeTruthy();

  // Signing in again lands back on the same item.
  await press('Email code');
  expect(heading()).toBe('The app at /events/42');
});

test('a request refused after the sign-out it caused leaves the sign-in screen up', async () => {
  globalThis.fetch = mock(async () => new Response('', { status: 401 })) as unknown as typeof fetch;
  draw(standInSignIn({ person: { id: 'p1', email: 'ana@example.com' } }));
  await press('Load tasks');
  await waitFor(() => expect(heading()).toBe('Sign in'));
  // A second request that was in flight comes back refused once the person is already signed out.
  await act(async () => void (await request('/api/events').catch(() => undefined)));
  expect(heading()).toBe('Sign in');
  expect(screen.queryByRole('progressbar')).toBeNull();
});

test("the app's first request, made from its own effect, carries the session's token", async () => {
  const sent: (string | null)[] = [];
  globalThis.fetch = mock(async (_url: string, init?: RequestInit) => {
    sent.push(new Headers(init?.headers).get('Authorization'));
    return new Response('[]');
  }) as unknown as typeof fetch;
  function LoadsAtOnce() {
    useEffect(() => void request('/api/tasks'), []);
    return <h1>The app</h1>;
  }
  draw(standInSignIn({ person: { id: 'p1', email: 'ana@example.com' } }), <LoadsAtOnce />);
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]).toStartWith('Bearer ');
});

test('Continue as names the remembered account to Google, and a different account asks Google for its list', async () => {
  rememberAccount('ana@example.com');
  const provider = standInSignIn({ leaveForGoogle: () => {} });
  draw(provider);
  await press('Continue as ana@example.com');
  await press('Use a different account');
  expect(provider.calls.google).toEqual([
    { callbackPath: googleCallback(GOOGLE_CALLBACK_PATH, '/'), account: 'ana@example.com' },
    { callbackPath: googleCallback(GOOGLE_CALLBACK_PATH, '/'), account: null },
  ]);
});

test('signing out forgets the account, so the sign-in screen offers no Continue as', async () => {
  draw(standInSignIn());
  await press('Email code');
  expect(lastAccount()).toBe('ana@example.com');
  await press('Sign out');
  expect(heading()).toBe('Sign in');
  expect(screen.queryByRole('button', { name: /Continue as/ })).toBeNull();
  expect(lastAccount()).toBeNull();
});

test('an account named outright goes to Google as it is, for a choice made in another window', () => {
  expect(accountFor({ account: 'bo@example.com' }, 'ana@example.com')).toBe('bo@example.com');
  expect(accountFor('remembered', 'ana@example.com')).toBe('ana@example.com');
  expect(accountFor('remembered', null)).toBeNull();
  expect(accountFor('choose', 'ana@example.com')).toBeNull();
});

test('back from Google, the sign-in finishes in the page and lands on the address the trip started from', async () => {
  const store = sessionStorage;
  window.history.replaceState(null, '', '/week?category=work');
  const leaving = standInSignIn({ store, leaveForGoogle: () => {} });
  const first = draw(leaving);
  await press('Use a different account');
  first.unmount();

  // The page Google sends the browser back to.
  window.history.replaceState(null, '', GOOGLE_CALLBACK_PATH);
  draw(standInSignIn({ store }));
  await waitFor(() => expect(heading()).toBe('The app at /week?category=work'));
  expect(window.location.pathname).toBe('/week');
});

test('a return from Google in a tab that started nothing, as when Chrome moves it into another profile, is refused and lands where the trip started, saying so', async () => {
  window.history.replaceState(null, '', '/week?category=work#today');
  const leaving = standInSignIn({ leaveForGoogle: () => {} });
  const first = draw(leaving);
  await press('Use a different account');
  first.unmount();
  const [{ callbackPath }] = leaving.calls.google;
  // Only the path and query travel: the part after # stays in the tab that had it.
  expect(callbackPath).toBe(googleCallback(GOOGLE_CALLBACK_PATH, '/week?category=work'));

  // Another profile's tab, with nothing in its storage: the provider holds no sign-in there to finish, as Clerk holds
  // none in another profile's client.
  sessionStorage.clear();
  window.history.replaceState(null, '', callbackPath);
  draw(standInSignIn({ store: sessionStorage }));
  await waitFor(() => expect(heading()).toBe('Sign in'));
  expect(window.location.pathname + window.location.search).toBe('/week?category=work');
  expect(screen.getByRole('alert').textContent).toBe(GOOGLE_UNFINISHED);
});

test('a tab already signed in that lands on the callback goes on to the address it carries', async () => {
  sessionStorage.setItem('stand-in.person', JSON.stringify({ id: 'p2', email: 'bo@example.com' }));
  window.history.replaceState(null, '', googleCallback(GOOGLE_CALLBACK_PATH, '/week'));
  draw(standInSignIn({ store: sessionStorage }));
  await waitFor(() => expect(heading()).toBe('The app at /week'));
});

test('the address kept for the trip is this tab’s own first, then the one Google’s return carries, and never another site', () => {
  rememberReturn('/kept#here');
  expect(takeReturn(undefined, '?return_to=%2Fcarried')).toBe('/kept#here');
  expect(takeReturn(undefined, '?return_to=%2Fcarried')).toBe('/carried');
  expect(takeReturn(undefined, '?return_to=%2F%2Fevil.example.com')).toBe('/');
  expect(takeReturn(undefined, '?return_to=https%3A%2F%2Fevil.example.com')).toBe('/');
  // A browser reads a backslash as a slash, so /\evil.example.com is another site too.
  expect(takeReturn(undefined, '?return_to=%2F%5Cevil.example.com')).toBe('/');
  expect(takeReturn(undefined, '')).toBe('/');
});

test('back from Google without a sign-in, the sign-in screen says so at the address the trip started from', async () => {
  window.history.replaceState(null, '', '/week');
  sessionStorage.setItem('app-kit.returnTo', '/week');
  window.history.replaceState(null, '', GOOGLE_CALLBACK_PATH);
  draw(standInSignIn({ store: sessionStorage }));
  await waitFor(() => expect(heading()).toBe('Sign in'));
  expect(screen.getByRole('alert').textContent).toBe(GOOGLE_UNFINISHED);
  expect(window.location.pathname).toBe('/week');
});

test('after a sign-in, the placeholder stays until the app has drawn its first data, so no empty screen shows', async () => {
  function Loading() {
    const [loaded, setLoaded] = useState(false);
    return (
      <>
        <button onClick={() => setLoaded(true)}>Data arrives</button>
        {loaded && <App />}
      </>
    );
  }
  draw(standInSignIn(), <Loading />, true);
  await press('Email code');
  expect(screen.getByRole('progressbar')).toBeTruthy();
  // The app is there, so its requests go out, but none of it shows beside the placeholder.
  expect(screen.queryByRole('button', { name: 'Data arrives' })).toBeNull();
  await act(async () => screen.getByText('Data arrives').click());
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(screen.getByRole('heading').textContent).toStartWith('The app at');
});

test('a browser signed in last time keeps what it drew while loading, and nothing of the app, until the first data is drawn', async () => {
  rememberSignedIn(true);
  function Loading() {
    const [loaded, setLoaded] = useState(false);
    return (
      <>
        <h1>The bar alone</h1>
        <button onClick={() => setLoaded(true)}>Data arrives</button>
        {loaded && <App />}
      </>
    );
  }
  draw(standInSignIn({ person: { id: 'p1', email: 'ana@example.com' } }), <Loading />, true);
  expect(screen.queryByRole('heading')).toBeNull();
  expect(screen.getByRole('progressbar')).toBeTruthy();
  await act(async () => screen.getByText('Data arrives').click());
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(screen.getAllByRole('heading').map((h) => h.textContent)).toEqual(['The bar alone', 'The app at /']);
});

test('a browser that was signed in last time draws what the app asks while the provider loads', () => {
  rememberSignedIn(true);
  const provider = standInSignIn({ loaded: false, person: { id: 'p1', email: null } });
  render(
    <SignInGate updateLine="own" provider={provider} placeholder={<div role="progressbar" />} whileReturning={<div role="banner" />} signedOut={<SignInScreen />}>
      <App />
    </SignInGate>,
  );
  expect(screen.getByRole('banner')).toBeTruthy();
  act(() => provider.finishLoading());
  expect(heading()).toBe('The app at /');
});

test('outside the gate there is no Sign out, so the app draws none', () => {
  function Bar() {
    return <p>{useSignOut() ? 'Sign out' : 'no sign-in here'}</p>;
  }
  render(<Bar />);
  expect(screen.getByText('no sign-in here')).toBeTruthy();
});

/** Counts the page's own loads, in place of making them. */
function countReloads() {
  const reload = mock(() => {});
  Object.defineProperty(window.location, 'reload', { value: reload, configurable: true });
  return reload;
}
const serverAnswers = (answers: () => Promise<Response>) => (globalThis.fetch = mock(answers) as unknown as typeof fetch);

/** Holds every wait of `PROVIDER_LOAD_WAIT_MS` until the test runs it out, and leaves other timers alone. */
function holdProviderWait() {
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  const waits = new Map<number, () => void>();
  let made = 0;
  globalThis.setTimeout = ((run: () => void, ms: number) => {
    if (ms !== PROVIDER_LOAD_WAIT_MS) return realSetTimeout(run, ms);
    waits.set(--made, run);
    return made;
  }) as unknown as typeof setTimeout;
  globalThis.clearTimeout = ((timer: number) => (waits.delete(timer) ? undefined : realClearTimeout(timer))) as typeof clearTimeout;
  return {
    runOut: () =>
      act(async () => {
        const due = [...waits.values()];
        waits.clear();
        for (const run of due) run();
      }),
    restore: () => {
      globalThis.setTimeout = realSetTimeout;
      globalThis.clearTimeout = realClearTimeout;
    },
  };
}

describe('a provider that never loads', () => {
  let wait: ReturnType<typeof holdProviderWait>;
  beforeEach(() => (wait = holdProviderWait()));
  afterEach(() => wait.restore());

  test('a provider that never loads says so and offers a retry, which loads the page only once the server answers', async () => {
    const reload = countReloads();
    draw(standInSignIn({ loaded: false }));
    expect(screen.queryByRole('status')).toBeNull();
    await wait.runOut();
    const line = screen.getByRole('status');
    expect(line.textContent).toBe(`${SIGN_IN_NOT_LOADED}Try again`);
    // The placeholder stands as it did.
    expect(screen.getByRole('progressbar')).toBeTruthy();
    expect(document.documentElement.getAttribute(GATE_SHOWS_ATTRIBUTE)).toBe('placeholder');

    serverAnswers(async () => Promise.reject(new TypeError('no connection')));
    await press('Try again');
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toContain(SIGN_IN_NOT_LOADED);

    serverAnswers(async () => new Response(''));
    await press('Try again');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  test('a provider that loads late clears the line', async () => {
    const provider = standInSignIn({ loaded: false });
    draw(provider);
    await wait.runOut();
    expect(screen.getByRole('status')).toBeTruthy();
    act(() => provider.finishLoading());
    expect(screen.queryByRole('status')).toBeNull();
    expect(heading()).toBe('Sign in');
  });
});

describe('a sign-out that does not work', () => {
  const ana = { id: 'p1', email: 'ana@example.com' };
  let wait: ReturnType<typeof holdProviderWait>;
  beforeEach(() => (wait = holdProviderWait()));
  afterEach(() => wait.restore());

  let stopWatching = () => {};
  afterEach(() => stopWatching());

  /** Every heading the page drew, so one shown for a moment is seen too. */
  function headingsDrawn() {
    const drawn: string[] = [];
    const watch = new MutationObserver(() => {
      const now = document.querySelector('h1')?.textContent;
      if (now && drawn.at(-1) !== now) drawn.push(now);
    });
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    stopWatching = () => watch.disconnect();
    return drawn;
  }

  /** The stand-in, whose sign-outs end as the test says, each letting go of the person first, as Clerk's do. */
  function signOutsHeld() {
    const provider = standInSignIn({ person: ana });
    const outs: { done: () => void; fail: () => void }[] = [];
    const useSession: StandInSignIn['useSession'] = () => ({
      ...provider.useSession(),
      signOut: () =>
        new Promise((resolve, reject) => {
          provider.endSession();
          outs.push({ done: resolve, fail: () => reject(new Error('refused')) });
        }),
    });
    return { provider: { ...provider, useSession }, outs };
  }

  test('a sign-out that fails says so, keeps the account and never shows the sign-in screen', async () => {
    const drawn = headingsDrawn();
    const reload = countReloads();
    const provider = standInSignIn({ person: ana, signOutFails: 'refused' });
    draw(provider);
    rememberAccountWith('microsoft');
    await press('Sign out');
    const line = screen.getByRole('status');
    expect(line.textContent).toBe(`${SIGN_OUT_FAILED}Back to the appTry again`);
    expect(screen.getByRole('progressbar')).toBeTruthy();
    expect(lastAccount()).toBe('ana@example.com');
    expect(lastAccountWith()).toBe('microsoft');
    expect(lastSignedIn()).toBe(true);

    await press('Try again');
    expect(provider.calls.signOut).toBe(2);
    expect(screen.getByRole('status').textContent).toContain(SIGN_OUT_FAILED);
    expect(lastAccount()).toBe('ana@example.com');

    serverAnswers(async () => Promise.reject(new TypeError('no connection')));
    await press('Back to the app');
    expect(reload).not.toHaveBeenCalled();
    serverAnswers(async () => new Response(''));
    await press('Back to the app');
    expect(reload).toHaveBeenCalledTimes(1);
    expect(drawn).not.toContain('Sign in');
  });

  test('a sign-out that never answers says so', async () => {
    const drawn = headingsDrawn();
    draw(standInSignIn({ person: ana, signOutFails: 'no-answer' }));
    await press('Sign out');
    expect(screen.queryByRole('status')).toBeNull();
    await wait.runOut();
    expect(screen.getByRole('status').textContent).toContain(SIGN_OUT_FAILED);
    expect(lastAccount()).toBe('ana@example.com');
    expect(drawn).not.toContain('Sign in');
  });

  test('a sign-out that succeeds late goes to the sign-in screen and forgets the account, whatever a later try says', async () => {
    const { provider, outs } = signOutsHeld();
    draw(provider);
    await press('Sign out');
    // The person is gone from the page, and the sign-in screen still waits for the answer.
    expect(screen.queryByRole('heading')).toBeNull();
    await wait.runOut();
    expect(screen.getByRole('status').textContent).toContain(SIGN_OUT_FAILED);
    await press('Try again');
    // While that try has no answer, no button takes another press.
    expect(screen.getByRole('button', { name: 'Try again' }).hasAttribute('disabled')).toBe(true);
    expect(outs).toHaveLength(2);

    await act(async () => outs[0]!.done());
    expect(screen.queryByRole('status')).toBeNull();
    expect(heading()).toBe('Sign in');
    expect(lastAccount()).toBeNull();
    await act(async () => outs[1]!.fail());
    expect(screen.queryByRole('status')).toBeNull();
    expect(heading()).toBe('Sign in');
    expect(lastAccount()).toBeNull();
  });

  test('a session the server ended whose sign-out fails says the same, once', async () => {
    const drawn = headingsDrawn();
    globalThis.fetch = mock(async () => new Response('', { status: 401 })) as unknown as typeof fetch;
    const provider = standInSignIn({ person: ana, signOutFails: 'refused' });
    draw(provider);
    await press('Load tasks');
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(SIGN_OUT_FAILED));
    await act(async () => void (await request('/api/events').catch(() => undefined)));
    expect(provider.calls.signOut).toBe(1);
    expect(drawn).not.toContain('Sign in');
  });
});

test.each(['send', 'check'] as const)('told to fail the %s step of an emailed code, the stand-in has the sign-in screen say sign-in could not be reached', async (step) => {
  const provider = standInSignIn({ emailCodeFails: step });
  function Screen() {
    const signIn = useSignIn();
    const [message, setMessage] = useState<string>();
    const [busy, setBusy] = useState(false);
    return (
      <main>
        <h1>Sign in</h1>
        {message && <p role="alert">{message}</p>}
        <button
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            let outcome = await signIn.sendEmailCode('ana@example.com');
            if (outcome.ok) outcome = await signIn.checkEmailCode(STAND_IN_CODE, 'ana@example.com');
            if (!outcome.ok) setMessage(outcome.message);
            setBusy(false);
          }}
        >
          Email code
        </button>
      </main>
    );
  }
  render(
    <SignInGate updateLine="own" provider={provider} placeholder={<div role="progressbar" />} signedOut={<Screen />}>
      <App />
    </SignInGate>,
  );
  await press('Email code');
  expect(screen.getByRole('alert').textContent).toBe(SIGN_IN_UNREACHABLE);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Email code' }).disabled).toBe(false);
  expect(provider.calls.checkEmailCode).toEqual(step === 'check' ? [STAND_IN_CODE] : []);
});

describe('sign-up by emailed code', () => {
  const NEW = 'new@example.com';

  /** A sign-in screen that sends the code to an address with no account, then checks it. */
  function NewAddressScreen() {
    const signIn = useSignIn();
    const [message, setMessage] = useState<string>();
    return (
      <main>
        <h1>Sign in</h1>
        {message && <p role="alert">{message}</p>}
        <button
          onClick={async () => {
            const sent = await signIn.sendEmailCode(NEW);
            if (!sent.ok) return setMessage(sent.message);
            const checked = await signIn.checkEmailCode(STAND_IN_CODE, NEW);
            if (!checked.ok) setMessage(checked.message);
          }}
        >
          Email code
        </button>
      </main>
    );
  }

  function drawWith(provider: StandInSignIn, signUp: boolean) {
    return render(
      <SignInGate updateLine="own" provider={provider} placeholder={<div role="progressbar" />} signedOut={<NewAddressScreen />} signUp={signUp}>
        <App />
      </SignInGate>,
    );
  }

  test("with the gate's sign-up on, an address with no account gets a code that makes the account and signs in", async () => {
    const provider = standInSignIn({ accounts: ['ana@example.com'] });
    drawWith(provider, true);
    await press('Email code');
    expect(heading()).toBe('The app at /');
    expect(provider.calls.signUps).toEqual([NEW]);
  });

  test('with it off, the address is told it has no account and nothing is made', async () => {
    const provider = standInSignIn({ accounts: ['ana@example.com'] });
    drawWith(provider, false);
    await press('Email code');
    expect(screen.getByRole('alert').textContent).toBe(noAccountFor(NEW));
    expect(provider.calls.signUps).toEqual([]);
  });

  test('the stand-in makes the account only when the code is checked, and a later send without sign-up does not', async () => {
    const provider = standInSignIn({ accounts: [] });
    let current: ReturnType<StandInSignIn['useSession']> | null = null;
    function Read() {
      current = provider.useSession();
      return null;
    }
    render(<Read />);
    expect(await current!.sendEmailCode(NEW, { signUp: true })).toEqual({ ok: true });
    expect(provider.calls.signUps).toEqual([]);
    // Abandoned: a send without sign-up drops the sign-up it had started.
    expect(await current!.sendEmailCode(NEW)).toEqual({ ok: false, message: noAccountFor(NEW) });
    expect(await current!.checkEmailCode(STAND_IN_CODE, NEW)).toEqual({ ok: false, message: noAccountFor(NEW) });
    expect(provider.calls.signUps).toEqual([]);
  });
});

test('with no provider, the gate draws the app with no sign-in, no sign-out and nobody signed in', () => {
  let person: unknown = 'unread';
  let signOut: unknown = 'unread';
  function Who() {
    person = usePerson();
    signOut = useSignOut();
    return null;
  }
  render(
    <SignInGate updateLine="own" provider={null} placeholder={<div role="progressbar" />} signedOut={<SignInScreen />}>
      <App />
      <Who />
    </SignInGate>,
  );
  expect(heading()).toBe('The app at /');
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(person).toBeNull();
  expect(signOut).toBeNull();
});

test("while the provider renews its cookie the gate holds its placeholder and never starts the app, which draws once it is done", async () => {
  const standIn = standInSignIn({ person: { id: 'p1', email: 'ana@example.com' } });
  let renewing = true;
  const listeners = new Set<() => void>();
  const provider: StandInSignIn = {
    ...standIn,
    useSession() {
      const session = standIn.useSession();
      const [, redraw] = useState(0);
      useEffect(() => {
        const listener = () => redraw((n) => n + 1);
        listeners.add(listener);
        return () => void listeners.delete(listener);
      }, []);
      return { ...session, renewing };
    },
  };
  let started = 0;
  function Counting() {
    useEffect(() => void started++, []);
    return <App />;
  }
  draw(provider, <Counting />);
  expect(screen.getByRole('progressbar').textContent).toBe('timescale');
  expect(document.documentElement.getAttribute('data-sign-in-gate')).toBe('placeholder');
  expect(started).toBe(0);
  renewing = false;
  act(() => listeners.forEach((listener) => listener()));
  await waitFor(() => expect(heading()).toBe('The app at /'));
  expect(started).toBe(1);
});
