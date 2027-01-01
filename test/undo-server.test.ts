// The undo piece's server half (web/undo/server.ts) on Postgres (PGlite in memory, migrated from the fixture's
// drizzle-kit migration): who may undo, what an undo and the clock each do, and that they never both act on one act.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { join } from 'path';
import { closeTestDbs, openTestDb, type Db } from '../server/postgres';
import { undoable, type Undo } from '../web/undo/server';
import * as schema from './fixtures/undo/schema';

const { tasks, undoActs } = schema;
type TestDb = Db<typeof schema>;

let db: TestDb;
let undo: Undo<TestDb>;
let lines: string[];

function withKinds(database: TestDb) {
  return undoable({
    db: database,
    print: (line) => lines.push(line),
    kinds: {
      'remove-task': {
        undo: async (tx, act) => {
          const back = await tx
            .update(tasks)
            .set({ removedAt: null })
            .where(and(eq(tasks.id, act.itemId), isNotNull(tasks.removedAt)))
            .returning();
          return back.length > 0 ? 'undone' : 'changed';
        },
        finish: (tx, act) => tx.delete(tasks).where(and(eq(tasks.id, act.itemId), isNotNull(tasks.removedAt))),
      },
      'mark-done': {
        keepMs: 2_000,
        undo: async (tx, act) => {
          const { status } = act.before as { status: string };
          const back = await tx
            .update(tasks)
            .set({ status })
            .where(and(eq(tasks.id, act.itemId), eq(tasks.status, 'done')))
            .returning();
          return back.length > 0 ? 'undone' : 'changed';
        },
      },
    },
  });
}

beforeEach(async () => {
  lines = [];
  db = await openTestDb({ schema, migrationsFolder: join(import.meta.dir, 'fixtures/undo/drizzle') });
  undo = withKinds(db);
  await db.insert(tasks).values([
    { id: 'task-1', personId: 'pat', title: 'Dish soap' },
    { id: 'task-2', personId: 'pat', title: 'Bananas' },
    { id: 'task-3', personId: 'sam', title: 'Coffee filters' },
  ]);
});

afterEach(async () => {
  await undo.stop();
  await closeTestDbs();
});

/** The app's removal: soft-removes the task and records the act, in one transaction. */
const remove = (taskId: string, actId: string, personId = 'pat') =>
  db.transaction(async (tx) => {
    await tx.update(tasks).set({ removedAt: sql`now()` }).where(eq(tasks.id, taskId));
    return undo.record(tx, { id: actId, personId, kind: 'remove-task', itemId: taskId, words: `Removed ${taskId}.` });
  });

const task = async (id: string) => (await db.select().from(tasks).where(eq(tasks.id, id)))[0];
const acts = () => db.select().from(undoActs);
/** Moves every act's end into the past, as ten minutes passing would. */
const timePasses = () => db.update(undoActs).set({ endsAt: sql`now() - interval '1 second'` });

test('a removal undone puts the item back, and a second undo answers undone and changes nothing', async () => {
  const recorded = await remove('task-1', 'act-1');
  expect(recorded).toMatchObject({ id: 'act-1', kind: 'remove-task', itemId: 'task-1', words: 'Removed task-1.' });
  expect((await task('task-1'))!.removedAt).not.toBeNull();

  expect(await undo.undo('act-1', 'pat')).toBe('undone');
  expect((await task('task-1'))!.removedAt).toBeNull();

  // The task is removed again by another act; repeating the first undo must not touch it.
  await remove('task-1', 'act-2');
  expect(await undo.undo('act-1', 'pat')).toBe('undone');
  expect((await task('task-1'))!.removedAt).not.toBeNull();
});

test('an act stays undoable for ten minutes unless its kind sets its own time', async () => {
  const removed = await remove('task-1', 'act-1');
  const minutes = (Date.parse(removed.endsAt) - Date.now()) / 60_000;
  expect(minutes).toBeGreaterThan(9.9);
  expect(minutes).toBeLessThanOrEqual(10);

  const marked = await undo.record(db, { id: 'act-2', personId: 'pat', kind: 'mark-done', itemId: 'task-2', words: 'Marked Bananas done.', before: { status: 'open' } });
  expect(Date.parse(marked.endsAt) - Date.now()).toBeLessThanOrEqual(2_000);
});

