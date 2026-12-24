/** The parts of Clerk a sign-out uses. */
export interface ClerkToSignOut {
  client?: { readonly signedInSessions: readonly unknown[]; reload(): Promise<unknown> } | null;
  signOut(then: () => void): Promise<void>;
}

/**
 * Signs out of Clerk, and rejects when the person may still be signed in, which Clerk itself often does not say. Clerk
 * drops the session on the page before it asks its server. Then, watched against its development instance on 2026-12-24
 * (sign-out.e2e.ts), a request with no connection empties Clerk's own list of sessions and answers as if signed out, one
 * cut off with the browser still online answers so too and leaves the list as it was, and a server error rejects.
 */
export async function signOutOfClerk(clerk: ClerkToSignOut, online: () => boolean = () => navigator.onLine): Promise<void> {
  // Before Clerk is asked, so it still knows the session when the person tries again.
  if (!online()) throw new Error('no connection');
  // An empty list, as a connection lost in the middle leaves it, has Clerk answer without asking its server: read it again.
  if (clerk.client?.signedInSessions.length === 0) await clerk.client.reload();
  // Given a function to run instead, Clerk stays on this page rather than loading another once the session has ended.
  await clerk.signOut(() => {});
  if (!online()) throw new Error('the connection was lost before Clerk answered');
  if (clerk.client?.signedInSessions.length) throw new Error('Clerk still holds the session');
}
