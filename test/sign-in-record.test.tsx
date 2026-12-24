// The page's half of the sign-in record: what the gate, the desktop app's window and the browser page that hands the
// sign-in over send, when they send it, and under which id. The server's half is sign-in-record-server.test.ts.
import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import type { ReactNode } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { GATE_SHOWS_ATTRIBUTE, SignInGate, useSignIn, useSignOut } from '../web/sign-in/SignInGate';
import { SIGN_IN_RECORD_PATH } from '../web/sign-in/record-names';
import { ensureSignInRecord, recordSignInScreen, recordSignInStep, resetSignInRecord, signInRecordId } from '../web/sign-in/record';
import { googleCallback } from '../web/sign-in/remembered';
import { appLink, desktopSignInAddress, desktopSignInRequest, listenForDesktopSignIn, resetDesktopSignIn } from '../tauri/sign-in';
import { DESKTOP_SIGN_IN_EVENT } from '../tauri/sign-in/names';
import { iphoneSignInForGate, type Invoke } from '../tauri/iphone-sign-in';
import { standInSignIn, type StandInSignIn } from '../authentication/stand-in';
import { beacons, sentBeacons } from './dom';
import { serveDesktopSignIn } from './desktop-sign-in-server';

const realFetch = globalThis.fetch;
const realBeacon = navigator.sendBeacon;
const RECORD_KEY = 'app-kit.signInRecord';

/** happy-dom moves to whatever address the page sets; each test starts back on the site. */
const goTo = (address: string) => (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(`http://localhost:5173${address}`);

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  goTo('/');
  beacons.length = 0;
  resetSignInRecord();
  resetDesktopSignIn();
});

afterEach(() => {
  cleanup();
  globalThis.fetch = realFetch;
  navigator.sendBeacon = realBeacon;
});

/** A page load: what the page held in memory goes, what the window keeps stays. */
function newPage(address: string) {
  cleanup();
  resetSignInRecord();
  resetDesktopSignIn();
  goTo(address);
}

/** Each step the page sent, with the id it went under, in the order sent. */
async function sent() {
  const record = (await sentBeacons()).filter((beacon) => beacon.url === SIGN_IN_RECORD_PATH);
  return record.flatMap((beacon) => {
    const body = JSON.parse(beacon.body) as { id: string; zone: number; steps: { surface: string; step: string; at: number; n: number }[] };
    return body.steps.map((step) => ({ id: body.id, ...step }));
  });
}
const steps = async () => (await sent()).map((step) => step.step);

function SignInScreen() {
  const signIn = useSignIn();
  return (
    <main>
      <h1>Sign in</h1>
      <button onClick={() => void signIn.google('choose')}>Continue with Google</button>
    </main>
  );
}

/** The gate, given the window's sign-in when `inWindow`, as a Mac or iPhone app's gate is. */
function draw(provider: StandInSignIn, { inWindow = false, waitForFirstDraw = false, whileReturning = undefined as ReactNode } = {}) {
  const shared = { provider, placeholder: <div role="progressbar" />, signedOut: <SignInScreen />, waitForFirstDraw, whileReturning };
  return render(
    inWindow ? (
      <SignInGate updateLine="own" {...shared} iphoneSignIn={iphoneSignInForGate({ scheme: 'example-app' })}>
        <h1>The app</h1>
      </SignInGate>
    ) : (
      <SignInGate updateLine="own" {...shared}>
        <h1>The app</h1>
      </SignInGate>
    ),
  );
}

test('the window and the browser tab it opened send under one id worked out from the nonce, which the record never carries', async () => {
  const address = desktopSignInAddress(null);
  const nonce = new URL(address).searchParams.get('nonce')!;
  newPage(new URL(address).pathname + new URL(address).search);
  sessionStorage.clear();
  expect(desktopSignInRequest()).not.toBeNull();
  recordSignInStep('hand-over-ready');
  const record = await sent();
  expect(record.map(({ surface, step }) => `${surface} ${step}`)).toEqual(['browser asked-browser', 'tab-for-app hand-over-ready']);
  expect(new Set(record.map((step) => step.id))).toEqual(new Set([signInRecordId(nonce)]));
  expect(signInRecordId(nonce)).toMatch(/^[0-9a-f]{12}$/);
  for (const beacon of await sentBeacons()) expect(beacon.body).not.toContain(nonce);
});

