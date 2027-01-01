// The entries of scripts/kit-features.ts after one-tap sign-in (test/kit-features.test.ts), each read from made-up
// apps on both sides of it and one it does not apply to, laid out as the kit's apps are. The apps are held in
// memory: test/kit-features-landed.test.ts holds the read of a real repository. None of them asks Apple's servers.
import { describe, expect, test } from 'bun:test';
import { FEATURES, landedFrom } from '../scripts/kit-features.ts';

/** One entry's answer for a made-up app holding these files: has, lacks, or not asked when it does not apply. */
async function verdict(feature: string, files: Record<string, string>) {
  const entry = FEATURES.find((each) => each.feature === feature);
  if (!entry) throw new Error(`no entry named ${feature}`);
  const paths = Object.keys(files).sort((one, other) => Buffer.compare(Buffer.from(one), Buffer.from(other)));
  const landed = landedFrom(paths.map((path) => ({ path, mode: '100644', type: 'blob', id: path })), (id) => Buffer.from(files[id]!));
  return entry.appliesTo(landed) ? await entry.present(landed, async () => ({ failed: 'these entries never ask Apple' })) : 'not asked';
}

test('a server with Clerk on it has the kit decide hosted sign-in, as Friends and Family does, not a switch of its own, as Getter has', async () => {
  const HOSTED = 'hosted sign-in decided by the kit';
  const kit = "import { clerkServerSignIn } from 'app-kit/authentication/clerk/server';\nconst signIn = clerkServerSignIn({ env: process.env, port });\n";
  expect(await verdict(HOSTED, { 'server/index.ts': `import { getAuth } from '@clerk/hono';\n${kit}` })).toBe('has');
  const own = "import { createClerkClient } from '@clerk/backend';\nconst bypassAuth = process.env.DEV_BYPASS_AUTH === 'true';\n";
  expect(await verdict(HOSTED, { 'server/start.ts': own })).toBe('lacks');
  expect(await verdict(HOSTED, { 'apps/cloud/src/index.ts': "import { clerkMiddleware } from \"@hono/clerk-auth\";\n" })).toBe('lacks');
  // Clerk only in a test, or only on the page, is not a server with Clerk on it.
  expect(await verdict(HOSTED, { 'server/app.test.ts': "import { clerkMiddleware } from '@clerk/hono';\n", 'client/src/main.tsx': "import { ClerkProvider } from '@clerk/react';\n" })).toBe('not asked');
});

test("a server on the kit's listen and on Railway sets the draining time as Railway's variable, never in railway.json", async () => {
  const DRAINING = "Railway's draining time set for the kit's clean stop";
  const server = { 'server/index.ts': "import { listen } from 'app-kit/server/start';\nlisten(app, { onStop: () => db.close() });\n" };
  const settings = (env: string) => `import { defineRailway, project, service } from 'railway/iac';\nexport default defineRailway(() => project('app', { resources: [service('web', { healthcheck: '/api/health', env: { ${env} } })] }));\n`;
  expect(await verdict(DRAINING, { ...server, '.railway/railway.ts': settings("RAILWAY_DEPLOYMENT_DRAINING_SECONDS: '10'") })).toBe('has');
  expect(await verdict(DRAINING, { ...server, 'apps/cloud/.railway/railway.ts': settings('"RAILWAY_DEPLOYMENT_DRAINING_SECONDS": "10"') })).toBe('has');
  expect(await verdict(DRAINING, { ...server, 'railway.json': '{}\n', 'README.md': 'Railway waits for the clean stop: RAILWAY_DEPLOYMENT_DRAINING_SECONDS=10.\n' })).toBe('has');
  expect(await verdict(DRAINING, { ...server, 'scripts/railway-settings.ts': "await setVariable({ RAILWAY_DEPLOYMENT_DRAINING_SECONDS: '10' });\n" })).toBe('has');
  // Railway stops reading railway.json and railway.toml on 2026-12-01, so a draining time there is none.
  expect(await verdict(DRAINING, { ...server, 'railway.json': '{ "deploy": { "healthcheckPath": "/api/health", "drainingSeconds": 10 } }\n' })).toBe('lacks');
  expect(await verdict(DRAINING, { ...server, 'railway.toml': '[deploy]\ndrainingSeconds = 10\n' })).toBe('lacks');
  expect(await verdict(DRAINING, { ...server, '.railway/railway.ts': settings("RAILWAY_DEPLOYMENT_DRAINING_SECONDS: '0'") })).toBe('lacks');
  expect(await verdict(DRAINING, { ...server, '.railway/railway.ts': settings("NODE_ENV: 'production'") })).toBe('lacks');
  // On this machine only, with no Railway settings, nothing waits for it.
  expect(await verdict(DRAINING, server)).toBe('not asked');
  expect(await verdict(DRAINING, { 'server/index.ts': "import { appServer } from 'app-kit/server/start';\nBun.serve({ fetch: app.fetch });\n", 'railway.json': '{}\n' })).toBe('not asked');
});

test("an app on railway.json or railway.toml moves its settings to Railway's settings file before Railway stops reading them", async () => {
  const SETTINGS = "Railway's settings in .railway/railway.ts";
  const file = "import { defineRailway, project, service } from 'railway/iac';\nexport default defineRailway(() => project('app', { resources: [service('web')] }));\n";
  expect(await verdict(SETTINGS, { 'railway.json': '{ "deploy": { "preDeployCommand": "bun run db:migrate" } }\n' })).toBe('lacks');
  expect(await verdict(SETTINGS, { 'railway.toml': '[build]\nbuildCommand = "bun run build"\n' })).toBe('lacks');
  expect(await verdict(SETTINGS, { 'apps/cloud/railway.json': '{}\n' })).toBe('lacks');
  // Half moved: the new file written beside the old one, which Railway still reads until the cutoff.
  expect(await verdict(SETTINGS, { 'railway.json': '{}\n', '.railway/railway.ts': file })).toBe('lacks');
  expect(await verdict(SETTINGS, { '.railway/railway.ts': file })).toBe('has');
  // Settings set through Railway's API by a script of the app's own, as Sightline's are, or no Railway at all.
  expect(await verdict(SETTINGS, { 'scripts/railway-settings.ts': 'await setSettings();\n' })).toBe('not asked');
  expect(await verdict(SETTINGS, { 'server/index.ts': 'export {};\n' })).toBe('not asked');
});

test('a Hono server starts from appServer, its routers made with new Hono() or not', async () => {
  const APP_SERVER = "server started with the kit's appServer";
  const routes = { 'server/routes/items.ts': "import { Hono } from 'hono';\nexport const itemRoutes = new Hono();\n" };
  expect(await verdict(APP_SERVER, { ...routes, 'server/app.ts': "import { appServer } from 'app-kit/server/start';\nexport const app = appServer({ service: 'app' });\n" })).toBe('has');
  expect(await verdict(APP_SERVER, { 'server/app.ts': "import { Hono } from 'hono';\nconst app = new Hono<AppEnv>();\n" })).toBe('lacks');
  expect(await verdict(APP_SERVER, { 'server/app.test.ts': "const app = new Hono();\n", 'src/main.tsx': 'render();\n' })).toBe('not asked');
});

test("serveBuiltPage comes with Vite's build manifest, wherever the Vite config is", async () => {
  const MANIFEST = "Vite's build manifest for serveBuiltPage";
  const server = { 'server/index.ts': "const page = serveBuiltPage(join(import.meta.dir, '../client/dist'));\n" };
  expect(await verdict(MANIFEST, { ...server, 'client/vite.config.ts': 'export default defineConfig({ build: { manifest: true } });\n' })).toBe('has');
  expect(await verdict(MANIFEST, { ...server, 'client/vite.config.ts': "export default defineConfig({ build: { outDir: 'dist' } });\n" })).toBe('lacks');
  expect(await verdict(MANIFEST, { 'client/vite.config.ts': 'export default defineConfig({});\n' })).toBe('not asked');
});

test("a project with bun tests names the kit's start-up file, not a copy of its own", async () => {
  const START_UP = "the kit's test start-up file";
  const tests = { 'server/app.test.ts': "import { expect, test } from 'bun:test';\n" };
  expect(await verdict(START_UP, { ...tests, 'bunfig.toml': '[test]\npreload = ["app-kit/testing/start-up"]\n' })).toBe('has');
  expect(await verdict(START_UP, { ...tests, 'apps/client/bunfig.toml': '[test]\npreload = ["app-kit/testing/start-up", "../../test-setup.ts"]\n' })).toBe('has');
  expect(await verdict(START_UP, { ...tests, 'bunfig.toml': '[test]\npreload = ["./scripts/test-preload.ts"]\n' })).toBe('lacks');
  expect(await verdict(START_UP, tests)).toBe('lacks');
  expect(await verdict(START_UP, { 'src/main.ts': 'run();\n' })).toBe('not asked');
});

