import type { ComponentType, ReactNode } from 'react';

/** The person signed in, as the app shows them. */
export interface SignedInPerson {
  id: string;
  email: string | null;
  /** The person's name, when the provider knows one; left out or null when it does not. */
  name?: string | null;
}

/** The account providers the kit signs in with: Google, or Microsoft (work, school and personal accounts alike). */
export type SignInWith = 'google' | 'microsoft';

/** Whether a step worked, and if not, what to tell the person, in words that say what to do next. */
export type Outcome = { ok: true } | { ok: false; message: string };

/** What a desktop app's window says when the sign-in its browser handed it does not work. */
export const TICKET_FAILED = 'Signing in from the browser did not finish. Try again.';

/** What the person is told when an emailed-code step got no answer from the sign-in provider, as with no connection. */
export const SIGN_IN_UNREACHABLE = 'Sign-in could not be reached. Check your connection and try again.';

/** What the person is told when an address has no account and the app makes none. */
export const noAccountFor = (email: string) => `There is no account for ${email}.`;

/** The same after a Google or Microsoft sign-in, when the provider does not say which address was refused. */
export const noAccountWith = (signInWith: SignInWith) => `There is no account here for that ${signInWith === 'microsoft' ? 'Microsoft' : 'Google'} account.`;

/** Google or Microsoft said who the person is, and no account here is theirs: `email` is their address, or null when the provider did not say. */
export interface NoAccount {
  email: string | null;
}

/**
 * What a provider's `token` rejects with when it could not ask for a new one because there is no connection, so a request
 * fails as it does when the server cannot be reached.
 */
export class NoConnectionError extends Error {
  constructor(options?: ErrorOptions) {
    super('There is no connection to ask for a session token over.', options);
    this.name = 'NoConnectionError';
  }
}

/**
 * What the kit needs from a sign-in provider such as Clerk or WorkOS, read on each render inside the provider's
 * `Root`. An adapter for another provider implements this and nothing in an app changes beyond which adapter it
 * passes to the gate.
 */
export interface ProviderSession {
  /** False until the provider knows whether anyone is signed in. */
  loaded: boolean;
  person: SignedInPerson | null;
  /**
   * A token for a request to the app's server. `fresh` asks the provider for a new one rather than its cached one. Rejects
   * with NoConnectionError when a new one is needed and there is no connection.
   */
  token(options?: { fresh?: boolean }): Promise<string | null>;
  /**
   * The token the provider holds now, without asking anyone, or null when it holds none that is still good. A request
   * sent as the page is left (`keepalive`) takes it, since the page may be gone before an asked-for token arrives.
   */
  tokenNow(): string | null;
  /**
   * Sends the browser to Google. Google returns to `callbackPath`, a path with a query the provider keeps whole, since
   * it carries where the person was, and there the gate draws the provider's `GoogleReturn`. `account` names the account to sign in as, so Google shows no page while it is still signed in to
   * it; null has Google list its accounts. On success the browser is already leaving, so only a failure comes back.
   */
  google(options: { callbackPath: string; account: string | null }): Promise<Outcome>;
  /**
   * Sends the browser to Microsoft, as `google` does to Google, and comes back to the same `callbackPath`, where the
   * gate draws the same `GoogleReturn`. `account` names the account to Microsoft, which fills it in on its page; null
   * has Microsoft list its accounts.
   */
  microsoft(options: { callbackPath: string; account: string | null }): Promise<Outcome>;
  /**
   * Starts a sign-in for the address and emails it a code. With `signUp`, an address with no account gets a code too,
   * and checking it makes the account; without, it answers `noAccountFor`.
   */
  sendEmailCode(email: string, options?: { signUp?: boolean }): Promise<Outcome>;
  /** Checks the emailed code and makes its session the active one, making the account first when it is new. */
  checkEmailCode(code: string, email: string): Promise<Outcome>;
  /**
   * Signs in with a one-time ticket the app's server made for someone signed in elsewhere, as a desktop app's window
   * does with the sign-in its browser hands it, and makes its session the active one.
   */
  ticket(ticket: string): Promise<Outcome>;
  /**
   * True while the page is leaving, or about to leave, for the provider's own trip that keeps the sign-in going: in
   * WebKit, Clerk's renewal of its cookie, which WebKit ends a week after a sign-in otherwise. The gate holds its
   * placeholder meanwhile, so nothing of the app draws before the page goes. A provider with no such trip says false.
   */
  renewing: boolean;
  /**
   * Once a sign-in by `ticket` has finished handing over, as the window has told the app's server it was taken: takes
   * that trip when the sign-in asked for it, and says whether the page is leaving. A provider with no such trip says false.
   */
  renewAfterSignIn(): boolean;
  /**
   * Ends the session and stays on this page: no page load. Rejects when the person may still be signed in, whatever the
   * provider did with its own copy of the session, and works when called again after that.
   */
  signOut(): Promise<void>;
}

/**
 * Finishes a sign-in Google or Microsoft has just sent back, drawing nothing of its own. Named for Google, which it was
 * written for first. Once its session is active the gate
 * moves to the address the person asked for, with no page load; any other return calls `onUnfinished`, with `NoAccount`
 * when trying again cannot work, since the person has no account and the app makes none.
 */
export interface GoogleReturnProps {
  onUnfinished: (noAccount?: NoAccount) => void;
}

/** A sign-in provider as the gate takes it: its own context around the app, the session hook, and the return from Google or Microsoft. */
export interface SignInProvider {
  Root: ComponentType<{ children: ReactNode }>;
  useSession(): ProviderSession;
  GoogleReturn: ComponentType<GoogleReturnProps>;
}
