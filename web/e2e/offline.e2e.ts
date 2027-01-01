import { chromium, expect, test, webkit, type BrowserContext, type Page } from '@playwright/test';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { webkitWithoutDockIcon } from '../playwright-webkit.js';
import { withoutDockIcon } from '../../testing/playwright-dock.js';
import { builtSite, clerkHost } from './offline-site';

// The offline copy in a real browser, where the worker, the cache and the page's own code meet: one visit, then no network.
// In Chromium and in WebKit, which is what an iPhone's Home Screen and a Mac app's window run.

const DIST = join(import.meta.dirname, 'fixture', 'dist');

/** The page's lines about its copy, as the console has them. */
function copyLines(page: Page): string[] {
  const lines: string[] = [];
  page.on('console', (message) => {
    if (message.text().startsWith('[offline copy]')) lines.push(message.text());
  });
  return lines;
}

/** A first visit, until the page has kept its copy and the worker is ready to answer the next load. */
async function visit(page: Page, address: string, build: 'older' | 'newer' = 'older') {
  const lines = copyLines(page);
  await page.goto(address);
  await expect(page.getByRole('heading')).toHaveText(`The ${build} build`);
  await expect(page.getByTestId('opened')).toHaveText('from the server');
  await expect.poll(() => lines.join('\n')).toContain('[offline copy] kept /assets/');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => null));
  return lines;
}

test('the build tells the worker every file it made, its styles and fonts included', async () => {
  const worker = await readFile(join(DIST, 'offline-worker.js'), 'utf8');
  const made = JSON.parse(/^self\.builtFiles = (.*);$/m.exec(worker)![1]!) as string[];
  expect(made).toEqual((await readdir(join(DIST, 'assets'))).map((name) => `/assets/${name}`).sort());
});

const copies = (page: Page) => page.evaluate(() => caches.keys());

for (const [name, launch] of [
  ['Chromium', () => chromium.launch(withoutDockIcon(chromium))],
  ['WebKit', () => webkit.launch(webkitWithoutDockIcon())],
] as const)
  test.describe(name, () => {
    let context: BrowserContext;
    test.beforeEach(async () => {
      context = await (await launch()).newContext();
    });
    test.afterEach(async () => {
      await context.browser()?.close();
    });

    test('after one visit, a reload with no network opens the kept page marked as a copy, and a newer build is found once the server answers', async () => {
      const site = await builtSite(DIST, 'offline.html');
      try {
        const page = await context.newPage();
        await visit(page, site.origin);

        await context.setOffline(true);
        await page.reload();
        await expect(page.getByRole('heading')).toHaveText('The older build');
        await expect(page.getByTestId('opened')).toHaveText('from the copy');
        await expect(page.locator('html')).toHaveAttribute('data-from-copy', '');
        await expect(page.getByRole('status')).toHaveText('You are offline. This page reconnects by itself.');
        // Another address the app named opens the same page, and one it did not is the browser's own error.
        await page.goto(`${site.origin}/account?from=link`);
        await expect(page.getByTestId('opened')).toHaveText('from the copy');
        const other = await context.newPage();
        await expect(other.goto(`${site.origin}/other`)).rejects.toThrow();
        await other.close();

        // A deploy went out meanwhile. The page finds it as soon as the server answers, and its Reload opens it.
        site.index = 'offline-newer.html';
        const lines = copyLines(page);
        await context.setOffline(false);
        await page.getByRole('button', { name: 'Reload' }).click({ timeout: 15_000 });
        await expect(page.getByRole('heading')).toHaveText('The newer build');
        await expect(page.getByTestId('opened')).toHaveText('from the server');

        // The newer build is the one copy now, and opens with no network in its turn.
        await expect.poll(() => lines.join('\n')).toContain('[offline copy] kept /assets/offline-newer-');
        expect(await copies(page)).toEqual([expect.stringMatching(/^app-kit-offline:\/assets\/offline-newer-/)]);
        await context.setOffline(true);
        await page.reload();
        await expect(page.getByRole('heading')).toHaveText('The newer build');
        await expect(page.getByTestId('opened')).toHaveText('from the copy');
      } finally {
        await site.close();
      }
    });

    test('with the server down behind its proxy, the copy has the screen opened later and Clerk\'s script, and nothing else is answered from it', async () => {
      const site = await builtSite(DIST, 'offline.html');
      const clerk = await clerkHost();
      try {
        const page = await context.newPage();
        const lines = await visit(page, `${site.origin}/?clerk=${encodeURIComponent(clerk.origin)}`);
        await page.getByRole('button', { name: 'Later' }).click();
        await expect(page.getByText('The later screen')).toBeVisible();
        await expect.poll(() => lines.join('\n')).toMatch(/added .*\/assets\/Later-/);

        site.state = '502';
        clerk.state = 'cut';
        await page.goto(`${site.origin}/account`);
        await expect(page.getByTestId('opened')).toHaveText('from the copy');
        await page.waitForFunction(() => (window as unknown as { clerkScript?: boolean }).clerkScript === true);
        await page.getByRole('button', { name: 'Later' }).click();
        await expect(page.getByText('The later screen')).toBeVisible();
        // The page's own look at the index page, as the new build line and the crash reload make it, reaches the server.
        expect(await page.evaluate(() => fetch('/', { cache: 'no-store' }).then((answer) => answer.status))).toBe(502);
      } finally {
        await site.close();
        await clerk.close();
      }
    });

    test('a write, and a read, sent with keepalive as a page the worker controls reloads reach the server', async () => {
      const site = await builtSite(DIST, 'offline.html');
      try {
        const page = await context.newPage();
        await visit(page, site.origin);
        // The worker takes a page over as it loads, never while it is open.
        await page.reload();
        await expect(page.getByTestId('opened')).toHaveText('from the server');
        expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toBe(`${site.origin}/offline-worker.js`);
        // Each in a reload of its own: of two sent together, Chromium loses only the first.
        for (const method of ['DELETE', 'GET']) {
          await page.evaluate((method) => {
            window.addEventListener('pagehide', () => void fetch(`/api/left/${method}`, { method, keepalive: true }));
          }, method);
          await page.reload();
          await expect.poll(() => site.asked).toContain(`/api/left/${method}`);
        }
      } finally {
        await site.close();
      }
    });
  });