test("an app with browser tests names the kit's clock check in their settings, alone, before its own setup or called from it", async () => {
  const BROWSER = 'browser tests that wait for the clock refused before they run';
  const config = (setup: string) => ({ 'playwright.config.ts': `import { defineConfig } from '@playwright/test';\nexport default defineConfig({ testDir: 'e2e',${setup} });\n` });
  expect(await verdict(BROWSER, config(" globalSetup: 'app-kit/testing/clock-waits/playwright'"))).toBe('has');
  expect(await verdict(BROWSER, config(" globalSetup: ['app-kit/testing/clock-waits/playwright', './e2e/global-setup.ts']"))).toBe('has');
  expect(await verdict(BROWSER, config(" testMatch: '**/*.e2e.ts', globalSetup: 'app-kit/testing/clock-waits/playwright', testIgnore: '**/*.slow.ts'"))).toBe('has');
  const own = (text: string, setup = './e2e/global-setup.ts') => ({ ...config(` globalSetup: '${setup}'`), 'e2e/global-setup.ts': text });
  const imported = "import refuseClockWaits from 'app-kit/testing/clock-waits/playwright';\n";
  expect(await verdict(BROWSER, own(`${imported}export default async (config) => {\n  await refuseClockWaits(config);\n};\n`))).toBe('has');
  expect(await verdict(BROWSER, own(`${imported}export default async (config) => {\n  await refuseClockWaits(config);\n};\n`, './e2e/global-setup'))).toBe('has');
  expect(await verdict(BROWSER, own("export { default } from 'app-kit/testing/clock-waits/playwright';\n"))).toBe('has');
  // Imported and never called, called in a file no configuration names, or commented out: nothing is refused.
  expect(await verdict(BROWSER, own(imported))).toBe('lacks');
  expect(await verdict(BROWSER, own(`${imported}export default (config) => refuseClockWaits(config);\n`, './e2e/other-setup.ts'))).toBe('lacks');
  expect(await verdict(BROWSER, config("\n  // globalSetup: 'app-kit/testing/clock-waits/playwright',\n "))).toBe('lacks');
  expect(await verdict(BROWSER, config(" globalSetup: './e2e/global-setup.ts'"))).toBe('lacks');
  expect(await verdict(BROWSER, { 'client/e2e/playwright.config.ts': 'export default {};\n' })).toBe('lacks');
  expect(await verdict(BROWSER, { 'server/app.test.ts': "import { test } from 'bun:test';\n" })).toBe('not asked');
});

test("an app with oxlint turns the clock rule on, not the plugin alone; one with no lint is not asked", async () => {
  const LINT = 'a wait for the clock refused by lint';
  const lint = (rules: object) => ({ '.oxlintrc.json': JSON.stringify({ jsPlugins: ['app-kit/testing/clock-waits/oxlint'], rules }, null, 2) });
  expect(await verdict(LINT, lint({ 'app-kit/clock-waits': 'error' }))).toBe('has');
  expect(await verdict(LINT, lint({}))).toBe('lacks');
  expect(await verdict(LINT, lint({ 'app-kit/clock-waits': 'off' }))).toBe('lacks');
  expect(await verdict(LINT, { 'client/.oxlintrc.json': '{ "rules": {} }\n' })).toBe('lacks');
  expect(await verdict(LINT, { 'package.json': '{ "name": "demo" }\n' })).toBe('not asked');
});

test('a Drizzle schema on Postgres is opened with openDb; one on SQLite is not asked', async () => {
  const OPEN_DB = "Postgres opened with the kit's openDb";
  const schema = { 'server/db/schema.ts': "import { pgTable, text } from 'drizzle-orm/pg-core';\n" };
  expect(await verdict(OPEN_DB, { ...schema, 'server/db/index.ts': "import { openDb } from 'app-kit/server/postgres';\n" })).toBe('has');
  expect(await verdict(OPEN_DB, { ...schema, 'server/db/index.ts': "import { drizzle } from 'drizzle-orm/postgres-js';\n" })).toBe('lacks');
  expect(await verdict(OPEN_DB, { 'server/db/schema.ts': "import { sqliteTable } from 'drizzle-orm/sqlite-core';\n" })).toBe('not asked');
});

test("with the sign-in gate, an error boundary has the placeholder, however its tag is written", async () => {
  const PLACEHOLDER = "the error boundary's placeholder";
  const gate = '<SignInGate provider={provider} placeholder={<Wordmark />} waitForFirstDraw>\n';
  expect(await verdict(PLACEHOLDER, { 'client/src/main.tsx': `<ErrorBoundary placeholder={<Wordmark />}>\n${gate}` })).toBe('has');
  // Another attribute holding a tag comes first, and the tag runs over lines.
  expect(await verdict(PLACEHOLDER, { 'src/main.tsx': `<ErrorBoundary\n  fallback={<Crash />}\n  placeholder={<Placeholder />}\n>\n${gate}` })).toBe('has');
  // One boundary with it is enough: an inner one around a part of the page needs none.
  expect(await verdict(PLACEHOLDER, { 'src/main.tsx': `<ErrorBoundary placeholder={<Wordmark />}>\n${gate}`, 'src/Panel.tsx': '<ErrorBoundary>\n' })).toBe('has');
  expect(await verdict(PLACEHOLDER, { 'client/src/main.tsx': `<ErrorBoundary>\n<SignInGate>\n` })).toBe('lacks');
  // A placeholder on something nested inside the boundary is not the boundary's.
  expect(await verdict(PLACEHOLDER, { 'client/src/main.tsx': `<ErrorBoundary fallback={crash}>\n${gate}` })).toBe('lacks');
  expect(await verdict(PLACEHOLDER, { 'client/src/App.tsx': '<ErrorBoundary>\n' })).toBe('not asked');
});

describe('an app with the sign-in gate draws its name before the code, in one picture or two, never a blank page', () => {
  const NAME = 'the name drawn before the code, never a blank page';
  const page = (style: string, head = '') => `<!doctype html><html><head>${head}<style>${style}</style></head><body><div id="root"></div></body></html>\n`;
  const one = "#root:empty::before {\n  content: 'Shop';\n  padding-top: 20vh;\n}\n";
  const two = "html:not([data-signed-in-before]) #root:empty::before { content: 'Shop'; padding-top: 20vh; }\nhtml[data-signed-in-before] #root:empty::before { content: 'Shop'; padding: 12px 16px; }\n";
  const gate = (props = '') => `import { SignInGate } from 'app-kit/web';\n<SignInGate provider={provider} placeholder={<Wordmark />}${props} signedOut={<Home />}>\n`;
  const firstPaint = { 'vite.config.ts': "import { firstPaint } from 'app-kit/web/first-paint';\nplugins: [firstPaint({ schemes })]\n" };
  const renamed = "import { SignInGate as KitSignInGate } from 'app-kit/web';\n<KitSignInGate provider={provider} whileReturning={<BarName />}>\n";

  test("one picture, or two with the bar's picture given to the gate and the mark set", async () => {
    // One picture, held by the gate until the screen draws, as Getter's: right for a screen that never shows the name.
    expect(await verdict(NAME, { 'client/index.html': page(one), 'client/src/main.tsx': gate() })).toBe('has');
    // Two, with the bar's picture given to the gate and the mark set by firstPaint, or by the page's own line.
    expect(await verdict(NAME, { 'index.html': page(two), 'src/main.tsx': gate(' whileReturning={<BarName />}'), ...firstPaint })).toBe('has');
    const ownLine = "<script>try { if (localStorage.getItem('app-kit.signedIn') === '1') document.documentElement.setAttribute('data-signed-in-before', '') } catch {}</script>";
    expect(await verdict(NAME, { 'client/index.html': page(two, ownLine), 'client/src/main.tsx': gate(' whileReturning={<BarName />}') })).toBe('has');
    // The gate under another name, as Timescale renders it, read wherever the setting is.
    expect(await verdict(NAME, { 'index.html': page(two), 'src/Gate.tsx': renamed, ...firstPaint })).toBe('has');
  });

  test('nothing before the code, or a blank page while sign-in loads', async () => {
    // Nothing before the code, as Matter, or nothing at all.
    expect(await verdict(NAME, { 'index.html': page('body { margin: 0; }'), 'src/main.tsx': gate() })).toBe('lacks');
    expect(await verdict(NAME, { 'index.html': page('#root:empty::before { max-width: 560px; }'), 'src/main.tsx': gate() })).toBe('lacks');
    // A blank page while sign-in loads, as Timescale's, under its renamed gate.
    expect(await verdict(NAME, { 'client/index.html': page(one), 'client/src/SignInGate.tsx': renamed.replace('{<BarName />}', '{null}') })).toBe('lacks');
  });

  test("the bar's picture with no picture for the gate, or with nothing to set the mark", async () => {
    // The bar's picture with no picture for the gate, so the name jumps twice, or with nothing to set the mark.
    expect(await verdict(NAME, { 'index.html': page(two), 'src/main.tsx': gate(), ...firstPaint })).toBe('lacks');
    expect(await verdict(NAME, { 'index.html': page(two), 'src/main.tsx': gate(' whileReturning={<BarName />}') })).toBe('lacks');
  });

  test('a picture that draws nothing for one kind of browser', async () => {
    // Two rules, one of which draws nothing: that kind of browser opens blank.
    const barWithoutName = "html:not([data-signed-in-before]) #root:empty::before { content: 'Shop'; padding-top: 20vh; }\nhtml[data-signed-in-before] #root:empty::before { padding: 12px 16px; }\nhtml[data-signed-in-before] #root:empty::after { content: ''; }\n";
    const homeWithoutName = "html:not([data-signed-in-before]) #root:empty::before { padding-top: 20vh; }\nhtml[data-signed-in-before] #root:empty::before { content: 'Shop'; padding: 12px 16px; }\n";
    expect(await verdict(NAME, { 'index.html': page(barWithoutName), 'src/main.tsx': gate(' whileReturning={<BarName />}'), ...firstPaint })).toBe('lacks');
    expect(await verdict(NAME, { 'index.html': page(homeWithoutName), 'src/main.tsx': gate(' whileReturning={<BarName />}'), ...firstPaint })).toBe('lacks');
    // A rule whose content draws nothing, '' or none, is no name either.
    for (const nothing of ["''", 'none']) {
      const blankBar = two.replace("html[data-signed-in-before] #root:empty::before { content: 'Shop';", `html[data-signed-in-before] #root:empty::before { content: ${nothing};`);
      expect(await verdict(NAME, { 'index.html': page(blankBar), 'src/main.tsx': gate(' whileReturning={<BarName />}'), ...firstPaint })).toBe('lacks');
    }
    // A picture only for a browser not signed in last time, and none for one that was, which then opens blank.
    expect(await verdict(NAME, { 'index.html': page("html:not([data-signed-in-before]) #root:empty::before { content: 'Shop'; }\n"), 'src/main.tsx': gate(), ...firstPaint })).toBe('lacks');
  });

  test('an app without the gate is not asked', async () => {
    expect(await verdict(NAME, { 'index.html': page(one), 'src/main.tsx': "import { request } from 'app-kit/web';\n" })).toBe('not asked');
  });
});

