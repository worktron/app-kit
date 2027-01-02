import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { noAccountFor, SIGN_IN_UNREACHABLE, TICKET_FAILED, type GoogleReturnProps, type NoAccount, type Outcome, type ProviderSession, type SignedInPerson, type SignInProvider } from '../../web/sign-in/provider';
import type { KeyValueStore } from '../../web/storage';
import { STAND_IN_CODE } from './code.js';

export { STAND_IN_CODE };
export const WRONG_CODE = 'That code did not match. Use the newest email, or send a new code.';

const PERSON_KEY = 'stand-in.person';
/** The account the stand-in's Google or Microsoft picked, kept in the store of the tab that went, as Clerk keeps its sign-in in its client. */
const GOOGLE_KEY = 'stand-in.google';
const TICKET_PREFIX = 'stand-in-ticket:';

/** A one-time ticket the stand-in takes, signing in as the address, as a server's ticket for that person would. */
export function standInTicket(email: string): string {
  return `${TICKET_PREFIX}${email}`;
}

/** Everything the stand-in was asked, for tests to check. */
export interface StandInCalls {
  google: { callbackPath: string; account: string | null }[];
  microsoft: { callbackPath: string; account: string | null }[];
  sendEmailCode: string[];
  checkEmailCode: string[];
  /** Each address whose account an emailed code made. */
  signUps: string[];
  tickets: string[];
  signOut: number;
  tokens: { fresh: boolean }[];
}

export interface StandInSignIn extends SignInProvider {
  calls: StandInCalls;
  /** Signs someone in as if the provider had, as a sign-in in another tab would. */
  signInAs(person: SignedInPerson): void;
  /** Ends the session as if from elsewhere: another tab, or the provider. */
  endSession(): void;
  /** The provider now knows whether anyone is signed in. */
  finishLoading(): void;
}

export interface StandInOptions {
  /** Who is signed in when the page loads, unless `store` remembers otherwise. */
  person?: SignedInPerson | null;
  /** False keeps the stand-in loading until `finishLoading`, as a provider's script still on its way. */
  loaded?: boolean;
  /**
   * Keeps who is signed in across page loads, as a provider's cookie does, and the trip to Google. The browser
   * test passes sessionStorage; unit tests leave it out.
   */
  store?: KeyValueStore;
  /** What a Google or Microsoft sign-in does. The default leaves the page for the callback path, as the real trip does. */
  leaveForGoogle?: (callbackPath: string) => void;
  /**
   * The addresses that have an account, for an emailed code. Every address has one when this is left out. Accounts an
   * emailed code makes are kept in memory only, so a page load forgets them, as a test's fresh stand-in would.
   */
  accounts?: string[];
  /**
   * After a sign-in by ticket, as in a Mac or iPhone app's window, leave the page once and come back to the same
   * address, as Clerk's renewal of its cookie does in WebKit, with `renewing` true until the page goes. Off by default,
   * since the stand-in's own cookie is never capped. `leaveForRenewal` is how it leaves: a reload unless a test says.
   */
  renewsAfterSignIn?: boolean;
  leaveForRenewal?: () => void;
  /**
   * Every sign-out fails: `refused` by the provider, or with `no-answer` from it. As with Clerk, the page has let go of
   * the person first, and the person is signed in again on the next page load.
   */
  signOutFails?: 'refused' | 'no-answer';
  /**
   * Every emailed code fails to send, or every check of one fails, as when the provider cannot be reached: the step
   * answers `SIGN_IN_UNREACHABLE` and nobody is signed in.
   */
  emailCodeFails?: 'send' | 'check';
  /**
   * Every return from Google or Microsoft is refused because the person has no account, as by a Clerk instance that
   * takes no new ones: with the address, or with null, as when the provider does not say it.
   */
  noAccount?: NoAccount;
}

