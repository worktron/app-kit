// The README's equal owners blocks (schema, the kit's part, routes, and the migration for an app that already has
// people), taken as they are and run on Postgres (PGlite in memory, migrated from the equal owners fixture's migration,
// which is the same schema), with two and then three people signed in through Clerk's own middleware, Clerk's Backend
// API answered by the kit's stand-in.
import { clerkMiddleware } from '@clerk/hono';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeClerkApi, type FakeClerkApi } from '../authentication/clerk/testing';
import * as fixture from './fixtures/equal-owners/schema';

const root = join(import.meta.dir, '..');
const readme = readFileSync(join(root, 'README.md'), 'utf8');

/** The README's block in this language whose first line is `first`. */
function block(first: string, language = 'ts'): string {
  const found = [...readme.matchAll(new RegExp(`\`\`\`${language}\\n([\\s\\S]*?)\`\`\``, 'g'))].map((m) => m[1]!).find((code) => code.startsWith(first));
  if (!found) throw new Error(`README.md has no ${language} block starting ${JSON.stringify(first)}`);
  return found;
}

const folder = mkdtempSync(join(tmpdir(), 'app-kit-equal-owners-readme-'));

/** A block as an app would have it, with the packages it imports resolved from the kit itself. */
function write(name: string, code: string) {
  const resolved = code
    .replaceAll("from 'app-kit/server/equal-owners/table'", `from '${join(root, 'server/equal-owners/table.ts')}'`)
    .replaceAll("from 'app-kit/server/equal-owners'", `from '${join(root, 'server/equal-owners/index.ts')}'`)
    .replace(/from '((?:drizzle-orm|hono|@clerk)[^']*)'/g, (_, pkg: string) => `from '${Bun.resolveSync(pkg, root)}'`);
  writeFileSync(join(folder, name), resolved);
}

type Shared = { eraseEnded: () => Promise<number>; stop: () => Promise<void> };
type Database = { execute: (query: ReturnType<typeof sql>) => Promise<unknown>; close: () => Promise<void> };
let clerk: FakeClerkApi;
let app: Hono;
let shared: Shared;
let db: Database;
let schema: Record<string, PgTable>;
let accountFor: (personId: string) => Promise<string>;

beforeAll(async () => {
  clerk = fakeClerkApi();
  for (const person of ['ana', 'bo', 'cam']) clerk.setEmails(`user_${person}`, { verified: [`${person}@example.com`] });
  clerk.setEmails('user_mallory', { verified: ['mallory@example.com'], unverified: ['bo@example.com'] });
  write('schema.ts', block("// The app's schema, with the kit's four tables beside its own."));
  write('shared.ts', block('// The equal owners, with the three things only the app can do'));
  write('account.ts', block('// The account a person has, or a new one of their own'));
  write('routes.ts', block("// The app's routes: who is asking always comes from the session"));
  write(
    'sign-in.ts',
    `import { getAuth } from '@clerk/hono';
import type { Context } from 'hono';
import { clerkVerifiedEmails } from '${join(root, 'authentication/clerk/server.ts')}';
export const personOf = (c: Context) => getAuth(c).userId!;
export const verifiedEmailsOf = clerkVerifiedEmails({ secretKey: process.env.CLERK_SECRET_KEY });
`,
  );
  writeFileSync(
    join(folder, 'db.ts'),
    `import { openTestDb } from '${join(root, 'server/postgres/index.ts')}';
import * as schema from './schema';
export const db = await openTestDb({ schema, migrationsFolder: '${join(root, 'test/fixtures/equal-owners/drizzle')}' });
`,
  );
  schema = (await import(join(folder, 'schema.ts'))) as typeof schema;
  ({ db } = (await import(join(folder, 'db.ts'))) as { db: Database });
  ({ shared } = (await import(join(folder, 'shared.ts'))) as { shared: Shared });
  ({ accountFor } = (await import(join(folder, 'account.ts'))) as { accountFor: typeof accountFor });
  const { api } = (await import(join(folder, 'routes.ts'))) as { api: Hono };
  app = new Hono();
  app.use('*', clerkMiddleware());
  app.route('/', api);
}, 15_000);

afterAll(async () => {
  await shared?.stop();
  await db?.close();
  clerk?.restore();
  rmSync(folder, { recursive: true, force: true });
});

/** What the server answers one person, signed in with a session of their own. */
const as = (person: string) => async (method: string, path: string, body?: unknown) => {
  const headers = { ...(await clerk.signedIn(`user_${person}`)), 'content-type': 'application/json' };
  const res = await app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as any };
};
const [ana, bo, cam, mallory] = [as('ana'), as('bo'), as('cam'), as('mallory')];
const words = async (who: typeof ana, list: string) => ((await who('GET', `/api/lists/${list}`)).body.items as { words: string }[]).map((item) => item.words);

