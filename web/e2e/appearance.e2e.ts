import { expect, test, type Page, type Route } from '@playwright/test';
import { plainColors } from '../../look';
import { takeFrames, watchFrames } from '../playwright';

// The Appearance row (web/AppearanceSetting.tsx) above Text size on the fixture's settings page (fixture/look.html), in
// Chromium, with the device in light and again in dark: choosing the other mode draws the page in it at once, the page's
// edge, the browser's own controls and the phone's bar with it; a reload starts in it, every frame before the code and
// after it; the device changing leaves a chosen mode alone; and Same as the device follows the device again.

/** The fixture's first-frame colors (fixture/vite.config.ts), which the head script paints before the code loads. */
const FIRST_FRAME = { light: '#f4efe6', dark: '#14110f' } as const;

/** A #rrggbb color as the browser reports a background. */
const rgb = (hex: string) => `rgb(${[1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(', ')})`;

/** The fixture's built scripts, held on a reload so the frames before the code can be seen. */
const SCRIPTS = /\/assets\/[^/]+\.js$/;

const other = (mode: 'light' | 'dark') => (mode === 'light' ? 'dark' : 'light');

/** What the page is drawn in: the mark, the page's paper, the first frame's variable, the browser's controls and the bar. */
const drawn = (page: Page) =>
  page.evaluate(() => {
    const root = document.documentElement;
    return {
      mark: root.getAttribute('data-scheme'),
      paper: getComputedStyle(document.body).backgroundColor,
      firstFrame: root.style.getPropertyValue('--page-background'),
      controls: getComputedStyle(root).colorScheme,
      bar: document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
    };
  });

const expected = (mode: 'light' | 'dark') => ({ mark: mode, paper: rgb(plainColors()[mode].bg), firstFrame: FIRST_FRAME[mode], controls: mode, bar: FIRST_FRAME[mode] });

async function choose(page: Page, label: string) {
  await page.getByRole('combobox', { name: 'Appearance' }).click();
  await page.getByRole('option', { name: label, exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Appearance' })).toHaveText(label);
}

for (const device of ['light', 'dark'] as const) {
  const chosen = other(device);
  const label = chosen === 'dark' ? 'Dark' : 'Light';

  test(`on a device in ${device}, choosing ${label} draws the page ${chosen} at once and from the first frame of every load after`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: device });
    await page.goto('/look.html');
    const menu = page.getByRole('combobox', { name: 'Appearance' });
    await expect(menu).toHaveText('Same as the device');
    // The row sits right above Text size, in the same column.
    const appearance = (await menu.boundingBox())!;
    const textSize = (await page.getByRole('combobox', { name: 'Text size' }).boundingBox())!;
    expect(appearance.y + appearance.height).toBeLessThanOrEqual(textSize.y);
    expect(textSize.y - appearance.y).toBeLessThan(80);
    expect(Math.round(appearance.x + appearance.width)).toBe(Math.round(textSize.x + textSize.width));
    expect(await drawn(page)).toEqual(expected(device));

    await choose(page, label);
    await expect.poll(() => drawn(page)).toEqual(expected(chosen));

    // A reload, its scripts held until the frames before the code are seen, then let go.
    await watchFrames(page.context());
    const held: Route[] = [];
    let open = false;
    await page.route(SCRIPTS, (route) => (open ? route.continue() : void held.push(route)));
    const reloaded = page.reload();
    reloaded.catch(() => {});
    await expect.poll(() => held.length).toBeGreaterThan(0);
    const beforeTheCode = await takeFrames(page);
    expect(beforeTheCode.length).toBeGreaterThan(0);
    expect(new Set(beforeTheCode.map((frame) => frame.background))).toEqual(new Set([rgb(FIRST_FRAME[chosen])]));
    open = true;
    for (const route of held.splice(0)) await route.continue();
    await reloaded;
    await expect(menu).toHaveText(label);
    const afterTheCode = await takeFrames(page);
    const allowed = [rgb(FIRST_FRAME[chosen]), rgb(plainColors()[chosen].bg)];
    expect(afterTheCode.map((frame) => frame.background).filter((background) => !allowed.includes(background))).toEqual([]);
    expect(await drawn(page)).toEqual(expected(chosen));

    // The device changing leaves the chosen mode alone.
    await page.emulateMedia({ colorScheme: chosen });
    await page.emulateMedia({ colorScheme: device });
    expect(await drawn(page)).toEqual(expected(chosen));

    // Same as the device follows the device again, and its changes.
    await choose(page, 'Same as the device');
    await expect.poll(() => drawn(page)).toEqual(expected(device));
    await page.emulateMedia({ colorScheme: chosen });
    await expect.poll(() => drawn(page)).toEqual(expected(chosen));
  });
}
