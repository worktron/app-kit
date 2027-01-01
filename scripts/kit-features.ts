// The kit's features an app should have once it takes the piece they belong to, for the apps report
// (.claude/skills/apps-round): each says which apps it is for and what in their landed code shows it, so an app that
// took a version but never turned an option on is found, as Argon was with one-tap iPhone sign-in, and so is an app that
// wrote its own copy of a kit piece, named with where its copy is, as Checkpoint's "how long ago" was. A change that adds a
// piece or option apps should have adds its entry here (AGENTS.md). test/kit-features.test.ts holds every entry to the
// kit's own names, so a rename fails the kit's tests rather than finding every app lacking or none.
//
// It reads what landed (the ref scripts/apps.ts reads) and Apple's copy of a site's association file; it changes nothing.

import { posix } from 'node:path'
import { ENCRYPTION_KEY, MAC_RELEASE_KEY, SCENE_KEY, shellsOf, sidewaysLacks, TESTFLIGHT_KEY, WINDOWS_RELEASE_KEY, type Shell } from '../tauri/updates-set-up/needs.ts'

/** An app's files as they landed at one ref. */
export type Landed = {
  /** Every tracked path. */
  tracked: string[]
  /** One file's text, or '' when it is not there. */
  show: (file: string) => string
  /** The paths whose text matches a POSIX extended regular expression (no backslash-s: write [[:space:]]), among those `pathspecs` name. */
  grep: (pattern: string, pathspecs: string[]) => string[]
}

/** What Apple's servers answer for a site's association file: its status and body, or why there is no answer. */
export type AppleLookup = (host: string) => Promise<{ status: number; body: string } | { failed: string }>

/** `{ lacks }` is lacking with where, as an entry that finds the app's own copy of a kit piece says. */
export type Verdict = 'has' | 'lacks' | { lacks: string } | { unknown: string }

export type Feature = {
  /** What the app has, in the words the report's page and an upgrade brief show. */
  feature: string
  /** The README heading that says how. */
  readme: string
  /** Import names and words of the kit's the entry looks for, each held to the kit's own code by its test. */
  names: string[]
  appliesTo: (app: Landed) => boolean
  present: (app: Landed, apple: AppleLookup) => Promise<Verdict>
}

/** Code an app ships, leaving out its tests, its dependencies and dot-folders (plans, tool settings). */
export const SHIPPED = [
  ...['ts', 'tsx', 'js', 'jsx', 'mjs'].map((ext) => `:(glob)**/*.${ext}`),
  ':(exclude,glob)**/node_modules/**',
  ':(exclude,glob)**/.*/**',
  ':(exclude,glob)**/*.test.*',
  ':(exclude,glob)**/*.spec.*',
  ':(exclude,glob)**/test/**',
  ':(exclude,glob)**/tests/**',
  ':(exclude,glob)**/e2e/**',
]

const ONE_TAP: Feature = {
  feature: 'one-tap iPhone sign-in configured',
  readme: 'Sign-in with one tap',
  names: ['app-kit/tauri/iphone-sign-in', 'handBackOverHttps'],
  appliesTo: (app) => app.grep('app-kit/tauri/iphone-sign-in', SHIPPED).length > 0,
  // The page asks for it, the iPhone build's entitlement names a site, and Apple's copy of that site's file names the
  // app built beside that entitlement. Whether a given phone has fetched the file no search can see, which is why this
  // says configured: the README's "Sign-in with one tap" says when iOS still falls back to the click.
  present: async (app, apple) => {
    if (!app.grep('handBackOverHttps[[:space:]]*:[[:space:]]*true', SHIPPED).length) return 'lacks'
    const builds = app.tracked
      .filter((path) => path.endsWith('.entitlements') && path.includes('/gen/apple/'))
      .flatMap((path) => {
        // A site with ?mode=developer is skipped: the README's step 4 says the build names it without, since iOS reads
        // the site's file from Apple's servers only for a site named plainly.
        const host = app.show(path).match(/webcredentials:([a-z0-9.-]+)(?![a-z0-9.?-])/i)?.[1]
        const conf = `${path.slice(0, path.indexOf('/gen/apple/'))}/tauri.conf.json`
        const identifier = (() => {
          try {
            return (JSON.parse(app.show(conf)) as { identifier?: string }).identifier
          } catch {
            return undefined
          }
        })()
        return host && identifier ? [{ host, identifier }] : []
      })
    if (!builds.length) return 'lacks'
    // Every build is asked, so one site Apple did not answer for never hides another that names the app.
    let unread: string | undefined
    for (const { host, identifier } of builds) {
      const answer = await apple(host)
      if ('failed' in answer) {
        unread ??= `Apple's copy of ${host}'s association file could not be read: ${answer.failed}`
        continue
      }
      if (answer.status === 404) continue
      if (answer.status !== 200) {
        unread ??= `Apple answered ${answer.status} for ${host}'s association file`
        continue
      }
      // A file with no webcredentials apps is a site set up for something else, which is a gap; a body that is not
      // JSON, or an apps entry that is there and not a list (null included), is an answer this cannot read.
      const apps = (() => {
        try {
          const credentials = (JSON.parse(answer.body) as { webcredentials?: { apps?: unknown } }).webcredentials
          return { read: credentials && 'apps' in credentials ? credentials.apps : [] }
        } catch {
          return { read: undefined }
        }
      })().read
      if (!Array.isArray(apps)) {
        unread ??= `Apple's copy of ${host}'s association file could not be read as a list of webcredentials apps`
        continue
      }
      if (apps.some((entry) => typeof entry === 'string' && entry.endsWith(`.${identifier}`))) return 'has'
    }
    if (unread) return { unknown: unread }
    return 'lacks'
  },
}

/** Whether code the app ships matches the pattern. */
const ships = (app: Landed, pattern: string, also: string[] = []) => app.grep(pattern, [...SHIPPED, ...also]).length > 0
const has = (yes: boolean): Verdict => (yes ? 'has' : 'lacks')
const importing = (name: string) => `from[[:space:]]*['"]${name}['"]`

// The kit's sign-in check for a server, or Clerk's own pieces used on it by hand. An app whose server sets up Clerk and
// decides for itself whether sign-in is on, as Getter's and Sightline's DEV_BYPASS_AUTH switch does, can come up open
// on Railway when a setting is missing; the kit's check refuses to start there.
const HOSTED_SIGN_IN: Feature = {
  feature: 'hosted sign-in decided by the kit',
  readme: 'Sign-in when hosted',
  names: ['app-kit/authentication/clerk/server', 'app-kit/authentication/server-sign-in', 'clerkServerSignIn', 'serverSignIn'],
  appliesTo: (app) =>
    ships(app, importing('(@clerk/(hono|backend|express|fastify)(/[a-z]+)?|@hono/clerk-auth|app-kit/authentication/clerk/server)')),
  present: async (app) => has(ships(app, '(clerkServerSignIn|serverSignIn)\\(')),
}

// The tracked Railway settings an app deploys with: Railway's settings file, .railway/railway.ts, which Railway's command
// line applies to the project (a deploy never reads it), railway.json or railway.toml, which Railway reads on each deploy
// only until 2026-12-01, or a script of its own that sets them through Railway's API, as Sightline's
// scripts/railway-settings.ts does.
const SETTINGS_FILE = /(^|\/)\.railway\/railway\.ts$/
const OLD_FILE = /(^|\/)railway\.(json|toml)$/
const onRailway = (app: Landed) =>
  app.tracked.some((path) => SETTINGS_FILE.test(path) || OLD_FILE.test(path) || /(^|\/)scripts\/[^/]*railway[^/]*$/i.test(path))

// The kit's clean stop runs only when Railway waits for it, and Railway kills the server at once unless the draining
// time is set; a 0 is the same as none. Railway's settings file has no draining option, so it is the service's
// RAILWAY_DEPLOYMENT_DRAINING_SECONDS variable, set in that file's env, by a settings script, or in Railway itself,
// which only the app's own words say, as Urge Surfer's server.ts and README do. railway.json's drainingSeconds is not
// counted: Railway stops reading the file on 2026-12-01. The settings file is searched on its own, since SHIPPED leaves
// out dot-folders and git applies an exclusion after every path it is given.
const DRAINING_VARIABLE = 'RAILWAY_DEPLOYMENT_DRAINING_SECONDS[\'"]?[[:space:]]*[:=][[:space:]]*[\'"]?[1-9]'
const DRAINING: Feature = {
  feature: "Railway's draining time set for the kit's clean stop",
  readme: 'Starting the server',
  names: ['app-kit/server/start', 'listen', 'RAILWAY_DEPLOYMENT_DRAINING_SECONDS'],
  appliesTo: (app) => {
    const callers = new Set(app.grep('(^|[^.[:alnum:]_])listen\\(', SHIPPED))
    return onRailway(app) && app.grep(importing('app-kit/server/start'), SHIPPED).some((path) => callers.has(path))
  },
  present: async (app) =>
    has(ships(app, DRAINING_VARIABLE, [':(glob)*.md']) || app.grep(DRAINING_VARIABLE, [':(glob)**/.railway/railway.ts']).length > 0),
}

