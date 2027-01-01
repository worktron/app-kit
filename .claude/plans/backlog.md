# Backlog

Unclaimed tickets for app-kit, one `## ` section each, in the record's shape:
work someone wrote down and nobody has started, a fork the user named or an idea
a thread noticed on its way. A ticket here is not approved: building one waits
for the user's yes to that ticket, and its worker plans first.
`/spawn <id>` starts one; its landing commit deletes the section.

## extension-tools · One tool table an extension offers to Claude as an MCP server and as a command line, over its native host

Goal: amazon-connector exposes its extension's abilities to Claude through one table of tools with zod schemas (src/tools.ts:14-25), registered as an MCP server with a <prefix>_status tool backed by hostStatus, turning NotConnected and known problems into isError results in plain words (src/mcp.ts:13-33), and mapped onto command words, with a ZodError a usage error that exits 2 (src/cli.ts:66-109); test/mcp.test.ts:10-16 connects through the SDK's InMemoryTransport. Any extension of ours exposed to Claude needs the status tool, the error wording and the command-line twin. Registering the server with Claude stays in fleet, not the kit. Cost: @modelcontextprotocol/sdk and zod as optional peers. Found by the harvest thread, 2026-10-26.

Done when: app-kit/extension holds a function that turns one tool table into an MCP server (with the status tool) and a command line over the host's socket, with optional peers declared, tests through InMemoryTransport and a command-line run, and the README's extension section shows an extension using it.

## mac-notifications · Notifications in a Mac app onto a hosted site, by polling, since the Mac web view has no Web Push

Goal: argon-watcher's src/lib/desktop.ts:27-51 polls with a cursor that starts at launch, only moves forward and lets one request run at a time, and :62-76 sends one introductory notification at first launch so macOS's permission prompt does not land on, and dismiss, the first real alert. Tauri's notification plugin always answers "granted" on macOS, so an app cannot show a permission state (0b9282f). Background throttling must be off for it to keep running (460b9b4), which the hosted-window crate covers. Found by the harvest thread, 2026-10-26.

Done when: app-kit/tauri holds the page half (poller and first-launch notice) with unit tests on a fake clock, the server's side is a documented route shape, and the README says what macOS's permission answer can and cannot be trusted for.

## google-retry · server/google retries what it reads as later, with Retry-After and jitter

Goal: readGoogleResponse says `later` with retryAfterMs and leaves the loop to each app. argon-watcher's server/gmail/client.ts:123-200 parses Retry-After in both forms and retries with jitter (two tries for 5xx and network errors, five with doubling from 2s for rate limits), and never retries a send that is not idempotent (:206-209). A rate-limit 403 once read as dead auth failed whole production runs twice (387b9b1). Found by the harvest thread, 2026-10-26.

Done when: app-kit/server/google exports a retrying call that takes the request and whether it is safe to repeat, held by tests on a fake clock with recorded answers, and the README's Google section shows it.

## claude-answers · server/anthropic reads a Claude API refusal and pulls JSON out of an answer

Goal: argon-watcher's server/anthropic/refusal.ts:16-29 tells a refusal for the whole account (spend limit, credit balance, billing, 401, 402, 403) from a refusal of one prompt; on 2026-10-25 retrying per item wiped every title. json.ts:17-25 pulls the JSON object out of fenced output with trailing words (c80af4f); cache-warm.ts holds later calls of a kind until the first returns so they read the prompt cache (production showed about 17k tokens of cache creation and zero reads); usage.ts adds up token counts. The stack names Claude, so other apps call it too. Check the current Claude API docs for structured output before carrying json.ts over: it may be the better answer. Found by the harvest thread, 2026-10-26.

Done when: app-kit/server/anthropic exports the refusal reading and whatever of the rest the current API still needs, held by tests on recorded answers, with a README section beside the Google one.

## service-worker-builds · Does the kit's new-build line, crash reload and built page hold under a service worker?

Goal: urge-surfer built its own new-build flow on vite-plugin-pwa (src/ui/newBuild.ts:1-89, NewBuildLine.tsx, main.tsx:62-78, vite.config.ts:11-33; fa12e8a, abc4203, 6927232, 1c9bdd0, e5a4780, 85637be) and runs without the kit's ErrorBoundary and reloadOnFailedLoad. Unverified: a precache answering the kit's fetch of / from its cache would leave the new-build line and the crash reload blind to a deploy. Its 6927232 also found unsavedInput blind to state held only in memory, with no way for an app to say a page holds something. An iPhone web view runs a service worker only for app-bound domains. Investigate first; the deliverable is a plan naming what the kit changes (a service-worker-aware new-build piece, a holds-something hook, a serveNewerBuild that covers the worker's own requests, as urge-surfer's ownServer().deploy() at e2e/flows.spec.ts:1125-1166 does). Found by the harvest thread, 2026-10-26.

Settled since, by the kit's own offline copy (web/offline): under the kit's worker all three hold. It passes a script's fetch of / to the server untouched, so the new-build line, the crash reload and the built page see a deploy as they do with no worker, which web/e2e/offline.e2e.ts and test/web-offline-worker.test.ts hold, and an app can open offline without a precache. Still open: an app that keeps vite-plugin-pwa or another precaching worker, the holds-something hook, and a serveNewerBuild that covers a worker's own requests.

Done when: a plan in .claude/plans says, from a browser test that installs a precaching service worker over the kit's fixture, whether each kit piece sees a new deploy, and names the tickets that follow.

## mac-sign-in-https · Mac sign-in runs in Apple's sign-in session and hands back to the app's own https address, so neither click is needed

Set aside by the owner, 2026-11-20: not worth its cost today. Slack and similar Mac apps sign in exactly as the kit does now (browser, the page's "open the app" button, the browser's "Open app?" prompt), and Chrome's and Firefox's prompts offer "always allow", so a later sign-in is already one click there; Apple's session would also be one click every time (its own prompt), saving a click only in Safari, while sign-ins are rare. What a signed test build on the owner's Mac (macOS 27, Chrome default) found: the session works for a Developer ID app outside the sandbox with a Developer ID provisioning profile carrying Associated Domains and the keychain group (`webcredentials:<host>` in the entitlements); the https return reached the app; a site that does not name the app is refused ("not associated with domain"); the app must sit in /Applications, since macOS's association service never read the entry of the same app in a home folder's Applications, and every try there was refused; the first try right after the app lands in /Applications is refused while that service catches up, and one ten seconds later works; the same app made, found and signed with a Secure Enclave key in the data-protection keychain. Safari, Firefox and Arc were not tried. The planned proof that the real app opened the page was that Secure Enclave key, registered after a clicked sign-in and signing each code.

