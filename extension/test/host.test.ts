import { afterAll, beforeAll, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { ask, hostStatus, NotConnected } from '../host/client.ts'
import { listenWhereFree } from '../host/serve.ts'
import { until } from '../harness/index.ts'
import { startHostAsChrome, type HostAsChrome } from '../testing/host.ts'

// The real host, started the way Chrome starts it, with this test as the extension.
// In the test process's own folder (app-kit/testing/start-up), whose path stays short enough for a socket.
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'ek-')))
const socket = join(dir, 'host.sock')
const logPath = join(dir, 'host.log')
let host: HostAsChrome
// Bigger than any socket buffer, with characters of two, three and four bytes throughout.
const BIG = 'Greek Yogurt® › 32 oz ★ é 🥑 '.repeat(60_000)

const start = (version = '9.9.9') =>
  startHostAsChrome({
    command: [process.execPath, join(import.meta.dir, 'hosts/echo-host.ts')],
    env: { KIT_HOST_DIR: dir },
    logPath,
    state: { version, commit: null },
    answer: (message) => (message.type === 'echo' ? { echoed: message.text === 'big' ? BIG : message.text } : null),
  })

beforeAll(async () => {
  host = await start()
})

afterAll(async () => {
  await host.stop()
  rmSync(dir, { recursive: true, force: true })
})

test("the socket sits in the test process's own folder, under the 104 bytes a socket path may have on macOS", () => {
  // /tmp is a link on macOS, which realpathSync follows.
  expect(socket.startsWith(realpathSync(`/tmp/app-kit-tests/${process.pid}`) + '/')).toBe(true)
  expect(Buffer.byteLength(socket)).toBeLessThan(104)
})

test('a host that runs but never starts listening is stopped, and the start fails saying so', async () => {
  const silent = join(dir, 'silent.log')
  const started = startHostAsChrome({ command: [process.execPath, '-e', 'setInterval(() => {}, 1000)'], logPath: silent, startWithinMs: 200 })
  await expect(started).rejects.toThrow('The host did not log its start within 200 ms, so it was stopped')
})

test('a caller reaches the extension through the socket and hears its answer', async () => {
  expect(await ask(socket, { type: 'echo', text: 'hello' })).toEqual({ echoed: 'hello' })
  expect(host.seen.at(-1)).toMatchObject({ type: 'echo', text: 'hello' })
})

test('an answer bigger than the socket buffer arrives whole, every character intact', async () => {
  const answer = await ask<{ echoed: string }>(socket, { type: 'echo', text: 'big' })
  expect(answer.echoed.length).toBe(BIG.length)
  expect(answer.echoed === BIG).toBe(true)
})

test('two callers at once each get their own answer', async () => {
  const [one, two] = await Promise.all([ask(socket, { type: 'echo', text: 'one' }), ask(socket, { type: 'echo', text: 'two' })])
  expect(one).toEqual({ echoed: 'one' })
  expect(two).toEqual({ echoed: 'two' })
})

test('the host refuses what it is told to before the extension hears of it', async () => {
  const before = host.seen.length
  expect(await ask(socket, { type: 'forbidden' })).toEqual({ refused: 'forbidden is never sent' })
  expect(host.seen.length).toBe(before)
})

test("a request the extension has no answer for comes back with the port's refusal", async () => {
  expect(await ask(socket, { type: 'unknown' })).toEqual({ refused: 'The extension has no answer for unknown' })
})

test('status names the connected extension, and the log has its hello and each request', async () => {
  expect(await hostStatus(socket)).toMatchObject({ connected: true, extension: { version: '9.9.9', errors: [] } })
  const log = readFileSync(join(dir, 'host.log'), 'utf8')
  expect(log).toContain('extension connected: 9.9.9')
  expect(log).toContain('echo answered')
})

