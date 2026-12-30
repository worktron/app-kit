import { afterEach, beforeEach, expect, test } from 'bun:test';
import { get, type IncomingMessage } from 'node:http';
import { join } from 'node:path';
import { callerOf, requireCaller, type Caller } from '../authentication/agent-keys';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { cors } from 'hono/cors';
import { openDb, type Db } from '../server/postgres';
import { readyMadeEmptyDatabase } from '../server/postgres/ready-made';
import { appServer, listen } from '../server/start';
import { serveBuiltPage } from '../web/server';
import { ServerRequest } from './dom';
import * as schema from './fixtures/postgres/schema';

const anasKey: Caller = { kind: 'key', personId: 'person-ana', keyId: 'key-1', keyName: 'Reading agent' };

let printed: string[];
beforeEach(() => {
  printed = [];
});
afterEach(() => {
  delete process.env.RAILWAY_GIT_COMMIT_SHA;
});

function server() {
  return appServer({ service: 'argon-watcher', print: (line) => printed.push(line) });
}

test('the health route names the service and the commit Railway built from', async () => {
  process.env.RAILWAY_GIT_COMMIT_SHA = '0123abc';
  const answer = await server().request('/api/health');
  expect(answer.status).toBe(200);
  expect(await answer.json()).toEqual({ ok: true, service: 'argon-watcher', commit: '0123abc' });
});

test('off Railway the health route says it does not know the commit', async () => {
  expect(await (await server().request('/api/health')).json()).toEqual({ ok: true, service: 'argon-watcher', commit: null });
});

test("the log line for a sign-in callback carries neither its code nor its state", async () => {
  const app = server();
  app.get('/api/oauth/callback', (c) => c.text('signed in'));
  await app.request('/api/oauth/callback?code=4%2F0AQSTgQ-live&state=xyz789');
  expect(printed).toHaveLength(1);
  expect(printed[0]).toMatch(/^GET \/api\/oauth\/callback\?\[redacted\] 200 \d+ms$/);
  expect(printed[0]).not.toContain('4%2F0AQSTgQ');
  expect(printed[0]).not.toContain('xyz789');
});

test('a path with no query is logged as it is', async () => {
  await server().request('/api/items/7');
  expect(printed[0]).toMatch(/^GET \/api\/items\/7 404 \d+ms$/);
});

test('agent keys on the app answer 401 with their own body, from the middleware and from a route', async () => {
  const app = server();
  app.use(
    '/api/*',
    requireCaller({
      caller: (c) => JSON.parse(c.req.header('x-test-caller') ?? '{"kind":"nobody","reason":null}') as Caller,
      readableByKey: [],
      openPaths: ['/api/open'],
    }),
  );
  app.get('/api/items', (c) => c.json({ for: callerOf(c).personId }));
  // A route outside the check that still asks who is calling throws callerOf's own 401.
  app.get('/api/open', (c) => c.json({ for: callerOf(c).personId }));

  const refused = await app.request('/api/items');
  expect(refused.status).toBe(401);
  expect(await refused.json()).toEqual({ error: 'unauthorized' });
  const thrown = await app.request('/api/open');
  expect(thrown.status).toBe(401);
  expect(await thrown.json()).toEqual({ error: 'unauthorized' });
  // The health route answers before the check.
  expect((await app.request('/api/health')).status).toBe(200);
});

test("the README's whole server lets a key read its listed route past the page's catch-all", async () => {
  const dist = mkdtempSync(join(tmpdir(), 'server-start-'));
  writeFileSync(join(dist, 'index.html'), '<!doctype html><title>app</title>');
  const app = server();
  app.use('/api/*', requireCaller({ caller: () => anasKey, readableByKey: ['GET /api/items', 'GET /*'] }));
  app.get('/api/items', (c) => c.json({ for: callerOf(c).personId }));
  app.get('/api/settings', (c) => c.json({ settings: true }));
  const page = serveBuiltPage(dist);
  app.get('*', (c) => page(c.req.raw));

  const read = await app.request('/api/items');
  expect(read.status).toBe(200);
  expect(await read.json()).toEqual({ for: 'person-ana' });
  // A route the list leaves out stays refused to the key, catch-all or not.
  expect((await app.request('/api/settings')).status).toBe(403);
});

test('an ordinary error is logged with its stack and answered as JSON with a 500', async () => {
  const app = server();
  app.get('/api/items', () => {
    throw new Error('the database went away');
  });
  const answer = await app.request('/api/items?q=private');
  expect(answer.status).toBe(500);
  expect(await answer.json()).toEqual({ error: 'Something went wrong on the server.' });
  const failure = printed.find((line) => line.includes('failed:'));
  expect(failure).toContain('GET /api/items?[redacted] failed: Error: the database went away');
  expect(failure).toContain('server-start.test.ts');
  expect(printed).toContainEqual(expect.stringMatching(/^GET \/api\/items\?\[redacted\] 500 \d+ms$/));
});