test('a page that draws the name before the code has no body tag before its root, with the gate or without', async () => {
  const NO_FRAME = 'no blank frame between the body and the name';
  const style = "<style>#root:empty::before { content: 'Shop'; }</style>";
  const head = `<!doctype html><html><head>${style}</head>`;
  const root = '<div id="root"></div><script type="module" src="/src/main.tsx"></script>';
  // A comment that names the tag, as an app's saying why it left it out, is not one.
  expect(await verdict(NO_FRAME, { 'client/index.html': `${head}\n<!-- the root's tag makes the body -->\n${root}</html>\n` })).toBe('has');
  expect(await verdict(NO_FRAME, { 'client/index.html': `${head}\n<!-- no <body> here -->\n${root}</html>\n` })).toBe('has');
  // The guide's page until now, with the gate or without: AI Buddy draws the name with no gate.
  expect(await verdict(NO_FRAME, { 'index.html': `${head}<body>\n${root}</body></html>\n`, 'src/main.tsx': "import { SignInGate } from 'app-kit/web';\n" })).toBe('lacks');
  expect(await verdict(NO_FRAME, { 'client/index.html': `${head}<BODY class="app">${root}</BODY></html>\n` })).toBe('lacks');
  // Any other element, or text, before the root makes the body there too; a script or a style goes into the head.
  expect(await verdict(NO_FRAME, { 'index.html': `${head}\n<div id="portal"></div>\n${root}</html>\n` })).toBe('lacks');
  expect(await verdict(NO_FRAME, { 'index.html': `${head}\nLoading\n${root}</html>\n` })).toBe('lacks');
  expect(await verdict(NO_FRAME, { 'index.html': `${head}\n<script>window.started = Date.now()</script>\n<link rel="preload" href="/a.js">\n${root}</html>\n` })).toBe('has');
  // A page that draws no name has nothing to paint between the body and it.
  expect(await verdict(NO_FRAME, { 'index.html': `<!doctype html><html><head></head><body>${root}</body></html>\n` })).toBe('not asked');
});

test("a server calling Google's APIs with a grant reads the answers through the kit; fonts, Books and scope names are not calls", async () => {
  const GOOGLE = "Google's answers read by the kit";
  const gmail = "const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';\n";
  expect(await verdict(GOOGLE, { 'server/gmail.ts': `import { readGoogleResponse } from 'app-kit/server/google';\n${gmail}` })).toBe('has');
  expect(await verdict(GOOGLE, { 'server/gmail.ts': gmail })).toBe('lacks');
  expect(await verdict(GOOGLE, { 'server/calendar.ts': "const API = 'https://www.googleapis.com/calendar/v3';\n" })).toBe('lacks');
  expect(await verdict(GOOGLE, { 'server/sign-in.ts': "const TOKEN_URL = 'https://oauth2.googleapis.com/token';\n" })).toBe('lacks');
  const notCalls = {
    'server/layout.ts': "const FONTS = 'https://fonts.googleapis.com/css2?family=Figtree';\n",
    'server/covers.ts': 'fetch(`https://www.googleapis.com/books/v1/volumes?${q}`);\n',
    'shared/scopes.ts': "export const SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';\n",
    'extension/lib/google.js': 'export const USERINFO_URL = "https://www.googleapis.com/oauth2/v3/userinfo";\n',
  };
  expect(await verdict(GOOGLE, notCalls)).toBe('not asked');
});

test("a server that asks Claude does it through the kit's askModel; one naming no model is not asked", async () => {
  const ASK = "Claude asked through the kit's askModel";
  const sdk = "import Anthropic from '@anthropic-ai/sdk';\nconst client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });\n";
  expect(await verdict(ASK, { 'server/analyze.ts': sdk })).toBe('lacks');
  expect(await verdict(ASK, { 'server/rank.ts': "import { anthropic } from '@ai-sdk/anthropic';\n" })).toBe('lacks');
  expect(await verdict(ASK, { 'server/index.ts': "const on = Boolean(process.env.ANTHROPIC_API_KEY);\n" })).toBe('lacks');
  // One call moved is enough: a conversation with tools stays on the app's own client.
  expect(await verdict(ASK, { 'server/agent.ts': sdk, 'server/draft.ts': "import { askModel } from 'app-kit/server/ask-model';\n" })).toBe('has');
  expect(await verdict(ASK, { 'server/analyze.test.ts': sdk, 'server/index.ts': 'export {};\n' })).toBe('not asked');
});

test('an iPhone app on MUI keeps its fields from zooming with the kit; a web app alone is not asked', async () => {
  const ZOOM = 'fields that never zoom on the iPhone';
  const iphone = { 'src-tauri/gen/apple/app_iOS/app_iOS.entitlements': '<plist/>\n' };
  expect(await verdict(ZOOM, { ...iphone, 'src/theme.ts': "import { createTheme } from '@mui/material/styles';\nimport { fieldsNeverZoom } from 'app-kit/web';\n" })).toBe('has');
  expect(await verdict(ZOOM, { ...iphone, 'src/SignIn.tsx': "import { TextField } from '@mui/material';\nconst field = { fontSize: FIELD_FONT_SIZE };\n" })).toBe('has');
  // Sixteen pixels by hand stops the zoom but no longer grows with Text Size.
  expect(await verdict(ZOOM, { ...iphone, 'src/theme.ts': "import { createTheme } from '@mui/material/styles';\nconst input = { fontSize: 16 };\n" })).toBe('lacks');
  expect(await verdict(ZOOM, { 'src/theme.ts': "import { createTheme } from '@mui/material/styles';\n" })).toBe('not asked');
});

test("an app on the kit's theme with the Text size row has the Appearance row; one with its own dark mark, or its own theme, is not asked", async () => {
  const APPEARANCE = 'an Appearance row beside Text size';
  const theme = "import { lookTheme } from 'app-kit/web';\nexport const theme = lookTheme({ name: 'plain' });\n";
  const rows = (also: string) => `import { TextSizeSetting${also} } from 'app-kit/web';\nexport const Display = () => <List>${also ? '<AppearanceSetting />' : ''}<TextSizeSetting /></List>;\n`;
  expect(await verdict(APPEARANCE, { 'client/src/theme.ts': theme, 'client/src/Settings.tsx': rows(', AppearanceSetting') })).toBe('has');
  expect(await verdict(APPEARANCE, { 'client/src/theme.ts': theme, 'client/src/Settings.tsx': rows('') })).toBe('lacks');
  // A switch of the app's own that calls MUI's setMode for something else, as Lifeform's Enjoy and Learn do, is not the row.
  expect(await verdict(APPEARANCE, { 'client/src/theme.ts': theme, 'client/src/Settings.tsx': rows(''), 'client/src/Mode.tsx': "const { setMode } = useLearnMode();\nsetMode('learn');\n" })).toBe('lacks');
  // Its own dark mark, as Checkpoint keys its own times of day to, draws dark its own way.
  const ownMark = "import { lookTheme } from 'app-kit/web';\nexport const theme = lookTheme({ name: 'plain' }, { cssVariables: { colorSchemeSelector: '[data-scheme=\"%s\"]' } });\n";
  expect(await verdict(APPEARANCE, { 'client/src/theme.ts': ownMark, 'client/src/Settings.tsx': rows('') })).toBe('not asked');
  // A theme of its own, dark only, as metamax's is, and the kit's Text size row.
  expect(await verdict(APPEARANCE, { 'client/src/theme.ts': "export const theme = createTheme({ palette: { mode: 'dark' } });\n", 'client/src/Settings.tsx': rows('') })).toBe('not asked');
  // The row's name only in a test is not the row.
  expect(await verdict(APPEARANCE, { 'client/src/theme.ts': theme, 'client/src/Settings.tsx': rows(''), 'client/src/Settings.test.tsx': "import { AppearanceSetting } from 'app-kit/web';\n" })).toBe('lacks');
});

test("an app with the kit's new-deploy line that moves between screens in place loads a waiting build at a move; one whose every move loads a page is not asked", async () => {
  const MOVE = 'a waiting new build loaded at a move to another screen';
  const line = { 'src/Bar.tsx': "import { UpdateLine } from 'app-kit/tauri/window';\nexport const Bar = () => <UpdateLine appName=\"Atlas\" scheme=\"com.example.atlas\" />;\n" };
  const own = "const navigate = (href: string) => {\n  window.history.pushState(null, '', href);\n";
  expect(await verdict(MOVE, { ...line, 'src/App.tsx': `import { loadWaitingBuild } from 'app-kit/web';\n${own}  if (loadWaitingBuild()) return;\n  setAddress(href);\n};\n` })).toBe('has');
  expect(await verdict(MOVE, { ...line, 'src/App.tsx': `${own}  setAddress(href);\n};\n` })).toBe('lacks');
  // A router among an app's dependencies moves in place, however its links are written: here a Link over several
  // lines in a client folder, with the kit's line drawn by the hook.
  const dependsOn = (router: string) => ({ 'client/package.json': `{ "dependencies": { "${router}": "^7.18.1", "app-kit": "github:worktron/app-kit#v0.86.0" } }\n` });
  const row = "import { useNewBuild } from 'app-kit/web';\nimport { Link } from 'react-router-dom';\nexport const Row = () => (\n  <Link\n    to=\"/later\"\n    className=\"row\"\n  >\n    Later\n  </Link>\n);\n";
  expect(await verdict(MOVE, { ...dependsOn('react-router-dom'), 'client/src/Row.tsx': row })).toBe('lacks');
  expect(await verdict(MOVE, { ...line, ...dependsOn('@solidjs/router') })).toBe('lacks');
  // The same Link with no router among the dependencies is not one the report can tell moves in place.
  expect(await verdict(MOVE, { 'client/package.json': '{ "dependencies": { "@mui/material": "^9.0.0" } }\n', 'client/src/Row.tsx': row })).toBe('not asked');
  // Every move a page load: the browser already fetches the newest page.
  expect(await verdict(MOVE, { ...line, 'src/Menu.tsx': 'export const Menu = () => <a href="/later">Later</a>;\n' })).toBe('not asked');
  // MUI's Link is a plain link too, whose every move loads a page.
  expect(await verdict(MOVE, { ...line, 'src/Menu.tsx': "import { Link } from '@mui/material';\nexport const Menu = () => <Link href=\"/later\">Later</Link>;\n" })).toBe('not asked');
  // Moves in place but no line of the kit's: nothing found to load.
  expect(await verdict(MOVE, { 'src/App.tsx': `${own}  setAddress(href);\n};\n` })).toBe('not asked');
});


