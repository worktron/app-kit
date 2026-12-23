import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ProviderSession, SignInWith } from '../../web/sign-in/provider';
import { endSignInRecord, recordSignInStep, startSignInRecordFrom, type Step } from '../../web/sign-in/record';
import { read, session as thisTab, write, type KeyValueStore } from '../../web/storage';
import { BACK_OVER_HTTPS, BACK_PARAM, DESKTOP_SIGN_IN_BACK_PATH, DESKTOP_SIGN_IN_PATH, LINK_HOST, REFUSED_PARAM } from './names';
import { HEX_32 } from './fingerprint';
import { post } from './requests';
import { WITH_PARAM, type DesktopSignInAccount } from './window';

/*
 * The browser end: the app's sign-in page in the default browser, opened by the app's window. Signed in there as the
 * account the window asked for, it waits for the person's click, then asks the server for a one-time code made for the
 * window's fingerprint and opens the app's own link with it; signed in as another, or asked for Google's list, it signs
 * out, and the app's sign-in screen goes to Google. Once the app has signed in with the code, which the server says,
 * the tab closes.
 *
 * The click is what keeps another app out: anything on the computer can open this page with a fingerprint of its own
 * secret, and nothing in the address tells the app's window from it, so the page never hands over until the person says
 * so. In another site's frame it never offers to, so the click cannot be lured out of a page laid over it. The one
 * exception is the iPhone's sign-in sheet asking for the hand-back over https, at an address on this site that iOS
 * gives only to the app the site names: there it hands over with no click.
 */

const STARTED_KEY = 'app-kit.desktopSignInGoogleStarted';

/** How often the tab asks whether the app has signed in, and for how long: past the ticket's minute, its link is dead. */
export const ASK_TAKEN_EVERY_MS = 500;
export const ASK_TAKEN_FOR_MS = 90_000;

/**
 * What the app's window asked the browser for: the fingerprint of its secret, the Google account chosen there, whether
 * the iPhone's sheet waits for the hand-back over https, and, in an iPhone's browser, whether this page runs there and
 * why iOS refused the hand-back over https when it did.
 */
export interface DesktopSignInRequest {
  nonce: string;
  account: DesktopSignInAccount;
  /** The provider the window asked for: Google unless the address names Microsoft, as from a window built before it could. */
  with: SignInWith;
  overHttps: boolean;
  iphone: boolean;
  refused: string | null;
}

/**
 * Whether this page runs in an iPhone's or iPad's browser, the only place the sheet that asks for the hand-back over
 * https runs. Anywhere else the ask is ignored: a program on a Mac could open the page with it, and read the code from
 * the browser's history. An iPad's browser names a Mac, and tells itself apart by touch; Chrome and Edge, anywhere
 * but iOS, have userAgentData whatever their user agent says.
 */
function inIphoneBrowser(): boolean {
  const agent = navigator.userAgent;
  const apple = /\b(iPhone|iPad)\b/.test(agent) || /\bMacintosh\b/.test(agent);
  return apple && navigator.maxTouchPoints > 1 && !('userAgentData' in navigator);
}

/** The window's fingerprint, on the browser's sign-in page with a well-formed one, outside any frame; otherwise null. */
function askedNonce(location: Pick<Location, 'pathname' | 'search'>): string | null {
  if (location.pathname !== DESKTOP_SIGN_IN_PATH || window.top !== window.self) return null;
  const nonce = new URLSearchParams(location.search).get('nonce');
  return nonce && HEX_32.test(nonce) ? nonce : null;
}

/** On the browser's sign-in page with a well-formed nonce, outside any frame, the window's request; otherwise null. */
export function desktopSignInRequest(location: Pick<Location, 'pathname' | 'search'> = window.location): DesktopSignInRequest | null {
  const nonce = askedNonce(location);
  if (!nonce) return null;
  const query = new URLSearchParams(location.search);
  const account = query.get('account');
  const iphone = inIphoneBrowser();
  const overHttps = query.get(BACK_PARAM) === BACK_OVER_HTTPS && iphone;
  const refused = iphone ? query.get(REFUSED_PARAM) : null;
  const signInWith: SignInWith = query.get(WITH_PARAM) === 'microsoft' ? 'microsoft' : 'google';
  // Whatever asks first, the gate or the app's own screens: this page records its steps under the window's id.
  startSignInRecordFrom(nonce, iphone ? 'sheet-page' : 'tab-for-app');
  return { nonce, account: !account ? null : account === 'choose' ? 'choose' : { account }, with: signInWith, overHttps, iphone, refused };
}

/**
 * Whether the app's signed-out sign-in screen, on this page, goes to Google by itself now: only the first time in this
 * tab for this request, so Back from Google stays on the page, and it notes that it has. With storage blocked it cannot
 * tell, so it waits for a click.
 */
export function startGoogleHere(store: () => KeyValueStore = thisTab): boolean {
  const asked = desktopSignInRequest();
  if (!asked || read(store, STARTED_KEY) === asked.nonce) return false;
  write(store, STARTED_KEY, asked.nonce);
  return read(store, STARTED_KEY) === asked.nonce;
}

