// The README's undo blocks (schema, server half, routes), taken from its code blocks as they are and run on Postgres
// (PGlite in memory, migrated from the undo fixture's migration, which is the same schema), so what the README tells an
// app to write removes, changes, undoes and finishes as it says.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { sql } from 'drizzle-orm';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');
const readme = readFileSync(join(root, 'README.md'), 'utf8');

/** The README's TypeScript block whose first line is `first`. */
function block(first: string): string {
  const found = [...readme.matchAll(/```ts\n([\s\S]*?)```/g)].map((m) => m[1]!).find((code) => code.startsWith(first));
  if (!found) throw new Error(`README.md has no ts block starting ${JSON.stringify(first)}`);
  return found;
}

const folder = mkdtempSync(join(tmpdir(), 'app-kit-undo-readme-'));

/** A block as an app would have it, with the packages it imports resolved from the kit itself. */
function write(name: string, code: string) {
  const resolved = code
    .replace("from 'app-kit/web/undo/server'", `from '${join(root, 'web/undo/server.ts')}'`)
    .replace("from 'app-kit/web/undo/table'", `from '${join(root, 'web/undo/table.ts')}'`)
    .replace(/from '((?:drizzle-orm|hono)[^']*)'/g, (_, pkg: string) => `from '${Bun.resolveSync(pkg, root)}'`);
  writeFileSync(join(folder, name), resolved);
}

type Api = { request: (path: string, init?: RequestInit) => Response | Promise<Response> };
type Undo = { finishEnded: () => Promise<number>; stop: () => Promise<void> };
type Database = { execute: (query: ReturnType<typeof sql>) => Promise<unknown>; close: () => Promise<void> };
let api: Api;
let undo: Undo;
let db: Database;

beforeAll(async () => {
  write('schema.ts', block("// The app's schema, with the kit's undo table beside its own."));
  write('undo.ts', block('// The undo server half'));
  write('routes.ts', block("// The app's routes"));
  writeFileSync(
    join(folder, 'db.ts'),
    `import { openTestDb } from '${join(root, 'server/postgres/index.ts')}';
import * as schema from './schema';
export const db = await openTestDb({ schema, migrationsFolder: '${join(root, 'test/fixtures/undo/drizzle')}' });
`,
  );
  writeFileSync(join(folder, 'sign-in.ts'), `export const personOf = (c: { req: { header: (name: string) => string | undefined } }) => c.req.header('x-person')!;\n`);
  ({ db } = (await import(join(folder, 'db.ts'))) as { db: Database });
  ({ undo } = (await import(join(folder, 'undo.ts'))) as { undo: Undo });
  ({ api } = (await import(join(folder, 'routes.ts'))) as { api: Api });
  await db.execute(sql`INSERT INTO tasks (id, person_id, title) VALUES ('t1', 'pat', 'Dish soap'), ('t2', 'pat', 'Bananas'), ('t3', 'pat', 'Paper towels')`);
});

afterAll(async () => {
  await undo?.stop();
  await db?.close();
  rmSync(folder, { recursive: true, force: true });
});

const call = async (method: string, path: string, body?: unknown) => {
  const res = await api.request(path, { method, headers: { 'x-person': 'pat', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as unknown };
};
type Listed = { id: string; status: string; removed: { id: string; words: string } | null };
const listed = async () => (await call('GET', '/api/tasks')).body as Listed[];

test("the README's removal leaves the task listed with its open act, and the kit's route puts it back", async () => {
  const removed = await call('DELETE', '/api/tasks/t1', { act: 'act-1' });
  expect(removed).toMatchObject({ status: 200, body: { id: 'act-1', itemId: 't1', words: 'Removed Dish soap.' } });
  expect((await listed()).find((task) => task.id === 't1')!.removed).toMatchObject({ id: 'act-1', words: 'Removed Dish soap.' });

  expect(await call('POST', '/api/undo/act-1')).toEqual({ status: 200, body: { state: 'undone' } });
  expect((await listed()).find((task) => task.id === 't1')!.removed).toBeNull();
});

test("the README's change is undone back to what it replaced", async () => {
  expect((await call('POST', '/api/tasks/t2/done', { act: 'act-2' })).status).toBe(200);
  expect((await listed()).find((task) => task.id === 't2')!.status).toBe('done');
  expect((await call('POST', '/api/undo/act-2')).status).toBe(200);
  expect((await listed()).find((task) => task.id === 't2')!.status).toBe('open');
});

test("once the time is up, the README's finish deletes the removed task for good and the list no longer sends it", async () => {
  await call('DELETE', '/api/tasks/t3', { act: 'act-3' });
  await db.execute(sql`UPDATE undo_acts SET ends_at = now() - interval '1 second' WHERE id = 'act-3'`);
  expect(await call('POST', '/api/undo/act-3')).toMatchObject({ status: 410 });
  expect(await undo.finishEnded()).toBe(1);
  expect((await listed()).map((task) => task.id)).not.toContain('t3');
  expect(await call('POST', '/api/undo/act-3')).toMatchObject({ status: 404 });
});
