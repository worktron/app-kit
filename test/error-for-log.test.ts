// What a server's log says of an error (app-kit/server/error-for-log): real refusals from both database drivers, each
// given what a person typed, and the shapes no database here gives.
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import { sql } from 'drizzle-orm';
import { join } from 'node:path';
import postgres from 'postgres';
import { errorForLog, failedQuery } from '../server/error-for-log';
import { openDb, type Db } from '../server/postgres';
import { readyMadeEmptyDatabase } from '../server/postgres/ready-made';
import * as schema from './fixtures/postgres/schema';

const options = { schema, migrationsFolder: join(import.meta.dir, 'fixtures/postgres/drizzle') };
/** What a person typed, with a second line that reads like a line of a stack. */
const TYPED = 'dinner at seven\n    at dinner (seven.ts:1:1)';
const INSERT = 'insert into "notes" ("id", "body", "length", "created_at") values (default, $1, $2, default)';

/** The log's line for what the work throws, which never holds a word a person typed. */
async function lineOf(work: () => PromiseLike<unknown>): Promise<string[]> {
  const thrown = await Promise.resolve(work()).then(
    () => undefined,
    (error: unknown) => error,
  );
  expect(thrown).toBeInstanceOf(Error);
  const line = errorForLog(thrown);
  expect(line).not.toMatch(/dinner|seven|Brien/);
  return line.split('\n');
}

type Opened = { db: Db<typeof schema>; alone: (query: string, values: string[]) => PromiseLike<unknown>; close: () => Promise<void> };

async function openPglite(): Promise<Opened> {
  const client = await emptyDatabase();
  const db = await openDb(':memory:', options);
  return { db, alone: (query, values) => client.query(query, values), close: () => client.close() };
}

/** postgres.js, which speaks to a Postgres server: PGlite served over Postgres's own protocol. */
async function openPostgres(): Promise<Opened> {
  const served = await emptyDatabase();
  const server = new PGLiteSocketServer({ db: served, port: 0, maxConnections: 10 });
  await server.start();
  const url = `postgres://postgres@${server.getServerConn()}/postgres`;
  const client = postgres(url);
  const db = await openDb(url, options);
  return {
    db,
    alone: (query, values) => client.unsafe(query, values),
    close: async () => {
      await client.end();
      await server.stop();
      await served.close();
    },
  };
}

async function emptyDatabase() {
  const empty = await readyMadeEmptyDatabase();
  if (!('files' in empty)) throw new Error(empty.reason);
  return new PGlite({ loadDataDir: empty.files });
}

describe.each([
  { driver: 'PGlite', open: openPglite, whenClosed: 'a database query failed (no code, Error)' },
  { driver: 'postgres.js', open: openPostgres, whenClosed: 'a database query failed (CONNECTION_ENDED)' },
])('$driver', ({ open, whenClosed }) => {
  let opened: Opened;
  beforeAll(async () => {
    const said = spyOn(console, 'log').mockImplementation(() => {});
    try {
      opened = await open();
    } finally {
      said.mockRestore();
    }
    await opened.db.execute(sql`create table guests (id serial primary key, email text constraint one_per_email unique, seats integer not null)`);
    await opened.db.execute(sql`insert into guests (email, seats) values (${TYPED}, 1)`);
  }, 15_000);
  afterAll(() => opened.close());

  const saved = (words: string) => opened.db.insert(schema.notes).values({ body: words, length: words as unknown as number });

  test('a value of the wrong type gives the code, the query and where', async () => {
    const [kind, query, ...frames] = await lineOf(() => saved(TYPED));
    expect(kind).toBe('a database query failed (22P02)');
    expect(query).toBe(INSERT);
    expect(frames.length).toBeGreaterThan(0);
    for (const frame of frames) expect(frame).toMatch(/^ +at /);
  });

  test('a duplicate names the rule it broke', async () => {
    const [kind, query] = await lineOf(() => opened.db.execute(sql`insert into guests (email, seats) values (${TYPED}, 2)`));
    expect(kind).toBe('a database query failed (23505, one_per_email)');
    expect(query).toBe('insert into guests (email, seats) values ($1, …)');
  });

  test('a missing value, inside a transaction, names its column', async () => {
    const [kind] = await lineOf(() => opened.db.transaction((tx) => tx.execute(sql`insert into guests (email, seats) values (${`${TYPED} too`}, null)`)));
    expect(kind).toBe('a database query failed (23502, seats)');
  });

  test('the driver used without Drizzle gives the same', async () => {
    const [kind, query, ...frames] = await lineOf(() => opened.alone('select $1::int', [TYPED]));
    expect(kind).toBe('a database query failed (22P02)');
    expect(query).toBe('select $1::int');
    expect(frames.length).toBeGreaterThan(0);
  });

  test("an app's error around it gives the database's code and where the app threw", async () => {
    const [kind, query, ...frames] = await lineOf(async () => {
      try {
        await saved(TYPED);
      } catch (error) {
        throw Object.assign(new Error(`could not save: ${(error as Error).message}`, { cause: error }), { code: 'NOT_SAVED' });
      }
    });
    expect(kind).toBe('a database query failed (22P02)');
    expect(query).toBe(INSERT);
    expect(frames.join('\n')).toContain('error-for-log.test.ts');
  });

  test("a value written into the query's own text is hidden, an apostrophe in it or not", async () => {
    const asked = async (words: string) => (await lineOf(() => opened.db.execute(sql.raw(`select "body" from notes where nowhere = '${words}' and id = 5550123`)))).slice(0, 2);
    const unread = ['a database query failed (42601)', 'select "body" from notes where nowhere = …'];
    expect(await asked('dinner')).toEqual(['a database query failed (42703)', 'select "body" from notes where nowhere = … and id = …']);
    expect(await asked("dinner at O''Brien")).toEqual(['a database query failed (42703)', 'select "body" from notes where nowhere = … and id = …']);
    expect(await asked("O'Brien")).toEqual(unread);
    expect(await asked("dinner 'at' seven")).toEqual(unread);
  });

  test('a database already closed gives the query and what the driver says of itself', async () => {
    const said = spyOn(console, 'log').mockImplementation(() => {});
    try {
      const again = await open();
      await again.db.close();
      const [kind, query] = await lineOf(() => again.db.insert(schema.notes).values({ body: TYPED, length: 1 }));
      expect(kind).toBe(whenClosed);
      expect(query).toBe(INSERT);
      await again.close();
    } finally {
      said.mockRestore();
    }
  }, 15_000);
});