Goal: a Mac app's sign-in today takes two clicks, the page's own (v0.17.0, because any app can claim the app's link scheme) and the browser's "Open app?". From macOS 14.4 Apple's sign-in session (ASWebAuthenticationSession) can open the sign-in page in the default browser and hand back to an https address on the app's own domain (`.https(host:path:)`), which only the app named under `webcredentials` in that domain's apple-app-site-association file receives; that leaves one click, Apple's "wants to use … to sign in" prompt. It opens the default browser only if that browser declares CallbackURLMatchingIsSupported, else Safari: Safari, Chrome 156 (its last-used profile) and Firefox 157 do; Arc is unknown. Kit: the window plugin (tauri/window/plugin) starts the session in Rust through the objc2-authentication-services crate instead of Tauri's opener; older macOS keeps the opener and the click. It reuses the iPhone's hand-back over https (README, iPhone sign-in, Sign-in with one tap): the browser page goes to backLink with no click only in an iPhone's or iPad's browser, since a program on a Mac could add back=https and read the code from browser history, so the Mac needs its own proof that the session, not another program, opened the page before the page may skip the click there. No landing page was built: a browser records the address before any script on it runs. Each app: a Developer ID provisioning profile with Associated Domains embedded through bundle.macOS.files as embedded.provisionprofile, a `webcredentials:<domain>` entry in bundle.macOS.entitlements, the association file on its site, and a new signed build. Unknowns, settled first by one signed test build on the owner's Mac before any kit change: whether the session works from an app outside the sandbox, whether the Mac needs the same webcredentials entry, and what Arc does. Research by the sign-in-ticket thread, 2026-10-27.

Done when: on the owner's Mac on macOS 14.4 or later with Safari, Chrome or Firefox as the default browser, argon-watcher's sign-in shows Apple's prompt and then signs in with no other click; the result for Arc is written in the README; older macOS keeps today's clicks; the Rust session start is held by the window plugin's tests and the README's tauri section lists the profile, entitlement and association file.

## self-reload-folder · Self-reload works for an extension loaded from a folder with no .git and no build, and waits a look before a missing file counts as deleted

Goal: extension/worker/self-reload.js spots new code by reading .git at the extension's root, or a build's version_name in a built folder. An extension loaded unpacked from a subfolder of its repository with no build step (Beeline's extension/, next to its Xcode app) has neither, so the kit's copy would never reload it. Beeline's own extension/lib/self-reload.js (beeline main 873623f) covers that case by taking a SHA-256 fingerprint over the files Chrome loads (SOURCE_FILES, kept equal to the folder by test/files.test.js) and reloading when the fingerprint on disk changes. As a side effect, a commit that touches none of the extension's files causes no reload. It also counts a missing file as deleted only when the next look misses it too, so a checkout caught mid-write is not reloaded on (a landing on 2026-10-07 deleted two listed files and old copies ran for a week before that rule). The kit reloads on the first look that misses a loaded file. Beeline additionally exposes loadedCode() and filesOnDisk(), the first twelve characters of each fingerprint, which its native host logs beside each answer, so the log shows which build answered and a copy that failed to reload stands out. Practices' rules/extensions.md says the manifest sits at the repository's root, which is the case the kit handles today; Beeline is the exception, and this ticket either covers it or the rule gets an explicit exception. Found by the beeline-review thread, 2026-10-28.

Done when: the kit's self-reload reloads an extension loaded from a folder with no .git and no build when a file it loads changes, without reloading on a commit that changes none of them; a loaded file missing at one look and present at the next causes no reload, and missing at two looks does; the loaded and on-disk build identities can be read by a status command; each held by a unit test against the chrome stand-in, and the copied fixture updated.

## mac-off-screen-run · Start a copy of a Mac app for a test that can never take a real link or reach the screen

Goal: the rule that checks run off the owner's screen has one worked answer for a whole Mac app, Beeline's scripts/e2e-cold-launch.sh (main 873623f). It copies a Debug build into a temporary folder (:36-38,68-71), gives the copy its own bundle identifier and deletes CFBundleURLTypes with PlistBuddy so macOS never sends it a real http, https or app link (:72-74), signs it ad hoc (:75-76), and starts it with `open -g -a` and BEELINE_OFF_SCREEN=1, under which the app makes no menu bar item, orders no panel front and activates nothing (AppDelegate.swift:17,49,190,280-283), saving pictures of what it would have shown instead (:21-22,286-309). After each step it fails the run if the app is frontmost (lsappinfo) or owns a window on screen (scripts/chrome-harness/windows.swift, CGWindowListCopyWindowInfo with optionOnScreenOnly). Its check samples at those points only, so a window that opens and closes between them goes unseen; a shared version should watch continuously. App-kit's menu bar theme has staysOffScreen for its panel (swift/menu-bar/Sources/MenuBarTheme/Panel.swift:11) but nothing for a whole app. Found by the beeline-review thread, 2026-10-28.

Done when: `app-kit mac off-screen-run <app> [args]` (or a library the gates import) makes the renamed, scheme-free copy, starts it with an off-screen variable the app reads, watches the whole run for the app coming to the front or a window of its on screen, and stops only the process it started; held by a test against a tiny fixture app that the gates build, including one fixture that does show a window and must fail; the README says what an app's code checks for the variable; and practices' testing rule names it as the example.

## plain-look · A second look beside the console one, for apps used by people who never open a terminal: one tokens file, read by an MUI theme, an extension stylesheet and SwiftUI, with its own controls

Goal: the kit's only look is the console look (swift/menu-bar: JetBrains Mono, near-black), and it covers only the panel under a menu bar icon. Apps for people who never use an agent, Beeline first, need Mac windows and extension pages in a plain look. Plain Look Studies (https://share.worktron.com/fVdlJMmrWcFOI118), C everywhere, Settings included, chosen 2026-10-28: a system typeface on warm paper (#f6f5f2, text #2a2c30, secondary #5c5f65, muted #8e9197, hairline #e2e0da; dark #1d1e20 with #e6e4df text), one accent per app, the console look's shape (hairline rows, no boxes or cards, status in words, actions as accent words, the build in a footer), and the kit's own controls, since the owner does not want macOS's or Chrome's default styles: a switch, a menu that reads as text, a text field in a hairline box, and removal in the error color only. Beeline's popup (extension/popup.html at beeline main 873623f) already has the structure and moves onto it when it takes the kit. Spacing on a 4px grid, as the page's revision 3 draws it: 20px sides in a popup and 24px in a window, 24px between sections, 8px from a label to its content, rows of 44px at least. The look reaches three kinds of surface, each drawn differently: web apps and Tauri windows are React and MUI, extension pages are plain HTML with no build step, and Swift apps are SwiftUI. Extension pages stay plain CSS, not MUI, chosen 2026-10-28: MUI would need a build step in extensions that update from their checkout by git alone, and React with MUI on a popup that loads fresh on every click. One TypeScript tokens file owns the colors, sizes and spacing, so no surface keeps its own copy. Found by the beeline-review thread, 2026-10-28.

Done when: one tokens file (light and dark, with the accent as the one input an app sets) is the only owner of the look's values; app-kit/web ships an MUI theme built from it, which an app passes to createTheme with its accent, drawn in the web fixture's hidden Chromium; the extension side ships a stylesheet whose CSS variables come from the same file (light and dark by prefers-color-scheme) with the section label, row, row with action, status words, controls and build footer, copied by `app-kit extension copy` and drawn light and dark in the extension harness's hidden Chromium; the Swift side ships the same colors and sizes as a package beside swift/menu-bar, held equal to the tokens file by a test, with SwiftUI views for the same pieces and the four controls, drawn through the menu bar theme's snapshot path with nothing on screen; an app sets only its accent; the README's web, extension and swift sections show each in use; and the Studies page's C mockups and the shipped pieces are compared side by side in pictures before landing.

Since, 2026-10-29: the menu bar panel draws in the plain look on its own branch (style), one look per app with plain the default, chosen by the owner: swift/menu-bar's `Look.app` and `Palette.plain(accent:)` now hold the plain values, ok in light a shade darker (#2a774b) so it reads 4.5 on a selected line. So the Swift side goes in that package, not a new one, and the tokens file must equal `Palette.plain`. What that branch's plan review found for the rest: MUI computes palette, typography and colorSchemes only from createTheme's first argument (node_modules/@mui/material/styles/createThemeNoVars.js deep-merges later ones raw), so the kit builds the theme itself, with `colorSchemes` and `cssVariables: true` rather than a mode argument; a copied stylesheet needs a `/* */` header, since the worker copies' `//` line would drop the `:root` rule after it, and `extension check` must cover the CSS copy; the stylesheet declares `color-scheme: light dark` so Chrome's own controls and scrollbars follow dark; SwiftUI has public custom Toggle and Menu styles but none for Picker or TextField, so the menu and the text field are kit views. And the four apps that copy one MUI color object (ai-buddy, buddy-system, disk-buddy, metamax) are console apps: they need a console MUI theme, not this one.

Also, chosen 2026-10-29 (the workspace-sweep thread's idea, the owner leaving the call to the style thread): the same theme builder makes the console MUI theme, so a web app picks its look as a menu bar app does. The tokens file holds the console values beside the plain ones (swift/menu-bar's `Palette` already holds both, which the equality test reads), and the builder takes the look and, in plain, the accent; page width and row height stay the app's own options, since they are all the four copies differ in. Evidence: client/src/theme.ts in ai-buddy (77 lines), disk-buddy (100), buddy-system (101) and metamax (119), at each project's main on 2026-10-29: ai-buddy's and disk-buddy's differ only in an `a` override and formatting, buddy-system's and metamax's only in pageMaxWidth (1200 and 1720), metamax's rowHeight 44 and formatting, and all four are #d4d4d4 on #050505 in JetBrains Mono at 13 with the same palette roles. Done when, added to the above: the web fixture draws the console theme too, and once it lands each of the four apps gets a ticket to drop its copy for it.

## host-helper-types · `app-kit/extension/testing/host` typechecks in an app that imports it

Goal: an app's `tsc --noEmit` fails as soon as one of its tests imports `startHostAsChrome`. extension/testing/host.ts:11 imports `noAnswer` from `../worker/port.js`, which has no `.d.ts` beside it, and an app's TypeScript reads no JavaScript under node_modules, so it stops with TS7016 "Could not find a declaration file for module '../worker/port.js'" (amazon-connector on v0.23.0, TypeScript 7, `allowJs`, `skipLibCheck`; `--maxNodeModuleJsDepth 1` does not help). The kit's own typecheck passes because it compiles the worker files itself with `checkJs`. Found moving amazon-connector to v0.23.0, 2026-10-29, which kept its own host test start-up for now. A `.d.ts` for the worker file a TypeScript module imports (as the Playwright steps have), or the refusal's words in a TypeScript module both import, would fix it.
Done when: a test in the kit typechecks a scratch app that installs the kit and imports `app-kit/extension/testing/host`, `app-kit/extension/copy` and `app-kit/extension/harness` under a plain strict tsconfig with no `checkJs`, and passes; the README's host test example compiles in such an app.
Do not touch: the worker files' behavior.
Needs: nothing.
Touches: extension/testing/host.ts, extension/worker/, test/.

## not-found-tap-size · The not-found page's home link is a 44-pixel tap target on a phone

Goal: web/NotFound.tsx:25-27 (v0.23.0) draws "Go to the home page" inline, one text line tall, and practices rules/interfaces.md asks for tap targets of at least 44px on a touch screen. sightline keeps its own not-found page until this lands (its link is 44px, client/src/Pages.tsx:910). Found by sightline's app-kit-adoption thread, 2026-10-29.
Done when: the kit's NotFound home link is at least 44px tall and wide on a touch screen, held by a browser test on a phone viewport in the web fixture.

## built-page-dot-folders · serveBuiltPage answers 404 for Vite's own folder

Goal: with `build: { manifest: true }`, which serveBuiltPage asks for, Vite writes `.vite/manifest.json` into the built folder, and serveBuiltPage serves any file there (web/server.ts:63-72 at v0.23.0), so the record of source paths is public at `/.vite/manifest.json`. It holds no secrets, but nothing a page needs is under `.vite/`. Found by sightline's app-kit-adoption review (researcher), 2026-10-29.
Done when: serveBuiltPage answers 404 for any address under `/.vite/` (and still reads the manifest itself), held by test/web-server.test.ts.

## request-without-gate · `request` takes its token from an app that runs its own sign-in, not only from SignInGate

Goal: app-kit's `request` (web/fetch.ts, `tokenFor`) reads the session only from `currentSession()`, which only `SignInGate` sets (web/sign-in/SignInGate.tsx:148), and `setCurrentSession` is not exported from `app-kit/web` (web/index.ts). An app that draws its own sign-in under Clerk's own `ClerkProvider` therefore cannot use `request`: every call would go out with no token and get a 401. argon-watcher is that app: its own fetch wrapper (src/lib/api.ts:37-83, a 401 reload latched for 15 seconds, the status read before the body) stays because of this, and threads `auth` through some forty calls. Found moving argon-watcher onto the kit, 2026-10-29 (argon-watcher's app-kit-adoption).
Done when: an app without the gate hands `request` its session (a token getter, a "now" token for keepalive, and what a refused session does) through one exported call or hook, documented in the README's web section beside `request`, held by unit tests of a 401's retry and refusal through it; argon-watcher's follow-up then deletes its wrapper.
Do not touch: SignInGate's own behavior.

## pull-crossing · PullToRefresh tells the app when a pull crosses its line, and shows that it is armed

Goal: argon-watcher's iPhone app ticks the phone (a light haptic impact) once as a pull to reload passes its line, and fills the mark solid once letting go would reload; its owner approved the tick on 2026-10-26 (argon-watcher .claude/plans/mobile.md, haptic-tick). app-kit's `PullToRefresh` (web/PullToRefresh.tsx:37-58) takes only `onPull`, `top` and `ignoreWhile`, and its mark only changes its border color, so argon-watcher keeps its own src/PullToReload.tsx rather than lose the tick. A callback on crossing (with the re-arm only some pixels back under the line, so a thumb resting on it fires once, as argon's lineTick does in src/lib/haptics.ts) lets each app give its own feedback; a solid armed mark is the kit's look to decide. Found moving argon-watcher onto the kit, 2026-10-29 (argon-watcher's app-kit-adoption).
Done when: PullToRefresh calls an `onArmed`-style callback once per crossing of its line, and its mark shows armed, each held by the kit's tests; argon-watcher's follow-up then deletes its own component.
Do not touch: how a pull starts and what it reloads.

## crash-check-past-service-worker · A crash's look for a newer build gets past the app's service worker

Goal: ErrorBoundary's look for a newer build (`servedEntry`, web/new-build.ts:38) is `fetch('/', { cache: 'no-store' })`, and in an app with a Workbox precache service worker that fetch is answered from the precache: workbox-precaching 7.4.1's PrecacheRoute matches on the URL alone, with no check of the request's mode or cache setting, and generateURLVariations turns `/` into the precached `/index.html` (directoryIndex). So the crash check always reads "the server serves this build" and never reloads onto a deploy; the new-deploy line's look (`lookForNewBuild`) asks the same way. Found moving urge-surfer onto ErrorBoundary (urge-surfer app-kit-adoption, landed 2026-10-29 as e8267ad; its vite-plugin-pwa generateSW precaches index.html). A likely fix: ask for `/?build` (any query), which misses the precache's `/index.html` match and is no navigation, so it reaches the server, where serveBuiltPage answers it with the index page and no-cache.

Settled since, by the kit's own offline copy (web/offline): its worker never answers that fetch, so an app on it needs no fix here. Still open for an app whose worker is a Workbox precache.

Done when: a browser test with a precache service worker controlling the page (serviceWorkers allowed, the page reloaded once so it is controlled) serves a newer build and finds the crash check reading it, and the same test without the fix fails.
Do not touch: the apps; each takes the fix with its next upgrade.
Needs: nothing.
Touches: web/new-build.ts, web/e2e, README.md.

## not-found-safe-area · The not-found page's heading sits below a phone's status bar in an app that draws under it

Goal: web/NotFound.tsx (v0.23.0) pads its top by 48px (`py: 6`), and an app whose page sets `viewport-fit=cover`, as every Tauri iPhone window onto a hosted site does, draws under the status bar, which is about 59px on a Dynamic Island iPhone, so the heading would sit under the clock. getter wraps the kit's page in a Box with `pt: 'env(safe-area-inset-top)'` (client/src/main.tsx, app-kit-adoption landing) until the kit does it itself. Found by getter's app-kit-adoption thread, 2026-10-29.
Done when: the kit's NotFound adds `env(safe-area-inset-top)` above its own padding (and the bottom inset below), a test holds the padding, and getter's wrapper can go.

## server-start-headers · appServer sends the baseline security headers on every answer, the health route's included

Goal: an app on `appServer` that adds Hono's `secureHeaders()` (nosniff, frame denial, referrer policy) gets them on every answer but `GET /api/health`, since the kit registers the health route before the app's own middleware can run, and Hono answers it first. argon-watcher found this on 2026-10-29 moving onto v0.25.1 (its review: the health answer lacks X-Content-Type-Options, X-Frame-Options and Referrer-Policy, while every other answer has them); argon's comment now names the gap. Every app would want the same headers, so the kit can send them itself, or take the app's middleware before its routes.
Done when: an app on appServer gets the baseline security headers on the health answer and every other, held by a test in test/server-start.test.ts, and the README's whole server says whether the app still adds `secureHeaders()` itself.
Needs: nothing.
Touches: server/start/index.ts, test/server-start.test.ts, README.md.

## opendb-idle-timeout · openDb can close idle Postgres connections before Railway's proxy drops them

Goal: lifeform could not take `app-kit/server/postgres`'s `openDb`, because it opens postgres-js with no options (server/postgres/index.ts, `postgres(location, { onnotice })`), and lifeform needs `idle_timeout: 20` and `connect_timeout: 10`: Railway's proxy silently drops a connection idle for long enough, and the first query after a long pause (a 40-second narration generation) wrote to a dead socket and failed with CONNECTION_CLOSED (lifeform server/db/index.ts). Found while moving lifeform onto app-kit (lifeform thread onto-app-kit, 2026-11-02). Either open Postgres with those as the kit's defaults, since every app on Railway's Postgres meets the same proxy, or take them as an option.
Done when: openDb's Postgres connections close themselves after an idle period shorter than Railway's proxy's, with a test, and the README says so.
Do not touch: the PGlite path.
Needs: nothing.
Touches: server/postgres/index.ts, its test, README.

## iphone-run-prints-page-address · `app-kit iphone run sim` says which page the build loads

Goal: an agent or person sees from the run's own output which page address the iPhone build loads. An address that does not answer still builds, exits 0 and prints "running in the Simulator", and the app is blank. In a trial on Getter, an agent lost one whole build to this, because Vite answered on `localhost` and refused `127.0.0.1`. An app whose page is a hosted site also loads the deployed site when given no address, so a page changed on a branch never shows, and nothing printed says so. `TAURI_PAGE_ADDRESS` is read by each app's shell at compile time, so the run can see it in its environment but not an app's own default or another variable, such as Argon's `TAURI_ARGON_URL`. Work out what can be said truthfully for each.

Done when: a Simulator run prints one `[iphone]` line naming the address it was given, or saying it was given none and that the app then loads its compiled-in default, and a test holds it.

## vite-env-example · the README's sign-in example compiles under Vite 8

Goal: the README's "An app built on it" example calls `signInFromEnvironment(import.meta.env)`, which fails an app's typecheck under Vite 8 with TS2559 ("Type 'ImportMetaEnv' has no properties in common with type 'PageSignInSettings'"): both settings are optional, so TypeScript treats the type as weak, and Vite's ImportMetaEnv declares neither. assay worked around it with a client/src/vite-env.d.ts declaring VITE_CLERK_PUBLISHABLE_KEY and VITE_SIGN_IN. Either the README shows that declaration beside the example, or the kit ships one an app references, so the example compiles as written.
Done when: an app that copies the README's example and runs its typecheck under Vite 8 gets no error, held by a typecheck of a fixture that uses it.
Found by: assay/onto-app-kit, 2026-11-02, moving assay onto v0.33.4.

## actool-hang · The icons test's Xcode compile hangs past its limit when the machine is busy

Goal: test/icons.test.ts "the icon sets it fills compile in Xcode for the Mac and the iPhone" runs `xcrun actool --compile` on the icon sets it draws, with a 120 second limit. In the first landing of testflight-icon-check (2026-11-02, load average near 100) the Mac compile ran the whole 120 seconds and was stopped (code -1, nothing printed), so the gates went red and the landing stopped; alone it passes in 4.4 seconds. Why actool hangs is unknown: it may wait on Xcode's shared asset catalog service, which several builds at once contend for. Found by the testflight-icon-check thread.
A lead, from the steady-tests thread on 2026-12-23: actool hands the work to Xcode's `ibtoold`, and most of a slow compile is that program starting. Two compiles started at once each started an `ibtoold` of their own, and the second took 5.7 seconds. In four whole-suite runs the same day, at load 36 to 65, the test took 5.6 to 12.3 seconds and never hung.

Done when: the cause is known from a reproduction (actool under a load like the gates' or beside a second actool), and the test either no longer hangs under that load or stops for a reason it names, with no longer limit as the fix; and the test's ordinary time, 2.3 to 6.3 seconds in eight whole-suite runs on 2026-12-23, is shorter or shown to be Xcode's compiler alone (one lead: start `ibtoold` once for both compiles).

## plan-landings-check-public · A landing of only plan files still refuses a personal fact

Goal: a landing that changes only `.claude/plans` skips every gate (`scripts/land.ts`, "the gates are skipped"), so nothing checks that the repository, which is public, stays free of personal facts. On 2026-11-02 a plan landed that way with an address `test/public.test.ts` did not allow, which turned that file's two tests red on main for every other thread until another landing allowed the address at 850283f. Running the file as it is would bring its own fault along: its history tests read `git log --all`, so another thread's unlanded local commit (1db5561 on 2026-11-02) stopped a landing that had nothing to do with it. The check on a landing looks at the files and commits that landing adds to main.
Done when: a test in `test/land.test.ts` shows a plan-only landing holding a home folder path stopped before it pushes, and one holding only allowed text landing with the other gates still skipped; and a personal fact in a commit on another local branch stops no landing.
Do not touch: what `test/public.test.ts` counts as a personal fact; the other gates, which plan-only landings keep skipping.
Needs: nothing.
Touches: scripts/land.ts, test/public.test.ts, test/land.test.ts.

## owner-recheck · The owner check asks again after a while instead of remembering each answer until restart

Goal: ownerCheckByEmail (authentication/owner/index.ts:15-26 at v0.33.4) keeps each user's yes or no for the life of the process, so an owner who removes or loses their verified address keeps access until the next deploy, and a user who adds the owner address is refused until then. Found while moving reminder-x onto app-kit, 2026-11-02 (a review finding accepted there as the kit's design).
Done when: a kept answer expires after a set time (a few minutes) and the next request asks the provider again, with a failed ask still not kept; a unit test with a fake clock shows a removed address refused after the expiry and allowed before it.
Do not touch: requireOwner's refusals and their wording.
Needs: nothing.
Touches: authentication/owner/index.ts and its test, the README's owner section.

## amazon-orders-unclosed-tags · A script or style with no closing tag is gone from the parsed page too

Goal: `parse` in `server/amazon-orders/index.ts:24-29` strips scripts and styles with patterns that search only up to the last closing tag, which keeps it linear on a page of unclosed tags. A `<script>` or `<style>` after that point reaches the parser and stays in the page, and a direct check found its trailing text read as `moreItems` from inside a card. The patterns also miss `</script >` and `</style >`, which HTML allows. So the README's "with its scripts and styles dropped" is untrue for such a page. Only a crafted page does this: over the 10 real order recordings the reader matched its source. Removing what is left after the parse, as well as before it, should be enough, since the before-parse strip is there because happy-dom's parser mishandles these tags inside `<svg>` and `<table>`.
Done when: a test holds that a page with an unclosed script inside a card, and one closed with `</script >`, has no `script` or `style` element after `parse` and that card's `moreItems` reads as its real count; the test "a page of unclosed script and style tags reads as none, and at once" still passes at its size; and "reading a page sent to a server fetches nothing it names, runs nothing in it, and leaves the process free to end" still passes.
Do not touch: the template parse, which is what keeps a page from acting on the server.
Needs: nothing.
Touches: server/amazon-orders/index.ts, test/amazon-orders.test.ts.

## amazon-orders-periods-year · The order history's periods follow the year on a server that runs past New Year

Goal: `PERIODS` in `server/amazon-orders/index.ts:85` is worked out once, when the module loads, from `new Date().getFullYear()`, as the README's table says. A server started in December and still running in January keeps asking for last year as "this year" and never asks for the new one, so orders placed in the new year are found only through `last30` and `months-3`. Getter and amazon-connector import `PERIODS` as an array, so a change has to say how they move.
Done when: a test with the clock moved across New Year holds that the periods asked for include the new year and still number 15, with the first two as they are; importers' move is written in the README's section; and the release line says minor if apps have to change.
Do not touch: `ordersPath`, `orderDetailsPath` and the readers.
Needs: nothing.
Touches: server/amazon-orders/index.ts, test/amazon-orders.test.ts, README.md.

## amazon-orders-server-types · The part typechecks in a server or tool compiled without the DOM library

Goal: `parse` returns the global `DocumentFragment` (`server/amazon-orders/index.ts:24`, with a cast at `:28`) and `textOf` takes the global `Element` (`:32`). The README says this part is for a server or a tool, and an app compiled with `lib: ["ESNext"]` should report `Cannot find name 'DocumentFragment'` in the kit's source. Nobody has compiled it that way yet, so first reproduce it. The kit's own `tsconfig.json` includes `DOM` and `DOM.Iterable`, so its gates cannot catch this. happy-dom exports its own types, which would also remove the cast.
Done when: a test typechecks `server/amazon-orders/index.ts` under a config with no DOM library and finds no errors; the kit's own typecheck stays at zero errors; and amazon-connector's and getter's use of `querySelector` and `querySelectorAll` on what `parse` returns still typechecks, shown by the shape the test uses.
Do not touch: what the functions do at run time.
Needs: nothing.
Touches: server/amazon-orders/index.ts, a test in test/.

## menu-bar-plain-copy-line · the menu bar theme's copy line in a plain tone

Goal: `ItemLine` in `swift/menu-bar/Sources/MenuBarTheme/Pieces.swift` always draws its text red, because it was made for problems. Fleet's menu bar app (worktron/fleet, `apps/menubar/Sources/Panel.swift` `LaterLine`) needed the same line in plain text for by-hand installs ("when you have a minute"), and wrote its own, which copies on click but cannot join the arrow keys since `Selectable` is internal. Add a tone to `ItemLine` (default `.error`, as today) so an app can draw a plain or secondary line with the theme's selection and "copy"/"copied".
Done when: `ItemLine(text, copy:, tone: .text)` draws in the given tone with arrow-key selection, its snapshot sample is in the theme's gallery, and a release tag exists; fleet's `LaterLine` can then be replaced by it at that tag (a fleet change, after).
Needs: none.
Touches: `swift/menu-bar/Sources/MenuBarTheme/Pieces.swift`, the snapshot samples.

## simulator-lock-races · The Simulator places and shut-down times have no race left

Goal: two rare races remain from the v0.36.0 Simulator work, both raised by its review. First, the lock in tauri/state.ts takes over a lock whose holder is dead with a plain write, so two runs that both find the same dead holder can both count places at once and boot a third Simulator for a while. Second, `app-kit iphone-simulator keep` writes the new time without the lock, so a watcher or a waiting run that read the old time just before can shut the Simulator down anyway. Make the takeover exclusive, and have keep and every shut-down for a time that has come decide under the same lock, reading the time again there.
Done when: a test holds two takeovers of a dead holder's lock and only one wins, and a test holds keep against a watcher at the same moment and the Simulator stays up with the new time; both fail on the code before.
Needs: nothing.
Touches: tauri/state.ts, tauri/iphone-simulator/lifetime.ts.

## amazon-cart-empty-grocery · readCart's handling of an empty grocery cart is known from a recording, not guessed

Goal: no empty Amazon Fresh or Whole Foods Market cart has ever been recorded, so `app-kit/amazon-cart` does not know whether its page keeps the expanded grocery cart's checkout box naming the store (`#sc-fresh-buy-box` / `#sc-alm-buy-box` with `data-brand-id`). If it does, `readCart` reads it as a cart with no lines; if not, `readCart` throws `NotTheCart` ("The page's grocery cart has no checkout box naming its store"), and Getter would log an error where the person just checked out and emptied the cart. After the owner's next grocery checkout, record the empty cart page read-only with `amazon-connector raw GET '/cart/localmarket?almBrandId=<brand id>' --save cart-fresh-empty` (never by removing anything from a cart), add a scrubbed fixture to `test/fixtures/amazon-cart/` as its README says, and make `readCart` read it as that store's empty cart. A signed-in empty regular Amazon cart is unrecorded too; take one if it happens.

Done when: `test/amazon-cart.test.ts` reads a scrubbed fixture made from a recorded empty grocery cart as that store's cart with no lines (or the recording shows it cannot be told apart, and the README says so), and the README's "An empty grocery cart has never been recorded" paragraph and `test/fixtures/amazon-cart/README.md` say what the recording showed.

## mac-release-requirement · A Mac release whose signature would cost installed copies their permissions is refused

Goal: `app-kit mac release` checks the signing identity only by its name (tauri/mac-release/release.ts:120-125, `security find-identity`, and :179-182, `Authority=` in `codesign -dv`). A self-signed certificate of the same name made on another Mac passes both, but the release it signs has a different designated requirement (`codesign -d -r-`), and macOS ties Full Disk Access and other permissions to that requirement: every installed copy that updates to it loses them, silently. Either refuse a release whose designated requirement differs from the last release's (read from the last release's app, or recorded beside latest.json), or have the README's "Releases and updates" say how to export the one certificate to each Mac that releases, and refuse an identity whose certificate hash is not the recorded one. Found reviewing argon-watcher's Mac updates plan, 2026-11-05.

Done when: a release signed by a same-named but different certificate stops before publishing with a message naming both requirements, held by a unit test with recorded `codesign -d -r-` output, and the README says how a second Mac gets the same certificate.

## install-without-tarballs · Apps install app-kit without GitHub building a tarball on each install

Goal: every app takes app-kit in as `github:worktron/app-kit#<tag>` (README, "Taking it in"), so each `bun install --frozen-lockfile` (in CI, in Railway's build, in the TestFlight watcher and in `app-kit mac release`) asks `api.github.com/repos/worktron/app-kit/tarball/<commit>`, which GitHub builds on request. On 2026-11-06 that request answered 504 after about 11 seconds again and again: argon-watcher's pull request #189 (a plan-only change) failed CI three times at "install deps" with `error: GET https://api.github.com/repos/worktron/app-kit/tarball/3516c0a - 504` before a fourth attempt passed, and from the Mac the same address by short and full commit and by tag v0.43.0 answered 504 while tag v0.41.0 answered 200, with GitHub's status page reporting all systems operational. Thirteen projects install the kit this way; three have CI (argon-watcher, lifeform, reminder-x), and any Railway deploy can hit the same wait. The proposed fix: each release is also published as a package to a registry that serves stored files, npm being the likely one (whether GitHub's own registry asks for a token even for a public package, which would complicate Railway builds, is to be checked), and apps install `app-kit@<version>` on their next upgrade. Until then, the README's "Taking it in" gives the few lines that keep bun's download cache between CI runs, keyed on `bun.lock`, so a run that does not change the lockfile never asks GitHub. Seen on one day only so far: if it does not recur, the README note alone may be enough, and that is the first thing to decide.
Done when: either a release is installable as `app-kit@<version>` from a registry with no token, the release step publishes it, the README's "Taking it in" says to install it that way, and one app (argon-watcher) builds on CI and on Railway from it; or the owner decides the README note is enough. Either way the README holds the CI cache lines.
Do not touch: how apps upgrade beyond the one install line; the kit's code.
Needs: the owner's choice between publishing to a registry and the README note alone.

## gate-held-placeholder-over-app · The gate's held placeholder covers the app instead of pushing it down

Goal: while `SignInGate` holds its placeholder under `waitForFirstDraw`, it draws the placeholder (`{holding && held[1]}`, web/sign-in/SignInGate.tsx:349 at v0.43.1) before the hidden app, which already lays out (`visibility: hidden`, `display: contents`). An app whose placeholder is a full page, as most are, pushes its hidden screen a screen down, so a scroll made during the hold (an app's own scroll keeper, a link to a row, a test that scrolls to a row) lands a screen off once the placeholder goes. argon-watcher hit it on 2026-11-06 moving onto the gate: its phone test "back by the Topics link also selects the row" failed 2 of 4 runs, and Argon fixed it on its own side by drawing its placeholder `position: fixed` over the page (src/App.tsx `Placeholder`, ticket sign-in-gate). The gate should do that for every app: draw what it holds over the app, so the hidden app lays out where it will draw.
Done when: the kit's web fixture, given a full-height placeholder and `waitForFirstDraw`, scrolls to a row of its hidden screen during the hold and finds the row at the same page offset once the screen is drawn, held by a browser test; the README's "Sign-in gate" says the held placeholder covers the app; argon-watcher can drop its own `position: fixed` in a follow-up.
Do not touch: what the gate shows when, and the `data-sign-in-gate` mark.
Needs: nothing.
Touches: web/sign-in/SignInGate.tsx, web/e2e, README "Sign-in gate".

## google-refusal-wording · A refused Google sign-in says to try Google again, not to send a new code

Goal: the Clerk adapter's `startGoogle` (authentication/clerk/google.ts:34 and :39 at v0.43.1) words a refusal with `messageFor` from email-code.ts, the emailed code's words. When Clerk refuses the start of a Google sign-in for too many requests, the person who tapped Continue with Google reads "Too many tries. Wait a minute, then send a new code." (seen in argon-watcher's browser tests on 2026-11-06, under the development instance's rate limit). Every other refusal there reads "Signing in did not work. Try again." with no word of Google. Google's start gets words of its own, such as "Too many tries. Wait a minute, then continue with Google again.", and the emailed code keeps its own.
Done when: a unit test of `startGoogle` with a stand-in Clerk that answers `too_many_requests` gets the Google wording, and one that answers an emailed-code refusal through `sendEmailCode` still gets "send a new code"; no message reached from Google's start names a code.
Do not touch: the emailed code's words.
Needs: nothing.
Touches: authentication/clerk/google.ts, authentication/clerk/email-code.ts, test/clerk.test.ts.

## store-zip · `app-kit extension publish`: the Chrome Web Store zip and upload, once a second extension publishes

Goal: every extension publishes to the Web Store through one script (practices' rules/extensions.md), and Getter wrote its own: its scripts/extension-zip.ts (main eefec52) builds the zip from a clean checkout at origin/main's tip, drops the manifest's `key`, stamps `version` as `1.0.<commit count>`, refuses a version not above the Store's and a Store key that is not the manifest's, and uploads and publishes through chrome-webstore-upload 6.0.1 (Google's v2 API) with the login in `op://agents/Chrome Web Store API`. Moving it into the kit was cut from the marketing plan (.claude/plans/marketing.md, review finding 1) because it would serve only Getter: the next two extensions headed for the Store both have pages Getter's zip never follows. Beeline's manifest has a popup, an options page and a web-accessible page; always-be-closing's has a popup and toolbar icons (`action.default_icon`), and its scripts/strip-dev-permissions.sh drops `nativeMessaging` from the Store's manifest. Start this when always-be-closing publishes.

Shape, from the plan's review: the zip follows the worker's imports (`unlistedImports`), rule files, icons, `action.default_icon`, and each HTML page the manifest names with the scripts and styles it loads; every other manifest field that can name a file is refused by name from an allowlist rather than skipped; the app names development-only permissions to drop; the commit and a clean tree are checked again just before upload (as tauri/mac-release/release.ts does); publish's `warningInfo.warnings` are printed; `app-kit extension listing` runs first and its failure stops the upload; the README says the Google login must come from an Internal consent screen or one In production, since a Testing one's refresh token expires after 7 days. Getter and always-be-closing move onto it in the same work.

Done when: `app-kit extension publish` builds a zip from a fixture extension with a popup, an options page and a toolbar icon that holds exactly the files the manifest leads to, refuses a manifest field it cannot follow by name, and drops a named permission; run on clones of Getter and always-be-closing, each zip's file list and manifest match what their own scripts build apart from the version; both apps' publish scripts call it.

## app-store-listing · The App Store listing kept in the app's repository and sent through App Store Connect, with its checklist

Goal: Getter's iPhone app is on TestFlight (app-kit's tauri/testflight) and moving toward release, published but private if the owner chooses (Apple's Unlisted App Distribution), and its listing would be typed into App Store Connect by hand. Unlike the Chrome Web Store, Apple's App Store Connect API sets the listing: name, subtitle, description, keywords, promotional text and what's new on appStoreVersionLocalizations and appInfoLocalizations, and screenshots through appScreenshotSets and appScreenshots (reserve, upload, commit). The kit already holds the App Store Connect key and calls (tauri/testflight/key.ts, app-store-connect.ts). The same checklist idea as `app-kit extension listing` (v0.45.1) applies: each field's length limit (name and subtitle 30, keywords 100, promotional text 170, description 4000, to be confirmed against Apple's current documentation), the privacy policy and support links answering, the build's version above the live one, and the dashboard-only steps named as the owner's (App Privacy answers, age rating, export compliance, pricing and countries, review notes with a demo sign-in).

Done when: Getter's repository holds its App Store listing as a file; an app-kit command checks it and prints passed, failed or yours as the extension check does, and with a flag sends the text and the screenshots Getter's `bun run store:images` writes with `app-kit web drive` (dist/store/iphone-6.3, iphone-6.9, ipad-13) to App Store Connect for the version being prepared; a unit test with recorded App Store Connect answers holds each call; run on Getter, App Store Connect shows the listing text from the file.

## iphone-duo-sizes · `app-kit web drive` writes App Store images for iPhone Duo's two displays

Goal: Apple's screenshot specifications page (developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications, read 2026-11-06) lists iPhone Duo with an outer display at 1398 by 2034 pixels and an inner display at 2007 by 2853, portrait. It says screenshots for it "will be required for any app using the iOS 27.1 SDK or later" starting in April 2027. `app-kit web drive` (v0.45.5) has App Store sizes for iPhone 6.3-inch, iPhone 6.9-inch and 13-inch iPad only, so an app on that SDK would have no Duo images to upload. Raised by Getter's store-images thread on 2026-11-06.

Shape: two more sizes in web/drive.ts's SIZES (a CSS viewport and scale whose product is each display's pixels exactly, drawn as the iPhone app like the other App Store sizes), confirmed against Apple's page and a Duo Simulator's screen size at the time it is built; Getter adds them to its `store:images`.

Done when: a steps file with each Duo size writes an image of exactly that display's pixels with no alpha channel, held by web/e2e/drive.e2e.ts's store size test, and the README's size table lists both.

## text-size-row-arrow · the Text size menu's arrow never covers its value at large sizes

Goal: in `TextSizeSetting` (web/TextSizeSetting.tsx, v0.45.4), at 200% chosen on a 375-pixel phone the menu's arrow is drawn over the value, so it reads "200%" with the arrow across its last character. The arrow and the select's right padding are sized in pixels while the value grows with the root size (seen in assay's browser test screenshot of its Settings page at 200%, assay e2e/text-size.e2e.ts). Size the arrow's room with the text, or move the arrow clear of the value.
Done when: a kit browser test at 200% and at the largest Text Size finds the arrow's box and the value's text not overlapping, with screenshots looked at in light and dark.
Found by: assay/app-kit-v0-45-4, 2026-11-06.

## iphone-app-extensions · An iPhone app built with Tauri ships an app extension, such as a share sheet entry, signed by the TestFlight upload

Goal: metamax's iPhone app sends a screen recording to the Mac from its New thread screen (metamax main b797eb8, 2026-11-07), and the owner wants the same from the iPhone's share sheet, so a recording goes to metamax from Photos without opening the app. A share sheet entry is an app extension: a second target with its own bundle id inside the app, which Tauri neither makes nor keeps, since it regenerates the Xcode project under gen/apple. tauri/testflight/signing.ts signs one target: it fetches the App Store provisioning profile for the app's own bundle id (bundleIdentifier) and hands it to Tauri as IOS_MOBILE_PROVISION, so an extension inside the app would go to App Store Connect unsigned or with the wrong profile. What the kit would need, all to confirm against Apple's and Tauri's documentation when built: the extension's Swift sources kept in the piece's folder and added to the generated project on every build (as the iPhone plugins are built from node_modules); its App ID and App Store profile made through the App Store Connect calls the kit already holds (tauri/testflight/app-store-connect.ts); an App Group both targets share, so the extension can hand a large file to the app, since an extension's memory is limited (recalled as about 120 MB) and a recording runs to a gigabyte; and the upload signing each target with its own profile. Raised in the app-kit thread screen-recording on 2026-11-07, from the metamax thread share-video, which left the share sheet as a later step for this reason.

Done when: an app on the kit names an extension's folder, and `app-kit testflight upload` builds it into the app, makes or reuses its App ID, App Group and profile, and signs both targets, held by unit tests with recorded App Store Connect answers and a signing build for the iPhone simulator in the gates; and metamax's iPhone app, on a TestFlight build, shows metamax in the share sheet for a video in Photos.

## clerk-google-client-check · A browser test step fails when an app's Clerk development instance is on Clerk's shared Google client or lacks the Google permissions the app asks for

Goal: an app that asks Clerk's Google connection for more than sign-in (Timescale asks for Google Calendar, getter for Gmail) learns from its own sign-in tests, in seconds and by name, when its development instance is on Clerk's shared Google client or its connection's scopes lack what the app asks for, instead of a Connect or Reconnect test timing out with no reason. Found 2026-11-07 in Timescale (clerk-dev-google-client, landed f9092f5): its development instance had no Google client of its own, and since 2026-10-30 Clerk refuses extra permissions on the shared client (400 `oauth_additional_scopes_not_supported_for_shared_credentials`, clerk/clerk-docs 6dbdb3634), so the Mac app's Reconnect test failed on every branch for a day before anyone found why. The check needs no account: `POST <frontend api>/v1/dev_browser` for a token, then `POST /v1/client/sign_ins?__clerk_db_jwt=<token>` with `strategy=oauth_google` and a `redirect_url`, and the answer's `response.first_factor_verification.external_verification_redirect_url` carries Google's `client_id`, `redirect_uri` (on `clerk.shared.lcl.dev` for the shared client) and `scope`. The Frontend API host comes from the publishable key. Timescale's AGENTS.md (Hosting, "One Google approval") describes it. Build it as a kit test step that each app calls with the permissions it needs, then have Timescale and getter call it.
Done when: a kit test step, given an app's publishable key and the Google permissions it needs, fails naming the cause against an instance on Clerk's shared Google client or missing a permission, and passes against Timescale's development instance as it is now; Timescale's sign-in tests call it.

## label-secondary · The plain look's section label in secondary gray on the web and in an extension, as in the menu bar theme

Goal: since v0.47.0 a plain section label draws in secondary gray in the menu bar theme's panel and windows (swift/menu-bar's LabelText), because muted (#8e9197) measures 2.9 to 1 on the plain paper #f6f5f2, under 4.5 to 1. The web theme's label (web/theme.ts, the overline variant, `text-disabled`, which is muted) and the extension stylesheet's `.label` (extension/look.css, `color: var(--muted)`) still draw it in muted, so the plain look's one label is two colors and fails contrast on the web and in an extension. Move both to secondary, make PLAIN_SIZES' label comment in look/index.ts and the Swift copy say secondary everywhere, and rewrite README's "The plain look's pieces in MUI" line, which says muted. Left out of the menu-sections work (v0.47.0) by the owner's choice, 2026-11-07, as beyond that brief.

Done when: a plain web page's section label and an extension page's `.label` draw in the plain secondary color in light and dark, a test holds each (test/theme.test.ts for the overline, a look.css test for `.label`), the extension fixture's copy matches (`bun bin/app-kit.ts extension copy extension/test/fixture/kit`), and the README says secondary.

## persona-timeline · `app-kit web drive` waits with no taps and writes a timeline, and Sightline drives with it

Goal: `app-kit web drive` (v0.46.1) drives an app's seeded server headless from a steps file, and still lacks a timeline file per run: each step, its screenshot, the time on the page's clock, with flags for a screen that waits forever, a stretch where nothing on screen changes, and the same line shown twice. Sightline still runs its own `scripts/persona-look.ts`; the kit's driver was shown to give the same screens on Sightline's main 59d9b14 (identical trees and image bytes), but Sightline is on app-kit v0.23.0 and was not moved.

What AI people needed of it is answered: they play through `app-kit people` (README "AI testers"), where a person waits with no taps (`wait`, up to ten minutes) and their acts.jsonl holds each act, its pictures, the time and what the app held. So a persona who sits through a whole call, as urge-surfer's experience plan needs, takes that, and only a scripted run needs a `wait` step here.

Shape: a `wait` step and a timeline written beside the images, in web/drive.ts, held by web/e2e/drive.e2e.ts. Sightline moves to `app-kit people` for its walk-through, or to `app-kit web drive`, and deletes its own driver and its test.

Done when: a steps file with a wait writes a timeline whose flags each fire on a test page made to show them, held by app-kit's tests; Sightline's walk-through runs on one of the kit's two and its scripts/persona-look.ts is gone.
Do not touch: the persona files and serve commands, which stay each project's own.

## gate-refused-account · The sign-in gate shows a signed-in stranger that their account is not allowed

Goal: `requireOwner` and `requireInvited` from `app-kit/authentication/owner` answer a signed-in person who is not the owner, or not invited, `403 {"error":"This account is not allowed to use <appName>"}`, but the web kit acts only on a 401 (`web/fetch.ts`: a 401 is retried with a fresh token, then the gate shows the sign-in screen saying the session ended). A 403 is thrown as an ApiError that the gate never sees, so that person sits in front of an app whose every request fails. Timescale kept its own owner check, answering 401, for this reason when it moved to v0.47.1 (2026-11-07, timescale pull request #98). The gate should take a 403 with the refused-account answer and show the sign-in screen saying this account is not allowed in, with Sign out and the other way in, in the app's own words, as getter, argon-watcher or any app using requireOwner would want.
Done when: in the kit's browser tests, a signed-in stand-in user the server refuses with that 403 sees the sign-in screen saying the account is not allowed, can sign out and sign in as the owner, and the app's screen never draws for them; and the README's "Owner only" section says what the person sees.

## claude-web-research · One shared helper for asking Claude with web search, used by getter and finances

Goal: getter's product research (`getter/server/research.ts`, `claudeResearcher`) and finances' Tally (`finances/server/tally.ts`, `claudeLookUp`) each carry the same loop for asking Claude with the web search tool: resend the turn when the search pauses (`pause_turn`), collect every URL the searches returned and drop any source the answer names that no search returned, refuse on `refusal`, read the structured answer, and log each turn's searches and tokens. Finances copied it on 2026-11-07 with the owner's approval rather than wait on this. Move the loop into app-kit (for example `app-kit/server/claude-research`), taking the client, model, system prompt, tools, output schema and a log prefix, and switch both apps to it; getter keeps its fallback option and Amazon link checks on top.
Done when: both apps call the one helper, each app's existing tests pass unchanged, and neither keeps its own copy of the pause loop or the source check.

## postgres-template-step-cheaper · A new migrations folder's test template costs less, so the failed-migration test stops timing out under load

Goal: since postgres-tests-do-less-work, the first test database in a process loads PGlite's ready-made empty database, and the set-up no longer times out. What times out next in `test/postgres.test.ts` under load is "a migration that failed is tried again once it is fixed, in the same test process", held to Bun's 5 seconds: it makes a migrated template for a fresh migrations folder twice (load the empty database, migrate, save the files, load them again), about 0.32 seconds unloaded on the Mac mini, the same on the old code and the new. On 2026-11-07, beside 80 busy processes on the mini's 8 cores (load 33 to 115), it timed out in 3 of 3 runs on the old code (5.7 to 5.9 s) and 5 of 5 on the new (6.5 to 7.4 s, before the ready-made files were unzipped once, which brought it back to the old cost). On the 18-core Mac it never ran before, since the set-up failed first. Every app's first test database per migrations folder pays the same template step, so making it cheaper helps apps too; trace where its time goes before choosing how.
Done when: with no time limit raised, `test/postgres.test.ts` passes five runs in a row on a machine other sessions are not using (the Mac mini over Tailscale, after the user's yes to it and how long), beside enough lowest-priority busy processes that the old code fails, and the commit says the template step's time before and after.
Do not touch: time limits in the tests or bunfig.toml; what `openDb` does for apps; the ready-made empty database start-up.
Needs: nothing.
Touches: server/postgres/index.ts, test/postgres.test.ts.

The same work, folded in from postgres-tests-do-less-work when it was dropped (2026-12-24):

> ## postgres-tests-do-less-work · test/postgres.test.ts stops timing out on a busy machine because it does less work
>
> Goal: the database tests build real embedded Postgres databases under a fixed time limit, and on a busy machine they run out of it, which stops landings that changed none of their files. On 2026-11-02 the file failed all three times it was run alone at load 250 to 310, a different test timing out each run; a clean copy of main failed in it too; and a landing with 686 of 687 tests passing stopped on the `openTestDb` set-up taking 18.9 seconds against its 15 at load above 400. The time taken is all that is measured so far: where it goes is not traced, so trace it first. `server/postgres/index.ts` makes an empty database once per test process, and its comment says PGlite starts from files in about a tenth of the time, so saving those files once per test run is the first idea to try, untested. `test/land.test.ts` and `test/command.test.ts` also time out at load around 300, on clean main too, cause unknown: this ticket does not settle them, and says what it learned about them.
> Done when: with no time limit raised, `test/postgres.test.ts` passes five runs in a row beside enough CPU-busy processes to hold the load at twice the machine's cores or more, the same runs on the old code fail, and the plan or the commit says how much time the file's set-up took before and after.
> Do not touch: time limits in the tests or bunfig.toml; what `openDb` does for apps.
> Needs: nothing.
> Touches: server/postgres/index.ts, test/postgres.test.ts.

## console-app-bar-light · The console look's app bar draws its title in the theme's text color in light

Goal: `lookTheme({ name: 'console' })` leaves MUI's AppBar in its default `color="primary"`, so the bar's title and icons take primary's contrast text, white, while the console look paints the bar in `surface` (#f0f0f0 in light). In light the title is white on light grey and cannot be read; in dark it happens to read. The plain look already sets `MuiAppBar: { defaultProps: { elevation: 0, color: 'inherit' } }` (web/theme.ts:106); the console look's MuiAppBar (web/theme.ts:218) sets only styleOverrides. Found by buddy-system's move to v0.47.1 (2026-11-07, pull request 15), which works around it with `<AppBar color="inherit">` in client/src/features/BuddySystemApp.tsx; every console app that takes light mode hits the same.
Done when: the console look's MuiAppBar has `defaultProps: { elevation: 0, color: 'inherit' }`, the look's e2e draws a console app bar in light and holds its title's color to CONSOLE.light.text, and CHANGES.md tells console apps they may drop their own `color="inherit"`.
Do not touch: the plain look.

## phone-web-icons · `app-kit icons render --web` draws a phone app's home-screen icons full-bleed, for its maskable icon

Goal: an app that runs on phones can draw its web icons with `app-kit icons render` and drop its own icon script. Today `--web` writes `icon-192.png` and `icon-512.png` from the whole 1024 drawing, the Mac's shape (`icons/render.ts` at v0.47.1, line 185, `mac(size)`): an 824 tile with rounded corners inset on a see-through margin. A phone app's web manifest wants them opaque and full-bleed, and lists the 512 as `purpose: 'maskable'`, which Android crops to its own shape, so an inset tile on transparency shrinks the installed icon and can show see-through corners. urge-surfer declined `icons render` for this in its move to v0.47.1 (pull request 160, 2026-11-07) and keeps scripts/make-icons.ts, which renders through Chromium and `tauri icon`; its current icons are opaque (`sips -g hasAlpha`: no) and its manifest lists icon-512 as maskable (vite.config.ts).

Shape: a way for `--web` to draw the manifest icons from the tile alone, its corners filled in the tile's own colour as the iPhone icons already are (`phone(size)`), whether as a flag (`--web-shape phone`) or by default when the app has an iPhone icon set; the README's "icons/" section says which a phone app passes and that a maskable icon needs it. Then urge-surfer moves onto it: a `design/icon/app-icon.svg` framing its full-bleed drawing, `--icon-set src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset --tauri src-tauri --web public`, sharp as a dev dependency, and scripts/make-icons.ts deleted.

Done when: `icons render` on a fixture drawing writes `icon-192.png` and `icon-512.png` with no alpha channel and the tile filling the square, held by a test in test/icons.test.ts; and urge-surfer's icons rendered by it match its current ones within a shade, its make-icons.ts gone.
Found by: urge-surfer's app-kit-v0-47-1 thread, 2026-11-07.

## account-menu-sign-out-step · AccountMenu's Sign out runs the app's own step first, such as clearing unsent drafts

Goal: argon-watcher cannot take `AccountMenu` from app-kit/web in place of its own menu (src/UserMenu.tsx), because its Sign out also forgets the person's unsent drafts (`useSignOutAndForgetDrafts` in src/Settings.tsx), and the kit's menu takes only `items`, `button` and `showName` (web/AccountMenu.tsx at v0.48.0), calling `useSignOut()` directly. Taking it would leave drafts readable on a shared machine after sign-out. Either AccountMenu takes a step to run before sign-out, or SignInGate takes one that every sign-out runs (the Mac menu's Sign Out, through useWindowMenu, too), which is the better owner since sign-out has more than one door. Found by argon-watcher's app-kit-v0-48-0 thread, 2026-11-08.

Done when: an app's own step runs, and finishes, before the session ends on every sign-out the kit offers, held by a test; the README's account menu section shows it; argon-watcher can then drop src/UserMenu.tsx (its own ticket).

## opendb-without-migrating · openDb opens without migrating, for an app that migrates before each deploy

Goal: argon-watcher cannot take `openDb` from app-kit/server/postgres, because openDb migrates on open, and argon migrates once before each deploy (server/db/migrate.ts, run by its deploy) so that a failed migration stops the deploy rather than a running server; it also opens postgres-js with `prepare: false` (server/db/client.ts). An option to open without migrating, and to pass postgres-js options (as opendb-idle-timeout asks for lifeform), would let it. Found by argon-watcher's app-kit-v0-48-0 thread, 2026-11-08. Decide with opendb-idle-timeout, which wants options too.

Done when: openDb can open Railway's Postgres without migrating and with the app's postgres-js options, held by a test, and the README says when an app picks that.

## age-in-playwright · A browser test can write the age a row should show with the kit's own age

Goal: a browser test that checks a row's "how long ago" cannot import `age` from `app-kit/web/age`: Playwright stops the whole suite at load with "Stripping types is currently unsupported for files under node_modules" for node_modules/app-kit/web/age.ts. argon-watcher's e2e/mobile.spec.ts (app-kit-v0-48-0 thread, 2026-11-08) had to write the expected date by hand with `toLocaleDateString('en-US', { month: 'short', day: 'numeric' })` and its own same-year rule, which drifts from the kit's words the day `age` changes. Every app that tests its dates meets this; the kit's other Playwright pieces are already plain JavaScript (web/playwright.js). Ship `age` where a Playwright test loads it (a .js beside age.ts, or from `app-kit/web/playwright`), with one source of the words.

Done when: a Playwright spec in an app imports the kit's age and its expectation matches what the page draws, held by the kit's own e2e importing it the way an app does; the README's age section says where tests take it.

## changes-say-which-apps · Each CHANGES.md line says which apps it concerns, so an upgrade adds nothing unused

Goal: CHANGES.md's v0.48.0 line reads "add @electric-sql/pglite-prepopulatedfs as a dev dependency at exactly your @electric-sql/pglite version", which concerns only an app that opens PGlite or `app-kit/server/postgres`'s openDb; argon-watcher does neither (no import of either; its tests run on real Postgres), and an upgrade thread following the line as written would add an unused dependency. The README's own wording ("An app with tests also installs…" under the Postgres part) has the same scope gap. The same file's v0.47.2 entry repeats its one line twice ("Messages Service moves to this tag for its first release…"). Found by argon-watcher's app-kit-v0-48-0 thread, 2026-11-08.

Done when: the landing that writes CHANGES.md from Urgency and Apps lines names the apps a line concerns ("an app that opens PGlite or openDb: …"), v0.48.0's line and the README sentence say so, and a duplicated line in one version is refused by the writer, with a test.

## clerk-transfer-recorded · Record Clerk's answer to the right code for a new address, which the kit only knows from Clerk's docs

Goal: test/fixtures/clerk-sign-up.json and the README's sign-up paragraph say the right code's answer for an address with no account was never recorded, so test/clerk.test.ts uses Clerk's documented sign_up_if_missing_transfer. On app-kit v0.52.2 the neighbors app's sign-in test against its Clerk development instance saw it for a new +clerk_test address with code 424242: POST /v1/client/sign_ins 200 needs_first_factor; prepare_first_factor 200; attempt_first_factor 404 with code sign_up_if_missing_transfer and verification status transferable; POST /v1/client/sign_ups 200 complete, verified. Clerk's own SignIn component checks the verification's status transferable (SignInFuture.isTransferable) rather than the error code. Found by the sign-up-send-code thread, 2026-11-08.

Done when: the fixture holds the recorded attempt_first_factor and sign_ups answers (ids and address replaced), the test that makes the account reads them instead of a hand-written error, the README no longer says the answer is unrecorded, and checkEmailCode either also accepts the transferable status or the README says why the error code is enough.

## clerk-after-code-states · After a right emailed code, a second step or a device check is told as such, not as a plain failure

Goal: checkEmailCode (authentication/clerk/email-code.ts) treats any sign-in status other than complete after verifyCode as "Signing in did not work. Try again." Clerk's sign-in-or-up guide names two more: needs_second_factor (the account has a second factor) and needs_client_trust (a new device needs a check). A person in either case is told to try again, which can never work, and the server log says nothing. Investigate first: whether any app on the kit can reach either status with its Clerk settings, and if so, what the gate should say or do (a line naming the step, or a log line naming the status). Found by the sign-up-send-code thread, 2026-11-08, from Clerk's guide (clerk.com/docs/guides/development/custom-flows/authentication/sign-in-or-up).

Done when: a unit test holds what the person is told and what is logged for each of needs_second_factor and needs_client_trust after a right code, or the README says the kit's sign-in assumes neither and why.

## reload-alarms-next-chrome · Run the 200-reload alarms check again on Chrome 157
Written by: app-kit/extension-reload-alarms

Goal: extension/e2e/reload-alarms.ts found on 2026-11-08 that after each of 200 self-reloads, on Chrome for Testing 156.0.8078.4 (Playwright's Chromium) and 156.0.8078.80, the alarm reached the stopped worker and ran its job, so a silent day in one of our extensions stays unexplained on those builds. The fault it looks for, an alarm missing or held but undelivered after `chrome.runtime.reload()`, could arrive with a later Chrome. Once the installed Chrome is on 157, run it again, 200 reloads on Playwright's Chromium at whatever version the kit then pins and 200 on Chrome for Testing at the installed Chrome's version, and write the result beside the first in the README's "Alarms after a self-reload" section.
Done when: the script's reports for both browsers on 157 are in the README section, with the versions and counts; when any reload left an alarm missing or undelivered, a ticket for the work-around is on the backlog with the script's report quoted.
Do not touch: the self-reload's rules for when to reload; the gate test "after a self-reload, an alarm starts the stopped worker and its job runs", unless the new result shows it misses the fault.
Needs: the installed Chrome on version 157.
Touches: README.md, possibly extension/e2e/reload-alarms.ts if Chrome for Testing's downloads change.

## testflight-extension-recordings · The TestFlight upload's extension tests use Apple's recorded answers for App ID registration and an App Group profile
Written by: app-kit/share-extension-signing

Goal: the extension signing in `app-kit testflight upload` (v0.52.3) was tested against App Store Connect answers built from Apple's documentation, since none could be recorded yet: Apple's answer to `POST /v1/bundleIds` (an extension's App ID registered), and an App Store profile whose embedded Entitlements list an App Group (`com.apple.security.application-groups`). The stand-in profile in test/testflight-stand-in.ts follows a real App Store profile on the Mac for its layout, and places the App Group array by Apple's forum description (thread 775022). After metamax's first TestFlight upload with its share extension, record both from the real answers (ids, team, names and certificates replaced) as fixtures, and point the stand-ins at them, so profileGroups and the registration are held to what Apple sent.

Done when: test/fixtures holds a recorded bundle id registration answer and a recorded profile allowing an App Group, both scrubbed for the public repository (test/public.test.ts passes), and the extension tests in test/testflight-upload.test.ts read them.

Touches: test/fixtures, test/testflight-stand-in.ts, test/testflight-upload.test.ts.

## testflight-xcodebuild-standin-removal · The TestFlight upload stops shimming xcodebuild once Tauri keeps an extension's export profile
Written by: app-kit/share-extension-signing

Goal: Tauri CLI 2.12.1 to 2.12.4 write the export settings with only the app's provisioning profile, replacing any list the committed ExportOptions.plist holds (tauri-cli src/helpers/plist.rs, merge_plist), so since v0.52.3 the upload puts an `xcodebuild` first on the build's PATH that adds each app extension's profile to the export settings before handing the call to Apple's (tauri/testflight/signing.ts, writeXcodebuildStandIn). Tauri pull request #15773, merged to its dev branch on 2026-10-21 and not yet released, keeps the committed entries. Once a Tauri CLI with it is released, raise TAURI_CLI_FLOOR past it, write each extension's entry into ExportOptions.plist for the build and put it back as the export method is, and remove the stand-in and its test.

Done when: with the kit's Tauri CLI floor at a release that includes #15773, the upload puts no xcodebuild on the build's PATH, an extension's profile reaches the export through ExportOptions.plist, which is put back after, and test/testflight-upload.test.ts holds both.

Touches: tauri/testflight/signing.ts, tauri/testflight/upload.ts, test/testflight-upload.test.ts, test/testflight-apple-stand-in.ts.

## menu-row-slots · The menu bar theme's compact row takes the rest of a Mac menu item's slots
Written by: app-kit/row-icons

Goal: v0.55.2 gave the compact row (CompactRow) an icon on the left, and a dot and a ⌘ key on the right, so Fleet could draw the menu its owner chose. Next to Apple's menu items (NSMenuItem) the row still lacks five slots: greyed out when it cannot be used, a checkmark for the chosen item (Beeline writes "In effect" as a word instead), a second line in smaller secondary text (NSMenuItem.subtitle, macOS 14.4), indentation, and alternates that swap in while Option is held. The owner asked on 2026-11-09 how inflexible the row is beside Apple's, and chose to add only the key then. Each slot is built when an app first needs it, with the row's fixed order kept (icon, words, count, time, trailing word, dot, key, arrow) and a row without the slot drawing exactly as before. Found by the row-icons thread, 2026-11-09.

Done when: each slot an app asks for is an optional CompactRow parameter in Apple's order, drawn in the plain and console looks, held by snapshot pixel tests and, for the greyed row, by a test that the arrow keys pass over it and a click does nothing, with swift/menu-bar/e2e/same-renders.sh showing every existing sample unchanged against main.

## command-usage-in-process · The command test checks wrong usage without starting a process for each case
Written by: app-kit/open-for-people

Goal: test/command.test.ts "an unknown part, a part with no command, a command missing its argument or given one too many prints the usage to stderr and exits 2, loading no part" starts `bun bin/app-kit.ts` once for each of its 33 wrong command lines, all under Bun's one 5-second limit. On 2026-11-08, at load 130 to 180 on 18 cores, those starts ran past the limit and stopped a landing (open-for-people's first). Since v0.56.2 the command loads each part only when its command runs, which halved each start (31 runs: 1.2 to 1.3 seconds before, 0.6 to 1.0 after, at load near 80), but the test still starts 33 processes, and whether it holds at load 180 is not shown. Practices' rules/tests.md says a test runs through a subprocess only what it checks there. bin/app-kit.ts's routing (`main` and the part handlers) ends wrong usage with `wrongUsage(USAGE)`, which exits the process, so the test cannot call it in place today: the routing would return "wrong usage" to a caller that prints and exits. Found by the open-for-people thread.

Done when: the wrong-usage cases are checked by calling the command's routing inside the test process, one or two real runs of `bin/app-kit.ts` still prove exit code 2 and the usage on stderr end to end, the kit-with-no-parts check still holds that wrong usage loads no part, and the test file runs in well under a second alone.

## store-dashboard-package-upload · the dashboard fill uploads a newer package to an item with a draft
Written by: getter/getter-extension-job

Goal: `app-kit extension dashboard fill --zip` uploads a new package to an item that already has a draft package. On 2026-11-09, Getter's item (jlbpobhnidoenpflnmopaaemfbccdclg, draft 1.0.291, never published) refused 1.0.296: `fillPackage` in `extension/dashboard/fill.ts` pressed "Upload new package" and no file chooser opened within 30 s (`waitForEvent: Timeout 30000ms exceeded while waiting for event "filechooser"`), and the run saved no page shots, so what the dashboard showed after the press is unknown. The read just before it (`dashboard read --zip`) found the button's page and judged the upload due. Find what the press opens now (a dialog with its own browse button is a guess, unconfirmed), drive that, and keep the package page's shot and tree in the run folder whenever a step fails. Done when a fill with a newer zip on an item with a draft package uploads it and reads the new version back, and a failing step leaves its page shot in the run folder.

## follow-main · One tool that keeps a Mac app's installed pieces on main after each landing
Written by: perf-buddy/runs-what-landed

Goal: two apps now solve "metamax moved the main checkout forward, so rebuild and restart what runs from it" each in its own way. Beeline's `scripts/follow-main.sh` is a launch agent that looks every minute, builds a clean copy of the new commit when the change touches the app, and installs it with that copy's `scripts/install.sh`; a move that touches only docs, plans, tests, the extension or the skill leaves the app alone. Perf Buddy's `packages/collector/scripts/after-pull.ts` (landed 2026-11-09, fdfbf4b) runs as metamax's `projects.perf-buddy.afterPull` command instead. It sorts changed paths into restart the server, rebuild the dashboard and rebuild the menu bar app; it restarts the server with `launchctl kickstart -k` and waits for `/api/health` to name the new commit; it copies the built app into ~/Applications as `.new` and swaps it in by rename (a running binary's code signature is cached, so it is never rewritten in place), putting `.old` back when a swap stops halfway; it keeps a failure marker per build so a broken commit is not rebuilt every round; and its last line is what metamax shows on the project's heading. The next Mac app that runs from a checkout would write a third. The shared parts are the path rules, the once-per-commit failure marker, the rename swap into Applications, the launchd restart and wait, and the one-line report.
Done when: app-kit holds one tool, with its own tests, that takes an app's path rules and its build and restart steps and does the rest; Beeline and Perf Buddy each call it in place of their own script, and their after-landing behavior is unchanged, shown on this Mac by each app's running commit after a landing.
Do not touch: metamax's afterPull contract (exit 0 quiet, last line a notice).
Needs: a choice between metamax's afterPull hook and a launch agent of the app's own as the trigger; Perf Buddy uses the first, Beeline the second.
Touches: app-kit (new), beeline `scripts/follow-main.sh`, perf-buddy `packages/collector/scripts/after-pull.ts` and `menubar-install.ts`.
Source: perf-buddy runs-what-landed thread, idea for later the owner asked to ticket on 2026-11-09.

## plain-look-caption · The plain look sizes captions at its 12 pixel small size
Written by: lifeform/home-first-screen

Goal: an app on the plain look draws its captions at the look's 12 pixel small size, without sizing them itself.

Today, on main at 1f40e69: `plainOptions` in web/theme.ts sizes body1, body2, h6, subtitle1, overline and button from `PLAIN_SIZES` (look/index.ts), but not caption. So a caption gets MUI's own, 0.75rem at its 14 pixel base, which the look's 13 pixel body scales down to 11.1 pixels, under the look's 12 pixel floor for small text. Lifeform found it on Home's shelf captions on 2026-11-09 and works around it in client/src/theme.ts (`typography: { caption: { fontSize: '0.75rem' } }`).

Done when: the plain look sets `caption: { fontSize: rem(PLAIN_SIZES.small), lineHeight: PLAIN_SIZES.lineHeight }`, a browser test on the look fixture (web/e2e/fixture/look.tsx) reads a caption at 12 pixels, and Lifeform drops its own caption size once it takes the release.

## bundled-page-grant · The window plugin's page grant works for an app whose page is bundled
Written by: messages-service/messages-service

Goal: `Site::capability()` in tauri/window/plugin/src/lib.rs adds `.remote(format!("{origin}/*"))` for the window's page. For an app whose page is bundled (served as `tauri://localhost`), the origin is opaque and serializes as "null", so the grant becomes `null/*` and Tauri panics at start-up: `tauri-utils-2.10.2/src/acl/resolved.rs:288:31: invalid URL pattern for remote URL null/*: a relative input without a base URL is not valid`. Messages Service 0.1.1 shipped with this and crashed at launch. Messages Service now builds its own grant (`page_capability()` in its src-tauri/src/shell.rs: `.local(true)` with no remote), held by its test `shell::tests::the_windows_grant_resolves_against_the_apps_own_permissions`, which uses `tauri::test::mock_builder()` and fails with the same panic on the kit's grant. The kit should leave out the remote line when the origin is opaque, so the next app with a bundled page does not repeat it. Found building Messages Service, 2026-11-08.
Done when: a test in the window plugin resolves the grant for a bundled page through `tauri::test::mock_builder()` without a panic, and fails on today's code; Messages Service can then drop its own grant in a later change.

## deployment-target-linker · A Mac release says why a macOS 12 or later target breaks the build
Written by: messages-service/messages-service

Goal: Tauri passes `bundle.macOS.minimumSystemVersion` to the Rust build as `MACOSX_DEPLOYMENT_TARGET`. With the linker in Xcode of October 2026 (ld-27106), any target of 12.0 or later makes Rust's procedural macro libraries unloadable, and the build stops with `can't find crate for time_macros` and `mis-aligned LINKEDIT string pool`, which point nowhere near the cause. Messages Service lost time to it on 2026-11-07 and now names no minimum (Tauri's default, 10.13, builds); its AGENTS.md "Building for release" records it. The kit's README section on Mac releases should say so, and `app-kit mac release` should stop before building, naming the setting, when the app sets a minimum of 12 or later while this linker is installed. Whether a later Xcode or Rust release fixes it is to be checked first; if it is fixed, the ticket is only a README line naming the versions affected.
Done when: the README names the cause and the fix, and either a release with `minimumSystemVersion` 12.0 stops before building with a message naming the setting (held by a test), or a current source shows the linker fixed and the README says from which version.

## tray-template-png · `app-kit icons render` draws a Tauri menu bar app's tray image
Written by: messages-service/messages-service

Goal: for a menu bar icon, `app-kit icons render` copies `glyph.svg` into a Swift app's image set as a vector template image (README, icons). A Tauri menu bar app needs a PNG for `TrayIconBuilder` (at 2x, black on transparent, used as a template), which the kit does not draw, so Messages Service wrote its own `scripts/tray-icon.ts` and runs it after `app-kit icons render --tauri src-tauri`. With `--tauri`, the kit should draw `icons/tray.png` (and the 1x size if Tauri wants it) from `glyph.svg` when the app has one, so every Tauri menu bar app gets the same image from the same drawing.
Done when: `app-kit icons render --tauri <dir>` with a `glyph.svg` writes the tray PNG at the size and colors a template image needs, held by a test, and the README's icons section names the file and where the shell loads it from.

## kit-checks-from-practices · Practices' checklist checks that name app-kit pieces move into app-kit's feature list
Written by: app-kit/google-auth-final-sign-in-button

Goal: app-kit owns the checks of whether an app takes its pieces (`scripts/kit-features.ts`, read by `scripts/apps.ts` for the apps round), and practices' app checklist (`scripts/app-checklist.ts` in practices) keeps the checks that hold for any app. Today the checklist also checks app-kit pieces: `reloadOnFailedLoad`, `followTextSize`, `app-kit icons render` and `google('choose')`, with `firstPaint` and the kit's window plugin coming from practices' logo-and-checklist thread. Each becomes an entry in `scripts/kit-features.ts` with made-up apps on each side, and practices drops its check in the same move, so no fact has two checks. Wait for practices' logo-and-checklist thread to land first, since its plan rewrites the same checklist code.
Done when: each of those checks is an entry in `scripts/kit-features.ts` with its test, practices' checklist no longer checks it, `bun scripts/apps.ts` over the projects reports the same apps lacking each as the checklist did before the move, and both have landed.
Needs: practices' logo-and-checklist landed.
Touches: scripts/kit-features.ts, test/kit-features.test.ts; practices scripts/app-checklist.ts and its tests.

## panel-lines-in-a-window · A menu panel line used in a window does not stay lit after a click
Written by: fleet/trashy-menubar-menu

Goal: the menu bar theme's panel lines (`FooterItem`, and every line built on `Selectable` in swift/menu-bar/Sources/MenuBarTheme/PanelState.swift) keep a click as the panel's keyboard selection (`PanelState.clicked` sets `selected`) and paint it with the hover fill until another line is selected. A menu closes on every choice, so nobody sees it, but nothing stops an app from putting the same pieces in a window, which stays open. Fleet's window drew its bottom bar with `Footer` and `FooterItem` until 2026-11-10, and its owner saw "open dashboard" stay grey for as long as the window was open; Fleet now draws that bar with `WindowButton`s and holds the rule with a test on its source (fleet's bin/menubar.test.ts, "Fleet's window"). The kit should make the mistake impossible or harmless: a window bottom bar piece beside `AppWindow` and `WindowButton`, or panel lines that keep no selection outside a panel, and its README saying which pieces belong to a panel and which to a window. A second finding from the same work: a check cannot press a button in an app-kit window that is never shown, since macOS routes it no mouse events (`NSWindow.sendEvent` and a `hitTest` view's `mouseDown` both did nothing) and builds no accessibility tree for it (no element was found by its label); the kit's window check could offer a way, or the README could say the limit.
Done when: a test in the kit fails on today's code when a panel line clicked in a window stays painted after the click, and passes once fixed; the README says which pieces are for windows; and the second finding is either solved by a kit check that presses a window button off screen, or written in the README as a limit.

## gpu-browser-tests · Browser tests in every project draw WebGL and canvas on the GPU, not in software
Written by: metamax/cmd-k-visits-slow

Goal: no project's Playwright tests draw on the CPU what the app draws on the GPU. Headless Chrome hands WebGL to SwiftShader, a GPU done on the CPU, unless launched with `--use-angle=metal`. In metamax (7bad9a1, 2026-11-10) that was 956 ms of a test's eight pane switches, against 80 ms on Metal, and 14.5% of the Chromium suite's CPU. Check which projects with Playwright configs draw WebGL or canvas in their tests (friends-and-family, assay, getter, move-buddy, argon-watcher, lifeform, nivo-plan-9, reminder-x, nivo, urge-surfer, posture, worktron). If several do, put the flag in app-kit's shared Playwright setup (web/playwright.js) so each project gets it by updating app-kit, with a test like metamax's e2e/test-browser.pw.ts that fails naming the renderer when a canvas draws in software. Metal compiles its shaders once per Mac (MTLCompilerService, about 5 cores for a minute or two), then reads them from the user's cache folder until Chrome or macOS changes. WebKit projects take no Chrome flags; metamax's browser-test-time thread checks whether headless WebKit draws in software.

Done when: each project whose tests draw WebGL or canvas launches Chromium on Metal, shown by a renderer check that names Metal in its own browser tests, and a project with none is listed as having none.

## email-code-errors · Emailed-code sign-in answers an error instead of throwing
Written by: matter/matter-stack-upgrade

Goal: an app's sign-in card never sticks when Clerk's request fails outright (no network, Clerk's script failed to load). Today `authentication/clerk/email-code.ts`'s send and check await Clerk's calls with no catch, so a rejected call throws out of `useSignIn().sendEmailCode` and `checkEmailCode`; an app that only reads the `{ ok, message }` answer leaves its buttons disabled until a reload. Google's start in `google.ts` already catches its own errors. Found while moving matter onto app-kit's Clerk sign-in (matter guards it in its own sign-in card, 2026-11-10).
Done when: both functions answer `{ ok: false, message }` with words saying sign-in could not be reached when Clerk's call rejects, a unit test with a rejecting Clerk stand-in holds it, and the stand-in provider can be told to fail a step so apps can test their own card.
Do not touch: what a successful or refused-code sign-in answers today.
Needs: nothing.
Touches: authentication/clerk/email-code.ts, authentication/stand-in/index.tsx, their tests.

## serve-newer-build-from-memory · The stand-in step that plays a newer deploy answers from a page it read once, so a slow test server cannot fail an app's test
Written by: app-kit/public-pages-html

Goal: serveNewerBuild in authentication/stand-in/playwright.js forwards every request of the index page to the app's test server (route.fetch at line 82) and rewrites its entry. A test that waits on what that answer brings within a time bound, as kit.e2e.ts "with a newer deploy waiting, a page that is hidden loads it by itself" does with expect.poll's five seconds, fails when the forwarded request stalls on a busy machine. That is the same stall that failed the crash-screen test during the public pages landing on 2026-11-10, which 3a8acc0 fixed in the kit's own deployNewer by reading the built pages once before the test acts and answering from memory. The step already reads the index page once up front (page.request.get('/')) to check it names a built entry; answering from that read removes the round trip. Apps import this step, so it is a patch release that apps' tests ride along on.

Done when: serveNewerBuild answers the index page from its one read, with the renamed entry, and sends no request to the server per page load; the kit's tests that use it pass ten runs each, four at a time; a scratch hold of the old step's forwarded request until after the test's deadline fails the hidden-page test the way a stall would.

## mac-watch-iphone-folder · The Mac release watcher stops counting an app's iPhone project as Mac app changes
Written by: app-kit/mac-release-watch

Goal: `app-kit mac watch` judges whether a landing changed a Mac app with countsAsMacApp (tauri/mac-release/watch.ts), which counts files under src-tauri/gen/apple, the iPhone project Tauri generates, as Mac app files. On 2026-11-11 the watcher's log said "argon-watcher: releasing bad8e8b: app files changed since v0.1.5 (0d61c39) (src-tauri/gen/apple/argon-desktop_iOS/argon-desktop_iOS.entitlements)" for a change that only touched the iPhone app's entitlements; it went no further because Argon's kit is still v0.48.0. Once an app with both a Mac and an iPhone build is on v0.62.0 or later, an iPhone-only landing would publish a Mac release and an update prompt on every installed copy with nothing changed. Found by mac-release-watch, 2026-11-11.

Done when: countsAsMacApp skips src-tauri/gen/apple (under the app's folder too), test/mac-watch.test.ts holds that an iPhone-only change is "skipped: no app files changed" and that a change beside it in src-tauri/src still releases, and the README's "Releasing after each landing" lists the iPhone project among what does not count.

## testflight-build-paths · The TestFlight upload's build rewrites this Mac's folder paths and refuses one that still holds them
Written by: app-kit/start-page-release-paths

Goal: since v0.63.0 `app-kit mac release` rewrites the home folder and checkout out of a Mac build (`--remap-path-prefix` in CARGO_BUILD_RUSTFLAGS, `-ffile-prefix-map` in CFLAGS and CXXFLAGS, tauri/mac-release/build-paths.ts) and searches what goes up before publishing. The TestFlight upload (tauri/testflight/upload.ts) was left as it was, since an iPhone build goes only to Apple and the app's testers, encrypted, not to a public repository. It still carries the owner's home folder, login name included, to Apple and every tester's copy, and its Xcode build adds Swift's own paths (`#file` in assertions, `-debug-prefix-map`), which the Mac release never needed. Cargo's `trim-paths` is stable from Rust 1.101 (cargo#17488), which may be the simpler answer for the Rust half by then. Found by the start-page-release-paths thread, 2026-11-11.

Done when: the TestFlight upload's build gets the same rewriting for its Rust and its Swift, and refuses an IPA that still holds the home folder, naming what it found; held by a test against the TestFlight stand-in, and proved on one real iPhone build searched by build-paths.ts's searchForPaths.

## verifier-e2e-port · The landing verifier reruns app-kit's browser tests through scripts/e2e.sh
Written by: app-kit/start-page-release-paths

Goal: app-kit's web/e2e/playwright.config.ts throws unless E2E_PORT is set, which only scripts/e2e.sh does (it builds the fixture and picks a free port). metamax's verify-branch.sh reruns an `e2e` Evidence line as a bare `bunx playwright test <file> -g <name>` in web/e2e, so every app-kit browser test it is asked to rerun stops before a test starts ("Run the browser tests through scripts/e2e.sh"), and the part it would prove reads "not checked". Seen on the start-page-release-paths landing, 2026-11-11, where the gates' own run passed all six start page tests. Either the kit lets the verifier call scripts/e2e.sh with its filter, or the verifier learns a project's own browser-test script; which one is the first thing to settle.

Done when: an app-kit landing whose Evidence names `e2e web/e2e/<file> "<test>"` has that test rerun and judged by the verifier, held by a test of whichever side changes.

## root-instructions-size · App-kit's root instruction file stays small as rules are added
Written by: app-kit/shorter-instructions

Goal: the root AGENTS.md goes with every request an app-kit thread makes. On 2026-11-11 (c836517) it went from 3,294 words to 1,059 by moving each folder's inventory and three folder-only rules into the folders' own AGENTS.md, which load only when a thread works there. Its rules grew from 1,011 to 1,131 words between 2026-11-09 and 2026-11-11, so the root passes a third of its old size (1,098) again within weeks. test/instruction-files.test.ts holds the folder pairing and keeps the inventory out of the root, but sets no size on purpose: a word limit set just above today's size would fail an unrelated branch that adds a rule. The user decides whether a limit is wanted and at what number, or whether a rule that applies only in one folder should be written in that folder's AGENTS.md from the start, and the test and this file's rules then say so.

Done when: the user has chosen; if a limit, a unit test holds the root at it and names the folder files as where folder-only rules go, and fails on a root over it.

## dashboard-sign-in-ends · The Store dashboard's sign-in ends once the dashboard has loaded, not when Chrome fully quits
Written by: app-kit/store-dashboard

Goal: `app-kit extension dashboard sign-in` opens the dashboard's own Chrome profile for the owner and waits for that Chrome to quit (`open -W` in command-line/signed-in-chrome.ts). Closing the window leaves Chrome running on macOS, still holding the profile's lock, so the next headless `read` or `fill` cannot start until Chrome is quit by hand. This caught the owner twice on 2026-11-08 and 2026-11-09. The sign-in should end, and close that Chrome, once the developer dashboard has loaded signed in. Found by the store-dashboard thread, 2026-11-13.

Done when: after the owner signs in and the dashboard loads, the sign-in command closes its Chrome by itself and exits 0, and a `read` started right after runs without any manual quit. A test with a stand-in Chrome shows the command ends on the dashboard's address rather than on the process exiting.

## dashboard-verify-its-you · The Store dashboard's commands say when Google asks "Verify it's you", instead of "not signed in"
Written by: app-kit/store-dashboard

Goal: about every 17 hours Google puts its "Verify it's you" check in front of the developer dashboard, while the profile's sign-in cookies are still good until 2027. `read` and `fill` report that as "The dashboard profile is not signed in to Google", so the owner is told to sign in again when Google wants re-verification. Why Google asks this often is not known. Both cases end in the owner's own sign-in run, but the message should name the right one. Found by the store-dashboard thread, 2026-11-13.

Done when: when headless Chrome lands on Google's re-verification page, `read` and `fill` say that Google wants the owner to verify it is them, with the command to run, and the not-signed-in message appears only for a real sign-in page. Tests read recorded copies of both pages.

## dashboard-refusal-line · The command the dashboard sign-in prints when a thread runs it works in app-kit's own folder too
Written by: app-kit/store-dashboard

Goal: when METAMAX_JOB_ID or AI_AGENT is set, `app-kit extension dashboard sign-in` refuses and prints `cd '<folder>' && bun run app-kit extension dashboard sign-in` for the owner to paste into their own terminal (extension/dashboard/command.ts). Pasted inside app-kit's own checkout that fails, because app-kit has no `app-kit` script of its own there; it needs `bun bin/app-kit.ts`. Found by the store-dashboard thread, 2026-11-13.

Done when: the printed command runs the sign-in when pasted in an app that installed the kit and also in app-kit's own checkout, and extension/test/dashboard-sign-in.test.ts checks both.

## collapse-id-bytes · iPhone notifications cut the collapse id by bytes, not characters
Written by: app-kit/clear-handled-notifications

Goal: a long notification tag with non-ASCII letters reaches the phone and matches the keep list the same way the plugin cuts it.

`tauri/iphone-notifications/server.ts` sets `apns-collapse-id` to `payload.tag.slice(0, 64)`, which counts UTF-16 units. Apple refuses a collapse id over 64 bytes, and the plugin's `identifierOf` (`plugin/ios/Sources/HandledNotifications.swift`) cuts tags on a keep list at 64 UTF-8 bytes. So a tag with accented or other non-ASCII letters, longer than 64 bytes but at most 64 characters, is refused by Apple, or on a list it no longer matches the identifier the phone holds.

Done when: the server cuts the tag at 64 UTF-8 bytes on a whole-character boundary, the same rule as `identifierOf`, and a unit test sends a 40-character "é" tag and checks the header is 64 bytes and equal to what the Swift cut gives.

## row-open-field-click · A text field inside a window row that opens keeps its own click
Written by: app-kit/window-rows-open

Goal: WindowRow's `open:` and `.opens` (v0.65.0) take a click anywhere on the row with `.contentShape(Rectangle())` and `.onTapGesture`; a Button inside keeps its click, the pattern Fleet's rows already use, but nothing shows whether a TextField in a row's `below` slot still takes focus and typing, or whether the row's tap swallows it. No kit test can drive a real click, since SwiftUI hands clicks to a window's views only once the window is on a screen and the kit's checks never put one there (tried both window.sendEvent and mouseDown on a window never shown, 2026-11-13). Needs a way to send a click that runs off the user's screen (a display nobody sees, as swift/window-recording makes, is one lead), or the answer that it cannot be checked. Noticed by window-rows-open, 2026-11-13.

Done when: a test, off the user's screen, clicks a TextField inside a row that opens and shows the field takes focus and the row's open action does not run, and a click on the row's background still runs it; or the README's WindowRow line says a field inside is not supported, with the reason.

## dictation-stand-in · Apps' browser tests can drive iPhone dictation without a phone
Written by: app-kit/iphone-dictation

Goal: app-kit/tauri/iphone-dictation (v0.65.1) gives an iPhone app Apple's punctuated dictation through AppRecognition, which polls the plugin's dictation_heard every 150 ms after start_dictation, and iphoneDictationReady() says yes only inside the iPhone app with the plugin. In an app's Playwright tests no plugin answers, so the page falls back to the web's recognizer and nothing tests the plugin path: the start, the words arriving, stop's final words, an error such as not-allowed. tauri/playwright.js already fakes the Tauri bridge for desktop sign-in; a step there could answer the four dictation commands with scripted results (partials, a pause, a final, an error), the way the plugin's Simulator stand-in does in Swift, keeping the command names from tauri/iphone-dictation/names.ts as test/tauri-playwright-names.test.ts holds for the rest. Noticed by the iphone-dictation thread, 2026-11-15.

Done when: tauri/playwright.js exports a step that makes an app's page see the iPhone app with the dictation plugin and answers its commands from a script the test gives, with its .d.ts, a names test against names.ts, a browser test in which a page using AppRecognition shows the scripted punctuated words and a stopped dictation's final words, and a line in the README's iPhone dictation section.

## railway-readme-5-74 · Correct the README's "Railway's settings" steps for Railway's command line 5.74.0
Written by: friends-and-family/railway-settings

Goal: The next app that moves off railway.json follows steps that match what Railway's command line does. friends-and-family's move on 2026-11-15 (command line 5.74.0, npm `railway` 3.17.0) found four places where the README's "Railway's settings" is wrong:
- `railway config plan` runs before the cutover; it is not blocked, so the owner can see the exact plan before any switch.
- For a service whose railway.json sits at the repository root, `railway config migrate cutover` says "No declared services are still on Config as Code" and does nothing, and writes no undo file: Railway finds the root file itself, so the switch is pushing the file's deletion after the apply.
- The settings file can hold the restart rule: `deploy: { restartPolicyType, restartPolicyMaxRetries }` on the service is applied, and Railway then holds it (friends-and-family holds 5). `drainingSeconds` still belongs in `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` (railwayapp/cli#1324).
- Migrate writes `variables: { managed: true }` into `project(...)`, which railway 3.17.0's `ProjectDefinition` type does not declare, so a typecheck that reads `.railway/` fails; leaving it out is the same, since managed is Railway's default (`VariablePolicy` in railwayapp/cli's `src/iac/graph.rs`).
Also worth saying: apply the saved plan (`railway config plan --out <file>`, then `railway config apply --plan <file> --yes`), never pass `--confirm-destructive`, and add `.railway/**/*` to the typecheck and `.railway/.cac-migration.json` to `.gitignore`. friends-and-family's `.railway/railway.ts` and `server/railway-settings.test.ts` are a worked example.
Done when: the README's steps say each of these, and the next app's move follows them with no correction from its brief.
Touches: README.md "Railway's settings".

## railway-builder-line · README's "Railway's settings" says a Dockerfile builder line never applies
Written by: app-kit

Goal: `railway config migrate` (CLI 5.74.0) writes `build: { builder: "DOCKERFILE" }` into `.railway/railway.ts` for a service whose railway.json named the Dockerfile builder, but Railway's service setting takes only HEROKU, NIXPACKS, PAKETO and RAILPACK (the `Builder` enum in the CLI's GraphQL schema). Applying it leaves the service on RAILPACK, and every later `railway config plan` shows `build.builder (null → "DOCKERFILE")` as a change that redeploys the service on apply and never sticks. A build still uses the Dockerfile at the repository's root whenever there is one. Getter dropped the line (377c61f), with a comment and a test that holds the root Dockerfile. The README's "Railway's settings" steps should say to delete that line after migrate, and that a root Dockerfile is what makes Railway build with it. Noticed by getter's railway-settings landing, 2026-11-15.
Done when: app-kit's README "Railway's settings" says to drop a generated `builder: "DOCKERFILE"` line and why, and names the root Dockerfile as what selects the Dockerfile build.

## tauri-style-policy · The kit warns, and a test catches, a Tauri app's page losing its styles once built
Written by: app-kit/apple-messages

Goal: Messages Service 0.1.3 shipped with its window unstyled (Times serif, default buttons, the switch an empty box) although every development run looked right. In a built Tauri app, Tauri adds hashes for the page's inline styles to the content security policy's style-src, and the webview then ignores 'unsafe-inline', so every style tag MUI's emotion adds at runtime is blocked. Development runs from the dev server without that rewrite. messages-service fixed it in da5cb6e (0.1.4) with a test that draws the page under the installed app's policy. Any app on the kit with a page of its own in Tauri and the kit's MUI theme can repeat it. The kit should say so in the README's Tauri section and give apps the check: the page drawn under the policy the built app gets, in a hidden browser.

Done when: the README's Tauri section names the setting that keeps style-src as written and why, and the kit ships a Playwright step or test helper that loads an app's built page under its Tauri config's policy as the built app gets it, which fails on the 0.1.3 config and passes on the 0.1.4 one.

## stop-line · listen logs when its stop finishes, so a deploy log proves a clean stop
Written by: argon-watcher/railway-settings

Goal: today `listen` in app-kit/server/start logs `SIGTERM: stopping, open requests have <n>ms to finish` and then exits with no further line, so no deploy log can tell a server that finished its stop inside Railway's drain from one Railway killed partway. argon-watcher added its own line in its `onStop` (server/index.ts, landed 2026-11-16 in 70da3e9) to prove its move off railway.json: `stopped cleanly: the server closed and the digest scheduler stopped, exiting`, which its production log showed 4.8 s after SIGTERM. Every app on the kit needs the same proof, so the line belongs in `listen`, logged after `onStop` and before the exit, saying how long the stop took and whether open requests were force-closed after the grace (it calls `server.stop(true)` then). Once the kit logs it, argon's own line comes out at its next upgrade. Found by argon-watcher/railway-settings, 2026-11-16.

Done when: `listen` prints one line once its stop has run to its end, with the milliseconds since the signal and whether any request was force-closed, a unit test holds both cases (a request that finishes inside the grace and one that does not), and the README's "Stopping" paragraph names the line as the deploy log's proof of a clean stop.

The same work, folded in from start-stopped-line when it was dropped (2026-12-24):

> ## start-stopped-line · Print a line when the server's clean stop finishes, so a deploy log can prove the drain
> Written by: friends-and-family/railway-settings
>
> Goal: A deploy log shows whether the old server stopped cleanly inside Railway's draining time. Today `listen` in `server/start` prints `SIGTERM: stopping, open requests have 5000ms to finish` and then runs `onStop` and exits with nothing more, and Railway logs nothing about draining or a kill. So a log ending on that line looks the same whether the server closed its database cleanly or was killed mid-stop. friends-and-family's Railway move on 2026-11-15 could prove only that the stop began (3.6s after Railway's SIGTERM) and that `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` was 10, not that the stop finished.
> Done when: `listen` prints one line once `onStop` has settled and before it exits (for example `stopped cleanly in 412ms`), and `stopping failed:` stays as it is; a test with a stand-in `print` shows the line after a SIGTERM; the README's "Stopping" says what the line proves.
> Touches: `server/start/index.ts`, its test, README "Starting the server".

## placeholder-check-wrapper · The error boundary placeholder check sees a placeholder passed through the app's own wrapper
Written by: app-kit/app-clients

Goal: scripts/kit-features.ts "the error boundary's placeholder" reads only `<ErrorBoundary` tags for a `placeholder=`, so an app that imports the kit's boundary under another name and passes the placeholder there reads as lacking it. matter does exactly that (src/client/components/ErrorBoundary.tsx:11, `<KitErrorBoundary placeholder={<Wordmark />}>`), and the 2026-11-16 round put it in matter's brief as a gap it does not have.
Done when: the check counts a placeholder on the tag of whatever name the app imports app-kit's ErrorBoundary as, test/kit-features-entries.test.ts has a made-up app that wraps the kit's boundary under another name and reads as having it, and matter reads as having it.

## notification-click-shows-window · A click on a Mac app's notification brings its hidden window forward
Written by: argon-watcher/messages

Goal: on the Mac, clicking a notification from an app on the kit's window plugin shows its window, as a Dock click does. Today the click activates the app and shows nothing when the window is hidden (closed with ⌘W, which hides it): macOS sends `applicationShouldHandleReopen` (Tauri's `RunEvent::Reopen`, which the plugin answers with `show`) only for a Dock or Finder activation, never for a notification click (Electron moved to `applicationDidBecomeActive` for this, electron commit 2bc85b2, 2020). tauri-plugin-notification 2.5.0's desktop `show()` reports no click at all; 2.6.0 reports a desktop click to `onAction` and Rust's `Notification::on_action` (plugins-workspace #3671).
Found: argon-watcher, 2026-11-16. Its Mac app's urgent alerts, and its new "Argon is signed out" notice (which says "Click Argon in the Dock" for this reason), open nothing when clicked with the window hidden.
Gives up: nothing; an app that wants a click to open a page still adds that itself.
Done when: the window plugin shows the main window when one of the app's notifications is clicked, on tauri-plugin-notification 2.6+ (or by an app-became-active hook), with a test of the decision and a log line `a notification was clicked, showing the window`, and argon's notice can then say "Click to sign in".
Touches: tauri/window/plugin (and its README's Mac section); apps take it with their next Mac release.

## dev-server-start-page · The kit's start page stays in the window under `tauri dev` with a folder frontendDist
Written by: app-kit/app-clients

Goal: an app whose window opens on the kit's start page (`Site::start_page_window`) and whose tauri.conf.json has a folder frontendDist and no devUrl shows an empty window under `tauri dev`. Tauri CLI 2.12.4 then serves that folder itself and hands the app a devUrl of http://127.0.0.1:1430, so the start page (`WebviewUrl::App("index.html")`) loads from http://127.0.0.1:1430/index.html. `link_decision` in tauri/window/plugin/src/links.rs keeps only tauri://localhost and the site's own hosts, so the window sends its own start page to the default browser and logs "sent a link for http://127.0.0.1 out of the window". Messages Service's test app met it in the 2026-11-16 round and works around it with `tauri dev --no-dev-server`.
Done when: the window keeps the dev server's own origin (the devUrl the app was built or started with, and nothing broader than it) as it keeps tauri://localhost, a Rust test in links.rs holds that a start page served from the dev server's origin stays while another http://127.0.0.1 port is sent out, and Messages Service's test app opens its start page under plain `tauri dev`; or, if keeping that origin turns out wrong, the README's window section says start_page_window apps run `tauri dev --no-dev-server`, and why.

## no-home-screen-apps · lead phone apps to the native iPhone pieces, not a web app added to the home screen
Written by: checkpoint/first-build

Goal: app-kit points every app that goes on a phone to its native iPhone build (Tauri, with the kit's iPhone sign-in and iPhone notifications), and never tells an app or its owner to add a web app to the home screen.
Why: on 2026-11-16 Checkpoint, a routines app, was built on the kit's "Notifications on the Home Screen" (webPushState with its needs-home-screen state, turnOnWebPush, pushWorker, sendWebPush) and the README's "Getting onto the Home Screen on an iPhone" steps, and landed as a web app added to the home screen. The owner's answer, in their words: "no fucking home screen. we build apps." Practices gets the same ticket for rules/mobile-apps.md.
Done when: the README names the native iPhone build as the way an app reaches a phone and has no section telling anyone to add a web app to the home screen ("Getting onto the Home Screen on an iPhone", the needs-home-screen steps); the Home Screen Web Push pieces are either removed or kept only for a browser tab on a computer, the owner's call, asked before it is made; isInstalledApp and PullToRefresh describe the iPhone app, not a home-screen web app; and no app on the kit is told to show "add to home screen" steps.

## regular-cart-subtotal · The Amazon cart reader gives regular Amazon's own subtotal
Written by: app-kit/cart-totals

Goal: readCart gives subtotal null for regular Amazon, because no recorded regular cart page holds its own subtotal in a form the tests can hold. Its page carries one in its own checkout box (#sc-buy-box), beside the collapsed grocery carts' boxes that carry theirs with the same ids, so a reading must stay inside #sc-buy-box. test/fixtures/amazon-cart/README.md ("Regular Amazon's own subtotal is on the page but not read") says what is known. Found by the cart-totals thread, 2026-11-16.

Done when: a regular cart page with its own subtotal is recorded as a stand-in fixture, readCart gives that subtotal for store regular, read only inside #sc-buy-box, with tests that the grocery boxes beside it never supply it, and CHANGES.md says what Amazon-reading apps get.

## unavailable-cart-lines · The Amazon cart reader says which grocery lines Amazon marks unavailable
Written by: app-kit/cart-totals

Goal: a grocery cart line Amazon says is unavailable is read like any other line, so an app counts it toward a cart it cannot order. test/fixtures/amazon-cart/README.md ("A line Amazon says is unavailable") lists the marks such a line carries (.sc-list-item-content-removed, #out-of-stock) and that it has no attribute saying so. Found by the cart-totals thread, 2026-11-16.

Done when: each line readCart gives says whether Amazon marks it unavailable, held by tests on stand-in fixtures with an unavailable line and an ordinary one, and CHANGES.md says what Amazon-reading apps get.

## part-full-delivery-bar · A grocery cart page with a part-full free-delivery bar is recorded
Written by: app-kit/cart-totals

Goal: readCart's free-delivery reading for a cart that has not reached free delivery rests on a rule, not a recorded page: a short bar counts only when the subtotal's share of the amount matches it and the dollars-still-to-go reading does not (server/amazon-cart/index.ts freeDeliveryOf; "What is not known" in test/fixtures/amazon-cart/README.md). Every recorded grocery page had a full bar. Found by the cart-totals thread, 2026-11-16.

Done when: a Fresh or Whole Foods cart page under its free-delivery amount is recorded as a stand-in fixture, the README says what its bar and amount mean, and readCart gives { at, reached: false } for it, with the rule tightened or loosened to what the page shows.

## webkit-held-paint · Find why WebKit paints no frame while a page's scripts are held, so its first-frame test can hold the first frame too
Written by: app-kit/steady-name

Goal: web/e2e/first-frame.e2e.ts reloads the fixture with its scripts held to watch the name drawn before the code. Chromium paints a frame of the name alone then, but WebKit painted no frame at all while the scripts were held in 7 of 8 signed-out runs on 2026-11-16 (readyState interactive, the root's ::before already "fixture", requestAnimationFrame's frame list empty), for a reason not known: a paint hold of WebKit's own while the parser waits, or the headless run under metamax's window profile (its log showed "CVDisplayLinkCreateWithCGDisplay failed"). So only Chromium is held to a first frame of the name alone (the `paintsWhileHeld` flag), and WebKit's case reads the name from a page whose scripts never load. Safari on the phone is where the name matters most. Found by the steady-name thread, 2026-11-16.

Done when: the cause is known and written down with a recorded sample, and either WebKit's cases hold the first frame as Chromium's do or the test says, from that sample, why WebKit cannot.

## messages-restart-keeps-dock · The Apple Messages reopen after Full Disk Access comes back in the pinned Dock icon
Written by: app-kit/dock-keeps-app

Goal: v0.69.1 made the window plugin's Mac restart (after an update, or into a newer build) quit the old copy first and reopen the app through `/usr/bin/open` only once it has exited (tauri/window/plugin/src/relaunch.rs), because Tauri 2.12's `restart` opens the new copy while the old one is alive and the Dock gives it a second icon (tauri-apps/tauri#16449). The Apple Messages plugin still calls `app.request_restart()` after the person grants Full Disk Access (tauri/apple-messages/plugin/src/lib.rs, near line 155), so that reopen still leaves a second Dock icon. Have it go through the same wait-for-quit restart, one function both plugins call, rather than a second copy.

Done when: the Apple Messages plugin's reopen after Full Disk Access goes through the window plugin's wait-for-quit restart, held by a test with a stand-in opener, and its log says the relaunch waited for the old copy.

## simulator-trim-more · A test iPhone Simulator boots without Siri, photo analysis and the other services no check uses

Goal: app-kit's quiet step switches off only the wallpaper, widget, Live Activities and navigation services before a test iPhone boots (tauri/iphone-simulator/services.ts, v0.69.3), which took an iPhone 17's erased boot on iOS 27.2 from about 600 CPU-seconds to about 350. simslim's larger set (github.com/MobAI-App/simslim, MIT: Siri, photo analysis, media analysis and similar, minus its never-switch-off list) measured 235 and 224 erased and 132 and 117 kept on the same Mac. Each extra service is one an app's check might use (dictation, the photo picker, share sheets), so each needs a reason it is safe. Measured by the simulator-boot-trim thread, 2026-11-18.

Done when: the larger set (or the part of it no app's check needs) is switched off by the quiet step, an erased and a kept boot are measured against v0.69.3's, and timescale's iPhone check still passes on it.

The same work, folded in from simulator-slimmer when it was dropped (2026-12-24):

> ## simulator-slimmer · A Simulator app-kit boots runs fewer iOS processes
>
> Goal: on 2026-11-02 three booted Getter Simulators ran about 620 processes between them, and the Mac's load reached about 300. Since v0.36.0 a Simulator `app-kit iphone run sim` boots shuts itself down and at most two run at once, but each one still starts every iOS service a phone runs. Find which services an app check never needs (photo analysis, Siri, search indexing, and the like), turn them off in the Simulator the kit boots, keep the push notification service (apsd) and whatever sign-in and the app itself need, and measure the processes and load of one booted Simulator before and after.
> Done when: one Simulator the kit boots runs measurably fewer processes, with the counts before and after in the commit; `app-kit iphone run sim` still installs and opens an app; the iPhone notifications and sign-in checks still work in it.
> Needs: nothing.
> Touches: tauri/iphone-simulator/, tauri/iphone-run/index.ts.

## simulator-keep-widgets · An app that checks its own home-screen widget can keep widgets on in its test iPhone

Goal: since v0.69.3, app-kit's quiet step switches a shut-down test iPhone's widget service (com.apple.chronod) off with its wallpaper, and the switch-off outlives `simctl erase`. An app whose iPhone check looks at its own home-screen widget (timescale's backlog has one) has no way to keep widgets on short of skipping the quiet step, which also loses the silent sound. Found by the simulator-boot-trim thread, 2026-11-18.

Done when: the quiet step takes a way to keep widgets on (and turns them back on in a Simulator the kit switched them off in), with a test, and the README's silent iPhone Simulator section says when an app uses it.

## testflight-declared · iPhone apps declare their own TestFlight uploads, as Mac apps declare their releases
Written by: app-kit/mac-release-declared

Goal: since v0.67.0 a Mac app joins releases with one line in its own root package.json, `"app-kit": { "mac-release": "<folder>" }`, and `mac watch --owner` finds it among the owners' own repositories (tauri/watch-main.ts declaredApps, tauri/mac-release/watch.ts findApps). The TestFlight watcher still takes fleet's `testflight_watch` list of apps, so adding an iPhone app to TestFlight still takes a change in fleet. The same key, `"testflight": "<folder>"` (for example "mobile"), read by the same discovery, would end that. fleet then swaps its list for owners after every listed app declares, as it did for mac_release_watch (fleet 23bed9bf). Found by the mac-release-declared thread, 2026-11-19.

Done when: the TestFlight watcher, given --owner accounts, finds each app whose main declares "testflight" and uploads it after a landing, held by tests like test/mac-watch.test.ts's discovery tests, and one iPhone app uploads through its declaration with nothing changed in fleet.

## version-line-git-pins · versionLine names the commit of a tool installed from a git+ssh or git+https pin
Written by: app-kit/app-clients

Goal: a command-line tool on the kit's versionLine says "commit unknown" when the app that installed it pins it as `git+ssh://git@github.com/<owner>/<repo>.git#<tag>` or a git+https address. commitOf in command-line/index.ts reads only `"<name>@github:…#<sha>"` entries in bun.lock. A private repository has to be pinned the git+ssh way, since Bun cannot fetch one by its github: short name (Bun issue 24655), so `bunx avatars --version` in an app that installs avatars prints "commit unknown" even though its bun.lock line reads `avatars@git+ssh://…#<sha>`. Found in the 2026-11-18 round by avatars' upgrade, whose own ticket version-commit waits on this.
Done when: commitOf also reads git+ssh:// and git+https:// pins, test/ has a lockfile entry of each form that versionLine names by its commit, and avatars' version-commit ticket can close on the kit version that carries it.

## dock-copy-never-falls-back · withoutDockIcon fails a test instead of starting a browser in front of the owner, and keeps a copy a browser still runs from
Written by: app-kit/app-clients

Goal: testing/playwright-dock.js returns {} when Playwright's browser is not installed or the copy cannot be made, so Playwright starts the ordinary browser, which can come to the front of the owner's screen, with only a console line to say so. The owner's rule is that a check never opens a window on their display. Its removeOrphans also deletes a copy whose Playwright build is gone without asking whether a browser still runs from it, which pulls the files from under a test running in another checkout. Perf Buddy keeps its own copy (apps/server/src/e2e/background-browser.ts, whose cleanup skips a copy `ps -axo command=` shows in use) and moves to the kit's once both are fixed; it reported both in the 2026-11-18 round.
Done when: on a Mac, withoutDockIcon throws with what to run (the install command, or why the copy failed) where it now returns {}, removeOrphans leaves a copy a running process's command line names, test/playwright-dock.test.ts holds both, and CHANGES says what an app whose tests relied on the fallback sees.

## swift-age · A Swift Mac app writes "how long ago" in the kit's words
Written by: app-kit/app-clients

Goal: the kit's age words ("5m ago", "3h ago", "yesterday", then the date) live only in TypeScript (web/age.ts), so a Swift Mac window writes its own. Buddy System's (mac/Sources/Core/Pages.swift:115) says "Nh ago" for anything under a day and never "yesterday", so its Mac window and its dashboard word the same time differently. It keeps its own until MacApp or MenuBarTheme has the kit's words, as its 2026-11-18 upgrade reported.
Done when: MacApp (or MenuBarTheme) has an age function with the TypeScript one's words and its rules for midnight and the reader's time zone, a Swift test holds the same cases as test/age.test.ts, and the README's "Mac app" table names it.

## quiet-plain-window · A plain Mac window from the kit drops stray keys without the alert sound
Written by: app-kit/app-clients

Goal: the kit quiets stray keys (noResponder(for:) on keyDown) only in MenuBarPanel and AppWindow (swift/menu-bar Panel.swift and SideWindow.swift). AppWindow brings the see-through title bar, so an app whose Settings window or web page windows keep the ordinary title bar has no quiet window to take, and every unhandled key plays the alert sound. Buddy System's quiet-plain-windows ticket waits on this, as its 2026-11-18 upgrade reported.
Done when: MenuBarTheme or MacApp has a plain NSWindow subclass (ordinary title bar) with the same noResponder quiet, a test holds that an unhandled keyDown reaches no beep, and the README says when to take it over AppWindow.

## open-path-patterns · requireCaller's openPaths can name a route pattern, not only an exact path
Written by: app-kit/app-clients

Goal: requireCaller (authentication/agent-keys) lets a signed-out request through only when its path is in openPaths exactly (a Set's has), so an app whose open addresses carry a file name or an id cannot list them. Lifeform's open paths include /api/images/:filename and /api/audio/<id>_<voice>.mp3 (server/sign-in.ts:32-39), so its 2026-11-18 upgrade kept its own check instead of the kit's.
Done when: openPaths takes Hono route paths (as `/api/images/:filename`) beside exact ones, matched the way Hono matches routes so a pattern never opens more than it names, test/agent-keys.test.ts holds a pattern that opens its addresses and leaves a neighbouring one shut, and the README's "Keys for agents" says how to write one.

## first-paint-text-size · The name before the code paints at the person's text size, and followTextSize takes a root already scaled
Written by: app-kit/app-clients

Goal: firstPaint's head script applies no stored text size, so the `#root:empty::before` name paints at the default size and jumps once followTextSize runs. An app cannot fix it alone: setting html.style.fontSize in the head makes followTextSize read that inline size as the app's own root size and multiply again, so 200% draws at 400%. Lifeform's 2026-11-18 upgrade found it while taking v0.69.0's two pictures.
Done when: firstPaint's head script applies the stored text size (and the phone's probe) before the first paint, followTextSize leaves a root the head already scaled at that size, test/first-paint.test.ts holds a stored 200% painting the name at 200% from the first frame with no jump, and CHANGES says what an app that set its own head size does.

## railway-draining-field · The draining check and README take Railway's settings file's own drainingSeconds
Written by: app-kit/app-clients

Goal: Railway's command line now writes `deploy: { drainingSeconds: 10 }` into `.railway/railway.ts` when it migrates an app (CLI 5.74.0, seen in Urge Surfer's 2026-11-18 upgrade, whose plan showed the service already holding 10 seconds). The kit's draining check in scripts/kit-features.ts counts only the RAILWAY_DEPLOYMENT_DRAINING_SECONDS variable, so it reports the feature missing for an app that has it, and the README's "Railway's settings" steps say the file has no draining field and tell apps to put the variable in `env` instead.
Done when: the draining check counts a positive `drainingSeconds` in `.railway/railway.ts` as present, test/kit-features-entries.test.ts holds a made-up app with it counted as having the feature, and the README's migration steps say which Railway command line version writes the field and that either form keeps the draining time.

## messages-service-login · Messages Service opens at login through the kit's switch, which shows what macOS reports

Goal: Messages Service opens at login through Tauri's autostart plugin, which reports what it last asked for rather than what macOS holds, so a login item turned off or waiting for approval in System Settings still reads as on. app-kit v0.71.0's window plugin has a Settings window whose one switch, "Open <app> when you log in", is backed by macOS's own login items (SMAppService), reads macOS every time the window comes forward and shows a refused change in macOS's words. Moving Messages Service onto it drops the autostart plugin and gives it the same switch every kit app on the start page gets. Found by the settings-window thread, 2026-11-19.

Done when: Messages Service's menu opens the kit's Settings window with `.settings_window()`, the autostart plugin and its permissions are gone, and the installed app's switch, after the user's own click, matches what System Settings › General › Login Items shows.

## argon-watcher-start-page · argon-watcher opens on the kit's start page, so it can take the Settings window

Goal: argon-watcher's Mac window bundles its hosted site rather than app-kit's start page folder (tauri/window/start), so it cannot open the kit's Settings window, whose page lives in that folder, and the apps round's "opens at login on the Mac, from Settings" check skips it. Moving it onto the start page also gives it the offline wait the start page has (waits for the site, says when it cannot reach it, retries). Found by the settings-window thread, 2026-11-19.

Done when: argon-watcher's tauri.conf.json names app-kit/tauri/window/start as its frontendDist, its window opens on the start page and moves on to the hosted site, and its menu takes `.settings_window()`, so the apps round counts it.

## swift-rules-bun · The iPhone plugins' Swift rules tests run under bun test, so a branch's verifier can rerun them
Written by: app-kit

Goal: the Swift rules of the iPhone notifications, dictation and Health plugins are tested on the Mac only by scripts/gates.sh, which builds each Sources file with its Tests/main.swift through swiftc and runs the result (gates.sh:43-53). metamax's branch verifier reruns only plain `bun test` or `playwright test` calls over named files, so a landing whose evidence is one of those Swift tests reads "not checked" (the Health fix of v0.71.1 got 0 passed, 2 not checked). A bun test file per plugin that builds and runs the same swiftc command and fails on any line that is not `ok:` would let the verifier rerun it, with the gates calling those files instead of their own copy of the commands. Found by the iphone-health thread, 2026-11-19.

Done when: `bun test test/<plugin>-swift-rules.test.ts` builds and runs each plugin's Swift rules tests and fails when one of them fails (shown with a rule taken out), scripts/gates.sh runs them through those files, and a branch whose evidence names one gets it rerun by the verifier.

## health-send-headers · iPhone Health's send can carry a key or headers, for a server on the public internet
Written by: app-kit

Goal: startIphoneHealth takes only an endpoint (tauri/iphone-health/index.ts:52), and the plugin's POST sets only Content-Type (IphoneHealthPlugin.swift:89-91), so the server cannot tell the person's phone from anyone who learns the address. An app whose server is on the public internet needs the send to prove who it is: a bearer token or headers the page hands the plugin once, kept with the address in the protected file and sent with every background send, with a 401 or 403 kept as an earlier attempt like any refusal. Mosquito's iPhone app is the first that will want it. Found by the iphone-health thread, 2026-11-19.

Done when: startIphoneHealth takes headers (or a token) beside the endpoint, the plugin keeps them with the address and sends them on every send, a new value replaces the old one without starting Health's history over, the Swift rules tests hold that a refusal keeps the place, and the README's iPhone Health section shows a server checking it.

## fake-clerk-telemetry · fakeClerkApi lets the Clerk SDK send telemetry from tests
Written by: sightline/app-kit-v0-70-2

Fault, not an idea. `fakeClerkApi` (app-kit/authentication/clerk/testing) hands the Clerk SDK development keys, and the Clerk SDK turns its telemetry on for development keys, so a server test that verifies sign-in through the fake sends Clerk telemetry out of the test run unless the app sets `CLERK_TELEMETRY_DISABLED=1` itself. Seen in Sightline's move to v0.70.2: its server/start.test.ts sets `process.env.CLERK_TELEMETRY_DISABLED = '1'` at the top for this reason.
Goal: A test using app-kit's Clerk fake reaches nothing outside the machine, with no setting the app has to know about.
Done when: `fakeClerkApi` (or the kit's server sign-in under it) switches Clerk's telemetry off itself, and a kit test shows a sign-in check through the fake makes no request to anything but the fake.

## first-paint-body-margin · firstPaint leaves the body margin and MUI's font smoothing out
Written by: sightline/app-kit-v0-70-2

Fault, not an idea. `firstPaint` (app-kit/web/first-paint) paints the page's background and color before the code loads, but leaves the browser's default `body { margin: 8px }` and sets no font smoothing. On an MUI app, whose CssBaseline zeroes the margin and sets `-webkit-font-smoothing: antialiased`, a name drawn before the code (a `#root:empty::before` rule, or anything in index.html) sits 8px off and draws heavier than the same name once React draws it, so it moves and changes weight at the first draw. Seen in Sightline's move to v0.70.2: its client/index.html now adds `body { margin: 0 }` and the two smoothing rules by hand, and its e2e "a load draws the name where home draws it" compares the pixels.
Goal: A name an app draws before its code stands exactly where, and looks exactly as, the app draws it after, with no CSS the app has to know to add.
Done when: firstPaint writes the body margin and font smoothing an MUI app's baseline uses (or takes them as options), and a kit test compares a name drawn before the code with the same name drawn by MUI, pixel for pixel.

## iphone-swipe-switch · A kit iPhone window can keep WebKit's swipe back off, for a page with its own
Written by: metamax/app-kit-v0-71-1

Goal: since v0.70.3 the window plugin's on_webview_ready calls iphone::allow_swipe_back for every window labelled main (tauri/window/plugin/src/lib.rs:209), with no way to say no. Metamax's phone page has its own swipe back with its own slide and a sideways swipe to the next thread, and pushes history on taps, so WebKit's gesture had entries to go back through: WebKit holds touches at the left edge until its own gesture fails, and a swipe from the edge would play WebKit's snapshot slide while one an inch in played the page's. Metamax turns it off again right after the window is built (mobile/src-tauri/src/lib.rs keep_own_swipe, landed 2026-11-20 at 33f6e2f), which depends on the plugin running first. Found by metamax's v0.71.1 upgrade.

Done when: the window plugin takes a setting (on the Site or the builder) that leaves WebKit's swipe back off for a window, the README's iPhone section says when a page with its own swipe should use it, a Rust test holds the setting, and metamax drops keep_own_swipe for it.

## request-log-quiet · The kit's request log can leave out an app's background traffic, and its write refusal can leave the app's own record
Written by: metamax/app-kit-v0-71-1

Goal: two things keep metamax off app-kit/server/start's appServer and listen. Its requestLog prints every request, where metamax's server/lib/request-log.ts isTraffic keeps polling and background routes out unless slow; that traffic was 80% of its log and filled it in a day. And appServer registers otherSiteCheck before any middleware the app adds, so a refused write never reaches the app's own record of it: metamax's same-site.test.ts "a refused start leaves a line in the actions ledger" needs the refusal to pass through its ledger middleware. Metamax also listens on more than one address (server/index.ts listenElsewhere). Found by metamax's v0.71.1 upgrade, which declined appServer for these.

Done when: requestLog takes a list or test of quiet requests (logged only when slow), appServer gives the app a hook that sees each refused write with its reason before the 403, each held by a test, and the README's server section shows both.

## test-sweep-ends-leftovers · The test start-up file ends what an ended test process left running before removing its folder
Written by: metamax/app-kit-v0-71-1

Goal: testing/start-up.ts sweepEnded removes the temporary folders of test processes that have ended, and never ends what those processes started. Metamax's own sweep (server/lib/process-test-dir.ts endLeftovers, from scripts/test-preload.ts) ends a dead run's leftover children first on purpose: a leftover once waited for good on a file in a folder removed under it, and held its run. Preloading both brings that hang back, so metamax declined the kit's file. Found by metamax's v0.71.1 upgrade.

Done when: the kit's sweep ends the processes a dead test process left running (by its process group or the folder it recorded) before it removes that folder, a test starts a child that outlives its test process and sees it ended and the folder gone, and metamax can take the start-up file in place of its own sweep.

## built-page-manifest-reread · serveBuiltPage reads Vite's list of built files again when a new build is swapped in
Written by: metamax/app-kit-v0-71-1

Goal: app-kit/web/server serveBuiltPage reads dist/.vite/manifest.json once, at the first file asked for, and keeps it for the server's life. A server that swaps a fresh build into the folder while it runs (metamax's live/client-build.ts does on every landing) then sends every file of the later build with no-cache instead of a year's caching: 2 MB of script per reload on a slow link. Metamax makes the sender again whenever the manifest's modification time changes (server/lib/built-page.ts, landed 2026-11-20 at 33f6e2f). Found by metamax's v0.71.1 upgrade.

Done when: serveBuiltPage notices a changed manifest (its modification time, checked per request or on a cheap interval) and reads it again, a test swaps a build in under a running sender and sees the new build's files kept for a year, and metamax drops its own remaking for it.

## start-page-check-bundled-shell · The start-page check leaves out a shell with a bundled page of its own, as its comment says
Written by: metamax/app-kit-v0-71-1

Goal: scripts/kit-features.ts START_PAGE's comment says a shell with a bundled page of its own, naming metamax's phone app, is not asked, but appliesTo asks any app with the window plugin and WebviewUrl::External in its Rust, and present() counts any WebviewUrl::External as missing. Metamax's phone shell opens on its own bundled start page and names WebviewUrl::External only to move to the node once it answers (mobile/src-tauri/src/lib.rs:381), so the apps round reports the start page missing for it. Found by metamax's v0.71.1 upgrade.

Done when: the check tells a shell that opens on a bundled page and goes to the site from it apart from one that opens straight on the site, test/kit-features-entries.test.ts holds a made-up app of each kind, and metamax's phone app reads as not asked.

## start-page-drag · The kit's start page lets a window with no title bar be dragged while it waits for the site
Written by: timescale/app-kit-v0-70-2

Goal: a Tauri window with no title bar, such as Timescale's Mac app (its buttons sit over the page's top bar), can be moved only by a page region marked `data-tauri-drag-region`. app-kit's start page (tauri/window/start in v0.70.2) marks none, so while it waits offline the window cannot be moved. Timescale's own start page marks its body (desktop/start/index.html:54, `<body data-tauri-drag-region>`), which is why the app-kit v0.70.2 upgrade (worktron/timescale pull request 112, 2026-11-20) kept Timescale's page instead of the kit's. It also follows the hour's light from the app's palette.

Done when: the kit's start page is a drag region in a window with no title bar, held by a test, and the README says so, so an app like Timescale can drop its own start page.

## first-paint-look-colors · Vite configs take the look's first-frame colors from the kit instead of typing them
Written by: disk-buddy/app-kit-v0-71-1

Project: app-kit.
Source: Disk Buddy's app-kit v0.71.1 upgrade (2026-11-21, https://github.com/worktron/disk-buddy/pull/35). Its client/vite.config.ts passes firstPaint the console look's bg and text written out by hand, because the tokens live in look/index.ts, TypeScript that Node refuses inside node_modules when Vite loads its config. ai-buddy, perf-buddy, buddy-system and others do the same, each a second copy of the tokens held equal only by an app's own browser test, if any. The user said to ticket it.
Goal: the kit gives the looks' first-frame schemes as plain JavaScript a Vite config can import (for example a `lookSchemes({ name: 'console' })` or `{ name: 'plain', accent, background }` beside first-paint.js), generated from or tested against look/index.ts so the two never drift, and the README's "The first frame and the fonts" shows it.
Done when: a kit test holds the plain-JS schemes equal to CONSOLE and plainColors in light and dark; a fixture vite.config imports them under Node with no TypeScript loader.
Do not touch: firstPaint's options as they are today; apps that pass their own colors keep working.
Touches: look/, web/first-paint.js and .d.ts, README.md, test/.

## test-stalls-rest · app-kit's land tests and one-off single-process stalls still pass 2 seconds on a busy Mac
Written by: app-kit/test-stalls

Goal: this is a fault, the part of test-stalls that did not land. That thread traced the landings' test timeouts to tests that start dozens of child processes one after another, each 10 to 40 ms at load 45 and more under heavier load, and fixed the worst, the kit feature checks, which now read each app with two git processes. Ten whole-suite runs in a row, run as a landing runs them at load 15 to 57, all passed, but two kinds of test held to bun's 5-second limit still went over 2 seconds:

- **test/land.test.ts.** Four tests took 2.05 to 2.71 s in one run at load 52: "two branches marked minor, the second landing while the first runs its gates...", "gates red on a branch main has moved past...", "a minor change with no Apps line is refused before anything moves..." and "a patch that says nothing of urgency is refused...". The same tests take 0.25 to 1.1 s at load 20. Each runs a real landing against scratch repositories with about 30 to 50 git processes (already git itself, not Xcode's shim), copying a seeded origin and cloning it per test. Cutting those processes (one shared clone, fast-import seeds, fewer rebases) is the likely fix.
- **A single process stalling for seconds.** extension/test/listing.test.ts "a content script's sites need a reason like a host permission" took 3.5 s once at load 25 (150 ms in the other nine runs): one `git commit` through Xcode's /usr/bin/git took 1.5 s of it. The same kind of stall as extension/test/host.test.ts "an answer bigger than the socket buffer arrives whole" at 5.37 s on 2026-11-16, with no child process at all. Neither came back: 150 runs of the socket test, and 1000 calls each of the shim and git itself at load 16 had none over 35 ms. Cause unknown.

- **A line for every slow test, still to build.** test-stalls built a preload, test/slow-tests.ts, that printed a "slow test:" line for any test over 2 seconds: wall time, own CPU, its child processes' count and summed time (from wrapping Bun.spawn and Bun.spawnSync), the rest, times taken off the CPU, pages read back from disk, and the load. It was taken out before landing, because its preloaded beforeEach and afterEach make bun 1.4.4 kill a running test's own child processes in a file that turns off the time limit: web/e2e/drive.e2e.ts (`setDefaultTimeout(0)`) failed 2 of 11 with exit 143 and "killed 1 dangling process". A scratch file reproduces it: a preload with one empty `beforeEach`, `setDefaultTimeout(0)`, and a test that spawns `sh -c 'read _ && exec "$@"'` held 3 s with a grandchild left running. The file is in test-stalls' history (commit "Kit feature checks read each app once..."). It needs building without preloaded hooks, or bun's behavior reported upstream first.

The per-test recorder that found the cause wraps Bun.spawn and Bun.spawnSync and logs each test's wall time, own CPU, children and the load. It ran as an extra `--preload` on bare `bun test`, with `--reporter=junit` for the names.

Done when: the land tests take under 2 seconds at a landing's load without a longer limit, a line says where a slow test's time went, the next single-process stall is traced with it and fixed where it lives, and 10 whole-suite runs in a row, run as a landing runs them, pass with no test held to bun's 5-second limit over 2 seconds, each run's load recorded.

## kit-features-bypass-comment · The hosted sign-in check's comment names a switch no app has any more
Written by: app-kit/app-clients

Goal: the comment above the hosted sign-in check in `scripts/kit-features.ts` gives a reason that is true today, so a reader deciding whether the check still earns its place is not sent looking for a switch that is gone.
Today: the comment says an app whose server decides for itself whether sign-in is on, "as Getter's and Sightline's DEV_BYPASS_AUTH switch does", can come up open on Railway. On 2026-11-21 neither Getter's nor Sightline's main has `DEV_BYPASS_AUTH` (`git grep` on origin/main finds nothing); both moved to the kit's sign-in during the apps round.
Done when: the comment states the risk without naming an app that no longer has it (or names one that does, checked on its main), and the change lands as `Release: none`.

## slow-test-recorder · A recorder that says where a slow unit test's time went: its wall time, its own processor time, the processes it started and the Mac's load
Written by: app-kit/test-stalls-load

Goal: when a unit test runs long or times out, bun reports only its wall time, so a thread guesses between the test's own work, the processes it starts and the Mac's load. The test-stalls-load thread used a preload kept outside the repository, passed as an extra --preload only on request, with bun test --reporter=junit per-test times and GIT_TRACE2_EVENT process counts, to find that the landing tests' time was process starts and the Postgres folder test's was building a database. The earlier stalls ticket asked for such a recorder. Kept in the kit, every app's tests and every landing's failure report could show the cause. Found by the test-stalls-load thread, 2026-11-22.

Done when: app-kit ships a preload, off unless asked for, that logs each test over a threshold with its wall time, its own processor time, the child processes it started and the load, a unit test proves the record for a test that sleeps and one that starts processes, and the README's testing section says how to turn it on.

## owed-names-worktree · The owed check names the app, not the worktree folder it runs in

A fault, found by the metamax thread that wired `scripts/owed.ts` into every app's code landing (2026-11-22). Metamax's own landing, run from its worktree `~/.metamax/worktrees/metamax/app-kit-owed-hold`, printed `app-kit owed: app-kit-owed-hold is on v0.71.1; the newest is v0.72.3`: the line names the worktree's folder, not metamax. Every thread's landing runs from a worktree, so every app's list reads that way.

Cause: `projectOf` in `scripts/apps.ts:94` takes the last part of the folder path, which `owed.ts:69` prints as `owing.project`. In a linked worktree that is the worktree's name.

Change: name the app by its main checkout's folder (the parent of `git rev-parse --git-common-dir`, which is the main checkout's `.git` in a worktree and `.git` itself in a main checkout), so a worktree and its main checkout give the same name. The apps report reads main checkouts and keeps the names it shows today.

Done when: a test runs `owed.ts` on a linked worktree of a scratch app and its first line names the app's main checkout folder, and the same run on the main checkout prints the same name.

## mac-watch-slow-file · Fault: test/mac-watch.test.ts takes about 33 seconds as a file, against the five-second limit for a unit test file
Written by: app-kit/gh-token-retry

Goal: this is a fault, not an idea. The practices' test rules hold a unit test file under five seconds; test/mac-watch.test.ts ran its 33 tests in 32.7 s and 34.2 s on 2026-11-22 (bun test test/mac-watch.test.ts, twice, at the Mac's ordinary load from other sessions), and it ran as long on the code before v0.75.1, whose two new gh token tests take about 1 to 2 s of it. Its header says why: each test runs real git a dozen or more times over file:// repositories, a fresh clone per test from a copied seed, and it sets a 15-second default per test. No single test is near the limit (whole-suite runs that day put its slowest at 2.2 to 2.3 s), so it fails no landing today; the cost is the time every gates run spends on it. Where its time goes is not measured: start by counting the git processes each test starts (GIT_TRACE2_EVENT, as test/land.test.ts's header describes) and cut from there. Raising a timeout or splitting the file to hide its total is not a fix. Found by the gh-token-retry thread, 2026-11-22.
Measured on 2026-12-23 by the steady-tests thread, which had the tests call git itself instead of Xcode's stand-in for it and read commits from files: the file then took 12 to 13 seconds alone. Copying a prepared clone does not help, since the watcher then fetches instead, and a fetch took as long as a clone (82 ms against 88 ms). What is left is the watcher's own git: about 230 processes of 14 to 20 ms, besides 27 clones and 17 fetches, and 80 more to make the tests' commits.

Done when: test/mac-watch.test.ts runs whole in under five seconds in several runs in a row at the Mac's ordinary load, with every test still proving what it proves now, and the change lands on app-kit's main.

## pglite-ready-made-start-timeout · The database test that starts from the ready-made empty database timed out on a busy Mac

Written by: app-kit/landing-tests-load

Goal: this is a fault. test/postgres.test.ts "starts a new PGlite folder from the ready-made empty database and keeps it across opens, migrating it only once" (classname openDb) took 7.26 s, "test timed out" against bun's 5-second limit, in one of five whole-suite runs run as a landing runs them on 2026-11-22 (bun 1.4.4, the 18-core Mac, load 38 to 57 before the run and 48 after, a suite of 451 s where the same suite took 84 to 220 s in the other runs). It passed in the other four. One sighting, from that run's junit report; where its time went is not traced. It is not postgres-template-step-cheaper's test, whose ticket leaves the ready-made empty database start-up alone. A timeout here stops any landing, including ones that never touched the database.

Done when: with no time limit raised, the test's time on a busy machine is traced (PGlite's load of the ready-made files, the migration, the reopen), the part that grows with load is cut or taken out from under the wall-clock limit, and test/postgres.test.ts passes five whole-suite runs in a row beside enough busy processes that the old code fails, each run's load recorded.

Do not touch: time limits in the tests or bunfig.toml; what openDb does for apps.

Touches: server/postgres/index.ts, test/postgres.test.ts.

## extension-icons-from-mark · `icons render --extension` draws an extension's icons from mark.svg alone
Written by: amazon-connector/app-kit-v0-48-0

Goal: renderIcons (icons/render.ts) requires app-icon.svg for every target, so an extension that has only a mark.svg, such as amazon-connector's design/icon, cannot use `app-kit icons render --extension` and keeps its own rsvg-convert script (scripts/render-icons.sh) with Chrome's 96-of-128 inset done by hand. --extension draws only from the mark, so the app icon should be asked for only by the targets that draw from it.
Done when: `app-kit icons render design/icon --extension extension/icons` writes icon-16, -32, -48 and -128 from a folder holding only mark.svg, a run for a Mac, iPhone or web target with no app-icon.svg still fails naming it, a test holds both, and the gates pass.
Do not touch: the drawings' sizes and Apple's grid check for the app icon.
Touches: icons/render.ts, its test, bin/app-kit.ts's usage.

## apps-playwright-run-folder · Apps' Playwright runs keep their temporary files in a folder of their own that the next run clears
Written by: app-kit/browser-test-scratch

Goal: an app's Playwright browser tests, killed partway, stop leaving browser profiles, artifacts and copies in the Mac's system temporary folder. Since 179ebc3 the kit's own browser tests take a per-run folder: web/e2e/playwright.config.ts calls testing/temporary-folder.ts useOwnFolder('/tmp/<project>-tests') in Playwright's main process, its workers inherit TMPDIR, and the next run of either kind sweeps an ended run's folder and has macOS forget any app in it. Apps have no such step: on 2026-11-23 the system temporary folder held about 1,000 playwright_chromiumdev_profile-* and 190 playwright_webkitdev_profile-* folders from killed runs of unknown projects. Giving apps this means a plain JavaScript export (Playwright leaves node_modules to Node), so it is a minor release with an Apps: line.

Done when: an app's Playwright configuration can take the same per-run folder from one kit import, a test kills a run of a made-up app's Playwright configuration partway and sees nothing in the system temporary folder and the folder removed by the next run, and scripts/kit-features.ts lists it for apps with Playwright tests.

## tvos-icons · `app-kit icons render` draws an Apple TV app's layered icon and top shelf images

Goal: tvOS shows a blank grey grid for an app with no "App Icon & Top Shelf Image" brand asset, and two apps now draw that asset with their own copy of the same script: lifeform's tvos/scripts/render-icons.ts and metamax's tv/scripts/render-icons.ts (landed at 4ad2bae, 2026-11-23). Each reads the app's icon SVG with sharp (librsvg, as `icons render` already draws the iPhone icons), makes a full-bleed back layer and a transparent front layer at 400x240 (1x and 2x) and 1280x768, top shelf images at 1920x720 and 2320x720 (1x and 2x), writes the brandassets Contents.json files, and leaves an unchanged catalog alone so overlapping builds do not pull it out from under each other. metamax's copy also has a test (server/tv-icons.test.ts) and a check in tv/check/run.sh that fails a built app whose Assets.car lacks App Icon, Top Shelf Image or Top Shelf Image Wide, or whose Info.plist names no CFBundleIcons. The kit's version takes which part of the SVG is the back and which the front, and the letters' share of the height. Found by metamax's tv-app-icon thread, 2026-11-25.

Done when: `app-kit icons render` writes a tvOS asset catalog from an app's icon SVG, held by tests on the image sizes, roles and the front layer's transparency; the kit offers the built-app check (assetutil and Info.plist) for an app's own TV check; and lifeform and metamax can drop their copies by calling it.

## toolbar-icon-flake · The extension harness's toolbar icon test failed once with no icon recorded after a switch to light (a fault, cause unknown)
Written by: app-kit/flaky-browser-tests

A fault, not an idea. The test "the toolbar icon follows light and dark mode, and a switch while the worker is stopped starts it to set the icon" in extension/e2e/harness.e2e.ts failed once, on a landing of the settings-hang thread on 2026-11-24 on a busy Mac, with no toolbar icon recorded in the 10 seconds after a switch to light ("Received: undefined"). It has failed once in what that thread and the flaky-browser-tests thread saw; it then passed every mode switch in about 40 scratch reload cycles at load 11 to 31, and in 20 runs of the harness and 20 whole-suite runs of scripts/e2e.sh (load 17 to 60). Ruled out: the alarm test's race, where the toolbar icon's hidden page restarted the worker the test had stopped, was fixed at 094c1b9; whether that race also caused this failure is unproven. One lead not tested: the hidden page (extension/worker/color-scheme.js) blocks further checks while a message to the worker is unsettled (`telling`), so a message lost while the worker stops could leave it silent until the page closes. Since 094c1b9 the test's failure names the worker's state, Chromium's extension pages, the mode the hidden page reads and the worker's errors: the next failure's message is the place to start. To reproduce, run the alarm test and the toolbar icon test back to back many times (`bun test ./extension/e2e/harness.e2e.ts`) on the Mac's ordinary load, never a load made on purpose on a Mac other sessions use.

Done when: the cause is found from a failure's message or a forced reproduction, the race is fixed where it lives with a test that fails on the old code, and repeated harness runs pass; or, if it never fails again by the time someone picks this up, the ticket is closed saying so.

## text-size-device-name · The Text size row says "Same as the iPad" on an iPad, not "Same as the phone"

Goal: web/TextSizeSetting.tsx:19 names the first choice "Same as the phone" on every touch device, so an iPad shows "Same as the phone". metamax drew its own row on 2026-11-25 to say "Same as the iPad", deciding the device from the screen's shorter side: 700 points or more is an iPad, since the iPad mini's is 744 and the largest iPhone's 440 (metamax client/src/features/phone/textSize.ts `deviceName`, with its unit test). Found by metamax's ipad-text-size thread, 2026-11-25.

Done when: TextSizeSetting says "Same as the iPad" on an iPad and "Same as the iPhone" on an iPhone (or "Same as the phone" kept for the iPhone), held by a unit test on the device rule and the look browser test (web/e2e/look.e2e.ts:201) at an iPad's size.

## expect-fits-clipped · expectFits stops counting what a clipping box hides as past the edge

Goal: expectFits in web/playwright.js exempts only elements inside a box that scrolls sideways (overflow auto or scroll, :242), so an element hidden by a box with overflow hidden or clip counts as past the edge though nothing of it shows. MUI's Switch keeps its hidden checkbox three times the thumb's width inside a root that clips it, so a settings page with a switch near the right edge fails expectFits at every size: on metamax's phone Settings the checkbox reached 22 points past a 1032-point screen. metamax wrote its own check instead (metamax e2e/text-size.ts `fitsOnScreen`): an element's shown right edge is the smallest right edge of it and every clipping box above it. Found by metamax's ipad-text-size thread, 2026-11-25.

Done when: expectFits measures an element's right edge clipped by its overflow hidden or clip ancestors, and a test page with an MUI Switch at the right edge passes while a truly overflowing element still fails.

## draining-check-settings-field · The owed check counts drainingSeconds in .railway/railway.ts, or says why it does not (a fault)
Written by: urge-surfer/app-kit-catch-up

A fault, found by urge-surfer's app-kit-catch-up thread on 2026-11-25. On every landing, `app-kit-owed.ts` reports urge-surfer with "lacks (listed, never holds): Railway's draining time set for the kit's clean stop". But urge-surfer sets it in `.railway/railway.ts:13` as `deploy: { drainingSeconds: 10 }`, and its `server.ts:4` and README say that is where it lives. The check, `DRAINING` in `scripts/kit-features.ts:138-153`, counts only the `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` variable, even when it searches `.railway/railway.ts`. It does not count the settings file's own `deploy.drainingSeconds` field. Its comment rules out railway.json's `drainingSeconds`, since Railway stops reading that file on 2026-12-01, but says nothing about the field in the new settings file.

Unknown: which side is wrong. Either the check misses a valid form, or `deploy.drainingSeconds` in `.railway/railway.ts` never reaches Railway, so urge-surfer has no draining time. Find out from Railway's docs for the settings file and from what urge-surfer's web service has set on Railway.

To reproduce, from app-kit: `bun scripts/owed.ts ~/Workspace/urge-surfer` lists the draining time as lacking.

Done when: the field reaches Railway and the check counts it, held by a test of `DRAINING` against a settings file that uses `deploy.drainingSeconds`; or the field does not reach Railway, and the check's line and the README's "Starting the server" say the variable is needed, so urge-surfer can be ticketed to set it.

## testflight-judge-all · The TestFlight watcher can judge every app once on its next pass, so a new watcher tag is checked by its log
Written by: fleet/testflight-kit-bump

Goal: after a background job moves `app-kit testflight watch` to a new release tag, its owner can read one pass in which every watched app says skipped, uploaded or failed, and compare it with the old tag. Today a pass writes no line for an app whose main has not moved (tauri/testflight/watch.ts, the `head === record.judgedHead && !retryDue && !expiryDue` return), so a new tag over unmoved apps logs nothing. Fleet's move from v0.25.2 to v0.76.3 on 2026-11-25 was checked by deleting `expiryCheckAt` from each `~/.local/state/app-kit/testflight/<app>/record.json` by hand, the kit's "judged once" path for a record written before that field existed. A supported way would be a `--judge-all` flag on `testflight watch` for one pass, or the record noting the kit version that judged it and judging again when it changes. The Mac release watcher (`mac watch`) has the same gap. Found by fleet's testflight-kit-bump thread, 2026-11-25.

Done when: one documented step (a flag, or the kit version in the record) makes the next pass write one line per watched app, each judged against App Store Connect with nothing uploaded twice; a test in test/testflight-watch.test.ts holds it, and the README's TestFlight section names it as how to check a new watcher tag.

## urgent-ticket-failure-output · A failed urgent catch-up ticket keeps the landing's own output, not only its last line (a fault)
Written by: app-kit

A fault, seen 2026-11-25 by lifeform/ticket-landing-refused: when `scripts/urgent-tickets.ts` cannot file an app's catch-up ticket, `fileCatchUps` keeps only the last line of what ticket-land printed (`out.trim().split('\n').pop()`), and that one line is all the landing's log (`.git/urgent-tickets-<version>.log`) holds. For lifeform on v0.76.5 the line was "the landing stopped (land-main.sh exit 1)", and nothing said which check failed. Finding that out took a full rerun of lifeform's checks in a scratch checkout (its unit tests needed .env values a fresh checkout lacks; fixed in lifeform ef48067). ticket-land already prints the landing's whole output, and the filer reads all of it, then drops everything but the last line.
Goal: when an app's ticket is not filed, the urgent-tickets log holds enough of ticket-land's output to name the failing step (the landing's own result lines, such as `gates: failed: ...` and the failing test's name, or the whole output kept in a file beside the log that the log line names), so nobody reruns a landing to learn why.
Done when: a test of `fileCatchUps` with a landing that fails after printing several lines shows the "not filed" result carrying the failing step's line (or naming the kept file), and the one-line-per-app shape of the log stays.

## update-line-version · A Mac app's update band names the version it offers
Written by: app-kit/update-offer-visible

Goal: since v0.76.9, a Mac app's update line draws a release waiting as a band with a filled Update (tauri/window/lines.tsx, `restartsTheApp`), but it still says "Matter has an update." The page does not know which version was found: the window tells it only where the update stands (`__APP_KIT_UPDATE__` = available, installing or failed, tauri/window/plugin/src/updates.rs `update_script`), while the menu, which the plugin owns, already reads "Update to 0.1.8". Have the window tell the page the version found too, beside the state (a second flag, or the state as an object, named in tauri/window/names.ts and held by test/tauri-window.test.ts), and have `updateMessage` say "Matter 0.1.8 is ready." with Update, "Updating Matter to 0.1.8…" while installing, and "Matter could not update to 0.1.8." with Try again. A newer build installed over the running one (`restart`) and a deploy alone keep their words, since neither has a version the page is told. Found while landing the update band (update-offer-visible thread, 2026-11-25), on the Update Line Studies page (https://share.worktron.com/d68e9hfFCE2vb64Q).

Done when: in a Mac app with a release found, the band names the version, in the found, installing and failed states, held by a unit test of `updateMessage` and the kit's browser test with the faked window telling the page a version; the window plugin's feed test asserts the script it runs for the page carries the version; a page that loads late is told the version too (`page_loaded_script`); an app that draws its own line (Timescale) can read it from `useAppUpdate` or a sibling hook; README's "One update line" row says so. Release: patch.

## personal-profile-clerk-refusal · A fault: desktop sign-in moved into another Chrome profile still stops at "Signing in did not work", where Clerk very likely refuses to start Google there
Written by: app-kit/sign-in-reauth-profile

Goal: a fault, not an idea. When a Mac app's desktop sign-in (Matter for Mac, 2026-11-25) picks a Google account that belongs to another Chrome profile, Chrome moves Google's return into that profile. v0.77.0 made the kit's test sign-in refuse that return as Clerk does, and proved the page then goes to Google once more by itself (web/e2e/desktop-sign-in-other-profile.e2e.ts; authentication/clerk/e2e/moved-return.e2e.ts against the kit's development instance, in a fresh browser). In the owner's real profile, though, it very likely stops at "Signing in did not work. Try again." (messageFor's default, which startGoogle shows when Clerk throws). Another tab of the same app in that profile, one Chrome had moved an earlier return into at 12:27 PM, showed those words, with six "Failed to load resource: 400" from the app's Clerk domain (clerk-js 6.46.2). Chrome's history shows no second /sso-callback after 15:49:18, so the second trip most likely never left the page. Ruled out: clerk-js's handleRedirectCallback makes no request in that case (clerk.ts 3022, 2743, 3063 at @clerk/clerk-js@6.46.2), so the 400s are not from finishing the return. Unknown: which requests they were, and Clerk's error code. FAPI's behavior at /v1/oauth_callback for a client that did not start the sign-in is undocumented. Since v0.77.0 the Clerk adapter writes "[app-kit clerk] Google did not start: <code> (HTTP <status>): <words>" to the console when Clerk refuses. Read that line, which needs the browser's developer tools open in the moved tab on a real run (only the owner can), then fix the cause. Not reproduced here: a fresh browser on the development instance starts the second trip fine.

Done when: Clerk's reason for refusing to start Google in the moved profile is known, the cause is fixed in the kit or the app's Clerk setup, and a desktop sign-in Chrome moves into another profile ends on the hand-over page with its click in the owner's Chrome.

## testflight-association-check · The TestFlight upload says when Apple's copy of the site's association file does not name the app, before one-tap sign-in ships refused
Written by: app-kit/iphone-sign-in-one-tap

Goal: an iPhone app's one-tap Google sign-in hands back over https only when iOS's association service finds the app's `<team>.<bundle id>` under `webcredentials` in the site's apple-app-site-association file, which iOS reads from Apple's cached copy (`https://app-site-association.cdn-apple.com/a/v1/<host>`, README "Sign-in with one tap", step 2), never from the site itself on a TestFlight or App Store install. When that copy is missing, stale or names another bundle id, every sign-in falls back to the hand-over page, and nothing says so until someone signs in on a phone and the server logs `[desktop-sign-in] the iPhone's sign-in stopped for a tap:`. scripts/kit-features.ts already reads Apple's copy for the apps report (`appleServers`), but `app-kit testflight upload` and `app-kit testflight watch` (tauri/testflight/) never do, so a build can go out with a site Apple's copy does not match. Found by the iphone-sign-in-one-tap thread, 2026-11-25, while chasing Checkpoint's hand-over page (fixed by v0.72.4; the cause there was never pinned on Apple's copy).

Done when: before it uploads a build of an app whose iPhone entitlements hold `webcredentials:<host>`, `app-kit testflight upload` reads Apple's copy for that host through the same lookup the apps report uses and, when it does not list the build's `<team>.<bundle id>` under `webcredentials`, says so in one line naming the host, what Apple's copy holds and the README step that fixes it (refusing or going on is the plan's choice, put to the owner); Apple's servers being unreachable is said as unknown, never as a pass or a refusal; unit tests hold each answer on recorded samples of Apple's responses, and the README's one-tap section says the upload checks it.

## key-writes · An app lets a key for agents make the writes it names
Written by: timescale/agent-tasks

Goal: an app on the kit lets a key for agents, such as one with a permission like Timescale's `tasks`, make the few writes it allows, without writing its own gate.

Today `requireCaller` refuses every write from a key, so Timescale wrote its own gate (`agentKeyRefusal` and `AGENT_KEY_ROUTES` in Timescale's server/src/app.ts, held by server/src/agent-key.test.ts): the key must be the owner's and carry the permission, every route Hono matched after the gate must be on the list, and a change to a task must be exactly `{ "isCompleted": true }`. A refused key gets a 401, and a refused change a 403 saying why.

Done when: the kit's server gate takes a list of the routes, and of the bodies, a key with a given permission may send; a key reaches nothing else, which a test that walks every route holds; and Timescale could use it in place of its own gate.

## time-sensitive-setting · An iPhone app's page can tell whether the person switched Time Sensitive off, so it can say its alarms will be held back in a Focus
Written by: app-kit/focus-alerts

Goal: since v0.81.1 an app's server can send alerts at Apple's time-sensitive level (`timeSensitive: true` to `sendToApple`, README, iPhone notifications), which come through a Focus only while the person allows it: the app's Time Sensitive switch in Settings, Notifications, each Focus's own allowance, and "Turn off Time Sensitive" on a notification all hold it back, and iOS gives no error. iOS reports the app-wide switch as `UNNotificationSettings.timeSensitiveSetting` (iOS 15). The plugin (tauri/iphone-notifications/plugin) could hand it to the page beside the permission, so an app like Checkpoint, whose undone-routine alarms must come through, can say in Settings that they will be held back and where to turn it on. Whether a single Focus's allowance can be read is unknown. Idea from the focus-alerts thread, 2026-11-26.

Done when: the page half has a call that answers on, off or unknown for Time Sensitive, the plugin reads it from iOS's notification settings, a names test holds the command, a windowless Simulator run shows the answer, and the README says what it can and cannot see.

## usage-exit-code-cause · A fault: the command-line usage test's child now and then ends with no exit code
Written by: app-kit/usage-exit-code

A fault, not an idea. Once in a full `bun test` run (Bun 1.4.4 on macOS, load about 15) test/command.test.ts's wrong-usage test got `"code": null` for one of its six-word `icons render` lists; the command rejects those before loading anything and exits 2 in about 11 ms. Fifteen logged full runs, 1,800 wrong-usage runs and 9,000 short children inside `bun test` never repeated it (2026-11-26). Since c3f39c5 the failure names the arguments, exit code, signal and stderr. .claude/plans/usage-exit-code.md holds what was ruled out and the likeliest cause, Bun 1.4.4's macOS path where a child caught exiting is collected on a thread and a failed collect leaves both codes empty.

Done when: the next red's line or log is read; no exit code and no signal is reproduced against Bun and reported there (or fixed by a Bun that has the fix), a named signal is traced to what sent it and fixed where it lives, with a test that fails on the old code; test/command.test.ts passes in repeated full-suite runs.

## sign-in-not-invited · A person who is not invited is told so, by name, after Google and after an emailed code
Written by: collider/revisit-collider

Goal: on collider (2026-11-26) the owner signed in with Google as an address not on the Clerk allowlist and read "Signing in with Google did not finish. Try again, or use an emailed code." (web/sign-in/SignInGate.tsx GOOGLE_UNFINISHED), which sent them looking at Google. Clerk had refused the account for the allowlist, but authentication/clerk/google.ts finishGoogleReturn drops Clerk's reason: a thrown handleRedirectCallback and an end with no session both call onUnfinished with nothing. The emailed-code path keeps the reason (email-code.ts messageFor, not_allowed_access and the sign_up_mode cases) but says "This app is not taking new accounts for <address>", which does not say what to do. Both should say "<address> is not invited to <app>. Ask whoever runs it for an invitation." with the app's name and the address Google or the form gave, and keep the "did not finish" line for a Google trip that really did not finish (closed, or another browser profile).

Done when: finishGoogleReturn reads Clerk's refusal on the return (its error code, or the sign-in or sign-up left with not_allowed_access) and the gate shows the not-invited line with the address; messageFor's not_allowed_access and restricted cases say the same; the gate takes the app's name; a test on the Clerk adapter with Clerk's recorded refusal and a stand-in browser test for each path hold the wording; and the README's sign-in section names the lines.

## light-start-page · The Mac and iPhone start page in light and dark
Written by: mythic/light-mode

Goal: an app whose site follows the device's light or dark setting launches with no flash of the other scheme on a Mac or an iPhone.

Asked 2026-11-27 by Icarus Labs (mythic), whose site now follows the device's light or dark setting.

**What goes wrong.** The window plugin's start page, `StartPage::new(background, text)`, takes one pair of colors. An app whose hosted site follows the device opens on its dark start page for a moment in light mode, then the light site appears: a dark flash on every launch. The iPhone's launch screen is one color for the same reason.

**Ask.**
- `StartPage` takes a light and a dark pair and paints the one the system's appearance is in, with the start page's own `prefers-color-scheme`. The window's first frame (its background before the page loads) takes the same pair.
- `app-kit iphone` writes the launch screen's background as a named color with both appearances, so the launch screen follows the phone too.
- An app that passes one pair keeps today's behavior.

Done when: on a Mac and an iPhone in light mode, an app built with a light and a dark pair shows no dark frame between launch and its light site, and in dark mode no light one; a test holds both pairs reaching the start page and the launch screen.

**Then, in Icarus Labs.** `app/src-tauri` passes `LIGHT` and `DARK` from `demo/src/theme.ts`, and `app/shell.test.ts` holds both.

## pull-past-top-chrome-stretch · A fault: Chrome's stretch past the top moves the newest message after a pull opens earlier messages
Written by: app-kit/paced-finger-swipes

A fault, not an idea. When a pull down past the top opens a conversation's earlier messages (usePullPastTop, web/pull-past-top.ts), headless Chrome is still springing back from its stretch past the top, which never shows in the page's scroll place, so the pull's wait for three still frames passes during it. What is left of the spring once the earlier messages are drawn scrolls the page, and the newest message ends 2 to 11 points from where it was. Measured 2026-11-27 with web/e2e/fixture/pull-past-top.html at an iPhone 13's size, 24 runs each: 7 of 24 moved with the stretch on, none with `overscroll-behavior: none`; 1 of 24 on the old awaited finger, 4 to 8 of 24 on the paced one (v0.82.1). Ruled out: a fling from the lift (a settle three times as long changed nothing) and the touches' times (stamping each with its send time changed nothing). The iPhone's stretch reads below zero, which the pull waits for (test/pull-past-top.test.tsx). Since v0.82.1, web/e2e/pull-past-top.e2e.ts "a pull of 40 points past the top opens nothing, and one of 110 opens them, the newest message staying where it was" runs with the stretch off, so no test sees this. Unknown: whether Chrome on Android, whose stretch is drawn the same way, moves the newest message for real people.

To reproduce: delete the `addStyleTag` line in that test and run `bash scripts/e2e.sh pull-past-top.e2e.ts -g "40 points" --repeat-each 12` beside other browser tests.

Done when: Chrome on Android (an emulator, once app-kit has one) is checked for the move; if it moves there, the pull waits until the stretch has sprung back, and that test runs with the stretch on again and passes repeated runs; if it never does, the test's comment says so and this is closed.

## login-default-new-installs · An app that already shipped the kit's Settings window can open at login by default for new installs alone
Written by: app-kit/login-default

Goal: `AppMenu::open_at_login_by_default()` (tauri/window/plugin/src/menu.rs, login_item.rs's `first_launch`, v0.85.0) turns the login item on once at a release's first launch unless the app's data folder holds the `open-at-login-set-once` mark. The Settings switch writes that mark only from v0.85.0 on, and macOS reports an item turned off (`NotFound`) the same as one never turned on, so an app that shipped `.settings_window()` before v0.85.0 (Matter's shell does) would turn login back on once for people who had turned it off. The README's "Opening at login by default" entry and v0.85.0's CHANGES line say so, and the user chose to leave it rather than build this before v0.85.0 landed (2026-11-27). A second form, for such an app, would skip the turn-on when the app's data folder already holds files from earlier launches, so only a new install opens at login by default. Found by the login-default thread, 2026-11-27.

Done when: an app can ask for the new-installs form on its AppMenu, a launch whose data folder already holds files from an earlier launch leaves the login item alone, a fresh one turns it on once as `open_at_login_by_default()` does, each tested against the stand-in for macOS's login items (no test touches this Mac's, which tests/stays_off_the_machine.rs holds), and the README entry says which form an app that already shipped `.settings_window()` takes.

## icons-tab-drawing · icons render takes a separate small drawing for the browser tab icon
Written by: collider/collider-icon

Goal: `app-kit icons render --web` draws favicon.ico from the same app-icon.svg as the home-screen and larger icons, so an icon with fine detail is a blur in a 16-point tab. collider's icon (the 2019 tracks, six vertices) needed a simpler tab drawing: its scripts/icons.ts renders design/icon, then design/icon/tab into a temporary folder and keeps only that favicon.ico, and client/src/icons.test.ts re-renders both and compares the served bytes, because a bare `app-kit icons render --web client/public`, as the README says to run it, would quietly put the busy drawing back in the tabs (collider 59794c4, landed 2026-11-27). The tab icon has to be the .ico: Safari takes an .ico over an SVG favicon (WebKit bug 315573), so a separate SVG tab icon would show Safari a different drawing. Found by the collider-icon thread, 2026-11-27.

Done when: renderIcons draws favicon.ico's 16, 32 and 48 frames from an optional tab drawing in the drawings folder when one is there (named in the README's icons section), and from app-icon.svg otherwise, with a test of each case; collider then drops scripts/icons.ts for the plain command.

## android-plugin-build-race · A fault: a Tauri Android build can fail copying Tauri's Android library while another build writes it
Written by: app-kit/android-support

Goal: A fault, not an idea. Every Tauri Android build on a machine compiles Tauri's own Android library inside the shared cargo registry (each app's generated tauri.settings.gradle points `:tauri-android` at `~/.cargo/registry/src/<index>/tauri-<version>/mobile/android`), and tauri-plugin's build script for any plugin with Android code (app-kit's window plugin, deep-link, opener) copies that whole folder, its `build/` output included, into the plugin's `.tauri/tauri-api` (tauri-plugin 2.7.4 src/build/mobile.rs, `copy_folder(..., &[])`; the iPhone copy skips `.build`). When Gradle rewrites a file there during the copy, the build fails with "failed to copy tauri-api to the plugin project ... No such file or directory". Seen once in `bun scripts/android-e2e.ts` on 2026-11-27 at 14:00, a file under build/kotlin/compileDebugKotlin vanishing mid-copy; the rerun passed. It can hit any app's `app-kit android run` or `app-kit play upload`. The fix belongs in Tauri (skip `build` on Android as on the iPhone), with app-kit taking the Tauri version that has it, or a step before the kit's Android builds that keeps the copy from racing. Found by the android-support thread.

Done when: two Android builds that share the cargo registry, run at once, both finish, shown by a script that runs them side by side several times, and the kit's Android builds use the Tauri release or the step that does it.

## android-exit-crash · A fault: a Tauri Android app's process crashes as it exits after Back leaves it
Written by: app-kit/android-support

Goal: A fault, not an idea. When Android's Back leaves a Tauri app from its first page, the activity finishes, Tauri's Rust side ends the app, and the process exits through a libc abort, "FORTIFY: pthread_mutex_lock called on a destroyed mutex", with "Error destroying EGLImage: EGL_NOT_INITIALIZED" from the web view, about half a second later ("Process com.example.fixture has died"). Opening the app again inside that half second lands in the dying process and crashes it; opening it after works. Seen in every run of `bun scripts/android-e2e.ts` at v0.85.3 (its step "recreated activity: Back on the first page"), on the test app at test/fixtures/android-app with Tauri 2.12.7 and wry 0.57.4; reproduce by opening the app from the launcher, pressing Back on its first page and reopening it at once. Unknown: whether a person tapping the icon that fast on a phone hits it, and whether Tauri's own exit path or the kit's plugin leaves the threads running. Found by the android-support thread.

Done when: Back on the first page and an immediate reopen open the app on the site with no FORTIFY abort in logcat, shown by an emulator step that reopens at once, or Tauri's issue for it is filed and linked here with the cause.

## android-emulator-auto-updates · A fault: the kit's emulator updates Google Play services by itself in the middle of a run
Written by: app-kit/android-support

Goal: A fault, not an idea. The `app-kit` emulator image that `app-kit android run emulator` boots lets the Play Store update Google apps on its own. In one run of `bun scripts/android-e2e.ts` on 2026-11-27 at 15:32, com.google.android.gms was removed and added again mid-run (logcat PACKAGE_REMOVED and PACKAGE_ADDED from Finsky), Chrome's tab closed half a second later without opening the app's sign-in link, and the step "5-ended-behind-chrome the app signed in" failed; the two runs after passed. Any emulator run of any app can fail this way at random. A likely fix is switching off the Play Store's automatic updates on the image when tauri/android-run makes or boots it; unknown whether a setting alone stops Play services updating. Found by the android-support thread.

Done when: an emulator `app-kit android run emulator` boots never updates an app by itself during a run, shown by no PACKAGE_REMOVED or PACKAGE_ADDED for anything but the app under test in the logcat of several runs of scripts/android-e2e.ts.

## health-readme-write-reason · The iPhone Health README says a phone build needs NSHealthUpdateUsageDescription too
Written by: mosquito/iphone-app

A fault, found by mosquito's iphone-app thread on 2026-11-26. README's iPhone Health Info.plist sample lists only NSHealthShareUsageDescription, and says NSHealthUpdateUsageDescription is needed only for simulatorSleep on the Simulator. App Store Connect refused mosquito's TestFlight upload without it (error 90683), because the HealthKit entitlement asks for both reasons even in an app that never writes. Mosquito's iphone/src-tauri/gen/apple/project.yml carries both, with a comment naming the error.
Done when: the README's sample carries both reasons, says why a read-only app still needs the write one (90683), and a README test holds it.
Needs: nothing.
Touches: README.md, its README test.

## look-on-move · A page that never leaves the front still learns of a deploy, by looking quietly when the person moves
Written by: app-kit/update-between-screens
Goal: v0.87.0's loadWaitingBuild loads a waiting deploy at a move to another screen, but useNewBuild looks for a deploy only when the page comes back in front (onPageReturn: focus, visibility, a back-forward restore), at most once a minute. A doctor who keeps Icarus Labs in front all day without switching windows never has a deploy found, so never gets it at a move. A look started at a move, a minute or more after the last, that records the build as waiting without showing the update line, would let the following move load it, and the line still never appears while the person works. Weighed in update-between-screens' plan review (2026-11-29) and left out of v0.87.0 because it adds a second place where looks start; named in CHANGES.md v0.87.0.
Done when: with a newer deploy served and the page never hidden or blurred, a move a minute after load looks quietly (no line), and the next move loads the newer build at its address; held by a browser test in web/e2e/kit.e2e.ts and a unit test of the minute between looks.
Touches: web/new-build.ts, README.md "A newer build at a move to another screen".

## update-offer-words · The page's update offer says Update and restart, since pressing it restarts the app
Written by: matter/graph-download-faults

A fault. Found by matter's graph-download-faults thread, 2026-11-29: the owner pressed the offer to move Matter for Mac from 0.1.9 to 0.1.11 and found it "a little jarring" that a button labeled "Update" quit and reopened the app.

Goal: the line the window shows when a newer version is released (web/lines.tsx:16, `{ message: \`${appName} has an update.\`, action: 'Update' }`) names what the press does. Today the button reads "Update", and pressing it installs the new version and restarts the app at once (tauri/window/plugin/src/updates.rs, "installed, restarting into it"), with nothing before the restart saying it will. The desktop-app rule (practices rules/desktop-apps.md) says the installed app "offers Update and restart". The button reads "Update and restart", and the kit's browser tests that find it by name (web/e2e/kit.e2e.ts around lines 348 and 369, web/e2e/look.e2e.ts:292) look for those words.

Done when: the update line's button reads "Update and restart" in every app on the window, held by web/e2e/kit.e2e.ts, with a CHANGES.md entry.

## update-check-answer · Check for Updates… answers where the person is looking, not only inside the closed menu
Written by: matter/graph-download-faults

A fault. Found by matter's graph-download-faults thread, 2026-11-29: the owner chose Matter > Check for Updates… in Matter for Mac 0.1.9 and saw nothing happen. Only on opening the menu again did they find the item now read "Update to 0.1.11".

Goal: the menu's Check for Updates… shows its answer somewhere the person sees it. Today the answer is only the item's own words (tauri/window/plugin/src/updates.rs, `update_item_text`: "Checking for Updates…", "<name> <version> Is Up to Date", "Update to <version>", "Could Not Check for Updates, Try Again"). They change after the menu has closed, so a check reads as silence. The desktop-app rule says the result is "shown in place", and the menu item alone is not seen. When asked from the menu, the answer also goes where the window shows it: the page's update line for a newer version (the same line the hourly check shows), and a short line that the app is up to date or that the check failed. The menu item's words stay as they are. A test holds that a check from the menu, newer or not, sends the page its answer.

Done when: choosing Check for Updates… with a newer version released shows the update line in the window, and with none shows that the app is up to date, each held by a test of the plugin's answer to the page, with a CHANGES.md entry.

## find-selection · Use Selection for Find (⌘E) and Jump to Selection (⌘J) in the Mac window's Find menu
Written by: app-kit/find-in-page

Goal: the Mac window's Edit > Find submenu has Find…, Find Next and Find Previous, with a find bar that counts and marks matches through WebKit's own find. Safari, TextEdit and most Mac apps also have Use Selection for Find (⌘E), which puts the selected text in the find field (and the system find pasteboard) without opening the bar, and Jump to Selection (⌘J), which scrolls the selection back into view. People who use ⌘E then ⌘G expect it in every Mac app; without it they copy, open the bar and paste. The selection would be read from the page with WebKit's own selection, still granting the page nothing. Left out of the first build to keep it small. Found by the find-in-page thread, 2026-11-29.

Done when: in an app on AppMenu, selecting a word on the page and choosing Use Selection for Find, then Find Next, moves to its next match with the count shown, Jump to Selection scrolls a selection back into view, both are held by a real web view test off screen like the find test, the release's menu check knows their lines, and the shared find pasteboard is written so ⌘G in another app finds the same words.

## health-route-own-check · The kit's health route takes the app's own check, so apps with a richer one can start from appServer
Written by: app-kit/own-copies-report

Goal: appServer (server/start/index.ts) answers `GET /api/health` with `{ ok: true, service, commit }` and takes no check of the app's own, so an app whose health route says whether it can serve cannot move onto appServer without losing that. On 2026-11-29 four apps on the kit wrote their own route for this reason: Getter's answers 503 when its database does not answer; Sightline's answers 503 until its latest migration is applied, which Railway waits on before it moves traffic to a new deploy; Reminder X's answers 503 while its scheduler has not ticked; Mosquito's names the deploy its deploy script waits for. The apps report lists each of them under "server started with the kit's appServer", which they cannot take as it stands. An option such as `health: () => Promise<{ ok: boolean, ...details }>` on appServer, answered 503 when not ok, would let them. Found by the own-copies-report thread.

Done when: appServer takes an app's own health check whose answer and status the route sends, the README's "Starting the server" says how, unit tests hold a passing, a failing and a throwing check, and CHANGES.md names the four apps' own routes as what it replaces.

The same work, folded in from health-check-takes-app-check when it was dropped (2026-12-24):

> ## health-check-takes-app-check · appServer's health route takes the app's own check, so a database that does not answer is a 503
>
> Goal: server/start's `appServer` (v0.25.0) registers `GET /api/health` before the app's routes and always answers 200 `{ ok: true, service, commit }`, so an app cannot keep its own check on top. getter's health route answers 503 `{ ok: false, database: false }` when its database does not answer (server/app.ts:50-53, held by server/app.test.ts), and Railway's deploy check reads it (railway.json `healthcheckPath`), so a deploy whose database is unreachable never goes live. Taking appServer as it is would lose that. An option such as `appServer({ service, check: () => Promise<Record<string, boolean>> })`, answering 503 when any value is false and adding the values to the body, lets getter (and any app on a database) move onto it. Found by getter's app-kit-adoption thread, 2026-10-29.
> Done when: appServer takes the app's check, a test through app.request holds a failing check's 503 with its fields and a passing one's 200 with commit and service, and the README's server section shows it with openDb.

## lockfile-drift-gate · A fault: the gates pass while bun.lock is out of step with package.json
Written by: app-kit/model-requests
Goal: A landing whose bun.lock does not match its package.json stops at the gates, so no checkout of main is left dirty by its next install.
Done when: scripts/gates.sh fails, naming bun.lock, when an install would change it; a test or a recorded run shows it failing on a lock missing a peer that package.json lists, and passing on main.

The fault: v0.92.0 (1791b16) added @anthropic-ai/sdk to package.json's peerDependencies, optional, while its bun.lock lacked the two matching lines ("@anthropic-ai/sdk": ">=0.78.0" in the root's peerDependencies and "@anthropic-ai/sdk" in its optionalPeers). The gates' `bun install --frozen-lockfile` passed, since bun does not count a missing peer as a change, so it landed; the next plain `bun install` on main (scripts/e2e.sh runs one) wrote the two lines and left the worktree dirty, which the shared-undo thread saw after its rebase. Seen once, on that landing; the lock was fixed by the model-requests branch's next commit. To reproduce: on 1791b16 run `bun install --frozen-lockfile` (passes), then `bun install && git diff --exit-code bun.lock` (fails). A likely check is `bun install` followed by `git diff --exit-code bun.lock package.json` in the gates; since it changes the gates, it waits for the owner's go.

## mac-title-bar-appearance · The Mac window's title bar follows the Appearance row, not only the Mac
Written by: app-kit/appearance-setting

Goal: since v0.93.0 a person can choose Light or Dark on an app's settings page with the Appearance row (AppearanceSetting, README "Appearance"), and the page, its first frame and the phone's bar follow that choice. A Mac app built on the kit's window plugin still draws its title bar in the Mac's own setting, so someone who chose Dark on a light Mac sees a light title bar over a dark page. Tauri sets a window's appearance from the page with `getCurrentWindow().setTheme('light' | 'dark' | null)`, which needs the window permission `core:window:allow-set-theme` in each Mac app's capabilities, so the kit would ship the page half (call it whenever MUI's mode changes, null for Same as the device) and each app grants the permission, said in CHANGES.md. The Mac start page's own colors are the light-start-page ticket beside this one. Left out of the Appearance landing by its approved plan, 2026-11-29.

Done when: in a Mac app on the kit's window plugin, choosing Dark on a light Mac draws the title bar dark and Same as the device follows the Mac again, held by a test of the page half and a check of the built Mac app, with the permission named in the README's Appearance section.

## mac-first-release-one-step · A Mac app's first release is one command and one yes, not six turns
Written by: getter/getter-desktop

Project: app-kit.
Source: getter's getter-desktop thread, 2026-11-29. Getter's first Mac release took the owner through six separate steps over eleven days: create the releases repository, make the update signing key (which timed out at 1Password four times from a thread, so the owner ran it in their own shell), land the printed updater block, publish with `app-kit mac release`, install by `gh release download` plus `tar` into /Applications, and open it by hand. The owner's words: "why do i have to keep dealing with this for every project". Every Tauri app on the kit repeats these.
Goal: one command, `app-kit mac first-release` (or `mac release --first`), run once from the folder holding `src-tauri`, that creates the public releases repository when it is missing, makes the key when 1Password has none (refusing, as `mac key` does, when one exists), writes the printed `plugins.updater` block into `tauri.conf.json` and commits it, and after the app lands publishes and installs it into /Applications, quitting a running copy first and dropping LaunchServices' record of the release's deleted build copies. And `app-kit mac install` alone for a later Mac: the latest release into /Applications, checked with `spctl` and `stapler`. Each outward act still names itself in the one question the thread asks.
Done when: a fixture app with no releases repository and no key goes from nothing to an installed, notarized copy in /Applications through the one command, with the key in no program's arguments and no file, and `mac install` on a second Mac installs the latest release.
Do not touch: how a release is built, signed, notarized or checked on a worker.
Needs: nothing.
Touches: command-line (mac release, mac key), tauri/mac-release.

## own-undo-report · The apps report names an app that wrote its own undo, to use the kit's UndoRow
Written by: app-kit/own-copies-report

Goal: An app on the kit that wrote its own undo after a removal or a change (a toast or snackbar with an Undo action after a delete, a soft-delete column with its own restore route, its own timer that deletes for good later) is named in the apps report with where, so its own thread can move to the kit's piece, as the report already does for an app's own "how long ago". v0.94.0 added that piece: UndoRow in app-kit/web, its server half app-kit/web/undo/server (undoable, the route at /api/undo/<act id>, a clock that finishes acts after ten minutes) and its table app-kit/web/undo/table; the README's "Undo after a removal or a change" says how an app takes it. The shared-undo thread left it out of scripts/kit-features.ts on purpose, since not every app removes things; an entry that finds an app's own copy, as the "how long ago" one does (applies only where one is found, its `lacks` naming up to three files), asks nothing of an app with none. Suggested by the shared-undo thread to the own-copies-report thread on 2026-11-29.

Done when: scripts/kit-features.ts has an entry naming an app's own undo with where, held in test/kit-features-entries.test.ts by made-up apps that have their own (an Undo action in a snackbar after a delete, a restore route over a soft-delete column) and ones that do not (the kit's UndoRow, a delete with no undo, an editor's own text undo), and a read-only run over the app checkouts lists the ones it finds, each checked by reading the file.

## window-log-misses-outside-links · The window's log says nothing for a clicked outside link, and calls its own site "not the site"
Written by: getter/getter-desktop

Project: app-kit.
Source: getter's getter-desktop thread, 2026-11-29, reading the installed Getter 0.1.1's log (app-kit v0.76.5). The owner clicked an Amazon link (an `<a target="_blank">`) in the window and it opened in the browser, but `~/Library/Logs/com.worktron.getter/Getter.log` got no line. Tauri's opener plugin (2.7.3, `open_js_links_on_click` defaults to true) injects a script that catches those clicks and calls `plugin:opener|open_url` itself, so the window plugin's `on_new_window` and `send_out` never see them; its own comment on `capability()` relies on that grant. Separately, Continue with Google's `window.open` of `/desktop-sign-in` on the site's own origin logged "sent a new window for https://getter.worktron.com out of the window, since it is not the site", because `on_new_window` sends every new window out and `send_out` always gives that reason.
Goal: every link the window hands to the browser leaves one log line with its true reason: turn the opener's click script off in the window plugin (`tauri_plugin_opener::Builder::new().open_js_links_on_click(false)`, or tell apps to) so target=_blank clicks reach `on_new_window`, and have `send_out` say "a new window, which always goes out" for a same-site new window and "not the site" only when it is not.
Done when: a test with the plugin's link decisions holds both reasons, and in a built kit app a click on an `<a target="_blank">` to another site logs one "sent a new window for https://<host>" line and opens it in the browser.
Do not touch: which links stay in the window.
Needs: nothing.
Touches: tauri/window/plugin (lib.rs send_out and on_new_window, capability), README's opener setup.

## testflight-external-expiry · warn before an external group's build expires
Written by: mythic/iphone-to-practices

Goal: an app's outside testers never lose a TestFlight build to expiry without the owner being warned in time.

The TestFlight watcher uploads each new build only to the internal group and renews builds before they expire, but a build in an external tester group is added there by hand, because each add is a new send to outside testers that the app's owner approves. Nothing warns when that build is about to expire, so outside testers' copies stop opening on the expiry date with no notice.

Seen in mythic (Icarus Labs): build 885 is the only build in the external group "Practices" and expires 2027-02-25, while the watcher has already uploaded newer builds to the internal group.

Ask: when the watcher runs, for each external group of a watched app, log a warning (and surface it wherever the watcher's other decisions reach the owner) when the group's newest build expires within 15 days and a newer processed build exists. It must not add the build to the group itself: that stays the owner's yes each time.

Done when: a watcher test with an external group whose newest build expires in 14 days and a newer internal build logs the warning naming the group, the build, its expiry date and the newer build; with 16 days, or no newer build, it logs nothing.

## dark-start-screen · The iPhone app's launch screen and start page in the phone's own Light or Dark
Written by: mosquito/dark-mode

Goal: an app whose page has a dark scheme still opens light on a dark phone. The Tauri shell's start page takes one color pair (`StartPage::new(background, text)`, as mosquito's iphone/src-tauri/src/lib.rs does with #fafafa and #111111), and the launch storyboard is one fixed color, so each launch on a dark phone shows a light screen for a moment before the page's first frame, which `firstPaint` already paints dark. That breaks the owner's mobile-app rule that the launch screen and web view background are the page's own first-frame color. Mosquito took dark mode on 2026-11-30 (branch dark-mode: AppearanceSetting and firstPaint with light #fafafa/#111111 and dark #121212/#ededed) and left its iPhone shell light until the kit has this. Wanted: StartPage taking a light and a dark pair and following the phone's setting, or the page's stored choice (`mui-mode`) where the shell can read it; and the launch screen in a named color with a dark variant (an asset catalog color set), which the kit's iPhone template or a documented step writes. A choice of Light or Dark that differs from the phone's can only reach the launch screen if the shell remembers it natively; say whether that is worth it. Found by mosquito's dark-mode thread, 2026-11-30.

Done when: an app passes a light and a dark pair to the start page and gets a launch screen in both; a Simulator screenshot set to Dark shows the launch screen, the start page and the page's first frame in the same dark color, and set to Light the same in light; the README's iPhone section shows it; and mosquito's backlog gets the follow-up to take it (its iPhone build goes out through TestFlight).

## connection-line-gate · The sign-in gate draws the connection line too, pinned with the update line
Written by: app-kit/update-line-in-view

Goal: the server-unreachable line ("You are offline. This page reconnects by itself.", `ConnectionLine` in web/lines.tsx) is still placed by each app at the top of its screens, so it scrolls out of view the same way the update line did before v0.96.0, when the gate took the update line over and pinned it along the bottom of the window (`PinnedLine`, `GateUpdateLine`, `--app-kit-update-line`). Moving the connection line into the gate the same way would put "you are offline" in view at any scroll and take another per-screen placement out of every app. It needs a decision on where the two sit when both show (stacked in one pinned strip, or the connection line alone while the server is unreachable, since an update cannot be taken offline), and an apps-report entry like the update line's for leftover placed ConnectionLines.

Done when: in the fixture with no ConnectionLine placed, cutting the server shows the connection line in view along the bottom of the window at any scroll, with the update line's room-below behaviour, held by a browser test scrolled down, and a CHANGES.md entry saying what an app removes.

## swift-mac-watch · The Mac release watcher releases Swift Mac apps after each landing, as it does Tauri ones
Written by: app-kit/swift-updater

Goal: `app-kit mac watch` (tauri/mac-release/watch.ts) releases a Tauri Mac app by itself after each landing on its main, finding the app by `"app-kit": { "mac-release": … }` in its package.json and asking its releases repository which commit was released last. A Swift Mac app on the kit since v0.97.0 releases only by hand, with `app-kit mac release` in its folder (swift/mac-release/release.ts), so a landed fix reaches people only when someone remembers to run it. Teach the watcher to find a Swift app by `"swift-release"` and run its own pinned kit's release there, reading the last released commit from the GitHub release notes, or for a folder target from the feed it published, which the watcher cannot reach through GitHub. Idea from the swift-updater thread, 2026-11-30.

Done when: a made-up Swift app whose main moves is released once by a watcher pass and skipped on the next, held by a unit test beside the Tauri watcher's, and the README's "Updates for a Swift app" says the watcher releases it.

## toolbar-icon-fixed-mode-flake · The toolbar icon test lost Chrome's fixed mode across a Mac change once, during a landing's gates (a fault, cause unknown)
Written by: app-kit/app-kit-land-alone

A fault, not an idea. The test "an extension without site access > takes Chrome's fixed mode from its popup and keeps it across a Mac change" in extension/e2e/toolbar-icon.e2e.ts failed once, in the gates of the app-kit-land-alone landing on 2026-11-30 (Mac in light mode, so Chrome's fixed mode was dark), at line 177: `expect(icon?.mode).toBe(fixed)`, Expected "dark", Received "light". So after `ext.setColorScheme(...)` the newest toolbar icon recorded followed the Mac, not Chrome's fixed mode. The log does not say whether it was the first switch (to dark) or the second (back to light). The branch that landed changed no extension code (scripts/land*.ts, REVIEW.md, test/land.test.ts only). Count: 1 failure in 7 runs of the file seen that day: the same file passed in that branch's own full gates an hour earlier, and 5 of 5 runs of `bun test ./extension/e2e/toolbar-icon.e2e.ts` alone right after the failure, at load 12 to 21, each 5 pass, 6 skip, 0 fail. Ruled out: nothing yet. Not the same failure as toolbar-icon-flake (harness.e2e.ts, no icon recorded at all). A lead not tested: the hidden page reading the Mac's scheme while Chrome's fixed-mode setting from the popup is not yet stored, so a Mac change that lands first sets the icon from the Mac. To reproduce, run `bun test ./extension/e2e/toolbar-icon.e2e.ts` many times on the Mac's ordinary load, and beside the rest of the gates, never a load made on purpose on a Mac other sessions use.

Done when: the cause is found from a failure's message or a forced reproduction, the race is fixed where it lives with a test that fails on the old code, and repeated runs of the file pass; or, if it never fails again by the time someone picks this up, the ticket is closed saying so.

## find-page-load-flake · The window plugin's Find test failed once in the gates with "the page never finished loading" (a fault, cause unknown)
Written by: app-kit/updates-set-up

A fault, not an idea. In a `scripts/gates.sh` run on 2026-11-30 for the updates-set-up branch, which changes no Rust or window code, `cargo test` for tauri/window/plugin failed tauri/window/plugin/tests/find.rs with `failed: the page never finished loading` (`error: test failed, to rerun pass --test find`), right after the downloads test passed (`ok: a Download link saves its file to the Downloads folder and asks Finder to select it`, with a `sandbox_extension_issue_file failed for : 2 (No such file or directory)` line between them). Every other Rust test in that run passed. It has failed once in what that thread saw. Run alone the way the gates run it (`cargo test --locked --quiet --test find` with `CARGO_TARGET_DIR` at the gates' shared `~/Library/Caches/app-kit/cargo-target`), on the Mac's ordinary load, it passed 3 of 3. Not ruled out: the shared build folder handing the test another checkout's build (tests/find.rs was seen writing its pictures under another worktree's path); the gates' log did not print the find pictures' path, so whether this run's build was the branch's own is unknown. Since the gate-cache-stale branch, each checkout's gates build into a Rust folder of their own (scripts/rust-build-folder.ts), so a failure after it is the branch's own build, and two checkouts' window tests can no longer share one test program. Also during that gates run, metamax's branch review rebased the checkout onto main, which changed only backlog files. To reproduce, run the window plugin's tests back to back in the gates' shared build folder many times on ordinary load, never a load made on purpose on a Mac other sessions use.

Done when: the cause is found from a failure's message or a forced reproduction and fixed where it lives, with a test that fails on the old code, and repeated runs of the plugin's tests pass; or, if it never fails again by the time someone picks this up, the ticket is closed saying so.

## web-drive-press-pdf · `app-kit web drive` reads a PDF the page opens, and screenshots a pane that scrolls
Written by: matter/attorney-simulation

Goal: a persona walk-through driven by `app-kit web drive` (v0.95.0) can do what a person at the screen does. Matter's attorney simulation (2026-12-04, three personas, about 90 runs) hit five limits, each of which left a finding unconfirmed or cost runs. For AI people two are answered by `app-kit people` (README "AI testers"): they press keys (`press`), and they see pictures only, so no tree repeats for them. What is left is reading a PDF, for them and for a steps file, and the rest for a steps file alone:

1. **No key press in a steps file.** A search box that runs on Return cannot be submitted, so three personas reported "search does nothing" and none of it could be judged. A `press` step (a key, optionally a target) is needed, as `signInByCode` already presses Enter in tests.
2. **A PDF draws blank.** Headless Chromium has no PDF viewer: a document opened in a frame drew white, and going to the file's address stopped with "Download is starting". A `read` of a PDF (its text, and an image of its first page) would let a persona check a figure against its statement.
3. **`read` saves the window, not the whole page.** The README says `read` saves "the whole page", but an app that scrolls inside its own pane (most app layouts) gets only the visible 1280 by 900; everything below came from the tree alone. Either a screenshot of the scrolled pane, or the README saying what it saves.
4. **A click on text that is not there waits 30 seconds** and ends the run, which cost one persona 2 of 12 runs. It could fail at once with the closest matches.
5. **The printed tree repeats.** Hover text repeated up to six times per element, and a graph screen printed hundreds of "Edge from 690:shared to 708:shared" lines. Collapsing repeats would keep the tree readable.

Done when: a steps file with `press` submits a search box in a test; a `read` after opening a PDF prints its text; `read` on a page whose content scrolls in a pane saves what the pane holds, or the README says it saves the window; a click on missing text fails within a few seconds naming the nearest matches; and a repeated label prints once with its count.

## phone-reach-shared · The phone's own check of its internet and Tailscale, once in the kit
Written by: fleet/fleet-ios-app

Goal: two iPhone apps on the kit each wrote the same check of why the phone cannot reach a Mac: metamax's mobile/src-tauri/src/reach.rs and fleet's apps/phone/src-tauri/src/reach.rs (landed 2026-12-08 in https://github.com/worktron/fleet/pull/358, written after metamax's). Each looks for a Tailscale address on a utun interface and asks whether the internet answers, then the page says which failed. Move it into the kit's Tauri plugin as one command with its tests (only a tunnel's Tailscale address counts; the log line says what was seen), so both apps call it and a fix reaches both. Done when both apps call the kit's command and neither keeps its own reach.rs.

## updates-check-bundle-id · Fault: `updates check` sends a person to New App when the app's bundle ID is not registered, where the ID is not offered
Written by: fleet/fleet-ios-app

Goal: `app-kit updates check` (v0.101.0) in fleet's apps/phone, 2026-12-08, said only "a person must: make com.worktron.fleet.iphone's record in App Store Connect (Apps, +, New App), which Apple's API cannot make". In New App the Bundle ID list did not offer com.worktron.fleet.iphone, because the team had never registered it: App Store Connect lists only registered IDs. Nothing in the kit registers the app's own ID (`AppStoreConnect.createBundleId` registers only an extension's, during the upload). The check should ask `bundleId(identifier)` before `appId`, and when the ID is not registered either register it in `updates set-up` (the API can, as it does for extensions) or say the clicks first: developer.apple.com, Certificates, Identifiers & Profiles, Identifiers, +, App IDs, App, Explicit bundle ID. Reproduce: an iPhone app whose identifier the team never registered; `updates check` names only New App. Seen once, by the fleet-ios-app thread.

## asc-random-401 · Fault: App Store Connect answers 401 at random, and the kit fails the step instead of asking again
Written by: fleet/fleet-ios-app

Goal: on 2026-12-08 between 9:15pm and 9:36pm, App Store Connect answered 401 "Authentication credentials are missing or invalid" to calls the same key had just made: the TestFlight watcher's pass for fleet at 9:15pm (/v1/apps; its passes at 9:10pm and 9:30pm reached App Store Connect), `updates check` twice in a row at 9:34pm (/v1/apps), and `testflight upload --token-only` at 9:35pm (/v1/profiles), while scripts calling the kit's own `AppStoreConnect` with the same key between those runs all got answers. Eight calls a minute later, four each way, all passed, and the upload at 9:36pm went through (fleet build 1007). Ruled out: the clock (this Mac and Apple's Date header agreed to the second), the kit's version (both 0.101.0), the key (the same 1Password item through the keychain token). The cost is a failed upload or check, and the watcher waits an hour. A 401 on a token made seconds before is most likely Apple's, not the key's: ask once more with a freshly signed token before failing, and log that the first ask was refused. Reproduce: repeat `updates check` in an app with a record; about one call in four failed in that window.

## clerk-hono-1x-range · Fault: app-kit's stated range for Clerk's Hono middleware stops at 0.1, so apps on 1.x install outside it and the stand-in is never tested on 1.x
Written by: worktron/app-kit-catch-up

The fault: app-kit's package.json lists `"@clerk/hono": "^0.1.93"` under peerDependencies and installs `^0.1.108` for its own tests, while Clerk released @clerk/hono 1.0.0 on 2026-12-03 (its notes: "now stable. This release has no breaking changes") and 1.0.3 is now latest. worktron's share service moved to 1.0.3 on 2026-12-09 (worktron/worktron pull request 43), so every `bun install` there sits outside app-kit's stated range, and app-kit's own Clerk tests (test/clerk-server.test.ts, test/clerk-testing.test.ts) never run the stand-in (fakeClerkApi) or authentication/clerk/server.ts against 1.x. share's sign-in tests pass on 1.0.3 with app-kit v0.101.0, so nothing fails today; a later stand-in change could break apps on 1.x with no app-kit test seeing it.

To reproduce: `git show v0.101.0:package.json | grep clerk/hono` in app-kit; `npm view @clerk/hono version` gives 1.0.3.

Done when: app-kit's peer range for @clerk/hono accepts 1.x (`^0.1.93 || ^1.0.0`), its devDependency installs 1.x, and its Clerk tests pass on it.

## page-hover-travel · Hover paints only once the pointer travels, on every page, from app-kit

Written by: mythic/hover-at-rest

Done when: An app on app-kit gets the rule by one call and one selector, and app-kit's own browser test rests the pointer, moves the page under it (a click that inserts content, a wheel scroll, a row inserted above), and finds nothing lit, in Chromium and WebKit.

**What it would build.** A page-wide version of the 16px travel rule in app-kit/web: a function an app calls once at start that keeps an attribute on the page's root while the pointer has travelled 16px (`TRAVEL_PX`) from where it rested, and takes it off at a key, when the window loses the keyboard, when the pointer leaves the window, and when what is under the still pointer changes (checked in the frame after the page changes and at each scroll, since WebKit reports nothing when the page moves under a still pointer, and after a scroll sends a move of its own that gives the window's point as the screen's). Also a selector constant that apps write their `:hover` under, and MUI theme overrides that hold Button and MenuItem at their resting paint while the pointer rests.

**Why.** The owner's interface rule says the pointer does nothing until it moves 16px from where it rested. Headless UI, Radix, React Aria, cmdk, Downshift and MUI all react to any real move, and app-kit's `HoverIntent` covers only its own menus. Icarus Labs' demo built this page-wide in `demo/src/pointer-travel.ts` and `demo/src/theme.ts` (landed 10 December 2026 through worktron/mythic pull request 566), with a browser test in Chromium and WebKit (`demo/e2e/hover-at-rest.e2e.ts`). Every other app on app-kit still lights a button that the page slides under a still pointer.

## owed-test-helpers-only · The owed check does not hold an app that takes only the kit's test helpers
Written by: always-be-closing/tests-chrome-off-dock

Goal: scripts/owed.ts holds every landing of an app once a release marked now or next round has been out 14 days, "since the kit cannot tell which apps a fix concerns". For an app that imports nothing from the kit but `app-kit/testing/*` (always-be-closing, from 2026-12-10, takes only `app-kit/testing/playwright-dock` in its browser tests, as a dev dependency), almost none of those releases concern it: 9 of the 11 releases from v0.91.0 to v0.101.0 are marked next round, about Apple TV, Mac and iPhone apps. So such an app's landings will stop every few weeks for a dependency bump that changes nothing it runs. The check could read which kit entry points the app imports and, when every one is under `testing/`, owe only releases whose CHANGES.md entry names a testing piece (or none at all), while still listing the rest.
Done when: an app whose only kit imports are under `app-kit/testing/` is not held by a release that names no testing piece, a test in scripts/ holds it with a fixture app of that shape, and an app importing any other entry point is held as before.
Found by: the always-be-closing thread tests-chrome-off-dock while adding app-kit for its Dock fix (2026-12-10).

## iphone-alarms · An iPhone app built with Tauri sets AlarmKit alarms the server schedules, and stops one when it is answered elsewhere
Written by: reminder-x/iphone-app

Goal: Reminder X's iPhone app (reminder-x branch iphone-app, 2026-12-10) sends each reminder as a time-sensitive notification, which a phone on silent or in a Focus that does not allow the app can let pass unheard. An AlarmKit alarm (iOS 26 and later) rings through silent mode and Focus like the Clock app's, which is what a reminder that must not be missed wants. Tauri has no AlarmKit support; inKibra keeps a community plugin (github.com/inKibra/public, packages/inkibra/tauri-plugin-alarm-kit) to read before writing one. What the kit would need, to confirm against Apple's documentation when built: the app asks for AlarmKit permission (NSAlarmKitUsageDescription); the page hands the plugin a rolling window of the next few one-off alarms at fixed times (AlarmManager's .fixed schedule), refreshed on each launch and each silent push, since the app is not running when a schedule changes; each alarm's Stop runs a LiveActivityIntent that answers the server like the notification's Done, so stopping it confirms the reminder; and a silent push cancels an alarm answered on another device or by text, as the notification keep list clears settled notifications today. Apple's forum (thread 825427) reports that apps setting many alarms see them dropped, so the window stays small. Two smaller routes to try first or instead: a notification service extension, which cannot ring through silent mode and so only helps with wording; and critical alerts, which ring through silent mode and Focus but need Apple's entitlement, granted on request for health, safety and security uses.

Done when: an app on the kit names the alarms it wants, and on an iPhone running iOS 26 an alarm set from the server rings at its time with the phone on silent, its Stop confirms the reminder on the server, and an alarm answered elsewhere does not ring; held by unit tests of the plugin's schedule window and a run on the Simulator, and on Reminder X's TestFlight build.

## choice-row · A row of choices with the chosen one checked, as one control every app takes from the kit
Written by: mythic/psych-risk-presses

Goal: mythic's demo chose on 11 December a row of choices drawn as words: the row's name small and gray over its choices, the choices gray words 24px apart that wrap back to the row's edge, and the chosen one in ink and semibold with a check hung in the gap before it, its width held so no word moves when it is picked (Spacing Rest Studies, https://share.worktron.com/e9qHjtw365qHDIEb?v=6, K with H). Its look is in mythic's demo/src/actions/controls.ts (choice, chosenChoice, choiceRow) on the branch spacing-scale-rest; the row itself (name over choices, arrow keys between them, staying open or folding to its sentence) is inside demo/src/screens/TodayNote.tsx (Choices, ChoiceRow, RowLabel). The kit has no choice control: its own Appearance setting draws choices a third way, an underline under the picked word (web/AppearanceSetting.tsx). The owner asked on 11 December that this become a standard control for mythic and for app-kit. Asked by the owner in the thread psych-risk-presses, 2026-12-11.

Done when: app-kit/web exports one choice row (single or several, its name over its choices or none, staying open or folding to its sentence, arrow keys and aria-pressed) drawn from the kit's theme tokens, with a browser test at 390 and 1280 that a pick moves no word and the check stays inside a phone's window; the kit's Appearance and text size settings draw with it; and CHANGES.md says how an app moves its own rows onto it.

## connection-line-in-flow · Fault: ConnectionLine pushes an app's page down when the server becomes unreachable
Written by: grammer/offline-line-shift

Seen: web/lines.tsx's ConnectionLine ("You are offline. This page reconnects by itself.") is a Box in the page's flow, and apps place it under their bar as the README says, so when a request fails every screen below the bar moves down by the line's height and back up when the server answers. In grammer's editor (app-kit v0.85.7) it moved the diagram bar 47 pixels on a 390-wide phone, where the words wrap to two lines, and 27.5 on desktop, measured headless 2026-12-11; a browser test's tap meant for the canvas landed on Delete. Same on main's lines.tsx today: NewBuildLine moved to PinnedLine (v0.96.0), ConnectionLine did not.

Fix: draw ConnectionLine through PinnedLine too (or its own pinned box), with room below the page's last row the way useRoomBelow gives it, and keep that room after the line goes, since removing it shortens a list scrolled to its end and the browser scrolls it down under the finger. Then apps drop their own wrappers: grammer's client/src/OfflineLine.tsx (pinned along the bottom, --offline-line variable, its test e2e/offline.e2e.ts) is the shape to fold in. Watch that the update line and the offline line do not draw over each other when both show.

Done when: an app that places ConnectionLine moves nothing on the page as it appears and goes, held by a kit browser test that measures the page before and after.

## ask-model-side-step-model · Fault: askModel's sign-in answer and log name Claude Code's side-step model (Haiku) instead of the model asked
Written by: mythic/ask-model-from-kit

Goal: an app's [ask-model] log line and answer.model name the model a sign-in call asked for and answered with.
Done when: a sign-in answer from a recorded envelope whose modelUsage lists Haiku first names the asked model, in a test.

On the sign-in way, `signInAnswerOf` in `server/ask-model/sign-in.ts` (line 112 on main at 8b137d8) sets the answer's `model` to `Object.keys(envelope.modelUsage)[0]`. Claude Code lists in `modelUsage` the small model it uses for a side step of its own before the model the call asked for, so the first key is Haiku whatever `--model` said. The `[ask-model]` log line and `answer.model` then name the wrong model.

Seen in mythic on 12 December 2026, every time (2 of 2 calls), on app-kit v0.92.0 and claude 2.1.346 on the owner's Mac: a scribe draft asked of the balanced model (claude-sonnet-5-5) logged `[ask-model] draft a psychiatry note: sign-in (~/.claude), claude-haiku-5-5 (the owner's Mac, not hosted), 3323 in, 1126 out, 8.3s`. The dollars come from `total_cost_usd` and are unaffected; only the name is wrong. mythic's highlights script records `MODELS.best.id` itself for this reason.

Fix: take `request.model` when it is a key of `modelUsage`, else the key with the most output tokens, with a test built from a recorded Claude Code envelope that lists two models. Reproduce: `claude -p --model claude-sonnet-5-5 --output-format json 'Say hi.'` and read `modelUsage`'s key order.

The same work, folded in from ask-model-first-model when it was dropped (2026-12-31):

> ## ask-model-first-model · Fault: a model call's record can name a helper model instead of the one that answered
> Written by: mythic/history-by-diagnosis
>
> Goal: a model call's record names the model that answered it, so spend and token counts are charged to the right model.
> Done when: askModel's subscription path returns the answering model for an envelope whose modelUsage holds two models, held by a unit test.
>
> `server/ask-model/sign-in.ts` (the subscription path, about line 112) returns `model: Object.keys(envelope.modelUsage ?? {})[0] ?? request.model`. The Claude command line's `modelUsage` holds one key per model the call used, and a call can use a small helper model beside the one asked for, so the first key is not always the model that answered. Whatever records the result (the caller's log line and any spend record built from `model`) then names the helper, and the cost and tokens read as that model's.
>
> Seen: in mythic on 16 December 2026, while `bun scripts/generate-history.ts --diagnoses` called `askForScript` with `model: 'best'`, its log line named a different model than the one asked for. Not counted how often; it depends on whether the command line used a helper model for that call. Ruled out: the request's own model setting, which was right.
>
> Reproduce: call askModel on the subscription with a request whose run uses more than one model, and compare the returned `model` with the keys of the envelope's `modelUsage`.
>
> Fix to weigh: pick the `modelUsage` entry with the most output tokens, or the one matching the requested model's family, and fall back to `request.model`; a unit test with a two-model envelope.

## kit-features-name-built · Fault: the check for the name before the code reads only index.html as committed, so Timescale reads as lacking a name it draws

Written by: timescale/app-kit-catch-up

Goal: `scripts/kit-features.ts`'s "the name drawn before the code, never a blank page" (NAME_BEFORE_THE_CODE, about line 274 at v0.101.2) looks for a `#root:empty::before` rule with a content in the index.html files the app tracks. Timescale writes that rule at build time instead: `client/vite.config.ts` adds `firstFrameStyle` from `client/src/theme/firstFrame.ts` beside the kit's `firstPaint`, so its committed `client/index.html` has no such rule while its built `client/dist/index.html` has `#root:empty::before { content: 'timescale'; …`, and Timescale's own `e2e/first-frame.e2e.ts` holds the picture. So every `bun scripts/owed.ts <timescale checkout>` lists it under "lacks", on 2026-12-14 at v0.101.2, every run, and the apps report would send a thread after a gap Timescale does not have. Ruled out: the "whileReturning null" branch (Timescale passes `<BarWordmark />`).

To reproduce: from app-kit's checkout, `bun scripts/owed.ts <a timescale checkout on main>` prints "lacks (listed, never holds): the name drawn before the code, never a blank page".

Done when: the check counts a name drawn by a rule the app's Vite config adds to the page at build (read from the config and the files it imports, or from the built page when one is there), test/kit-features-entries.test.ts has a made-up app that writes it that way and reads as having it, and Timescale reads as having it.

Touches: scripts/kit-features.ts, test/kit-features-entries.test.ts.

## recording-display-vendor-constant · The window recording display's maker number is a named constant that says metamax relies on it

Goal: metamax's app keeps recognising app-kit's recording display however app-kit changes, so no metamax window lands on it or on the owner's screens after a run.
Done when: the maker number is a named constant whose comment and the window recording README say metamax keys on it, and changing it is a CHANGES entry.

Metamax's desktop app recognises app-kit's hidden recording display by the maker number it stamps on it, `descriptor.vendorID = 0xA11C` in swift/window-recording/Sources/WindowRecording/HiddenDisplay.swift, and gives that display no window (metamax's src-tauri/src/screens.rs `offscreen`). Before this, metamax took the display for a fourth screen, opened a window on it, moved that window onto it at every recording run, and left it on the owner's main screen when the run ended (17 December).

Nothing in app-kit says another app depends on the number: it is a literal with a comment about macOS 14 needing a nonzero vendor. If it changes, metamax goes back to opening a window on every recording display, and nothing reports it.

Build: make the number a named constant (with the product number beside it), say in its comment and in the window recording README that metamax's app keys on it to keep its windows off the recording display, and add a CHANGES entry if it ever changes. Keep the top bit set, so no real monitor's maker code (EDID manufacturer id, top bit always clear) can equal it.

## hidden-display-outlives-run-while-asleep · Fault: a hidden display made while the owner's displays sleep cannot be placed, and outlives its program, shifting the owner's left display until they wake

Goal: a recording run started while the owner's displays sleep either places its hidden display past the corner or leaves no display behind, so the owner never comes back to a moved screen or an invisible display between two of theirs.
Done when: a run started with every real display asleep exits with the display gone from CGGetOnlineDisplayList and the real displays at their own origins, proven by a check that reads the display list after the run.

What happened (17 December, 1:11 PM, Mac Studio with three Studio Display XDRs, all asleep): a scratch program that runs app-kit's own HiddenDisplay.swift and Plan.swift unchanged (metamax's no-window-on-hidden-display check) made the display, and `CGCompleteDisplayConfiguration(..., .forAppOnly)` refused to place it: "macOS refused to place the hidden display (1014)". The program threw and exited. The display did not go with it: CGGetOnlineDisplayList still listed it (vendor a11c, 1400x920 at (-1400,0), active, not asleep) beside the three asleep XDRs, with the left XDR pushed from (-2560,0) to (-3960,0), for at least 40 seconds and no process of the program left. Waking the displays (`caffeinate -u -t 2`) removed it within seconds and put the left XDR back at (-2560,0).

The same program run a minute later with the displays awake placed the display at (4000,1932) past the corner and removed it cleanly.

Seen once; the count is that one run. Ruled out: a leftover process (pgrep found none), another recording run (no window-recording or window-watch process). Not known: whether the display would have stayed until the next wake, or what a real recording run (which throws the same error from HiddenDisplay.init) does.

Reproduce: let every display sleep, then run anything that calls `HiddenDisplay(window:scale:)`, and list CGGetOnlineDisplayList after it exits.

## ask-model-names-answering-model · Fault: ask-model's sign-in path reports a helper model as the model that answered
Written by: mythic/inbox-patient-context

Goal: an answer from ask-model's sign-in path names the model that wrote it, so its log and spending record are right.
Done when: a run asked for Opus whose usage lists Haiku first reports Opus, held by a test in test/ask-model.test.ts.

`signInAnswerOf` in `server/ask-model/sign-in.ts` (v0.102.0, line 112) sets the answer's `model` to `Object.keys(envelope.modelUsage ?? {})[0]`. Claude Code's result envelope lists every model the run used in `modelUsage`, and a run asked for Opus also calls Haiku for its own small jobs, which can come first. So an answer Opus wrote is reported, logged and budgeted as Haiku's.

Seen once, in mythic's inbox-patient-context thread (17 December 2026), writing short charts with `demo/scripts/ask.ts` through `askModel` on the sign-in path with model Opus: the run's record named Haiku as the model. Ruled out: the request asked for Opus, and the answer's length and cost matched an Opus run. Not checked: how often Haiku is listed first; the envelope's key order is Claude Code's, not documented.

Reproduce: run any `askModel` call on the sign-in path with an Opus model and print `envelope.modelUsage` and the returned `model`.

Fix direction: take the model the request asked for when it is among `modelUsage`'s keys, else the key with the most output tokens; a test in `test/ask-model.test.ts` with an envelope listing Haiku before Opus.

## apple-tv-check-test-list · `app-kit apple-tv check` runs a list of tests and stops one that hangs
Written by: lifeform/landing-time

Goal: an Apple TV app can run the kit's check at a landing with its unit tests and a few named screen tests, and a test that hangs fails by name within minutes, so Lifeform can drop its own script for the kit's.
Done when: the check takes several screen tests in one run, with or without the unit tests, and passes Xcode a time allowance for each test; a deliberately stuck test fails with its name inside that allowance while the rest of the run goes on.

Today (v0.102.0): swift/apple-tv/check.ts takes "unit", "all" or one screen test (lines 262 to 264), and its xcodebuild test call passes no time allowance, so a stuck test holds the Simulator until someone notices. That happened in Lifeform on 5 Dec 2026: one deadlocked unit test ran for 4 hours and held every other Simulator run on the Mac.

- Why it matters: with the kit's check, an Apple TV landing would run every screen test or only one. Lifeform's landings went from 22 to 28 minutes down to 4 min 34 s on 19 Dec 2026 by running its unit tests, two fixed screen tests and the ones the branch changed, with all 49 at night.
- What Lifeform does, to copy: tvos/check/run.sh passes one -only-testing per test, and -test-timeouts-enabled YES with default and maximum allowances of 300 seconds; tvos/check/landing-tests.ts picks the tests.
- The kit's owed check lists Lifeform as lacking the kit's apple-tv commands until it can switch.

## iphone-sim-runtime-behind-xcode · Fault: `app-kit iphone run sim` refuses to build when Xcode's SDK is newer than the installed Simulator

A fault, found by metamax's phone-haptics thread on 2026-12-19. Since Xcode 27.3 (SDK 27.3) was installed on this Mac with only the iOS 27.2 Simulator runtimes beside it, every `bun run iphone` of a Tauri app stops before compiling: "failed to build iOS app: Xcode Simulator SDK 27.3 is not installed, please open Xcode". It fails every time, in any app: the same words are in another metamax worktree's and a checkpoint worktree's runs, and no app has been built onto a Simulator here since 2026-12-14.

Cause: Tauri's CLI (2.12.4, cargo-mobile2's `validate_sdk` in src/apple/target.rs) compares the SDK's version with `xcrun simctl list runtimes --json` and stops when no runtime is as new. Ruled out: a missing SDK (`xcodebuild -showsdks` lists iphonesimulator27.3), and Xcode needing the newer runtime. With a stand-in `xcrun` first on PATH that answered only that one list as 27.3, the whole build passed and metamax's app installed, opened and ran on the 27.2 Simulator.

Reproduce: on a Mac whose newest iOS Simulator runtime is older than `xcrun --sdk iphonesimulator --show-sdk-version`, run `app-kit iphone run sim` from a Tauri app's checkout.

Done when: in that state `app-kit iphone run sim` builds and opens the app on the newest installed runtime, or stops at once with a line naming the command that installs the matching one (`xcodebuild -downloadPlatform iOS`) and its size, and a test holds it.

## drive-choose-file · web drive chooses a file for a file input
Written by: collider/shop-owner-walkthrough

Collider's first persona walk-through (2026-12-20) needed its persona to count an orders export, and `app-kit web drive` has no step that chooses a file: its steps are goto, click, fill, waitFor, signIn, clockAt, advance, read and shot. Collider worked around it with an initScript (.claude/personas/file-picker.js) that wraps HTMLInputElement.prototype.click for file inputs, lists the persona's files served by its own seed script, and hands the clicked one to the input with a DataTransfer and a bubbling change event. Every app whose people upload a file will need the same.

What it would build: a step such as `{ "chooseFile": { "label": "Orders file" }, "path": "export.csv" }` that finds the file input by its label and calls Playwright's setInputFiles, the path read from the steps file's own folder like initScript. An agent playing a persona never sees a picker either way; a stand-in like collider's still helps where the persona should choose among files.

Goal: a persona walk-through or a store screenshot can choose a file without an app writing its own stand-in.
Done when: a steps file with a chooseFile step uploads a file into an app's file input in the kit's own drive browser test.

## drive-label-scroll · web drive clicks by label and scrolls a panel
Written by: collider/shop-owner-walkthrough

Collider's first persona walk-through (2026-12-20) found three things a person does that `app-kit web drive` can't, since it clicks only by role and name or by visible text and has no scroll step. A React Flow handle (a div with an aria-label and no role) can't be clicked, so no arrow can be drawn; an empty part of a canvas can't be clicked to let go of a selection; and a side panel that scrolls on its own shows only its top in each screenshot, so the agents read what was lower from the printed tree and clicked paragraphs to bring it into view. Graph links named with their age ("just now") also stopped matching after a minute.

For AI people this is answered: under `app-kit people` (README "AI testers") a person taps any point of the picture and scrolls the panel under their last tap or at a point. What is left is the same for a steps file, which a store's screenshots and a scripted walk-through still use. No act there drags, so an arrow still can't be drawn by dragging.

What it would build: a target by label (`{ "label": "Draw an edge from Orders" }`, Playwright's getByLabel), a click at a point of an element (`"at": [10, 10]`), and a `scrollTo` step that scrolls an element into view inside its own scroll container before a read.

Goal: a steps file driving an app headless can do what a person does with the pointer, so a walk-through reports the app's problems and not the driver's.
Done when: the kit's drive browser test clicks an element by its label, clicks at a point inside an element, and reads a screenshot after scrolling a panel to an element below its fold.

## provider-refusal-says-no-account · Fault: an uninvited Google or Microsoft sign-in is told "did not finish" instead of that its address has no account
Written by: matter/microsoft-sign-in

Seen: with sign-up off in the gate (no `signUp`) and the Clerk instance's sign-up mode restricted, an emailed code to an address with no account answers noAccountFor ("There is no account for <address>."), but a Google or Microsoft sign-in for such an address comes back to the gate with no session, and web/sign-in/SignInGate.tsx (v0.101.2, line 544) shows GOOGLE_UNFINISHED or MICROSOFT_UNFINISHED: "Signing in with Microsoft did not finish. Try again, or use an emailed code." The person is invited to try again, which can never work. Clerk's own answer is specific: on matter's production instance on 2026-12-21 a Microsoft work account with no Clerk account was refused, and Clerk's hosted page showed "New sign-ups are currently restricted." The adapter already logs Clerk's sign-in status and first factor's error when a return ends with no session (authentication/clerk/google.ts, unfinishedReason), so the reason reaches the page; only the words drop it.

Fix: when the return's first factor carries sign_up_mode_restricted, sign_up_restricted_waitlist, not_allowed_access or external_account_not_found (the codes email-code.ts already maps), say noAccountFor(<the address the provider returned>) for both providers instead of the unfinished line, and keep the unfinished line for every other reason.

Done when: a Google or Microsoft return refused for an address with no account shows "There is no account for <address>.", held by a kit test over a recorded Clerk answer, and the unfinished line still shows for a cancelled trip.

## readme-microsoft-mapped-claims · Fault: the README tells every app to turn Microsoft's acceptMappedClaims on, which Microsoft says never to do for an app other organizations sign in to
Written by: matter/microsoft-sign-in

Seen: README.md, "Microsoft is connection_oauth_microsoft …" (v0.101.2, line 2986), following Clerk's guide, says to set "acceptMappedClaims": true in the manifest and rename xms_pdl to xms_edov. Microsoft's app manifest reference (learn.microsoft.com/en-us/entra/identity-platform/reference-microsoft-graph-app-manifest, updated 2026-12-05) says: "Don't set acceptMappedClaims property to true for multitenant apps, which can allow malicious actors to create claims-mapping policies for your app." Every app that follows the README registers a multi-tenant app (Clerk supports only the common audience) with that switch on. Icarus Labs' registration has it on.

Proven without it: matter's registration (2026-12-21) asks for the optional claims email and xms_edov directly, with acceptMappedClaims left off, and on Clerk production a Microsoft work account's sign-in attached to the existing Clerk account with its address verified (Clerk Backend API, the user's external_accounts showing oauth_microsoft, verified). Its registration commands are in matter's .claude/rules/deploy.md.

Fix: the README's Microsoft paragraph names the claims email and xms_edov as ordinary optional claims on the ID and access tokens, leaves acceptMappedClaims off with Microsoft's sentence as the reason, drops the implicit-flow switches, and says to renew the client secret with az ad app credential reset --append.

Done when: the README's Microsoft setup no longer turns acceptMappedClaims on, and a CHANGES entry tells apps that did to turn it off.

## provider-sign-in-buttons · The sign-in buttons for Google and Microsoft, Continue as included, as one component from the kit
Written by: matter/microsoft-sign-in

Goal: an app that offers Google and Microsoft gets the right buttons from the kit instead of writing the provider logic again.

Why: matter (src/client/components/SignInPage.tsx, SignInCard) and Icarus Labs (demo/src/screens/SignIn.tsx, SignInButtons) each write the same rules over useSignIn: with nothing remembered, Continue with Google and Continue with Microsoft; with an account remembered, Continue as it through lastAccountWith, "Use a different <provider> account", then the other provider; in a Mac window, desktopSignInAddress with the provider. Two copies already differ in which button is filled, and the next app makes a third.

Build: a component (or a hook returning the buttons' labels and actions) that takes which providers the app offers, which one leads, and the app's own button parts, and holds the rules above, the Mac window's hand-off included.

Done when: matter and Icarus Labs draw their sign-in buttons from it, each keeping its own look, with the kit's tests holding the rules.

## bun-1-5-findings · What Bun 1.5 does to app-kit's three recorded Bun problems

Written by: metamax/bun-upgrade

Goal: app-kit drops the workarounds Bun 1.5 makes unneeded, once the Macs run it, and keeps the one it does not. Measured 2026-12-22 on the Mac Studio, in a scratch clone of app-kit at 53b1fe4 with a copy of its node_modules, on Bun 1.4.4, 1.4.5 and 1.5.0. This Mac moved to 1.4.5 that day; nothing runs 1.5 yet, and metamax's bun-upgrade thread is measuring whether it should.

- **A pending `expect().rejects` losing other tests' child exits (ticket `bun-rejects-loses-exits`): not seen on 1.5.0.** test/land.test.ts with the "a main whose package.json is gone" test put back to `await expect(landIn(work)).rejects.toThrow(...)`, 20 runs of the file each, load 25 to 40: 1.4.4 red in 7 of 20 (15 tests timed out), 1.4.5 red in 7 of 20 (11 timed out), 1.5.0 red in 0 of 20. The file as it is now: 0 of 10 red on 1.4.4. That meets the ticket's second ending (the latest Bun no longer shows it in 20 runs). A smaller file, one pending `.rejects` beside 30 concurrent tests running git, never went red on any version, so there is still no minimal reproduction to report.
- **`mock.module` staying in place for the next test file: fixed on 1.5.0.** Two scratch files, one mocking a module and the next importing it: the second got the mock on 1.4.4 and 1.4.5 and the real module on 1.5.0. README.md ("Nothing is put in place of a module") and authentication/clerk/testing.ts's header give the old behavior as the reason for the design.
- **A preloaded `beforeEach` with `setDefaultTimeout(0)` killing a running test's children: still there on 1.5.0.** A preload with one empty `beforeEach` and a test holding a shell and a grandchild for 3 s: red in 5 of 5 runs on all three versions, exit 143 and "killed 1 dangling process". So test/slow-tests.ts still has to be built without preloaded hooks. It looks like https://github.com/oven-sh/bun/issues/50348, open on 2026-12-22.
- **`Bun.spawnSync` giving no exit code (.claude/plans/usage-exit-code.md): unknown.** Not tried: it had not repeated in 9,000 children on 1.4.4.

Done when: with the Macs and app-kit's gates on Bun 1.5 or later, the hand-caught failure in test/land.test.ts is back to `.rejects` and the file passes 20 runs, `bun-rejects-loses-exits` is closed with that count, README.md and testing.ts say which Bun versions keep a mocked module, and the slow-tests note says the zero-timeout kill was still there on 1.5.0.
Needs: the Macs on Bun 1.5 or later (the owner's answer in metamax's bun-upgrade thread).
Touches: test/land.test.ts, README.md, authentication/clerk/testing.ts, .claude/plans/backlog.md.

The same work, folded in from bun-rejects-loses-exits when it was dropped (2026-12-24):

> ## bun-rejects-loses-exits · Report to Bun that a pending expect().rejects beside concurrent tests loses other tests' child exits
>
> Written by: app-kit/landing-tests-load
>
> Goal: this is a fault in bun 1.4.4 on macOS, worked around in app-kit and not yet reported upstream. In test/land.test.ts, a `test.concurrent` that awaited `expect(landIn(work)).rejects` on a landing still running, beside the file's other concurrent tests each running git, made bun never see the end of git processes those other tests had started: GIT_TRACE2 showed each such git exiting with code 0 in 2 to 9 ms, while bun's `child.exited` and stdout never resolved, and the tests waited out the 5-second limit. Counts: 17 timeouts in 8 runs of the file with the `.rejects` wait, 0 in as many runs with the same failure caught by hand (`.then(() => undefined, (error) => error.message)`), which is what the file does now (comment beside "a main whose package.json is gone..."). A scratch file with no landing code, 30 `test.concurrent` tests each running `git rev-parse HEAD`, `git status --porcelain` and `git cat-file --batch` fed on stdin together, 15 times over, also hung once (69 failures in one round, none in the rounds after), so `.rejects` makes it common but is not the only trigger. The same file's old code and tests had 9 timeouts in one set of runs that never came back in 30 later runs; the bug may explain them, unproven. No other test file now combines `.rejects`, concurrent tests and child processes. Filing the report publishes, so it waits for the owner's yes to its text.
>
> Done when: a minimal reproduction (a pending `.rejects` in one concurrent test, child processes in others) is written, checked against bun's latest release, and, on the owner's yes, filed on bun's issue tracker with the link added here; or the latest bun no longer shows it in 20 runs and this ticket is closed with that count.
>
> Touches: nothing in the kit unless a bun upgrade lets the hand-caught failure go back to `.rejects`.

## press-holds-still · A press-and-measure browser check and an opens-in-place part for every app
Written by: icarus/psychiatrist-call-5

Goal: an app on app-kit can open something under a press with the page holding still, and can test it, without writing its own.

Why: a page that jumps under the pointer was the most repeated complaint of a user test in the icarus project on 20 December 2026. That project built and landed both pieces on 22 and 23 December 2026 (its pull requests 1138 and 1141), written so they could be lifted: the check imports only the theme's motion.

What to lift, from the icarus repository's main:
- `demo/e2e/press-holds.ts`, `pressHolds(page, control)`: presses a control and fails unless the control stayed where it was, nothing above it changed height or place, the page did not scroll, and what opened or shut eased over the theme's fold length. It measures boxes while stepping the ease by its own clock, since layout-shift entries exist only in Chrome and Edge and leave out what moves within half a second of a press.
- `demo/src/opens-in-place.tsx`, `OpensInPlace` and `holdPlace`: the one part that opens and shuts under a press, and the one way a place is kept. Its traps are written in that repository's `.claude/rules/page-holds-still.md`.

Done when: app-kit exports both, its own example app has a test that uses the check in Chromium and WebKit, and icarus's two copies are replaced by the package's.

## kept-app-builds · The TestFlight and Mac release watchers stop keeping a full build of every app between releases
Written by: metamax/disk-stops-filling

Goal: `app-kit testflight watch` and `app-kit mac watch` each keep a checkout per app, with its last full build, under ~/.local/state/app-kit (testflight/<app>/checkout, mac-release/<app>/checkout). On 2026-12-23 those held 27 GB on this Mac: 19 GB for 16 TestFlight apps and 8 GB for six Mac apps, 1.5 to 2.8 GB for most, nearly all of it Rust and Xcode output (2.1 of 2.4 GB in one app's `mobile` folder, 2.6 of 2.8 GB in another's `src-tauri`). Seven of the TestFlight folders had not changed for more than a week, two of them since 26 November, and one belongs to an app no longer watched. Nothing was found that removes a build between releases or a folder once its app stops being watched. A kept build makes the next one faster, which is worth its space for an app that releases most days and not for one that releases monthly. The logs and records beside the checkouts are small and stay useful. metamax cannot clear these itself: only the watchers know when a build is running.

Done when: a watcher's pass removes the build output of an app that has not built for a set number of days (its logs, record and signing files stay), and the whole folder's checkout once the app is no longer watched, never while a build of it runs; one line in its log says what went and how much; a test holds the days, the running build and the unwatched app; and the next build of a cleared app succeeds from nothing.

## testflight-left-out-folders · An app names folders whose changes do not start a TestFlight upload

Goal: a Tauri app that packs its pages gets a TestFlight build for any changed file on main except documentation, plans and tests (countsAsApp in tauri/watch-main.ts), so a folder the app never bundles still starts one. Caticorn keeps photos of the drawings it is made from in resources/her-drawings, and landing four of them on 2026-12-23 (https://github.com/worktron/caticorn/pull/4) counted as a change to the app, though `bun run build` puts nothing from that folder in dist. More photos will be added, each landing costing a build and a TestFlight update that changes nothing, and each asking the owner for a go because it is a release. A native Xcode app already leaves its test folders out through `excluded`; the written-out `"testflight"` item takes `folder`, `name` and `shared`, and nothing that leaves a folder out. The likely shape is a list beside `shared`, read into the same `excluded`, that refuses a folder main lacks as `shared` does. Metamax's landing check reads which files a watcher may ship, so it needs the same list.

Done when: an app's `"testflight"` item can name folders to leave out; a landing that changes only files in them logs `skipped: no app files changed`, and one that also changes an app file still uploads, both held by tests in test/testflight-watch.test.ts; the README's TestFlight section says how; and CHANGES.md tells apps they may take it.

Written by: the her-drawings thread in caticorn, 2026-12-23.

## run-leftovers-missed · Fault: runCommand sometimes leaves running what an ended program had just started, and the step waits for it
Written by: app-kit/steady-tests

Goal: when a program run through `runCommand` (command-line/run.ts) ends, one SIGKILL goes to its process group, so nothing it left outlives the step or holds its output open. A program the ended one was starting at that very moment is missed by that one signal. It runs on, and because it holds the output, the step ends only when it does; one that never ends would hang the step, or run on unseen if it had let go of the output. Measured 2026-12-23 on macOS with Bun 1.5.0: `runCommand(['sh', '-c', '(sleep 9; :) & echo done'])` took the full 9 seconds in 6 of 60 runs, against about 10 ms in the others, and with `sleep 2` 7 of 60 took 2.15 s. Not measured: how often a real step (an Xcode build, an upload) ends just as it starts something.

What shows it today: test/command-line.test.ts "a program past its time limit is stopped with everything it started, and one that ends takes its leftovers with it" passes either way, since its leftover sleeps 2 seconds, but took 2.33 to 2.42 s in 3 of 14 whole unit runs. The other half of that test, the stop at a time limit, was never slow in 60 runs.

A fix that worked: in the `exit` handler, send SIGKILL to the group again every 10 ms until `process.kill` throws because the group is gone. With it 300 of 300 runs of the 9-second case ended within 20 ms, and test/command-line.test.ts passed. It is a change apps get, so it lands as a patch.

To reproduce: run the command above 60 times in a loop and print each run's time.

Done when: a test in test/command-line.test.ts runs that case enough times to have failed on the old code (its leftover sleeping far longer than the test may take) and passes, and the change lands on app-kit's main.

## pull-counts-late · Fault: a pull past the top counts short when the page is slow to draw, so a long enough pull can open nothing
Written by: app-kit/steady-tests

Goal: `usePullPastTop` (web/pull-past-top.ts) says it counts finger travel from where the page first reaches its top, but it counts from the first touchmove that finds the page there. Travel between the two is lost, and on a page slow to draw that is most of a pull. Measured 2026-12-23 in Playwright's headless Chromium on a busy Mac, one drag from 200 points below the top going 130 points on past it, 300 times: the hook counted 66 to 115 points, 99 at the median, and the four that counted 66 to 69 opened nothing, the pull being 70. With the page held busy for 600 ms as it neared its top it counted 30. Not measured: a real phone, whose frames come every 8 to 16 ms, so it should lose far less. The app's line still says when letting go would act, so the person sees that they must pull further.

What was tried: counting from the finger's place at the last look plus how far the page still had to scroll then. On the 300 recorded drags the lowest count would have been 80, but with the page held busy it gained nothing, since the page's own scroll place is behind the finger by then too. The lowest such sum seen since the page first moved should do better; it must leave out the finger's first points, which the browser takes before it scrolls, or a pull counts too long. Not tried.

It no longer fails the browser tests: web/e2e/pull-past-top.e2e.ts "one drag from below the top that runs on past it opens them" goes on past the top only once the page is there.

Done when: the loss is measured on an iPhone (the Simulator at least); if it is more than a few points there, the hook counts from where the page reached its top, a unit test in test/pull-past-top.test.tsx whose moves come late holds it, and no pull counts more than the finger went past the top; if it is not, the hook's comment says so and this is closed.

## drive-pick-option · web drive picks a choice from a drop-down list
Written by: collider/walk-fourth

`app-kit web drive` (v0.105.0) has no step that picks from a native drop-down (`<select>`). `fill` on it fails with "Element is not an <input>, <textarea> or [contenteditable] element", and clicking the option by role and name times out after 30 s, since a closed list's options are never visible and the menu a computer draws is outside the page. Collider's panel now asks its main question through two such lists, so a made-up owner walking it could not have asked anything. Collider worked around it on 2026-12-24 in its initScript (.claude/personas/file-picker.js): a click on a drop-down lists its choices as buttons, and a click on one sets the value and sends a bubbling change event. Every app with a native drop-down will need the same. drive-choose-file is the same gap for files.

Shape: a step in web/drive.ts beside `fill`, such as { "choose": { "role": "combobox", "name": "Column" }, "value": "Orders" }, on Playwright's selectOption by the choice's label; and, for a persona who should see the choices before picking, the open list in the screen `read` prints and draws. The worker plans whether both are needed.

Done when: a steps file picks a choice from a native drop-down by its label, in web/e2e/drive.e2e.ts, a choice that isn't there fails the step naming the ones that are, the README's step list names it, and collider's stand-in for drop-downs can be deleted.

## testflight-profile-not-seen · Fault: a TestFlight build failed at signing though its profile was installed and valid
Written by: getter/app-kit-v0-105-0

The watcher's upload of Getter's build 433 (getter db04bb7, 2026-12-24 1:17 PM) stopped two minutes in, at Xcode's GatherProvisioningInputs step:

> error: "getter_iOS" requires a provisioning profile with the Associated Domains feature. Select a provisioning profile in the Signing & Capabilities editor.

An hour later the watcher built 434 (f8a038c, a backlog edit later) and uploaded it, signed with the same profile. So nothing had to be fixed by hand, and the new version reached TestFlight about 75 minutes late.

- **How often:** once. It is the only log with this error among the `build-*.log` files under `~/.local/state/app-kit/testflight/` on this Mac on 2026-12-24. The watcher ran the kit's v0.100.0.
- **Ruled out:** the profile. `2d3bd68c-84f7-449a-9fc4-a6ef6f1d399a` ("app-kit com.worktron.getter 2026-11-04T20:10:15") was in Xcode's profile folder, written at the start of that build, valid until 2027-11-03, with `com.apple.developer.associated-domains`. It signed builds 426 and 434.
- **Ruled out:** app-kit v0.105.0 in the app. `tauri/testflight` is the same in v0.104.0 and v0.105.0, and Timescale's build 357, with the same feature, uploaded on 2026-12-23.
- **Cause unknown.** The message is the one Xcode gives when the target names no profile, but the failed log does not show the target's signing settings, and the upload puts the project file back afterwards. The Mac's load average was 73 a minute after the failure; nothing ties that to the error.
- **Reproduce:** not known. Logs: `~/.local/state/app-kit/testflight/getter/build-433.log` and `build-434.log`.

Done when: a TestFlight build that fails at signing prints, in its own log, the signing settings the target held and whether the named profile was in Xcode's folder at that moment, so the next one names its cause; and once the cause is known, it is fixed with a test.

## undo-renamed-kind · Fault: an undo record whose kind the app renamed is never finished, and nothing says so
Written by: app-kit/failures-say-so

An app names each sort of undoable act a kind. The server's clock finishes acts whose time is up, and asks only for the kinds the running build knows (`web/undo/server.ts`, `finishEnded`, `inArray(undoActs.kind, known)`). An app that renames or drops a kind and deploys while acts of the old one are open leaves those records in the table for good: their last step (the real deletion, say) never runs, and no line in the server's log names them.

- **Seen:** by reading the code in the quality audit of 2026-12-24, and again on v0.106.0. Not seen in an app: no count of how often.
- **Ruled out:** an act undone in time is removed whatever its kind, by the delete at the end of the same function.
- **Reproduce:** record an act of a kind, make a second `undo` over the same database without that kind, move the act's end into the past and run `finishEnded`: it answers 0, the row stays, and nothing is printed.

Done when: records past their time of a kind the build does not know are named in the server's log with the kind and how many, once per start rather than at every run, the README says what an app does when it renames a kind, and a test in the undo server's tests fails without it.

## hand-over-sign-out-fails · Fault: the browser page that signs a Mac or iPhone app in does not say when its own sign-out failed
Written by: app-kit/failures-say-so

When a Mac or iPhone app asks for another account than the one its browser holds, the hand-over page (`tauri/sign-in/browser.ts`, `decide`) signs the browser out first, by calling the provider's `signOut` itself. v0.106.1 made a failed or unanswered sign-out say so in the sign-in gate, but this page does not go through the gate's `endSession`, so it has none of that.

- **Seen:** by reading the code on v0.106.1, while building that release. Not tried in a browser, and no count of how often.
- **A sign-out that fails:** Clerk takes the person off the page before it asks its server, and still has them signed in after a reload (`authentication/clerk/e2e/sign-out.e2e.ts` holds that for three ways of failing). The page sets its state to `failed`, but with the person gone the gate can already be going on to Google or Microsoft as if the sign-out had worked.
- **A sign-out with no answer:** the page stays at `signing-out`, with no time limit.
- **Ruled out:** the account menu's sign-out and a session that ends, which both go through the gate and are held by `test/sign-in.test.tsx`.
- **Not known:** whether the sign-in that follows can hand over the account the person asked to leave. Find that out first, since it decides how much this matters.
- **Reproduce:** open `/desktop-sign-in?nonce=abc&account=choose` signed in, with the stand-in provider's `signOutFails` set to `refused`, then to `no-answer`.

Done when: a test of each way of failing shows the page saying that signing out did not work, with a way to try again and no trip to Google or Microsoft until the sign-out is real, and fails without the change.

## swift-release-stop-leaves-app · Fault: stopping a Swift app's release leaves the built app in its checkout
Written by: app-kit/app-kit-test-review

`app-kit mac release` for a Swift app (`swift/mac-release/release.ts`) says its built app is deleted and forgotten by macOS however the release ends. Stopped by a signal, it is not: the signal handler (`onSignal`, line 105) removes its temporary folders and exits, and the apps in `apps` are removed only in the `finally` after it (line 118), which that exit never reaches. The built app stays in the app's build folder, so macOS can open that copy instead of the installed one. The Tauri release does it right: its handler calls `removeAppsNow` once the build is stopped (`tauri/mac-release/release.ts`, `onSignal`).

- **Seen:** on v0.106.1, on 2026-12-24, once: a release of a made-up Swift app, sent SIGTERM while it read the feed, exited 1 with `build/Example.app` still there. No count of how often it happens in use.
- **Ruled out:** a release that ends by itself, worked or failed, removes the app.
- **No test fails today:** `test/swift-mac-release.test.ts` has none that stops a release. The Tauri one is "a release stopped by a signal while publishing removes the folder its files went up from, and the app its build left" in `test/mac-release.test.ts`.

Done when: a Swift release stopped by a signal after its build leaves no built app and no unpacked copy, macOS has forgotten both, and a test that stops one fails without the fix.

## sign-in-page-test-waits · Fault: a sign-in page test times out when the main sign-in tests run just before it
Written by: app-kit/apps-catch-up

Goal: `test/desktop-sign-in-browser.test.tsx` passes whichever file ran before it. Run right after `test/sign-in.test.tsx` in one process, its first test fails at about 5,000 ms: "signed out, the page goes to Google once for the account the window asked for, and Back from Google stays on it", with "a beforeEach/afterEach hook timed out for this test". Only the first test fails; the other 23 pass.

How often: 4 of 4 runs of the two files on v0.106.2 (December 25, 2026), and once each in a run of nine files on v0.106.2's branch and on v0.106.1. The whole suite passes today, because its order puts other files between the two, so a new or renamed test file could make every landing stop on it.

Likely cause, not proven: the afterEach waits for the simulated page to have nothing left to do (`happyDOM.waitUntilComplete()`), and something `test/sign-in.test.tsx` started, such as a timer or a request, is still running when that file ends. Its first wait lasts past the hook's 5 seconds. A test in `test/new-build.test.tsx` did the same with a ten-minute timer and failed all 24 tests, fixed in v0.106.2.

Ruled out: the change in v0.106.2 (v0.106.1 fails the same way), and each of `preload`, `crash-reload`, `new-build`, `desktop-sign-in-window`, `pull-to-refresh`, `fonts` and `sign-in-iphone` run alone before it (all pass).

Reproduce: `bun test test/sign-in.test.tsx test/desktop-sign-in-browser.test.tsx`.

Done when: that command passes, what was left running is stopped by the test that started it rather than by a longer timeout, and a check fails, naming the file, when a test file ends with a timer or request of the page still running.

Touches: test/sign-in.test.tsx, test/desktop-sign-in-browser.test.tsx, test/dom.ts.

## other-origin-unreachable · Fault: another site's failed answer makes a page say the app's own server cannot be reached
Written by: app-kit/ask-before-sign-out

Goal: a failed answer from another origin says nothing about the app's own server. `request` (web/fetch.ts) marks the server unreachable or reachable from every answer, whichever origin it asked: `send` calls `markUnreachable` when any fetch fails, and `request` calls it on any 502, 503 or 504 and `markReachable` on anything else. So a request to another site that fails draws the server-unreachable line and starts the probe, and when the next probe answers (`PROBE_MS`, 5 seconds), every `onReconnect` listener runs and the app loads again what it never missed. The other way round, an answer from another site takes the line down while the app's own server is still out.

Seen: found by reading the code on December 25, 2026, then run on v0.107.0. With the page's own `/api/a` answered 200, `serverReachable()` was true. One `request('https://other.example/x')`, answered 503 in one run and rejected in another, made it false in both. The other direction, a line taken down too early, is read from the code and was not run. No test fails today, since none asks another origin and then reads `serverReachable()`.

How often: only in an app that calls `request` with another site's address. No app on the owner's machine did on December 25, 2026, so nobody meets it yet.

Ruled out: v0.107.0, which keeps the session's token to the page's own origin, did not bring it in. Both marks ignored the origin before it.

Likely fix: make each mark only when the request went to the page's own origin, which `send` already works out as `own`.

Reproduce: in a unit test, put a stand-in `fetch` in place that answers `/api/a` with 200 and `https://other.example/x` with 503, call `request` on each in turn, and read `serverReachable()`.

Done when: tests in test/fetch.test.ts hold that another origin's 503 and failed connection leave `serverReachable()` true, that its 200 leaves it false while the app's own server is out, and that the page's own origin still marks both as it does now.

Touches: web/fetch.ts, test/fetch.test.ts.

## rust-build-folder-outlives-checkout · Fault: a closed checkout's 11 GB Rust build folder stays until another checkout runs the gates

Goal: the Rust build folder of a checkout that is gone does not wait for the next gates run to go. `scripts/rust-build-folder.ts` keeps one folder of about 11 GB per checkout in `~/Library/Caches/app-kit/rust-build`, and sweeps the others only from inside a gates run, so when no app-kit gates run follows, a closed checkout's folder stays for as long as that takes. On 2026-12-26 the owner's Mac was down to 34 GB free, and clearing these folders and the uv cache by hand together gave back about 26 GB; how much of it was folders of closed checkouts was not measured. To reproduce: run the gates in a worktree, close it, and look for its folder a day later with no other gates run. The sweep's own rule (gone once no git checkout is at the recorded path, or after IDLE_DAYS unused) is right; only when it runs is not. Found by metamax's low-disk-frees-space thread, 2026-12-26.
Done when: a closed checkout's build folder goes within a day with no gates run after it, by something that already runs on the Mac rather than a new timer, and a test holds that a folder in use is kept.

## testers-daily-group · Testers other than the owner get one TestFlight build of an app a day, while the owner still gets every build
Written by: app-kit/testflight-fewer-builds

Goal: a person added to an app's TestFlight is not emailed for every landing, and the owner's builds stay as quick as they are now. Start this when an app is about to get a second tester. On 2026-12-26 App Store Connect listed one tester, the owner, on every app, so nobody else gets these emails yet.

Why: Apple emails a tester when a build is given to their group. The TestFlight watcher uploaded 29 builds across all apps on 2026-12-24 and 27 on 2026-12-25, and every app's one internal group gets every build, which is also how the README's TestFlight section says to set a group up. The owner chose on 2026-12-26 not to hold builds back for 4 hours, because they want builds quickly.

Likely shape: a second internal group per app, made with automatic distribution off (`hasAccessToAllBuilds` false), to which the watcher adds the newest processed build once a day, with no new upload. WordPress does this for its nightly testers (https://github.com/wordpress-mobile/WordPress-iOS/blob/4a9153e06d15a307aa272c286c1ff77e0d997e46/docs/testflight-promotion.md).

Known: Apple's documented update request for a group has no `hasAccessToAllBuilds`, so a group that gets every build cannot be changed into this one. `autoNotifyEnabled` is documented for external groups only, and one team's internal testers were still emailed with it off (https://github.com/caoxing9/aries/pull/384).

Not proven: that a tester gets no email for a build their group was not given. Check it with the first real tester before relying on it.

Done when: tests against the stand-in for Apple show the newest build is added to such a group at most once a day and that an app without one behaves as today; the log says which build was given to the group; the README says which group a new tester goes in; and a real tester confirms one email a day at most.

## iphone-phone-not-found · Fault: `iphone run phone` says no iPhone is paired under Xcode 27.3
Written by: yuzu/core

Goal: `app-kit iphone run phone` finds the paired iPhone without being given its id.

What happens: with Xcode 27.3 (27C47) and app-kit 0.107.1, `bun run iphone:phone` ends at once with "no iPhone is paired
with this Mac: plug it in, unlock it and tap Trust", while `xcrun devicectl list devices` shows the iPhone "available
(paired)". Passing the udid works.

Cause: `pairedPhones` in `tauri/iphone-run/index.ts` keeps a device only when `properties.hardware.reality` is `physical`
and `properties.hardware.deviceType` is `iPhone`. In `devicectl list devices --omit-deprecated-fields-in-json` from
Xcode 27.3 those two fields are gone: the same facts are `properties.hardware.fidelity` (`physical`) and
`properties.hardware.productFamily` (`iPhone`). The code is the same on main at 0.108.1.

Done when: a test with an Xcode 27.3 listing finds the iPhone, one with the older field names still does, and an iPad, an
Apple TV and a Simulator are left out.

## clerk-testing-false-retries · Fault: browser tests in WebKit wait about 4 seconds at each signed-in start on Clerk's false retries

Written by: argon-watcher/landing-time

What fails: in an app's browser tests, a page that runs as an iPhone, Safari or the Mac app and opens signed in sits idle for about 4 seconds before it draws. The test log prints `[Clerk Testing] FAPI request failed after 4 attempts: …/v1/client/touch… (SyntaxError: Unexpected token '<', "<!doctype "... is not valid JSON)`. Now and then the page never gets past the name picture and the test fails at sign-in.

Why: the kit's cookie renewal (`authentication/clerk/renew.ts`, WebKit only) is a page navigation to Clerk's `/v1/client/touch`, answered by a redirect. `setupClerkTestingToken` in `@clerk/testing` before 2.3.11 fetches that navigation itself, fails to read the page it leads to as JSON, retries three times with growing waits, then lets the navigation go. Clerk fixed it in 2.3.11 (https://github.com/clerk/javascript/pull/10999): a navigation goes straight through. The kit's shared sign-in (`authentication/clerk/playwright.js`, `testSignedInPerWorker`) calls that helper, and `package.json` asks for `^2.2.51`, which an app with an older lockfile meets with a version that still has the fault.

How often: every signed-in WebKit page start. Argon's landing logs of 2026-12-28 hold 31 and 32 of these lines per browser suite; after argon-watcher moved to 2.3.22 its three proof runs and a 20-repeat run held none. In a sample, its phone tests went from about 8 seconds to about 4.

Who has it: lockfiles in the main checkouts on this Mac on 2026-12-28: app-kit 2.2.51, collider, matter and neighbors 2.2.55, timescale 2.3.4. Not checked: which of those run WebKit pages signed in, and so how much each would save.

What to do: raise the kit's range to `^2.3.11` or later, in its peer and its own development dependency, move the kit's lockfile, and say in the landing's Apps line that an app takes the new `@clerk/testing` with this version and drops any workaround of its own. In argon-watcher the move changed only the library's own packages: the app's `@clerk/backend`, `@clerk/react` and `@clerk/hono` kept their own copies.

Ruled out: Clerk refusing requests (no 429 in any of those runs) and the renewal itself, which works once the helper lets it go.

Reproduce: in an app on the older version, run one signed-in test with an iPhone user agent and `--trace on`, and count `client/touch` in the trace and the log.

Done when: the kit requires `@clerk/testing` 2.3.11 or later, and a signed-in WebKit browser test of the kit logs no `client/touch` failure line.

## android-fixture-lock-behind · Fault: the Android test app's lock file is behind the window plugin, so its check leaves the checkout changed
Written by: app-kit/android-calls

Goal: a fault, not an idea. `test/fixtures/android-app/src-tauri/Cargo.lock` on main lists the window plugin (`tauri-plugin-app-kit-window`) without `wry`, which `tauri/window/plugin/Cargo.toml` names since 4fc19b0 (December 16, 2026). Every run of `bun scripts/android-e2e.ts` therefore writes the lock file again and leaves the checkout changed, and a thread that commits everything commits it by accident. The check still passes, on crates picked by that run rather than pinned ones.

Seen: each time android-calls ran that check on December 28, 2026, on v0.110.0 and after; the lock file was put back by hand each time. Nothing in the gates builds this app, so no gate says so.

Reproduce: `bun scripts/android-e2e.ts` on a clean checkout of main, then `git status --short`.

Done when: that command leaves the checkout clean, and a unit test fails, naming the lock file, when a test app's Cargo.lock lacks a dependency its plugin's Cargo.toml names. `test/fixtures/android-calls-app` has a lock file of the same kind, right today, which the test should hold too.

Touches: test/fixtures/android-app/src-tauri/Cargo.lock, a test beside test/calls-names.test.ts.

## calls-build-without-firebase · play upload says when an app that rings Android phones has no Firebase values
Written by: app-kit/android-calls

Goal: an app never ships an Android build that can ring no phone without its owner hearing of it. The calls plugin reads four public Firebase values from the app's string resources (README, Calls, "Android phones"). A build that lacks them, or has one missing, works in every other way: `ringingDevice()` gives null, one log line on the phone says why, and nobody's phone ever rings. The person who finds out is the one who missed a call.

Shape: `app-kit play upload` reads the app's Cargo.toml for the calls plugin and its `src-tauri/gen/android/app/src/main/res/values/` for the four names, and stops before the build, naming what is missing and the README's section.

Why not by itself in the plugin's build: an app that rings only iPhones may ship an Android build with the plugin in it and no Firebase project, so the upload needs a way for that app to say so.

Done when: an upload of a made-up app with the plugin and without the values stops with those words, one with them goes on, and one that says it does not ring on Android goes on, each held by a test.

Touches: tauri/play/upload.ts, tauri/play/app.ts, README.md.

## windows-refused-installer-no-window · Fault: a Windows app is left running with no window when Windows refuses to start its update's installer
Written by: app-kit/windows-only-apps

Goal: a person who presses Update on Windows, and whose Windows then refuses to run the installer, still has the app's window in front of them, saying the update could not be installed.
What happens: the window disappears and nothing takes its place. The app is still running, so opening it again from the Start menu brings the same window back. Only apps that close as usual on Windows are affected: one that asks to work in the background (`Site::in_background`) has its own handling, which its tests hold.
Cause: Tauri's updater (tauri-plugin-updater 2.14.1, `install_inner` for Windows) runs its `on_before_exit` hook before `ShellExecuteW`. The hook it sets by default calls `cleanup_before_exit`, which hides every window on Windows (tauri 2.12.5, src/app.rs). When `ShellExecuteW` fails, the updater returns the error with the app still running, and `install_update` in tauri/window/plugin/src/updates.rs marks the update as failed without showing the window again.
How often: never seen. Found by reading the code while building the background mode, December 28, 2026. Windows refuses an installer when an antivirus or a policy blocks it, or when a person says no to an administrator prompt.
Ruled out: the background mode, whose hook hides only the icon by the clock and brings it back on that error.
Reproduce: on Windows, with an installed app and a newer release, block the downloaded installer by policy and press Update. No failing test exists yet.
Done when: after a refused installer the main window shows again with the update standing as failed, for an app that did not ask for the background mode, held by a test that runs without Windows.
Touches: tauri/window/plugin/src/updates.rs.

## bun-lock-behind-xyflow · Fault: bun.lock lacks the @xyflow/react peer package.json names, so an install leaves a checkout changed
Written by: app-kit/windows-only-apps

Goal: `bun install` on a clean checkout of main leaves it clean.
What happens: it adds `"@xyflow/react": ">=12.0.0"` to bun.lock's peer dependencies and its name to the optional peers, so the checkout has a change nobody made, which a thread that commits everything commits by accident and a landing that wants a clean checkout stops on.
Cause: 348f28e added the optional peer to package.json without the lock file's two lines, as had happened with @anthropic-ai/sdk (ca461f6).
How often: seen once, on December 28, 2026, on main at a0e0643 (v0.112.0), when an install without --frozen-lockfile ran. An install with --frozen-lockfile passes and changes nothing, which is why no gate says so.
Reproduce: `bun install` on a clean checkout of main, then `git diff bun.lock`.
Done when: that leaves the checkout clean, and a unit test fails, naming the package, when package.json's peers and bun.lock's differ.
Touches: bun.lock, a test in test/.

## android-bars-follow-page · An Android app's strips behind the clock and the navigation bar follow the page's color
Written by: yuzu/core

Goal: in an app on the kit's window plugin, a full-screen page such as a video call keeps the start page's color behind Android's status and navigation bars. `colour_bars` in `tauri/window/plugin/src/android.rs` paints them once, with the start page's background, so Yuzu's call screen, black from edge to edge on an iPhone, has a pale blue band above and below it on Android (seen on the Android 36 emulator with v0.111.0, 2026-12-28), and a phone that turns dark with the app open keeps light bands. Let the strips take the page's own color as it changes, such as from its `theme-color` meta tag, which an app already sets for the browser, with the bars' icons light or dark to match. The first app that wants it is Yuzu.
Done when: `bun scripts/android-e2e.ts` shows the strips and the bars' icons change with a page that changes its `theme-color`, and change back when it does, and the README's Android section says how an app uses it.

## android-ring-notifications-off · Fault: a caller is told an Android phone is ringing when its notifications were turned off with the app closed
Written by: yuzu/core

Goal: with an app's notifications off, `Calls.kt`'s `ring` (tauri/calls/plugin, v0.111.0) drops a ring message with a line in the log and tells the server nothing. The app's page takes the phone off the server's list only the next time it opens, so until then the caller sees "Calling…" for the whole ring and nobody's phone shows anything. Found by a review of Yuzu's Android app, 2026-12-28. Let the phone say so to the call's own ring address, which it already has and which its secret opens, so the server can tell the caller and drop the phone.
Done when: `bun scripts/android-e2e.ts` turns notifications off with the app closed, sends a ring, and sees the phone tell the ring address it cannot show it, and tauri/calls' README and server half say what an app does with that.

## reload-button-offline · Fault: Reload and Update load the browser's error page while the page is offline
Written by: app-kit/pull-to-refresh-keeps-the-screen-offline

Goal: the person's own Reload or Update never swaps a working page for the browser's "no internet" page.

Seen: four places load the page again without asking whether the server answers (origin/main at 419bbf1, v0.112.3): NewBuildLine's button (web/lines.tsx:167), the update line's button (tauri/window/lines.tsx:102 and 151) and the crash screen's Reload (web/ErrorBoundary.tsx:24). With no signal and no service worker, the page gives way to the browser's error page, and an app opened from the home screen has no controls to try again. Found by reading the code on 2026-12-29, not run for these buttons. The same bare `window.location.reload()` was run offline that day for a pull to refresh, in Chromium and WebKit, and failed every time; v0.112.3 fixed the pull alone. It happens on every press with no connection. How often people press it so is unknown.

Ruled out: the sign-in gate's Try again and the pull to refresh, which both ask first (`asksServer` with `SERVER_ANSWER_WAIT_MS`, web/connection.ts).

Fix: ask the server first in the same way, and stay on the page with no answer. It needs a choice by the owner first: what the line or the crash screen says while it asks and when there is no answer, since a deploy under way (502, 503, 504) counts as no answer too. The Mac window's Update that asks the releases first (`updateAsks`) goes another way and is not covered here.

Reproduce: open a built page with a newer deploy found so the line shows, or one that crashed, go offline (Playwright `context.setOffline(true)`) and press Reload: the page navigates to the browser's error page.

Not this ticket: `loadWaitingBuild`, which is `offline-move-load`.

Done when: with the connection off, each of those buttons leaves the page in place and says why, held by a unit test for each and one browser test in web/e2e that fails on the code before it.

## iphone-sideways-margins · Fault: an iPhone app built with Tauri gets the upright margins when the phone is sideways, so its page can run under the notch
Written by: fleet/phone-shell-under-the-notch

Goal: a page in an iPhone app on the kit is told the right safe-area margins whichever way the phone is turned.
Done when: the kit's iPhone set-up writes or asks for the scene declaration below, its README says why, and an iPhone app on the kit that allows landscape shows `env(safe-area-inset-left)` and `-right` of 62 on a sideways iPhone 17 Simulator.

What fails: seen 2026-12-29 in Fleet's iPhone app (app-kit 0.101.0, tao 0.38.0, Xcode 27.3, iPhone 17 Simulator on iOS 27.3). Turned either way, the page's safe-area margins stayed the upright ones, 62 at the top, 34 at the bottom and 0 at the sides, where Safari on the same Simulator gets 0, 20 and 62 at each side. The status bar's clock also stayed on screen.

How often: every time, each turn and each launch, debug build.

Cause: with no `UIApplicationSceneManifest` in its Info.plist, tao makes the app's window before iOS's scene connects and only attaches it after (`register_scene_less_window`), and the window never learns its orientation: UIKit's `_windowInterfaceOrientation` read 0 in Fleet and 3 in a plain UIKit app. tao's https://github.com/tauri-apps/tao/pull/1362 names the same symptom as not fixed there.

The fix that worked in Fleet: in src-tauri/Info.ios.plist, `UIApplicationSceneManifest` with `UIApplicationSupportsMultipleScenes` false. After it both sideways positions got 62 at each side, in a debug and a release build, and links and coming back from the home screen still worked. tao older than 0.36 crashed release builds with it (https://github.com/tauri-apps/tao/issues/1244), so check an app's tao first.

Ruled out: the web page, the status bar being shown, the launch storyboard, the supported orientations and tao's way of making the window with a scene: a plain UIKit app with each of those gets the right margins.

Not checked: any other app. On 2026-12-29 no Info.ios.plist in ~/Workspace had the declaration, among them metamax, getter, icarus, yuzu, caticorn and checkpoint; which of them allow landscape was not looked at one by one.

To reproduce: an XCUITest that sets `XCUIDevice.shared.orientation = .landscapeLeft` turns a windowless Simulator, which `simctl` cannot; read a web element's frame, or a page that prints its safe-area insets.

## swift-mac-key-second-key · Fault: `app-kit mac key` makes a second update key for a Swift app that already has one
Written by: app-kit/mac-releases-stay-safe

What fails: a released Swift app whose built `.app` was renamed gets a new update key from `app-kit mac key`, with the lines to paste into its Info.plist. The release's own check then passes, since the Info.plist and 1Password agree on the new key, and every installed copy refuses all later updates, for good.

Cause, read in the code on 2026-12-29 and not run: `makeSwiftKey` (`swift/mac-release/key.ts`) looks only for a 1Password item named after the built app's current file name (`appName(settings.app)`), then makes a key. It never asks whether the app already names one as `SUPublicEDKey`. The Tauri command had the same gap; its fix reads `plugins.updater.pubkey` from the config (`tauri/mac-release/key.ts`), and `tauri/updates-set-up/index.ts` refuses the same case.

How often: rare. It takes a released Swift app that was renamed, then the key command run by hand. No failure has been reported; a review of the Tauri fix found it.

Why it is not the same small fix: package.json's `swift-release` settings do not say where the source Info.plist is, so the command has no file to read the existing key from. The choices are a built app at the settings' `app` path when one is there, the feed or the latest release its settings name (a published release means a key exists), or a new setting naming the Info.plist.

To reproduce, with stand-ins and never a real key: a folder whose package.json has `swift-release` settings, an Info.plist with an `SUPublicEDKey`, and an `op` that answers "isn't an item"; `makeSwiftKey` goes on to `op item create`.

Done when: the command makes nothing for a Swift app that already has an update key and says to find the key that matches it, held by a test that fails today.

Touches: swift/mac-release/key.ts and its test, README "Updates for a Swift app".

## extension-unit-tests-in-a-hook · Fault: the extension's own tests commit in the repository whose git hook runs them
Written by: app-kit/extension-tools-work-right

Goal: the extension's own tests write only to their scratch folders when a git hook starts them. Git gives a hook GIT_DIR, GIT_INDEX_FILE and the like, which win over the folder a command runs in, and these tests' git helpers pass only the folder. So `init`, `add -A` and `commit` act on the repository whose hook runs them and leave a stray commit there. The places: extension/test/install.test.ts:26, extension/test/layout.test.ts:13, extension/test/listing.test.ts:13, extension/e2e/reload-alarms.ts:357, and `git init` in extension/e2e/toolbar-icon.e2e.ts:74. Tests in test/ with git helpers of their own (apps, owed, land, command) are not checked.

Seen by reading, in the review of the same fault's fix in extension/harness/index.ts on 2026-12-29; not run here. How often: every time a hook runs these tests, and no hook in this repository does today. To reproduce, only ever against a scratch repository: set GIT_DIR and GIT_INDEX_FILE to its .git and index, run `bun test extension/test/listing.test.ts`, and read its log. One shared test helper that runs git without the variables `git rev-parse --local-env-vars` lists, as the harness does, would fix them all.

Done when: each of those files, run with GIT_DIR and GIT_INDEX_FILE naming a scratch repository, leaves that repository's log and index as they were, held by a test.

## offline-audio-webkit-slow-start · Fault: the WebKit offline audio test runs out of its 30 seconds on a busy Mac
Goal: this is a fault. It stopped a landing on 2026-12-29 whose change does not touch the test.

What fails: web/e2e/offline-audio.e2e.ts, webkit, "a page plays its whole graph through the kit and no output device opens, which it does without the kit", in the step "play without the kit until the record sees this test's browser open an output": "Test timeout of 30000ms exceeded", then "browserType.launch: Target page, context or browser has been closed". The process of the test's second WebKit had started, and Playwright was still waiting for it when the 30 seconds ended.

How often: once in the one whole run of scripts/e2e.sh this thread saw on the owner's Mac, at load 148 to 198 with two Playwright workers; the other 225 tests passed. The same suite passed whole on an idle Mac earlier that evening, where this test took 9.6 seconds.

What is known: the test makes a copy of WebKit of its own and starts it twice, once with the kit's audio and once without, inside one 30-second limit. The file's own comment says a copy made for one run takes seconds to make and more to start the first time, on a busy Mac most of a test's 30. The next WebKit test, which makes a copy again after the failure, took 24.3 seconds. Not known: how the 30 seconds split between the copy, the first start and the second. Ruled out: the branch that landed changed no web code and no test under web/e2e.

To reproduce: run `bash scripts/e2e.sh offline-audio.e2e.ts` on the Mac's ordinary busy load, never a load made on purpose on a Mac other sessions use.

Likely fix: make and first start the copy in the file's set-up, outside any test's limit, or make the run with the kit and the run without it two tests. Never a longer limit.

Done when: the test's time is known step by step, the copy is made and first started outside its limit, and ten runs of the file at a load of 150 or more pass.
Touches: web/e2e/offline-audio.e2e.ts.

## unit-tests-past-5s-busy-mac · Fault: unit tests outside land.test.ts run past Bun's 5-second limit on a busy Mac
Goal: this is a fault. Three threads saw it on 2026-12-29 with this Mac at load 170 to 280, and it stops landings that change none of these files. test/land.test.ts has its own fix on the browser-tests-to-workers branch; test-stalls-rest holds the older count.

What fails, each at the 5-second limit:
- test/command.test.ts "an unknown part, a part with no command, a command missing its argument or given one too many prints the usage to stderr and exits 2, loading no part": 4.26 s, then a failure at 5.79 s, in two runs of the file alone at load 219. It starts about 60 processes one after another, one for each wrong usage.
- test/command.test.ts "keep for a Simulator app-kit holds no time for says so and exits 1": 5,006 ms once at load 277.
- test/public.test.ts "a commit on another local branch is neither read nor reported by the history checks": once in a landing's whole suite, once at 5,016 ms in a run of three files.
- test/apps.test.ts "an app is read as it landed on origin…" and test/kit-features-landed.test.ts "every search and file read the entries make is answered as git answers it…": once each in one landing's whole suite; both passed when their files ran apart from it.

Not a fault of any one change: main's own copies fail the same way. Not ruled out: that some of these also do more work than they need. The whole suite passed on an idle Mac the same evening, 2,319 tests in 76 seconds, against 721 and 846 seconds on the busy one. A landing's unit tests go to a free worker Mac once browser-tests-to-workers lands, so these show only when none is free.

To reproduce: run each file alone, named, on the Mac's ordinary busy load, never a load made on purpose on a Mac other sessions use.

Done when: the usage test checks each wrong usage without a process of its own, or is several tests; the others are traced process by process and cut the same way; and each file passes ten runs at a load of 170 or more with the limit unchanged.
Touches: test/command.test.ts, test/public.test.ts, test/apps.test.ts, test/kit-features-landed.test.ts.

## public-pages-past-5s-busy-mac · Fault: the public pages build test runs past Bun's 5-second limit on a busy Mac
Written by: app-kit/browser-tests-to-workers
Goal: this is a fault. It failed once in a landing that changes neither the test nor what it tests.

What fails: test/public-pages.test.ts "a page that renders no words, and a font the build lacks, stop the build", at 5,011 ms against Bun's 5-second limit, once in that landing's whole unit suite on 2026-12-29 at load about 180, as the server-answers-stay-true thread reported. The other nine failures in that run were in test/land.test.ts, since fixed at 87e25fa. The same cause as unit-tests-past-5s-busy-mac, which does not name this test. The whole suite passed on an idle Mac the same evening.

Not known: how many processes or builds the test runs, or how long it takes alone.

To reproduce: `bun test test/public-pages.test.ts` on the Mac's ordinary busy load, never a load made on purpose on a Mac other sessions use.

Done when: the test's time is traced and cut, or its two cases are two tests, and ten runs of the file at a load of 170 or more pass with the limit unchanged.
Touches: test/public-pages.test.ts.

## launch-window-fits-after-it-shows · Fault: The Mac's main window shows at its old size for a moment before it is made to fit the screen
Written by: app-kit/mac-windows-close-and-update-right

Status: found on 2026-12-29 by the review of mac-windows-close-and-update-right, by reading the code; nobody has watched it happen. Not started.

Goal: a Mac app opened on a smaller screen than the one it was last used on shows its window at the size that fits from the first moment, with no jump.

What happens: `show_once_placed` (tauri/window/plugin/src/lib.rs) queues one block on the main dispatch queue that calls `fit::fit_to_screen` and then shows the window. The fit's own size and place are applied by blocks tao queues after that one (tao 0.37.2, src/platform_impl/macos/util/async.rs, `set_content_size_async` and `set_frame_top_left_point_async`), while showing runs at once. So the window comes up at its saved size and place, then moves. It ends up inside the screen either way.

How often: only at a launch whose saved window does not fit its screen, such as after a large monitor is unplugged. No test fails today. Ruled out: a page's popup, and the first show after an update that installed by itself, which show only once the fit is applied, through `fit::fit_then`.

To reproduce: save a window larger than the screen, start the app, and read the window's frame at the moment it is ordered in (tests/updates_by_itself.rs counts shows by giving Tauri's window class a `makeKeyAndOrderFront:` of its own; the same way can record the frame).

Fix: `show_once_placed` shows the window through `fit::fit_then`, as those two do. It is on main once mac-windows-close-and-update-right has landed.

Done when: a test records the frame as the window is first shown at launch and finds it inside the screen, and it fails on today's code.

## windows-second-popup-blank · Fault: on Windows, a popup opened right after another was closed sometimes stays blank

Written by: app-kit/mac-windows-close-and-update-right

Status: found on 2026-12-30 in GitHub's Windows run of the window plugin's tests. Cause unknown. Not started.

Goal: on Windows, a page's popup always loads its page, one opened just after an earlier popup of the same name was closed included.

What happens: tests/opened_window.rs closes the first popup, waits until the app no longer lists it, then has the main page call window.open again with the same name. The plugin logs that it opened `opened-2`, but the window never finishes loading any page, and the test gives up after 30 seconds:

failed: no opened window reported /films?image=4&storage=from-main&opener=%2F&app=answered; opened windows ["opened-2"]
failed: the windows were on ["opened-2 on ", "main on /?app=answered"]

How often: 2 of the last 81 runs of the workflow "Window plugin on Windows", read from GitHub's list of runs on 2026-12-30: https://github.com/worktron/app-kit/actions/runs/51851931387 (v0.107.3, 2026-12-25) and https://github.com/worktron/app-kit/actions/runs/52701033887 (2026-12-30). The three runs of v0.115.1 passed. It has not been seen on the Mac.

Ruled out: making a popup fit its screen (v0.115.1), since the first failure is older and the second run logged no window made to fit. The main page still reached the app both times.

Not proven: a likely place to look is WebView2 still holding the closed window under its name when the page opens the next one, as `opened` in the test reads Tauri's list of windows, which can drop a window before WebView2 has let go of it.

To reproduce: run `cargo test --locked --test opened_window` in tauri/window/plugin on Windows, repeating the close and the second window.open in a loop, with and without a new name.

## windows-popup-negative-place · Fault: on Windows, a popup that asks for a place left of the main screen stops a debug build of the app

Written by: app-kit/mac-windows-close-and-update-right

Status: found on 2026-12-30 in GitHub's Windows run of the window plugin's tests. Not started.

Goal: on Windows, a page's popup asking for a negative `left`, as one on a monitor to the left of the main one does, opens there, or inside a screen when there is none.

What happens: WebView2 hands the negative place over as a huge positive number. The plugin passes it on to `set_position` (`Site::opened_window` in tauri/window/plugin/src/lib.rs), and tao 0.37.2 stops the app with "attempt to add with overflow" (src/platform_impl/windows/window.rs:1309).

How often: the one time a test asked for it: https://github.com/worktron/app-kit/actions/runs/52655270491. The test in tests/opened_window.rs now asks for a place to the right and below instead, so no test fails today.

Not proven: what a release build does. Rust does not check that sum there, so the app should go on, and the popup would then be made to fit inside a screen, though perhaps not the one the page meant.

To reproduce: in tests/opened_window.rs, ask for the large popup with left=-30000 and run it on Windows.

Fix: read the place WebView2 hands over as a signed number before it is given to the window, and have the test ask for a negative one again.

## error-for-log-in-node · A browser test can import server code that logs through the kit's errorForLog
Written by: argon-watcher/app-kit-catch-up

Goal: `app-kit/server/error-for-log` loads in plain Node, so an app that takes it, as v0.112.2 asks, does not lose its browser suite.

Why: Playwright's runner leaves files under node_modules to Node, which refuses TypeScript there, and one refused import stops the whole suite before its first test. The README says so of the Playwright steps, which are plain JavaScript for that reason. `errorForLog` and `failedQuery` go into the server code that catches database errors, which is code a browser test imports to seed its data. On argon-watcher's move to v0.115.0 (2026-12-30) four browser test files reached it and all browser tests stopped with "Stripping types is currently unsupported for files under node_modules"; argon-watcher worked around it in 6191eea. A search of each project's main that day found files under `e2e/` importing `server/` in six projects besides argon-watcher: getter and caticorn, which use the helper already, and lifeform, metamax, neighbors and sightline, which do not yet. Whether any of those reaches the helper was not checked.

How: ship `server/error-for-log` as JavaScript with its types beside it, as `web/playwright.js` and `web/first-paint.js` are. It imports nothing, so nothing else has to move. `age-in-playwright` asks the same of `web/age.ts`, and the two can be done together.

Done when: a test runs plain Node on an import of `app-kit/server/error-for-log` from under a node_modules folder and reads `failedQuery`'s answer; the helper's own tests pass unchanged; an app's typecheck still sees its types; and the CHANGES.md entry says an app that worked around this can stop.
Do not touch: what the helper prints.
Touches: `server/error-for-log/`, `package.json` (exports), `README.md`.

## people-switch-no-return · Fault: an AI tester who moves to their other device finds the app as it was hours before
Written by: collider/ai-testers-setup

What fails: `app-kit people` opens the app on all of a person's devices when their first task comes. When they later do `{ "do": "switch", "device": "phone" }`, that page is told nothing: `perform` in web/people/person.ts only sets `this.device`. A real page picked up again gets `visibilitychange` or `focus`, on which an app reads its data again (the kit's own `onPageReturn`). So the person sees old data the app would have refreshed, and reports it as the app's fault.

Seen on 2026-12-30 on v0.116.0 in collider's shop owner trial: 11 minutes in, the phone's list of graphs lacked the two they had made on the computer, and they handed in "On my phone the list of graphs was out of date". collider's list reads again on `onPageReturn` (client/src/GraphList.tsx:42).

How often: once in one trial with a switch, and every time by the code, for a page that refreshes on coming back.

Ruled out: the app's own refresh, which listens for both events. `back()` in the same file already sends both to the page under a closed one, for the same reason.

To reproduce: a people file with a person on `['computer', 'phone']`; change something on the computer, switch to the phone, and look at a list that refreshes on `onPageReturn`.

Goal: moving to the other device looks to its page like a person picking it up.
Done when: web/e2e/people.e2e.ts switches device after a change made on the first, and the second shows the change with no reload.

## windows-installer-download-breaks-off · Fault: a network drop while the finished Windows installer downloads leaves it out of the release
Written by: app-kit/finished-windows-builds-are-released

Goal: a release includes a Windows installer whose GitHub run finished well, even when the connection drops for a moment while the installer is downloaded or while GitHub is asked how the run stands for the last time.
What happens: `collectWindowsRun` in tauri/mac-release/windows-step.ts runs `gh run download` once. When it fails for the network ("unexpected EOF"), the step ends as GitHub out of reach: a Mac release publishes for the Mac only, and Windows copies stay on the old version until a later release; an app that ships only on Windows publishes nothing and the watcher tries the whole release again in an hour. The same is so when the one question asked after the run's 40 minutes are over (`waitForRun`) meets a drop at that moment.
How often: never seen. Read from the code on December 30, 2026, while fixing the same loss during the wait for the run; that work was held to the wait and the late Mac half, so this was left.
Ruled out: a run that kept no artifact, which gh says in words ("no artifact matches") and which is rightly refused at once.
Reproduce: in test/mac-release.test.ts, the row "the download broke off" holds today's behavior for an app that ships only on Windows. Make the stand-in's download fail once with `exit(1, 'unexpected EOF\n')` and then work: the installer is left out. No failing test exists yet.
Done when: a test whose download fails once for the network and then works releases the installer; one whose download keeps failing still ends as GitHub out of reach (exit 1) after a few tries with a pause between them; one with no artifact is still refused at once.
Do not touch: the 40-minute limit on a run still going, and the checks of the installer's report and signature.

## people-native-drop-down · Fault: an AI tester cannot use a native drop-down list
Written by: practices/ai-people-test-apps, from what icarus/ai-testers-clinic-day reported

What fails: an AI tester played by `app-kit people` on a Mac cannot pick from a native drop-down (`<select>`). The system draws the open list outside the page, so no picture the person gets shows it, and `ArrowDown` opens that unseen list instead of changing the choice. The person sees a control that does nothing, gives up on every task that needs one, and reports the app as broken. Tapping by words also fails on the text a closed drop-down shows ("Choose a patient"). Nothing in web/people handles a drop-down: `select` appears there only in the list of things a tap lands on (web/people/person.ts).

Seen on 2026-12-30 on v0.116.0, Chromium 159 headless, in Icarus's rehearsal of eleven people on its Messages page: two of the eleven, the nurse and the surgery scheduler, gave up on every task that needs a drop-down and reported the app as broken.

How often: every task that needs a native drop-down, for every person, by that rehearsal and by how macOS draws the list. Count from the one rehearsal: 2 of 11 people. An app with no native drop-down never meets it.

Ruled out: the app. The lists work for a person at a real browser.

A fix that worked there, as the Icarus thread reported it: in each person's browser context, an init script adds a style sheet with `select, ::picker(select) { appearance: base-select !important }`. Chrome then draws the list inside the page, the picture shows it, and a tap picks an option. Icarus's people file does this in its own `prepare` for now (`drawListsInPage` in demo/people.ts), which can go once the kit does it. Whether that style changes how an app's own page is laid out enough to mislead a person has not been checked.

To reproduce: a people file for an app whose task needs a choice from a `<select>`; play one person on a Mac and read their acts: no picture shows the choices.

Related: `drive-pick-option` is the same gap in `app-kit web drive`, and Collider carries its own stand-in for it.

Goal: a person played by `app-kit people` sees a drop-down's choices in their picture and picks one by tapping it, with nothing added by the project.
Done when: web/e2e/people.e2e.ts has a person pick a choice from a native drop-down by tapping what the picture shows, a tap by the words a closed drop-down shows opens it, and Icarus's `drawListsInPage` can be deleted.

## people-acts-left-rushes · Fault: an AI tester told how few acts are left rushes through the task
Written by: practices/ai-people-test-apps, from what icarus/ai-testers-clinic-day reported

What fails: after every act `app-kit people` tells the person how many acts they have left on the task: "You would try 7 more things on this task before giving up." (`left` in web/people/person.ts), from a budget of 20 unless the people file gives another (`acts`). On a long task the count works as a deadline. In Icarus's rehearsal of 2026-12-30 (v0.116.0, eleven people) testers said the count made them sign letters unread, which a person at that desk would not do. A run then says a task was finished where a careful person would have read first, and what the reading would have found is never reported.

How often: unknown. Testers said so in one rehearsal of eleven people; how many of the eleven is not known to this thread. By the code, every person on every task is told the count after every act.

Ruled out: nothing yet. The budget itself has a reason: agents finish tasks people fail, so a person who spends it gives up and says where.

To reproduce: a people file with a task that takes a whole visit, such as reading and signing several letters, at the default of 20 acts; read the person's acts and what they say near the end of the count.

Goal: the budget still ends a task that is going nowhere, without making a person hurry one that is going well.
Done when: the worker's plan says which it is, a count the person is not shown until the last few acts, a larger default, or a budget counted from acts that changed nothing, and a test in test/people.test.ts holds what the person is told; the README's line on `acts` says how to size it for a long task.

## show-opened-but-failed · Fault: showLink answers "failed" for a link it did open, when the window cannot be raised
Written by: app-kit/extension-links-and-icons-recover

A fault, not an idea, read in the code and not seen happen. In `show()` in extension/worker/show.js, a link that no tab shows opens with `chrome.tabs.create`, and then `raise(windowId)` brings its window forward inside the same `try`. When Chrome refuses the raise (`windows.get` or `windows.update` rejects, as for a window that closes or changes at that moment), the `catch` answers `{ how: "failed" }` though the tab is already open. A caller that takes "failed" as a sign to open the link another way, as Beeline does by starting Chrome with it, then opens it a second time.

How often: very rare, a gap of milliseconds between the two calls; no count. Not the same as the fault fixed in the extension-links-and-icons-recover thread, where the tab already showing the link could not be brought forward and nothing opened.

To reproduce: in extension/test/show.test.ts, add a window with a tab on another address, have `spyOn(chrome.windows, 'update')` reject once, and call `showLink('https://example.com/inbox')`: it answers "failed" and the stand-in holds a tab on that address.

Done when: a link whose tab opened is answered "new-tab" though its window could not be raised, held by a test that fails on the old code, and the fixture's copy matches.

## shake-to-undo-report · The apps report names an iPhone app that still asks to undo typing on a shake
Written by: app-kit

Goal: An iPhone or iPad app made with Tauri that leaves iOS's shake to undo on is named in the apps report, so its own thread can turn it off. After someone types, a shake puts Apple's "Undo Typing" alert over the page. The window plugin turns it off (`turn_off_shake_to_undo` in `tauri/window/plugin/src/iphone.rs`, since v0.76.4), but an app that does not take the plugin gets nothing and nothing says so: Caticorn shipped with it on until 2026-12-30, when it made the same call itself (https://github.com/worktron/caticorn/pull/149). No shared piece for apps without the plugin and no switch to keep shake to undo are part of this: the call is a few lines, and no app is known to want it on.

Done when: scripts/kit-features.ts has an entry that applies to an app with a Tauri iPhone shell and counts it as having this when the shell takes the window plugin or its Rust calls `setApplicationSupportsShakeToEdit`, and otherwise says it lacks it; test/kit-features-entries.test.ts holds it with made-up apps that take the plugin, make the call themselves, do neither, and have no iPhone shell; the README's line on shake to undo gives the call for an app without the plugin; and a read-only run over the app checkouts lists the ones it finds, each checked by reading the file.

## keyboard-keeps-the-bar · The bar along the top of an iPhone or iPad app stays in place while the keyboard is open, from the kit
Written by: caticorn/top-bar-stays

An idea, not a fault in the kit. When a box is tapped in a Tauri iPhone app, iOS slides the whole web view up to show it, and the bar along the top goes with it. Two apps now each hold their own answer:

- Caticorn, `src/look/keyboard.ts` (https://github.com/worktron/caticorn/pull/154): the page opens the box itself on the press (`preventDefault` and `focus({ preventScroll: true })`), so iOS never slides it. It then sets a CSS variable to the room above the keyboard, moves only the part under the bar, and stops a drag where nothing scrolls.
- Metamax, `client/src/features/phone/fitAboveKeyboard.ts`: an earlier version that puts the page back after iOS has moved it, so the bar jumps for about a third of a second.

What it would build: one function in app-kit/web that an app calls once at start, taken from Caticorn's file, with the names of the CSS variable and of the part that scrolls given by the app, and both apps moved onto it.

What Caticorn learned, filmed on iOS 27.3 Simulators: a tap on a box's words (its label) needs the same handling or the box opens twice and the page slides; an Apple Pencil counts as a finger, a mouse does not; a page zoomed in Safari is left to iOS; the first tap puts the cursor at the end of the words, and holding and dragging still moves it. A browser test has no iOS keyboard, so `e2e/keyboard.e2e.ts` there uses a stand-in, and only a Simulator film proves the bar holds still. Not tried there: a real Pencil, and turning an iPad with the keyboard open.

Goal: any app on the kit keeps its bar in place while someone types, with one copy of the code.
Done when: app-kit/web has the function with its tests, a Simulator film of an app using it shows the bar in place in every frame while the keyboard opens, stays and closes, CHANGES.md says how an app takes it, and Caticorn and Metamax each have a ticket to drop their own copy.

## google-verification-lessons · What Argon learned getting its Google app out of Testing, in the kit's Google guidance
Written by: argon-watcher/mobile-feedback

Goal: the next owned app that reads Gmail or another restricted Google permission does not lose weeks the way Argon did. The owner asked for this on 2026-11-04 ("we'll want app-kit to learn from what we do"). Argon spent eight weeks preparing for Google's full verification to stop a 7-day reconnect, when its Google project was still in Testing. What it learned, with sources in argon-watcher's `.claude/plans/mobile-feedback.md`, "Google verification":

- A refresh token with no end needs the project In production, not verified. In Testing and External, Google ends it after 7 days (https://developers.google.com/identity/protocols/oauth2). Argon's first personal Gmail connect after publishing carried no `refresh_token_expires_in`; every earlier one said 7.0 days. A Google Workspace account of the project's own organization never showed the limit, so test with a gmail.com account.
- Read the status from the console's Audience page, never from memory. Publish app stays greyed out until the Branding page has a home page and a privacy policy link.
- The app's name shows on Google's screens only after Verify branding, then Publish branding, on the Branding page. With no logo set it passed in seconds. Until then the screens name the domain, so a demo video recorded before it is wasted.
- Without full verification, a gmail.com account meets the "hasn't verified this app" page at each connect, and the project may take 100 new users in its life (https://support.google.com/cloud/answer/15549945). Only full verification removes both: the demo video, the scope reasons, and a yearly security assessment when the data reaches a server.
- Log how long each new grant says it lasts, as Argon's `[gmail:callback] grant …` line does. It is what settled this.

Done when: the `google` skill and app-kit's `server/google` guidance say these in the order an app meets them (publish, brand, then verification only when strangers use the app), and app-kit's Google connect logs a new grant's stated lifetime or says none was stated, held by a unit test.

## dashboard-remote-code-gone · Fault: The Store dashboard read and fill fail on the remote code question, which Google's page no longer asks
Written by: getter/getter-extension-job

Goal: on 2026-12-30 the Privacy page of a published Manifest V3 item had no remote code question, so `app-kit extension dashboard read` and `fill` (v0.115.0) printed `failed Privacy: "No, I am not using Remote code" shows nothing (no such box)` and exited 1, though `fill` had saved every other box and read it back. A fill that did its whole job looks failed, and a later real failure would be taken for this one. The field is always wanted (extension/dashboard/fields.ts, the Remote code answer) and a missing control always counts as a difference (extension/dashboard/readback.ts). Not known: whether Google dropped the question for every item or only for some, such as those already published.

Done when: with a page that has no remote code question and a listing that answers No, read and fill say in a note that Google does not ask it there and exit 0; a listing that answers Yes, or any other missing box, still fails. A test with a stand-in page holds each.

## dashboard-dock-icon · Fault: The Store dashboard's hidden Chrome puts a Dock icon on the screen each time it runs
Written by: getter/getter-extension-job

Goal: `app-kit extension dashboard read` and `fill` start the real Google Chrome with `--headless=new` (extension/dashboard/chrome.ts). No window opens, but on 2026-12-30 metamax saw a second Chrome icon appear in the owner's Dock on each of two runs. The kit's `withoutDockIcon` gives Playwright's Chromium a copy marked as a background app; this path uses Google Chrome itself, for the owner's signed-in profile, so it gets no such copy.

Done when: a read and a fill on a signed-in profile put nothing in the Dock, held by the kit's own check for Dock icons, and the profile's Google sign-in still works; or the README says why Google Chrome cannot run without one.

## root-helper-old-time-spike · Fault: a program's processor figure can jump for one reading after a helper that ran as root ends and is cleaned up late
Written by: app-kit/names-figures-and-windows-download
Goal: this is a fault, found on 2026-12-30 while reading coresBetween (app-kit/server/process-usage, window.ts) for names-figures-and-windows-download. It was made to happen with made-up readings, never seen on a live Mac, so how often it happens is unknown. It should be very rare: the helper must run as root, have used a lot of processor time, and be read in the moment between its end and its parent cleaning it up.

What fails: a person's program (a shell, say) has a helper that runs as root, such as `top`. The helper ends, and a reading falls before its parent cleans it up. `ps` then prints it as `<defunct>` with a time of 0:00.00, and macOS refuses readProcessUsage for it, as for any other user's process. In the next window the parent's finished children's time rises by all the helper ever used, and nothing is known to take off. With a helper that had used 600 seconds and readings 3 seconds apart, the parent shows 200 cores for that one reading.

Ruled out: the same helper running as the reader's own user. macOS still gives its real time after it ends, so it is taken off (test/process-usage-window.test.ts "its time is taken off when its parent is charged for it, so no window shows a spike").

To reproduce: three readings given to coresBetween: the parent (uid 501, with usage) and the helper (uid 0, 10:00.00, no usage); the same with the helper's line as `<defunct>`, 0:00.00; then the parent alone, its finishedChildrenCpuSeconds 600 higher. The second window gives the parent 200 finishedChildrenCores.

To decide: two readings do not hold the helper's time, so either the caller hands the time of the last reading that had it on to the next, or the parent's finished children's figure is left out for that one window.

Done when: that reproduction is a test and shows no jump, and the README's "Cores per process between two readings" says what is shown for that window.
Touches: server/process-usage/window.ts, test/process-usage-window.test.ts, README.md.

## window-tests-dock-icon · Fault: the window plugin's Mac tests put a Dock icon on the screen as they start
Written by: app-kit/dictation-and-old-texts-move-on
Goal: this is a fault. On 2026-12-30 metamax reported that the test program `downloads` (tauri/window/plugin/tests/downloads.rs) put a Dock icon on the owner's screen while a landing's gates ran it. The branch landing did not touch the window plugin. The test's own comment says the process is barred from the Dock and nothing reaches the screen.

Cause, read in the code and not reproduced: the test sets `ActivationPolicy::Prohibited` inside Tauri's `.setup(…)`. Tauri runs setup on the event loop's Ready event (tauri src/app.rs, `RuntimeRunEvent::Ready`). tao applies its own policy before that, as the app finishes launching (tao src/platform_impl/macos/app_state.rs, `launched` calls `apply_activation_policy`), and its default is Regular, an app with a Dock icon. So the program is an ordinary Dock app from launch until setup runs, which a busy Mac makes long enough to see.

Same order in seven test files under tests/: downloads.rs, close_in_full_screen.rs, updates_by_itself.rs, open_link.rs, opened_window.rs, find.rs and back_forward.rs. tests/menu.rs sets it before anything is built and does not have the fault.

How often: one report, for `downloads`; the others were not seen, only read.

What it would change: set the policy on the built app before it runs (`let mut app = ….build(context)?; app.set_activation_policy(Prohibited); app.run(…)`), which Tauri hands to tao while the runtime is still held, so the launch itself applies Prohibited. One helper the seven tests share would keep the next test from repeating it.

To check: never on the owner's screen by eye. Have the test read its own activation policy as the app finishes launching and fail on anything but Prohibited; it fails on today's order.

Done when: each of the seven tests is Prohibited from launch, a check holds that, and a run of the plugin's tests puts nothing in the Dock.
Touches: tauri/window/plugin/tests/.

## start-page-old-web-view · Fault: the start page stays blank on an Android phone whose web view is old
Written by: app-kit/health-readings-keep-arriving

What happens: on an Android 9 emulator (Google's plain API 28 image, whose Android System WebView is 66.0.3359.158, from 2018) the fixture app opened with the window plugin's bars drawn, and the page between them stayed blank: no words, no Try again, and it never went on to the site, which answered. The app's log has `Uncaught SyntaxError: Unexpected token .` twice as the page loads. Seen on each of 2 loads of the page (the launch, and again after Android remade the window) in one run, on 2026-12-31.

Read, not proven: tauri/window/start/index.html's script reads `settings?.mayRestart`, and optional chaining needs WebView 80; a script that does not parse runs nothing, so the page's words stay hidden. It also calls `AbortSignal.timeout`, which needs WebView 103: before that the call throws inside answers(), whose catch reads as "the site did not answer", so WebView 80 to 102 would say it cannot reach a site that is up. The second syntax error's script was not traced; the log gives lines 529 and 804, past the end of index.html, so at least some of what fails to parse is a script the shell adds to the page, Tauri's or the kit's.

Ruled out: the bar colouring, which logged its success before the page loaded, and the current Android version, where scripts/android-e2e.ts passes on the same code.

How often: unknown. Google Play updates the web view by itself on most phones, so this needs one that never took an update.

Reproduce: an emulator on `system-images;android-28;default;arm64-v8a` with test/fixtures/android-app installed, then `adb logcat | grep Tauri/Console`.

Done when: the oldest web view the kit takes is decided and written in the README; on it the start page shows its words and goes on to the site, or, when Tauri's own scripts cannot run there, the app says in words that the phone's web view needs an update; and a test holds the start page's script to what that web view can parse.

## error-for-log-drops-cause · Fault: errorForLog leaves out why an error that is not from the database happened
Written by: lifeform/failed-query-in-log

Goal: a server's log line made with `errorForLog` says why a call failed, not only that it did.

What happens, seen on app-kit 0.116.0 and still so on main on 2026-12-31: for an error no database query caused, `errorForLog` returns `error.stack` alone (`server/error-for-log/index.ts`), and a stack does not hold the error's `cause`. `console.error('failed:', error)` printed the cause too. So an app that moves its lines to `errorForLog` loses it. Claude's SDK is the common case: its error says only "Connection error." and the reason (the name was not found, the connection was refused, a certificate was wrong) is in the cause. Lifeform moved 47 lines on 2026-12-31 (f5aafa7), and its log now says "Connection error." and where, with no reason.

How to reproduce: `errorForLog(new Error('Connection error.', { cause: new Error('getaddrinfo ENOTFOUND api.anthropic.com') }))` has "Connection error." and no "ENOTFOUND". It happens every time.

Ruled out: a database error is not affected, since `failedQuery` reads the whole chain and prints the code. `failedQuery(error) ?? error` keeps the cause, but only as a console argument of its own, not inside a text.

How: when no query is in the chain, print each cause after the stack, as `failedQuery` already walks it (at most 10 deep).

Done when: a test finds the cause's words in what `errorForLog` returns for an error with a cause, at two levels deep; the tests that hold a query's values out still pass, one of them for an error whose cause is a failed query; and CHANGES.md tells apps that took `errorForLog` to take this version.

Touches: `server/error-for-log/`, `CHANGES.md`.

## reload-alarms-close-tab · Fault: the hand-run check of an extension's alarms stops before its first reload
Written by: app-kit/tests-never-wait-on-clock

Goal: `extension/e2e/reload-alarms.ts` runs again, so the 200-reload check on the next Chrome (`reload-alarms-next-chrome`) can be done.
What fails: `bun extension/e2e/reload-alarms.ts --browser chromium --reloads 1` exits 1 about a minute in, with no cycle written: `The browser did not answer Target.closeTarget {"targetId":"..."} within 30 seconds`. No cycle had been recorded, and the script's first page is chrome://extensions, which it opens to turn on Developer mode, so that is probably the tab that does not close (`inPage`).
How often: 2 of 2 runs on 2026-12-31, on Chrome 156.0.8078.4 (Playwright's Chromium), Bun 1.5.0 and macOS 27.2. The same Chrome version passed 200 reloads on 2026-11-08, so something other than Chrome's version changed.
Ruled out: v0.117.0's change to the loop that stops the browser. The script as it was before that change fails the same way. The browser is stopped and nothing is left running in both.
Unknown: the cause. Not checked: whether Chrome closes the tab and only the answer is lost, and whether Chrome for Testing does the same.
No landing runs this script. The gate test "after a self-reload, an alarm starts the stopped worker and its job runs" (`extension/e2e/harness.e2e.ts`) is another path, and passes.
Done when: one reload with each browser ends with its report and exit 0, and the cause is written in the commit.
Needs: none.
Touches: `extension/e2e/reload-alarms.ts`.

## microtask-waits-refused · The clock check also refuses a test that waits only on queued microtasks with no count

Goal: no app's test can spin a processor core until killed because its wait loops on `await Promise.resolve()` with no count, so a broken change fails its own test instead of holding landings.

Why: Bun's time limit per test cannot end such a loop (a test with a 300 ms limit was reported only when its 3 s loop ended by itself, Bun 1.5.0, 2026-12-31). One held every metamax landing from a checkout for over two hours on 2026-11-22. Metamax's copy of the check now refuses it; `testing/clock-waits.js` (v0.117.0) judges only a loop that has a time limit, so metamax cannot move to the kit's copy (its ticket `clock-check-from-kit`) until the kit has this.

The work: in `testing/clock-waits.js`, the kind `holds` also covers a loop in test code whose every own await is a queued microtask (`Promise.resolve()` with nothing or a literal, `null`, `undefined`, `0`, `new Promise` around `queueMicrotask`), whether or not it reads a clock, unless a count that outlives the pass ends it. Take it from metamax's `server/lib/clock-waits.ts` (`TURN`, `counted`) with its examples in `server/lib/clock-waits.test.ts`, and ship metamax's `untilTurns()` (`shared/until-turns.ts`), which the message names, beside `next-millisecond`.

Done when: a test shows `while (state.asked < 1) await Promise.resolve()` is refused by file and line with the counted form to use, in lint and as a run starts, and the counted loop passes; the version is released.

Needs: none.
Touches: `testing/clock-waits.js`, `test/clock-waits.test.ts`, `test/fixtures/clock-waits.json`.

## unsaved-input-hidden-textarea · Fault: an empty multi-line MUI field counts as text typed, so the page never reloads or restarts by itself
Written by: matter/mac-app-print-buttons

Fault: `unsavedInput` (web/new-build.ts) reads every `textarea` on the page. MUI's `TextField multiline`, with or without `rows`, draws a second, hidden textarea to measure its height (`<textarea aria-hidden="true" readonly tabindex="-1">`), whose value is the placeholder, or "x", while the real field is empty. So a screen that shows an empty multi-line field, even one inside a closed `Collapse`, counts as holding something typed. `__APP_KIT_MAY_RESTART__()` answers "entered", the Mac app never restarts into its update by itself while that screen is open, and a page with `reloadsItself` on never reloads by itself there. The hidden input of MUI's Select is already left out (`MENU_VALUES`); this one is not.

How often: every time, on every such screen. Seen in matter on v0.119.0 with MUI 9.5.0, in WebKit, on its screens that keep a form with such a field on the page; main has the same lines at v0.119.2.

Ruled out: the real field, which is empty, and the other fields of those forms, which were empty or marked. Marking the form with `data-kept-elsewhere` makes the answer "yes", which is how matter gets round it, only while the form says what it opened with.

To reproduce: render `<TextField multiline minRows={2} value="" />` from @mui/material 9 on a page with `restartsWhileAway: true`, touch nothing, and call `window.__APP_KIT_MAY_RESTART__()`. It answers "entered".

Goal: an empty multi-line MUI field holds nothing, and one with words in it still does.

Done when: a browser test over a real MUI multi-line field, in Chromium and WebKit, answers "yes" while it is empty and "entered" once it holds a word, and the first half fails on the code as it is. An `aria-hidden`, read-only textarea the person cannot reach is left out of `TEXT_FIELDS`.

## product-page-called-purchase-page · Fault: an extension throws away the page of a wallet or an address book, taking its name for a payment page

Goal: an Amazon product can be read whatever it is called. `onTheList` in extension/worker/amazon-never-sent.js tests `/wallet/i`, `/address/i`, `/payment/i`, `/checkout/i` and `/proceed/i` against the whole path, and Amazon writes a product's name in its address. So `landedOutside('https://www.amazon.com/Example-Slim-Leather-Wallet/dp/B000000001')` is true, and the page of any wallet, address book or payment ledger that Amazon redirects to its named address is dropped as if it were checkout. `refusal('GET', …)` refuses the same paths. Every time for such a name; `/Example-Slim-Leather-Case/dp/B000000001` is let through. Seen by running both functions on those four paths, 2027-01-01, with the kit's copy and with Getter's (v0.115.0). In Getter such a product can't be added to a cart or have its price read.

The list must stay as strict everywhere else: a name is only ever the part before `/dp/<id>`, and a path such as `/checkout/dp/B000000001/../../p/place-order` or one with an encoded segment must still be refused once decoded and resolved.

Written by: getter/bug-read-fixes

Done when: a test in extension/test/amazon-never-sent.test.ts reads a product page whose name holds each of those words, and every path refused there today, encoded ones included, is still refused.

## simulators-in-use-missed · Fault: the idle check shuts down a Simulator that a check is using
Written by: together-game/catch-cannonballs

Goal: the idle check never shuts down a Simulator a program is using, however many programs the Mac runs. To learn what is in use, tauri/iphone-simulator/lifetime.ts reads the output of `ps -axww -o pid=,command=` through runCommand, and command-line/run.ts keeps only the last 1,000,000 characters of any output (KEPT_OUTPUT, lines 53, 145 and 146 at v0.119.2). On a Mac with many agent sessions that listing was about 1,280,000 characters, so its start was cut off without a word. A program listed there, such as an app's own xcodebuild, was missed, and its Simulator was shut down after 10 idle minutes.

Seen in together-game on 2026-12-31: three of its full checks stopped partway through the app's tests, each when its Simulator was shut down. They passed once the check's Simulator was held with `app-kit iphone-simulator keep`. It comes and goes with the size of the listing: on 2027-01-01 at 10:51 AM the listing was 542,971 characters, under the limit. Ruled out: the checks' own clean-up, and a crash of the Simulator.

To reproduce: give the idle check's stand-in `ps` a command listing longer than 1,000,000 characters with the program that names the Simulator on its first line; the check finds nobody using it.

Done when: a test holds that the idle check sees a program on the first line of a listing of 2,000,000 characters, a listing that was cut is treated as one that could not be read, so nothing is shut down on it, and the Mac's scheduled idle check, which runs the version pinned under app_kit in fleet's machines.yaml (v0.59.1), is moved to the fixed version.

Touches: command-line/run.ts, tauri/iphone-simulator/lifetime.ts, test/iphone-simulator-lifetime.test.ts; fleet's machines.yaml.

## apple-tv-install-old-fields · `apple-tv install` finds the TV by the field names that replace the deprecated ones
Written by: app-kit/iphone-phone-not-found

Goal: `app-kit apple-tv install` keeps finding the paired Apple TV once Xcode stops listing the deprecated fields. It works today.

Why: `pairedAppleTvs` in `swift/apple-tv/install.ts` picks the TV by `properties.hardware.reality` and `properties.hardware.platform`. Xcode 27.3 (27C47) marks those deprecated: its listing without deprecated fields (`devicectl list devices --omit-deprecated-fields-in-json`) has `fidelity` and `osPlatform` in their place. The installer asks for the listing with the deprecated fields in it, so it still finds the TV, and will say "no Apple TV is paired with this Mac" when an Xcode drops them. On a real 27.3 listing, January 1, 2027: one TV found in the default listing, none in the one without deprecated fields.

What to build: read the new names first and the older ones where a listing has only those, as `pairedPhones` in `tauri/iphone-run/index.ts` does.

Done when: a test with a listing that has only the new names finds the Apple TV, one with the older names still does, and an iPhone, an iPad and a Simulator are left out of both.

## text-size-before-stylesheet · Fault: followTextSize multiplies the browser's 16px when the page starts before its stylesheet has come
Written by: fleet/dashboard-unread-reports

Goal: an app whose root size is in its stylesheet draws at the size it set, whatever order its files arrive in.

What fails: `setRoot` in `web/text-size.ts` reads the root's computed font size once, as `followTextSize()` is called at start, and writes the product inline. When the stylesheet has not come yet that reads the browser's 16px, not the app's own size, and nothing reads it again: the page stays at the wrong size until the phone's Text Size changes. It shows only at a scale other than 1. `textSizeScript` reads it the same way; whether its place at the end of the head can meet this was not looked at.

Seen: 2027-01-01 on the Mac Studio, load average over 100, in fleet's iPhone page (app-kit v0.117.0, root size 15px in `style.css`, a Vite build). Its largest-text-size test went red once in two runs of the file: `expectFits` listed "dt Tailscale", "dt Home network", "dt metamax", "dt Last report" and "button Turn Tailscale on" past the right edge. Then reproduced 1 of 1 in Playwright's WebKit with the stylesheet's request held until the page had drawn: the root stayed at 49.92px (16 x 3.12) where it is 46.8px (15 x 3.12) otherwise. main's `setRoot` is the same today. Not seen on an iPhone, where the files are in the app.

Ruled out: the phone's own reading (the scale was 3.12 both times) and the fonts.

Reproduce: a page with `html { font-size: 15px }` in a linked stylesheet that calls `followTextSize()` in its module script; `largestTextSize(page)`, hold `**/*.css`, go to the page with `waitUntil: 'commit'`, wait for its heading to be attached, let the stylesheet go, and read the root's font size.

Fleet's own way round it is the root size inline on `<html>` in its `index.html`, which the kit then multiplies (branch dashboard-unread-reports).

Done when: a browser test that holds the stylesheet back shows the root at the app's own size times the scale once it has come.

Needs: none.
Touches: web/text-size.ts, its browser test, and the README's section on Text Size if the answer is to say where the root size goes.