/**
 * Whether this tab has been to Google for this request, so the account it came back with is the one picked there.
 * Never from the page's address alone, which anything can open. A tab Chrome moved Google's return into, from another
 * of its profiles, has not: the sign-in provider refuses a return its own profile did not start, and the tab goes to
 * Google once from there (`startGoogleHere`).
 */
export function googleStartedHere(store: () => KeyValueStore = thisTab): boolean {
  const asked = desktopSignInRequest();
  return asked !== null && read(store, STARTED_KEY) === asked.nonce;
}

/**
 * The link that hands a code to the app: its own scheme, with the nonce the window asked with. The code goes in the
 * field installed shells call `ticket`.
 */
export function appLink(scheme: string, code: string, nonce: string): string {
  return `${scheme}://${LINK_HOST}?${new URLSearchParams({ ticket: code, nonce })}`;
}

/**
 * The address that hands a code to the app over https, for the iPhone's sheet: on this site, with the code and nonce
 * after the `#`, which never reaches a server's log.
 */
export function backLink(code: string, nonce: string, origin: string = window.location.origin): string {
  return `${origin}${DESKTOP_SIGN_IN_BACK_PATH}#${new URLSearchParams({ ticket: code, nonce })}`;
}

/**
 * Why the iPhone's sign-in stopped at the page's click, for the app's server log: iOS's refusal of the hand-back over
 * https as the plugin wrote it, or, with none on the address, the causes that leave none, with the iOS version the
 * browser names.
 */
export function stoppedForATap(asked: Pick<DesktopSignInRequest, 'refused'>, agent: string = navigator.userAgent): string {
  if (asked.refused) return asked.refused;
  const ios = agent.match(/\bOS (\d+(?:_\d+)*) like Mac OS X/)?.[1]?.replaceAll('_', '.') ?? 'unknown';
  return `iOS ${ios}: the address carried no refusal, so the sheet never asked over https: an app build from before the retry, iOS before 17.4, an app that does not pass handBackOverHttps, or back=https lost on the way back from Google`;
}

export type DesktopSignInBrowserPage =
  | { state: 'not-from-app' }
  | { state: 'signing-out' }
  | { state: 'ready' }
  | { state: 'asking' }
  | { state: 'sent'; link: string }
  | { state: 'taken'; link: string }
  | { state: 'expired' }
  | { state: 'failed' };

/** The states in which the page has something to ask or tell the person; in the others it works, or its sheet is closing. */
const NEEDS_THE_PERSON: readonly DesktopSignInBrowserPage['state'][] = ['not-from-app', 'ready', 'expired', 'failed'];

// The request this page has needed the person for, by its fingerprint. From then on the app's page stays up, so what
// follows a click ("Sending", the link again) shows too.
let askedThePerson: string | null = null;
const askedListeners = new Set<() => void>();
const onAsked = (listener: () => void) => {
  askedListeners.add(listener);
  return () => void askedListeners.delete(listener);
};
const heldNow = () => {
  const nonce = askedNonce(window.location);
  return nonce !== null && nonce !== askedThePerson;
};

/**
 * Whether the app's hand-over page still has nothing for the person, for the sign-in gate, which keeps its placeholder
 * over the page meanwhile: true on the browser's sign-in page until `useDesktopSignInBrowserPage` first waits for the
 * click, fails or expires.
 */
export const useHandOverHeld = (): boolean => useSyncExternalStore(onAsked, heldNow);

export interface DesktopSignInBrowserPageOptions {
  /** The session signed in on this page. */
  session: Pick<ProviderSession, 'person' | 'token' | 'signOut'>;
  /** The app's own link scheme, as its shell registers it. */
  scheme: string;
}

/**
 * The browser's sign-in page once signed in. Signed in as an account other than the one the window asked for, or asked
 * for Google's list, or for Microsoft at all, and not back from the provider, it only signs out: the app's sign-in
 * screen then goes to the provider the window asked for (`desktopSignInRequest().with`) for the account asked, through
 * `startGoogleHere`. Otherwise it is `ready`: the app draws which account goes to the app and a
 * button that calls `handOver`, and the state says where the hand-over stands for the app to draw. The kit's words for
 * it, one plain step: a heading "Finish signing in to <App>", "Signed in as <address>. Continue only if you just started
 * signing in from <App>.", and a button "Continue to <App>" that names no address, so it fits a phone. The condition is
 * what the click is for: another app can open this page. Asked by the iPhone's sheet for the hand-back over https, it
 * skips `ready` and hands over. Stopped at `ready` in an iPhone's browser, it tells the app's server why, once, since
 * the sheet waited over https only when nothing went wrong. `again` decides again, for a link the browser did not open or that expired, or a
 * sign-out that failed; it is the person's click too, so it hands over without `ready`. In a sign-in gate given its
 * `iphoneSignIn`, the page shows only from the first state that needs the person: until then it works under the gate's
 * placeholder (`useHandOverHeld`).
 */