/** A request whose insert the database refuses, and the line the server printed for it. */
async function failedInsert(db: Db<typeof schema>) {
  const app = server();
  app.post('/api/notes', async (c) => {
    const { body } = (await c.req.json()) as { body: string };
    await db.insert(schema.notes).values({ body, length: body as unknown as number });
    return c.json({ saved: true });
  });
  const answer = await app.fetch(new ServerRequest('http://localhost:3000/api/notes', { method: 'POST', body: JSON.stringify({ body: 'dinner at seven' }) }));
  expect(answer.status).toBe(500);
  expect(await answer.json()).toEqual({ error: 'Something went wrong on the server.' });
  return printed.find((line) => line.includes('failed:'));
}

const FAILED_INSERT = [
  'POST /api/notes failed: a database query failed (22P02)',
  'insert into "notes" ("id", "body", "length", "created_at") values (default, $1, $2, default)',
];

test('a query PGlite refuses is logged by the request, the code, the query and where', async () => {
  const db = await openDb(':memory:', { schema, migrationsFolder: join(import.meta.dir, 'fixtures/postgres/drizzle') });
  try {
    const line = await failedInsert(db);
    expect(line?.split('\n').slice(0, 2)).toEqual(FAILED_INSERT);
    expect(line).toMatch(/\n +at /);
    expect(printed.join('\n')).not.toContain('dinner');
  } finally {
    await db.close();
  }
}, 15_000);

test('a query a Postgres server refuses is logged by the request, the code, the query and where', async () => {
  const empty = await readyMadeEmptyDatabase();
  if (!('files' in empty)) throw new Error(empty.reason);
  const served = new PGlite({ loadDataDir: empty.files });
  const socket = new PGLiteSocketServer({ db: served, port: 0, maxConnections: 10 });
  await socket.start();
  try {
    const db = await openDb(`postgres://postgres@${socket.getServerConn()}/postgres`, { schema, migrationsFolder: join(import.meta.dir, 'fixtures/postgres/drizzle') });
    try {
      const line = await failedInsert(db);
      expect(line?.split('\n').slice(0, 2)).toEqual(FAILED_INSERT);
      expect(line).toMatch(/\n +at /);
      expect(printed.join('\n')).not.toContain('dinner');
    } finally {
      await db.close();
    }
  } finally {
    await socket.stop();
    await served.close();
  }
}, 15_000);

test('an address under /api/ that no route takes is a JSON 404', async () => {
  const answer = await server().request('/api/nothing');
  expect(answer.status).toBe(404);
  expect(await answer.json()).toEqual({ error: 'Not found' });
});

/** Reads the child's output line by line until a line matches. */
async function lineMatching(lines: AsyncIterator<string>, pattern: RegExp): Promise<string> {
  for (;;) {
    const next = await lines.next();
    if (next.done) throw new Error(`the server ended before printing ${pattern}`);
    if (pattern.test(next.value)) return next.value;
  }
}

async function* linesOf(stream: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let held = '';
  for await (const chunk of stream) {
    held += decoder.decode(chunk, { stream: true });
    const parts = held.split('\n');
    held = parts.pop() ?? '';
    yield* parts;
  }
  if (held) yield held;
}

test('on SIGTERM the server closes a websocket and a stream that never ends, runs onStop and exits', async () => {
  const child = Bun.spawn(['bun', join(import.meta.dir, 'server-start-child.ts')], { stdout: 'pipe', stderr: 'inherit' });
  const lines = linesOf(child.stdout);
  try {
    const address = new URL((await lineMatching(lines, /^listening on /)).slice('listening on '.length));
    // The hostname the child passed went through to Bun.serve as it was.
    expect(address.hostname).toBe('127.0.0.1');

    const socket = new WebSocket(`ws://${address.host}/api/live`);
    const socketClosed = new Promise<number>((resolve) => socket.addEventListener('close', (event) => resolve(event.code)));
    await new Promise((resolve) => socket.addEventListener('open', resolve));
    socket.send('hello');
    await lineMatching(lines, /^socket heard hello$/);

    // Through node:http, since the simulated page's fetch refuses another origin; the page stays, as other files need it.
    const stream = await new Promise<IncomingMessage>((resolve) => get(new URL('/api/stream', address), resolve));
    const chunks = stream[Symbol.asyncIterator]();
    expect(String((await chunks.next()).value)).toBe('first\n');
    const streamEnded = chunks.next().then(
      (read) => (read.done ? 'ended' : 'more'),
      () => 'ended',
    );

    child.kill('SIGTERM');
    await lineMatching(lines, /^SIGTERM: stopping/);
    await lineMatching(lines, /^onStop ran$/);
    expect(await child.exited).toBe(0);
    expect(await streamEnded).toBe('ended');
    // 1001 is going away, as the forced close sends it; a process that only exited leaves 1006.
    expect(await socketClosed).toBe(1001);
  } finally {
    child.kill('SIGKILL');
  }
});

