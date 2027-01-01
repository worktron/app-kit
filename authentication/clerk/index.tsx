import { useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { ClerkProvider, useAuth, useClerk, useSignIn, useSignUp, useUser } from '@clerk/react';
import type { GoogleReturnProps, Outcome, ProviderSession, SignInProvider, SignInWith } from '../../web/sign-in/provider';
import { standInSignIn } from '../stand-in';
import { checkEmailCode, messageFor, sendEmailCode } from './email-code';
import { clerkMove, finishGoogleReturn, startProvider } from './google';
import { pageRenewal, type PageRenewal } from './renew';
import { signOutOfClerk } from './sign-out';
import { signInWithTicket } from './ticket';
import { sessionToken } from './token';
import { tokenStillGood } from './token-now';

export {
  CODE_LENGTH,
  cleanCode,
  checkEmailCode,
  googleAccountParams,
  messageFor,
  sendEmailCode,
  SIGN_UP_UNFINISHED,
  type EmailCodeSignIn,
  type EmailCodeSignUp,
} from './email-code';
export { signInWithTicket, type TicketSignIn } from './ticket';

/**
 * Clerk as the kit's sign-in provider. An app makes it once, outside React, and gives it to the sign-in gate. An app
 * with its own ClerkProvider and no gate, such as one that uses only the desktop sign-in part, reads the same session
 * with `useClerkSession` inside its own. A part of an app that needs more of Clerk than the kit asks for uses
 * Clerk's own hooks inside the gate, since the gate's provider is Clerk's.
 */
export function clerkSignIn({ publishableKey }: { publishableKey: string }): SignInProvider {
  function Root({ children }: { children: ReactNode }) {
    return (
      <ClerkProvider publishableKey={publishableKey} routerPush={clerkMove} routerReplace={clerkMove}>
        {children}
        <CaptchaPlace />
      </ClerkProvider>
    );
  }
  return { Root, useSession: useClerkSession, GoogleReturn };
}

/** The settings a page's build carries, as Vite's `import.meta.env` holds them. */
export interface PageSignInSettings {
  /** `stand-in` for browser tests, which drive the real sign-in screen with no network. */
  VITE_SIGN_IN?: string;
  VITE_CLERK_PUBLISHABLE_KEY?: string;
}

/**
 * Who signs in on this page, from its build's settings: the stand-in under `VITE_SIGN_IN=stand-in`, Clerk with a
 * publishable key, and nobody with neither, for a server that runs open on this machine; the sign-in gate given null
 * draws the app with no sign-in. A hosted build that lost its key is not left open by this: its server refuses to
 * start without its own keys, or refuses every request without a session.
 */
export function signInFromEnvironment(settings: PageSignInSettings): SignInProvider | null {
  if (settings.VITE_SIGN_IN === 'stand-in') return standInSignIn({ store: sessionStorage });
  const publishableKey = settings.VITE_CLERK_PUBLISHABLE_KEY?.trim();
  return publishableKey ? clerkSignIn({ publishableKey }) : null;
}

/**
 * Where Clerk draws its bot check's challenge, while nobody is signed in: a sign-up, by Google or by emailed code,
 * shows it when Clerk suspects a bot, and without the place Clerk refuses a suspected person with no way to prove
 * otherwise.
 */
function CaptchaPlace() {
  const { userId } = useAuth();
  return userId ? null : <div id="clerk-captcha" />;
}

// One per page, made as this module loads in a browser, before an app's screen code reads its address, since a page
// back from a renewal has a mark on it to take off.
let thisPage: PageRenewal | null = null;
/** One of the page's storages, or null when the browser refuses it, as some do with storage blocked. */
function pageStorage(which: 'localStorage' | 'sessionStorage'): Storage | null {
  try {
    return window[which];
  } catch {
    return null;
  }
}

/** Storage that holds nothing, for a browser that refuses the page's own: the renewal then never runs. */
const NO_STORAGE: Pick<Storage, 'getItem' | 'setItem'> = { getItem: () => null, setItem: () => {} };

function renewalHere(): PageRenewal {
  thisPage ??= pageRenewal({
    userAgent: navigator.userAgent,
    storage: pageStorage('localStorage') ?? NO_STORAGE,
    tabStorage: pageStorage('sessionStorage'),
    href: () => window.location.href,
    online: () => navigator.onLine,
    replace: (address) => window.history.replaceState(window.history.state, '', address),
    assign: (address) => window.location.assign(address),
    onRestored: (restored) =>
      window.addEventListener('pageshow', (event) => {
        if (event.persisted) restored();
      }),
    log: (line) => console.log(line),
    now: () => Date.now(),
  });
  return thisPage;
}
if (typeof window !== 'undefined') renewalHere();

/**
 * The Clerk adapter's session, read from whatever ClerkProvider it is inside: the gate's, or an app's own when it has
 * one and no gate, as one that uses only the desktop sign-in part.
 */
export function useClerkSession(): ProviderSession {
  const clerk = useClerk();
  const { isLoaded, userId, getToken } = useAuth();
  const { user } = useUser();
  const { signIn } = useSignIn();
  const { signUp } = useSignUp();
  const email = user?.primaryEmailAddress?.emailAddress ?? null;
  const name = user?.fullName ?? null;
  const person = useMemo(() => (userId ? { id: userId, email, name } : null), [userId, email, name]);
  const renewal = renewalHere();
  // Read so a change in the renewal draws again; what it says is asked of the renewal with Clerk as it is now.
  useSyncExternalStore(renewal.subscribe, renewal.state);
  const renewing = renewal.renewing(clerk, isLoaded);
  useEffect(() => {
    if (isLoaded) renewal.decideAtOpen(clerk);
  }, [isLoaded, clerk, renewal]);

  const start = async (signInWith: SignInWith, callbackPath: string, account: string | null): Promise<Outcome> => {
    const classic = clerk.client?.signIn;
    if (!classic) return { ok: false, message: messageFor(undefined, '') };
    return startProvider(classic, signInWith, { back: `${window.location.origin}${callbackPath}`, account });
  };

  return {
    loaded: isLoaded,
    person,
    token: (options) => sessionToken(getToken, options),
    tokenNow: () => tokenStillGood(clerk.session?.lastActiveToken),
    google: ({ callbackPath, account }) => start('google', callbackPath, account),
    microsoft: ({ callbackPath, account }) => start('microsoft', callbackPath, account),
    sendEmailCode: (address, options) => sendEmailCode(signIn, address, options),
    checkEmailCode: (code, address) => checkEmailCode(signIn, code, address, signUp),
    ticket: async (ticket) => {
      renewal.signingInByTicket();
      const outcome = await signInWithTicket(signIn, ticket).catch((error: unknown) => {
        renewal.ticketFailed();
        throw error;
      });
      if (!outcome.ok) renewal.ticketFailed();
      return outcome;
    },
    renewing,
    renewAfterSignIn: () => renewal.afterSignIn(clerk),
    signOut: () => signOutOfClerk(clerk),
  };
}

/**
 * Finishes the sign-in Google has sent back with Clerk's own redirect handling. With a session made, the gate moves on
 * to the asked address: Clerk's own move back to this page, which it makes when it had to make or link an account on
 * the way, stays in the page (`finishGoogleReturn`). Without one, the sign-in did not finish.
 */
function GoogleReturn({ onUnfinished }: GoogleReturnProps) {
  const clerk = useClerk();
  const ran = useRef(false);
  useEffect(() => {
    if (!clerk.loaded || ran.current) return;
    ran.current = true;
    void finishGoogleReturn(clerk, onUnfinished);
  }, [clerk, clerk.loaded, onUnfinished]);
  return null;
}
