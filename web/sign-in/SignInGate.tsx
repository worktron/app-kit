import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { type ByThemselves, DrawnUpdateLine } from '../../tauri/window/lines';
import { asksServer, SERVER_ANSWER_WAIT_MS } from '../connection';
import { GateUpdateLine, SignInProblemLine } from '../lines';
import { namedApp } from '../title';
import { announceSignedOut, numberSignIn, setCurrentSession } from './current';
import type { IphoneSignIn } from './iphone-sign-in';
import { setSignInProblem } from './problem';
import { ensureSignInRecord, recordSignInStep, signInRecordEnds } from './record';
import { type NoAccount, noAccountFor, noAccountWith, type Outcome, type ProviderSession, type SignedInPerson, type SignInProvider, type SignInWith } from './provider';
import {
  currentAddress,
  forgetAccount,
  googleCallback,
  heldForSignIn,
  holdForSignIn,
  lastAccount,
  lastAccountWith,
  lastSignedIn,
  noteTripWith,
  rememberAccount,
  rememberAccountWith,
  rememberReturn,
  rememberSignedIn,
  takeReturn,
  tripWith,
} from './remembered';

/** Where Google and Microsoft send the browser back to, unless the gate is told another. The server must answer it with the app. */
export const GOOGLE_CALLBACK_PATH = '/sso-callback';

export const GOOGLE_UNFINISHED = 'Signing in with Google did not finish. Try again, or use an emailed code.';
export const MICROSOFT_UNFINISHED = 'Signing in with Microsoft did not finish. Try again, or use an emailed code.';
export const SESSION_ENDED = 'Your session ended. Sign in again to carry on where you were.';
/** What the gate says when the provider has not loaded within `PROVIDER_LOAD_WAIT_MS`: over the placeholder, or to a sign-in pressed in an open app. */
export const SIGN_IN_NOT_LOADED = 'Sign-in could not load. Check your connection and try again.';
/** What the gate says over the placeholder when a sign-out failed, or had no answer within `PROVIDER_LOAD_WAIT_MS`. */
export const SIGN_OUT_FAILED = 'Signing out did not work. You may still be signed in.';
/** How long the gate waits for the provider, to load or to sign someone out, before it says so. */
export const PROVIDER_LOAD_WAIT_MS = 20_000;

/**
 * The attribute the gate puts on `<html>` saying what it shows: `placeholder`, `sign-in` (the app's sign-in screen),
 * `app` (the app, drawn, someone signed in) or `app-signed-out` (an open gate's app, drawn with nobody signed in).
 * `expectQuietSignIn` in `app-kit/web/playwright` reads it.
 */
export const GATE_SHOWS_ATTRIBUTE = 'data-sign-in-gate';
type GateShows = 'placeholder' | 'sign-in' | 'app' | 'app-signed-out';

/** Which account a sign-in asks Google or Microsoft for. Named for Google, which it was written for first. */
export type GoogleAccount = 'remembered' | 'choose' | { account: string };

/** The account to name to Google or Microsoft, or null for its list. */
export function accountFor(choice: GoogleAccount, remembered: string | null): string | null {
  if (choice === 'choose') return null;
  if (choice === 'remembered') return remembered;
  return choice.account;
}

/** What the app's sign-in screen works with. */
export interface SignIn {
  /**
   * The account this app last signed in with on this device, for Continue as that account, or null. The person's own
   * Sign out forgets it; a session the server ended keeps it.
   */
  lastAccount: string | null;
  /** Which provider `lastAccount` signed in with, so Continue as goes back to it: Google unless it was Microsoft. */
  lastAccountWith: SignInWith;
  /** Something to say above the buttons: Google or Microsoft did not finish, or its account has none here, or the server ended the session. */
  notice: string | null;
  /**
   * In an open gate, while it draws this screen because the server ended the session: puts the app back, signed out.
   * Null otherwise, so the screen offers it only then.
   */
  continueSignedOut: (() => void) | null;
  /**
   * Google, returning to this address. `remembered` names the last account to Google, so it shows no page while it is
   * still signed in to it; `choose` has Google list its accounts, as does `remembered` with no account remembered. An
   * account named outright is for a choice made elsewhere, as in a desktop app's window that hands sign-in to the browser.
   */
  google(account: GoogleAccount): Promise<Outcome>;
  /**
   * Microsoft, as `google` is Google: work, school and personal accounts. Microsoft fills a named account in on its own
   * page, so Continue as may still show that page where Google would not.
   */
  microsoft(account: GoogleAccount): Promise<Outcome>;
  /** Emails the address a code; with the gate's `signUp`, an address with no account gets one too, to make it. */
  sendEmailCode(email: string): Promise<Outcome>;
  checkEmailCode(code: string, email: string): Promise<Outcome>;
}