test('an onStop whose query fails is logged by the code and the query, and the server exits with 1', async () => {
  const child = Bun.spawn(['bun', join(import.meta.dir, 'server-start-child.ts')], { env: { ...process.env, STOP_WITH_FAILED_QUERY: '1' }, stdout: 'pipe', stderr: 'inherit' });
  const lines = linesOf(child.stdout);
  try {
    await lineMatching(lines, /^listening on /);
    child.kill('SIGTERM');
    const said: string[] = [];
    for await (const line of lines) said.push(line);
    expect(await child.exited).toBe(1);
    expect(said).toContain('stopping failed: a database query failed (22P02)');
    expect(said).toContain('select $1::int');
    expect(said.join('\n')).not.toContain('dinner');
  } finally {
    child.kill('SIGKILL');
  }
});

/** The server whose stop waits for a job, told to stop with `signal` and waiting; `tell` moves its clock or ends the job. */
async function waitingToStop(signal: 'SIGINT' | 'SIGTERM') {
  const child = Bun.spawn(['bun', join(import.meta.dir, 'server-stop-child.ts')], { stdin: 'pipe', stdout: 'pipe', stderr: 'inherit' });
  const lines = linesOf(child.stdout);
  const tell = (line: string) => {
    child.stdin.write(`${line}\n`);
    void child.stdin.flush();
  };
  /** Every line left, once the server has ended. */
  const rest = async () => {
    const said: string[] = [];
    for await (const line of lines) said.push(line);
    return said;
  };
  try {
    await lineMatching(lines, /^ready$/);
    child.kill(signal);
    await lineMatching(lines, /^waiting for the job$/);
  } catch (error) {
    child.kill('SIGKILL');
    throw error;
  }
  return { child, lines, tell, rest };
}

test('a background job still running 10 seconds after the open requests are done is left, and the server exits saying so', async () => {
  const { child, lines, tell, rest } = await waitingToStop('SIGTERM');
  try {
    tell('after 9999');
    // Still waiting: the server answers its clock.
    await lineMatching(lines, /^the clock says 9999$/);
    tell('after 1');
    expect(await lineMatching(lines, /^(Stopped|the clock says)/)).toBe('Stopped before a background job finished.');
    expect(await rest()).not.toContain('the job finished');
    expect(await child.exited).toBe(1);
  } finally {
    child.kill('SIGKILL');
  }
});

test('a second Control C, or a second stop signal, ends the server at once while a background job is stuck', async () => {
  for (const [first, second, code] of [['SIGINT', 'SIGINT', 130], ['SIGTERM', 'SIGTERM', 143], ['SIGTERM', 'SIGINT', 130]] as const) {
    const { child, lines, tell } = await waitingToStop(first);
    try {
      tell('after 1000');
      await lineMatching(lines, /^the clock says 1000$/);
      child.kill(second);
      expect(await lineMatching(lines, new RegExp(`^${second}`))).toBe(`${second} again: exiting at once`);
      expect(await child.exited).toBe(code);
    } finally {
      child.kill('SIGKILL');
    }
  }
});

test('one Control C that arrives twice, as under bun run, still lets a background job finish', async () => {
  const { child, lines, tell, rest } = await waitingToStop('SIGINT');
  try {
    tell('after 999');
    await lineMatching(lines, /^the clock says 999$/);
    child.kill('SIGINT');
    await lineMatching(lines, /^SIGINT came$/);
    tell('finish');
    expect(await rest()).toEqual(['the job finished']);
    expect(await child.exited).toBe(0);
  } finally {
    child.kill('SIGKILL');
  }
});

test('listen prints its ready line only once its SIGTERM and SIGINT handlers are in place', async () => {
  // A test that signals the server the moment it reads "listening on" died with 143 when the line came first.
  const before = { term: process.listeners('SIGTERM'), int: process.listeners('SIGINT') };
  let atReady: { term: number; int: number } | undefined;
  const started = listen(server(), {
    port: 0,
    hostname: '127.0.0.1',
    print: (line) => {
      if (line.startsWith('listening on ')) {
        atReady = {
          term: process.listenerCount('SIGTERM') - before.term.length,
          int: process.listenerCount('SIGINT') - before.int.length,
        };
      }
    },
  });
  try {
    expect(atReady).toEqual({ term: 1, int: 1 });
  } finally {
    await started.stop(true);
    for (const handler of process.listeners('SIGTERM')) if (!before.term.includes(handler)) process.off('SIGTERM', handler);
    for (const handler of process.listeners('SIGINT')) if (!before.int.includes(handler)) process.off('SIGINT', handler);
  }
});