test("another person's act is not theirs to undo, and nothing changes", async () => {
  await remove('task-1', 'act-1');
  expect(await undo.undo('act-1', 'sam')).toBeNull();
  expect((await task('task-1'))!.removedAt).not.toBeNull();
  expect(await undo.undo('no-such-act', 'pat')).toBeNull();
});

test('the same act sent twice is recorded once; an id that is already another act refuses, and the removal rolls back', async () => {
  await remove('task-1', 'act-1');
  await remove('task-1', 'act-1');
  expect(await acts()).toHaveLength(1);

  await expect(remove('task-3', 'act-1', 'sam')).rejects.toThrow('belongs to another act');
  expect((await task('task-3'))!.removedAt).toBeNull();
  expect(await acts()).toHaveLength(1);
  await expect(remove('task-2', 'act-1')).rejects.toThrow('belongs to another act');
  expect((await task('task-2'))!.removedAt).toBeNull();
});

test('the same act sent again after it was undone refuses, and the removal it came with rolls back', async () => {
  await remove('task-1', 'act-1');
  expect(await undo.undo('act-1', 'pat')).toBe('undone');
  await expect(remove('task-1', 'act-1')).rejects.toThrow('was already undone');
  expect((await task('task-1'))!.removedAt).toBeNull();
});

test('the same act sent again once its time is up refuses, and the removal it came with rolls back', async () => {
  await remove('task-1', 'act-1');
  await db.update(undoActs).set({ endsAt: sql`now() - interval '1 second'` }).where(eq(undoActs.id, 'act-1'));
  await db.update(tasks).set({ removedAt: null }).where(eq(tasks.id, 'task-1'));
  await expect(remove('task-1', 'act-1')).rejects.toThrow('is past its time');
  expect((await task('task-1'))!.removedAt).toBeNull();
});

test('recording an act and finishing an older one each hold the item for their whole transaction, so they never interleave', async () => {
  // Postgres advisory locks this transaction holds; PGlite runs one transaction at a time, so the hold is read, not raced.
  const held = async (tx: { execute: (query: ReturnType<typeof sql>) => Promise<unknown> }) => {
    const answer = (await tx.execute(sql`select objid::text as objid from pg_locks where locktype = 'advisory' and pid = pg_backend_pid()`)) as { rows: { objid: string }[] };
    return answer.rows.map((row) => row.objid);
  };
  const whileRecording = await db.transaction(async (tx) => {
    await undo.record(tx, { id: 'act-a', personId: 'pat', kind: 'remove-task', itemId: 'task-1', words: 'Removed task-1.' });
    return held(tx);
  });
  let whileFinishing: string[] = [];
  const watching = undoable({
    db,
    clockMs: 3_600_000,
    print: () => {},
    kinds: { 'remove-task': { undo: async () => 'undone', finish: async (tx) => void (whileFinishing = await held(tx as never)) } },
  });
  try {
    await db.update(undoActs).set({ endsAt: sql`now() - interval '1 second'` }).where(eq(undoActs.id, 'act-a'));
    expect(await watching.finishEnded()).toBe(1);
  } finally {
    await watching.stop();
  }
  expect(whileRecording).toHaveLength(1);
  expect(whileFinishing).toEqual(whileRecording);
});

