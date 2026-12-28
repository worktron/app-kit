// Google Chrome with a profile of its own, which the owner signs in to by hand once and a command then drives through
// Playwright, for pages only a signed-in Google account reaches: the Chrome Web Store's developer dashboard, and an app's
// Google verification and demo videos. Sign-in is the one time a window opens in front: it starts the profile with no
// debugging or automation switch at all, so Google's sign-in sees an ordinary browser. A run starts the same profile
// with a debugging port, either headless (no window, nothing on the screen) or with one window at a place the caller
// names, such as the hidden display app-kit's window recording makes, and connects Playwright to it.
//
// Playwright's own launch is not used: it always adds --use-mock-keychain, which encrypts cookies with a fixed key
// instead of the Mac's Keychain, so the profile the owner signed in to would read as signed out. Google Chrome, not
// Chrome for Testing: Chrome for Testing hung at Google's passkey step, which needs the real Chrome's access to the
// Mac's passkeys.
//
// A run with a window shows Google Chrome's icon in the Dock while it lasts. A copy of Chrome marked a background app
// (LSUIElement), which keeps Playwright's WebKit out of the Dock, does not work for Chrome: Chrome takes a background
// app for one of its own helpers and cannot find its resources (tried with Chrome 156 on 2026-11-08). So a command that
// opens a window is one the owner approves first.

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readlinkSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import type { Browser, Page } from 'playwright'
import { alive, lock, stateFolder } from '../tauri/state'

/** Google Chrome's program, inside the app macOS installs. */
export const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

/** Writes one line of what a run decided, to the log of the command that drives Chrome. */
export type Log = (line: string) => void

/**
 * The user agent an ordinary Chrome of this version sends. Headless Chrome names itself HeadlessChrome, which a page
 * can refuse, so a run sends this one, in the reduced form Chrome sends today, its version's first number alone.
 */
export function ordinaryUserAgent(version: string): string {
  const major = /(\d+)\./.exec(version)?.[1] ?? '0'
  return `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`
}

/**
 * The pid of a Chrome that has the profile open, from the SingletonLock link Chrome keeps in it (`<host>-<pid>`), or
 * undefined when none does.
 */
export function chromeHolding(profile: string): number | undefined {
  try {
    const pid = Number(readlinkSync(join(profile, 'SingletonLock')).split('-').pop())
    return pid && alive(pid) ? pid : undefined
  } catch {
    return undefined
  }
}

/**
 * Runs `work` holding the lock of the profile in `folder` (its `profile` folder), so one run at a time uses it. A
 * second run fails at once, naming the process that holds it, as does a run while a Chrome has the profile open (a
 * sign-in window left open). `name` says whose profile it is in those messages.
 */
export async function withProfile<T>(folder: string, name: string, work: (profile: string) => Promise<T>): Promise<T> {
  const file = join(folder, 'profile.lock')
  if (!lock(file)) throw new Error(`Another run holds the ${name} profile, ${file} (process ${readPid(file)}); wait for it to end.`)
  try {
    const profile = join(folder, 'profile')
    const holder = chromeHolding(profile)
    if (holder) throw new Error(`A Chrome (process ${holder}) has the ${name} profile open; quit that Chrome window first.`)
    return await work(profile)
  } finally {
    if (readPid(file) === process.pid && existsSync(file)) unlinkSync(file)
  }
}

function readPid(file: string): number | undefined {
  try {
    return Number(readFileSync(file, 'utf8')) || undefined
  } catch {
    return undefined
  }
}

/**
 * Opens the profile's Chrome at `address`, in front, with no debugging or automation switch, and waits for the owner
 * to sign in and quit it. Nothing is connected to it, and nothing is typed into it.
 */