/** A query's error with no server's answer behind it, as Drizzle throws it. */
const unanswered = (query: string, fields: object = {}) => Object.assign(new Error(`Failed query: ${query}`), { query, params: ['dinner'], ...fields });

test('a query error whose params are left undefined, as Drizzle 1.0 leaves them, is still a query error', () => {
  expect(errorForLog(unanswered('select $1', { params: undefined, code: '57014' })).split('\n').slice(0, 2)).toEqual(['a database query failed (57014)', 'select $1']);
});

test('names, and the numbers in them, stay; a comment, a backslash text and a dollar text do not', () => {
  const refused = (query: string) => errorForLog(unanswered(query, { severity: 'ERROR', code: '42703' })).split('\n')[1];
  expect(refused(`select "line 2", "it's" from notes2 where a1 = $12 and b = 'dinner'`)).toBe(`select "line 2", "it's" from notes2 where a1 = $12 and b = …`);
  expect(refused("select 'dinner' /* it's */ from notes where b = 'seven' -- don't")).toBe('select … … from notes where b = … …');
  expect(refused("select a, E'it\\'s dinner' from notes")).toBe('select a, E…');
  expect(refused('select a, $$dinner$$ from notes')).toBe('select a, …');
});

test('with no answer from the server, nothing after the first quote is trusted', () => {
  expect(errorForLog(unanswered("select a from notes where b = 'O'Brien' and c = 'x'", { code: 'CONNECT_TIMEOUT' })).split('\n')[1]).toBe('select a from notes where b = …');
});

test('any other error is its stack, and what is thrown that is no error is itself', () => {
  const error = new Error('the mail server refused');
  expect(errorForLog(error)).toBe(error.stack!);
  const coded = Object.assign(new Error('not found'), { code: 'ENOENT' });
  expect(errorForLog(coded)).toBe(coded.stack!);
  expect(errorForLog('no answer')).toBe('no answer');
});

test('an error with causes says each of them after its stack, two levels deep', () => {
  const refused = new Error('getaddrinfo ENOTFOUND api.example.com');
  const unsent = new Error('the request was not sent', { cause: refused });
  const error = new Error('Connection error.', { cause: unsent });
  expect(errorForLog(error)).toBe(`${error.stack}\ncaused by: ${unsent.stack}\ncaused by: ${refused.stack}`);
  expect(errorForLog(error)).toContain('ENOTFOUND');
});

test('a cause that is only text is said too, and one that is neither text nor an error is not', () => {
  const told = new Error('not sent', { cause: 'the mail server refused' });
  expect(errorForLog(told)).toBe(`${told.stack}\ncaused by: the mail server refused`);
  const held = new Error('not sent', { cause: { body: 'dinner' } });
  expect(errorForLog(held)).toBe(held.stack!);
});

test('a failed query two causes deep is the query without its values, and the errors around it say nothing', () => {
  const refused = unanswered('select $1', { code: '57014', message: 'Failed query: select $1\nparams: dinner' });
  const unsaved = new Error(`not saved: ${refused.message}`, { cause: refused });
  const line = errorForLog(new Error(`no digest: ${unsaved.message}`, { cause: unsaved }));
  expect(line.split('\n').slice(0, 2)).toEqual(['a database query failed (57014)', 'select $1']);
  expect(line).not.toMatch(/dinner|caused by|not saved|no digest/);
});

test('failedQuery gives the same line for a query error and nothing for any other', () => {
  const refused = unanswered('select $1', { severity: 'ERROR', code: '42703' });
  expect(failedQuery(refused)).toBe(errorForLog(refused));
  expect(failedQuery(new Error('the mail server refused'))).toBeUndefined();
  expect(failedQuery('no answer')).toBeUndefined();
});

test('causes that go round in a circle end', () => {
  const error = new Error('one');
  const other = new Error('two', { cause: error });
  error.cause = other;
  expect(errorForLog(error)).toBe(`${error.stack}\ncaused by: ${other.stack}`);
});
