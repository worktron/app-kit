// The native messaging host Chrome starts when the extension connects. It
// serves a unix socket on this Mac for the extension's callers (a command
// line, an MCP server, a server) and relays their requests to the extension
// until Chrome closes its end. Only one host serves the socket: a newer one,
// as from a second Chrome profile, takes it over, and once that one has gone a
// host still running takes the free path back.

import { appendFileSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { dirname } from 'node:path'
import { frame, Unframer } from './native'
import type { CallerLine } from './protocol'
import { nameOf, Relay, type RelayOptions } from './relay'

const MAX_LINE = 64 * 1024

/** How often a host looks whether the socket's path is free, for the one still running after a newer one has gone. */
const LOOK_AGAIN_MS = 2000

/** Listens at the path and resolves to true, or to false when something is there already, which stays as it is. */
export function listenWhereFree(server: Server, socketPath: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    server.once('error', (error: NodeJS.ErrnoException) => (error.code === 'EADDRINUSE' ? resolve(false) : reject(error)))
    server.listen(socketPath, () => resolve(true))
  })
}

export type HostOptions = Pick<RelayOptions, 'refuse' | 'describe' | 'timeoutMs'> & {
  /** The socket callers connect to. Keep its path under 104 bytes: Bun reaches a longer one, but a Node or Python caller on macOS cannot. */
  socketPath: string
  /** One line per start, stop, connection and request. */
  logPath: string
}

/**
 * Runs the host: serves the socket, relays until Chrome closes stdin, then
 * removes the socket if it is still this host's and exits. Call it as the
 * whole of the host's script.
 */
export async function serveHost({ socketPath, logPath, ...relayOptions }: HostOptions): Promise<never> {
  mkdirSync(dirname(socketPath), { recursive: true })
  mkdirSync(dirname(logPath), { recursive: true })
  const log = (line: string) => {
    try {
      appendFileSync(logPath, `${line}\n`)
    } catch {
      // A full disk or a removed folder must not stop the relay.
    }
  }

  const relay = new Relay({ ...relayOptions, toExtension: (message) => process.stdout.write(frame(message)), log })

  // node:net, not Bun.listen: its sockets queue what the kernel cannot take at
  // once, and a reply carrying a web page is far larger than a socket's buffer.
  const serveCaller = (socket: Socket) => {
    socket.setEncoding('utf8')
    let buffer = ''
    socket.on('data', (chunk: string) => {
      buffer += chunk
      if (buffer.length > MAX_LINE) return void socket.destroy()
      let newline
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        void answer(socket, line)
      }
    })
    socket.on('error', () => {})
  }

  // What this host made, so it removes the socket at exit only while it is still its own.
  let ours: number | undefined
  /** Serves the socket if its path is free. A server that lost the path is left open: closing it unlinks the path, whoever's socket is there. */
  async function listen(): Promise<boolean> {
    if (!(await listenWhereFree(createServer(serveCaller), socketPath))) return false
    ours = statSync(socketPath, { throwIfNoEntry: false })?.ino
    return true
  }
  // The newest host has the socket. An older one may take the path in the moment it is free here, so it is removed again.
  do rmSync(socketPath, { force: true })
  while (!(await listen()))

  async function answer(socket: Socket, line: string) {
    let message: CallerLine
    try {
      message = JSON.parse(line)
    } catch {
      return
    }
    if (!message || typeof message.id !== 'string' || typeof message.type !== 'string') return
    const { id, ...request } = message
    let reply: object
    try {
      reply = request.type === 'status' ? await relay.status() : await relay.request(request)
    } catch (error) {
      // An app's `refuse` that threw: the request was never checked, so it is not passed on, and only its caller hears.
      log(`${new Date().toISOString()} ${request.type} error: the host threw ${nameOf(error)}`)
      reply = { error: `The host could not handle this request: ${error instanceof Error ? error.message : String(error)}` }
    }
    if (!socket.destroyed) socket.write(`${JSON.stringify({ ...reply, id })}\n`)
  }

  log(`${new Date().toISOString()} host started for ${process.argv[2] ?? 'unknown origin'}`)

  let takingBack: Promise<void> = Promise.resolve()
  const looking = setInterval(() => {
    if (existsSync(socketPath)) return
    takingBack = listen().then(
      (taken) => {
        if (taken) log(`${new Date().toISOString()} no host held the socket, so this one serves it again`)
      },
      // The socket's folder is gone, or cannot be written; the next look tries again.
      () => {},
    )
  }, LOOK_AGAIN_MS)

  const unframer = new Unframer()
  for await (const chunk of Bun.stdin.stream()) {
    for (const message of unframer.push(chunk)) relay.fromExtension(message)
  }

  // Chrome closed the port: the extension is gone, so nobody can be answered.
  // A newer host may have taken the path over already; its socket stays. So no
  // server.close(), which unlinks the path whoever's socket is there now: the
  // exit below ends the server.
  clearInterval(looking)
  await takingBack
  try {
    if (statSync(socketPath).ino === ours) rmSync(socketPath, { force: true })
  } catch {
    // Already gone.
  }
  log(`${new Date().toISOString()} host stopped`)
  process.exit(0)
}
