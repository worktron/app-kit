// A sign-out that Clerk's server never took, three ways, against the real Clerk: with no connection, cut off with the
// browser still online, and refused with a 500. In the first two Clerk's own signOut answers as if it had worked, and in
// all three it has dropped the person from the page. The gate says it did not work, never draws the sign-in screen, and
// the person is still signed in when the page loads again; with the way back open, Try again signs them out.
import { expect, test, type Page } from '@playwright/test';
import { signInWithTicket, throwawayUser } from '../playwright.js';
import { countedApi, DOMAIN, PREFIX, secretKey } from './names';

const FAILED = 'Signing out did not work. You may still be signed in.';

/** Watches the page for the sign-in screen from now until it loads again, so one drawn for a moment is caught. */
async function watchForSignIn(page: Page): Promise<() => Promise<boolean>> {
  await page.evaluate(() => {
    const watched = window as unknown as { signInDrawn: boolean };
    watched.signInDrawn = false;
    new MutationObserver(() => {
      if (document.querySelector('h1')) watched.signInDrawn = true;
    }).observe(document.body, { childList: true, subtree: true });
  });
  return () => page.evaluate(() => (window as unknown as { signInDrawn: boolean }).signInDrawn);
}

async function pressSignOut(page: Page) {
  await page.getByRole('button', { name: 'Account' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
}

for (const how of ['no connection', 'a request cut off', 'a server error'] as const) {
  test(`a sign-out that failed with ${how} says so, the person is still signed in, and Try again signs them out`, async ({ page, context }) => {
    const user = await throwawayUser({ secretKey: secretKey(), apiUrl: countedApi('sign-out'), domain: DOMAIN, prefix: PREFIX });
    try {
      let failing = false;
      let failed = 0;
      const fail = async (now: boolean) => {
        failing = now;
        if (how === 'no connection') await context.setOffline(now);
      };
      await page.goto('/');
      await signInWithTicket(page, await user.ticket());
      await expect(page.getByTestId('person')).toHaveText(user.email);
      // Clerk removes a browser's sessions at this address, in its Frontend API. After the sign-in, since Clerk's testing
      // library answers every request to Clerk from then on, and the handler added last is asked first.
      await context.route(
        (url) => /\/v1\/client\/sessions(\/|$)/.test(url.pathname) && !url.pathname.endsWith('/tokens') && !url.pathname.endsWith('/touch'),
        (route) => {
          if (!failing || how === 'no connection') return route.fallback();
          failed++;
          return how === 'a request cut off' ? route.abort() : route.fulfill({ status: 500, json: { errors: [] } });
        },
      );

      let signInDrawn = await watchForSignIn(page);
      await fail(true);
      await pressSignOut(page);
      await expect(page.getByRole('status')).toContainText(FAILED);
      expect(await signInDrawn()).toBe(false);

      // Still signed in, as the line says they may be.
      await fail(false);
      await page.getByRole('button', { name: 'Back to the app' }).click();
      await expect(page.getByTestId('person')).toHaveText(user.email);

      signInDrawn = await watchForSignIn(page);
      await fail(true);
      await pressSignOut(page);
      await expect(page.getByRole('status')).toContainText(FAILED);
      expect(await signInDrawn()).toBe(false);
      // The two sign-outs did reach the failure: with no connection Clerk is not asked at all.
      expect(failed).toBe(how === 'no connection' ? 0 : 2);
      await fail(false);
      await page.getByRole('button', { name: 'Try again' }).click();
      await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
      // Signed out for good, not only on this page.
      await page.reload();
      await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    } finally {
      await context.setOffline(false);
      await user.remove();
    }
  });
}
