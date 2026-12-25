/**
 * The session the sign-in gate holds, for the fetch wrapper, which runs outside React. The gate sets it as it draws;
 * with no gate, as in local development without a provider, requests go without a token and a 401 is an error.
 */
export interface CurrentSession {
  token(options?: { fresh?: boolean }): Promise<string | null>;
  /** The token the provider holds now, without waiting, or null when it holds none still good. */
  tokenNow(): string | null;
  /** The server refused the session: the gate brings sign-in up over the current address. */
  refused(): void;
  /** When the person last signed in on this page, or 0 when the page loaded already signed in. */
  signedInAt: number;
  /** Which sign-in this is, or null when nobody is signed in: another number each time who is signed in changes. */
  signIn: number | null;
}

let current: CurrentSession | null = null;

/** The last person a gate on this page held, or nobody, and how many times that has changed. Kept for the page, so a gate drawn anew never gives a number out again. */
let held: { personId: string | null; changes: number } = { personId: null, changes: 0 };

/** The number of the sign-in `personId` is on this page, or null for nobody: another one whenever that differs from the last asked about. */
export function numberSignIn(personId: string | null): number | null {
  if (held.personId !== personId) held = { personId, changes: held.changes + 1 };
  return personId === null ? null : held.changes;
}

export function setCurrentSession(session: CurrentSession | null): void {
  current = session;
}

export function currentSession(): CurrentSession | null {
  return current;
}

const signedOutListeners = new Set<() => void>();

/** Calls `listener` each time the gate learns nobody is signed in, for what the page keeps that belongs to a person. */
export function onSignedOut(listener: () => void): () => void {
  signedOutListeners.add(listener);
  return () => signedOutListeners.delete(listener);
}

/** The gate has learned nobody is signed in: signed out here, in another tab or by the session ending. */
export function announceSignedOut(): void {
  for (const listener of signedOutListeners) listener();
}