export function useDesktopSignInBrowserPage({
  session,
  scheme,
}: DesktopSignInBrowserPageOptions): DesktopSignInBrowserPage & { handOver(): void; again(): void } {
  const [now, setNowOnly] = useState<DesktopSignInBrowserPage>(() => (desktopSignInRequest() ? { state: 'asking' } : { state: 'not-from-app' }));
  // Each state it moves to goes in the sign-in record, once.
  const recorded = useRef<DesktopSignInBrowserPage['state'] | null>(null);
  const setNow = useCallback((next: DesktopSignInBrowserPage) => {
    if (recorded.current !== next.state) {
      recorded.current = next.state;
      recordSignInStep(`hand-over-${next.state}` satisfies Step);
      if (next.state === 'taken') endSignInRecord();
    }
    if (NEEDS_THE_PERSON.includes(next.state)) {
      askedThePerson = askedNonce(window.location);
      for (const listener of askedListeners) listener();
    }
    setNowOnly(next);
  }, []);
  const latest = useRef(session);
  latest.current = session;
  const started = useRef(false);
  const code = useRef('');
  const told = useRef('');

  const send = useCallback(async () => {
    const asked = desktopSignInRequest();
    if (!asked) return setNow({ state: 'not-from-app' });
    setNow({ state: 'asking' });
    const answer = await post(latest.current, '/code', { fingerprint: asked.nonce }).catch(() => null);
    const body = answer?.ok ? ((await answer.json().catch(() => null)) as { code?: unknown } | null) : null;
    if (typeof body?.code !== 'string' || !body.code) return setNow({ state: 'failed' });
    code.current = body.code;
    const link = asked.overHttps ? backLink(body.code, asked.nonce) : appLink(scheme, body.code, asked.nonce);
    setNow({ state: 'sent', link });
    // A page load, never a change of history alone: the sheet catches only a navigation of the page.
    window.location.href = link;
  }, [scheme]);

  // `clicked` is the person's say-so: without it, a request that would hand over stops at `ready`, unless the iPhone's
  // sheet waits for it over https.
  const decide = useCallback((clicked: boolean) => {
    const asked = desktopSignInRequest();
    if (!asked) return setNow({ state: 'not-from-app' });
    const email = latest.current.person?.email?.toLowerCase() ?? null;
    // Microsoft is asked of Microsoft: a browser already signed in to the app, maybe with Google as the same address,
    // goes there from this tab first, so pressing Microsoft never hands over a session made with Google.
    const notAsked =
      asked.with === 'microsoft' || asked.account === 'choose' || (asked.account !== null && asked.account.account.toLowerCase() !== email);
    if (notAsked && !googleStartedHere()) {
      setNow({ state: 'signing-out' });
      latest.current.signOut().catch(() => setNow({ state: 'failed' }));
      return;
    }
    if (clicked || asked.overHttps) return void send();
    setNow({ state: 'ready' });
    if (asked.iphone && told.current !== asked.nonce) {
      told.current = asked.nonce;
      // Kept alive, so a tap that moves the page on before it is answered does not cancel it.
      void post(latest.current, '/stopped-for-a-tap', { reason: stoppedForATap(asked) }, { keepalive: true }).catch(() => undefined);
    }
  }, [send]);

  // A named account is compared once the person's email is known: a provider can know who is signed in a moment before
  // it has their email, and comparing then would sign out the very account the window asked for.
  const email = session.person?.email ?? null;
  useEffect(() => {
    if (started.current) return;
    const asked = desktopSignInRequest();
    if (asked && asked.account !== null && asked.account !== 'choose' && email === null) return;
    started.current = true;
    decide(false);
  }, [decide, email]);

  // Once the link is out: asks whether the app has signed in with it, and closes the tab when it has. The browser
  // closes only a tab with no pages behind it, so after a trip to Google the tab stays, saying the app is signed in.
  const sent = now.state === 'sent' ? now.link : null;
  useEffect(() => {
    if (!sent) return;
    const asked = code.current;
    let stopped = false;
    let next: ReturnType<typeof setTimeout> | undefined;
    const until = Date.now() + ASK_TAKEN_FOR_MS;
    const ask = async () => {
      const answer = await post(latest.current, '/status', { code: asked }).catch(() => null);
      const body = answer?.ok ? ((await answer.json().catch(() => null)) as { taken?: unknown } | null) : null;
      if (stopped) return;
      if (body?.taken === true) {
        setNow({ state: 'taken', link: sent });
        window.close();
      } else if (Date.now() < until) {
        next = setTimeout(() => void ask(), ASK_TAKEN_EVERY_MS);
      } else {
        setNow({ state: 'expired' });
      }
    };
    void ask();
    return () => {
      stopped = true;
      clearTimeout(next);
    };
  }, [sent]);

  const clicked = useCallback(() => decide(true), [decide]);
  return { ...now, handOver: clicked, again: clicked };
}
