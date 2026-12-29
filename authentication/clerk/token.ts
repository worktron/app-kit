import { NoConnectionError } from '../../web/sign-in/provider';

/**
 * Whether an error is Clerk's for a browser that is offline. It is told by its code: a page runs the copy of Clerk it
 * loads from Clerk's own address, whose errors are another class than the npm package's, and the package's own
 * `ClerkOfflineError.is` says no to those (@clerk/shared 4.49.0).
 */
const saysOffline = (error: unknown) => error instanceof Error && 'code' in error && error.code === 'clerk_offline';

/**
 * Clerk's session token, a new one past Clerk's cache with `fresh`. Clerk's own error for a browser that is offline, with
 * the minute-long token run out and its tries at a new one used up, becomes the kit's; any other is thrown as it came.
 */
export async function sessionToken(
  getToken: (options?: { skipCache?: boolean }) => Promise<string | null>,
  options?: { fresh?: boolean },
): Promise<string | null> {
  try {
    return await getToken(options?.fresh ? { skipCache: true } : undefined);
  } catch (error) {
    if (saysOffline(error)) throw new NoConnectionError({ cause: error });
    throw error;
  }
}