test('an undo that arrives before its removal makes that removal refuse when it comes, so it never lands after the page was told nothing was there', async () => {
  // The removal's answer was lost and it is still on its way: Undo finds nothing.
  expect(await undo.undo('act-1', 'pat')).toBeNull();
  await expect(remove('task-1', 'act-1')).rejects.toThrow('was undone before it arrived');
  expect((await task('task-1'))!.removedAt).toBeNull();
  // Asked again, it is still nothing to undo, never "undone"; and the clock forgets the marker once its time is up.
  expect(await undo.undo('act-1', 'pat')).toBeNull();
  await db.update(undoActs).set({ endsAt: sql`now() - interval '1 second'` }).where(eq(undoActs.id, 'act-1'));
  await undo.finishEnded();
  expect(await db.select().from(undoActs).where(eq(undoActs.id, 'act-1'))).toEqual([]);
  // An id too long to record leaves none, and is refused by the removal that comes after.
  expect(await undo.undo('x'.repeat(129), 'pat')).toBeNull();
  expect(await db.select().from(undoActs)).toEqual([]);
  await expect(remove('task-1', 'x'.repeat(129))).rejects.toThrow('at most 128 characters');
  expect((await task('task-1'))!.removedAt).toBeNull();
});

test('an older act whose time is up leaves the item to a later act on it that is still open, whose own end finishes it', async () => {
  // Two tabs remove the same task; one undoes, then removes it again.
  await remove('task-1', 'act-a');
  await remove('task-1', 'act-b');
  expect(await undo.undo('act-a', 'pat')).toBe('undone');
  await remove('task-1', 'act-c');
  await db.update(undoActs).set({ endsAt: sql`now() - interval '1 second'` }).where(eq(undoActs.id, 'act-b'));

  expect(await undo.finishEnded()).toBe(0);
  expect((await task('task-1'))!.removedAt).not.toBeNull();
  expect((await undo.open('pat')).map((act) => act.id)).toEqual(['act-c']);
  expect(await undo.undo('act-c', 'pat')).toBe('undone');
  expect((await task('task-1'))!.removedAt).toBeNull();
});

test('a change undone writes back what it replaced; one changed since answers changed, leaves the item, and is forgotten', async () => {
  const mark = (actId: string) =>
    db.transaction(async (tx) => {
      const [before] = await tx.select({ status: tasks.status }).from(tasks).where(eq(tasks.id, 'task-2'));
      await tx.update(tasks).set({ status: 'done' }).where(eq(tasks.id, 'task-2'));
      return undo.record(tx, { id: actId, personId: 'pat', kind: 'mark-done', itemId: 'task-2', words: 'Marked Bananas done.', before });
    });
  await mark('act-1');
  expect(await undo.undo('act-1', 'pat')).toBe('undone');
  expect((await task('task-2'))!.status).toBe('open');

  await mark('act-2');
  // Another device moved it on since.
  await db.update(tasks).set({ status: 'archived' }).where(eq(tasks.id, 'task-2'));
  expect(await undo.undo('act-2', 'pat')).toBe('changed');
  expect((await task('task-2'))!.status).toBe('archived');
  expect(await acts()).toHaveLength(1);
  expect(await undo.undo('act-2', 'pat')).toBeNull();
});

test('once the time is up an undo answers ended, and the clock finishes the item for good and forgets the act', async () => {
  await remove('task-1', 'act-1');
  await timePasses();
  expect(await undo.undo('act-1', 'pat')).toBe('ended');
  expect((await task('task-1'))!.removedAt).not.toBeNull();

  expect(await undo.finishEnded()).toBe(1);
  expect(await task('task-1')).toBeUndefined();
  expect(await acts()).toEqual([]);
  expect(lines).toContain('undo: finished 1 act whose time was up');
  // After the clock, the act is gone: the route's 404, which the line takes as ended.
  expect(await undo.undo('act-1', 'pat')).toBeNull();
});

test('an act undone before its time is up is forgotten at the end without its last step, and its item stays', async () => {
  await remove('task-1', 'act-1');
  expect(await undo.undo('act-1', 'pat')).toBe('undone');
  await timePasses();
  expect(await undo.finishEnded()).toBe(0);
  expect(await task('task-1')).toMatchObject({ id: 'task-1', removedAt: null });
  expect(await acts()).toEqual([]);
});