export async function signIn(profile: string, address: string, log: Log): Promise<void> {
  log(`sign-in: opening ${address} in a plain Chrome for the owner`)
  // open(1) starts a new instance in front, which a program started straight from here is not. It is waited on without
  // blocking, so a server of the caller's, such as the demo grant's redirect, answers while Chrome is open.
  const opened = spawn('open', ['-n', '-W', '-a', 'Google Chrome', '--args', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', address], { stdio: 'inherit' })
  const status = await new Promise<number | null>((resolve, reject) => {
    opened.on('error', reject)
    opened.on('close', resolve)
  })
  if (status !== 0) throw new Error(`open could not start Google Chrome (exit ${status}).`)
  log('sign-in: the owner quit Chrome')
}

/**
 * The profile inside the folder that Chrome last used, from its Local State. Signing in to a work account that its
 * organization manages makes Chrome put that account in a profile of its own ("Profile 1"), so the folder's first
 * profile is not always the signed-in one, and a run opens the one the owner was last in.
 */
export function lastUsedProfile(profile: string): string {
  try {
    const state = JSON.parse(readFileSync(join(profile, 'Local State'), 'utf8')) as { profile?: { last_used?: string } }
    return state.profile?.last_used || 'Default'
  } catch {
    return 'Default'
  }
}

/**
 * The folder of the Chrome profile signed in to the Google account `address`, such as a demo account an app's videos
 * are recorded in, in app-kit's state folder. Its place is the one `app-kit google demo-grant` has signed in since
 * v0.54.0, so a profile signed in then is kept.
 */
export function signedInProfileFolder(address: string, env: Record<string, string | undefined> = process.env): string {
  return join(stateFolder('demo-chrome', env), address.toLowerCase())
}

/** The file in a profile's folder naming the sites the profile must stay signed in to, one domain a line. */
const STAYS_SIGNED_IN = 'stays-signed-in'

/**
 * Records that the profile in `folder` must stay signed in to `domains`, as `app-kit google demo-grant` records
 * google.com before the owner signs the demo profile in. Written under another name and renamed into place.
 */
export function keepSignedIn(folder: string, domains: string[]): void {
  mkdirSync(folder, { recursive: true })
  const file = join(folder, STAYS_SIGNED_IN)
  const known = new Set([...staysSignedIn(folder), ...domains.map((domain) => domain.trim().toLowerCase()).filter(Boolean)])
  writeFileSync(`${file}.new`, `${[...known].join('\n')}\n`)
  renameSync(`${file}.new`, file)
}

/**
 * The sites the profile in `folder` must stay signed in to, none when nothing recorded any; a list that cannot be
 * read throws. An entry covers its
 * subdomains (google.com covers accounts.google.com, where Google keeps its sign-in), and clearing every site's
 * cookies signs out of all of them, so a caller that clears a profile's cookies refuses any clearing that reaches one.
 */
export function staysSignedIn(folder: string): string[] {
  const file = join(folder, STAYS_SIGNED_IN)
  // Only a file nobody wrote means no sites: one that cannot be read throws, rather than read as nothing to protect.
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8').split('\n').map((line) => line.trim()).filter(Boolean)
}

/**
 * Whether this command says it runs inside a sandbox where Chrome cannot start its own, as metamax's threads do, by the
 * variable Puppeteer reads for the same thing.
 */
export function insideSandbox(env: Record<string, string | undefined> = process.env): boolean {
  return env.PUPPETEER_DANGEROUS_NO_SANDBOX === 'true'
}

/** Where a run's one window goes and its size, in the screen's points, measured from the top left of the main display. */
export type WindowPlace = { left: number; top: number; width: number; height: number }

/**
 * Chrome's arguments for a run of `profile` at its inside profile `inside`, with DevTools on `port`. Headless with no
 * `window`; with one, an ordinary Chrome that opens no window of its own, so the run makes its one window where it
 * wants it, and that keeps drawing when nothing on the screen shows it. With `insideSandbox`, a headless Chrome starts
 * without its own sandbox, which macOS refuses inside another one, so Chrome would crash as its first page opens (seen
 * 2026-12-28). A run with a window, the owner's, always keeps Chrome's sandbox.
 */
export function driveArguments(options: { profile: string; inside: string; port: number; userAgent: string; window?: WindowPlace; insideSandbox?: boolean }): string[] {
  const common = [
    `--user-data-dir=${options.profile}`,
    `--profile-directory=${options.inside}`,
    `--remote-debugging-port=${options.port}`,
    '--remote-debugging-address=127.0.0.1',
    `--user-agent=${options.userAgent}`,
    '--no-first-run',
    '--no-default-browser-check',
  ]
  if (!options.window) return ['--headless=new', ...common, '--window-size=1280,2000', ...(options.insideSandbox ? ['--no-sandbox'] : [])]
  return [
    ...common,
    // Chrome opens a window of its own at start, in front, taking focus; with none, the run's window is made through
    // DevTools in the background, which leaves focus where it was (tried on 2026-11-08).
    '--no-startup-window',
    '--hide-crash-restore-bubble',
    // A window Chrome thinks is covered or idle stops drawing and slows its timers, which a recording would show.
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
  ]
}

/** A port on this Mac that nothing listens on now. */
async function freePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const server = createServer()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => (address && typeof address === 'object' ? resolve(address.port) : reject(new Error('no port'))))
    })
  })
}

