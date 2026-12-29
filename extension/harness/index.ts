// The real extension in a hidden Chromium, loaded from a git checkout the way
// the owner's main checkout is, for an extension's own tests to drive. It
// answers what a unit test with a stand-in `chrome` cannot: that the worker
// starts, that Chrome starts the native host and the port carries messages,
// that no tab or window opens, and that a new commit in the checkout reloads
// the worker, and that a toolbar icon follows light and dark mode, Chrome's own setting and the Mac's. Chromium runs
// headless, so no window shows. Extensions load only
// in Playwright's full Chromium (Google Chrome for Testing), a Mac app macOS
// would put in the Dock for a moment each time it starts, so it runs from a
// copy marked a background app (testing/playwright-dock.js), and no Dock icon
// shows either; extension/e2e/dock.e2e.ts holds that. Needs Playwright's
// Chromium: `bunx playwright install chromium`.

import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type BrowserContext, type CDPSession, type Worker } from 'playwright'
import { extensionId, writeHostLauncher, writeHostManifest } from '../host/install'
import { withoutDockIcon } from '../../testing/playwright-dock.js'
import { pageMessages } from './page-messages'

export type HarnessOptions = {
  /** The folder whose tracked and untracked-but-not-ignored files become the checkout's root, where manifest.json is. */
  source: string
  /** A native host for Chrome to start: its name, and the command that runs it, given the checkout's folder. */
  nativeHost?: { name: string; command: (checkout: string) => string[]; env?: Record<string, string> }
  /** More Chromium flags, such as `--host-resolver-rules` to send a site to a stand-in. */
  args?: string[]
  /** Link the source's node_modules into the checkout, for a host that runs from it. Defaults to true when there is one. */
  linkPackages?: boolean
  /** Passed to Playwright: ignore certificate errors, for a stand-in site with a self-made certificate. */
  ignoreHTTPSErrors?: boolean
  /** Where the copy of Chromium kept out of the Dock is made: app-kit's folder under ~/Library/Caches unless a test names its own. */
  chromiumCopyFolder?: string
  /**
   * Lets every page show the light or dark mode Chromium gives it, which follows Chrome's own Light, Dark or Device
   * setting (setChromeMode) as the toolbar does. Without it Playwright paints every page it watches light, whatever
   * Chrome is set to, so a test reads the same page whatever the Mac's appearance.
   */
  followChromeMode?: boolean
  /** Has Chromium take the Mac's appearance as dark (`--force-dark-mode`), for a test of a dark Mac on a light one. */
  macDark?: boolean
}

export type LoadedExtension = {
  context: BrowserContext
  /** The current service worker; replaced after each reload. */
  worker: Worker
  extensionId: string
  /** The scratch checkout the extension loads from. */
  checkout: string
  /** The scratch Chromium profile. */
  profile: string
  /** Runs git in the checkout, and returns its output, trimmed. */
  git: (...args: string[]) => string
  /** Commits every change in the checkout, and returns the new commit. */
  commit: (message: string) => string
  /**
   * Brings the worker's named alarm forward to `inMs` from now (half a second unless given), keeping its period. It sets
   * it from an extension page that it opens and closes, not through the worker, so it works the same with the worker
   * stopped, and a stopped worker starts when the alarm comes due.
   */
  fireAlarm: (name: string, inMs?: number) => Promise<void>
  /**
   * Stops the extension's service worker as Chrome does when it is idle, through the DevTools protocol, and resolves
   * once Chrome reports it stopped. Chrome starts it again for its next event, such as an alarm set before the stop.
   */
  stopWorker: () => Promise<void>
  /** Resolves once Chrome has started a new worker, which it then holds in `worker`. Call it before whatever reloads the worker, and await it after. */
  nextWorker: (timeoutMs?: number) => Promise<Worker>
  /**
   * Sets the light or dark mode the extension's hidden pages (chrome.offscreen) see, through the DevTools protocol, and
   * resolves once Chromium has taken it; a page made later, as after a reload, sees the Mac's own until it is set again.
   * It stands in for a change of the Mac's appearance as the hidden page sees it, and reaches no other page.
   * Waits up to ten seconds for a worker that has just started to open its hidden page, then rejects when there is none.
   */
  setColorScheme: (scheme: 'light' | 'dark') => Promise<void>
  /**
   * Sets Chrome's own Mode (Settings, Appearance) to Light, Dark or Device, as the person would, from its settings page,
   * opened and closed for it. Pages Chrome draws follow it, and show it to a test started with followChromeMode.
   */
  setChromeMode: (mode: 'light' | 'dark' | 'device') => Promise<void>
  /** The tabs open now, not counting the ones the harness opened and closed. */
  pages: () => number
  close: () => Promise<void>
}

