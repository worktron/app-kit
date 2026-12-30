// The fixture's server: its built page, sent by the kit's own server half on the kit's server start, as an app's server
// sends it.
import { join } from 'path';
import { and, asc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { openDb } from '../../server/postgres';
import { appServer, listen } from '../../server/start';
import * as undoSchema from '../../test/fixtures/undo/schema';
import { undoable, UNDO_PATH } from '../undo/server';
import { serveBuiltPage } from '../server';
import { SIGN_IN_RECORD_PREFIX } from '../sign-in/record-names';

// The build stays on disk after a run, so a run started any other way would test an old one and say nothing. Checked here
// rather than in playwright.config.ts, since listing the tests starts no server and needs no build.
if (!process.env.E2E_BUILT) throw new Error('Run the browser tests through scripts/e2e.sh, which builds the page they open.');

// With the public pages scripts/e2e.sh writes after the build, as /privacy.
const page = serveBuiltPage(join(import.meta.dir, 'fixture', 'dist'), { publicPages: true });

/**
 * What pieces.html sends as it is left, kept by the id in its address, for the test to read back. Recorded here rather
 * than through Playwright's own interception, which misses a keepalive request sent as a page goes (Playwright 43278).
 */
const left = new Map<string, { method: string; authorization: string | null }[]>();

/** The sign-in record's lines this server printed, in order, for the test to read back as the log has them. */
const record: string[] = [];

// The browser tests answer the app's API themselves; a request the log printed here is one that reached the server.
const app = appServer({
  service: 'fixture',
  // Every browser test signs in through this one server, many at once: a minute's cap shared between them would drop
  // one test's record for another's.
  signInRecordLinesPerMinute: 1_000_000,
  print: (line) => {
    if (line.startsWith(SIGN_IN_RECORD_PREFIX)) record.push(line);
    console.log(`[fixture] ${line}`);
  },
});
app.get('/api/test-sign-in-record', (c) => c.json(record));
app.get('/api/left/:id', (c) => c.json(left.get(c.req.param('id')) ?? []));
app.all('/api/left/:id', (c) => {
  const id = c.req.param('id');
  left.set(id, [...(left.get(id) ?? []), { method: c.req.method, authorization: c.req.header('Authorization') ?? null }]);
  return c.body(null, 204);
});
// The grocery list undo.html draws, on the kit's undo piece: tasks soft-removed in PGlite in memory, each with its act,
// one kind kept the kit's ten minutes and one kept two seconds, with the clock run often enough for a test to see it.
const { tasks } = undoSchema;
// On stderr, which Playwright shows: when it gives up waiting for this server, no such line means the server never
// finished loading, and this line alone means it stopped at the database or after it.
console.error('[fixture] loaded, opening the database');
const db = await openDb(':memory:', { schema: undoSchema, migrationsFolder: join(import.meta.dir, '../../test/fixtures/undo/drizzle') });
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
const removeTask = {
  undo: async (tx: Transaction, act: { itemId: string }) =>
    (await tx.update(tasks).set({ removedAt: null }).where(and(eq(tasks.id, act.itemId), isNotNull(tasks.removedAt))).returning()).length > 0 ? ('undone' as const) : ('changed' as const),
  finish: (tx: Transaction, act: { itemId: string }) => tx.delete(tasks).where(and(eq(tasks.id, act.itemId), isNotNull(tasks.removedAt))),
};
const undo = undoable({
  db,
  clockMs: 250,
  print: (line) => console.log(`[fixture] ${line}`),
  kinds: { 'remove-task': removeTask, 'remove-task-briefly': { ...removeTask, keepMs: 2_000 } },
});
const filled = new Set<string>();
const GROCERIES = ['Oat milk', 'Coffee filters', 'Dish soap', 'Bananas', 'Paper towels'];
const listOf = (c: Context) => getCookie(c, 'undo-list') ?? null;
app.get('/api/undo-fixture/tasks', async (c) => {
  const person = listOf(c);
  if (!person) return c.json({ error: 'no list' }, 401);
  // A list is filled once, so a task the clock deleted for good stays gone.
  if (!filled.has(person)) {
    filled.add(person);
    await db
      .insert(tasks)
      .values(GROCERIES.map((title, i) => ({ id: `${person}-${i + 1}`, personId: person, title })))
      .onConflictDoNothing();
  }
  const open = new Map((await undo.open(person)).map((act) => [act.itemId, act]));
  const rows = await db.select().from(tasks).where(eq(tasks.personId, person)).orderBy(asc(tasks.id));
  return c.json({
    tasks: rows.filter((row) => !row.removedAt || open.has(row.id)).map((row) => ({ id: row.id, title: row.title, removed: open.get(row.id) ?? null })),
  });
});
app.get('/api/undo-fixture/stored', async (c) => c.json(await db.select().from(tasks).where(eq(tasks.personId, listOf(c) ?? ''))));
app.delete('/api/undo-fixture/tasks/:id', async (c) => {
  const person = listOf(c);
  if (!person) return c.json({ error: 'no list' }, 401);
  const { act, briefly } = await c.req.json<{ act: string; briefly?: boolean }>();
  const recorded = await db.transaction(async (tx) => {
    const [task] = await tx
      .update(tasks)
      .set({ removedAt: sql`now()` })
      .where(and(eq(tasks.id, c.req.param('id')), eq(tasks.personId, person), isNull(tasks.removedAt)))
      .returning();
    const [kept] = task ? [task] : await tx.select().from(tasks).where(and(eq(tasks.id, c.req.param('id')), eq(tasks.personId, person)));
    if (!kept) return null;
    return undo.record(tx, { id: act, personId: person, kind: briefly ? 'remove-task-briefly' : 'remove-task', itemId: kept.id, words: `Removed ${kept.title}.` });
  });
  return recorded ? c.json(recorded) : c.json({ error: 'no such task' }, 404);
});
app.route(UNDO_PATH, undo.routes(listOf));
app.get('*', (c) => page(c.req.raw));

listen(app, {
  // Any free one, held from here on. Playwright reads which from the line this prints (playwright.config.ts).
  port: 0,
  hostname: 'localhost',
  print: (line) => console.log(`[fixture] ${line}`),
  onStop: async () => {
    await undo.stop();
    await db.close();
  },
});