test('a signed-out page holds what it showed until a sign-in is pressed, then sends it, and the page Google returns to carries on under the same id until the app shows', async () => {
  const provider = standInSignIn({ store: sessionStorage, leaveForGoogle: () => {} });
  draw(provider);
  expect(screen.getByRole('heading').textContent).toBe('Sign in');
  expect(await steps()).toEqual([]);
  await act(async () => screen.getByRole('button', { name: 'Continue with Google' }).click());
  expect(await steps()).toEqual(['sign-in', 'went-to-google']);
  const id = (await sent())[0]!.id;

  // Google's return: a page load in the same tab.
  beacons.length = 0;
  newPage(googleCallback('/sso-callback', '/'));
  draw(standInSignIn({ store: sessionStorage }));
  await waitFor(() => expect(screen.getByRole('heading').textContent).toBe('The app'));
  expect(await steps()).toEqual(['placeholder', 'signed-in', 'app']);
  expect(new Set((await sent()).map((step) => step.id))).toEqual(new Set([id]));
  // The sign-in is over: what this page shows next is held, not sent.
  expect(sessionStorage.getItem(RECORD_KEY)).toBeNull();
  recordSignInStep('signed-out');
  expect(await steps()).toEqual(['placeholder', 'signed-in', 'app']);
});

test('a page that loads already signed in sends nothing', async () => {
  draw(standInSignIn({ person: { id: 'p1', email: 'ana@example.com' } }));
  expect(screen.getByRole('heading').textContent).toBe('The app');
  expect(await steps()).toEqual([]);
});

test('a page remembered as signed in last time records the picture it shows while the provider loads apart from the wordmark', async () => {
  localStorage.setItem('app-kit.signedIn', '1');
  ensureSignInRecord();
  const provider = standInSignIn({ store: sessionStorage, loaded: false });
  draw(provider, { whileReturning: <div role="progressbar">in the bar</div> });
  expect(screen.getByRole('progressbar').textContent).toBe('in the bar');
  expect(await steps()).toEqual(['placeholder-returning']);
});

test('each screen is sent once: drawing it again sends nothing more', async () => {
  ensureSignInRecord();
  const provider = standInSignIn();
  const { rerender } = draw(provider);
  rerender(
    <SignInGate updateLine="own" provider={provider} placeholder={<div role="progressbar" />} signedOut={<SignInScreen />}>
      <h1>The app</h1>
    </SignInGate>,
  );
  expect(await steps()).toEqual(['sign-in']);
});

test('a send that throws leaves the sign-in to go on', async () => {
  navigator.sendBeacon = () => {
    throw new TypeError('Failed to execute sendBeacon');
  };
  const provider = standInSignIn({ leaveForGoogle: () => {} });
  draw(provider);
  await act(async () => screen.getByRole('button', { name: 'Continue with Google' }).click());
  expect(provider.calls.google).toHaveLength(1);
});

test("the window records the browser's hand-back and the provider's renewal, and its record ends only on the page load after, once the app shows", async () => {
  listenForDesktopSignIn();
  const { codeFor } = serveDesktopSignIn(() => 'ana@example.com');
  let left = 0;
  const provider = standInSignIn({ store: sessionStorage, renewsAfterSignIn: true, leaveForRenewal: () => void left++ });
  draw(provider, { inWindow: true, waitForFirstDraw: true });
  const nonce = new URL(desktopSignInAddress(null)).searchParams.get('nonce')!;
  const code = await codeFor(nonce);
  await act(async () => void window.dispatchEvent(new CustomEvent(DESKTOP_SIGN_IN_EVENT, { detail: { ticket: code, nonce } })));
  await waitFor(() => expect(left).toBe(1));
  await waitFor(async () => expect(await steps()).toContain('renewing'));
  expect(await steps()).toEqual([
    'sign-in',
    'asked-browser',
    'link-arrived',
    'window-signing-in',
    'placeholder',
    'signed-in',
    // Clerk's renewal starts as the sign-in lands, before the server has answered that the window took the code.
    'renewing',
    'window-signed-in',
  ]);
  expect(sessionStorage.getItem(RECORD_KEY)).toBe(signInRecordId(nonce));

  // Back from the renewal: the same tab, signed in, with the same wordmark while the provider loads, not the picture
  // for a browser signed in last time.
  beacons.length = 0;
  newPage('/');
  const back = standInSignIn({ store: sessionStorage, loaded: false });
  draw(back, { inWindow: true, whileReturning: <div role="progressbar">in the bar</div> });
  expect(screen.getByRole('progressbar').textContent).toBe('');
  await act(async () => back.finishLoading());
  await waitFor(async () => expect(await steps()).toEqual(['placeholder', 'app']));
  // Drawn, the app is what a later load of this tab returns to: the picture for a browser signed in last time.
  expect(sessionStorage.getItem('app-kit.heldForSignIn')).toBeNull();
  expect(new Set((await sent()).map((step) => step.id))).toEqual(new Set([signInRecordId(nonce)]));
  expect(sessionStorage.getItem(RECORD_KEY)).toBeNull();
});