// An app deploying from railway.json or railway.toml loses those settings when Railway stops reading them on
// 2026-12-01: its start and pre-deploy commands, its health check. It has moved them once Railway's settings file is
// tracked and no old file is; whether the file was applied to Railway no search can see, which the README's steps say.
const RAILWAY_SETTINGS: Feature = {
  feature: "Railway's settings in .railway/railway.ts",
  readme: "Railway's settings",
  names: ['defineRailway'],
  appliesTo: (app) => app.tracked.some((path) => SETTINGS_FILE.test(path) || OLD_FILE.test(path)),
  present: async (app) => has(app.tracked.some((path) => SETTINGS_FILE.test(path)) && !app.tracked.some((path) => OLD_FILE.test(path))),
}

// A server built on Hono: its app made with appServer has the request log, the refusal of writes other websites send,
// the health route and errors as JSON, where one made with new Hono() for itself has what it wrote. A router an app
// mounts on its appServer is a new Hono() too, which is why the check is for appServer anywhere, not for no new Hono().
const APP_SERVER: Feature = {
  feature: "server started with the kit's appServer",
  readme: 'Starting the server',
  names: ['app-kit/server/start', 'appServer'],
  appliesTo: (app) => ships(app, 'new Hono[<(]'),
  present: async (app) => has(ships(app, 'appServer\\(')),
}

const BUILD_MANIFEST: Feature = {
  feature: "Vite's build manifest for serveBuiltPage",
  readme: 'A page open across a deploy',
  names: ['app-kit/web/server', 'serveBuiltPage'],
  appliesTo: (app) => ships(app, 'serveBuiltPage\\('),
  present: async (app) =>
    has(app.tracked.some((path) => /(^|\/)vite\.config\.[cm]?[jt]s$/.test(path) && /manifest\s*:\s*true/.test(app.show(path)))),
}

// The start-up file keeps each test process's temporary files out of the system folder. A preload of the app's own,
// as Friends and Family, Neighbors and Metamax have, is a copy of it written before the kit had one.
const TEST_START_UP: Feature = {
  feature: "the kit's test start-up file",
  readme: 'The test start-up file',
  names: ['app-kit/testing/start-up'],
  appliesTo: (app) => app.grep(importing('bun:test'), [':(glob)**/*', ':(exclude,glob)**/node_modules/**']).length > 0,
  present: async (app) =>
    has(app.tracked.some((path) => /(^|\/)bunfig\.toml$/.test(path) && app.show(path).includes('app-kit/testing/start-up'))),
}