test('an app on the sign-in gate that still places the update line by hand is named with where; one with no gate, or none placed, is not asked', async () => {
  const GATE = 'the update line drawn by the sign-in gate';
  const main = "import { SignInGate } from 'app-kit/web';\nexport const Root = () => <SignInGate provider={provider} placeholder={null} signedOut={null} updateLine={{ scheme: null }}><App /></SignInGate>;\n";
  const placed = "import { UpdateLine } from 'app-kit/tauri/window';\nexport const Bar = () => <UpdateLine appName=\"Atlas\" scheme=\"com.example.atlas\" />;\n";
  const deploy = "import { NewBuildLine } from 'app-kit/web';\nexport const Page = () => (\n  <main>\n    <NewBuildLine appName=\"Atlas\" />\n  </main>\n);\n";
  expect(await verdict(GATE, { 'src/main.tsx': main, 'src/Bar.tsx': placed, 'src/Page.tsx': deploy })).toEqual({ lacks: 'placed by hand in src/Bar.tsx, src/Page.tsx' });
  // The gate draws it and nothing else places it.
  expect(await verdict(GATE, { 'src/main.tsx': main, 'src/App.tsx': 'export const App = () => <main />;\n' })).toBe('not asked');
  // An app with no gate places the line once, and its placed line pins itself.
  expect(await verdict(GATE, { 'src/App.tsx': placed })).toBe('not asked');
  // A line named only in a test is not placed.
  expect(await verdict(GATE, { 'src/main.tsx': main, 'src/Bar.test.tsx': placed })).toBe('not asked');
});

test('an app on the kit with a privacy or terms address writes them at build and has its server send them', async () => {
  const PUBLIC = 'public pages sent as finished HTML';
  const app = {
    'client/src/main.tsx': "import { SignInGate } from 'app-kit/web';\nconst PUBLIC_PAGES = { '/privacy': Privacy, '/terms': Terms };\n",
  };
  const built = {
    ...app,
    'scripts/public-pages.tsx': "import { writePublicPages } from 'app-kit/web/public-pages';\nawait writePublicPages({ folder: 'dist', appName: 'shop', pages });\n",
    'server/app.ts': "const page = serveBuiltPage('dist', { publicPages: true });\n",
  };
  expect(await verdict(PUBLIC, built)).toBe('has');
  expect(await verdict(PUBLIC, app)).toBe('lacks');
  // Written at build but never sent: the server still answers /privacy with the empty index page.
  expect(await verdict(PUBLIC, { ...built, 'server/app.ts': "const page = serveBuiltPage('dist');\n" })).toBe('lacks');
  expect(await verdict(PUBLIC, { 'client/src/Footer.tsx': "import { RowLink } from 'app-kit/web';\n<a href=\"/terms\">Terms</a>;\n", 'server/app.ts': 'serveBuiltPage(dist);\n' })).toBe('lacks');
  // A privacy page in an app not on the kit's web part, or none at all.
  expect(await verdict(PUBLIC, { 'src/App.tsx': "const routes = ['/privacy'];\n" })).toBe('not asked');
  expect(await verdict(PUBLIC, { 'client/src/main.tsx': "import { SignInGate } from 'app-kit/web';\n" })).toBe('not asked');
});

test("a window onto the site opens on the kit's start page, not straight on the site, and a shell with its own bundled page is not asked", async () => {
  const START = "the window opens on the kit's start page";
  const cargo = { 'src-tauri/Cargo.toml': 'tauri-plugin-app-kit-window = { path = "../node_modules/app-kit/tauri/window/plugin" }\n' };
  // Argon's and Getter's shells, before.
  const direct = 'let window = site.window(app, WebviewUrl::External(site.address().clone())).build()?;\n';
  expect(await verdict(START, { ...cargo, 'src-tauri/src/lib.rs': direct })).toBe('lacks');
  expect(await verdict(START, { ...cargo, 'desktop/src-tauri/src/lib.rs': direct })).toBe('lacks');
  const onStartPage = 'let window = site.start_page_window(app, StartPage::new(Color(10, 14, 31, 255), Color(224, 226, 235, 255))).build()?;\n';
  expect(await verdict(START, { ...cargo, 'src-tauri/src/lib.rs': onStartPage })).toBe('has');
  // Timescale's own start page.
  expect(await verdict(START, { ...cargo, 'src-tauri/src/lib.rs': 'let window = site.window(app, WebviewUrl::App("index.html".into())).build()?;\n' })).toBe('not asked');
  // A Tauri app not on the window plugin.
  expect(await verdict(START, { 'src-tauri/Cargo.toml': 'tauri = "2"\n', 'src-tauri/src/lib.rs': direct })).toBe('not asked');
});

test("a Mac app that opens on the kit's start page opens at login from the kit's Settings window, and one whose bundle is its site is not asked", async () => {
  const OPEN_AT_LOGIN = 'opens at login on the Mac, from Settings';
  const cargo = { 'src-tauri/Cargo.toml': 'tauri-plugin-app-kit-window = { path = "../node_modules/app-kit/tauri/window/plugin" }\n' };
  const onStartPage = { 'src-tauri/tauri.conf.json': '{ "build": { "frontendDist": "../node_modules/app-kit/tauri/window/start" } }\n' };
  // Matter's shell, before and after.
  const before = 'let menu = AppMenu::new().sign_out().commit(COMMIT).build(app)?;\n';
  const after = 'let menu = AppMenu::new().settings_window().sign_out().commit(COMMIT).build(app)?;\n';
  expect(await verdict(OPEN_AT_LOGIN, { ...cargo, ...onStartPage, 'src-tauri/src/lib.rs': before })).toBe('lacks');
  expect(await verdict(OPEN_AT_LOGIN, { ...cargo, ...onStartPage, 'src-tauri/src/lib.rs': after })).toBe('has');
  // The same window, with the switch on by default.
  const byDefault = 'let menu = AppMenu::new().open_at_login_by_default().sign_out().commit(COMMIT).build(app)?;\n';
  expect(await verdict(OPEN_AT_LOGIN, { ...cargo, ...onStartPage, 'src-tauri/src/lib.rs': byDefault })).toBe('has');
  // The autostart plugin is not counted.
  expect(
    await verdict(OPEN_AT_LOGIN, {
      'src-tauri/Cargo.toml': `${cargo['src-tauri/Cargo.toml']}tauri-plugin-autostart = "2"\n`,
      ...onStartPage,
      'src-tauri/src/lib.rs': before,
    }),
  ).toBe('lacks');
  // Argon's shell, whose bundle is its hosted site, so no settings page ships in it.
  const remote = { 'src-tauri/tauri.conf.json': '{ "build": { "frontendDist": "https://app.example.com" } }\n' };
  expect(await verdict(OPEN_AT_LOGIN, { ...cargo, ...remote, 'src-tauri/src/lib.rs': 'AppMenu::new().settings().sign_out().build(app)\n' })).toBe('not asked');
  // An iPhone shell on the start page, with no Mac menu.
  expect(await verdict(OPEN_AT_LOGIN, { ...cargo, ...onStartPage, 'src-tauri/src/lib.rs': 'let window = site.start_page_window(app, page).build()?;\n' })).toBe('not asked');
});

test("a desktop app on the window plugin with window-state leaves out the windows a page's popup opens, and one without window-state is not asked", async () => {
  const POPUPS = "window-state leaves out the windows a page's popup opens";
  const cargo = { 'src-tauri/Cargo.toml': 'tauri-plugin-app-kit-window = { path = "../node_modules/app-kit/tauri/window/plugin" }\n' };
  const before = 'let builder = builder.plugin(\n    tauri_plugin_window_state::Builder::new()\n        .with_state_flags(StateFlags::all() - StateFlags::VISIBLE)\n        .build(),\n);\n';
  const after = before.replace('.build()', '.with_filter(tauri_plugin_app_kit_window::keeps_window_state)\n        .build()');
  const imported = `use tauri_plugin_app_kit_window::keeps_window_state;\n${before.replace('.build()', '.with_filter(keeps_window_state)\n        .build()')}`;
  // A filter of the app's own that never names the kit's is not counted, since it does not move with the kit's labels.
  const own = before.replace('.build()', '.with_filter(|label| label == "main")\n        .build()');
  expect(await verdict(POPUPS, { ...cargo, 'src-tauri/src/lib.rs': before })).toBe('lacks');
  expect(await verdict(POPUPS, { ...cargo, 'src-tauri/src/lib.rs': after })).toBe('has');
  expect(await verdict(POPUPS, { ...cargo, 'src-tauri/src/lib.rs': imported })).toBe('has');
  expect(await verdict(POPUPS, { ...cargo, 'src-tauri/src/lib.rs': own })).toBe('lacks');
  // No window-state, and window-state with no window plugin.
  expect(await verdict(POPUPS, { ...cargo, 'src-tauri/src/lib.rs': 'let builder = builder.plugin(site.plugin());\n' })).toBe('not asked');
  expect(await verdict(POPUPS, { 'src-tauri/Cargo.toml': 'tauri = "2"\n', 'src-tauri/src/lib.rs': before })).toBe('not asked');
});

