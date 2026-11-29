import { expect, test, type Page } from '@playwright/test';

// The kit's undo piece in a grocery list (fixture/undo.html) on the fixture's server, which keeps the tasks in PGlite:
// the line in the removed row's slot, Undo, the line again after a reload, and the end of an act's time, in Chromium.

/** Opens a list of this test's own, so tests running at once never share one. */
async function openList(page: Page, keep?: 'brief') {
  const list = crypto.randomUUID();
  await page.goto(`/undo.html?list=${list}${keep ? `&keep=${keep}` : ''}`);
  await expect(page.getByRole('button', { name: 'Remove Dish soap' })).toBeVisible();
  return list;
}

const rowOf = (page: Page, words: string) => page.locator('li', { hasText: words });

/** Removes Dish soap and waits for the server to record it. */
async function removeDishSoap(page: Page) {
  const recorded = page.waitForResponse((res) => res.request().method() === 'DELETE' && res.url().includes('/api/undo-fixture/tasks/'));
  await page.getByRole('button', { name: 'Remove Dish soap' }).click();
  expect((await recorded).status()).toBe(200);
}

/** What the server holds of this page's list, removed tasks included. */
const stored = async (page: Page) => (await (await page.request.get('/api/undo-fixture/stored')).json()) as { title: string; removedAt: string | null }[];

test("a removed row leaves its line in the same slot at the same height, the rows below hold still, and Undo puts it back", async ({ page }, testInfo) => {
  await openList(page);
  const before = (await rowOf(page, 'Dish soap').boundingBox())!;
  const bananas = (await rowOf(page, 'Bananas').boundingBox())!;

  await removeDishSoap(page);
  const line = rowOf(page, 'Removed Dish soap.');
  await expect(line).toBeVisible();
  const after = (await line.boundingBox())!;
  expect(after.y).toBe(before.y);
  expect(after.height).toBe(before.height);
  expect((await rowOf(page, 'Bananas').boundingBox())!.y).toBe(bananas.y);
  await page.locator('main').screenshot({ path: testInfo.outputPath('removed-line.png') });
  // The click left the keyboard on the row that went, so the line took it, onto Undo.
  await expect(line.getByRole('button', { name: 'Undo' })).toBeFocused();
  expect((await stored(page)).find((task) => task.title === 'Dish soap')!.removedAt).not.toBeNull();

  await line.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('button', { name: 'Remove Dish soap' })).toBeVisible();
  expect((await rowOf(page, 'Dish soap').boundingBox())!.y).toBe(before.y);
  expect((await stored(page)).find((task) => task.title === 'Dish soap')!.removedAt).toBeNull();
});

test('after a reload the line is back in the same slot, without the keyboard, and Undo still works', async ({ page }) => {
  await openList(page);
  const before = (await rowOf(page, 'Dish soap').boundingBox())!;
  await removeDishSoap(page);

  await page.reload();
  const line = rowOf(page, 'Removed Dish soap.');
  await expect(line).toBeVisible();
  expect((await line.boundingBox())!.y).toBe(before.y);
  await expect(line.getByRole('button', { name: 'Undo' })).not.toBeFocused();

  await line.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('button', { name: 'Remove Dish soap' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Remove Dish soap' })).toBeVisible();
  await expect(page.getByText('Removed Dish soap.')).toHaveCount(0);
});

test('once the time is up the line keeps still under the pointer, then says it can no longer be undone, and the server deletes the item for good', async ({ page }) => {
  await openList(page, 'brief');
  await removeDishSoap(page);
  const line = rowOf(page, 'Removed Dish soap.');

  // The pointer is still where Remove was, on the line's Undo: the time running out changes nothing under it.
  await expect(line).toHaveAttribute('data-undo-due', 'true');
  await expect(line.getByRole('button', { name: 'Undo' })).toBeVisible();
  await expect(line).toHaveText('Removed Dish soap.Undo');

  // The pointer leaves, and the keyboard with it.
  await page.mouse.move(5, 5);
  await page.locator('h1').click();
  await expect(line).toHaveText('Removed Dish soap. It can no longer be undone.');
  await expect(line.getByRole('button')).toHaveCount(0);

  await expect.poll(async () => (await stored(page)).map((task) => task.title)).not.toContain('Dish soap');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Remove Bananas' })).toBeVisible();
  await expect(page.getByText('Dish soap')).toHaveCount(0);
});