test('a window taking the sign-in handed back holds the wordmark until the server has heard it was taken, so the app never shows before the renewal', async () => {
  listenForDesktopSignIn();
  const { codeFor } = serveDesktopSignIn(() => 'ana@example.com');
  // The server's answer that the window took the code, held until the test lets it go.
  const served = globalThis.fetch;
  let letGo = () => {};
  const held = new Promise<void>((resolve) => (letGo = resolve));
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith('/taken')) await held;
    return served(input, init);
  }) as typeof fetch;
  let left = 0;
  // No wait for the app's first draw: signed in, the app would show at once.
  draw(standInSignIn({ store: sessionStorage, renewsAfterSignIn: true, leaveForRenewal: () => void left++ }), { inWindow: true });
  const nonce = new URL(desktopSignInAddress(null)).searchParams.get('nonce')!;
  const code = await codeFor(nonce);
  await act(async () => void window.dispatchEvent(new CustomEvent(DESKTOP_SIGN_IN_EVENT, { detail: { ticket: code, nonce } })));
  // Signed in, recorded as the gate drew with the person: what it showed then is the wordmark, not the app.
  await waitFor(async () => expect(await steps()).toContain('signed-in'));
  expect(document.documentElement.getAttribute(GATE_SHOWS_ATTRIBUTE)).toBe('placeholder');
  expect(left).toBe(0);
  await act(async () => letGo());
  await waitFor(() => expect(left).toBe(1));
  expect(document.documentElement.getAttribute(GATE_SHOWS_ATTRIBUTE)).toBe('placeholder');
  expect(await steps()).not.toContain('app');
});

test("the iPhone's sign-in through Apple's sheet records the sheet opening and handing back, then the window's steps, under one id until the app shows", async () => {
  listenForDesktopSignIn();
  const { codeFor } = serveDesktopSignIn(() => 'ana@example.com');
  // Apple's sheet, closing on the app's link with the code the browser page in it got for the window's fingerprint.
  const invoke: Invoke = async (_command, args) => {
    const nonce = new URL((args as { payload: { url: string } }).payload.url).searchParams.get('nonce')!;
    return { callbackUrl: appLink('example-app', await codeFor(nonce), nonce) };
  };
  render(
    <SignInGate updateLine="own"
      provider={standInSignIn()}
      placeholder={<div role="progressbar" />}
      iphoneSignIn={{ ...iphoneSignInForGate({ scheme: 'example-app', invoke }), opensSheet: () => true }}
      signedOut={<SignInScreen />}
    >
      <h1>The app</h1>
    </SignInGate>,
  );
  await act(async () => screen.getByRole('button', { name: 'Continue with Google' }).click());
  await waitFor(() => expect(screen.getByRole('heading').textContent).toBe('The app'));
  await waitFor(async () => expect((await steps()).at(-1)).toBe('app'));
  expect(await steps()).toEqual([
    'sign-in',
    'asked-browser',
    'sheet-opened',
    'placeholder',
    'sheet-returned',
    'link-arrived',
    'window-signing-in',
    'signed-in',
    'window-signed-in',
    'app',
  ]);
  expect(new Set((await sent()).map((step) => step.id)).size).toBe(1);
});

test('a sign-out that fails is in the record as that, never as signed out', async () => {
  function App() {
    const signOut = useSignOut();
    return <button onClick={() => signOut?.()}>Sign out</button>;
  }
  render(
    <SignInGate updateLine="own" provider={standInSignIn({ person: { id: 'p1', email: 'ana@example.com' }, signOutFails: 'refused' })} placeholder={<div />} signedOut={<h1>Sign in</h1>}>
      <App />
    </SignInGate>,
  );
  await act(async () => screen.getByRole('button', { name: 'Sign out' }).click());
  expect(await steps()).toEqual(['app', 'placeholder', 'sign-out-failed']);
});

test('Sign out starts a record, so the log has the sign-out and the sign-in screen after it', async () => {
  function App() {
    const signOut = useSignOut();
    return (
      <main>
        <h1>The app</h1>
        <button onClick={() => signOut?.()}>Sign out</button>
      </main>
    );
  }
  render(
    <SignInGate updateLine="own" provider={standInSignIn({ person: { id: 'p1', email: 'ana@example.com' } })} placeholder={<div role="progressbar" />} signedOut={<SignInScreen />}>
      <App />
    </SignInGate>,
  );
  expect(await steps()).toEqual([]);
  await act(async () => screen.getByRole('button', { name: 'Sign out' }).click());
  await waitFor(() => expect(screen.getByRole('heading').textContent).toBe('Sign in'));
  // Signed out once the provider says so, never before.
  expect(await steps()).toEqual(['app', 'placeholder', 'signed-out', 'sign-in']);
});

test("an app's own screen goes in the record by its name, and a name in any other shape is dropped, saying so", async () => {
  ensureSignInRecord();
  const warn = spyOn(console, 'warn').mockImplementation(() => {});
  recordSignInScreen('finish-in-browser');
  recordSignInScreen('Finish signing in as ana@example.com');
  expect(await steps()).toEqual(['app:finish-in-browser']);
  expect(warn).toHaveBeenCalledTimes(1);
  warn.mockRestore();
});