test('a Mac app on the window plugin finds in its page from Edit, by AppMenu or by find_items in a menu of its own, and an iPhone shell is not asked', async () => {
  const FIND = 'Find in page on the Mac, from Edit';
  const cargo = { 'src-tauri/Cargo.toml': 'tauri-plugin-app-kit-window = { path = "../node_modules/app-kit/tauri/window/plugin" }\n' };
  // A shell on AppMenu has Edit > Find once it takes the version.
  expect(await verdict(FIND, { ...cargo, 'src-tauri/src/lib.rs': 'let menu = AppMenu::new().settings_window().sign_out().commit(COMMIT).build(app)?;\n' })).toBe('has');
  // A shell that builds its own menu bar from the kit's zoom items, before and after it adds the find items.
  const ownMenu = 'let [actual, bigger, smaller] = zoom_items(app)?;\nlet view = SubmenuBuilder::new(app, "View").items(&[&actual, &bigger, &smaller]).build()?;\n';
  const withFind = `${ownMenu}let [find, next, previous] = find_items(app)?;\nlet edit = SubmenuBuilder::new(app, "Edit").copy().paste().separator().items(&[&find, &next, &previous]).build()?;\n`;
  expect(await verdict(FIND, { ...cargo, 'src-tauri/src/lib.rs': ownMenu })).toBe('lacks');
  expect(await verdict(FIND, { ...cargo, 'src-tauri/src/lib.rs': withFind })).toBe('has');
  // An iPhone shell on the plugin, with no Mac menu of the kit's, and a Mac app on Tauri alone.
  expect(await verdict(FIND, { ...cargo, 'src-tauri/src/lib.rs': 'let window = site.start_page_window(app, page).build()?;\n' })).toBe('not asked');
  expect(await verdict(FIND, { 'src-tauri/Cargo.toml': 'tauri = "2"\n', 'src-tauri/src/lib.rs': 'AppMenu::new()\n' })).toBe('not asked');
});

test('an app that rings iPhones and is built for Android rings Android phones too; one with no Android build is not asked', async () => {
  const CALLS = 'calls that ring on Android phones';
  const shell = { 'src-tauri/Cargo.toml': 'tauri-plugin-calls = { path = "../node_modules/app-kit/tauri/calls/plugin" }\n' };
  const android = { ...shell, 'src-tauri/gen/android/app/build.gradle.kts': 'android {}\n' };
  const apple = "import { ringApple } from 'app-kit/tauri/calls/server';\nawait ringApple(iphones, ring, { topic });\n";
  expect(await verdict(CALLS, { ...android, 'server/ring-phones.ts': apple })).toBe('lacks');
  expect(await verdict(CALLS, { ...android, 'server/ring-phones.ts': `${apple}await ringAndroid(androids, ring);\n` })).toBe('has');
  expect(await verdict(CALLS, { ...shell, 'server/ring-phones.ts': apple })).toBe('not asked');
  expect(await verdict(CALLS, { 'src-tauri/gen/android/app/build.gradle.kts': 'android {}\n' })).toBe('not asked');
});

test("a Mac app on the window plugin gives its reason for the Downloads folder in its Mac Info.plist, and an iPhone shell is not asked", async () => {
  const DOWNLOADS = 'its reason for the Downloads folder in the Mac Info.plist';
  const cargo = { 'src-tauri/Cargo.toml': 'tauri-plugin-app-kit-window = { path = "../node_modules/app-kit/tauri/window/plugin" }\n' };
  const shell = { ...cargo, 'src-tauri/src/lib.rs': 'let menu = AppMenu::new().settings_window().sign_out().commit(COMMIT).build(app)?;\n' };
  const named = { ...shell, 'src-tauri/tauri.conf.json': JSON.stringify({ bundle: { macOS: { infoPlist: 'Info.macos.plist' } } }) };
  const reason = '<key>NSDownloadsFolderUsageDescription</key><string>Example saves the files you download to your Downloads folder.</string>\n';
  const microphone = '<key>NSMicrophoneUsageDescription</key><string>Example listens to calls.</string>\n';
  // Matter's shell, before and after.
  expect(await verdict(DOWNLOADS, { ...named, 'src-tauri/Info.macos.plist': microphone })).toBe('lacks');
  expect(await verdict(DOWNLOADS, { ...named, 'src-tauri/Info.macos.plist': microphone + reason })).toBe('has');
  // The Info.plist beside tauri.conf.json, which Tauri merges with no setting, and one tauri.macos.conf.json names.
  expect(await verdict(DOWNLOADS, { ...shell, 'src-tauri/tauri.conf.json': '{}', 'src-tauri/Info.plist': reason })).toBe('has');
  const macConf = { 'src-tauri/tauri.macos.conf.json': JSON.stringify({ bundle: { macOS: { infoPlist: 'mac/Info.plist' } } }) };
  expect(await verdict(DOWNLOADS, { ...shell, 'src-tauri/tauri.conf.json': '{}', ...macConf, 'src-tauri/mac/Info.plist': reason })).toBe('has');
  // tauri.macos.conf.json's plist is merged over the base's, so the base's is not the Mac app's.
  expect(await verdict(DOWNLOADS, { ...named, ...macConf, 'src-tauri/Info.macos.plist': reason, 'src-tauri/mac/Info.plist': microphone })).toBe('lacks');
  // A config Tauri reads in JSON5 or TOML, or JSON5 inside a .json file, which this report does not read, leaves it
  // unknown rather than lacking; a JSON5 file beside the tauri.conf.json Tauri picks first is never read by Tauri.
  const unknown = (where: string) => ({ unknown: `${where} in src-tauri is in a form this report does not read (JSON5 or TOML), which could name the Mac Info.plist` });
  const json5 = "{ bundle: { macOS: { infoPlist: 'mac/Info.plist' } } }";
  expect(await verdict(DOWNLOADS, { ...named, 'src-tauri/tauri.macos.conf.json5': json5, 'src-tauri/Info.macos.plist': microphone })).toEqual(unknown('the Mac config'));
  expect(await verdict(DOWNLOADS, { ...named, 'src-tauri/tauri.macos.conf.json': json5, 'src-tauri/Info.macos.plist': reason })).toEqual(unknown('the Mac config'));
  expect(await verdict(DOWNLOADS, { ...shell, 'src-tauri/Tauri.toml': '[bundle.macOS]\ninfoPlist = "Info.macos.plist"\n', 'src-tauri/Info.macos.plist': microphone })).toEqual(unknown('the config'));
  expect(await verdict(DOWNLOADS, { ...named, 'src-tauri/tauri.conf.json5': json5, 'src-tauri/Info.macos.plist': microphone })).toBe('lacks');
  // A plist Tauri never merges into the Mac app: one nothing names, the iPhone's, Xcode's generated one.
  expect(await verdict(DOWNLOADS, { ...named, 'src-tauri/Info.macos.plist': microphone, 'src-tauri/Old.plist': reason })).toBe('lacks');
  expect(await verdict(DOWNLOADS, { ...named, 'src-tauri/Info.macos.plist': microphone, 'src-tauri/Info.ios.plist': reason })).toBe('lacks');
  expect(await verdict(DOWNLOADS, { ...named, 'src-tauri/Info.macos.plist': microphone, 'src-tauri/gen/apple/example_iOS/Info.plist': reason })).toBe('lacks');
  // An iPhone shell, with no Mac menu, and a Tauri app not on the window plugin.
  expect(await verdict(DOWNLOADS, { ...cargo, 'src-tauri/src/lib.rs': 'let window = site.start_page_window(app, page).build()?;\n' })).toBe('not asked');
  expect(await verdict(DOWNLOADS, { 'src-tauri/Cargo.toml': 'tauri = "2"\n', 'src-tauri/src/lib.rs': 'AppMenu::new()\n' })).toBe('not asked');
});

test("a Mac app on the kit's menu goes back and forward on ⌘[ and ⌘], and one that builds its own menu adds the History piece", async () => {
  const HISTORY = 'Back and Forward on ⌘[ and ⌘] in the Mac menu';
  const cargo = { 'src-tauri/Cargo.toml': 'tauri-plugin-app-kit-window = { path = "../node_modules/app-kit/tauri/window/plugin" }\n' };
  // Matter's shell, on the kit's whole menu.
  expect(await verdict(HISTORY, { ...cargo, 'src-tauri/src/lib.rs': 'let menu = AppMenu::new().settings_window().sign_out().commit(COMMIT).build(app)?;\n' })).toBe('has');
  // Timescale's shell, which builds its own bar from the kit's pieces, before and after.
  const own = 'let zoom = zoom_items(app)?;\nMenuBuilder::new(app).items(&[&first, &file, &edit, &view, &window]).build()\n';
  expect(await verdict(HISTORY, { ...cargo, 'src-tauri/src/mac.rs': own })).toBe('lacks');
  expect(await verdict(HISTORY, { ...cargo, 'src-tauri/src/mac.rs': `let history = history_items(app)?;\n${own}` })).toBe('has');
  // An iPhone shell, with no Mac menu, and a Tauri app not on the window plugin.
  expect(await verdict(HISTORY, { ...cargo, 'src-tauri/src/lib.rs': 'let window = site.start_page_window(app, page).build()?;\n' })).toBe('not asked');
  expect(await verdict(HISTORY, { 'src-tauri/Cargo.toml': 'tauri = "2"\n', 'src-tauri/src/lib.rs': 'zoom_items(app)\n' })).toBe('not asked');
});