const SignInContext = createContext<SignIn | null>(null);
const SignOutContext = createContext<(() => void) | null>(null);
const AppDrawnContext = createContext<() => void>(() => {});
const PersonContext = createContext<SignedInPerson | null>(null);

/** For the app's sign-in screen: the one the gate draws while nobody is signed in, or, in an open gate, anywhere in the app. */
export function useSignIn(): SignIn {
  const signIn = useContext(SignInContext);
  if (!signIn) throw new Error('useSignIn is for the screen the sign-in gate draws while nobody is signed in, or for any screen inside an open gate.');
  return signIn;
}

/**
 * Signs out with no page load, straight to the sign-in screen, and forgets the account, so that screen offers no
 * Continue as. Null outside the gate, so the app draws no Sign out there.
 */
export const useSignOut = () => useContext(SignOutContext);

/** Who is signed in, or null outside the gate. */
export const usePerson = () => useContext(PersonContext);

/** Tells the gate the app has drawn its first screen with its first data, so the placeholder goes in the same frame. */
export const useAppDrawn = () => useContext(AppDrawnContext);

export interface SignInGateProps {
  /** Null draws the app with no sign-in, for a server that runs open on this machine: `signInFromEnvironment` gives it. */
  provider: SignInProvider | null;
  /** The one steady placeholder: the app's wordmark on its own background. */
  placeholder: ReactNode;
  /** The app's sign-in screen, which uses `useSignIn`: in an open gate, drawn only when the server ends the session. */
  signedOut: ReactNode;
  /**
   * The app is drawn for people who are not signed in too, with `usePerson()` null, and puts its own sign-in screen at
   * its own address, with `useSignIn`, which works anywhere inside the gate. A browser that was not signed in last time
   * draws the app at once, without waiting for the provider, and its requests go without a token until the provider
   * has loaded; one that was holds `whileReturning` until it has, as a closed gate does. The app starts again at the
   * same address whenever the person changes, so nothing of one person's stays on screen. The server ending a session
   * draws `signedOut` over the address, with `continueSignedOut` to put the app back.
   */
  open?: boolean;
  /**
   * What to draw while the provider loads in a browser that was signed in last time, and, with `waitForFirstDraw`,
   * until the app is drawn. The placeholder unless the app says otherwise, as when its own bar draws the wordmark in
   * another place and the placeholder's would jump: then the name in the bar alone, the React twin of index.html's
   * `html[data-signed-in-before] #root:empty::before` (README, "The name before the code, in one picture or two").
   */
  whileReturning?: ReactNode;
  /**
   * Show nothing of the app until it calls `useAppDrawn`'s function, with the placeholder held up meanwhile after a
   * sign-in, so the whole screen appears at once. Every screen calls it once its first data is in or has failed.
   */
  waitForFirstDraw?: boolean;
  /**
   * An emailed code to an address with no account makes the account once the code is checked. Off, such an address is
   * told it has none, as an app that serves only its owner wants.
   */
  signUp?: boolean;
  callbackPath?: string;
  /**
   * From `iphoneSignInForGate` in `app-kit/tauri/iphone-sign-in`. Given, the gate runs iPhone Google sign-in's
   * in-between steps itself, and every screen from the tap to the app's is the placeholder, unchanged, never the app's
   * sign-in screen. In the iPhone app, `useSignIn().google` opens Apple's sheet, and the gate takes the sign-in it hands
   * back, so the app's screen calls neither `signInInSheet` nor `useDesktopSignInWindow`. On the page the sheet, or a
   * desktop app's browser, opens, signed out, the gate goes to Google without drawing the app's sign-in screen, which
   * shows only after Back from Google, or when the trip cannot start, with the reason as `notice`. Signed in there, the
   * placeholder stands over the app's own hand-over page until that page needs the person.
   */
  iphoneSignIn?: IphoneSignIn;
  /**
   * The app's one update line, which the gate draws itself, pinned along the bottom of the window on every screen and at
   * any scroll, with the name given to `nameApp`: a release found, installing or failed, or a newer build installed, as a
   * band, in the Mac window; a newer deploy of the site as the quiet line, everywhere. `scheme` is the app's own link
   * scheme, the one `Site::scheme` names, which Update opens to install a release; null for an app with no Mac window.
   * `reloadsItself` is `useNewBuild`'s option of that name, and `restartsWhileAway`, the same unless given, whether the
   * Mac app may restart by itself into a release while the person is away. `'own'` for an app that draws its own line, with `useUpdate`
   * and `updateMessage` from app-kit/tauri/window. Inside the gate a placed `UpdateLine` or `NewBuildLine` draws nothing.
   */
  updateLine: UpdateLineSetting;
  children: ReactNode;
}

