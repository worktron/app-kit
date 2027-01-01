import { expect, test, webkit, type Page } from '@playwright/test';
import { MAY_RESTART } from '../../tauri/window/names';
import { finger } from '../playwright';
import { webkitWithoutDockIcon } from '../playwright-webkit.js';

// MUI's multi-line field beside the copy of itself it measures its height with, which only a browser gives a height and so
// a value (fixture/pieces.html?notes), in Chromium and in WebKit, the Mac window's engine.

const mayRestart = (page: Page) => page.evaluate((name) => (window as unknown as Record<string, () => string>)[name]!(), MAY_RESTART);

async function emptyHoldsNothing(page: Page) {
  await page.goto('/pieces.html?notes');
  for (const name of ['Plan', 'Diary']) {
    const field = page.getByRole('textbox', { name });
    await expect(field).toHaveValue('');
    // MUI has measured, so its copy holds a letter or the placeholder while the field itself is empty.
    await expect(field.locator('xpath=following-sibling::textarea')).not.toHaveValue('');
    expect(await mayRestart(page)).toBe('yes');
    await field.fill('water');
    expect(await mayRestart(page)).toBe('entered');
    await field.fill('');
    expect(await mayRestart(page)).toBe('yes');
  }
}

test('an empty multi-line field lets the Mac app restart, and one with a word in it does not', async ({ page }) => {
  await emptyHoldsNothing(page);
});

test.describe('in an installed app', () => {
  test.use({ hasTouch: true });
  test('a pull to refresh reloads over an empty multi-line field, and not over one with a word in it', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
    await page.goto('/pieces.html?notes');
    const field = page.getByRole('textbox', { name: 'Plan' });
    const touch = await finger(page);
    await field.fill('water');
    await touch.slide({ x: 300, y: 30 }, { x: 300, y: 330 });
    await expect(page.getByText('Not reloaded: a field holds typed text')).toBeVisible();
    await expect(page.locator('#loads')).toHaveText('1');
    await field.fill('');
    await touch.slide({ x: 300, y: 30 }, { x: 300, y: 330 });
    await expect(page.locator('#loads')).toHaveText('2');
  });
});

test("and in WebKit, the Mac window's engine", async ({ baseURL }) => {
  const browser = await webkit.launch(webkitWithoutDockIcon());
  try {
    await emptyHoldsNothing(await browser.newPage({ baseURL }));
  } finally {
    await browser.close();
  }
});