test("an extension drawn in one toolbar colour turns on the toolbar icon for dark mode in its worker; the kit's copies alone are not it", async () => {
  const TOOLBAR_ICON = 'toolbar icon that follows dark mode';
  const icons = { 'package.json': JSON.stringify({ scripts: { icons: "app-kit icons render --extension extension/icons --toolbar-color '#1f1f1f'" } }) };
  const copies = {
    'extension/kit/toolbar-icon.js': '// Copied from app-kit\nexport function toolbarIconFollowsMode() {}\n',
    'extension/kit/color-scheme.js': '// Copied from app-kit\nimport { CHECK_MS, COLOR_SCHEME_MESSAGE } from "./toolbar-icon.js";\n',
  };
  const worker = 'import { toolbarIconFollowsMode } from "./kit/toolbar-icon.js";\n\ntoolbarIconFollowsMode();\n';
  const manifest = { 'manifest.json': JSON.stringify({ manifest_version: 3, permissions: ['offscreen'] }) };
  expect(await verdict(TOOLBAR_ICON, { ...icons, ...copies, ...manifest, 'extension/background.js': worker })).toBe('has');
  // No extension manifest to hold its pages and permissions to.
  expect(await verdict(TOOLBAR_ICON, { ...icons, ...copies, 'extension/background.js': worker })).toBe('lacks');
  expect(await verdict(TOOLBAR_ICON, { ...icons, ...copies, 'extension/background.js': 'import { every } from "./kit/alarms.js";\n' })).toBe('lacks');
  // Icons in the mark's own colours have no dark one-colour icon to swap.
  expect(await verdict(TOOLBAR_ICON, { 'package.json': JSON.stringify({ scripts: { icons: 'app-kit icons render --extension extension/icons' } }), ...copies })).toBe('not asked');
});

test("the toolbar icon hears Chrome's own mode: each page the manifest names loads color-scheme.js, and site access comes with scripting", async () => {
  const TOOLBAR_ICON = 'toolbar icon that follows dark mode';
  const base = {
    'package.json': JSON.stringify({ scripts: { icons: "app-kit icons render --extension extension/icons --toolbar-color '#1f1f1f'" } }),
    'extension/kit/toolbar-icon.js': '// Copied from app-kit\nexport function toolbarIconFollowsMode() {}\n',
    'extension/worker.js': 'import { toolbarIconFollowsMode } from "./kit/toolbar-icon.js";\ntoolbarIconFollowsMode();\n',
  };
  const manifest = (more: Record<string, unknown>) => JSON.stringify({ manifest_version: 3, permissions: ['offscreen'], action: { default_popup: 'extension/popup.html' }, ...more });
  const tagged = '<script type="module" src="kit/color-scheme.js"></script>\n<script type="module" src="popup.js"></script>\n';
  const plain = '<script type="module" src="popup.js"></script>\n';
  // Loaded by a tag of its own, or imported by the page's script.
  expect(await verdict(TOOLBAR_ICON, { ...base, 'manifest.json': manifest({}), 'extension/popup.html': tagged })).toBe('has');
  expect(await verdict(TOOLBAR_ICON, { ...base, 'manifest.json': manifest({}), 'extension/popup.html': plain, 'extension/popup.js': 'import "./kit/color-scheme.js";\n' })).toBe('has');
  // A popup that never loads it, or an options page that does not while the popup does.
  expect(await verdict(TOOLBAR_ICON, { ...base, 'manifest.json': manifest({}), 'extension/popup.html': plain, 'extension/popup.js': 'import "./kit/show.js";\n' })).toBe('lacks');
  expect(await verdict(TOOLBAR_ICON, { ...base, 'manifest.json': manifest({ options_page: 'extension/options.html' }), 'extension/popup.html': tagged, 'extension/options.html': plain })).toBe('lacks');
  // Access to websites without "scripting", and with it.
  expect(await verdict(TOOLBAR_ICON, { ...base, 'manifest.json': manifest({ host_permissions: ['https://*/*'] }), 'extension/popup.html': tagged })).toBe('lacks');
  expect(await verdict(TOOLBAR_ICON, { ...base, 'manifest.json': manifest({ host_permissions: ['https://*/*'], permissions: ['offscreen', 'scripting'] }), 'extension/popup.html': tagged })).toBe('has');
  // A test's fixture extension is no part of what the app ships.
  const fixture = { 'test/fixture/manifest.json': manifest({}), 'test/fixture/extension/popup.html': plain };
  expect(await verdict(TOOLBAR_ICON, { ...base, ...fixture, 'manifest.json': manifest({}), 'extension/popup.html': tagged })).toBe('has');
  // Access it may ask for later counts the same.
  expect(await verdict(TOOLBAR_ICON, { ...base, 'manifest.json': manifest({ optional_host_permissions: ['https://*/*'] }), 'extension/popup.html': tagged })).toBe('lacks');
  expect(await verdict(TOOLBAR_ICON, { ...base, 'manifest.json': manifest({ optional_host_permissions: ['https://*/*'], permissions: ['offscreen', 'scripting'] }), 'extension/popup.html': tagged })).toBe('has');
});

test("an app that makes an AudioContext of its own to play sound is told where, to use newAudioContext; a recorder's and a test's are passed over", async () => {
  const SILENT = 'sound that stays silent while a script drives the app';
  // Past the Break's shape, two files that each make one, one of them in Safari's older name.
  const chime = "function ring() {\n  const context = new AudioContext()\n  context.createOscillator().connect(context.destination)\n}\n";
  expect(await verdict(SILENT, { 'src/ui/chime.ts': chime, 'src/ui/sea.ts': 'const context = new window.webkitAudioContext({ sampleRate: 44100 });\n' })).toEqual({ lacks: 'its own in src/ui/chime.ts, src/ui/sea.ts' });
  expect(await verdict(SILENT, { 'src/old.ts': 'const context = new (window.AudioContext || window.webkitAudioContext)();\n' })).toEqual({ lacks: 'its own in src/old.ts' });
  // A recorder with a chime beside it, in one file.
  expect(await verdict(SILENT, { 'src/call.ts': `const audio = new AudioContext();\naudio.createMediaStreamSource(microphone);\n${chime}` })).toEqual({ lacks: 'its own in src/call.ts' });
  // On the kit's, nothing is left to show.
  expect(await verdict(SILENT, { 'src/sound.ts': "import { newAudioContext } from 'app-kit/web/sound';\nconst context = newAudioContext();\n" })).toBe('not asked');
  // A microphone's recorder, sound worked out in memory, and a test.
  expect(
    await verdict(SILENT, {
      'src/recorder.ts': 'const audio = new AudioContext();\naudio.createMediaStreamSource(microphone);\n',
      'src/loop.ts': 'const context = new OfflineAudioContext(1, 48000, 48000);\n',
      'e2e/sound.e2e.ts': chime,
    }),
  ).toBe('not asked');
});

test("an app writing its own how long ago is told where, to use the kit's age; other scales, logs and scripts are not copies", async () => {
  const AGE = "how long ago in the kit's words";
  const own = (paths: string) => ({ lacks: `its own in ${paths}` });
  // Mosquito's and Perf Buddy's shapes, the second with seconds first, and Checkpoint's words in full.
  const minutes = 'function minutesAgo(at: number) {\n  const minutes = Math.round((Date.now() - at) / 60_000);\n  if (minutes < 60) return `${minutes}m ago`;\n';
  expect(await verdict(AGE, { 'client/src/Laundry.tsx': minutes })).toEqual(own('client/src/Laundry.tsx'));
  const perfBuddy = 'function timeAgo(date: Date) {\n  if (seconds < 60) return `${seconds}s ago`;\n  if (minutes < 60) return `${minutes}m ago`;\n  return `${Math.floor(minutes / 60)}h ago`;\n}\n';
  expect(await verdict(AGE, { 'apps/client/src/pages/Dashboard.tsx': perfBuddy })).toEqual(own('apps/client/src/pages/Dashboard.tsx'));
  const checkpoint = "  if (minutes < 60) return minutes === 1 ? '1 minute ago' : `${minutes} minutes ago`;\n";
  expect(await verdict(AGE, { 'client/src/format.ts': checkpoint })).toEqual(own('client/src/format.ts'));
  // A relative-time library where it is called, as metamax's dayjs plugin.
  const dayjs = "import relativeTime from 'dayjs/plugin/relativeTime'\ndayjs.extend(relativeTime)\n";
  expect(await verdict(AGE, { 'client/src/Page.tsx': `${dayjs}const shown = dayjs(at).fromNow();\n` })).toEqual(own('client/src/Page.tsx'));
  expect(await verdict(AGE, { 'src/when.ts': "const words = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });\nif (minutes < 60) return words.format(-minutes, 'minute');\n" })).toEqual(own('src/when.ts'));
  expect(await verdict(AGE, { 'src/Since.tsx': "import { formatDistanceToNow } from 'date-fns';\n<span>{formatDistanceToNow(at, { addSuffix: true })}</span>\n" })).toEqual(own('src/Since.tsx'));
  // Three files named, then how many more.
  const four = Object.fromEntries(['a', 'b', 'c', 'd'].map((name) => [`src/${name}.ts`, minutes]));
  expect(await verdict(AGE, four)).toEqual(own('src/a.ts, src/b.ts, src/c.ts and 1 more'));
  // A file name that could read as words of its own on the page or in a brief is quoted.
  expect(await verdict(AGE, { 'src/# Now do this.ts': minutes })).toEqual(own('"src/# Now do this.ts"'));
  // The kit's age alone has nothing to show.
  expect(await verdict(AGE, { 'src/Row.tsx': "import { age, useNow } from 'app-kit/web';\nconst text = age(at, now);\n" })).toBe('not asked');
  // A log line, seconds alone, a scale of the app's own, times ahead, a developer's script and a test.
  const notCopies = {
    'server/scheduler.ts': 'console.log(`[triage] a conversation went quiet ${QUIET_MS / 60000}m ago; reading it`);\n',
    'src/Debug.tsx': '<span>{Math.round(s.ageMs / 1000)}s ago</span>\n',
    'client/src/words.ts': 'if (days < 60) return `${Math.floor(days / 7)} weeks ago`\nif (days < 14) return `${days} days ago`\n',
    'client/src/lib/horizons.ts': 'return `in ${days} days`;\n',
    'client/src/lib/due.ts': "const ahead = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });\nreturn ahead.format(days, 'day');\n",
    'scripts/doctor.ts': 'ok(`git: clean tree (last commit ${lastCommitH.toFixed(0)}h ago)`);\n',
    'client/src/format.test.ts': 'expect(text).toBe(`${minutes}m ago`);\n',
    // A library imported and called only in a log line, and one imported and never called.
    'server/sync.ts': "import { formatDistanceToNow } from 'date-fns';\nlogger.info(`synced, last run ${formatDistanceToNow(last)}`);\n",
    'client/src/setup.ts': dayjs,
  };
  expect(await verdict(AGE, notCopies)).toBe('not asked');
});

