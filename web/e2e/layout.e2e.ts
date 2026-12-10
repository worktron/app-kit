import { expect, test } from '@playwright/test';
import { reportLayout } from '../playwright';

// reportLayout, the shared step that reports a screen's boxes and ragged edges, on a page drawn with each fault
// (set as the page's content) and on the fixture's settings page laid out by the guideline (fixture/layout.html), in the
// plain look with MUI's own pieces.

const FAULTS = `<!doctype html>
<html><body style="margin: 0; padding: 24px; font: 14px/1.4 system-ui, sans-serif; background: #fff; color: #222">
  <section>
    <h2>Account</h2>
    <div style="border: 1px solid #ccc; padding: 12px">Bordered card text</div>
    <div style="box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3); padding: 12px; margin-top: 8px">Shadow card text</div>
    <div style="background: #f0f0f0; padding: 12px; margin-top: 8px">Shaded box text</div>
    <p>Status <span style="background: #e0f0ff; border-radius: 12px; padding: 2px 8px">Connected</span></p>
    <p style="margin-left: 24px">Indented line text</p>
    <p><svg width="16" height="16" style="margin-right: 8px; vertical-align: middle"><rect width="16" height="16" /></svg>Icon pushes this text</p>
    <div><button>First action</button> <button>Second action</button></div>
    <div style="padding-left: 32px; margin-top: 8px"><button>Third action</button></div>
    <p data-layout-allows="indent" style="margin-left: 24px">Indented on purpose</p>
    <div data-layout-allows="box" style="border: 1px solid #ccc">Boxed on purpose</div>
  </section>
  <section id="billing">
    <h2>Billing</h2>
    <p>Paid through March</p>
  </section>
  <section style="padding-left: 20px">
    <h2>Devices</h2>
    <p>Two Macs</p>
  </section>
</body></html>`;

for (const width of [390, 1440]) {
  test(`at ${width} wide, the report names each box and ragged edge, attaches the marked picture, and passes`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await page.setContent(FAULTS);
    const findings = await reportLayout(page, { name: `faults-${width}` });
    const said = findings.map((finding) => `${finding.rule} ${finding.text}: ${finding.detail}`);
    const expected = [
      /^box Bordered card text: a border on 4 sides$/,
      /^box Shadow card text: a shadow$/,
      /^box Shaded box text: a fill unlike the page behind it$/,
      /^box Connected: a chip \(a fill unlike the page behind it\): write it as a word$/,
      /^edge Indented line text: starts 24px in from the heading "Account"$/,
      /^edge Icon pushes this text: starts 24px in from the heading "Account"$/,
      /^edge Third action: starts 32px in from the heading "Account"$/,
      /^edge Devices: this section's heading starts 20px right of the one above it, "Account"$/,
    ];
    for (const line of expected) expect(said, String(line)).toContainEqual(expect.stringMatching(line));
    // Marked on purpose, and the other sections' own lines, are never reported.
    expect(said.filter((line) => /on purpose|Billing|Paid through|Two Macs|First action|Status/.test(line))).toEqual([]);
    expect(testInfo.attachments.map((attachment) => attachment.name)).toContain(`layout-faults-${width}.png`);
    expect(testInfo.annotations.filter((annotation) => annotation.type === 'layout')).toHaveLength(findings.length);
    // The marks are gone from the page once the picture is taken.
    await expect(page.locator('[data-layout-mark]')).toHaveCount(0);
  });
}

test('a rule passed to fail fails the test, naming what it found', async ({ page }) => {
  await page.setContent(FAULTS);
  await expect(reportLayout(page, { fail: ['box'] })).rejects.toThrow(/Bordered card text: a border on 4 sides/);
  await expect(reportLayout(page, { fail: ['edge'] })).rejects.toThrow(/Indented line text/);
  // Measured within a part of the page that holds no fault, a failing rule passes.
  expect(await reportLayout(page, { within: '#billing', fail: ['box', 'edge'] })).toEqual([]);
  // The part measured is a box itself.
  expect(await reportLayout(page, { within: '[data-layout-allows="box"]' })).toEqual([]);
  expect((await reportLayout(page, { within: 'section > div' })).map((finding) => finding.rule + ' ' + finding.text)).toEqual(['box Bordered card text']);
});

test('the report measures the page at rest: no hover fill under the pointer, and a selected row is never an edge', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await page.setContent(`<!doctype html>
<html><body style="margin: 0; font: 14px/1.4 system-ui, sans-serif; background: #fff">
  <style>.row:hover { background: #eee }</style>
  <section>
    <h2 class="row" style="margin: 0; padding: 0">Inbox</h2>
    <div class="row">Corner row under the pointer</div>
    <div aria-selected="true" style="padding-left: 16px; background: #ddd">Selected row with its own inset</div>
  </section>
</body></html>`);
  await page.mouse.move(5, 5);
  await page.mouse.move(5, 30);
  expect(await reportLayout(page)).toEqual([]);
});

for (const width of [390, 1440]) {
  test(`at ${width} wide, a page laid out by the guideline in the plain look reports nothing`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/layout.html');
    await expect(page.getByText('Open the inbox')).toBeVisible();
    // A row clicked a moment before, its ripple still spreading, is measured where it comes to rest.
    await page.locator('[data-row="inbox"]').click();
    expect(await reportLayout(page, { name: `clean-${width}` })).toEqual([]);
    await expect(page.getByRole('progressbar')).toBeVisible();
  });
}

test("MUI's labeled switch and a clickable row with its gutters are reported as ragged edges in the plain look", async ({ page }) => {
  await page.setViewportSize({ width: 460, height: 900 });
  await page.goto('/layout.html?faults=mui');
  await expect(page.getByText('Labeled switch')).toBeVisible();
  const said = (await reportLayout(page, { within: '[data-faults="mui"]', name: 'mui' })).map((finding) => `${finding.rule} ${finding.text}: ${finding.detail}`);
  expect(said).toEqual([expect.stringMatching(/^edge Labeled switch: starts \d+px left of the heading "MUI as it comes"$/), expect.stringMatching(/^edge Row with gutters: starts 16px in from the heading "MUI as it comes"$/)]);
});