test('the clock finishes only acts whose time is up, and a finish that fails leaves its act for the next run', async () => {
  await remove('task-1', 'act-1');
  await timePasses();
  await remove('task-2', 'act-2');
  expect(await undo.finishEnded()).toBe(1);
  expect(await task('task-1')).toBeUndefined();
  expect((await task('task-2'))!.removedAt).not.toBeNull();
  expect((await acts()).map((act) => act.id)).toEqual(['act-2']);

  const failing = undoable({
    db,
    print: (line) => lines.push(line),
    kinds: { 'remove-task': { undo: async () => 'undone', finish: async () => Promise.reject(new Error('the disk is full')) } },
  });
  try {
    await timePasses();
    expect(await failing.finishEnded()).toBe(0);
    expect(lines.some((line) => line.startsWith('undo: finishing act act-2 failed: Error: the disk is full'))).toBe(true);
    expect((await acts()).map((act) => act.id)).toEqual(['act-2']);
    expect((await task('task-2'))!.removedAt).not.toBeNull();
  } finally {
    await failing.stop();
  }
});

test('a finish whose query fails is written by the act, the code and the query', async () => {
  await remove('task-1', 'act-1');
  const failing = undoable({
    db,
    print: (line) => lines.push(line),
    kinds: { 'remove-task': { undo: async () => 'undone', finish: (tx) => tx.execute(sql`select ${'dinner at seven'}::int`) } },
  });
  try {
    await timePasses();
    expect(await failing.finishEnded()).toBe(0);
    expect(lines.find((line) => line.includes('failed:'))).toStartWith('undo: finishing act act-1 failed: a database query failed (22P02)\nselect $1::int\n');
    expect(lines.join('\n')).not.toContain('dinner');
  } finally {
    await failing.stop();
  }
});

test('acts past their time of a kind this build does not know are left in place and named in the log, by kind and how many, once per start', async () => {
  await remove('task-1', 'act-1');
  await remove('task-2', 'act-2');
  await remove('task-3', 'act-3', 'sam');
  await undo.record(db, { id: 'act-4', personId: 'pat', kind: 'mark-done', itemId: 'task-2', words: 'Marked Bananas done.', before: { status: 'open' } });
  // The change's own two seconds would race the steps below; the test moves every end itself.
  await db.update(undoActs).set({ endsAt: sql`now() + interval '1 hour'` });
  // Neither is left unfinished: one undone in time, and the marker of an undo that came before its removal.
  expect(await undo.undo('act-3', 'sam')).toBe('undone');
  expect(await undo.undo('act-early', 'pat')).toBeNull();
  await undo.stop();

  // The next build calls the removal by another name and no longer has the change.
  const renamed = () =>
    undoable({ db, clockMs: 3_600_000, print: (line) => lines.push(line), kinds: { 'archive-task': { undo: async () => 'undone' } } });
  const removals = 'undo: 2 acts of the kind "remove-task" are past their time and left unfinished: this build has no kind by that name';
  const change = 'undo: 1 act of the kind "mark-done" is past its time and left unfinished: this build has no kind by that name';
  const first = renamed();
  try {
    // Still undoable, so nothing is said yet.
    expect(await first.finishEnded()).toBe(0);
    expect(lines).toEqual([]);

    await db.update(undoActs).set({ endsAt: sql`now() - interval '1 second'` }).where(sql`${undoActs.kind} <> 'mark-done'`);
    await first.record(db, { id: 'act-5', personId: 'pat', kind: 'archive-task', itemId: 'task-1', words: 'Archived task-1.' });
    await db.update(undoActs).set({ endsAt: sql`now() - interval '1 second'` }).where(eq(undoActs.id, 'act-5'));
    // The number stays how many it finished, and only the kind and the count are written.
    expect(await first.finishEnded()).toBe(1);
    expect(lines).toEqual(['undo: finished 1 act whose time was up', removals]);
    expect(await first.finishEnded()).toBe(0);
    expect(lines).toHaveLength(2);

    // A kind that first goes past its time later in the same run is named then, once.
    await timePasses();
    await first.finishEnded();
    await first.finishEnded();
    expect(lines.slice(2)).toEqual([change]);
    expect((await acts()).map((act) => act.id).sort()).toEqual(['act-1', 'act-2', 'act-4']);
    expect((await task('task-1'))!.removedAt).not.toBeNull();
  } finally {
    await first.stop();
  }

  lines = [];
  const second = renamed();
  try {
    await second.finishEnded();
    expect(lines).toEqual([change, removals]);
  } finally {
    await second.stop();
  }

  // The old names given again, as the README says, finish what was left.
  lines = [];
  undo = withKinds(db);
  expect(await undo.finishEnded()).toBe(3);
  expect(await acts()).toEqual([]);
  expect(await task('task-1')).toBeUndefined();
  expect(lines).toEqual(['undo: finished 3 acts whose time was up']);
});