test("the README's schema is the fixture's, so its migration is the one these tests run on", () => {
  const shape = (tables: Record<string, unknown>) =>
    Object.fromEntries(
      ['lists', 'items'].map((name) => {
        const { columns, primaryKeys, foreignKeys } = getTableConfig(tables[name] as PgTable);
        return [name, { columns: columns.map((c) => [c.name, c.getSQLType(), c.notNull, c.primary, c.default]), keys: primaryKeys.map((k) => k.getName()), references: foreignKeys.map((k) => [k.getName(), k.onDelete]) }];
      }),
    );
  expect(shape(schema)).toEqual(shape(fixture));
});

test('two people, each signed in as themselves, own one list as equals', async () => {
  const { id: list } = (await ana('POST', '/api/lists', { name: 'Groceries' })).body;
  expect((await ana('PUT', `/api/lists/${list}/items/1`, { words: 'Bread', done: true })).status).toBe(204);
  expect((await bo('GET', `/api/lists/${list}`)).status).toBe(404);
  expect((await bo('PUT', `/api/lists/${list}/items/1`, { words: 'Mine', done: false })).status).toBe(404);

  const invited = await ana('POST', `/api/lists/${list}/invitations`, { email: 'bo@example.com' });
  expect(invited).toMatchObject({ status: 200, body: { email: 'bo@example.com', waitingFor: [] } });
  // Mallory put bo's address on their own account, and Clerk has not verified it.
  expect((await mallory('GET', '/api/invitations')).body).toEqual([]);
  expect((await mallory('POST', `/api/invitations/${invited.body.id}/accept`)).status).toBe(404);
  const [received] = (await bo('GET', '/api/invitations')).body;
  expect(received).toMatchObject({ id: invited.body.id, invitedBy: 'user_ana', owners: ['user_ana'], deleting: 'for everyone' });
  expect(await bo('POST', `/api/invitations/${received.id}/accept`)).toEqual({ status: 200, body: { id: list } });

  // What one does counts for both, and what one deletes the other puts back.
  await bo('PUT', `/api/lists/${list}/items/2`, { words: 'Milk', done: false });
  expect(await words(ana, list)).toEqual(['Bread', 'Milk']);
  expect((await ana('DELETE', `/api/lists/${list}/items/2`)).status).toBe(204);
  const seen = (await bo('GET', `/api/lists/${list}`)).body;
  expect(seen).toMatchObject({ owners: ['user_ana', 'user_bo'], items: [{ words: 'Bread' }], deleted: [{ itemId: '2', deletedBy: 'user_ana' }] });
  expect((await bo('POST', `/api/lists/${list}/items/2/put-back`)).status).toBe(204);
  expect(await words(ana, list)).toEqual(['Bread', 'Milk']);

  // Neither closes it alone, and either leaves with all of it.
  expect((await ana('POST', `/api/lists/${list}/close`)).body).toEqual({ state: 'waiting' });
  expect((await bo('GET', `/api/lists/${list}`)).body.closing).toEqual(['user_ana']);
  const left = await bo('POST', `/api/lists/${list}/leave`);
  expect(left.status).toBe(200);
  expect((await bo('GET', `/api/lists/${list}`)).status).toBe(404);
  expect((await ana('GET', `/api/lists/${list}`)).body).toMatchObject({ owners: ['user_ana'], closing: [] });
  expect((await ana('POST', `/api/lists/${list}/leave`)).status).toBe(409);
  expect((await ana('POST', `/api/lists/${list}/close`)).body).toEqual({ state: 'closed' });
  // All of it, in both tables, as it was.
  expect((await bo('GET', `/api/lists/${left.body.copy}`)).body).toEqual({
    name: 'Groceries',
    owners: ['user_bo'],
    invitations: [],
    closing: [],
    items: [
      { accountId: left.body.copy, id: '1', words: 'Bread', done: true, changedBy: 'user_ana' },
      { accountId: left.body.copy, id: '2', words: 'Milk', done: false, changedBy: 'user_bo' },
    ],
    deleted: [],
  });
});