/** The sign-in gate's `updateLine`: the gate draws the update line, or the app draws its own. */
export type UpdateLineSetting = ({ scheme: string | null } & ByThemselves) | 'own';

/** The update line the gate draws, with the app's name from `nameApp`, or the page's title when it was never called. */
function GateLine({ scheme, ...byThemselves }: { scheme: string | null } & ByThemselves) {
  const named = namedApp();
  useEffect(() => {
    if (!named) console.error('[app-kit] the update line names the app with nameApp, which was never called; it uses the page title instead.');
  }, [named]);
  return <DrawnUpdateLine appName={named || document.title} scheme={scheme} {...byThemselves} />;
}

/**
 * The app once someone is signed in, and the app's own sign-in screen until then, at whatever address the person asked
 * for, so a sign-in lands where they were. Signing in and out load no page beyond the provider's own trip to Google.
 * A request the server refuses brings sign-in up over the current address.
 */
export function SignInGate({ provider, updateLine, ...props }: SignInGateProps) {
  const Root = provider?.Root;
  return (
    <>
      <GateUpdateLine.Provider value={updateLine === 'own' ? 'own' : 'kit'}>
        {provider && Root ? (
          <Root>
            <Gate provider={provider} updateLine={updateLine} {...props} />
          </Root>
        ) : (
          props.children
        )}
      </GateUpdateLine.Provider>
      {updateLine !== 'own' && <GateLine {...updateLine} />}
      {provider && <SignInProblemLine />}
    </>
  );
}

/** Loads the page again once the server answers; with no answer the page stays, with what it says. */
async function loadAgain(): Promise<void> {
  const answered = await asksServer({ signal: AbortSignal.timeout(SERVER_ANSWER_WAIT_MS) });
  if (answered) window.location.reload();
  else console.warn('[app-kit sign-in] the server did not answer, so the page is not loaded again');
}

/** A sign-out under way, kept until the provider says it is done, through every Try again. */
interface SignOutAsked {
  forget: boolean;
  /** What the gate forgot as it asked, put back when the sign-out fails. */
  account: string | null;
  accountWith: SignInWith;
  tries: number;
  ended: boolean;
}

/** What a return from Google or Microsoft with nobody signed in says: that there is no account, or to try again. */
function returnNotice(signInWith: SignInWith | null, noAccount?: NoAccount): string {
  if (noAccount) return noAccount.email ? noAccountFor(noAccount.email) : noAccountWith(signInWith ?? 'google');
  return signInWith === 'microsoft' ? MICROSOFT_UNFINISHED : GOOGLE_UNFINISHED;
}

/** The provider by the name people know it by, for the console. */
const providerName = (signInWith: SignInWith) => (signInWith === 'microsoft' ? 'Microsoft' : 'Google');

// With no iPhone sign-in, nothing is handed back.
const WAITING = { state: 'waiting' } as const;
const useNoWindow = () => WAITING;
const useNeverHeld = () => false;