test('an undo and the clock on one act: whichever claims it first wins, and the other does nothing', async () => {
  // The clock first: the undo that follows finds the act gone, and the item stays deleted, never half put back.
  await remove('task-1', 'act-1');
  await timePasses();
  await undo.finishEnded();
  expect(await undo.undo('act-1', 'pat')).toBeNull();
  expect(await task('task-1')).toBeUndefined();

  // The undo first: the clock that follows never runs the last step on the item put back.
  await remove('task-2', 'act-2');
  expect(await undo.undo('act-2', 'pat')).toBe('undone');
  await timePasses();
  expect(await undo.finishEnded()).toBe(0);
  expect(await task('task-2')).toMatchObject({ removedAt: null });
});

test("a person's open acts are theirs, still undoable, and of the kind asked for", async () => {
  await remove('task-1', 'act-1');
  await remove('task-2', 'act-2');
  await remove('task-3', 'act-3', 'sam');
  await undo.undo('act-2', 'pat');
  await undo.record(db, { id: 'act-4', personId: 'pat', kind: 'mark-done', itemId: 'task-2', words: 'Marked Bananas done.', before: { status: 'open' } });
  expect((await undo.open('pat', 'remove-task')).map((act) => act.id)).toEqual(['act-1']);
  expect((await undo.open('pat')).map((act) => act.id)).toEqual(['act-1', 'act-4']);
  expect(await undo.open('sam', 'remove-task')).toEqual([expect.objectContaining({ id: 'act-3', itemId: 'task-3', words: 'Removed task-3.' })]);
});

test('the route answers undone, changed, ended, missing and signed out with their statuses', async () => {
  const app = new Hono();
  app.route('/api/undo', undo.routes((c) => c.req.header('x-person')));
  const post = async (id: string, person?: string) => {
    const res = await app.request(`/api/undo/${id}`, { method: 'POST', headers: person ? { 'x-person': person } : {} });
    return { status: res.status, body: (await res.json()) as unknown };
  };

  await remove('task-1', 'act-1');
  expect(await post('act-1')).toEqual({ status: 401, body: { error: 'Sign in to undo.' } });
  expect(await post('act-1', 'sam')).toEqual({ status: 404, body: { error: 'There is nothing to undo by that id.' } });
  expect(await post('act-1', 'pat')).toEqual({ status: 200, body: { state: 'undone' } });

  await remove('task-2', 'act-2');
  await db.update(tasks).set({ removedAt: null }).where(eq(tasks.id, 'task-2'));
  expect(await post('act-2', 'pat')).toEqual({ status: 409, body: { state: 'changed', error: 'Not undone: it was changed since.' } });

  await remove('task-1', 'act-3');
  await timePasses();
  expect(await post('act-3', 'pat')).toEqual({ status: 410, body: { state: 'ended', error: 'It can no longer be undone.' } });
});

test('the server half refuses no kinds, an unknown kind, and a time that is not above zero', async () => {
  expect(() => undoable({ db, kinds: {} })).toThrow('give at least one kind');
  expect(() => undoable({ db, kinds: { 'remove-task': { keepMs: 0, undo: async () => 'undone' } } })).toThrow("remove-task's keepMs must be above 0");
  await expect(undo.record(db, { id: 'act-9', personId: 'pat', kind: 'archive', itemId: 'task-1', words: 'Archived.' })).rejects.toThrow('no kind of act named "archive"');
});
