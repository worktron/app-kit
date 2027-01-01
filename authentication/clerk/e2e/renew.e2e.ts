// In WebKit, which caps at 7 days the cookie Clerk sets at sign-in when Clerk's address is a DNS alias, a page that opens
// signed in goes once through Clerk's renewal address and back, with the gate's placeholder up the whole way, and the
// next open does not go again. The kit's development instance has no alias, so the cap itself is not here to see: this
// holds the trip, the quiet screen and the one load, which are the kit's part. Clerk's testing library, which adds its
// testing token to every request to Clerk, also fetches the renewal as if it answered JSON and logs that it could not
// read the page it was sent back to; the browser's own trip is untouched.
import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { builtSite } from '../../../web/e2e/offline-site';
import { countLoads, expectQuietSignIn } from '../../../web/playwright.js';
import { signInWithTicket, throwawayUser } from '../playwright.js';
import { countedApi, DOMAIN, PREFIX, secretKey } from './names';

// The root, a query, and a fragment an app routes on, each back byte for byte: Clerk's development instance returned
// v0.85.4's address, which carried a mark in its fragment, with the `#` in the path (`/%23app-kit-cookie-renewed`).
for (const address of ['/', '/notes?sort=new', '/notes#/items/3']) {
test(`a page that opens signed in at ${address} renews Clerk's cookie once, under the placeholder, and lands back where it was`, async ({ page }) => {
  const user = await throwawayUser({ secretKey: secretKey(), apiUrl: countedApi('renew'), domain: DOMAIN, prefix: PREFIX });
  try {
    const lines: string[] = [];
    page.on('console', (message) => {
      if (message.text().startsWith('[app-kit sign-in]')) lines.push(message.text());
    });
    const renewals: string[] = [];
    page.on('request', (request) => {
      if (request.isNavigationRequest() && new URL(request.url()).pathname.endsWith('/v1/client/touch')) renewals.push(request.url());
    });

    // Signed in inside the page, as by an emailed code: no renewal then, since the page already holds the app.
    await page.goto(address);
    await signInWithTicket(page, await user.ticket());
    await expect(page.getByTestId('person')).toHaveText(user.email);
    expect(renewals).toEqual([]);

    // The next open renews, with nothing but the placeholder on screen from the load to the app.
    const loads = countLoads(page);
    await expectQuietSignIn(page, () => page.reload(), { timeout: 30_000 });
    await expect(page.getByTestId('person')).toHaveText(user.email);
    expect(renewals).toHaveLength(1);
    // Clerk is sent the address without its fragment, which its development instance would put in the path, and with
    // the mark only its return carries, which comes off before the app reads the address.
    const sent = new URL(new URL(renewals[0]!).searchParams.get('redirect_url')!);
    expect(sent.searchParams.get('app-kit-cookie-renewed')).toMatch(/^\d+$/);
    sent.searchParams.delete('app-kit-cookie-renewed');
    const left = new URL(address, page.url());
    left.hash = '';
    expect(sent.href).toBe(left.href);
    expect(page.url()).toBe(new URL(address, page.url()).href);
    // The reload, then the one through Clerk's renewal back to this page.
    expect(loads.loads).toBe(2);
    expect(lines.some((line) => line.includes("renewing Clerk's cookie with a page load") && line.endsWith('the first for this session'))).toBe(true);
    expect(lines).toContain("[app-kit sign-in] back from renewing Clerk's cookie");

    // Renewed: the open after that goes nowhere.
    await page.reload();
    await expect(page.getByTestId('person')).toHaveText(user.email);
    expect(renewals).toHaveLength(1);
  } finally {
    await user.remove();
  }
});
}

// Offline, Clerk loads from the copy, gives up on its own servers after 10 to 16 seconds and says it is degraded, with the
// session from its cookie. A page that left for the renewal then would trade the kept app for the browser's error page.
test('a page opened from its copy with no network and a renewal due shows the app and stays, and the next open online renews', async ({ page, context }) => {
  test.setTimeout(120_000);
  const user = await throwawayUser({ secretKey: secretKey(), apiUrl: countedApi('renew'), domain: DOMAIN, prefix: PREFIX });
  const site = await builtSite(join(import.meta.dirname, 'page', 'dist'), 'offline.html');
  try {
    const lines: string[] = [];
    page.on('console', (message) => void lines.push(message.text()));
    const renewals: string[] = [];
    page.on('request', (request) => {
      if (request.isNavigationRequest() && new URL(request.url()).pathname.endsWith('/v1/client/touch')) renewals.push(request.url());
    });
    // Signed in inside the page, so the next open has a renewal due, the first for this session.
    await page.goto(site.origin);
    await signInWithTicket(page, await user.ticket());
    await expect(page.getByTestId('person')).toHaveText(user.email);
    const id = (await page.getByTestId('person').getAttribute('data-person'))!;
    await expect.poll(() => lines.join('\n')).toContain('[offline copy] kept /assets/');
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => null));

    // Clerk's testing library answers the page's requests to Clerk from outside the browser, network or none.
    await context.unrouteAll();
    await page.unrouteAll();
    await context.setOffline(true);
    await page.reload();
    // Clerk knows who it is from its cookie, and their email only once its servers answer.
    await expect(page.getByTestId('person')).toHaveAttribute('data-person', id, { timeout: 60_000 });
    await expect(page.getByTestId('person')).toHaveText('');
    await expect(page.getByTestId('opened')).toHaveText('from the copy');
    expect(lines).toContain("[app-kit sign-in] not renewing Clerk's cookie: there is no connection to Clerk, so the next open with one does");
    expect(renewals).toEqual([]);
    expect(page.url()).toBe(`${site.origin}/`);

    await context.setOffline(false);
    await page.reload();
    await expect(page.getByTestId('opened')).toHaveText('from the server', { timeout: 30_000 });
    await expect(page.getByTestId('person')).toHaveText(user.email);
    expect(renewals).toHaveLength(1);
  } finally {
    await site.close();
    await user.remove();
  }
});

// Google's return on the page the iPhone's sheet or the Mac app's browser opened: Clerk has the session while the address
// is still the callback's, where a renewal once loaded the page again in front of the person.
test('the page that hands a sign-in to an app never renews, on the way back from Google to it included', async ({ page }) => {
  const user = await throwawayUser({ secretKey: secretKey(), apiUrl: countedApi('renew'), domain: DOMAIN, prefix: PREFIX });
  try {
    const renewals: string[] = [];
    page.on('request', (request) => {
      if (request.isNavigationRequest() && new URL(request.url()).pathname.endsWith('/v1/client/touch')) renewals.push(request.url());
    });
    await page.goto('/');
    await signInWithTicket(page, await user.ticket());
    await expect(page.getByTestId('person')).toHaveText(user.email);

    const handOver = `/desktop-sign-in?nonce=${'a'.repeat(64)}&account=choose`;
    const loads = countLoads(page);
    await page.goto(`/sso-callback?${new URLSearchParams({ return_to: handOver })}`);
    // The gate moves the page on only once it has the session and nothing is renewing.
    await expect(page).toHaveURL(handOver);
    await expect(page.locator('html')).toHaveAttribute('data-sign-in-gate', 'placeholder');
    expect(renewals).toEqual([]);
    expect(loads.loads).toBe(1);
  } finally {
    await user.remove();
  }
});