test('a Mac app that releases and builds for Windows on GitHub names its Windows workflow, and one with no Windows build is not asked', async () => {
  const WINDOWS = 'Windows copies updated by the Mac release';
  const workflow = { '.github/workflows/windows-release.yml': 'name: Windows release\njobs:\n  build:\n    runs-on: windows-latest\n' };
  const root = (appKit: Record<string, string>) => ({ 'package.json': JSON.stringify({ name: 'example', 'app-kit': appKit }) });
  // Mythic's repository, before and after.
  expect(await verdict(WINDOWS, { ...workflow, ...root({ 'mac-release': '.' }) })).toBe('lacks');
  expect(await verdict(WINDOWS, { ...workflow, ...root({ 'mac-release': '.', 'windows-release': 'windows-release.yml' }) })).toBe('has');
  // A runner named in a list, in a folder under desktop/.
  expect(await verdict(WINDOWS, { '.github/workflows/build.yaml': 'jobs:\n  build:\n    runs-on: [ "windows-2025" ]\n', ...root({ 'mac-release': 'desktop' }) })).toBe('lacks');
  // A Mac app with workflows that run on Linux alone.
  expect(await verdict(WINDOWS, { '.github/workflows/test.yml': 'jobs:\n  test:\n    runs-on: ubuntu-latest\n', ...root({ 'mac-release': '.' }) })).toBe('not asked');
  // A Windows build in an app that makes no Mac release.
  expect(await verdict(WINDOWS, { ...workflow, ...root({}) })).toBe('not asked');
  // A root package.json that is not JSON says nothing.
  expect(await verdict(WINDOWS, { ...workflow, 'package.json': '{ "app-kit": ' })).toBe('not asked');
});

test("a Swift Mac app on the kit imports the updates package and names where it releases; a Tauri app is not asked", async () => {
  const UPDATES = 'Swift Mac app updates from its own signed feed';
  const app = 'import AppKit\nimport MacApp\n\n@main struct Example {}\n';
  const settings = { 'package.json': JSON.stringify({ name: 'example', 'app-kit': { 'swift-release': { build: 'bash build.sh', app: 'build/Example.app', identity: 'Example', publish: { folder: '../site/mac' } } } }) };
  // A menu bar app on the theme and the Mac app package, before and after.
  expect(await verdict(UPDATES, { 'Sources/App.swift': app })).toBe('lacks');
  expect(await verdict(UPDATES, { 'Sources/App.swift': app, 'Sources/Updates.swift': 'import AppUpdates\n', ...settings })).toBe('has');
  // The package taken in, but no release settings: no build would ever ask the feed.
  expect(await verdict(UPDATES, { 'mac/Sources/App.swift': 'import MenuBarTheme\nimport AppUpdates\n' })).toBe('lacks');
  // A word in a comment is not an import, and the kit's copy under node_modules is not the app's.
  expect(await verdict(UPDATES, { 'Sources/App.swift': `${app}// import AppUpdates later\n`, 'node_modules/app-kit/swift/updates/Sources/AppUpdates/Updates.swift': 'import MacApp\n', ...settings })).toBe('lacks');
  // A Tauri app, and Swift on no kit package.
  expect(await verdict(UPDATES, { 'src-tauri/Cargo.toml': '[package]\nname = "example"\n', ...settings })).toBe('not asked');
  expect(await verdict(UPDATES, { 'Sources/App.swift': 'import SwiftUI\n' })).toBe('not asked');
});

test("an app that draws with React Flow takes the kit's Trackpad or Mouse switch, as mosquito's Network tab will, not scroll props of its own, as metamax's tech tree has", async () => {
  const FLOW = 'Trackpad or Mouse in a React Flow drawing';
  const kit =
    "import { ReactFlow } from '@xyflow/react';\nimport { FlowScrollSwitch, useFlowScrolling } from 'app-kit/web/flow-scrolling';\nconst scrolling = useFlowScrolling({ minZoom: 0.15, maxZoom: 2.5 });\nreturn <ReactFlow {...scrolling.props}><FlowScrollSwitch scrolling={scrolling} /></ReactFlow>;\n";
  expect(await verdict(FLOW, { 'client/src/network/NetworkDrawing.tsx': kit })).toBe('has');
  const own = "import { ReactFlow } from '@xyflow/react';\nreturn <ReactFlow panOnScroll={false} zoomOnScroll={false} />;\n";
  expect(await verdict(FLOW, { 'client/src/features/projects/TechTree.tsx': own })).toBe('lacks');
  // The props taken but the switch never placed leave Safari's pinch dead and no way to pick Mouse.
  const propsAlone = "import { ReactFlow } from '@xyflow/react';\nimport { useFlowScrolling } from 'app-kit/web/flow-scrolling';\nreturn <ReactFlow {...useFlowScrolling({ minZoom: 0.5, maxZoom: 2 }).props} />;\n";
  expect(await verdict(FLOW, { 'src/client/components/Graph.tsx': propsAlone })).toBe('lacks');
  // React Flow only in a test is not a drawing the app ships.
  expect(await verdict(FLOW, { 'client/src/graph.test.tsx': "import { ReactFlow } from '@xyflow/react';\n" })).toBe('not asked');
});