/** A sign-in provider with no network, for tests of the kit and of apps built on it. */
export function standInSignIn({
  person = null,
  loaded = true,
  store,
  leaveForGoogle = (path) => window.location.assign(path),
  accounts,
  renewsAfterSignIn = false,
  leaveForRenewal = () => window.location.reload(),
  signOutFails,
  emailCodeFails,
  noAccount,
}: StandInOptions = {}): StandInSignIn {
  const stored = store?.getItem(PERSON_KEY);
  let state = { loaded, renewing: false, person: stored ? (JSON.parse(stored) as SignedInPerson) : stored === '' ? null : person };
  // A sign-in by ticket on this page, which a renewal follows when the stand-in is told to make one.
  let signedInByTicket = false;
  let tokenCount = 0;
  const usedTickets = new Set<string>();
  const known = accounts ? new Set(accounts) : null;
  // Addresses sent a code with sign-up on and no account yet: the right code makes the account, as Clerk's does.
  const signingUp = new Set<string>();
  const listeners = new Set<() => void>();
  const calls: StandInCalls = { google: [], microsoft: [], sendEmailCode: [], checkEmailCode: [], signUps: [], tickets: [], signOut: 0, tokens: [] };

  const set = (next: Partial<typeof state>) => {
    state = { ...state, ...next };
    if ('person' in next) store?.setItem(PERSON_KEY, state.person ? JSON.stringify(state.person) : '');
    for (const listener of listeners) listener();
  };
  /** The page lets go of the person, whom the provider still has: not written to the store the next page load reads. */
  const letGo = (loaded: boolean) => {
    state = { ...state, person: null, loaded };
    for (const listener of listeners) listener();
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const ok: Outcome = { ok: true };
  // Google's trip and Microsoft's are the same here: the account named, or the one picked from the list, signs in.
  const trip = (asked: StandInCalls['google'], { callbackPath, account }: { callbackPath: string; account: string | null }) => {
    asked.push({ callbackPath, account });
    store?.setItem(GOOGLE_KEY, account ?? 'chosen@example.com');
    leaveForGoogle(callbackPath);
    return ok;
  };

  const session = {
    token: async (options?: { fresh?: boolean }) => {
      calls.tokens.push({ fresh: options?.fresh === true });
      // Not before it has loaded, as Clerk's token waits for its script.
      if (!state.loaded) await new Promise<void>((done) => {
        const stop = subscribe(() => {
          if (!state.loaded) return;
          stop();
          done();
        });
      });
      if (!state.person) return null;
      if (options?.fresh) tokenCount++;
      return `stand-in-token-${tokenCount}`;
    },
    tokenNow: () => (state.person ? `stand-in-token-${tokenCount}` : null),
    google: async (options: { callbackPath: string; account: string | null }) => trip(calls.google, options),
    microsoft: async (options: { callbackPath: string; account: string | null }) => trip(calls.microsoft, options),
    sendEmailCode: async (email: string, options?: { signUp?: boolean }): Promise<Outcome> => {
      calls.sendEmailCode.push(email);
      if (emailCodeFails === 'send') return { ok: false, message: SIGN_IN_UNREACHABLE };
      signingUp.delete(email);
      if (known && !known.has(email)) {
        if (!options?.signUp) return { ok: false, message: noAccountFor(email) };
        signingUp.add(email);
      }
      return ok;
    },
    checkEmailCode: async (code: string, email: string): Promise<Outcome> => {
      calls.checkEmailCode.push(code);
      if (emailCodeFails === 'check') return { ok: false, message: SIGN_IN_UNREACHABLE };
      if (code !== STAND_IN_CODE) return { ok: false, message: WRONG_CODE };
      if (known && !known.has(email)) {
        if (!signingUp.delete(email)) return { ok: false, message: noAccountFor(email) };
        known.add(email);
        calls.signUps.push(email);
      }
      set({ person: { id: `person-${email}`, email } });
      return ok;
    },
    ticket: async (ticket: string): Promise<Outcome> => {
      calls.tickets.push(ticket);
      // A ticket works once, as a provider's does.
      if (!ticket.startsWith(TICKET_PREFIX) || usedTickets.has(ticket)) return { ok: false, message: TICKET_FAILED };
      usedTickets.add(ticket);
      const email = ticket.slice(TICKET_PREFIX.length);
      signedInByTicket = true;
      set({ person: { id: `person-${email}`, email } });
      return ok;
    },
    // The stand-in's cookie is never capped, so it renews only when told to, as Clerk does in WebKit.
    renewAfterSignIn: () => {
      if (!renewsAfterSignIn || !signedInByTicket) return false;
      signedInByTicket = false;
      set({ renewing: true });
      leaveForRenewal();
      return true;
    },
    signOut: async () => {
      calls.signOut++;
      if (signOutFails) {
        letGo(false);
        if (signOutFails === 'no-answer') return new Promise<void>(() => {});
        await Promise.resolve();
        letGo(true);
        throw new Error('the stand-in was told to refuse the sign-out');
      }
      set({ person: null });
    },
  };

  function useSession(): ProviderSession {
    const now = useSyncExternalStore(subscribe, () => state);
    return { ...session, loaded: now.loaded, person: now.person, renewing: now.renewing };
  }

  /**
   * Google said yes when the trip was started from this tab, and no otherwise: a return finished where no trip started,
   * as when Chrome moves it into another of its profiles, is refused, as Clerk refuses a sign-in its own client did not
   * start.
   */
  function GoogleReturn({ onUnfinished }: GoogleReturnProps) {
    const ran = useRef(false);
    useEffect(() => {
      if (ran.current) return;
      ran.current = true;
      const account = store?.getItem(GOOGLE_KEY);
      store?.removeItem(GOOGLE_KEY);
      if (account && noAccount) onUnfinished(noAccount);
      else if (account) set({ person: { id: `person-${account}`, email: account } });
      else onUnfinished();
    }, [onUnfinished]);
    return null;
  }

  return {
    Root: ({ children }: { children: ReactNode }) => <>{children}</>,
    useSession,
    GoogleReturn,
    calls,
    signInAs: (who) => set({ person: who }),
    endSession: () => set({ person: null }),
    finishLoading: () => set({ loaded: true }),
  };
}