test('what is typed wrong or is not there is said so, and changes nothing', async () => {
  const { id: list } = (await ana('POST', '/api/lists', { name: 'Typing' })).body;
  for (const email of ['bo', 'bo@', 'bo @example.com', 'bo@example.com, cam@example.com', 7, null, undefined]) {
    expect(await ana('POST', `/api/lists/${list}/invitations`, { email })).toEqual({ status: 400, body: { error: 'Type one email address.' } });
  }
  // A deletion of nothing hides no item made later under its id.
  expect((await ana('DELETE', `/api/lists/${list}/items/9`)).status).toBe(404);
  await ana('PUT', `/api/lists/${list}/items/9`, { words: 'Tea', done: false });
  expect(await words(ana, list)).toEqual(['Tea']);
  // An edit to what is deleted is refused, not hidden with it.
  await ana('DELETE', `/api/lists/${list}/items/9`);
  expect((await ana('PUT', `/api/lists/${list}/items/9`, { words: 'Coffee', done: false })).status).toBe(409);
  await ana('POST', `/api/lists/${list}/items/9/put-back`);
  expect(await words(ana, list)).toEqual(['Tea']);
});

test('two first requests at once give a person one account, and later ones the same', async () => {
  const [one, two] = await Promise.all([accountFor('user_dee'), accountFor('user_dee')]);
  expect(two).toBe(one);
  expect(await accountFor('user_dee')).toBe(one);
  expect(await accountFor('user_eve')).not.toBe(one);
});

test('three people own one list: all of them agree to a new one and to closing, and one leaving leaves the other two together', async () => {
  const { id: list } = (await ana('POST', '/api/lists', { name: 'Trip' })).body;
  await ana('PUT', `/api/lists/${list}/items/1`, { words: 'Tent', done: false });
  const invite = async (person: string) => (await ana('POST', `/api/lists/${list}/invitations`, { email: `${person}@example.com` })).body.id as string;
  await bo('POST', `/api/invitations/${await invite('bo')}/accept`);
  const third = await invite('cam');
  expect((await cam('GET', '/api/invitations')).body).toEqual([]);
  expect((await bo('POST', `/api/invitations/${third}/agree`)).status).toBe(204);
  expect((await cam('POST', `/api/invitations/${third}/accept`)).body).toEqual({ id: list });

  await ana('POST', `/api/lists/${list}/close`);
  expect((await bo('POST', `/api/lists/${list}/close`)).body).toEqual({ state: 'waiting' });
  expect((await bo('POST', `/api/lists/${list}/keep-open`)).status).toBe(204);
  expect((await cam('GET', `/api/lists/${list}`)).body).toMatchObject({ owners: ['user_ana', 'user_bo', 'user_cam'], closing: ['user_ana'] });

  const left = await cam('POST', `/api/lists/${list}/leave`);
  await bo('PUT', `/api/lists/${list}/items/2`, { words: 'Stove', done: false });
  expect(await words(ana, list)).toEqual(['Tent', 'Stove']);
  expect(await words(cam, left.body.copy)).toEqual(['Tent']);
});

test('once its time is up, a deleted item is erased by what the README gives the clock', async () => {
  const { id: list } = (await ana('POST', '/api/lists', { name: 'Old' })).body;
  await ana('PUT', `/api/lists/${list}/items/1`, { words: 'Tent', done: false });
  await ana('DELETE', `/api/lists/${list}/items/1`);
  await db.execute(sql`update shared_deletions set ends_at = now() - interval '1 second' where account_id = ${list}`);
  expect((await ana('GET', `/api/lists/${list}`)).body).toMatchObject({ items: [], deleted: [] });
  expect(await shared.eraseEnded()).toBe(1);
  expect((await ana('POST', `/api/lists/${list}/items/1/put-back`)).status).toBe(404);
});

test("the README's migration gives each person an app already had an account of their own, with their rows in it", async () => {
  const old = new PGlite();
  try {
    const tables = readFileSync(join(root, 'test/fixtures/equal-owners/drizzle/0000_create_lists_and_shared_accounts.sql'), 'utf8');
    for (const statement of tables.split('--> statement-breakpoint')) await old.exec(statement);
    await old.exec(`create table notes (id text primary key, person_id text not null, account_id uuid references shared_accounts(id) on delete cascade);
      insert into notes values ('a1', 'ana'), ('a2', 'ana'), ('b1', 'bo');`);
    for (const statement of block('-- One account for each person with notes', 'sql').split('--> statement-breakpoint')) await old.exec(statement);
    const { rows } = await old.query<{ person_id: string; notes: string[] }>(`select o.person_id, array_agg(n.id order by n.id) as notes
      from shared_owners o join shared_accounts a on a.id = o.account_id join notes n on n.account_id = a.id and n.person_id = o.person_id group by o.account_id, o.person_id order by o.person_id`);
    expect(rows).toEqual([{ person_id: 'ana', notes: ['a1', 'a2'] }, { person_id: 'bo', notes: ['b1'] }]);
    expect((await old.query('select id from notes where account_id is null')).rows).toEqual([]);
  } finally {
    await old.close();
  }
}, 15_000);