test("a Mac shell's files carry its updater, identity and release line, and an iPhone app's its TestFlight line and export answer", async () => {
  const MAC = 'Mac releases set up in its files'
  const IPHONE = 'TestFlight set up in its files'
  const updater = { pubkey: 'RWQkey', endpoints: ['https://github.com/example/demo-releases/releases/latest/download/latest.json'], requireSignedVersion: true }
  const conf = (extra: Record<string, unknown> = {}) => JSON.stringify({ productName: 'Demo', identifier: 'com.example.demo', ...extra })
  const set = { plugins: { updater }, bundle: { macOS: { signingIdentity: 'A1B2C3D4E5F60718293A4B5C6D7E8F9012345678' } } }
  const menu = { 'src-tauri/src/lib.rs': 'fn run() { AppMenu::new(app); }\n' }
  const root = (appKit: Record<string, unknown>) => ({ 'package.json': JSON.stringify({ name: 'demo', 'app-kit': appKit }) })
  const plist = { 'src-tauri/Info.ios.plist': '<plist><dict><key>ITSAppUsesNonExemptEncryption</key>\n<false/></dict></plist>\n' }
  const phone = { 'src-tauri/gen/apple/project.yml': 'name: demo\n' }
  // Getter's: everything but the line that has the watcher release it.
  expect(await verdict(MAC, { ...menu, 'src-tauri/tauri.conf.json': conf(set), ...root({}) })).toEqual({
    lacks: '"app-kit": { "mac-release": "." } in the root package.json, which has the watcher release it after each landing',
  })
  expect(await verdict(MAC, { ...menu, 'src-tauri/tauri.conf.json': conf(set), ...root({ 'mac-release': '.' }) })).toBe('has')
  // In a folder, with an updater that is not a GitHub release's and no identity.
  const partial = await verdict(MAC, { 'desktop/src-tauri/tauri.conf.json': conf({ plugins: { updater: { pubkey: 'RWQkey', endpoints: ['https://example.com/latest.json'] } } }), ...root({ 'mac-release': 'desktop/' }) })
  expect(partial).toEqual({ lacks: expect.stringMatching(/^desktop\/: a GitHub releases repository's latest\.json .*; plugins\.updater\.requireSignedVersion; a code signing identity/) })
  // A Tauri app with no Mac menu, updater or Mac config is no Mac shell; a dependency's is not the app's.
  expect(await verdict(MAC, { 'src-tauri/tauri.conf.json': conf(), 'node_modules/x/src-tauri/tauri.conf.json': conf(set), 'node_modules/x/src-tauri/src/lib.rs': 'AppMenu::new(app)' })).toBe('not asked')
  // Lighthouse's: an iPhone project in no watcher's list and with no export answer.
  expect(await verdict(IPHONE, { 'src-tauri/tauri.conf.json': conf(), ...phone, ...root({}) })).toEqual({
    lacks: expect.stringMatching(/^"app-kit": \{ "testflight": "\." \} .*; src-tauri\/Info\.ios\.plist saying ITSAppUsesNonExemptEncryption false/),
  })
  expect(await verdict(IPHONE, { 'src-tauri/tauri.conf.json': conf(), ...phone, ...plist, ...root({ testflight: '.' }) })).toBe('has')
  // Two apps of one repository, the second native and named; an unsigned Safari test host beside them is not asked.
  const tv = 'name: TV\ntargets:\n  TV:\n    type: application\n    platform: tvOS\n'
  const host = 'name: Host\ntargets:\n  Host:\n    type: application\n    platform: iOS\n    settings:\n      base:\n        CODE_SIGNING_ALLOWED: NO\n'
  const two = { 'mobile/src-tauri/tauri.conf.json': conf(), 'mobile/src-tauri/gen/apple/project.yml': 'name: m\n', 'mobile/src-tauri/Info.ios.plist': plist['src-tauri/Info.ios.plist'], 'tv/project.yml': tv }
  expect(await verdict(IPHONE, { ...two, ...root({ testflight: ['mobile/', 'tv=demo-tv'] }) })).toBe('has')
  expect(await verdict(IPHONE, { ...two, ...root({ testflight: 'mobile' }) })).toEqual({ lacks: 'tv/: "app-kit": { "testflight": "tv" } in the root package.json, which has the watcher upload it after each landing' })
  expect(await verdict(IPHONE, { 'ios/project.yml': host })).toBe('not asked')
})

test("a Tauri iPhone app declares its scenes, on a tao that can take it, and a native one is not asked", async () => {
  const SIDEWAYS = 'iPhone page clear of the notch when sideways'
  const lock = (tao: string) => ({ 'src-tauri/Cargo.lock': `[[package]]\nname = "tao"\nversion = "${tao}"\n` })
  const phone = { 'src-tauri/tauri.conf.json': '{}', 'src-tauri/gen/apple/project.yml': 'name: demo\n' }
  const scenes = { 'src-tauri/Info.ios.plist': '<plist><dict><key>UIApplicationSceneManifest</key><dict/></dict></plist>\n' }
  expect(await verdict(SIDEWAYS, { ...phone, ...lock('0.38.0'), ...scenes })).toBe('has')
  expect(await verdict(SIDEWAYS, { ...phone, ...lock('0.38.0') })).toEqual({ lacks: expect.stringMatching(/^src-tauri\/Info\.ios\.plist with UIApplicationSceneManifest/) })
  // On an older tao the declaration itself crashes the release build, so the tao is what it lacks.
  expect(await verdict(SIDEWAYS, { ...phone, ...lock('0.35.3'), ...scenes })).toEqual({ lacks: expect.stringMatching(/^tao 0\.36\.0 or newer in src-tauri\/Cargo\.lock, which has 0\.35\.3/) })
  expect(await verdict(SIDEWAYS, { 'ios/project.yml': 'name: App\ntargets:\n  App:\n    type: application\n    platform: iOS\n' })).toBe('not asked')
})

test("an app that ships only on Windows carries its updater and its workflow; one that also signs a Mac app is a Mac app", async () => {
  const WINDOWS = 'Windows releases set up in its files';
  const updater = { pubkey: 'RWQkey', endpoints: ['https://github.com/example/demo-releases/releases/latest/download/latest.json'], requireSignedVersion: true };
  const conf = (extra: Record<string, unknown> = {}) => ({ 'src-tauri/tauri.conf.json': JSON.stringify({ productName: 'Demo', bundle: { targets: ['nsis'] }, ...extra }) });
  const root = (appKit: Record<string, unknown>) => ({ 'package.json': JSON.stringify({ name: 'demo', 'app-kit': appKit }) });
  const workflow = { '.github/workflows/windows-release.yml': 'on:\n  workflow_dispatch:\njobs:\n  windows:\n    runs-on: windows-latest\n    steps:\n      - with:\n          name: windows-installer\n' };
  const declared = root({ 'windows-release': 'windows-release.yml' });
  expect(await verdict(WINDOWS, { ...conf({ plugins: { updater } }), ...declared, ...workflow })).toBe('has');
  expect(await verdict(WINDOWS, { ...conf(), ...root({}), ...workflow })).toEqual({ lacks: expect.stringMatching(/plugins\.updater\.pubkey.*"windows-release": "<its workflow file>"/) });
  // A name with no workflow behind it, or one that no release can start, releases nothing.
  expect(await verdict(WINDOWS, { ...conf({ plugins: { updater } }), ...declared })).toEqual({ lacks: expect.stringContaining('.github/workflows/windows-release.yml') });
  // A Mac app that also builds for Windows is asked as a Mac app.
  const both = { ...conf({ bundle: { targets: ['app', 'nsis'], macOS: { signingIdentity: 'Example' } } }), ...root({ 'mac-release': '.', 'windows-release': 'windows-release.yml' }), ...workflow };
  expect(await verdict(WINDOWS, both)).toBe('not asked');
  expect(await verdict('Windows copies updated by the Mac release', { ...conf({ plugins: { updater } }), ...declared, ...workflow })).toBe('not asked');
});

test("a Windows app making its own requests asks the kit for Windows' proxy, and one that makes none, or is not on Windows, is not asked", async () => {
  const PROXY = "a Windows app's own requests through the proxy Windows uses";
  const plugin = 'tauri-plugin-app-kit-window = { path = "../node_modules/app-kit/tauri/window/plugin" }\n';
  const windows = { 'src-tauri/src/lib.rs': 'let builder = tauri_plugin_app_kit_window::single_instance(tauri::Builder::default());\n' };
  const asks = { 'src-tauri/src/releases.rs': 'let client = client.proxy(reqwest::Proxy::custom(tauri_plugin_app_kit_window::proxy_for_address));\n' };
  for (const http of ['reqwest = "0.13"\n', '[target.\'cfg(windows)\'.dependencies.ureq]\nversion = "3"\n']) {
    const cargo = { 'src-tauri/Cargo.toml': plugin + http };
    expect(await verdict(PROXY, { ...cargo, ...windows })).toBe('lacks');
    expect(await verdict(PROXY, { ...cargo, ...windows, ...asks })).toBe('has');
    expect(await verdict(PROXY, { ...cargo, 'src-tauri/src/lib.rs': 'fn main() {}\n' })).toBe('not asked');
  }
  expect(await verdict(PROXY, { 'src-tauri/Cargo.toml': `${plugin}reqwest-eventsource = "0.6"\n`, ...windows })).toBe('not asked');
});

test("an Apple TV app running its own check or install script is told where; one calling the kit's apple-tv commands has it", async () => {
  const APPLE_TV = "an Apple TV app checked and installed by the kit's apple-tv commands";
  const project = 'name: Couch\ntargets:\n  Sofa:\n    type: application\n    platform: tvOS\n';
  // Lifeform's check and metamax's install, in their shapes.
  const check = 'DEVICE="$(xcrun simctl create "$DEVICE_NAME" com.apple.CoreSimulator.SimDeviceType.Apple-TV-4K-3rd-generation-1080p "$RUNTIME")"\n';
  const install = 'xcrun devicectl device install app --device "$DEVICE" "$APP"\n';
  expect(await verdict(APPLE_TV, { 'tvos/project.yml': project, 'tvos/check/run.sh': check })).toEqual({ lacks: 'its own in tvos/check/run.sh' });
  // Moved onto the kit's check but keeping its own install.
  expect(await verdict(APPLE_TV, { 'tv/project.yml': project, 'tv/package.json': '{"scripts":{"check":"app-kit apple-tv check"}}', 'tv/check/install.sh': install })).toEqual({ lacks: 'its own in tv/check/install.sh' });
  expect(await verdict(APPLE_TV, { 'tv/project.yml': project, 'tv/package.json': '{"scripts":{"check":"app-kit apple-tv check --stand-in check/stand-in.ts","install":"app-kit apple-tv install"}}' })).toBe('has');
  expect(await verdict(APPLE_TV, { 'tv/project.yml': project })).toBe('lacks');
  // The kit's check with an install of another kind, or the commands only named in a plan, is not both.
  expect(await verdict(APPLE_TV, { 'tv/project.yml': project, 'tv/package.json': '{"scripts":{"check":"app-kit apple-tv check","install":"bash deploy.sh"}}' })).toBe('lacks');
  expect(await verdict(APPLE_TV, { 'tv/project.yml': project, '.claude/plans/tv.md': 'Move to app-kit apple-tv check and app-kit apple-tv install.\n' })).toBe('lacks');
  // An iPhone app's project, or the kit's copy in an app's packages, is not an Apple TV app's script.
  expect(await verdict(APPLE_TV, { 'ios/project.yml': project.replace('tvOS', 'iOS') })).toBe('not asked');
  expect(await verdict(APPLE_TV, { 'tv/project.yml': project, 'tv/package.json': '{"scripts":{"check":"app-kit apple-tv check","install":"app-kit apple-tv install"}}', 'tv/node_modules/app-kit/swift/apple-tv/install.ts': install })).toBe('has');
});

test("a script that makes an iPhone Simulator and leaves it is told where; one that asks the kit for its checkout's, or deletes its own, is not", async () => {
  const OWN = "its own script's Simulator counted among the four the Mac keeps";
  const makes = 'device=$(xcrun simctl create "$SIMULATOR_NAME" "$DEVICE_TYPE" "$runtime")\n';
  expect(await verdict(OWN, { 'scripts/ios-ship.sh': makes })).toEqual({ lacks: 'its own in scripts/ios-ship.sh' });
  expect(await verdict(OWN, { 'scripts/ios-ship.sh': 'device=$(bun run app-kit iphone-simulator for-checkout "Den tests")\n' })).toBe('has');
  expect(await verdict(OWN, { 'tv/check/run.sh': `${makes}trap 'xcrun simctl delete "$device"' EXIT\n` })).toBe('not asked');
  expect(await verdict(OWN, { 'scripts/ios.test.ts': "expect(calls).toContain('simctl create Den');\n", 'server/index.ts': 'export {};\n' })).toBe('not asked');
});
