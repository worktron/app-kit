import { expect, test, type Page, type Route } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { START_PAGE_SETTINGS } from '../../tauri/window/names';

// The kit's start page (tauri/window/start/index.html), which a Mac or iPhone window onto a hosted site opens on: it
// waits for the site, says when it cannot reach it, tries again, and moves on. The page is served at an address of its
// own and the site at another, both answered here (page.route), so the test owns every answer and needs no server;
// the settings are the ones the window plugin hands it (Site::start_page_window), under the same name, and time is
// Playwright's clock.

const PAGE = readFileSync(join(import.meta.dirname, '../../tauri/window/start/index.html'), 'utf8');
const START = 'https://start.example.com/index.html';
const SITE = 'https://app.example.com/';
const SETTINGS = { address: SITE, health: '/api/health', name: 'Example', background: '#0a0e1f', text: '#e0e2eb' };

const CLOCK = Date.parse('2026-11-11T09:00:00Z');

type Site = 'answers' | 'refuses' | 'holds';

/**
 * The start page with the site answering, refusing or holding its health check as `site()` says at each ask. The site's
 * own page comes at once.
 */
async function open(page: Page, site: () => Site, settings: Record<string, string | boolean> = SETTINGS) {
  const asked: string[] = [];
  const held: Route[] = [];
  // Paused, so the page's timers run only when the test moves the clock.
  await page.clock.install({ time: CLOCK });
  await page.clock.pauseAt(CLOCK + 1_000);
  await page.addInitScript(([name, value]) => Object.assign(window, { [name as string]: value }), [START_PAGE_SETTINGS, settings] as const);
  await page.route('https://*.example.com/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname !== settings.health) return route.fulfill({ contentType: 'text/html', body: '<title>The site</title><p>The site</p>' });
    asked.push(url.pathname);
    const now = site();
    if (now === 'refuses') return route.abort('connectionrefused');
    if (now === 'holds') return void held.push(route);
    // Any answer counts, as a no-cors fetch reads none of it.
    return route.fulfill({ status: 200, body: '{"ok":true}' });
  });
  await page.route(START, (route) => route.fulfill({ contentType: 'text/html', body: PAGE }));
  await page.goto(START);
  return { asked, held };
}

const offline = (page: Page) => page.getByText("Example can't reach app.example.com.");

/**
 * A site whose page has not come yet, as on a weak connection: going on to an address within the start page leaves it in
 * place, as a load still under way does. Playwright moves the clock of no page that has a load of its own held.
 */
const SLOW = { ...SETTINGS, address: `${START}#still-loading` };
const slowOffline = (page: Page) => page.getByText("Example can't reach start.example.com.");
const slowReaching = (page: Page) => page.getByText('Reaching start.example.com');

test('a site that answers is opened at once, and nothing is said', async ({ page }) => {
  const { asked } = await open(page, () => 'answers');
  await expect(page).toHaveURL(SITE);
  await expect(page.getByText('The site')).toBeVisible();
  expect(asked).toEqual(['/api/health']);
});

test("a site it cannot reach is named with the app's name, in the app's colors, with Try again, which opens it once it answers", async ({ page }, testInfo) => {
  let site: Site = 'refuses';
  await open(page, () => site);
  await expect(offline(page)).toBeVisible();
  await expect(page.getByText('It keeps trying, and opens by itself once it answers.')).toBeVisible();
  await expect(page).toHaveTitle('Example');
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(10, 14, 31)');
  expect(await page.evaluate(() => getComputedStyle(document.body).color)).toBe('rgb(224, 226, 235)');
  await page.screenshot({ path: testInfo.outputPath('start-page-offline.png') });
  site = 'answers';
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page).toHaveURL(SITE);
});

test('it tries again by itself every 30 seconds, and not before', async ({ page }) => {
  let site: Site = 'refuses';
  const { asked } = await open(page, () => site);
  await expect(offline(page)).toBeVisible();
  await page.clock.runFor(29_000);
  expect(asked).toHaveLength(1);
  await page.clock.runFor(1_000);
  await expect.poll(() => asked.length).toBe(2);
  await expect(offline(page)).toBeVisible();
  site = 'answers';
  await page.clock.runFor(30_000);
  await expect(page).toHaveURL(SITE);
});