/** The fixture app with a write route, and a call to it as a browser or a script would send it. */
function writable(otherSites?: string[]) {
  const app = appServer({ service: 'argon-watcher', print: (line) => printed.push(line), otherSites });
  app.post('/api/items', (c) => c.json({ saved: true }));
  app.get('/api/items', (c) => c.json({ items: [] }));
  const call = (method: string, headers: Record<string, string> = {}, body?: string) =>
    app.fetch(new ServerRequest('http://localhost:3000/api/items', { method, headers, body }));
  return { app, call };
}

test('a write another website sends is refused with 403 and a log line, whatever its body', async () => {
  const { call } = writable();
  const fromThere = { Origin: 'https://elsewhere.example.com', 'Sec-Fetch-Site': 'cross-site' };
  for (const [type, body] of [['application/x-www-form-urlencoded', 'a=1'], ['application/json', '{"a":1}'], ['text/plain', '{"a":1}']]) {
    const answer = await call('POST', { ...fromThere, 'Content-Type': type }, body);
    expect(answer.status).toBe(403);
    expect(await answer.json()).toEqual({ error: 'This server takes no writes sent from another website.' });
  }
  expect((await call('POST', fromThere)).status).toBe(403);
  expect(printed).toContain('refused POST /api/items: sent from https://elsewhere.example.com (Sec-Fetch-Site: cross-site)');
});

test("a write the app's own page sends goes through, as does one a script sends with no browser's marks", async () => {
  const { call } = writable();
  const json = { 'Content-Type': 'application/json' };
  expect((await call('POST', { ...json, Origin: 'http://localhost:3000', 'Sec-Fetch-Site': 'same-origin' }, '{}')).status).toBe(200);
  // Typed in the address bar, or sent by an extension the person installed.
  expect((await call('POST', { 'Sec-Fetch-Site': 'none' })).status).toBe(200);
  // curl, a webhook, an agent's script: no browser sent it, so no other site can have.
  expect((await call('POST', json, '{}')).status).toBe(200);
  expect((await call('POST', { 'Content-Type': 'application/x-www-form-urlencoded' }, 'a=1')).status).toBe(200);
});

test('with no Sec-Fetch-Site, an Origin on the address the request went to passes, and another port of the same machine does not', async () => {
  const { call } = writable();
  expect((await call('POST', { Origin: 'http://localhost:3000' })).status).toBe(200);
  // Behind Railway the page is https while the server is reached over http: the host decides, not the scheme.
  expect((await call('POST', { Origin: 'https://localhost:3000' })).status).toBe(200);
  expect((await call('POST', { Origin: 'http://localhost:5173' })).status).toBe(403);
  // A sandboxed frame or a data: page.
  expect((await call('POST', { Origin: 'null' })).status).toBe(403);
});

test("a site another app lists may write, with the person's cookies, and only a listed site gets an answer to its cross-origin question", async () => {
  const { call } = writable(['http://192.168.1.20:5900']);
  expect((await call('POST', { Origin: 'http://192.168.1.20:5900', 'Sec-Fetch-Site': 'cross-site' })).status).toBe(200);
  const asked = (origin: string) =>
    call('OPTIONS', { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' });
  const listed = await asked('http://192.168.1.20:5900');
  expect(listed.headers.get('Access-Control-Allow-Origin')).toBe('http://192.168.1.20:5900');
  // A page there calling with `credentials: 'include'` reads the answer only when the server says so.
  expect(listed.headers.get('Access-Control-Allow-Credentials')).toBe('true');
  expect((await asked('https://elsewhere.example.com')).headers.get('Access-Control-Allow-Origin')).toBeNull();
  expect((await writable().call('OPTIONS', { Origin: 'http://192.168.1.20:5900', 'Access-Control-Request-Method': 'POST' })).headers.get('Access-Control-Allow-Origin')).toBeNull();
});

test("another site may read, but not open a websocket, and an app's own cors() after it lets no other site write", async () => {
  const { call } = writable();
  const fromThere = { Origin: 'https://elsewhere.example.com', 'Sec-Fetch-Site': 'cross-site' };
  expect((await call('GET', fromThere)).status).toBe(200);
  expect((await call('GET', { ...fromThere, Upgrade: 'websocket', Connection: 'Upgrade' })).status).toBe(403);
  // An app that kept its own let-everyone-in rule while it moved onto the kit.
  const permissive = appServer({ service: 'argon-watcher', print: (line) => printed.push(line) });
  permissive.use(cors());
  permissive.post('/api/items', (c) => c.json({ saved: true }));
  const sent = await permissive.fetch(
    new ServerRequest('http://localhost:3000/api/items', { method: 'POST', headers: { ...fromThere, 'Content-Type': 'application/json' }, body: '{}' }),
  );
  expect(sent.status).toBe(403);
});
