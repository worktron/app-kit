// When an AI tester is asked about a purchase, and what their record holds beside each picture: the driver of app-kit people
// (web/people/person.ts) at a made-up shop, played once by people-buying-child.ts for every case here. The way from a
// project's people file to the driver is people.e2e.ts.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { RecordLine } from '../people/person.ts';

// The one play takes a hidden browser and some sixty acts, which a busy machine can take any time over; it ends by itself.
test.describe.configure({ timeout: 0 });

type Played = { told: Record<string, string>; lines: RecordLine[] };
let played: { parts: Played; seen: Played; covered: Played; offers: Played; pictures: Played };
test.beforeAll(() => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'people-buying-')));
  const { status, stdout, stderr } = spawnSync('bun', [join(import.meta.dirname, 'people-buying-child.ts'), folder], { encoding: 'utf8' });
  expect(status, stderr).toBe(0);
  played = JSON.parse(stdout) as typeof played;
});

const asked = (...names: string[]) => `first say, with a "decide", whether you would really buy ${names.length === 1 ? 'this' : 'each of these'}: ${names.join('; ')}.`;
const refusedFor = (...names: string[]) => `Nothing was done: ${asked(...names)}`;
/** An act that was done, and after which they were asked nothing. */
const DONE = /^Picture of your computer: [^]*You would try \d+ more things? on this task before giving up\.$/;

test('a button is told apart by the part of the page it is in, by a tap and by Enter', () => {
  const { told } = played.parts;
  expect(told.groceries).toBe(refusedFor('What is in Groceries'));
  expect(told['everything else']).toBe(refusedFor('What is in Everything else'));
  expect(told['no part']).toBe(refusedFor('What is in no part'));
  expect(told.enter).toBe(refusedFor('What is in Everything else'));
});

test('what was bought without a word is asked about once it is in view, or before the task or the report ends, and can be answered after the last task', () => {
  const { told, lines } = played.seen;
  // Below the window, below the edge of a list that scrolls by itself, or nowhere on the page: nothing is asked.
  expect(told['out of view']).toMatch(DONE);
  // A report while tasks are left is refused for that alone, and leaves them free to go and look.
  expect(told['report too early']).toBe('Nothing was done: your tasks are not over yet.');
  expect(told['after that report']).toMatch(DONE);
  expect(told['down the page']).toContain(asked('Limes'));
  expect(told['before they answer']).toBe(refusedFor('Limes'));
  expect(told['report too early, with a question open']).toBe('Nothing was done: your tasks are not over yet.');
  expect(told['back up']).toMatch(DONE);
  expect(told['down the list']).toContain(asked('Soap'));
  // What has left the cart since, or goes by another name now, holds nobody up.
  expect(told.bananas).toContain(asked('Bananas'));
  expect(told['bananas gone']).toMatch(DONE);
  expect(told.pears).toContain(asked('Pears'));
  expect(told['pears renamed']).toMatch(DONE);
  // An end refused for another reason asks nothing; one that nothing else stops asks about everything, seen or not.
  expect(told['an end refused for its own sake']).toContain('say what you think your last act did');
  expect(told['after that end']).toMatch(DONE);
  expect(told['give up']).toBe(refusedFor('Salsa', 'Orchard bag'));
  expect(told['one of two']).toBe(`Noted.\n${asked('Orchard bag')}`);
  expect(told['give up again']).toContain('Task 2: Look again.');
  expect(told['second task']).toMatch(DONE);
  expect(told.finish).toBe(refusedFor('Rice'));
  expect(told['finish again']).toBe('That was your last task. Your next act is a "report".');
  expect(told.report).toBe(refusedFor('Mints'));
  expect(told.mints).toBe('Noted.');
  expect(told['report again']).toContain('Thank you.');
  expect(told['nothing left to answer']).toBe('Nothing was done: there are no more tasks. Reply with your report in words.');
  expect(lines.flatMap(({ decisions }) => decisions ?? []).map(({ name, buy, late }) => ({ name, buy, late }))).toEqual([
    { name: 'Limes', buy: 'yes', late: true },
    { name: 'Soap', buy: 'yes', late: true },
    { name: 'Salsa', buy: 'yes', late: true },
    { name: 'Orchard bag', buy: 'no', late: true },
    { name: 'Rice', buy: 'yes', late: true },
    { name: 'Mints', buy: 'not yet', late: true },
  ]);
});

test('a name under an open sheet, or with part of it covered or out of sight, has not been in view', () => {
  const { told } = played.covered;
  expect(told['under the sheet']).toMatch(DONE);
  // A shade that lets the page through hides nothing, and a name the app cuts short is seen as far as it can be.
  expect(told['the sheet closed']).toContain(asked('Tofu', 'Barley soup with herbs and cream', 'Buckwheat noodles from the north', 'Olives'));
});

test('a yes to a row with no product covers what it offers then, until they say otherwise', () => {
  const { told } = played.offers;
  expect(told['after a not yet']).toBe(refusedFor('Rolls'));
  expect(told['after a yes']).toMatch(DONE);
  expect(told['after the yes is taken back']).toBe(refusedFor('Buns'));
  // Said before the row offered any, the yes was about none of them, and then about the one the refused tap would have bought.
  expect(told['offered since']).toBe(refusedFor('Penne'));
  expect(told.red).toMatch(DONE);
  expect(told.blue).toBe(refusedFor('Penne'));
  expect(told.green).toMatch(DONE);
  expect(told['blue still']).toBe(refusedFor('Penne'));
  expect(told['red still']).toMatch(DONE);
  // A no to one of those offered is about that one, and the yes to the row stands for the others.
  expect(told.mint).toMatch(DONE);
  expect(told.black).toContain('that would buy Tea, to which you said "no"');
  expect(told['red after black']).toMatch(DONE);
  // Words that fit two of those offered are about those two, and never about the third.
  expect(told['black after no mint']).toMatch(DONE);
  expect(told['iced mint']).toContain('that would buy Tea, to which you said "no"');
  expect(told['iced mint after all']).toMatch(DONE);
  expect(told['black never named']).toBe(refusedFor('Tea'));
  expect(told['black still not named']).toBe(refusedFor('Tea'));
  expect(told['mint still refused']).toContain('that would buy Tea, to which you said "no"');
  expect(told['the iced one']).toMatch(DONE);
  // Bought under a yes to its row, by a name that is not the row's.
  expect(told.farfalle).toMatch(DONE);
  expect(told['farfalle in the cart']).toMatch(DONE);
  expect(told['no product to tell it by']).toBe(refusedFor('Soap'));
  expect(told['the latest counts']).toMatch(DONE);
});

test('what is really so is read as each picture is begun, so what lands once it is done is in neither', () => {
  const { act, before, atOnce, later } = played.pictures.lines.at(-1)! as RecordLine & Record<'before' | 'atOnce' | 'later', { landed: number }>;
  expect(act?.do).toBe('wait');
  // One thing lands after each picture: the first picture shows none of the two, and the second only the first.
  expect({ atOnce: atOnce.landed - before.landed, later: later.landed - before.landed }).toEqual({ atOnce: 0, later: 1 });
});
