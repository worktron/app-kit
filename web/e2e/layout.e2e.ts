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
    <div style="border-left: 2px solid #e3e3e3; padding-left: 14px; margin-top: 8px">
      <label for="code" style="display: block">A code's number or words</label>
      <input id="code" placeholder="99214, new patient" style="font: inherit; background: #f5f5f5; border: 1px solid #e3e3e3; border-radius: 6px; padding: 0 10px; min-height: 44px">
    </div>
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
      // Drawn as the demo's Another code opened, the field pushed in behind a rule and shaded before anyone types.
      /^box A code's number or words: shaded at rest; draw it with a rule under it and shade it only while typing$/,
      /^edge A code's number or words: starts 16px in from the heading "Account"$/,
      /^edge 99214, new patient: starts 16px in from the heading "Account"$/,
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

test('a field is measured at rest: one shaded only while typed in passes, one shaded always is a box, and the cursor never leaves it', async ({ page }) => {
  await page.setContent(`<!doctype html>
<html><body style="margin: 0; padding: 24px; font: 14px/1.4 system-ui, sans-serif; background: #fff">
  <style>input { font: inherit; border: 0; border-bottom: 1px solid #ccc; background: transparent } #while:focus, .MuiInputBase-root.Mui-focused, #typed:placeholder-shown { background: #f5f5f5 }</style>
  <section>
    <h2>Search</h2>
    <div id="while-part"><label for="while" style="display: block">Shaded while typing</label><input id="while"></div>
    <div id="state-part"><label for="state" style="display: block">Shaded while MUI says focused</label><div class="MuiInputBase-root"><input id="state"></div></div>
    <div id="typed-part"><label for="typed" style="display: block">Shaded while empty, typed in</label><div class="MuiInputBase-root"><input placeholder="A first field"><input id="typed" placeholder="99214"></div></div>
    <div id="second-part"><label for="second" style="display: block">Second in its control</label><div class="MuiInputBase-root"><input placeholder="A first field"><input id="second" style="background: #f5f5f5"></div></div>
    <div id="locked-part"><label for="locked" style="display: block">Nobody types here</label><input id="locked" disabled style="background: #f5f5f5"><input readonly aria-label="Read only" style="background: #f5f5f5"></div>
    <div id="always-part"><label for="always" style="display: block">Shaded always</label><input id="always" style="background: #f5f5f5"></div>
  </section>
  <script>
    // As an app's own handlers would: an empty field closes when it loses the cursor, and each move is counted.
    window.heard = [];
    for (const kind of ['blur', 'focusout', 'focus', 'focusin']) document.addEventListener(kind, (event) => window.heard.push(kind + ' ' + event.target.id), true);
    document.addEventListener('focusout', (event) => { if (!event.target.value) event.target.closest('div').remove(); });
    // As MUI marks its field while the cursor is in it.
    document.addEventListener('focusin', (event) => event.target.closest('.MuiInputBase-root')?.classList.add('Mui-focused'));
  </script>
</body></html>`);
  // Typed in, so its shade while empty is off; its copy keeps what was typed, beside the first field in its control.
  await page.locator('#typed').fill('99');
  // Disabled and read-only fields are no fields to type in, whatever their fill.
  expect(await reportLayout(page, { within: '#locked-part' })).toEqual([]);
  for (const [id, expected] of [['while', []], ['state', []], ['typed', []], ['second', ['box Second in its control']], ['always', ['box Shaded always']]] as const) {
    await page.locator(`#${id}`).focus();
    await page.evaluate(() => ((window as unknown as { heard: string[] }).heard = []));
    expect((await reportLayout(page, { within: `#${id}-part` })).map((finding) => `${finding.rule} ${finding.text}`)).toEqual(expected);
    // The cursor never left the field, so the page's handlers heard nothing and the empty field is still open.
    expect(await page.evaluate(() => document.activeElement?.id)).toBe(id);
    expect(await page.evaluate(() => (window as unknown as { heard: string[] }).heard)).toEqual([]);
  }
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

test("MUI's labeled switch and a clickable row with its gutters are reported as ragged edges, and its filled field as a box, in the plain look", async ({ page }) => {
  await page.setViewportSize({ width: 460, height: 900 });
  await page.goto('/layout.html?faults=mui');
  await expect(page.getByText('Labeled switch')).toBeVisible();
  const said = (await reportLayout(page, { within: '[data-faults="mui"]', name: 'mui' })).map((finding) => `${finding.rule} ${finding.text}: ${finding.detail}`);
  expect(said).toEqual([
    expect.stringMatching(/^edge Labeled switch: starts \d+px left of the heading "MUI as it comes"$/),
    expect.stringMatching(/^edge Row with gutters: starts 16px in from the heading "MUI as it comes"$/),
    expect.stringMatching(/^box Filled field: shaded at rest; draw it with a rule under it and shade it only while typing$/),
  ]);
});