const CHROME_MODES = { light: '1', dark: '2', device: '0' } as const

/** Reads until `done` holds or `ms` pass, and returns the last value read. */
export async function until<T>(read: () => T | Promise<T>, done: (value: T) => boolean, ms = 20_000): Promise<T> {
  const deadline = Date.now() + ms
  let value = await read()
  while (!done(value) && Date.now() < deadline) {
    await Bun.sleep(200)
    value = await read()
  }
  return value
}

/** Copies `source` into a fresh git checkout, loads it in a hidden Chromium, and waits for its worker. */
export async function launchExtension(options: HarnessOptions): Promise<LoadedExtension> {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'app-kit-extension-')))
  const checkout = join(scratch, 'checkout')
  const profile = join(scratch, 'profile')
  mkdirSync(checkout)

  // Git names the repository a hook runs for in GIT_DIR, GIT_INDEX_FILE and the like, which would win over the folder
  // these run in, so a test started from a hook would commit there. Git lists them itself.
  const env = { ...process.env }
  for (const name of execFileSync('git', ['rev-parse', '--local-env-vars'], { encoding: 'utf8' }).split('\n')) delete env[name]
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=harness', '-c', 'user.email=harness@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: checkout, encoding: 'utf8', env }).trim()

  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: options.source, encoding: 'utf8', env }).split('\n').filter(Boolean)
  for (const file of files) {
    const from = join(options.source, file)
    // A tracked file deleted in the working tree is not in the checkout either.
    if (!existsSync(from)) continue
    mkdirSync(join(checkout, file, '..'), { recursive: true })
    cpSync(from, join(checkout, file))
  }
  git('init', '--quiet', '--initial-branch=main')
  git('add', '-A')
  git('commit', '--quiet', '-m', 'first')

  const manifest = JSON.parse(readFileSync(join(checkout, 'manifest.json'), 'utf8'))
  if (!manifest.key) throw new Error('The manifest has no key, so the extension has no fixed ID for a native host to name')
  const id = extensionId(manifest.key)

  if (options.nativeHost) {
    const { name, command, env = {} } = options.nativeHost
    const host = writeHostLauncher(join(scratch, 'host'), command(checkout), { env })
    // Chrome finds a native host through the profile's own NativeMessagingHosts folder too.
    writeHostManifest(join(profile, 'NativeMessagingHosts'), { name, description: 'harness', path: host, extensionId: id })
  }
  const packages = join(options.source, 'node_modules')
  if ((options.linkPackages ?? true) && existsSync(packages)) symlinkSync(packages, join(checkout, 'node_modules'))

  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    ...withoutDockIcon(chromium, options.chromiumCopyFolder),
    headless: true,
    ignoreHTTPSErrors: options.ignoreHTTPSErrors ?? false,
    ...(options.followChromeMode ? { colorScheme: null } : {}),
    args: [`--disable-extensions-except=${checkout}`, `--load-extension=${checkout}`, ...(options.macDark ? ['--force-dark-mode'] : []), ...(options.args ?? [])],
  })
  let worker = context.serviceWorkers().find((w) => w.url().startsWith(`chrome-extension://${id}/`)) ?? (await context.waitForEvent('serviceworker', { timeout: 30_000 }))
  // Chrome brings an unpacked install back from a reload only in Developer mode, which Load unpacked needs anyway.
  const extensions = await context.newPage()
  await extensions.goto('chrome://extensions')
  await extensions.evaluate(() => (globalThis as any).chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }))
  await extensions.close()

  // One DevTools session for the browser, kept open: a page's emulated mode lasts only while the session attached to it does.
  let browserSession: CDPSession | null = null
  const attached = new Map<string, string>()
  let messages: ReturnType<typeof pageMessages> | null = null

  const loaded: LoadedExtension = {
    context,
    get worker() {
      return worker
    },
    extensionId: id,
    checkout,
    profile,
    git,
    commit(message) {
      git('add', '-A')
      git('commit', '--quiet', '-m', message)
      return git('rev-parse', 'HEAD')
    },
    async fireAlarm(name, inMs = 500) {
      // From one of the extension's own pages, never through the worker: Playwright holds code meant for a stopped
      // worker until something else starts it, so an alarm set that way after stopWorker() waited for the next one due.
      const page = await context.newPage()
      try {
        await page.goto(`chrome-extension://${id}/manifest.json`)
        await page.evaluate(
          async ({ alarm, inMs }) => {
            const chrome = (globalThis as any).chrome
            const existing = await chrome.alarms.get(alarm)
            await chrome.alarms.create(alarm, { when: Date.now() + inMs, periodInMinutes: existing?.periodInMinutes })
          },
          { alarm: name, inMs },
        )
      } finally {
        await page.close()
      }
    },
    async stopWorker() {
      const page = await context.newPage()
      try {
        const session = await context.newCDPSession(page)
        type Version = { versionId: string; scriptURL: string; runningStatus: string }
        const versions = new Map<string, Version>()
        let changed = () => {}
        session.on('ServiceWorker.workerVersionUpdated', ({ versions: updated }: { versions: Version[] }) => {
          for (const version of updated) versions.set(version.versionId, version)
          changed()
        })
        const waitFor = (found: () => Version | undefined) =>
          new Promise<Version>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(`Chrome never reported the extension's worker as wanted; it reported ${JSON.stringify([...versions.values()])}`)), 15_000)
            const check = () => {
              const version = found()
              if (!version) return
              clearTimeout(timer)
              resolve(version)
            }
            changed = check
            check()
          })
        const ours = (status: string) => () => [...versions.values()].find((version) => version.scriptURL.startsWith(`chrome-extension://${id}/`) && version.runningStatus === status)
        await session.send('ServiceWorker.enable')
        const running = await waitFor(ours('running'))
        await session.send('ServiceWorker.stopWorker', { versionId: running.versionId })
        await waitFor(() => (versions.get(running.versionId)?.runningStatus === 'stopped' ? versions.get(running.versionId) : undefined))
        await session.detach()
      } finally {
        await page.close()
      }
    },
    async nextWorker(timeoutMs = 30_000) {
      worker = await context.waitForEvent('serviceworker', { timeout: timeoutMs })
      return worker
    },
    async setColorScheme(scheme) {
      if (!browserSession) {
        const browser = context.browser()
        if (!browser) throw new Error('Playwright gave no browser for the context, so the hidden page cannot be reached')
        browserSession = await browser.newBrowserCDPSession()
        messages = pageMessages(browserSession)
      }
      // Chromium lists an offscreen document as a background page. A worker that has just started may not have opened it yet.
      const session = browserSession
      const targets = async () => (await session.send('Target.getTargets')).targetInfos
      const isHidden = (target: { type: string; url: string }) => target.type === 'background_page' && target.url.startsWith(`chrome-extension://${id}/`)
      const listed = await until(targets, (found) => found.some(isHidden), 10_000)
      const hidden = listed.filter(isHidden)
      if (!hidden.length) throw new Error(`The extension keeps no hidden page; Chromium lists ${listed.map((target) => `${target.type} ${target.url}`).join(', ')}`)
      for (const target of hidden) {
        let sessionId = attached.get(target.targetId)
        if (!sessionId) {
          sessionId = (await browserSession.send('Target.attachToTarget', { targetId: target.targetId, flatten: false })).sessionId
          attached.set(target.targetId, sessionId)
        }
        await messages!.send(sessionId, 'Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] })
      }
    },
    async setChromeMode(mode) {
      const page = await context.newPage()
      try {
        await page.goto('chrome://settings/appearance')
        // The Mode menu's values in Chromium 156's settings page: Light 1, Dark 2, Device 0.
        await page.locator('#colorSchemeModeSelect').selectOption(CHROME_MODES[mode])
        const dark = () => page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)
        // Without followChromeMode Playwright paints the settings page light too, so there is nothing to wait for.
        if (mode !== 'device' && options.followChromeMode) {
          const taken = await until(dark, (value) => value === (mode === 'dark'), 10_000)
          if (taken !== (mode === 'dark')) throw new Error(`Chrome's settings page still shows ${taken ? 'dark' : 'light'} after Mode was set to ${mode}`)
        }
      } finally {
        await page.close()
      }
    },
    pages: () => context.pages().length,
    async close() {
      await browserSession?.detach().catch(() => {})
      await context.close()
      rmSync(scratch, { recursive: true, force: true })
    },
  }
  return loaded
}