/** Waits until Chrome's DevTools endpoint on `port` answers, or `limit` milliseconds pass for a Chrome that never started. */
async function devtoolsAnswers(port: number, limit = 30_000): Promise<void> {
  const until = Date.now() + limit
  for (;;) {
    try {
      const answer = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(2000) })
      if (answer.ok) return
    } catch {
      // not listening yet
    }
    if (Date.now() > until) throw new Error(`Chrome's DevTools on port ${port} never answered; is Google Chrome installed?`)
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
}

/**
 * The guard's script: it waits for its standard input to end, which happens when the caller that holds the other end
 * goes, however it goes, killed outright included. Then it asks the program `$1` to quit, and kills it 5 seconds later
 * if it has not, each only while that number's command line still holds `--user-data-dir=$2`, so a number macOS has
 * since given another program is never signaled.
 */
const GUARD = `
while read -r _; do :; done
holds() { case " $(ps -ww -o command= -p "$1" 2>/dev/null) " in *" --user-data-dir=$2 "*) return 0;; esac; return 1; }
holds "$1" "$2" || exit 0
kill -TERM "$1" 2>/dev/null
tries=0
while [ $tries -lt 20 ]; do
  sleep 0.25
  holds "$1" "$2" || exit 0
  tries=$((tries + 1))
done
kill -KILL "$1" 2>/dev/null
exit 0
`

/** A guard started by `quitWithCaller`: its own pid, and `stop`, which ends it and returns once it has gone. */
export type Guard = { pid: number; stop: () => Promise<void> }

/**
 * Starts a guard that quits the program `pid`, a Chrome started on `profile`, when the caller ends without closing it:
 * killed outright, or stopped by a signal before it set up its own stop handling. macOS has no signal to a child when
 * its parent dies, so a Chrome started as a plain child would otherwise run on forever, and while it runs macOS sends
 * every AppleScript message to "Google Chrome" to it instead of the owner's own Chrome. The guard is a small shell
 * holding a pipe from the caller, which the system closes when the caller goes. It runs in a process group of its own,
 * so a Ctrl-C to the caller's group leaves it to see the pipe close, and it holds no reference on the caller's event
 * loop, so a caller that ends on its own still exits. Called right after Chrome starts, with nothing waited on between.
 */
export function quitWithCaller(pid: number, profile: string): Guard {
  const guard = spawn('/bin/sh', ['-c', GUARD, 'app-kit-chrome-guard', String(pid), profile], { detached: true, stdio: ['pipe', 'ignore', 'ignore'] })
  // A write is never made; this keeps an EPIPE after the guard ended from reaching the caller as an error.
  guard.stdin?.on('error', () => {})
  guard.on('error', () => {})
  // A child's standard input has no unref of its own here: unref on the child is what lets the caller exit.
  guard.unref()
  // 'close' as well as 'exit': a guard that never started gives 'error' and 'close' with no 'exit'.
  const ended = new Promise<void>((resolve) => {
    guard.on('exit', () => resolve())
    guard.on('close', () => resolve())
  })
  const stop = async () => {
    if (!guard.pid || guard.exitCode !== null || guard.signalCode !== null) return
    // Held again while it is ended, so a caller awaiting this keeps running until the guard has gone.
    guard.ref()
    guard.kill('SIGKILL')
    await ended
  }
  return { pid: guard.pid ?? 0, stop }
}

/** A running Chrome of the profile, connected. `page` is the run's window's page when it has one; `pid` is Chrome's. */
export type Driven = { browser: Browser; page?: Page; pid: number; close: () => Promise<void> }

/**
 * Starts the profile's Chrome with a debugging port on this Mac only and connects Playwright to it: headless, so it
 * opens nothing on the owner's screen, or with one window at `window`. Either way it is Chrome's own program with the
 * same profile and the Mac's Keychain, so the owner's sign-in holds. The port is a fixed number picked free, since port
 * 0 and Chrome's pipe connection, which would need no port, both turn on Chrome's automation flag, which Google's pages
 * can see. The port takes no password, so another program on this Mac could reach it while a run lasts; it is open only
 * that long, and `close` quits that Chrome, which closes it.
 */