// A loop that waits for the clock hangs a run past every limit. The start-up file refuses one in a unit test by itself; the
// browser tests' settings and the lint's are the app's own to turn on, each one line.
/** Code without its comments, so a setting commented out counts for nothing. A glob, `**\/*.e2e.ts`, starts none. */
const uncommented = (text: string) => text.replace(/(^|[\s,;{([])\/\*[\s\S]*?\*\//g, '$1').replace(/(^|\s)\/\/[^\n]*/g, '$1')
const PLAYWRIGHT_CONFIG = /(^|\/)playwright[^/]*\.config\.[cm]?[jt]s$/
const BROWSER_CLOCK_WAITS: Feature = {
  feature: 'browser tests that wait for the clock refused before they run',
  readme: 'A test never waits for the clock',
  names: ['app-kit/testing/clock-waits/playwright'],
  appliesTo: (app) => app.tracked.some((path) => PLAYWRIGHT_CONFIG.test(path)),
  // Named as a configuration's global setup, alone or in its list, or called by a setup the configuration names. An import
  // nothing calls refuses nothing.
  present: async (app) => {
    const setups = app.tracked.filter((path) => PLAYWRIGHT_CONFIG.test(path)).flatMap((path) => {
      const setup = /\bglobalSetup\s*:\s*(\[[^\]]*\]|[^\n]*)/.exec(uncommented(app.show(path)))?.[1]
      return setup ? [{ path, setup }] : []
    })
    const calls = (path: string) => {
      const text = uncommented(app.show(path))
      const name = /\bimport\s+(\w+)\s+from\s+['"]app-kit\/testing\/clock-waits\/playwright['"]/.exec(text)?.[1]
      return (name !== undefined && new RegExp(`\\b${name}\\(`).test(text)) || /\bexport\s*\{\s*default\s*\}\s*from\s+['"]app-kit\/testing\/clock-waits\/playwright['"]/.test(text)
    }
    return has(setups.some(({ path, setup }) =>
      setup.includes('app-kit/testing/clock-waits/playwright')
      || [...setup.matchAll(/['"]([^'"\n]+)['"]/g)].some(([, named = '']) => {
        const file = posix.join(posix.dirname(path), named)
        return app.tracked.some((each) => (each === file || each.replace(/\.[cm]?[jt]s$/, '') === file) && calls(each))
      })))
  },
}
const OXLINT_CONFIG = /(^|\/)(\.oxlintrc\.jsonc?|oxlint\.config\.[cm]?[jt]s)$/
const LINT_CLOCK_WAITS: Feature = {
  feature: 'a wait for the clock refused by lint',
  readme: 'A test never waits for the clock',
  names: ['app-kit/testing/clock-waits/oxlint', 'clock-waits'],
  appliesTo: (app) => app.tracked.some((path) => OXLINT_CONFIG.test(path)),
  // The plugin alone turns no rule on.
  present: async (app) =>
    has(app.tracked.some((path) => OXLINT_CONFIG.test(path) && app.show(path).includes('app-kit/testing/clock-waits/oxlint') && /['"]app-kit\/clock-waits['"]\s*:\s*(\[\s*)?(['"](error|deny)['"]|2)/.test(app.show(path)))),
}

// An app whose schema is Drizzle's Postgres one; an app on SQLite is not asked.
const OPEN_DB: Feature = {
  feature: "Postgres opened with the kit's openDb",
  readme: 'The Postgres database',
  names: ['app-kit/server/postgres', 'openDb'],
  appliesTo: (app) => ships(app, importing('drizzle-orm/pg-core')),
  present: async (app) => has(ships(app, importing('app-kit/server/postgres'))),
}

/** Each opening tag of `name` in the text, from its `<` to its own `>`, reading past a `>` inside braces. */
function openingTags(text: string, name: string): string[] {
  const tags: string[] = []
  for (let at = text.indexOf(`<${name}`); at >= 0; at = text.indexOf(`<${name}`, at + 1)) {
    if (/[\w.]/.test(text[at + name.length + 1] ?? '')) continue
    let depth = 0
    let end = at
    for (; end < text.length; end++) {
      if (text[end] === '{') depth++
      else if (text[end] === '}') depth--
      else if (text[end] === '>' && depth === 0) break
    }
    tags.push(text.slice(at, end + 1))
  }
  return tags
}

// With the sign-in gate, the error boundary draws the gate's placeholder while it asks whether a newer build is out,
// so a crash during a deploy shows one steady screen; given none, the crash screen shows first. One boundary with it
// is enough: a boundary around one part of a page needs none.
const BOUNDARY_PLACEHOLDER: Feature = {
  feature: "the error boundary's placeholder",
  readme: 'A page open across a deploy',
  names: ['ErrorBoundary', 'SignInGate', 'placeholder'],
  appliesTo: (app) => ships(app, '<SignInGate([[:space:]]|>|$)') && ships(app, '<ErrorBoundary([[:space:]]|>|$)'),
  present: async (app) =>
    has(
      app
        .grep('<ErrorBoundary([[:space:]]|>|$)', SHIPPED)
        .some((path) => openingTags(app.show(path), 'ErrorBoundary').some((tag) => /\splaceholder=/.test(tag))),
    ),
}

// The app's name, drawn by index.html before the code loads, then held by the sign-in gate until the first screen draws:
// never a blank page. Either way of drawing it is right: one picture that the finished screen replaces whole, as
// Getter's, or, for a signed-in screen that shows the name in a bar, a second picture there for a browser signed in last
// time, which firstPaint marks, and the same picture given to the gate. Which one an app needs depends on where its
// screen draws the name, which no search can see, so only a blank page, for either kind of browser, and a second
// picture left half done are lacking. (README, "The name before the code, in one picture or two".)

/** Which browsers a selector for the root's ::before applies to: those signed in last time, the others, or both. */
function browsersOf(selector: string): 'signed in' | 'signed out' | 'both' {
  if (/:not\(\s*\[data-signed-in-before\]\s*\)/.test(selector)) return 'signed out'
  return selector.includes('[data-signed-in-before]') ? 'signed in' : 'both'
}

/** For each kind of browser, whether the page's CSS draws a name in the root's ::before before the code loads. */
function namesDrawn(page: string): { signedIn: boolean; signedOut: boolean; secondPicture: boolean } {
  const drawn = { signedIn: false, signedOut: false, secondPicture: false }
  for (const [, selectors, body] of page.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
    // A content of '' or none draws nothing, as no content does.
    if (!/(^|;|\s)content\s*:(?!\s*(''|""|none|normal)\s*(;|!|$))/.test(body!)) continue
    for (const selector of selectors!.split(',').filter((each) => each.includes('#root:empty::before'))) {
      const browsers = browsersOf(selector)
      if (browsers !== 'signed out') drawn.signedIn = true
      if (browsers !== 'signed in') drawn.signedOut = true
      if (browsers === 'signed in') drawn.secondPicture = true
    }
  }
  return drawn
}

/** A script in the page setting the mark itself. */
const PAGE_SETS_MARK = /<script[^>]*>[^<]*(data-signed-in-before|signedInBefore)/
const NAME_BEFORE_THE_CODE: Feature = {
  feature: 'the name drawn before the code, never a blank page',
  readme: 'The name before the code, in one picture or two',
  names: ['SignInGate', 'whileReturning', 'data-signed-in-before', 'app-kit/web/first-paint'],
  appliesTo: (app) => ships(app, 'SignInGate') && ships(app, importing('app-kit/web')),
  present: async (app) => {
    const pages = app.tracked
      .filter((path) => /(^|\/)index\.html$/.test(path) && !path.includes('node_modules/'))
      .map((path) => app.show(path))
      .filter((text) => /id=["']root["']/.test(text))
    // The page that draws the name; any one does, as an app with a second page for another purpose has.
    const drawn = pages.map(namesDrawn).find((each) => each.signedIn && each.signedOut)
    if (!drawn) return 'lacks'
    // Rendered under any name, as Timescale renders the kit's gate as KitSignInGate, so the setting is looked for anywhere.
    if (ships(app, 'whileReturning[[:space:]]*=[[:space:]]*\\{[[:space:]]*null[[:space:]]*\\}')) return 'lacks'
    if (!drawn.secondPicture) return 'has'
    const marked = ships(app, 'firstPaint\\(') || ships(app, 'data-signed-in-before') || pages.some((text) => PAGE_SETS_MARK.test(text))
    return has(marked && ships(app, 'whileReturning[[:space:]]*='))
  },
}

// The page that draws the name has no body tags, so the root's own tag makes the body: with a body tag before the
// root, Chromium can paint the body, the paper with no name on it, while it stops reading the page between the two
// tags. For every app whose index.html draws a name before the code, with the sign-in gate or without, as AI Buddy draws
// it. (README, "The name before the code, in one picture or two".)

/** The index.html pages with a root that draw a name before the code, with their comments taken out. */
function namePages(app: Landed): string[] {
  return app.tracked
    .filter((path) => /(^|\/)index\.html$/.test(path) && !path.includes('node_modules/'))
    .map((path) => app.show(path).replace(/<!--[\s\S]*?-->/g, ''))
    .filter((text) => /id=["']root["']/.test(text))
    .filter((text) => {
      const drawn = namesDrawn(text)
      return drawn.signedIn || drawn.signedOut
    })
}
const NO_FRAME_BEFORE_THE_NAME: Feature = {
  feature: 'no blank frame between the body and the name',
  readme: 'The name before the code, in one picture or two',
  names: ['holdBeforeRoot'],
  appliesTo: (app) => namePages(app).length > 0,
  // Before the root, only what the parser puts in the head: a body tag, any other element or any text there makes the
  // body before the root.
  present: async (app) => has(namePages(app).every((text) => HEAD_ONLY.reduce((rest, tag) => rest.replace(tag, ''), text.slice(0, text.search(ROOT_TAG))).trim() === '')),
}
/** The root's opening tag. */
const ROOT_TAG = /<[a-zA-Z][^>]*\sid=["']?root["'\s/>]/
/** What a page may hold before its root and still have no body there: the doctype, the html and head tags, and the head's own elements. */
const HEAD_ONLY = [
  /<!doctype[^>]*>/gi,
  /<(script|style|title|template|noscript)[\s>][\s\S]*?<\/\1\s*>/gi,
  /<\/?(html|head)(\s[^>]*)?>/gi,
  /<(meta|link|base)(\s[^>]*)?>/gi,
]

// Calls Google's APIs with a grant the app holds: Gmail, Calendar, Drive, Docs, Sheets, Tasks, People and the token
// endpoint. A key-only API (Books) and Google's fonts are not, and a scope's address (www.googleapis.com/auth/…) is a
// name, not a call. Only the server's code: the reader is for an app's server, and an extension's is left out.
const GOOGLE_ANSWERS: Feature = {
  feature: "Google's answers read by the kit",
  readme: 'What a refusal from Google means',
  names: ['app-kit/server/google', 'readGoogleResponse'],
  appliesTo: (app) =>
    app.grep('https://((gmail|oauth2|people|drive|docs|sheets|tasks)\\.googleapis\\.com|www\\.googleapis\\.com/(calendar|gmail|drive|tasks|oauth2))', [
      ...SHIPPED,
      ':(exclude,glob)**/extension/**',
      ':(exclude,glob)**/chrome-extension/**',
    ]).length > 0,
  present: async (app) => has(ships(app, importing('app-kit/server/google'))),
}

// A server that asks Claude: through the kit's askModel, a call takes the owner's sign-in on their Mac and the app's key
// only when hosted, under a daily limit, with one line saying which way it went. An app that has moved any call has it,
// since calls with tools, web search, images or streaming to the page stay on the app's own client.
const ASK_MODEL: Feature = {
  feature: "Claude asked through the kit's askModel",
  readme: 'Asking a model',
  names: ['app-kit/server/ask-model', 'askModel'],
  appliesTo: (app) => ships(app, `ANTHROPIC_API_KEY|${importing('@anthropic-ai/sdk')}|${importing('@ai-sdk/anthropic')}`),
  present: async (app) => has(ships(app, importing('app-kit/server/ask-model'))),
}

// An iPhone app on MUI: a field under 16 pixels makes the iPhone zoom into it as it takes focus. A field set to 16
// pixels by hand stops the zoom but no longer grows with Text Size, which fieldsNeverZoom's max(16px, 1rem) does.
const FIELDS_NEVER_ZOOM: Feature = {
  feature: 'fields that never zoom on the iPhone',
  readme: 'Text size',
  names: ['fieldsNeverZoom', 'FIELD_FONT_SIZE'],
  appliesTo: (app) => app.tracked.some((path) => path.includes('/gen/apple/')) && ships(app, importing('@mui/material(/[A-Za-z]+)?')),
  present: async (app) => has(ships(app, '(fieldsNeverZoom|FIELD_FONT_SIZE)')),
}

// An app on the kit's theme that shows the Text size row: the Appearance row beside it lets someone keep the app light or
// dark on this device, whatever the device is set to. An app that keys its own dark colors to a mark of its own
// (colorSchemeSelector), as Checkpoint does, draws the kit's dark another way and is not asked, nor is one with a theme
// of its own; the row itself is the only sign, since an app's own setMode may switch something else.
const APPEARANCE: Feature = {
  feature: 'an Appearance row beside Text size',
  readme: 'Appearance',
  names: ['AppearanceSetting', 'TextSizeSetting', 'lookTheme', 'colorSchemeSelector'],
  appliesTo: (app) => ships(app, 'TextSizeSetting') && ships(app, 'lookTheme\\(') && !ships(app, 'colorSchemeSelector'),
  present: async (app) => has(ships(app, 'AppearanceSetting')),
}

// An app drawing the kit's new-deploy line that also moves between its screens in place: once a newer build is found,
// its navigate loads it at a move the person chose, since a page whose screens always hold text never reloads by
// itself. An app whose every move is a page load (plain links, MUI's Link) already gets the newest page and is not asked.
// Moving in place is the kit's link provider or the history's own push in its code, or a router among the dependencies
// of any of its package.json files, read there because a router's Link may be written over several lines, which a
// search line by line never joins.
const ROUTER_DEPENDENCY = /"(react-router(-dom)?|@tanstack\/react-router|wouter|@remix-run\/react|@solidjs\/router|@reach\/router)"\s*:/
const routed = (app: Landed) =>
  app.tracked.some((path) => /(^|\/)package\.json$/.test(path) && !path.includes('node_modules/') && ROUTER_DEPENDENCY.test(app.show(path)))
const LOAD_AT_A_MOVE: Feature = {
  feature: 'a waiting new build loaded at a move to another screen',
  readme: 'A newer build at a move to another screen',
  names: ['loadWaitingBuild', 'NewBuildLine', 'UpdateLine', 'useNewBuild', 'useUpdate', 'NavigateProvider'],
  appliesTo: (app) => ships(app, '(NewBuildLine|UpdateLine|useNewBuild|useUpdate)') && (ships(app, '(NavigateProvider|pushState\\()') || routed(app)),
  present: async (app) => has(ships(app, 'loadWaitingBuild\\(')),
}

// A privacy policy or terms page drawn by the app reaches a reader that runs no JavaScript as the empty index page: the
// Chrome Web Store's check of a privacy link refused Getter's for that. An app on the kit's web part with such an
// address writes its public pages at build and has its server send them.
const PUBLIC_PAGES: Feature = {
  feature: 'public pages sent as finished HTML',
  readme: 'Public pages as finished HTML',
  names: ['app-kit/web/public-pages', 'writePublicPages', 'publicPages'],
  appliesTo: (app) => ships(app, importing('app-kit/web(/[a-z-]+)?')) && ships(app, '[\'"`]/(privacy|terms)[\'"`/?#]'),
  present: async (app) => has(ships(app, importing('app-kit/web/public-pages')) && ships(app, 'publicPages[[:space:]]*:[[:space:]]*true')),
}

/** A shell's Rust, leaving out its dependencies and tests. */
const SHELL_RUST = [':(glob)**/*.rs', ':(exclude,glob)**/node_modules/**', ':(exclude,glob)**/target/**', ':(exclude,glob)**/tests/**']
const OPENS_THE_SITE = 'WebviewUrl::External'

const START_PAGE: Feature = {
  feature: "the window opens on the kit's start page",
  readme: 'A window onto the hosted site',
  names: ['tauri-plugin-app-kit-window', 'start_page_window', OPENS_THE_SITE],
  // A window onto the site that opens straight on it is blank with no connection; a shell with a bundled page of its
  // own, as Timescale's, metamax's phone app's and urge-surfer's, is not asked.
  appliesTo: (app) =>
    app.grep('tauri-plugin-app-kit-window', [':(glob)**/Cargo.toml', ':(exclude,glob)**/node_modules/**']).length > 0 &&
    app.grep(`(${OPENS_THE_SITE}|start_page_window)`, SHELL_RUST).length > 0,
  present: async (app) => has(app.grep(OPENS_THE_SITE, SHELL_RUST).length === 0),
}

// An app that rings iPhones for its calls and is built for Android too rings Android phones as well, from the version
// that added them: until its server sends to them, those people's phones stay silent. Its shell takes the plugin on
// Android in the same step of the README, so the sending stands for both.
const RING_ANDROID_CALL = 'ringAndroid'
const ANDROID_CALLS: Feature = {
  feature: 'calls that ring on Android phones',
  readme: 'Android phones',
  names: ['tauri-plugin-calls', 'app-kit/tauri/calls/server', RING_ANDROID_CALL],
  appliesTo: (app) =>
    app.grep('tauri-plugin-calls', [':(glob)**/Cargo.toml', ':(exclude,glob)**/node_modules/**']).length > 0 &&
    app.tracked.some((path) => /(^|\/)gen\/android\//.test(path)),
  present: async (app) => has(ships(app, `${RING_ANDROID_CALL}\\(`)),
}

// A Mac or Windows app on the window plugin with window-state leaves out the windows a page's popup opens, or on
// Windows window-state restoring a size it saved for one freezes the app as the window opens. An app on the plugin
// without window-state is not asked.
const KEEPS_WINDOW_STATE = 'keeps_window_state'
const POPUPS_OUT_OF_WINDOW_STATE: Feature = {
  feature: "window-state leaves out the windows a page's popup opens",
  readme: 'A window onto the hosted site',
  names: ['tauri-plugin-app-kit-window', KEEPS_WINDOW_STATE],
  appliesTo: (app) =>
    app.grep('tauri-plugin-app-kit-window', [':(glob)**/Cargo.toml', ':(exclude,glob)**/node_modules/**']).length > 0 &&
    app.grep('tauri_plugin_window_state', SHELL_RUST).length > 0,
  present: async (app) => has(app.grep(`with_filter\\([[:space:]]*([a-z_:]*::)?${KEEPS_WINDOW_STATE}[[:space:]]*\\)`, SHELL_RUST).length > 0),
}

// A Mac app on the window plugin's menu opens when the person logs in, which practices' desktop app rule asks of every
// Mac app, through the kit's Settings window. Only an app whose window opens on the kit's start page can take it, since
// the window is a page bundled beside it; an app whose bundle is its hosted site, as Argon's, is not asked. The
// autostart plugin is not counted: its switch can say on after System Settings turned it off. `open_at_login_by_default`
// gives the same window, so it counts too.
const OPEN_AT_LOGIN_CALL = 'settings_window'
const OPEN_AT_LOGIN_BY_DEFAULT_CALL = 'open_at_login_by_default'
const OPEN_AT_LOGIN: Feature = {
  feature: 'opens at login on the Mac, from Settings',
  readme: 'A window onto the hosted site',
  names: ['tauri-plugin-app-kit-window', 'AppMenu', OPEN_AT_LOGIN_CALL, OPEN_AT_LOGIN_BY_DEFAULT_CALL],
  appliesTo: (app) =>
    app.grep('tauri-plugin-app-kit-window', [':(glob)**/Cargo.toml', ':(exclude,glob)**/node_modules/**']).length > 0 &&
    app.grep('AppMenu::new', SHELL_RUST).length > 0 &&
    app.tracked.some((path) => /(^|\/)tauri\.conf\.json$/.test(path) && app.show(path).includes('app-kit/tauri/window/start')),
  present: async (app) => has(app.grep(`\\.(${OPEN_AT_LOGIN_CALL}|${OPEN_AT_LOGIN_BY_DEFAULT_CALL})\\(`, SHELL_RUST).length > 0),
}

// A Mac app on the window plugin saves its downloads to the Downloads folder, and macOS may ask the person once whether
// it may, showing the app's reason from its Mac Info.plist. Tauri merges into the Mac app's Info.plist the Info.plist
// beside tauri.conf.json and the file bundle.macOS.infoPlist names, from tauri.conf.json or tauri.macos.conf.json,
// relative to that folder; any other plist, the iPhone's and Xcode's generated ones included, never reaches the Mac app.
// AppMenu is the Mac's alone, so a shell that builds it ships on the Mac.
const DOWNLOADS_REASON = 'NSDownloadsFolderUsageDescription'
/** Tauri's config files in the order it picks them, the first in a folder being the one it reads. */
const BASE_CONFIGS = ['tauri.conf.json', 'tauri.conf.json5', 'Tauri.toml']
const MAC_CONFIGS = ['tauri.macos.conf.json', 'tauri.macos.conf.json5', 'Tauri.macos.toml']
/** What the config Tauri reads in `folder` names as the Mac Info.plist: a name, none, or unread when it cannot be read. */
function namedInfoPlist(app: Landed, folder: string, names: string[]): { named?: string } | 'unread' {
  const config = names.map((name) => posix.join(folder, name)).find((path) => app.tracked.includes(path))
  if (!config) return {}
  // Tauri reads JSON5 and TOML too, and JSON5 inside a .json file; this reads strict JSON alone.
  if (!config.endsWith('.json')) return 'unread'
  try {
    const named = (JSON.parse(app.show(config)) as { bundle?: { macOS?: { infoPlist?: unknown } } }).bundle?.macOS?.infoPlist
    return typeof named === 'string' ? { named } : {}
  } catch {
    return 'unread'
  }
}
/**
 * The plists Tauri merges into the Mac app's Info.plist, for each folder with a Tauri config: the Info.plist beside it,
 * and the file bundle.macOS.infoPlist names, where the Mac config's, merged over the base, wins. `unread` is a config
 * Tauri reads that this cannot, which could name another.
 */
function macInfoPlists(app: Landed): { plists: string[]; unread?: string } {
  const plists: string[] = []
  let unread: string | undefined
  const folders = new Set(
    app.tracked.filter((path) => !path.includes('node_modules/') && BASE_CONFIGS.includes(posix.basename(path))).map((path) => posix.dirname(path)),
  )
  for (const folder of folders) {
    plists.push(posix.join(folder, 'Info.plist'))
    const mac = namedInfoPlist(app, folder, MAC_CONFIGS)
    const base = namedInfoPlist(app, folder, BASE_CONFIGS)
    if (mac === 'unread' || (base === 'unread' && !mac.named)) {
      unread ??= `${mac === 'unread' ? 'the Mac config' : 'the config'} in ${folder}`
      continue
    }
    const named = mac.named ?? (base === 'unread' ? undefined : base.named)
    if (named) plists.push(posix.join(folder, named))
  }
  return { plists, unread }
}
const DOWNLOADS: Feature = {
  feature: 'its reason for the Downloads folder in the Mac Info.plist',
  readme: 'A window onto the hosted site',
  names: ['tauri-plugin-app-kit-window', 'AppMenu', DOWNLOADS_REASON],
  appliesTo: (app) =>
    app.grep('tauri-plugin-app-kit-window', [':(glob)**/Cargo.toml', ':(exclude,glob)**/node_modules/**']).length > 0 &&
    app.grep('AppMenu::new', SHELL_RUST).length > 0,
  present: async (app) => {
    const { plists, unread } = macInfoPlists(app)
    if (plists.some((plist) => app.show(plist).includes(DOWNLOADS_REASON))) return 'has'
    return unread ? { unknown: `${unread} is in a form this report does not read (JSON5 or TOML), which could name the Mac Info.plist` } : 'lacks'
  },
}

// A Mac app on the window plugin's menu goes back and forward a page on ⌘[ and ⌘], as a browser does, from History's
// Back and Forward. AppMenu has them from the version that added them; an app that builds its own menu bar from the
// kit's pieces, as Timescale's does with the zoom items, adds the History piece itself.
const HISTORY_ITEMS_CALL = 'history_items'
const HISTORY: Feature = {
  feature: 'Back and Forward on ⌘[ and ⌘] in the Mac menu',
  readme: 'A window onto the hosted site',
  names: ['tauri-plugin-app-kit-window', 'AppMenu', 'zoom_items', HISTORY_ITEMS_CALL],
  appliesTo: (app) =>
    app.grep('tauri-plugin-app-kit-window', [':(glob)**/Cargo.toml', ':(exclude,glob)**/node_modules/**']).length > 0 &&
    app.grep('(AppMenu::new|zoom_items)', SHELL_RUST).length > 0,
  present: async (app) => has(app.grep(`(AppMenu::new|${HISTORY_ITEMS_CALL})`, SHELL_RUST).length > 0),
}

// A Mac app on the window plugin finds words in its page from Edit > Find (⌘F), with ⌘G and ⇧⌘G, as every Mac app with
// a page does. `AppMenu` puts the items in Edit by itself; an app that builds its own menu bar from the kit's pieces
// (`zoom_items`) adds them with `find_items`. An app on the plugin with no Mac menu of the kit's, as an iPhone shell, is
// not asked.
const FIND_ITEMS_CALL = 'find_items'
const FIND: Feature = {
  feature: 'Find in page on the Mac, from Edit',
  readme: 'A window onto the hosted site',
  names: ['tauri-plugin-app-kit-window', 'AppMenu', 'zoom_items', FIND_ITEMS_CALL],
  appliesTo: (app) =>
    app.grep('tauri-plugin-app-kit-window', [':(glob)**/Cargo.toml', ':(exclude,glob)**/node_modules/**']).length > 0 &&
    app.grep('(AppMenu::new|zoom_items)', SHELL_RUST).length > 0,
  present: async (app) => has(app.grep(`(AppMenu::new|${FIND_ITEMS_CALL}\\()`, SHELL_RUST).length > 0),
}

// A Mac app that releases (`"app-kit": { "mac-release": … }` in its root package.json) and builds a Windows installer in
// a GitHub workflow has the Mac release sign and publish that installer too, so its Windows copies update themselves,
// once the root package.json names the workflow (README's "Windows releases"). An app with no workflow that runs on
// Windows is not asked.
/** The root package.json's `"app-kit"` settings, or none when it is missing or not JSON. */
function rootAppKit(app: Landed): Record<string, unknown> {
  if (!app.tracked.includes('package.json')) return {}
  try {
    const declared = (JSON.parse(app.show('package.json')) as { 'app-kit'?: unknown })['app-kit']
    return declared && typeof declared === 'object' ? Object.fromEntries(Object.entries(declared)) : {}
  } catch {
    return {}
  }
}
const WINDOWS_UPDATES: Feature = {
  feature: 'Windows copies updated by the Mac release',
  readme: 'Windows releases',
  names: ['mac-release', WINDOWS_RELEASE_KEY],
  appliesTo: (app) =>
    typeof rootAppKit(app)['mac-release'] === 'string' &&
    app.grep('runs-on:[[:space:]]*\\[?[[:space:]]*["\']?windows', [':(glob).github/workflows/*.yml', ':(glob).github/workflows/*.yaml']).length > 0,
  present: async (app) => has(typeof rootAppKit(app)[WINDOWS_RELEASE_KEY] === 'string'),
}

// A Mac shell releases after each landing, and an iPhone or Apple TV app reaches TestFlight after each landing, only
// when its files say so (tauri/updates-set-up/needs.ts, which `app-kit updates set-up` and `app-kit updates check` read
// too): Getter's updater settings with no release line never published, and Lighthouse's iPhone app, in no watcher's
// list, never went up. This reads the files alone, so "in its files": the releases repository, the key in 1Password and
// the app's record at Apple are what `app-kit updates check` asks about.
const shellLacks = (app: Landed, kind: Shell['kind']): Verdict => {
  const lacking = shellsOf(app).filter((shell) => shell.kind === kind && shell.lacks.length)
  return lacking.length ? { lacks: lacking.map((shell) => `${shell.folder ? `${shell.folder}/: ` : ''}${shell.lacks.join('; ')}`).join('; ') } : 'has'
}
const MAC_UPDATES_SET_UP: Feature = {
  feature: 'Mac releases set up in its files',
  readme: 'Releases and updates',
  names: [MAC_RELEASE_KEY, 'requireSignedVersion', 'updates set-up'],
  appliesTo: (app) => shellsOf(app).some((shell) => shell.kind === 'mac'),
  present: async (app) => shellLacks(app, 'mac'),
}
// An app that ships only on Windows is released by the same command and watcher once its files name its workflow.
const WINDOWS_SET_UP: Feature = {
  feature: 'Windows releases set up in its files',
  readme: 'Windows releases',
  names: [WINDOWS_RELEASE_KEY, 'requireSignedVersion', 'updates set-up'],
  appliesTo: (app) => shellsOf(app).some((shell) => shell.kind === 'windows'),
  present: async (app) => shellLacks(app, 'windows'),
}
// A Windows app on the window plugin (its shell calls the kit's `single_instance`, which only Windows has) that makes
// requests of its own from Rust asks the kit for Windows' proxy, since the HTTP libraries read no script that names one.
// An app whose Cargo.toml names no HTTP library makes none, and is not asked.
const WINDOWS_PROXY_CALL = 'proxy_for_address'
const WINDOWS_PROXY: Feature = {
  feature: "a Windows app's own requests through the proxy Windows uses",
  readme: "Windows' proxy",
  names: ['tauri-plugin-app-kit-window', 'single_instance', WINDOWS_PROXY_CALL],
  appliesTo: (app) =>
    app.grep('tauri-plugin-app-kit-window', [':(glob)**/Cargo.toml', ':(exclude,glob)**/node_modules/**']).length > 0 &&
    app.grep('(^|dependencies\\.)(reqwest|ureq)([^a-z_-]|$)', [':(glob)**/Cargo.toml', ':(exclude,glob)**/node_modules/**']).length > 0 &&
    app.grep('(^|[^a-z_])single_instance\\(', SHELL_RUST).length > 0,
  present: async (app) => has(app.grep(WINDOWS_PROXY_CALL, SHELL_RUST).length > 0),
}
const TESTFLIGHT_SET_UP: Feature = {
  feature: 'TestFlight set up in its files',
  readme: 'TestFlight',
  names: [TESTFLIGHT_KEY, ENCRYPTION_KEY, 'updates set-up'],
  appliesTo: (app) => shellsOf(app).some((shell) => shell.kind === 'iphone'),
  present: async (app) => shellLacks(app, 'iphone'),
}

// A Tauri iPhone app's page gets the right margins with the phone sideways only when the app declares its scenes, on a
// tao whose release build starts with the declaration (tauri/updates-set-up/needs.ts). A native app has no tao and
// declares its own.
const tauriIphones = (app: Landed) => shellsOf(app).filter((shell) => shell.kind === 'iphone' && !shell.native)
const SIDEWAYS: Feature = {
  feature: 'iPhone page clear of the notch when sideways',
  readme: 'An iPhone turned sideways',
  names: [SCENE_KEY, 'updates set-up'],
  appliesTo: (app) => tauriIphones(app).length > 0,
  present: async (app) => {
    const lacking = tauriIphones(app).flatMap((shell) => sidewaysLacks(app, shell.folder)?.lacks ?? [])
    return lacking.length ? { lacks: lacking.join('; ') } : 'has'
  },
}

// A Mac app written in Swift on the kit (its Swift imports the menu bar theme or the Mac app package) updates itself from
// a signed feed of its own: its Swift imports the updates package, and a package.json says where `app-kit mac release`
// publishes (README's "Updates for a Swift app"). An app with no Swift on the kit's packages, as a Tauri app, is not asked.
const SWIFT_SOURCES = [':(glob)**/*.swift', ':(exclude,glob)**/node_modules/**', ':(exclude,glob)**/.*/**', ':(exclude,glob)**/Tests/**']
const SWIFT_UPDATES_MODULE = 'AppUpdates'
const SWIFT_RELEASE_KEY = 'swift-release'
const SWIFT_UPDATES: Feature = {
  feature: 'Swift Mac app updates from its own signed feed',
  readme: 'Updates for a Swift app',
  names: ['MacApp', 'MenuBarTheme', SWIFT_UPDATES_MODULE, SWIFT_RELEASE_KEY],
  appliesTo: (app) => app.grep('^[[:space:]]*import[[:space:]]+(MacApp|MenuBarTheme)([[:space:]]|$)', SWIFT_SOURCES).length > 0,
  present: async (app) =>
    has(
      app.grep(`^[[:space:]]*import[[:space:]]+${SWIFT_UPDATES_MODULE}([[:space:]]|$)`, SWIFT_SOURCES).length > 0 &&
        app.grep(`"${SWIFT_RELEASE_KEY}"`, [':(glob)**/package.json', ':(exclude,glob)**/node_modules/**']).length > 0,
    ),
}

// An extension whose toolbar icons are drawn in one colour (--toolbar-color in a package.json script) shows them dark on
// a dark toolbar unless its worker turns on toolbar-icon.js. The kit's copy of that file defines the function and the
// copied hidden page imports from it, so what counts is a file that imports it and calls it. Chrome's own Light or Dark
// setting reaches the worker only from pages Chrome draws: each of the extension's own pages its manifest names (popup,
// options, side panel) loads color-scheme.js, and an extension with access to websites, or one it may ask for, holds
// "scripting", which lets the worker read its tabs.
const TOOLBAR_ICON_CALL = 'toolbarIconFollowsMode'
const TOOLBAR_ICON_PAGE_SCRIPT = 'color-scheme.js'
const TOOLBAR_ICON: Feature = {
  feature: 'toolbar icon that follows dark mode',
  readme: 'Toolbar icon in dark mode',
  names: [TOOLBAR_ICON_CALL, '--toolbar-color', 'toolbar-icon.js', TOOLBAR_ICON_PAGE_SCRIPT],
  appliesTo: (app) => app.tracked.some((path) => /(^|\/)package\.json$/.test(path) && !path.includes('node_modules/') && app.show(path).includes('--toolbar-color')),
  present: async (app) => {
    const calls = app.grep(importing(`[^'"]*/toolbar-icon\\.js`), SHIPPED).some((path) => new RegExp(`\\b${TOOLBAR_ICON_CALL}\\s*\\(`).test(app.show(path)))
    const manifests = extensionManifests(app)
    return has(calls && manifests.length > 0 && manifests.every(({ folder, manifest }) => toolbarIconWired(app, folder, manifest)))
  },
}

type ExtensionManifest = {
  permissions?: string[]
  host_permissions?: string[]
  optional_host_permissions?: string[]
  action?: { default_popup?: string }
  options_page?: string
  options_ui?: { page?: string }
  side_panel?: { default_path?: string }
}

/** Each extension manifest the app tracks, with the folder its paths start from. */
function extensionManifests(app: Landed): { folder: string; manifest: ExtensionManifest }[] {
  return app.tracked
    // The manifests an app ships, never a test's fixture extension, as SHIPPED leaves out tests.
    .filter((path) => /(^|\/)manifest\.json$/.test(path) && !/(^|\/)(node_modules|test|tests|e2e|\.[^/]+)\//.test(path))
    .flatMap((path) => {
      try {
        const manifest = JSON.parse(app.show(path)) as ExtensionManifest & { manifest_version?: number }
        return manifest.manifest_version ? [{ folder: path.slice(0, path.length - 'manifest.json'.length), manifest }] : []
      } catch {
        return []
      }
    })
}

/**
 * Whether every page the manifest names loads color-scheme.js, by a script tag or from a script of its own that imports
 * it, and an extension reaching websites holds "scripting".
 */
function toolbarIconWired(app: Landed, folder: string, manifest: ExtensionManifest) {
  const pages = [manifest.action?.default_popup, manifest.options_page, manifest.options_ui?.page, manifest.side_panel?.default_path].filter((page): page is string => typeof page === 'string')
  const named = new RegExp(`(^|/)${TOOLBAR_ICON_PAGE_SCRIPT.replace('.', '\\.')}$`)
  const imported = new RegExp(`(import|from)\\s*\\(?\\s*["'][^"']*/${TOOLBAR_ICON_PAGE_SCRIPT.replace('.', '\\.')}["']`)
  const loadsScript = pages.every((page) => {
    const path = posix.normalize(folder + page.replace(/^\//, ''))
    const sources = [...app.show(path).matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/g)].map((match) => match[1]!)
    return sources.some((source) => named.test(source) || imported.test(app.show(posix.normalize(source.startsWith('/') ? folder + source.slice(1) : posix.join(posix.dirname(path), source)))))
  })
  // Access it may be granted later counts too: the worker registers its tab script once it is.
  const reachesWebsites = [...(manifest.host_permissions ?? []), ...(manifest.optional_host_permissions ?? [])].some((origin) => /^(<all_urls>|(\*|https?):\/\/)/.test(origin))
  return loadsScript && (!reachesWebsites || (manifest.permissions ?? []).includes('scripting'))
}

// An app writing its own "how long ago", where the kit's age writes the words every app uses: an interpolated count of
// minutes or hours before "ago", the units age writes, or a call of dayjs's or moment's fromNow or date-fns'
// formatDistanceToNow, where it is called, not where it is imported, so one inside a log line is passed over like the
// rest, or Intl.RelativeTimeFormat's format given a count below zero and a unit, the time before now, since one built
// for times ahead is not. The timeago libraries, which no app here uses, are left out. Seconds alone, which age calls
// "just now", days and weeks on a scale of the app's own (Friends and Family's "last in touch 3 weeks ago"), and times
// ahead are not copies of it. A log line, a script of the app's own developer and a test are not what a person reads.
// Checkpoint's "Due 9:30 PM yesterday, 3 hours ago" differs on purpose, so the line names where the app's own words are,
// for its thread to switch those the kit's fit.
const OWN_AGO = [
  '\\}[[:space:]]*(m|min|mins|minutes?|h|hr|hrs|hours?)[[:space:]]+ago([^[:alnum:]_]|$)',
  '\\.fromNow\\(',
  'formatDistanceToNow(Strict)?\\(',
  '\\.format\\([[:space:]]*-[^,)]*,[[:space:]]*[\'"](second|minute|hour|day|week|month|year)s?[\'"]',
].join('|')
const LOG_LINE = /console\.|\blog\(|\bprint\(|logger\./
const AGE_SHIPPED = [...SHIPPED, ':(exclude,glob)**/scripts/**']
/** The files the app ships that write their own "how long ago". */
function ownAges(app: Landed): string[] {
  const line = ereToRegExp(OWN_AGO)
  return app.grep(OWN_AGO, AGE_SHIPPED).filter((path) => app.show(path).split('\n').some((each) => line.test(each) && !LOG_LINE.test(each)))
}
/**
 * Where, naming three files and how many more. A path holding anything but letters, digits and `_ . / - @ +` is quoted as
 * JSON, so an app's file name never reaches the page or an upgrade brief as words of its own (a line break, Markdown).
 */
const where = (paths: string[]) =>
  `its own in ${paths.slice(0, 3).map((path) => (/^[\w./@+-]+$/.test(path) ? path : JSON.stringify(path))).join(', ')}${paths.length > 3 ? ` and ${paths.length - 3} more` : ''}`
const AGE: Feature = {
  feature: "how long ago in the kit's words",
  readme: 'web/: the web client kit',
  // Only the import name: the entry looks for an app's own copy, never the word `age`, which as a word search of the kit
  // matches inside every "page" and "message" and slowed the test that holds these names past its limit.
  names: ['app-kit/web/age'],
  // Only an app with its own is asked: one with none, on the kit's age or showing no ages, has nothing to show.
  appliesTo: (app) => ownAges(app).length > 0,
  present: async (app) => ({ lacks: where(ownAges(app)) }),
}

// An app on the sign-in gate that still places the update line by hand, screen by screen, where the gate draws it itself,
// pinned along the bottom of the window (from the version with `updateLine`). Inside a gate on that version a placed line
// draws nothing, so the placements are leftovers, named with where they are for the app's thread to remove; on an older
// version they are the line, out of view once the page scrolls. An app with no gate (Messages Service) places it once,
// and its placed line pins itself, so it is not asked.
const PLACED_LINE = '<(UpdateLine|NewBuildLine)([^[:alnum:]_]|$)'
/** The files the app ships that place the update line by hand. */
const placedLines = (app: Landed) => app.grep(PLACED_LINE, SHIPPED)
const GATE_LINE: Feature = {
  feature: 'the update line drawn by the sign-in gate',
  readme: 'The update line',
  names: ['SignInGate', 'UpdateLine', 'NewBuildLine', 'updateLine'],
  appliesTo: (app) => ships(app, '<SignInGate([^[:alnum:]_]|$)') && placedLines(app).length > 0,
  present: async (app) => ({ lacks: `placed by hand in ${where(placedLines(app)).replace(/^its own in /, '')}` }),
}

// An app that draws with React Flow: two fingers on a Mac trackpad zoom its drawing instead of moving it, and a pinch
// does nothing in Safari or a Mac app's window, until it takes the kit's Trackpad or Mouse switch.
const FLOW_SCROLLING: Feature = {
  feature: 'Trackpad or Mouse in a React Flow drawing',
  readme: 'Trackpad or Mouse in a React Flow drawing',
  names: ['app-kit/web/flow-scrolling', 'useFlowScrolling', 'FlowScrollSwitch'],
  appliesTo: (app) => ships(app, importing('@xyflow/react')),
  present: async (app) => has(ships(app, importing('app-kit/web/flow-scrolling')) && ships(app, '<FlowScrollSwitch([^[:alnum:]_]|$)')),
}

// An Apple TV app (an XcodeGen project.yml for tvOS) that still checks or installs itself with a script of its own: one
// that makes an Apple TV Simulator, or installs on the TV with devicectl, where `app-kit apple-tv check` and `apple-tv
// install` do both, so a fix to one reaches every app. Named with where its copy is, for the app's thread to replace.
// It has the feature once its scripts (package.json's, or a shell or TypeScript file) run both commands: a plan or a
// README naming them is not a script that runs them.
const TV_PROJECT = 'platform:[[:space:]]*tvOS'
const OWN_TV_SCRIPT = 'SimDeviceType\\.Apple-TV|devicectl device install'
const SCRIPTS = [':(glob)**/*.sh', ':(glob)**/*.ts', ':(exclude,glob)**/node_modules/**', ':(exclude,glob)**/.*/**']
const ownTvScripts = (app: Landed) => app.grep(OWN_TV_SCRIPT, SCRIPTS)
const APPLE_TV: Feature = {
  feature: "an Apple TV app checked and installed by the kit's apple-tv commands",
  readme: 'Checking and installing an Apple TV app',
  names: ['apple-tv', 'checkAppleTv', 'installAppleTv'],
  appliesTo: (app) => app.grep(TV_PROJECT, [':(glob)**/project.yml', ':(exclude,glob)**/node_modules/**']).length > 0,
  present: async (app) => {
    const own = ownTvScripts(app)
    if (own.length) return { lacks: where(own) }
    const runs = (command: string) => app.grep(command, [...SCRIPTS, ':(glob)**/package.json']).length > 0
    return has(runs('apple-tv check') && runs('apple-tv install'))
  },
}

// An app that plays sound through an AudioContext of its own, which is heard on the Mac whenever a thread's script opens
// the app in a hidden browser with no step to silence it, as Caticorn's chimes were. The kit's newAudioContext plays into
// memory there. Named with where its own is made, for its thread to switch. A file whose one context takes the microphone or
// another stream, as Icarus's recorder does, is passed over, since the context that plays into memory has no nodes for one;
// a file that makes a second beside it is named, since that one may play.
const OWN_CONTEXT = 'new([[:space:]]+|[[:space:]]*\\([[:space:]]*)(window\\.)?(webkit)?AudioContext([^[:alnum:]_]|$)'
const TAKES_A_STREAM = 'createMedia(Stream|Element)|MediaStreamAudio(Source|Destination)Node'
const ownContexts = (app: Landed) => {
  const streams = new Set(app.grep(TAKES_A_STREAM, SHIPPED))
  const made = new RegExp(ereToRegExp(OWN_CONTEXT).source, 'g')
  return app.grep(OWN_CONTEXT, SHIPPED).filter((path) => !streams.has(path) || [...app.show(path).matchAll(made)].length > 1)
}
const SILENT_WHEN_SCRIPTED: Feature = {
  feature: 'sound that stays silent while a script drives the app',
  readme: 'Sound in browser tests',
  names: ['app-kit/web/sound', 'newAudioContext'],
  appliesTo: (app) => ownContexts(app).length > 0,
  present: async (app) => ({ lacks: where(ownContexts(app)) }),
}

// A script that makes an iPhone or iPad Simulator of its own and leaves it, as timescale's and neighbors' ios-ship.sh do:
// it is outside the four the Mac keeps and nothing ever deletes it. One that deletes what it made is no such script.
const makesSimulator = (app: Landed) => app.grep('simctl.*create[[:space:]"\',]', SCRIPTS).filter((path) => !/\.(test|spec)\.ts$/.test(path) && !/simctl.*delete/.test(app.show(path)))
const OWN_SIMULATOR: Feature = {
  feature: "its own script's Simulator counted among the four the Mac keeps",
  readme: 'A silent iPhone Simulator',
  names: ['iphone-simulator for-checkout'],
  appliesTo: (app) => makesSimulator(app).length > 0 || app.grep('iphone-simulator for-checkout', SCRIPTS).length > 0,
  present: async (app) => {
    const own = makesSimulator(app)
    return own.length ? { lacks: where(own) } : 'has'
  },
}

export const FEATURES: Feature[] = [
  ONE_TAP,
  HOSTED_SIGN_IN,
  DRAINING,
  RAILWAY_SETTINGS,
  APP_SERVER,
  BUILD_MANIFEST,
  TEST_START_UP,
  BROWSER_CLOCK_WAITS,
  LINT_CLOCK_WAITS,
  OPEN_DB,
  BOUNDARY_PLACEHOLDER,
  NAME_BEFORE_THE_CODE,
  NO_FRAME_BEFORE_THE_NAME,
  GOOGLE_ANSWERS,
  ASK_MODEL,
  FIELDS_NEVER_ZOOM,
  APPEARANCE,
  LOAD_AT_A_MOVE,
  PUBLIC_PAGES,
  START_PAGE,
  ANDROID_CALLS,
  POPUPS_OUT_OF_WINDOW_STATE,
  OPEN_AT_LOGIN,
  DOWNLOADS,
  HISTORY,
  FIND,
  WINDOWS_UPDATES,
  MAC_UPDATES_SET_UP,
  WINDOWS_SET_UP,
  WINDOWS_PROXY,
  TESTFLIGHT_SET_UP,
  SIDEWAYS,
  SWIFT_UPDATES,
  TOOLBAR_ICON,
  AGE,
  GATE_LINE,
  FLOW_SCROLLING,
  SILENT_WHEN_SCRIPTED,
  APPLE_TV,
  OWN_SIMULATOR,
]

/**
 * An app's files at `ref` in the checkout `dir`. One git process lists them, the first question reads every file's text
 * in one more, and every question is answered in memory: a git process per question took the entries' tests past bun's
 * 5 seconds on a busy Mac, where starting a process costs 10 to 100 ms. `grep` answers as `git grep -l -E` does in the
 * C locale, which test/kit-features-landed.test.ts holds for every search the entries make. `env` is git's environment;
 * the tests pass one with git itself first on the path, since Xcode's /usr/bin/git looks git up again on every call,
 * three times git's own cost.
 */
export function landedAt(dir: string, ref: string, env: Record<string, string | undefined> = process.env): Landed {
  const git = (args: string[], stdin?: string) =>
    Bun.spawnSync(['git', '-C', dir, ...args], { env, stdin: stdin === undefined ? undefined : Buffer.from(stdin), stdout: 'pipe', stderr: 'pipe' })
  const listed = git(['ls-tree', '-r', '-z', ref])
  const entries = (listed.exitCode === 0 ? listed.stdout.toString() : '')
    .split('\0')
    .filter(Boolean)
    .map((record) => {
      const tab = record.indexOf('\t')
      const [mode = '', type = '', id = ''] = record.slice(0, tab).split(' ')
      return { path: record.slice(tab + 1), mode, type, id }
    })
  let read: Map<string, Buffer> | undefined
  // Every blob's bytes by its id, read in one git process the first time any is asked for.
  const bytes = (id: string): Buffer => {
    if (!read) {
      read = new Map()
      const ids = [...new Set(entries.filter((entry) => entry.type === 'blob').map((entry) => entry.id))]
      if (ids.length) {
        const p = git(['cat-file', '--batch'], `${ids.join('\n')}\n`)
        if (p.exitCode !== 0) throw new Error(`git cat-file in ${dir}: ${p.stderr.toString()}`)
        const out = p.stdout
        for (let at = 0; at < out.length; ) {
          const end = out.indexOf(10, at)
          const [each = '', type = '', size = '0'] = out.subarray(at, end).toString().split(' ')
          const body = type === 'missing' ? Buffer.alloc(0) : out.subarray(end + 1, end + 1 + Number(size))
          read.set(each, body)
          at = type === 'missing' ? end + 1 : end + 1 + Number(size) + 1
        }
      }
    }
    return read.get(id) ?? Buffer.alloc(0)
  }
  return landedFrom(entries, bytes)
}

/** The same answers from a list of files and what reads each one's bytes. */
export function landedFrom(entries: { path: string; mode: string; type: string; id: string }[], bytes: (id: string) => Buffer): Landed {
  const byPath = new Map(entries.map((entry) => [entry.path, entry]))
  return {
    tracked: entries.map((entry) => entry.path),
    show: (file) => {
      const entry = byPath.get(file)
      return entry?.type === 'blob' ? bytes(entry.id).toString('utf8') : ''
    },
    grep: (pattern, pathspecs) => {
      const matches = pathspecMatcher(pathspecs)
      const expression = ereToRegExp(pattern)
      // git grep searches regular files only: never a symlink's target or a submodule.
      const candidates = entries.filter((entry) => (entry.mode === '100644' || entry.mode === '100755') && matches(entry.path))
      return candidates
        .filter((entry) => {
          // Byte for character, as git reads them in the C locale. Lines end at \n alone, so a \r stays on its line, and the
          // end after a file's last \n is one more, empty line, as git's search of the whole file finds `^$` there.
          return bytes(entry.id)
            .toString('latin1')
            .split('\n')
            .some((line) => expression.test(line))
        })
        .map((entry) => entry.path)
    },
  }
}

/**
 * Whether a path is among those `pathspecs` name, as git reads `:(glob)` and `:(exclude,glob)` pathspecs, the only forms
 * the entries use: kept when it matches any include (or there is none) and no exclude.
 */
export function pathspecMatcher(pathspecs: string[]): (path: string) => boolean {
  const includes: RegExp[] = []
  const excludes: RegExp[] = []
  for (const pathspec of pathspecs) {
    const form = /^:\((glob|exclude,glob)\)(.+)$/.exec(pathspec)
    if (!form) throw new Error(`landedAt reads only :(glob) and :(exclude,glob) pathspecs, not ${pathspec}`)
    ;(form[1] === 'glob' ? includes : excludes).push(globToRegExp(form[2]!))
  }
  return (path) => (includes.length === 0 || includes.some((glob) => glob.test(path))) && !excludes.some((glob) => glob.test(path))
}

/**
 * git's glob pathspec as a regular expression over the whole path: a double star as a whole folder name matches no
 * folder or any, one at the end everything inside, and `*` and `?` stop at a slash. Any other double star or a bracket
 * throws.
 */
function globToRegExp(glob: string): RegExp {
  let source = ''
  for (let at = 0; at < glob.length; at++) {
    if (glob.startsWith('**/', at) && (at === 0 || glob[at - 1] === '/')) {
      source += '(?:.*/)?'
      at += 2
    } else if (glob.startsWith('/**', at) && at + 3 === glob.length) {
      source += '/.*'
      at += 2
    } else if (glob[at] === '*') {
      if (glob[at + 1] === '*') throw new Error(`landedAt reads ** only as a whole folder name, not in ${glob}`)
      source += '[^/]*'
    } else if (glob[at] === '?') source += '[^/]'
    else if (glob[at] === '[' || glob[at] === '\\') throw new Error(`landedAt reads no brackets or backslashes in a pathspec, as in ${glob}`)
    else source += glob[at]!.replace(/[.+^$(){}|\]]/, '\\$&')
  }
  return new RegExp(`^${source}$`)
}

// The POSIX classes in the C locale, ASCII only.
const CLASSES: Record<string, string> = { space: ' \\t\\n\\r\\f\\v', alnum: 'A-Za-z0-9', alpha: 'A-Za-z', digit: '0-9', upper: 'A-Z', lower: 'a-z' }

/**
 * A POSIX extended regular expression as JavaScript reads it the same way, line by line. What the two read differently
 * throws rather than answering wrong: a class it does not know, a backslash before a letter or digit (`\s` is git's
 * own extension under -E, `\b` and `\w` differ), a bracket opening with `]`, and any character outside ASCII.
 */
export function ereToRegExp(pattern: string): RegExp {
  const refuse = (why: string) => new Error(`landedAt cannot read ${pattern} as git does: ${why}`)
  let source = ''
  for (let at = 0; at < pattern.length; at++) {
    const c = pattern[at]!
    if (c.charCodeAt(0) > 0x7e || c.charCodeAt(0) < 0x20) throw refuse('a character outside printable ASCII')
    if (c === '\\') {
      const next = pattern[at + 1]
      if (next === undefined || /[A-Za-z0-9]/.test(next)) throw refuse(`\\${next ?? ''}`)
      source += `\\${next}`
      at++
    } else if (c === '[') {
      let end = at + 1
      let body = ''
      if (pattern[end] === '^') body += pattern[end++]
      if (pattern[end] === ']') throw refuse('a bracket opening with ]')
      for (; end < pattern.length && pattern[end] !== ']'; end++) {
        if (pattern.startsWith('[:', end)) {
          const close = pattern.indexOf(':]', end + 2)
          const name = close < 0 ? '' : pattern.slice(end + 2, close)
          if (!CLASSES[name]) throw refuse(`the class [:${name}:]`)
          body += CLASSES[name]
          end = close + 1
        } else if (pattern.startsWith('[.', end) || pattern.startsWith('[=', end)) throw refuse('a collating element')
        else if (pattern[end] === '[' || pattern[end] === '\\') body += `\\${pattern[end]}`
        else body += pattern[end]
      }
      if (end >= pattern.length) throw refuse('a bracket that never closes')
      source += `[${body}]`
      at = end
    } else source += c
  }
  // `s`, since in git's expressions `.` matches a \r, and the lines searched never hold a \n.
  return new RegExp(source, 's')
}

/** Apple's servers, which iOS reads a site's association file from (README, "Sign-in with one tap", step 2). */
export const appleServers: AppleLookup = async (host) => {
  try {
    const response = await fetch(`https://app-site-association.cdn-apple.com/a/v1/${host}`, { signal: AbortSignal.timeout(15_000) })
    return { status: response.status, body: await response.text() }
  } catch (error) {
    return { failed: error instanceof Error ? error.message : String(error) }
  }
}

/** The features an app should have and lacks, and those whose answer could not be read, each with why. */
/**
 * How many font sizes an app's shipped code and styles set in pixels, which stay the same size when someone picks a
 * larger Text size, and the file with the most, for the apps report's page (README, "Text size", says how to move
 * them). A search, not a compiler: it counts `fontSize: 13`, `fontSize: '13px'`, `font-size: 13px`, `fontSize={13}`
 * and a `font:` shorthand in pixels, and leaves out zero, rem, a size in a variable, and a `fontSize` straight inside a
 * `typography: {` block, a MUI theme's base size, which MUI turns into rem; one in a variant inside it, such as `body1`,
 * stays in pixels and is counted. Built files are left out with the tests.
 */
export function pixelFontSizes(app: Landed): { count: number; most: string | null } {
  const shipped = pathspecMatcher([...SHIPPED, ':(glob)**/*.css', ':(exclude,glob)**/dist/**', ':(exclude,glob)**/build/**'])
  let count = 0
  let most: { file: string; count: number } | null = null
  for (const file of app.tracked.filter(shipped)) {
    const text = app.show(file)
    let here = 0
    for (const [form, pattern] of PIXEL_FONT_SIZES) {
      for (const match of text.matchAll(pattern)) {
        if (Number(match.slice(1).find((group) => group !== undefined && /^\d*\.?\d+$/.test(group))) === 0) continue
        if (form === 'property' && /typography\s*:\s*\{[^{}]*$/.test(text.slice(Math.max(0, match.index - 200), match.index))) continue
        here++
      }
    }
    count += here
    if (here && (!most || here > most.count)) most = { file, count: here }
  }
  return { count, most: most?.file ?? null }
}

/** Each form of a font size in pixels, its number the first group that is one. */
const PIXEL_FONT_SIZES: [string, RegExp][] = [
  // fontSize: 13, fontSize: '13px': a bare number is pixels to MUI and to React's style.
  ['property', /\bfontSize\s*:\s*(?:(\d*\.?\d+)|(['"`])(\d*\.?\d+)px\2)\s*(?=[,}\n;)])/g],
  ['css', /\bfont-size\s*:\s*(\d*\.?\d+)px\b/g],
  ['attribute', /\bfontSize=(?:\{\s*(\d*\.?\d+)\s*\}|["'](\d*\.?\d+)(?:px)?["'])/g],
  ['shorthand', /\bfont\s*:\s*['"`]?[^;'"`\n{}]*?\b(\d*\.?\d+)px/g],
]

export async function featuresOf(app: Landed, apple: AppleLookup): Promise<{ lacks: string[]; unknown: string[] }> {
  const lacks: string[] = []
  const unknown: string[] = []
  for (const entry of FEATURES) {
    if (!entry.appliesTo(app)) continue
    const verdict = await entry.present(app, apple)
    if (verdict === 'lacks') lacks.push(entry.feature)
    else if (verdict === 'has') continue
    else if ('lacks' in verdict) lacks.push(`${entry.feature} (${verdict.lacks})`)
    else unknown.push(`${entry.feature}: ${verdict.unknown}`)
  }
  return { lacks, unknown }
}