// One request's error once ended the process, so every other caller heard that Chrome is not running the extension.
test("an error thrown in the app's own refuse or describe reaches that caller alone, and the host serves on", async () => {
  const throwing = await startHostAsChrome({
    command: [process.execPath, join(import.meta.dir, 'hosts/throwing-host.ts')],
    env: { KIT_HOST_DIR: dir },
    logPath: join(dir, 'throwing.log'),
    state: { version: '9.9.9', commit: null },
    answer: (message) => ({ echoed: message.text }),
  })
  const at = join(dir, 'throwing.sock')
  try {
    // Not checked, so not passed on.
    expect(await ask(at, { type: 'refuse-throws' })).toEqual({ error: 'The host could not handle this request: no rule for private words' })
    expect(throwing.seen.some((message) => message.type === 'refuse-throws')).toBe(false)
    // The extension has already acted by the time its line is written, so its answer still goes back.
    expect(await ask(at, { type: 'describe-throws', text: 'done' })).toEqual({ echoed: 'done' })
    expect(await ask(at, { type: 'echo', text: 'still here' })).toEqual({ echoed: 'still here' })
    const log = readFileSync(join(dir, 'throwing.log'), 'utf8')
    expect(log).toContain('refuse-throws error: the host threw TypeError')
    expect(log).toContain('describe-throws answered; describe threw TypeError')
    expect(log).toContain('echo described')
    // What an error says can hold the request's own words, which stay out of the log.
    expect(log).not.toContain('private words')
  } finally {
    await throwing.stop()
  }
})

test('with no host listening, a caller hears that Chrome is not connected, in the words it chose', async () => {
  const missing = join(dir, 'nowhere.sock')
  await expect(ask(missing, { type: 'echo' })).rejects.toBeInstanceOf(NotConnected)
  await expect(ask(missing, { type: 'echo' }, { notConnected: 'Open Chrome in the work profile.' })).rejects.toThrow('Open Chrome in the work profile.')
})

// Chrome ends the host when the extension reloads or Chrome quits, which closes the caller's connection with no error.
test('a request cut off by the host going away is said to have broken partway, never that Chrome is not running the extension', async () => {
  const at = join(dir, 'leaving.sock')
  const leaving = createServer((caller) => void caller.once('data', () => caller.end()))
  expect(await listenWhereFree(leaving, at)).toBe(true)
  try {
    const error = await ask(at, { type: 'add-to-cart' }, { notConnected: 'Open Chrome in the work profile.' }).catch((error: unknown) => error)
    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(NotConnected)
    expect((error as Error).message).toContain('broke partway')
    // A status question changes nothing, so it is safe to ask again.
    await expect(hostStatus(at)).rejects.toBeInstanceOf(NotConnected)
  } finally {
    leaving.close()
  }
})

test('a host that exits leaves alone the socket a newer host made', async () => {
  const newer = await start()
  const newerSocket = statSync(socket).ino
  await host.stop()
  expect(statSync(socket).ino).toBe(newerSocket)
  await newer.stop()
  expect(existsSync(socket)).toBe(false)
})

test('a host looking for a free path never takes a socket another one holds', async () => {
  const held = join(dir, 'held.sock')
  const holder = createServer((caller) => caller.end('the holder'))
  expect(await listenWhereFree(holder, held)).toBe(true)
  const itsSocket = statSync(held).ino
  expect(await listenWhereFree(createServer(), held)).toBe(false)
  expect(statSync(held).ino).toBe(itsSocket)
  holder.close()
})

// Two Chrome profiles with the extension each start a host, and the older one's port never closes when the newer goes.
test('when the newest host exits, the one still running serves the socket again by itself, and gives it up to a newer one', async () => {
  const serving = () => hostStatus(socket).then((status) => status.extension?.version, () => null)
  const first = await start('first profile')
  const second = await start('second profile')
  expect(await serving()).toBe('second profile')
  await second.stop()
  expect(await until(serving, (version) => version !== null, 10_000)).toBe('first profile')
  expect(await ask(socket, { type: 'echo', text: 'still here' })).toEqual({ echoed: 'still here' })

  const third = await start('third profile')
  expect(await serving()).toBe('third profile')
  await third.stop()
  expect(await until(serving, (version) => version !== null, 10_000)).toBe('first profile')
  // The socket it took back is its own to remove.
  await first.stop()
  expect(existsSync(socket)).toBe(false)
}, 30_000)