test('it tries again when the device says it is back online', async ({ page }) => {
  let site: Site = 'refuses';
  await open(page, () => site);
  await expect(offline(page)).toBeVisible();
  site = 'answers';
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page).toHaveURL(SITE);
});

test('a slow answer says what it is waiting for after two seconds, and the site opens once it comes', async ({ page }, testInfo) => {
  const { held } = await open(page, () => 'holds');
  await expect.poll(() => held.length).toBe(1);
  await page.clock.runFor(1_999);
  await expect(page.getByText('Reaching app.example.com')).toBeHidden();
  await page.clock.runFor(1);
  await expect(page.getByText('Reaching app.example.com')).toBeVisible();
  await expect(offline(page)).toBeHidden();
  await page.screenshot({ path: testInfo.outputPath('start-page-reaching.png') });
  await held[0]!.fulfill({ status: 200, body: '{"ok":true}' });
  await expect(page).toHaveURL(SITE);
});

test('a site that has answered is left to load its page, however slowly, and is never said to be out of reach meanwhile', async ({ page }, testInfo) => {
  const { asked } = await open(page, () => 'answers', SLOW);
  await expect(page).toHaveURL(SLOW.address);
  await page.clock.runFor(2_000);
  await expect(slowReaching(page)).toBeVisible();
  // Past the 15 seconds a health check may take, and past the 30 between tries.
  await page.clock.runFor(48_000);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(slowReaching(page)).toBeVisible();
  await expect(slowOffline(page)).toBeHidden();
  await page.screenshot({ path: testInfo.outputPath('start-page-loading.png') });
  // Each try asks the site first, so no other began, and none started the load over.
  expect(asked).toHaveLength(1);
});

test('once a site it could not reach answers, the line says it is reaching it while its page loads', async ({ page }) => {
  let site: Site = 'refuses';
  const { asked } = await open(page, () => site, SLOW);
  await expect(slowOffline(page)).toBeVisible();
  site = 'answers';
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page).toHaveURL(SLOW.address);
  await page.clock.runFor(2_000);
  await expect(slowReaching(page)).toBeVisible();
  await expect(slowOffline(page)).toBeHidden();
  await page.clock.runFor(45_000);
  await expect(slowReaching(page)).toBeVisible();
  expect(asked).toHaveLength(2);
});

test('a page that has not come a minute after the site answered, or was coming as the device went offline, has failed: it says so and tries again', async ({ page }) => {
  const { asked } = await open(page, () => 'answers', SLOW);
  await expect(page).toHaveURL(SLOW.address);
  await page.clock.runFor(60_000);
  await expect(slowOffline(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeEnabled();
  await page.clock.runFor(30_000);
  await expect.poll(() => asked.length).toBe(2);
  await page.clock.runFor(2_000);
  await expect(slowReaching(page)).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await expect(slowOffline(page)).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => asked.length).toBe(3);
});

test('an app whose server answers elsewhere names its own health route, and the site opens at its own address', async ({ page }) => {
  const { asked } = await open(page, () => 'answers', { ...SETTINGS, address: 'https://app.example.com/start?from=app', health: '/health' });
  await expect(page).toHaveURL('https://app.example.com/start?from=app');
  expect(asked).toEqual(['/health']);
});

test('after a restart into an update it asks the same health route, then goes on to the page the window was on', async ({ page }) => {
  const { asked } = await open(page, () => 'answers', { ...SETTINGS, opensOn: 'https://app.example.com/reports/7?sort=new#notes' });
  await expect(page).toHaveURL('https://app.example.com/reports/7?sort=new#notes');
  expect(asked).toEqual(['/api/health']);
});

/** What the start page answers an update that asks whether it may end the app, or null when it has no answer to give. */
const mayRestart = (page: Page) => page.evaluate(() => (window as { __APP_KIT_MAY_RESTART__?: () => string }).__APP_KIT_MAY_RESTART__?.() ?? null);

test('in an app that works in the background on Windows it says an update may end the app', async ({ page }) => {
  await open(page, () => 'refuses', { ...SETTINGS, mayRestart: true });
  await expect(offline(page)).toBeVisible();
  expect(await mayRestart(page)).toBe('yes');
});

test('in any other app it has no answer for an update', async ({ page }) => {
  await open(page, () => 'refuses');
  await expect(offline(page)).toBeVisible();
  expect(await mayRestart(page)).toBeNull();
});