function Gate({
  provider,
  placeholder,
  signedOut,
  whileReturning = placeholder,
  waitForFirstDraw = false,
  signUp = false,
  open = false,
  callbackPath = GOOGLE_CALLBACK_PATH,
  iphoneSignIn,
  children,
}: SignInGateProps & { provider: SignInProvider }) {
  const session = provider.useSession();
  const { loaded, person } = session;
  const { GoogleReturn } = provider;
  // A sign-out the provider has not said is done: its answer decides, never who the session says is signed in, since
  // Clerk drops the person before it asks its server and leaves them dropped when that fails.
  const [signingOut, setSigningOut] = useState<'waiting' | 'failed' | null>(null);
  const [notLoaded, setNotLoaded] = useState(false);
  // Whether this is the page Apple's sheet or a desktop app's browser opened to sign the app in, asked as it loads.
  const [signsAppIn] = useState(() => (iphoneSignIn?.asked() ?? null) !== null);
  // Whether this page has shown the sign-in screen, and so holds the placeholder up until the app is drawn rather than
  // going blank; a window loading again in the middle of taking a sign-in, for the provider's renewal, came through it
  // too, and the page that signs an app in draws the placeholder whoever the browser was signed in as.
  const [cameThroughSignIn, setCameThroughSignIn] = useState(() => lastSignedIn() !== true || heldForSignIn() || signsAppIn);
  // Which app the app has drawn: in an open gate, the one for this person or for nobody, since it starts again on each
  // change; in a closed one there is only the signed-in app, and a sign-out forgets it was drawn.
  const drawnKey = open ? (person?.id ?? 'signed-out') : 'signed-in';
  const drawnKeyNow = useRef(drawnKey);
  drawnKeyNow.current = drawnKey;
  const [drawnFor, setDrawnFor] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // In an open gate: the server ended the session, so the app's sign-in screen stands over the address.
  const [signInAsked, setSignInAsked] = useState(false);
  const [returningFromGoogle, setReturningFromGoogle] = useState(() => window.location.pathname === callbackPath);
  const markAppDrawn = useCallback(() => setDrawnFor(drawnKeyNow.current), []);
  // On the page Apple's sheet opens: whether it is leaving for Google or Microsoft, or shows the sign-in screen after all.
  const [tripStep, setTripStep] = useState<'undecided' | 'leaving' | 'form'>('undecided');
  // In the iPhone app: the sheet is open or its sign-in is being taken.
  const [inSheet, setInSheet] = useState(false);

  // The latest session, for the fetch wrapper, which holds on to one object across renders.
  const latest = useRef<ProviderSession>(session);
  latest.current = session;
  // Numbered as the gate draws, so the same person back after someone else, or after nobody, is another sign-in.
  const signInNumber = useRef<number | null>(null);
  signInNumber.current = numberSignIn(session.person?.id ?? null);
  const signedInAt = useRef(0);
  const wasSignedOut = useRef<boolean | null>(null);
  const openNow = useRef(open);
  openNow.current = open;
  // In an open gate, a browser not signed in last time draws the app before the provider loads: its requests go
  // without a token then rather than wait on the provider's script, which may never come.
  const tokenWaits = () => !openNow.current || latest.current.loaded || lastSignedIn() === true;

  // Sign-ins pressed before the provider has loaded, as an open gate allows, waiting for it. Asked only then, so a
  // provider already in is called in the same turn as the press, as before open gates.
  const loadWaiters = useRef(new Set<() => void>());
  useEffect(() => {
    if (!loaded) return;
    for (const done of loadWaiters.current) done();
    loadWaiters.current.clear();
  }, [loaded]);
  const providerLoaded = useCallback((): Promise<boolean> => {
    if (latest.current.loaded) return Promise.resolve(true);
    console.log('[app-kit sign-in] sign-in pressed before the provider loaded: waiting for it');
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        resolve(true);
      };
      const timer = setTimeout(() => {
        loadWaiters.current.delete(done);
        console.warn(`[app-kit sign-in] the provider had not loaded ${PROVIDER_LOAD_WAIT_MS / 1000} s after sign-in was pressed: told the person to try again`);
        resolve(false);
      }, PROVIDER_LOAD_WAIT_MS);
      loadWaiters.current.add(done);
    });
  }, []);

  // The person's own Sign out forgets the account; a session the server ended keeps it, so signing back in is one tap.
  // Forgotten before the provider answers, so a page closed meanwhile names nobody, and put back if the sign-out fails.
  const signOutAsked = useRef<SignOutAsked | null>(null);
  const trySignOut = useCallback(async () => {
    const asked = signOutAsked.current;
    if (!asked || asked.ended) return;
    const attempt = ++asked.tries;
    const forgetPerson = () => {
      if (asked.forget) forgetAccount();
      rememberSignedIn(false);
    };
    forgetPerson();
    // Signing out starts a record, so the log has the sign-out and the screens after it.
    ensureSignInRecord();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const noAnswer = new Promise<string>((resolve) => {
      timer = setTimeout(() => resolve(`no answer in ${PROVIDER_LOAD_WAIT_MS / 1000} s`), PROVIDER_LOAD_WAIT_MS);
    });
    // However late it comes, a sign-out that worked shows the sign-in screen.
    const answer = latest.current.signOut().then(
      () => {
        if (!asked.ended) {
          asked.ended = true;
          forgetPerson();
          setSigningOut(null);
        }
        return null;
      },
      (error: unknown) => `${error instanceof Error ? error.message : String(error)}`,
    );
    const failure = await Promise.race([answer, noAnswer]);
    clearTimeout(timer);
    if (failure === null || asked.ended || attempt !== asked.tries) return;
    console.warn(`[app-kit sign-in] signing out did not work: ${failure}`);
    if (asked.account !== null) {
      rememberAccount(asked.account);
      rememberAccountWith(asked.accountWith);
    }
    rememberSignedIn(true);
    recordSignInStep('sign-out-failed');
    setSigningOut('failed');
  }, []);
  const endSession = useCallback((forget: boolean) => {
    if (signOutAsked.current && !signOutAsked.current.ended) return;
    signOutAsked.current = { forget, account: lastAccount(), accountWith: lastAccountWith(), tries: 0, ended: false };
    setSigningOut('waiting');
    void trySignOut();
  }, [trySignOut]);
  const signOut = useCallback(() => endSession(true), [endSession]);

  // In a layout effect, which runs before any passive one: an app's first requests come from its own effects, and
  // children's effects run before their parent's, so a passive one here would let them go out without a token.
  useLayoutEffect(() => {
    setCurrentSession({
      token: (options) => (tokenWaits() ? latest.current.token(options) : Promise.resolve(null)),
      tokenNow: () => (tokenWaits() ? latest.current.tokenNow() : null),
      refused: () => {
        // Already signed out, as when a second request in flight is refused after the first: the sign-in screen is up. Or
        // signing out, which shows how it went.
        if (!latest.current.person || (signOutAsked.current && !signOutAsked.current.ended)) return;
        setNotice(SESSION_ENDED);
        if (openNow.current) setSignInAsked(true);
        endSession(false);
      },
      get signedInAt() {
        return signedInAt.current;
      },
      get signIn() {
        return signInNumber.current;
      },
    });
    return () => setCurrentSession(null);
  }, [endSession]);

  const personId = person?.id ?? null;
  const email = person?.email ?? null;
  useEffect(() => {
    if (!loaded || signingOut) return;
    rememberSignedIn(personId !== null);
    if (personId !== null) {
      if (wasSignedOut.current) signedInAt.current = Date.now();
      if (email) {
        rememberAccount(email);
        // The provider this tab's sign-in went to, noted as it left or as a desktop app's window asked the browser.
        const signedInWith = tripWith();
        if (signedInWith) {
          rememberAccountWith(signedInWith);
          noteTripWith(null);
        }
      }
      setReturningFromGoogle(false);
      setSignInAsked(false);
      // The sheet is done with, so a later Sign out shows the sign-in screen.
      setInSheet(false);
    } else {
      // Signed out here, in another tab or by the session ending: the sign-in screen is next, and a later sign-in
      // holds the placeholder up again until the app has drawn. What the page kept for the person goes.
      announceSignedOut();
      setCameThroughSignIn(true);
      // An open gate's signed-out app is another app, drawn by itself; it may have drawn already, before the provider loaded.
      if (!openNow.current) setDrawnFor(null);
    }
    wasSignedOut.current = personId === null;
  }, [loaded, personId, email, signingOut]);

  // Read again on each sign-in screen, since a sign-in on this page may have changed it.
  const remembered = personId === null ? lastAccount() : null;
  const rememberedWith = lastAccountWith();
  const signIn = useMemo<SignIn>(() => {
    // Google or Microsoft: the sheet in the iPhone app, else the provider's own trip, coming back to this address.
    const trip =
      (signInWith: SignInWith) =>
      async (account: GoogleAccount): Promise<Outcome> => {
        setNotice(null);
        // The sheet's address notes the provider itself, after deciding whether its secret can be asked with again.
        if (iphoneSignIn?.opensSheet()) {
          setInSheet(true);
          // Closed or failed: the sign-in screen again, ready. A refused hand-over says why, through the window's state.
          if (!(await iphoneSignIn.open(account, lastAccount(), signInWith))) setInSheet(false);
          return { ok: true };
        }
        noteTripWith(signInWith);
        const address = currentAddress();
        rememberReturn(address);
        ensureSignInRecord();
        if (!latest.current.loaded && !(await providerLoaded())) return { ok: false, message: SIGN_IN_NOT_LOADED };
        recordSignInStep(signInWith === 'microsoft' ? 'went-to-microsoft' : 'went-to-google');
        return latest.current[signInWith]({ callbackPath: googleCallback(callbackPath, address), account: accountFor(account, lastAccount()) });
      };
    return {
      lastAccount: remembered,
      lastAccountWith: rememberedWith,
      notice,
      continueSignedOut:
        open && signInAsked
          ? () => {
              setSignInAsked(false);
              setNotice(null);
            }
          : null,
      google: trip('google'),
      microsoft: trip('microsoft'),
      sendEmailCode: async (address) => {
        setNotice(null);
        // No provider's trip: an account signed in this way reads as Google's, as before the kit knew Microsoft.
        noteTripWith(null);
        ensureSignInRecord();
        if (!latest.current.loaded && !(await providerLoaded())) return { ok: false, message: SIGN_IN_NOT_LOADED };
        recordSignInStep('emailed-code');
        return latest.current.sendEmailCode(address, { signUp });
      },
      checkEmailCode: async (code, address) => {
        if (!latest.current.loaded && !(await providerLoaded())) return { ok: false, message: SIGN_IN_NOT_LOADED };
        const outcome = await latest.current.checkEmailCode(code, address);
        if (outcome.ok) rememberAccountWith(null);
        return outcome;
      },
    };
  }, [remembered, rememberedWith, notice, open, signInAsked, callbackPath, signUp, iphoneSignIn, providerLoaded]);

  // The sign-in a window is handed back, from Apple's sheet or the browser: the placeholder while it is taken, and the
  // sign-in screen with the reason if it fails.
  const useWindow = iphoneSignIn?.useWindow ?? useNoWindow;
  const handedBack = useWindow(session);
  useEffect(() => {
    if (handedBack.state === 'signing-in' && iphoneSignIn?.opensSheet()) setInSheet(true);
    if (handedBack.state === 'failed') {
      setInSheet(false);
      setNotice(handedBack.message);
    }
  }, [handedBack, iphoneSignIn]);

  // On the page Apple's sheet opens, signed out: straight to Google, once per tab, so Back from Google shows the
  // sign-in screen. React's development mode runs this twice; the second run finds the note written and leaves the
  // first run's trip alone. With storage blocked nothing can be noted, so the sign-in screen waits for a click.
  const signedOutHere = loaded && !signingOut && personId === null && !returningFromGoogle;
  useEffect(() => {
    if (!iphoneSignIn || !signedOutHere || tripStep !== 'undecided') return;
    const asked = iphoneSignIn.asked();
    if (!asked) return;
    const askedWith = iphoneSignIn.askedWith?.() ?? 'google';
    if (iphoneSignIn.noteGoingToGoogle()) {
      console.log(`[app-kit sign-in] signed out on the page that hands sign-in to an app: going to ${providerName(askedWith)} for ${asked === 'choose' ? 'its list of accounts' : asked === 'remembered' ? 'the account last used' : asked.account}`);
      setTripStep('leaving');
      void signIn[askedWith](asked).then((outcome) => {
        if (outcome.ok) return;
        setTripStep('form');
        setNotice(outcome.message);
      });
    } else if (!iphoneSignIn.wentToGoogle()) {
      setTripStep('form');
    } else {
      console.log(`[app-kit sign-in] signed out on the page that hands sign-in to an app, back from ${providerName(askedWith)} already: not going again`);
    }
  }, [iphoneSignIn, signedOutHere, tripStep, signIn]);

  // Back from Google, a page the browser kept as it was would still stand as it did when it left.
  useEffect(() => {
    if (!iphoneSignIn) return;
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) setTripStep('form');
    };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, [iphoneSignIn]);

  // A window still taking the sign-in handed back holds what stands until the take is done, so the app never shows
  // before the provider's cookie renewal, which starts only once the server has heard the sign-in was taken.
  const takingHandBack = handedBack.state === 'signing-in';

  // Back from Google and signed in: on to the address the person asked for, before the app, or the hold below, reads where
  // it is.
  if (loaded && person && !signingOut && !session.renewing && window.location.pathname === callbackPath) window.history.replaceState(null, '', takeReturn());

  // Signed in on the page that signs an app in: the app's own hand-over page works under the placeholder, so nothing of
  // it flashes by, and shows once it needs the person, as for the click that hands the sign-in to a Mac app.
  const useHandOverHeld = iphoneSignIn?.useHandOverHeld ?? useNeverHeld;
  const handOverHeld = useHandOverHeld();
  const held = (waitForFirstDraw && drawnFor !== drawnKey) || takingHandBack || (handOverHeld && person !== null);

  // The wordmark alone: where the signed-out page draws it, or, `returning`, the picture for a browser signed in last
  // time, which the sign-in record names apart.
  let shownReturning = false;
  // Whether that wordmark stands only because the provider has not loaded.
  let waitsToLoad = false;
  const wordmark = (returning: boolean): [GateShows, ReactNode] => {
    shownReturning = returning;
    return ['placeholder', returning ? whileReturning : placeholder];
  };
  const signInScreen: [GateShows, ReactNode] = ['sign-in', <SignInContext.Provider value={signIn}>{signedOut}</SignInContext.Provider>];

  /**
   * An open gate's app, for the person or for nobody, with the wordmark over it while it is hidden: while
   * Apple's sheet is up, and until the app is drawn. It starts again whenever the person changes, and stays mounted
   * under the wordmark, so closing the sheet finds it as it was.
   */
  const openApp = (): [GateShows, ReactNode] => {
    const over = inSheet || held ? wordmark(!!person && !cameThroughSignIn) : null;
    return [
      over ? over[0] : person ? 'app' : 'app-signed-out',
      <PersonContext.Provider value={person}>
        <AppDrawnContext.Provider value={markAppDrawn}>
          <SignInContext.Provider value={signIn}>
            {over?.[1]}
            <div key={drawnKey} style={{ display: 'contents', visibility: over ? 'hidden' : undefined }} aria-hidden={over ? true : undefined}>
              <SignOutContext.Provider value={person ? signOut : null}>{children}</SignOutContext.Provider>
            </div>
          </SignInContext.Provider>
        </AppDrawnContext.Provider>
      </PersonContext.Provider>,
    ];
  };

  const [shows, drawn] = ((): [GateShows, ReactNode] => {
    if (signingOut) return ['placeholder', placeholder];
    // Leaving for the provider's renewal of its cookie: what stood before stays until the page goes, and the app, not yet
    // drawn, never starts, so its requests do not go out for a page about to load again.
    if (session.renewing) return wordmark(!!person && !cameThroughSignIn);
    if (!loaded) {
      // An open gate draws the app at once for a browser that was not signed in last time, but not on a page where the
      // gate itself has a step to run once the provider is in: the return from Google, and the page Apple's sheet opens.
      if (open && lastSignedIn() !== true && !returningFromGoogle && !iphoneSignIn?.asked()) return openApp();
      waitsToLoad = true;
      return wordmark(!cameThroughSignIn);
    }

    if (!person) {
      if (returningFromGoogle) {
        return [
          'placeholder',
          <>
            {placeholder}
            <GoogleReturn
              onUnfinished={(noAccount) => {
                const back = takeReturn();
                console.log(`[app-kit sign-in] back from Google: ${noAccount ? 'no account for the person who signed in' : 'the sign-in did not finish in this tab'}, back to ${new URL(back, window.location.origin).pathname}`);
                recordSignInStep('back-unfinished');
                window.history.replaceState(null, '', back);
                setNotice(returnNotice(tripWith(), noAccount));
                setReturningFromGoogle(false);
              }}
            />
          </>,
        ];
      }
      if (iphoneSignIn) {
        const leaving = tripStep === 'leaving' || (tripStep === 'undecided' && !iphoneSignIn.wentToGoogle());
        if (leaving && iphoneSignIn.asked()) return wordmark(false);
      }
      // Apple's sheet is up, or a window is taking the sign-in handed back: the wordmark, the same picture until the app.
      if (inSheet || takingHandBack) return open ? openApp() : wordmark(false);
      if (open && !signInAsked) return openApp();
      return signInScreen;
    }

    if (open) return openApp();

    // Until the app has drawn its first data, it renders, so its requests go out, but nothing of it shows: the whole
    // screen appears at once. Only its connection line does, pinned along the bottom of the window outside the wrapper, so
    // a person waiting on a server that is down is told. The wrapper is always there, with no box of its own, so drawing the app never remounts it.
    const over = held ? wordmark(!cameThroughSignIn) : null;
    return [
      over ? over[0] : 'app',
      <PersonContext.Provider value={person}>
        <AppDrawnContext.Provider value={markAppDrawn}>
          {/* What stood while the provider loaded stays until the app is drawn: one steady thing, never a blank between. */}
          {over?.[1]}
          <div style={{ display: 'contents', visibility: over ? 'hidden' : undefined }} aria-hidden={over ? true : undefined}>
            <SignOutContext.Provider value={signOut}>{children}</SignOutContext.Provider>
          </div>
        </AppDrawnContext.Provider>
      </PersonContext.Provider>,
    ];
  })();

  // A provider that never loads says so, over the same wordmark; one that loads after all takes the line away.
  useEffect(() => {
    if (!waitsToLoad) return;
    const timer = setTimeout(() => {
      console.warn(`[app-kit sign-in] the provider had not loaded ${PROVIDER_LOAD_WAIT_MS / 1000} s after the page asked for it: told the person to try again`);
      ensureSignInRecord();
      recordSignInStep('not-loaded');
      setNotLoaded(true);
    }, PROVIDER_LOAD_WAIT_MS);
    return () => {
      clearTimeout(timer);
      setNotLoaded(false);
    };
  }, [waitsToLoad]);
  const signOutFailed = signingOut === 'failed';
  const loadFailed = notLoaded && waitsToLoad;
  useLayoutEffect(() => {
    if (signOutFailed) {
      // The provider has already let go of the person on this page, so the app comes back only with a page load.
      setSignInProblem({ message: SIGN_OUT_FAILED, actions: [{ label: 'Back to the app', run: loadAgain }, { label: 'Try again', run: trySignOut }] });
    } else if (loadFailed) {
      // Loaded again because a provider's script is asked for once a page.
      setSignInProblem({ message: SIGN_IN_NOT_LOADED, actions: [{ label: 'Try again', run: loadAgain }] });
    } else return;
    return () => setSignInProblem(null);
  }, [signOutFailed, loadFailed, trySignOut]);

  // What the gate shows, for tests that hold the steps between a tap and the app to the wordmark.
  useLayoutEffect(() => {
    document.documentElement.setAttribute(GATE_SHOWS_ATTRIBUTE, shows);
  }, [shows]);
  // And for the sign-in record, each time it changes. Signed in and showing the app, with no renewal under way, the
  // sign-in is over.
  const renewing = session.renewing;
  // Signing in or out, recorded before the screen it brings, and before the app's screen ends the record.
  const recordedSignedIn = useRef<boolean | null>(null);
  useLayoutEffect(() => {
    if (!loaded || signingOut) return;
    const signedIn = personId !== null;
    if (recordedSignedIn.current !== null && recordedSignedIn.current !== signedIn) {
      // A session that ended without Sign out, as the server ending it, starts a record too.
      if (!signedIn) ensureSignInRecord();
      recordSignInStep(signedIn ? 'signed-in' : 'signed-out');
    }
    recordedSignedIn.current = signedIn;
  }, [loaded, personId, signingOut]);
  const returningPicture = shows === 'placeholder' && shownReturning;
  useLayoutEffect(() => {
    recordSignInStep(returningPicture ? 'placeholder-returning' : shows);
  }, [shows, returningPicture]);
  useLayoutEffect(() => {
    if (shows === 'app' && !renewing) signInRecordEnds();
  }, [shows, renewing]);
  // From the hand-back until the app or the sign-in screen, a load of this window, as the provider's renewal makes,
  // draws the same picture: the first frame's script and this gate read the mark. So does each load of the page that
  // signs an app in, from its first until its hand-over page or the sign-in screen shows: the provider's own load on the
  // way back from Google, after it made or linked the account, knows the browser as signed in.
  useLayoutEffect(() => {
    if (takingHandBack || (signsAppIn && shows === 'placeholder')) holdForSignIn(true);
    else if ((shows === 'app' || shows === 'app-signed-out' || shows === 'sign-in') && !renewing) holdForSignIn(false);
  }, [takingHandBack, signsAppIn, shows, renewing]);
  useEffect(() => {
    if (renewing) recordSignInStep('renewing');
  }, [renewing]);
  useLayoutEffect(() => () => document.documentElement.removeAttribute(GATE_SHOWS_ATTRIBUTE), []);

  return <>{drawn}</>;
}