export async function drive(profile: string, log: Log, window?: WindowPlace): Promise<Driven> {
  const port = await freePort()
  const inside = lastUsedProfile(profile)
  const version = spawnSync(CHROME, ['--version'], { encoding: 'utf8' })
  if (version.status !== 0) throw new Error(`Google Chrome is not at ${CHROME}; install it from google.com/chrome.`)
  const sandboxed = insideSandbox()
  const how = window ? `with one window at ${window.left},${window.top} sized ${window.width} by ${window.height}` : sandboxed ? 'headless, without its own sandbox since this command runs inside one,' : 'headless'
  log(`drive: starting Chrome ${how} at its profile "${inside}" with DevTools on 127.0.0.1:${port}`)
  const chrome = spawn(CHROME, driveArguments({ profile, inside, port, userAgent: ordinaryUserAgent(version.stdout), window, insideSandbox: sandboxed }), { stdio: 'ignore' })
  // Started at once, with nothing waited on between, so a caller killed while Chrome is still starting takes it too.
  let guard: Guard | undefined
  try {
    guard = chrome.pid ? quitWithCaller(chrome.pid, profile) : undefined
  } catch {
    // Told below, with Chrome quit.
  }
  // Once Chrome has gone there is nothing left to guard, and the guard goes too.
  const exited = new Promise<void>((resolve) => chrome.on('close', () => void (guard?.stop() ?? Promise.resolve()).then(resolve)))
  if (chrome.pid && !guard?.pid) {
    // A Chrome with no guard would outlive a caller killed outright, so the run does not go on with it.
    chrome.kill('SIGKILL')
    await exited
    throw new Error('The guard that quits Chrome with its caller could not start (/bin/sh), so Chrome was quit.')
  }
  let browser: Browser
  let page: Page | undefined
  try {
    await devtoolsAnswers(port)
    const { chromium } = await import('playwright')
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
    if (window) page = await openWindow(browser, window)
  } catch (error) {
    // The Chrome this run started would otherwise hold the profile and refuse every later run.
    if (chrome.exitCode === null && chrome.signalCode === null) chrome.kill('SIGKILL')
    await exited
    log(`drive: Chrome never connected, so it was quit: ${error instanceof Error ? error.message : String(error)}`)
    throw error
  }
  // Returns once Chrome's process has ended, so its window is gone before a caller removes the display it was on:
  // macOS moves a window still on a display that goes onto the owner's screen.
  const close = async () => {
    if (chrome.exitCode === null && chrome.signalCode === null) {
      try {
        const session = await browser.newBrowserCDPSession()
        await session.send('Browser.close')
      } catch {
        // already going
      }
      const quit = await Promise.race([exited.then(() => true), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 5000))])
      if (!quit) {
        log('drive: Chrome did not quit within 5 seconds of being asked, so it was killed')
        chrome.kill('SIGKILL')
      }
    }
    await exited
    log('drive: Chrome closed')
  }
  return { browser, page, pid: chrome.pid ?? 0, close }
}

/**
 * Whether Chrome put its window where it was asked, its top within the height of a title bar and its left within two
 * points: macOS moves a window it judges off every screen onto the main one, which is the owner's.
 */
export function windowWhereAsked(bounds: { left?: number; top?: number }, window: WindowPlace): boolean {
  return Math.abs((bounds.left ?? Number.NaN) - window.left) <= 2 && Math.abs((bounds.top ?? Number.NaN) - window.top) <= 40
}

/**
 * Makes the run's one window at `window`, in the background, and gives its page. A window Chrome put anywhere else is
 * closed at once, with Chrome, and the run stops, so it never stays on the owner's screen.
 */
async function openWindow(browser: Browser, window: WindowPlace): Promise<Page> {
  const context = browser.contexts()[0]
  if (!context) throw new Error('Chrome has no default context to open a window in.')
  const opened = context.waitForEvent('page', { timeout: 15_000 })
  // Chrome is quit when the window is refused, which ends this wait too; that is not a second failure.
  opened.catch(() => {})
  const session = await browser.newBrowserCDPSession()
  const { targetId } = await session.send('Target.createTarget', { url: 'about:blank', newWindow: true, background: true, ...window })
  const { bounds } = await session.send('Browser.getWindowForTarget', { targetId })
  if (!windowWhereAsked(bounds, window)) {
    throw new Error(`Chrome put its window at ${bounds.left},${bounds.top} instead of ${window.left},${window.top}, so it was closed and nothing was recorded.`)
  }
  return await opened
}
