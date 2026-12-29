import { expect, test } from 'bun:test';
import { ClerkOfflineError, ClerkRuntimeError } from '@clerk/react/errors';
import { sessionToken } from '../authentication/clerk/token';
import { NoConnectionError } from '../web/sign-in/provider';

test('the token is Clerk\'s, a new one past its cache when a fresh one is asked for', async () => {
  const asked: unknown[] = [];
  const getToken = async (options?: { skipCache?: boolean }) => (asked.push(options), 'jwt');
  expect(await sessionToken(getToken)).toBe('jwt');
  expect(await sessionToken(getToken, { fresh: true })).toBe('jwt');
  expect(asked).toEqual([undefined, { skipCache: true }]);
});

test("Clerk's word that the browser is offline is the kit's own no connection, with Clerk's error as its cause", async () => {
  const offline = new ClerkOfflineError('Network request failed while offline.');
  const error = await sessionToken(() => Promise.reject(offline)).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(NoConnectionError);
  expect((error as Error).cause).toBe(offline);
});

test("the same from the copy of Clerk the page loads from Clerk's own address, whose errors are another class", async () => {
  // As that copy makes it: the same names, and none of this package's classes behind them.
  class ClerkOfflineError extends Error {
    static kind = 'ClerkOfflineError';
    clerkError = true;
    clerkRuntimeError = true;
    code = 'clerk_offline';
  }
  const offline = new ClerkOfflineError('Network request failed while offline.');
  expect(await sessionToken(() => Promise.reject(offline)).catch((e: unknown) => e)).toBeInstanceOf(NoConnectionError);
});

test('any other failure of the token is thrown as Clerk threw it', async () => {
  const refused = new ClerkRuntimeError('Timeout waiting for Clerk to load.', { code: 'clerk_runtime_load_timeout' });
  expect(await sessionToken(() => Promise.reject(refused)).catch((e: unknown) => e)).toBe(refused);
});
