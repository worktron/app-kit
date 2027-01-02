# app-kit

The baseline every app of ours ships with, written once instead of copied from the last app. One package with a folder for each kind of app, and a folder for each thing several kinds share. Practices' rules files say why each piece exists; this package is the code.

| Folder | Import names | What it holds |
| --- | --- | --- |
| `web/` | `app-kit/web`, `.../server`, `.../first-paint`, `.../push/server`, `.../push/vite`, `.../playwright`, `.../playwright-webkit` | Web apps: the web client kit, the MUI theme for each look, its sign-in gate and the provider interface the gate takes, the server's sending of the built page, a Vite plugin for the first frame, notifications for a web app on the Home Screen with their worker and the server's sending, the steps browser tests share, and AI testers who play an app's made-up people (`app-kit people`, its people file typed by `.../people`). |
| `extension/` | `app-kit/extension/...` | Browser extensions: the worker files Chrome loads, the Amazon requests never sent among them, the plain look's stylesheet for their pages, the native host, the test harness. |
| `tauri/` | `app-kit/tauri/sign-in`, `.../sign-in/server`, `app-kit/tauri/iphone-notifications`, `.../iphone-notifications/server`, `app-kit/tauri/iphone-sign-in`, `app-kit/tauri/iphone-dictation`, `app-kit/tauri/iphone-health`, `app-kit/tauri/calls`, `.../calls/server`, `app-kit/tauri/haptics`, `app-kit/tauri/window`, `app-kit/tauri/playwright` | Mac and iPhone apps built with Tauri: a window onto the hosted site, with the plugin the shell builds and the Mac menu bar; desktop sign-in through the browser, with its server routes; iPhone notifications through Apple's push service, with the plugin the shell builds and the server's sending; iPhone sign-in in Apple's sign-in sheet, with its plugin; iPhone dictation with punctuation through Apple's speech recognizer, with its plugin; the sleep in Apple Health, and the heart rate for an app that asks, sent to the app's server, with its plugin; an iPhone that rings with its own call screen for a call on the app's website, with its plugin and the server's push; the iPhone's vibrations, a light tick, an error buzz and a tick once per crossing of a line, over Tauri's own haptics plugin; the `app-kit iphone run` command, which builds the app and starts it on a Simulator or a paired iPhone, with at most two Simulators on the Mac at once, each shut down 10 minutes after its app starts; the `app-kit iphone-simulator quiet` command, which keeps a simulator silent and boots it without its wallpaper and widgets; the `app-kit testflight` commands, which upload an iPhone build after each landing; the `app-kit mac` commands, which publish a Mac release every installed copy updates itself to; the bridge faked for browser tests. |
| `swift/` | the Swift files of `swift/menu-bar`, `swift/mac-app` and `swift/updates`, built by the app | Mac apps built in Swift: the menu bar theme, with its panel, pieces, tokens and bundled font, and a window's pieces and controls in the plain look; and the Mac app package: the log, launch at login, the Dock icon while a window is open, the native messaging host, the build for About, the refresh after wake and a program run with a time limit; and updates from the app's own signed feed, with `app-kit mac release` publishing to a GitHub repository or a folder its server serves; and an Apple TV app's tests on a silent Simulator and its install on the TV, `app-kit apple-tv check` and `apple-tv install`. |
| `command-line/` | `app-kit/command-line` | Command-line tools: the `--version` line with the commit it runs from, help and wrong usage with their exit codes, color on a terminal only, opening the browser with an off switch, the warning when installed from a worktree, a secret read from 1Password, and the runner for outside programs with a time limit. |
| `authentication/` | `app-kit/authentication/clerk`, `.../clerk/server`, `.../clerk/playwright`, `.../clerk/testing`, `.../stand-in`, `.../stand-in/playwright`, `.../agent-keys`, `.../agent-keys/openapi`, `.../agent-keys/testing`, `.../server-sign-in` | Who is calling: Clerk's adapter, with its test steps and a stand-in for its server API, the test stand-in, keys for agents with their API reference and a check of every route, and whether a server requires sign-in. |
| `server/` | `app-kit/server/start`, `app-kit/server/every`, `app-kit/server/error-for-log`, `app-kit/server/process-usage`, `app-kit/server/ask-model`, `app-kit/server/google`, `app-kit/server/google/connect`, `app-kit/server/sealed`, `app-kit/server/postgres`, `app-kit/server/equal-owners`, `app-kit/server/equal-owners/table`, `app-kit/amazon-orders`, `app-kit/amazon-cart`, `app-kit/amazon-search`, `app-kit/amazon-search/picture` | Server-only pieces no kind of app owns, the last name alone being for a page too: the server's start and its clean stop, a job on a clock, an error as the log prints it, one reading of what a Mac process has used and the cores each used between two readings, what a refusal from Google means, connecting a person's Google accounts, a secret encrypted before it is saved, the Postgres database opener on Drizzle, several people who own one account as equals, and reading Amazon's order, cart, search and product pages, the last into the request that adds to a cart. |
| `icons/` | the `app-kit icons render` command | Every icon an app ships, drawn from the drawings it commits: Mac and iPhone icon sets, a Tauri app's icons, the menu bar image, the extension's icons and the web's. |
| `look/` | `app-kit/look` | The two looks' colors and sizes, the only owner of them: the plain look, the system typeface on warm paper with the app's accent, or on the app's own paper with its own highlight, and the console look. Every web theme, extension stylesheet and Swift view takes its values from here. |
| `bin/`, `scripts/`, `test/` | the `app-kit` command | The command, the gates and the landing, and every unit test. |

A piece with a browser half keeps its server half beside it (`tauri/sign-in/server.ts`); a piece that is server only goes in `server/`. No vendor names a top folder.

## Taking it in

An app installs the kit at a release tag, straight from GitHub, which needs no credentials since the repository is public:

```sh
bun add github:worktron/app-kit#v0.123.4
```

`bun.lock` then holds the exact commit and a hash of its download, so a build from the lockfile, such as Railway's `bun install --frozen-lockfile`, installs that commit and nothing newer. The kit ships TypeScript sources, which Vite and Bun compile with the app, except the Playwright steps, which are plain JavaScript; the web part needs React 19 and MUI 9, and `@clerk/react` 6 for the Clerk adapter. A server installs the kit as an app's client does: the package names React and MUI as peers for its web part, and the server pieces import neither. To upgrade, run the same `bun add` at the new tag and commit `package.json` and `bun.lock`; each app upgrades when it chooses.

Each app keeps itself current as it is worked on. `bun scripts/owed.ts <app checkout>`, run from the kit's own checkout so it always reads today's releases, lists what the kit has asked of the app since the oldest version it installs: each release marked `now` or `next round` with the day it came out, and the kit's features the app lacks. It is made for metamax's landing of an app's code to run, holding the landing once such a release has been out more than 14 days, urgent ones included; moving every `package.json` past it, with its `bun.lock` installing that version, answers it, and lacked features are listed but never hold. An urgent release also files one `app-kit-catch-up` ticket in the backlog of each app on this machine behind it (`scripts/urgent-tickets.ts`, which the landing starts by itself).

## web/: the web client kit

`app-kit/web`: React and MUI, with sign-in behind an adapter so the provider can change without the apps changing. `rules/web-apps.md` is its list.

| Piece | Import | What it does |
| --- | --- | --- |
| Fetch wrapper | `request` | Sends the session's token, reads the status before the body, and returns the parsed JSON. A 401 is asked once more with a fresh token; refused again, sign-in comes up over the current address, once, never in a loop. The token goes only to the page's own origin: a request to any other goes without it, with the headers the app gave it, and a 401 from there is an error that leaves the person signed in. A request marked `keepalive`, as one sent while the page is being left, starts at once. A request the app cancels, or whose `AbortSignal.timeout` runs out, fails with its signal's reason and says nothing of the server. See below. |
| Server-unreachable line | `ConnectionLine`, `useServerReachable`, `onReconnect` | No answer, one cut off partway, or a proxy's 502, 503 or 504, shows a line until the server answers again, pinned along the bottom of the window, so nothing on the page moves as it comes and goes (see [The connection line](#the-connection-line)). While down it looks every five seconds, giving each look ten to be answered, and when the browser comes back online or the page back in front. Only a request to the page's own origin shows the line or takes it away: one to another site says nothing of the app's server. A request that fails while the page is being left shows no line, since the browser cancelled it (`pageLeaving`, below). So the app's own server never answers 502, 503 or 504 for a failure past it, such as a call to Google that failed: that is a 500, or the line says the app cannot be reached and every screen loads again. |
| New-deploy line | `NewBuildLine`, `useNewBuild`, `lookForNewBuild` | An open page looks for a newer build when it comes back in front, at most once a minute, or at once on a pull to refresh, and shows a quiet line: in a browser tab "Argon has changed since this page loaded." with Reload, and in an app (the iPhone app, a web app opened from the home screen, the Mac window) "Argon has an update." with Update, which reloads the page too, since people in an app do not think of a page. The sign-in gate draws it, pinned along the bottom of the window (see [The update line](#the-update-line)); an app with no gate places `<NewBuildLine appName="Argon" />` once. It reloads by itself only once hidden, or after ten idle minutes, with nothing entered, unless the app passes `reloadsItself: false` to `useNewBuild`, or `reloadsItself={false}` to `NewBuildLine`, because its view holds something only in memory. The app's navigate loads it at a move to another screen with `loadWaitingBuild`, and `holdNewBuild` holds back every load the kit starts by itself: see [A newer build at a move to another screen](#a-newer-build-at-a-move-to-another-screen). |
| One update line | `UpdateLine`, `useUpdate`, `updateMessage`, `takeUpdate`, `restartsTheApp`, `mayRestart`, from `app-kit/tauri/window` | The one line about updates for an app on the Mac window, in place of `NewBuildLine`: "Argon has an update." with Update for a newer deploy of the site, a release found in the app's releases, a newer build installed over the running app, or any of them at once, Update doing what that needs: a deploy alone goes to the app, which asks its releases first and installs a release they name, and reloads the page only when they name none (a window older than this reloads the page), a release opens `updateLink(scheme)`, which installs it and restarts the app into it, and a newer build installed opens `restartLink(scheme)`, either restart loading the newest page too. While a release installs, "Updating Argon. It restarts once the new version is in place."; if it failed, "Argon could not update." with Try again. An update that restarts the app (a release found, installing or failed, or a newer build installed, which `restartsTheApp(update)` says) is a step waiting on the person, so the line is a band across the page in a faint tint of the theme's primary color, its words at full strength and its button filled; a deploy alone, which comes often, is the quiet line. In a browser tab it is `NewBuildLine`'s Reload line. The Mac app installs a release by itself once the person has been away for five minutes, the screen locked or no window of the app on screen, and restarts into it in the background, the window still closed or shown again where it was, only when `mayRestart()` says nothing would be lost: no `holdNewBuild` hold, no `request` still writing, nothing entered on the page; see [Updates by themselves](#updates-by-themselves). After any restart into a newer version, the quiet line says "Argon updated to 0.1.20." with OK, until OK or the app's next launch. A deploy alone reloads by itself as `useNewBuild` says, unless `reloadsItself={false}`, which also keeps the app from restarting by itself unless `restartsWhileAway` is given too. The sign-in gate draws it, pinned along the bottom of the window, given the app's link scheme in `updateLine` (see [The update line](#the-update-line)); an app with no gate places `<UpdateLine appName="Argon" scheme="com.example.argon" />` once. An app that draws its own lines takes which update with `useUpdate`, its words from `updateMessage(appName, update, inApp)`, its button's act from `takeUpdate(update, scheme)`, and whether to draw it as strongly as the band from `restartsTheApp(update)`. See [A window onto the hosted site](#a-window-onto-the-hosted-site). |
| Reload after a failed screen load | `reloadOnFailedLoad` | A tab open across a deploy asks for screen code that is gone. On Vite's `vite:preloadError` the page asks the server which build it serves and, when that is a newer one, reloads once, with a guard so it never loops. With no newer build, or no answer in three seconds, it does not reload, and the error goes on to whatever asked for the code, which `ErrorBoundary` shows: Safari cancels a page's downloads as it is being left, and a reload then would bring the old page back. |
| Whether the page is being left | `pageLeaving` | True from when the page starts to go to another, or to reload, until that page arrives or this one stays. An app that reads on a timer asks it first. See below. |
| Error boundary | `ErrorBoundary` | A crash shows what failed and a Reload button, or the app's own `fallback`. A built page first asks the server which build it serves, and when that is a newer one, as after a deploy or a rollback that changed what an answer holds, it reloads by itself onto it, once. Give it the app's `placeholder`, which it draws while it asks. See below. |
| Saved copies of screens | `savedCopies`, `useScreenData`, `useSavedCopy`, `useSaveAfterDraw` | A screen seen before paints at once from the copy this browser saved, then from the server. Copies are kept per build and per person, deleted at sign-out, and saved only after they have drawn, so a deploy that changes an answer's shape, or is rolled back, never leaves a copy that crashes every load. See below. |
| Page titles | `nameApp`, `useTitle`, `titleFor` | The app names itself once at start (`nameApp('argon-watcher')`), and each screen calls `useTitle('Inbox')`, which writes "Inbox · argon-watcher" while the screen shows and puts back the title it found when it goes; `useTitle(null)` shows the app's name alone. One call per screen: a layout that calls it too runs after the screen and wins. |
| How long ago | `age`, `useNow`; `age` also from `app-kit/web/age`, with no React | `age(when, now)` writes how long ago something happened in the words every app and the menu bar theme use: "just now" under a minute, "5m ago" under an hour, "3h ago" on the same day, "yesterday" on the day before, "4d ago" under a week, then the date, "Oct 9", with the year when it is another. Days are the reader's calendar days in their time zone, so eleven at night read at one in the morning two days on is "2d ago"; `{ timeZone, locale }` names another reader, as a server writing for one does. A time up to a minute ahead, as a clock a little ahead gives, is "just now", and further ahead the date. The words are the kit's own rather than `Intl.RelativeTimeFormat`'s, which change with the browser and the locale. `useNow()` is the time now for a screen that shows ages: read again once a minute while the page is in view and at once when it comes back, and not at all while it is hidden. |
| Hover intent | `HoverIntent`, `useHoverIntent`, `screenPointOf`, `TRAVEL_PX`, `HOLD_PX`, `LIST_WAIT_MS`, `FOCUS_WAIT_MS` | When the pointer may act without a click, one rule for every surface. A pointer that has not moved does nothing: its first report after a key or the window losing the keyboard only marks where it rests. Once it has travelled 16 pixels from there, `onOver` hears the row under it at once and on every change, so a row lights as the pointer enters it and goes dark as it leaves, and in a menu, where the lit row is the keyboard's selection, that row is the selection; a list scrolled under a still pointer moves what is lit. What it opens or focuses, and selecting a row that opens something, waits for `onHold`, once it holds within 6 pixels for 100ms in a list or 250ms for focus. `useHoverIntent` restarts it on a key anywhere in the window and on the window losing the keyboard, and `onKeyboardLeft` adds the app's own word for that, as a desktop app told by macOS has. The menu bar theme's `PointerIntent` is the same rule in Swift. |
| Not-found page | `NotFound` | What an address the app does not know draws, at that address: "Nothing is at" the address, and a link home (`home`, `/` unless given), with the page title "Not found". Never a redirect home, which makes a stale link look as if it worked. It tells the sign-in gate it has drawn, so it shows under `waitForFirstDraw`. |
| Links for rows and cards | `RowLink`, `NavigateProvider` | A whole row as a real `<a href>`: ⌘-click and middle-click open a new tab, a plain click moves through the app's navigate. |
| Text size | `followTextSize`, `useTextScale`, `chooseTextSize`, `useTextSize`, `TEXT_SIZES`, `TextSizeSetting` | On an iPhone or iPad, the page's root font size follows the Text Size chosen in Settings or Control Center, which a web view otherwise ignores, so every size in rem follows, at once. A size from 85% to 200% chosen on this device replaces it, everywhere, and `TextSizeSetting` is the settings row that chooses it. With no size chosen, anywhere but a phone the scale is 1. See below. |
| Appearance | `AppearanceSetting` | The settings row that keeps an app on the kit's theme light or dark on this device, or with the device's setting, from the first frame of every load. See below. |
| Fields that never zoom | `fieldsNeverZoom`, `FIELD_FONT_SIZE`, `rem` | A text field's size is 16 pixels or the Text Size's size, whichever is larger, so iPhone Safari never zooms into it at a small Text Size and it still grows at a large one. `rem(px)` writes a pixel size as one that follows Text Size. See below. |
| Pull to refresh | `PullToRefresh`, `isInstalledApp`, `isIphoneApp` | In an installed app, the iPhone app or a web app opened from the home screen, a pull down from the top of the page reloads it, or runs the app's own refresh and looks for a newer deploy. Never over typed text or while the server does not answer, and never from a field, a menu, a dialog, a scrolled list or a sideways swipe. See below. |
| Pull past the top | `usePullPastTop`, `pullPastTopTakes`, `PULL_PAST` | A pull down past the top of a page opens what sits closed above it, such as a conversation's earlier messages, on the page's own scroll or a box's. While it would open something, pull to refresh stands aside. See below. |
| Zoom on one thing | `PinchZoom` | A picture, a playing video or anything else with a size of its own zooms by itself, as a photo does in Photos: a pinch, a double tap or double click, and a drag while zoomed, with fingers, a trackpad or a mouse. The page around it never zooms, and a video inside plays on. See below. |
| The first frame | `firstPaint`, from `app-kit/web/first-paint` | A Vite plugin that paints the page in the app's colors, light or dark or the app's own choice, with the phone's bar to match, before any of the app's code loads. See below. |
| The first draw after the fonts | `waitForFonts` | Holds the first draw until the app's faces are in, at most a second and a half, so no text swaps from a fallback face. See below. |
| Sign-in gate | `SignInGate`, `useSignIn`, `useSignOut`, `usePerson`, `useAppDrawn` | One steady placeholder until the provider knows who is signed in and, with `waitForFirstDraw`, until the app has drawn its first data. The app's sign-in screen at whatever address was asked for, so sign-in lands there. Sign-in and sign-out with no page load beyond the provider's own trip to Google, but for Clerk's renewal of its cookie in WebKit (below), one load under the placeholder. Continue as the account last used on this device, or Use a different account, which asks Google for its list, and the same with Microsoft, remembering which of the two the account used (Microsoft beside Google, below). The person's own Sign out forgets the account, so the next sign-in screen offers Google plainly; a session the server ends keeps it, so signing back in is one tap. With `signUp`, an emailed code to an address with no account makes the account once the code is checked; without, the address is told it has none (`noAccountFor`). Given a null provider, it draws the app with no sign-in. Given `iphoneSignIn`, it runs iPhone Google sign-in's steps itself, the wordmark alone from the tap to the app's screen (iPhone sign-in, below). With `open`, it draws the app for people who are not signed in too, before the provider loads for a browser signed out last time, and the app puts its own sign-in screen at its own address (An app open to people who are not signed in, below). |
| Account menu | `AccountMenu` | A quiet button at the right end of the app's bar, the word Account or the person's initial in a circle, with a menu that says who is signed in (the name above the address when the provider knows it), the app's own items (a screen as a real link, or an act) and Sign out, which can ask the app first (`beforeSignOut`). It draws nothing outside the sign-in gate or with no provider. Optional: an app that wants Sign out elsewhere uses `useSignOut` and `usePerson`. See below. |
| Provider interface | `SignInProvider`, `ProviderSession`, `Outcome` | What the gate takes from a sign-in provider. The adapters are in `authentication/`, below. |
| The built page, from the server | `serveBuiltPage`, from `app-kit/web/server` | The app's server sends the folder Vite built: the index page for every address the app draws, asked for again on each load, the files Vite built kept for a year, a 404 for a missing file and a JSON 404 under `/api/`, never the page. See below. |
| Notifications on the Home Screen | `webPushState`, `turnOnWebPush`, `turnOffWebPush`, `startWebPush`; `pushWorker` from `app-kit/web/push/vite`; `sendWebPush` from `app-kit/web/push/server` | Web Push for a web app on a phone's Home Screen, on an iPhone and on Android: whether this phone can have notifications, turning them on from a tap and off, a check-in with the server at every start, the worker that shows each one and opens its page on a tap, and the server's sending, which says which phones are gone. See below. |
| Opens with no network | `useOfflineCopy`, `openedFromCopy`; `offlineCopy` from `app-kit/web/offline/vite` | The app opens from a copy kept on the device when its server does not answer: after one visit, the page, its code, its fonts and Clerk's scripts come from there, the page is marked as a copy, and a newer build is found as soon as the server answers. Shares one worker with the notifications. See below. |

### An app built on it

```tsx
import { ErrorBoundary, SignInGate, reloadOnFailedLoad, configureConnection, followTextSize, nameApp } from 'app-kit/web';
import { signInFromEnvironment } from 'app-kit/authentication/clerk';

reloadOnFailedLoad();
nameApp('argon-watcher');
configureConnection({ probePath: '/api/health' });
followTextSize();
const provider = signInFromEnvironment(import.meta.env);

createRoot(root).render(
  <ErrorBoundary placeholder={<Wordmark />}>
    <SignInGate provider={provider} placeholder={<Wordmark />} signedOut={<SignInScreen />} updateLine={{ scheme: 'com.example.argon' }} waitForFirstDraw>
      <App />
    </SignInGate>
  </ErrorBoundary>,
);
```

`signInFromEnvironment` picks who signs in from the build's settings: the stand-in under `VITE_SIGN_IN=stand-in`, for browser tests; Clerk with `VITE_CLERK_PUBLISHABLE_KEY`; and nobody with neither, for a server that runs open on this machine (see Sign-in when hosted, below), where the gate draws the app straight away. A hosted build that lost its key is not left open by this: its server refuses to start without its own keys. Pass `clerkSignIn({ publishableKey })` instead to pick Clerk outright.

Two things end a Clerk sign-in, and an app needs both set right: the production instance's own session limit, a fixed 7 days unless it is changed (see "How long a sign-in lasts" under authentication/), and, in WebKit, the cookie that holds it, which the kit renews.

In WebKit (Safari, the Mac and iPhone app windows, and every browser on an iPhone), the cookie would end a week after each sign-in, whatever the instance's limit: Clerk's address for an app (clerk.<the app's domain>) is a DNS alias for Clerk's servers, and WebKit caps at 7 days any cookie such an alias sets in reply to a script's request, as Clerk sets the cookie that names the signed-in browser. A page load through Clerk's renewal address sets it in reply to a page load, which WebKit does not cap, so the Clerk adapter takes one: as a page opens signed in with no renewal for its session yet, or one over six days old, or when Clerk says its cookie runs out within a day of the last; and in the Mac or iPhone window right after a sign-in it took by ticket, once the window has told the app's server the sign-in was taken. Until that is done the gate keeps up what stands, even once the app has drawn behind it, so the app never shows before the renewal's load: in the iPhone's window and the Mac's alike, the wordmark alone, the one picture that stands from the tap to the app. The page the renewal loads draws the same wordmark, where the signed-out page draws it, not the picture for a browser signed in last time: from the hand-back until the app draws, the gate keeps `app-kit.heldForSignIn` in the tab's session storage, which `firstPaint`'s script and the gate read. The gate holds its placeholder from the first render with the session until the page has gone, so nothing of the app draws or sends a request, and the page comes back to the same address: Clerk is sent it without its fragment, which this tab's session storage keeps and puts back on return, since Clerk's development instance returns a `#` in the path, and with a mark in its query that only Clerk's return carries, which comes off as the kit loads, before an app's screen code reads the address. A browser that refuses local or session storage never renews, since nothing would say the renewal was done. It never renews mid-use, so a sign-in in the page, by emailed code or Google's return, renews at the next open; never on desktop sign-in's browser page, nor on Google's return to it, in the iPhone's sheet or a browser tab; never while there is no connection to Clerk, where the page load would leave the app for the browser's error page: the next open with one renews; and a renewal that does not come back, as when the person goes Back from Clerk, holds off the next for an hour. Each renewal and each return writes a console line (`[app-kit sign-in] renewing Clerk's cookie with a page load ...: the first for this session`, `back from renewing Clerk's cookie`). It needs macOS or iOS 27.2 or later, where WebKit no longer caps a page load's own cookie on an aliased address. A provider tells the gate through its session's `renewing` and `renewAfterSignIn()`; the stand-in says false to both unless given `renewsAfterSignIn: true`, when after a sign-in by ticket it sets `renewing` and leaves once by `leaveForRenewal` (a reload unless a test says), as Clerk's renewal does, for a browser test of a Mac or iPhone window.

The app draws its own sign-in screen with `useSignIn()`: `lastAccount` for Continue as that account (null after the person signs out), `google('remembered')`, `google('choose')` and `google({ account })` for an account chosen in another window, `sendEmailCode` and `checkEmailCode`, and `notice` for what to say above the buttons. Both emailed-code steps answer `{ ok: true }` or `{ ok: false, message }` rather than throwing when Clerk fails outright, as with no connection: the message is then `SIGN_IN_UNREACHABLE`, "Sign-in could not be reached. Check your connection and try again.", and Clerk's reason is in the console. An app's test of its own screen sees it with `standInSignIn({ emailCodeFails: 'send' })` or `'check'`. Its server answers `/sso-callback` (or the gate's `callbackPath`) with the app, whatever its query, since Google returns there, with the address the person was at in its `return_to` field (path and query, never the part after `#`). The tab that started the trip goes back to its own record of that address, fragment included; a tab that kept none, as when Chrome moves Google's return into another profile, goes to the one the return carries, and only ever to a path on the app's own site. Such a tab cannot finish the sign-in: the provider keeps it in the profile that started it (Clerk in that browser's client), so the tab lands there signed out, with `notice` saying Google did not finish. The stand-in refuses the same way, so a browser test of that case sees it. The gate logs each step to the console with `[app-kit sign-in]`, and the Clerk adapter Clerk's own reason when it refuses to start Google, with `[app-kit clerk] Google did not start:`, its error code, HTTP status and words, since the person is told only to try again. With `waitForFirstDraw`, the app is rendered from the start, so its requests go out, but none of it shows until it calls `useAppDrawn()`'s function, so the whole screen appears at once. Every screen calls it once its first data is in or has failed to come, and a screen with nothing to load calls it at once: a screen that never calls it stays hidden. Every request goes through `request`.

`web/e2e/fixture` is a whole one, which the kit's own browser test runs.

#### The update line

The gate draws the one line about updates itself, on every screen, its sign-in screen and placeholder included: "Argon has an update." with Update, or in a browser tab "Argon has changed since this page loaded." with Reload, as the rows above say, with the name the app gave `nameApp` (a console error says when it gave none, and the line uses the page's title). It is pinned along the bottom edge of the window, over the page, above the app's bars, clear of the iPhone's home bar and never on paper, so it is in view at any scroll; while it shows, the page gets room below its last row the height of the line, added to the body's own bottom padding, so nothing is out of reach under it and nothing moves as it appears. `updateLine` is required, so an app says how it wants it:

- `updateLine={{ scheme: 'com.example.argon' }}`: the gate draws it, and on the Mac window a release's Update opens the updater through the app's link scheme. An app with no Mac app gives `scheme: null`; on the Mac window that leaves a release with no button, and the console names the setting. `reloadsItself: false` is `useNewBuild`'s option of that name, and `restartsWhileAway`, the same unless given, says whether the app may restart by itself into a release while the person is away (see [Updates by themselves](#updates-by-themselves)).
- `updateLine="own"`: the app draws its own, from `useUpdate` or `useNewBuild`, and the gate draws none.

Inside a gate, a `<UpdateLine>` or `<NewBuildLine>` the app still places draws nothing, so the two never show together; outside any gate, as in an app with no sign-in, the placed one draws, pinned the same way. A page exactly the window's height with a box scrolling inside, rather than a page that scrolls as a whole, sets that height to `calc(100dvh - var(--app-kit-update-line, 0px))` (`UPDATE_LINE_HEIGHT` names the variable), so the box ends above the line and the window itself never scrolls.

#### The connection line

An app places `<ConnectionLine />` once, anywhere that is drawn on every screen. While the server cannot be reached it is drawn along the bottom edge of the window, over the page, the same way as the update line, so nothing on the page moves as it comes or goes and a tap lands on what it was meant for. While the update line shows too, the connection line sits right above it, and the update line's button stays where it was.

A page that scrolls as a whole gets room below its last row the height of the line, added to the body's own bottom padding, and keeps it after the line goes, since taking it away would move a page scrolled to its end. A page exactly the window's height gets none by itself, or the window would scroll, and makes the room from `--app-kit-connection-line` (`CONNECTION_LINE_HEIGHT` names the variable, which is unset until the line first shows):

- With a box scrolling inside, the box adds it to its own bottom padding: `padding-bottom: calc(24px + var(--app-kit-connection-line, 0px))`.
- A screen stretched to the window's height (`min-height: 100dvh`) has it below: `margin-bottom: var(--app-kit-connection-line, 0px)`. Without it, a last row along the window's bottom edge is under the line while the server is away.

The line covers a bar of the app's own along the bottom of the window, such as a message box, while it shows: an app with one leaves `ConnectionLine` out there and draws the words itself above the bar, from `useServerReachable` and `unreachableMessage`.

#### When sign-in cannot load, or a sign-out does not work

The gate says so itself, in the update line's place and as the same band, over the placeholder, which stays as it was. The app does nothing for either. The update line gives way while it shows, one the app draws from `useUpdate` or `useNewBuild` too, and is back once it is gone.

- **Sign-in could not load.** The provider has not loaded after `PROVIDER_LOAD_WAIT_MS` (20 seconds), as with no connection or its script blocked: "Sign-in could not load. Check your connection and try again." with Try again. If it loads after all, the line goes and the page carries on. An open gate that has already drawn the app says it to a sign-in the person presses, as below, and draws no line.
- **A sign-out did not work.** The person's own, or one the gate makes because the server ended the session: the provider refused it, could not be reached or gave no answer in the same 20 seconds: "Signing out did not work. You may still be signed in." with Back to the app and Try again. The sign-in screen shows only once the provider says the person is signed out, so it never stands in front of a session that is still there; until then the placeholder does. The account stays remembered for Continue as. A sign-out whose answer comes late still ends on the sign-in screen. The browser page that hands a sign-in to an app makes its own sign-out before it goes to Google, and this does not cover it.

Try again for a sign-in, and Back to the app, load the page again, and ask the server first (`configureConnection`'s `probePath`): with no answer the line stays, rather than giving way to the browser's own page saying there is no connection. An app's test sees either with the stand-in: `standInSignIn({ loaded: false })`, and `standInSignIn({ signOutFails: 'refused' })` or `'no-answer'`.

#### Microsoft beside Google

`useSignIn()` has `microsoft('remembered')`, `microsoft('choose')` and `microsoft({ account })` beside Google's, for work, school and personal Microsoft accounts alike, and `lastAccountWith`, `'google'` or `'microsoft'`, the provider `lastAccount` signed in with, so Continue as goes back to it: `signIn[signIn.lastAccountWith]('remembered')`. An account remembered before the kit knew Microsoft, or signed in with an emailed code, reads as Google's. Microsoft comes back to the same `/sso-callback`, and the gate says `MICROSOFT_UNFINISHED` when its return did not finish. When either provider's return is refused because the person has no account and the app makes none, `notice` says so instead, as trying again cannot work: "There is no account for ana@example.com." when the sign-in provider names the address, else "There is no account here for that Google account." (or Microsoft). An app's test sees it with `standInSignIn({ noAccount: { email: 'ana@example.com' } })`, or `{ email: null }`. Microsoft fills a named account in on its own page (`login_hint`), so Continue as may still show that page where Google would go straight through; Use a different account asks for its list (`prompt=select_account`), which Clerk passes on as it does for Google. Microsoft recommends the system browser or Apple's sheet over an app's own web view too, so the Mac app's hand-off to the browser and the iPhone's sheet take it as they take Google (Desktop sign-in, iPhone sign-in, below). Setting it up in Clerk: Sign-in when hosted, below.

#### An app open to people who are not signed in

An app anyone with its link may use, with sign-in optional, passes `open`: signed out, the gate draws the app itself, with `usePerson()` null and `useSignOut()` null, and the app puts its own Sign in where it likes (at the end of its bar, a section of its home page) and its sign-in screen at its own address, with `useSignIn()`, which works anywhere inside an open gate. `continueSignedOut` is null there.

```tsx
<SignInGate provider={provider} placeholder={<Wordmark />} signedOut={<SignInScreen />} updateLine={{ scheme: null }} waitForFirstDraw open>
  <App />
</SignInGate>
```

- **Before the provider loads.** A browser that was not signed in last time draws the app at once, without waiting for Clerk's script, and its requests through `request` go without a token until Clerk has loaded, since Clerk's own token waits for its script, which may never come. A browser that was signed in last time holds `whileReturning` until Clerk knows, as a closed gate does, so a signed-in person never sees the signed-out app first. The return from Google, and the page Apple's sheet opens, hold the placeholder too, since the gate has a step to run there. A sign-in pressed before Clerk has loaded waits for it, up to `PROVIDER_LOAD_WAIT_MS` (20 seconds), then answers `SIGN_IN_NOT_LOADED`.
- **Its sign-in page.** At its own address, say `/sign-in?back=/visits/3`, opened from the Sign in the person pressed. Once `usePerson()` is someone, however they signed in (Google's trip comes back to the sign-in page itself, the Mac app's browser and the iPhone sheet sign the window in where it is, and an emailed code signs in on the page), it moves on to its own `back`, only ever a path on its own site. Signed out on `/desktop-sign-in`, the page the Mac app's browser and the iPhone sheet open, the app's route there draws the same sign-in screen; the iPhone sheet's own trip to Google runs in the gate, as in a closed one.
- **A change of person.** The app starts again at the same address whenever the person changes (a sign-in, a sign-out, a session ending), so nothing one person had on screen shows signed out or to the next person; signing out shows the placeholder for the moment it takes. Opening and closing the iPhone sheet keeps the app as it was, under the sheet's line. With `waitForFirstDraw`, each new start holds the placeholder until the app calls `useAppDrawn()`'s function again.
- **A session the server ends.** A refused request for a signed-in person signs them out and draws `signedOut` over the address, with `notice` saying the session ended and `continueSignedOut` to put the app back signed out. A refused request with nobody signed in changes nothing: the app's server answers what a signed-out person may see.
- **In tests.** The gate marks `<html>` `data-sign-in-gate="app-signed-out"` for the app drawn with nobody signed in, and `expectQuietSignIn` fails on it between the tap and the app.

#### A home page at the root

Signed out, an app's root is its home page: what the app is and does, with its sign-in on the same page, never a separate about page beside a root that only asks someone to sign in. The signed-out screen picks it by address, reading the address each time it draws, so a sign-out at the root shows the home page too:

```tsx
import { isTauriApp } from 'app-kit/web';

function SignedOut() {
  return window.location.pathname === '/' && !isTauriApp() ? <SignInScreen home /> : <SignInScreen />;
}

<SignInGate provider={provider} placeholder={<Wordmark />} signedOut={<SignedOut />} updateLine={{ scheme: null }}>
```

Everywhere else (a link someone was sent to another screen, the Mac or iPhone app) it is the sign-in screen alone, and sign-in lands back at that address. The gate draws the signed-out screen inside its sign-in context, so the home page calls `useSignIn()` as the sign-in screen does, and signing in from it draws the app at the root with no page load. Keep the sign-in screen's email and code fields on the home page: an app's browser tests that sign in at the root find them there.

A Google consent screen names the root as the app's home page, and Google reads it before it lets the consent screen into production: the app's name exactly as the consent screen shows it, what the app does, which Google data it reads and why, and a link to the same privacy policy the consent screen names. A page that is only a sign-in form fails. The home page is drawn in the browser, so `index.html` carries the name in its `<title>` and the one-line purpose in `<meta name="description">`, for a checker that reads the served page without running it. Google asks for verification again whenever the home page link changes, and refuses one that redirects: an app whose consent screen still names an older page, such as `/about`, keeps that page as it is until the consent screen names the root and verification has passed.

Sign out goes in the account menu rather than on a screen of its own:

```tsx
<header>
  <Wordmark />
  <AccountMenu button="initial" items={[{ label: 'Settings', href: '/settings' }, { label: 'Switch profile', onSelect: switchProfile }]} />
</header>
```

What an app can choose:

- `items`: its own entries, between who is signed in and Sign out, in the order given. `{ label, href }` is one of its screens, a real link through the app's `NavigateProvider`, as `RowLink` is, so ⌘-click opens it in a new tab; `{ label, onSelect }` is an act, such as switching profile or showing diagnostics. With none, the menu holds who is signed in and Sign out.
- `button`: `'word'` (the default) draws Account; `'initial'` draws the first letter of the person's name, or of the address with no name, in a hairline circle. Either way the button's name for a screen reader is Account.
- `showName`: the person's name goes above the address when the provider knows it (Clerk's full name; `usePerson().name`). `showName={false}` leaves it out.
- `beforeSignOut`: asked when Sign out is pressed, before the session ends, for an app with something to finish first, such as sending what is still waiting. It returns true or false, or a promise of either: true signs out, false leaves the person signed in with nothing changed. Without it, Sign out signs out at once.

```tsx
<AccountMenu
  beforeSignOut={async () => {
    try {
      await sendWhatWaits();
      return true;
    } catch {
      return askWhetherToLeave(); // the app's own question, answering true or false
    }
  }}
/>
```

The menu closes at the press and shows nothing while it waits, however long that is, so the app says what it is doing and answers every time. Pressing Sign out again before the answer does not ask twice. A function that throws or rejects is logged in the console and the person is signed out, since they asked to be and one that failed every time would leave them no way out: an app that wants them kept in when something fails catches it and answers false, as above. When the session ends some other way before the answer, the answer does nothing.

Sign out is last, under a line, in the menu's plain text color. In a Tauri window, Sign Out is in the Mac menu bar too (`useWindowMenu`, below), and the account menu still says who is signed in. That Sign Out runs the function the app gives `useWindowMenu`, never the account menu's `beforeSignOut`, so an app that asks first asks in both.

#### The sign-in record

Every sign-in leaves a record in the app's server log, one line for each screen it showed and each thing it did, so a sign-in that felt wrong can be read back afterwards: which screens came, in what order, how long each stayed. The gate records what it shows (its `data-sign-in-gate` value), and what it does: leaving for Google or Microsoft, an emailed code, a return that did not finish, signed in, signed out, a sign-in that could not load, a sign-out that did not work, and the provider's cookie renewal. Desktop sign-in's window and its browser page record their steps too, and so does the iPhone's sheet. A Google sign-in of the Mac app reads like this, the window and the browser tab under one id:

```
[sign-in] 578d1ab5843b 10:01:39.566 Mac window #1: shows the app's sign-in screen
[sign-in] 578d1ab5843b 10:01:39.733 Mac window #2: opened the browser to sign in
[sign-in] 578d1ab5843b 10:01:39.833 browser tab signing the app in #1: shows the wordmark
[sign-in] 578d1ab5843b 10:01:39.835 browser tab signing the app in #2: leaves for Google
[sign-in] 578d1ab5843b 10:01:39.857 browser tab signing the app in #3: waits for the click to hand the sign-in to the app
[sign-in] 578d1ab5843b 10:01:40.003 Mac window #4: got the sign-in back from the browser
[sign-in] 578d1ab5843b 10:01:40.053 Mac window #2: shows the app, signed in
```

The time is the page's own clock in its own time zone, and `#4` the page's count of its steps, which starts again at each page load, so a page's lines read in order even when they reach the server out of order. The server prints lines as they arrive, so the window's and the browser tab's interleave in arrival order; sorted by time they read as one, since both run on the same machine. A page sends nothing until a sign-in is under way (a sign-in pressed, the browser page a window opened, a sign-in handed back to a window, or a sign-out, pressed or ended by the server), then sends what it showed before too, so a page that loads signed in, or a visitor who never presses sign in, leaves no lines. The id lasts across the tab's page loads, Google's return and the renewal's included, and ends once the gate shows the app, signed in, so a sign-out's record runs on through the sign-in after it; the window and its browser tab work it out from the fingerprint in the browser page's address, hashed again, so the log never holds the fingerprint. Nothing else a page sends reaches the log: the server takes only the kit's own names for steps, screens and lines, numbers and the id, so no code, token, address or name is ever written there.

An app records its own screens in a sign-in, such as its own line saying to finish in the browser, with `recordSignInScreen('finish-in-browser')` from `app-kit/web`: lowercase words joined by dashes, at most 40 characters, written in the log as `shows the app's own screen finish-in-browser`. Any other name is dropped with a warning in the console.

`appServer` answers the record at `POST SIGN_IN_RECORD_PATH` (`/api/sign-in-record`), before the app's own sign-in check, as the health route is, since the pages sending are signed out: a server test that walks the routes lists it with the open paths (Server tests, below). The pages send with `navigator.sendBeacon`, which outlives a page leaving for Google; a send that fails is dropped and nothing waits on one. The server takes at most 20 steps a request and 4 KB, prints at most 100 steps of one sign-in and 300 a minute in all, and says once when it drops past either. An app's test server that many browser tests sign in through at once gives `appServer` a cap of its own for the minute, `signInRecordLinesPerMinute`, as the kit's fixture does, so one test's record never runs into another's.

### Password managers

The sign-in screen's two fields carry the markers a password manager, Safari and the phone fill by: the email field `type="email"` with `autocomplete="username"`, and the code field `autocomplete="one-time-code"` with `inputMode="numeric"`. `username` says the field is the account the sign-in is for, where `email` would mean any contact address; Apple ([Password AutoFill on an HTML input](https://developer.apple.com/documentation/security/enabling-password-autofill-on-an-html-input-element)), Chromium ([form styles Chromium understands](https://www.chromium.org/developers/design-documents/form-styles-that-chromium-understands/)) and [web.dev](https://web.dev/articles/sign-in-form-best-practices) each give `type="email"` with `autocomplete="username"` for it. With MUI:

```tsx
<TextField label="Email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
<TextField label="Code" slotProps={{ htmlInput: { autoComplete: 'one-time-code', inputMode: 'numeric' } }} value={code} onChange={(e) => setCode(e.target.value)} />
```

`signInByCode` (Browser tests, below) fails until both are set, naming the marker. An app whose tests sign in through a step of their own checks the two markers there.

The markers make filling right on a later visit. They bring up no save: 1Password offers to save a login only from a form with a password, so an emailed code never asks, and its save comes after Continue with Google, or from the person's own Save in its menu. (1Password's extension 8.12.44, read 2026-11-07, has a feature for emailed-code sign-ins, switched off.)

What 1Password names the saved login is not the app's to choose. It works from the address alone: the main domain, looked up in a list of site names 1Password ships inside its extension (about 46,600 of them, keyed by main domains such as `google.com`, never by a subdomain), and otherwise the main domain's own name. Every app under worktron.com is saved as "Worktron". The page's `<title>`, its manifest, Open Graph tags and a passkey's name for itself all leave it unchanged, and putting the domain on the Public Suffix List would not either, since that list's private part is not used for names. The Save in 1Password button ([1Password's guide](https://www.1password.dev/web/add-1password-button-website)) takes a title, but it saves the field values the page holds, and an app on the kit holds no password, so it is not used.

The one way to the app's own name is a domain of its own: Getter at getter.app would be saved as "Getter". What a move costs:

- Clerk's production instance changes its domain ([changing domains](https://clerk.com/docs/guides/development/deployment/changing-domains)): new DNS records, a new publishable key in the build, and Google's redirect addresses updated.
- The Google consent screen's home page changes, which Google verifies again (A home page at the root, above).
- People's saved items, which hold only the email or the Google link, are suggested on the old address only, until saved again. An entry in Apple's [shared credentials list](https://github.com/apple/password-manager-resources/blob/main/CONTRIBUTING.md), which 1Password reads, keeps them filling on the new one.

The icon is the app's to ask for. 1Password draws a login's icon from its own collection, never from the favicon, kept by the login's whole address (`https://c.1password.com/richicons/images/login/120/<address>.png`), so a subdomain can have an icon its main domain does not. Ask for it once the app has its icons (`app-kit icons render --web`), to support+forum@1password.com or as a post in 1Password's community:

> Subject: Icon for getter.worktron.com
>
> Please show the attached icon for logins saved at getter.worktron.com. The app is Getter. The icon is a 512 by 512 PNG.

with the app's name and address in place of Getter's, and the web folder's `icon-512.png` attached. 1Password gives no date: an icon comes in a later update of its collection, and the request may wait.

### A page open across a deploy

A tab left open on one build can be handed data in a shape only the next build knows: the server was deployed, or rolled back, while the page stayed. Drawing it crashes, and the kit mends that by itself. When a screen crashes on a built page, the error boundary asks the server for its index page, past every cache, and reads which built entry it names. When that is another build than the one running, the page reloads onto it, and the crash screen never shows. The same build means a real crash, which shows. While it asks, at most three seconds, it draws the `placeholder` it was given, the same one the sign-in gate has, so the person sees one steady screen through the crash, the reload and the sign-in gate; given none, it draws the crash while it asks. The page never reloads again toward the build it last reloaded toward in that tab, nor within 30 seconds of its last reload, so a crash the newer build has too, a reload that a cache answers with the old page, or two builds answering in turn mid-rollout ends on the crash screen rather than in a loop. With storage blocked the reload could not be remembered, so none is made. A boundary around one part of a page does not reload over text typed outside it. No page reloads while the app holds newer builds back with `holdNewBuild()`, as during a recording or a call: the crash shows with its Reload button, which is never held. A hold the crashed part let go of as it went away no longer counts. The console says what was decided and why, in lines starting `[app-kit] crash`.

Code for a screen that fails to download follows the same rule, through `reloadOnFailedLoad`: a deploy takes away the files an older page asks for, so the page asks which build the server serves and reloads onto a newer one, once. The two share one decision, since a download that fails also crashes the screen that asked for it. Typed text does not hold this reload back, and `holdNewBuild()` does. Held, with the same build served, or no answer, the page stays and the boundary shows the crash with its Reload button. With the same build or no answer, the download failed for another reason, such as a lost connection, or Safari cancelling it because the page is being left, where a reload would cancel the move. A page is not always told that it is being left, as when an app's own window loads another address, so the newer build is what decides. The lines start `[app-kit] screen code failed to load`.

The boundary sees only a crash while drawing. A screen keeps the server's answer as it came and reads it while drawing, so a shape it does not know crashes the draw, where the page can recover; reshaping the answer in the request's `.then` throws where nothing catches it, and the screen stays empty until a reload by hand.

The app's server sends the index page so that a browser never keeps it: `Cache-Control: no-cache` on `/` and on every address it answers with `index.html`, which makes the browser ask again on each load. Without the header a browser may reuse the page by its own guess, from its `Last-Modified` date, and a reload lands on the old build. The files Vite builds are named after what they hold, so they are sent with `Cache-Control: public, max-age=31536000, immutable`, and a deploy never changes one under an old name. A file the app put in `public/` keeps its own name, so it is asked for again like the page, whatever its name looks like. `serveBuiltPage` from `app-kit/web/server` tells them apart by the record of what Vite built, which the app's Vite config turns on with `build: { manifest: true }`; without it every file is asked for again, and the server's console says so once. It is mounted after the app's own routes:

```ts
// vite.config.ts
export default defineConfig({ build: { manifest: true } });

// the server
import { serveBuiltPage } from 'app-kit/web/server';

const page = serveBuiltPage('dist');
app.get('*', (c) => page(c.req.raw)); // Hono; a bare Bun.serve passes it as its fetch
```

A missing file, any address with a file's extension, is a 404 rather than the page, so an old build asking for screen code a deploy removed is told it is gone, on which `reloadOnFailedLoad` looks for the newer build, never HTML it would try to run. An address under `/api/` that no route took is a JSON 404, `{ "error": "Not found" }`; an app whose API is elsewhere passes `{ api: '/v1/' }`. Only GET and HEAD are answered, and an escaped `..` never leaves the folder. It is a plain `(Request) => Promise<Response>` with no React, so the server imports it without the web part's peers. The kit's own browser tests serve their fixture through it.

#### A newer build at a move to another screen

A page whose screens always hold text, as a medical chart's do, never reloads by itself while hidden or idle, so a deploy waits until the person presses Update. A move to another screen is a moment the person chose to leave the one they were on, so once a newer build has been found, the app's navigate can load it there: right after it pushes the new history entry, for each move it counts as safe, it calls `loadWaitingBuild()`, and draws the new screen in place only when that returns false. With a newer build found, no hold in place and a connection, the page reloads at the entry just pushed, so the new build opens at that address with the state the app gave the entry (its scroll, its panes), and Back returns to the screen before. Text in the fields does not hold it back, as it holds back the reload while hidden: an in-place move throws the screen being left away as well. It is never called on Back or Forward, which keep their place. With no connection (the browser says it has no network, or the server did not answer the page's last request or its last look for a newer build) it returns false too, so the next screen opens in place rather than giving way to the browser's own page saying it is offline, and the newer build loads at a move once the connection is back; the reload while hidden or idle waits the same way. An app needs no `holdNewBuild` of its own for that. With no newer build found, or on the dev server, it returns false and the move is as quick as ever.

```ts
const navigate = (href: string) => {
  window.history.pushState(state, '', href);
  if (loadWaitingBuild()) return; // a newer build loads here instead
  setAddress(href);
};
```

A router that pushes the entry itself, such as React Router, calls it right after its `navigate(href)`. The app decides which moves are safe: one that keeps the person in the middle of something (another tab of the same visit) does not call it. `holdNewBuild()` holds back every load of a newer build the kit starts by itself, on a move, while hidden, when idle, or after a crash or screen code that failed to load, until the function it returns is called (calling it twice does nothing more): for what the app keeps across screens that a load would lose, such as a recording that runs on, typing not yet confirmed saved, or a draft in a panel that stays put. The person's own Update or Reload is never held. The page still looks for a newer build only when it comes back in front, so a page that never leaves the front learns of one only then. On the Mac window only a deploy loads at a move; a release or a newer build installed waits for Update, or for the app to install it by itself while the person is away, which a hold holds back too. The console says what was decided, in lines starting `[app-kit] moved to` and `[app-kit] a newer build waits`.

`holdNewBuild` also takes a function, for an app that learns of what it must not lose only by looking, as one whose drafts are in `sessionStorage`, which sends the page that writes it no event. It holds only when the function answers true:

```ts
const letGo = holdNewBuild(() => {
  if (draftsNotSaved()) return true; // the page stays
  sessionStorage.setItem('scroll', String(window.scrollY)); // put away what the next page restores
  return false;
});
```

The kit asks it at the moment it would load a newer build, and at the moment the Mac app would restart into a release, after every other check: no other hold, nothing typed or chosen where that counts, and for the restart no request still writing. So false is the app's last call before the page goes, and the place to put away what the next page restores, such as the scroll position. The page can still stay after it, when another such function answers true or the person comes back at that moment, and the function is then asked again later, so what it does must be safe to do twice. It answers at once, with no promise, and one that throws holds. A reload the person asks for, and Update, do not ask it.

Text in a field holds the reload while hidden or idle, and the Mac app's restart, whoever put it there, a saved date included. A field whose words the app keeps elsewhere, saved as they are typed or saved already, says so with `data-kept-elsewhere`, on the field or on anything around it, and then neither its text nor a choice changed in it holds anything back, a pull to refresh included:

```tsx
<form data-kept-elsewhere>…</form>
```

### Public pages as finished HTML

A privacy policy, terms or about page the app draws reaches a reader that runs no JavaScript as the empty index page: the Chrome Web Store's check of an extension's privacy link reads it that way and refuses the listing with "Privacy policy link is not reachable", and Google's sign-in verification reads the same. So an app writes those pages at build, from the same components it draws them with, and its server sends each at its address as finished HTML.

`writePublicPages` from `app-kit/web/public-pages` runs from the app's own bun script after `vite build`. For each page it renders the component inside what the app wraps it in, its theme and `CssBaseline`, and writes `<name>.html` beside `index.html`: a copy of the built index page with the page's words in the app's element, its title in the app's format (`Privacy policy · shop`, as `titleFor` writes it), and none of the app's code. The head keeps the app's stylesheets and its own inline scripts, such as the first frame's colors. MUI's styles are written beside the words, both color schemes of a kit theme included, so dark mode follows the browser's setting with no script, and the mode chosen on this device with the Appearance row once the first frame's script runs. One small script is added, which applies the text size the person chose on this device or the phone's Text Size, as `followTextSize` does at start. The font files named in `fonts` are asked for first in the head, so a first visit draws in them rather than in a fallback that swaps.

```tsx
// scripts/public-pages.tsx, run as "build": "vite build && bun scripts/public-pages.tsx"
import { CssBaseline, ThemeProvider } from '@mui/material';
import { writePublicPages } from 'app-kit/web/public-pages';
import { theme } from '../client/src/theme';
import { About, Privacy, Terms } from '../client/src/legal';

await writePublicPages({
  folder: 'dist',
  appName: 'shop',
  pages: [
    { address: '/privacy', title: 'Privacy policy', page: <Privacy /> },
    { address: '/terms', title: 'Terms', page: <Terms /> },
    { address: '/about', title: 'About', page: <About /> },
  ],
  wrap: (page) => (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      {page}
    </ThemeProvider>
  ),
  fonts: ['figtree-latin-wght-normal.woff2'],
});

// the server
const page = serveBuiltPage('dist', { publicPages: true });
```

The build writes its list of pages, `public-pages.json`, which the server reads, so the list has one owner. With `publicPages: true` a build without that list, or without a page on it, stops the server as it starts, and the host keeps the deploy that is running, rather than send the empty page at that address again. Each page is sent with `no-cache`, at its address with or without a closing slash; every other address is the app, as before. The dev server still draws these pages through the app.

These pages carry no app: links on them are plain page loads, and pull to refresh is not there. A component that reads the browser while it renders (the window's size, who is signed in, a router's location) throws at build, so the app wraps its pages in what they read, such as a router given the page's address. The build refuses a page that renders no words, and refuses to run inside a page, as under `bun test` with a simulated page preloaded, since MUI's styles would then go into that page and not into the file; a test of the build runs it in a process of its own. React must be the app's own copy, as it is when the kit is installed beside it; two copies fail with "Invalid hook call". A browser test of a public page turns JavaScript off (`test.use({ javaScriptEnabled: false })`) and its build runs the same script, or it tests the empty page.

### Saved copies of screens

A screen that paints first from the last answer it saw keeps that answer in the browser's storage, and a copy the running page cannot draw would crash every load before the screen could ask the server again; a hard reload does not clear it. Two rules keep that from happening. A copy is saved only after its screen has drawn it, in an effect, which React runs only for a draw that did not throw, so an answer in a newer shape, as an open page gets while a deploy goes out or is rolled back, crashes that one draw and is never saved. And copies are kept per build of the page, named by its built entry, so a copy saved by another build is never read; the other builds' copies are deleted as the app's copies are made. The dev server has no built entry to tell one version of the code from the next, so there nothing is kept.

Copies are kept per person too, the one the sign-in gate says is signed in (or `anyone` in an app without the gate), so nobody is drawn what another person saw on the same browser. Another person's copies are deleted the first time someone else's are read, and every copy is deleted as soon as the gate learns nobody is signed in.

```tsx
import { savedCopies, useScreenData } from 'app-kit/web';

// Once, as the app's code loads. Keys are `shop:copy:<build>:<person>:<path>`; the app's other keys under `shop:` are left alone.
const copies = savedCopies('shop');

function Shelf() {
  const shelf = useScreenData<ShelfAnswer>(copies, '/api/shelf');
  if (shelf.missing) return <NotFound />;
  if (!shelf.data) return <Loading failure={shelf.failure} retry={shelf.reload} />;
  return <ShelfList shelf={shelf.data} fetchedAt={shelf.fetchedAt} failure={shelf.failure} />;
}
```

`useScreenData` loads through `request`, again when the page comes back in front or the server can be reached again, and keeps what is shown while it loads. Only the latest load counts: an earlier answer that comes after a later one is dropped. `missing` is a 404, which also deletes that path's copy. `failure` says why the last load failed, beside the data still shown. When the path changes, the new path's copy paints at once, an answer for a path no longer shown is dropped, and `previous` holds the last path's data while the new one loads, for a screen to keep its frame from, never to show as the new path's data.

Call it in the component that draws the data, inside the error boundary that would catch its crash. A boundary below the caller lets the caller's draw finish, and the copy is saved though its screen crashed.

An app that holds its own state, such as edits shown before the server confirms them, takes only the storage half: `useSavedCopy(copies, key)` for the copy as it loads, and `useSaveAfterDraw(copies, key, copy)` with a new `{ data, fetchedAt }` each time the server sends data, never one rebuilt on every draw, since each new object is saved again.

### Browser tests

The kit's own tests prove how each piece behaves: that the unreachable line comes and goes, that a newer deploy is found when the page comes back in front, that sign-in lands on the address asked for. An app's tests prove only its wiring: that it mounted the piece, where it shows, in its own words, and with which options, such as `reloadsItself: false`. An app does not test the kit's behavior again.

These steps depend on how the kit works inside, so an app takes them from the kit rather than writing its own, from `app-kit/authentication/stand-in/playwright` beside the stand-in:

- `showPage(page)` brings the page back in front, as a phone does when the home-screen app returns. After `hidePage`, it makes the page visible again, since the kit looks only from a visible page.
- `hidePage(page)` hides the page, as when the person switches to another tab: `document.visibilityState` reads `hidden` and `document.hidden` reads true, for code that asks either way.
- `lockFor(page, ms)` is the phone locked for `ms` and unlocked: the page hides, its clock jumps that far past the page's own time with no timer fired, as a locked phone runs none, and it shows again. It needs `page.clock.install()` before the page loads, and throws without it. `performance.now()` and audio time do not move.
- `signInByCode(page, email, options)` signs in on the app's own screen by emailed code: it types the address in the textbox named Email and presses Enter, then `STAND_IN_CODE` in the one named Code and presses Enter. `emailField` and `codeField` take the app's own fields, `code` another code, and `submit: false` leaves out the last Enter, for a field that signs in at its last digit. Before typing in each field it fails unless the email field is marked `autocomplete="username"` and the code field `autocomplete="one-time-code"` (Password managers, above). Clerk's development instance takes the same code, 424242, for an address with +clerk_test in it, once the page has Clerk's testing token, and only a few times a minute.
- `serveNewerBuild(page)` serves the index page as a newer deploy would, naming another built entry, and returns `{ stop }`, which serves the real page again. It throws at once if the page names no module script under `/assets/`, which is how the kit tells a page's build.

```ts
import { expect, test } from '@playwright/test';
import { serveNewerBuild, showPage } from 'app-kit/authentication/stand-in/playwright';

test('a newer deploy shows our own line under the bar', async ({ page }) => {
  await page.clock.install();
  await page.goto('/');
  await serveNewerBuild(page);
  await page.clock.fastForward('01:01');
  await showPage(page);
  await expect(page.locator('header').getByRole('status')).toHaveText(/Our app has changed/);
});
```

The steps are plain JavaScript with their types beside them, because Playwright's test runner leaves files under `node_modules` to Node, which refuses TypeScript there. An app whose browser tests sit outside the workspace that depends on the kit, such as a root `e2e/` folder beside `client/`, adds the kit to that workspace too, at the same tag.

A project that runs WebKit, such as one on Playwright's `devices['iPhone 15']` or `devices['Desktop Safari']`, starts it through the kit, so its runs stop flashing an icon in the Dock for every browser:

```ts
import { defineConfig, devices } from '@playwright/test';
import { webkitWithoutDockIcon } from 'app-kit/web/playwright-webkit';

export default defineConfig({
  projects: [{ name: 'iphone', use: { ...devices['iPhone 15'], launchOptions: webkitWithoutDockIcon() } }],
});
```

Playwright's WebKit is a Mac app whose Info.plist does not say it is a background app, so macOS puts it in the Dock as it starts, and a moment later WebKit turns itself into one; no launch option or environment setting changes that. `webkitWithoutDockIcon()` makes a copy-on-write clone of the WebKit Playwright installed, in `~/Library/Caches/app-kit/playwright-webkit/`, once per WebKit version, says in its Info.plist that it is a background app, signs it again ad hoc as Playwright's own is, and returns its path as the launch's `executablePath`. Playwright's own folder is never changed. A copy whose WebKit Playwright has since removed is removed with it. Off macOS, or with WebKit not installed, it returns no options, and Playwright starts its own WebKit, or says to install it; a step of making the copy that fails throws with that command's error.

A test that starts Playwright's full Chromium itself, as one that loads an extension through `launchPersistentContext` with the `chromium` channel does, takes the same copy for Chromium from `app-kit/testing/playwright-dock`, which `webkitWithoutDockIcon` and the extension harness both use:

```ts
import { chromium } from 'playwright';
import { withoutDockIcon } from 'app-kit/testing/playwright-dock';

const context = await chromium.launchPersistentContext(profile, { channel: 'chromium', ...withoutDockIcon(chromium), headless: true, args });
```

Google Chrome for Testing checks in with macOS as a Dock app and makes itself a background one some 35 milliseconds later, as WebKit does. Its copy, in `~/Library/Caches/app-kit/playwright-chromium/`, is marked with `LSBackgroundOnly` rather than `LSUIElement`: Chromium takes an app marked `LSUIElement` for one of its own helper processes, looks for its framework where a helper's is, and stops at once with "icudtl.dat not found in bundle".

#### Steps every app's tests wrote for themselves

`app-kit/web/playwright` holds the steps the apps each wrote, and the traps each one relearned:

- `countLoads(page)` returns `{ loads }`, the page loads from then on, for holding sign-in and sign-out to none.
- `watchFrames(context, { root })`, before the page loads, notes every frame's background and whether the app's root (`#root` by default) has any text, reading a root with no text of its own as its `::before`, the name the page draws before its code loads; `takeFrames(page)` returns the frames since the last call, and `expectSteady(frames, background)` fails unless every one is drawn, all in that one background. A frame painted before the page has a body, or before its root is read, has nothing drawn, and its `missing` says which. A page load paints an empty page, and a page whose first frame is not in its own colors flashes.
- `holdBeforeRoot(page, { root })`, before a load, holds that load just before the element with id `root` (`root` by default), where a busy browser or a slow network can stop the parser; `reached()` waits until it is held there and fails if the page already has a body, and `release()` lets it go. See "The name before the code, in one picture or two".
- `finger(page)` is a finger, through Chrome's debugging protocol, since Playwright's own touch is taps alone; Chromium only. `slide(from, to, { holdMs, steps })` lands, holds (a quarter second or more is a long press), moves and lifts. Without a hold the landing and the first moves go together, since on a busy machine a round trip each would leave the finger still long enough to be a long press, and the finger settles before it lifts, since a lift at speed leaves Chromium a fling that takes the next tap as its stop. The moves go out 16ms apart without waiting for Chrome to take each, since Chrome holds every touch until the page's next frame and headless Chrome on some Macs starts one only every 17 to 133ms, and the lift waits until Chrome has taken them all. A tap within about a quarter second of a lift still makes no click in Chromium, so a test clicks there instead, as a finger is slower than a test. A page that takes swipes says so with `touch-action`, or Chromium pans it instead.
- `noNewWindows`, a fixture for `test.extend({ noNewWindows })` that runs for every test, fails any test that opens a new window. It refuses a `window.open` or a link that would open a new window, in the page, before the browser sees them, and lets one aimed at the page's own window (`_self`, `_parent`, `_top`) move it as usual: Playwright's WebKit on a Mac hands such a link to the Mac's own app, such as Maps, in front of the person's work. A window opened any other way fails the test too, after it opened.
- `largestTextSize(pageOrContext)`, before the page loads, is the phone's largest Text Size for an app that calls `followTextSize()`: the kit's reading answers 3.12, as an iPhone at its largest accessibility size does, so the root size, `--text-scale` and `useTextScale()` grow together. The page also reads the screen as taking touch.
- `expectQuietSignIn(page, start, { timeout })` fails unless one unchanging picture, the gate's `placeholder`, stands from `start` to the app's screen: the sign-in gate never shows the app's sign-in screen or goes from the page, leaving it blank, no button is disabled, and no word or drawing of the placeholder comes, goes or moves by more than a pixel, page loads included, which is iPhone sign-in's rule (iPhone sign-in, below). What `index.html` draws before the code loads is not compared, so hold that to the placeholder with a test of its own. It ends at the app's screen, or where the iPhone's sheet takes the sign-in back (`/desktop-sign-in/back`). It reads what the gate shows from the `data-sign-in-gate` mark it puts on `<html>`, so it needs none of the app's labels, and judges every painted frame, and every change between frames, across page loads. The page already up counts from its next click, so `start` is the tap; a page loaded after counts from its first frame, so `start` may be the `page.goto` of the page Apple's sheet opens. Its failure lists what the gate showed, address by address, or the two pictures that differ.
- `expectFits(page)` fails when anything reaches past the screen's right edge, unless it is inside a box that scrolls sideways, or when the page is wider than the screen, naming each element and the start of its text. It measures against the viewport's width, since a phone's browser widens its layout to fit what overflows.
- `reportLayout(page, { fail, within, name })` reports the screen's layout faults as the shared interface rules' layout guideline names them, without failing the test unless asked: a box (an element holding text with a border on three or more sides, a shadow, or a fill unlike the page behind it; a chip is named as one; and a field to type in shaded at rest, which the guideline draws with a rule under it, or a hairline outline, and shades only while someone types in it) and a ragged edge (a line in a section starting off its heading's first letter, or a section stacked under another whose heading starts elsewhere). A section is a `<section>` or an element whose first child is a heading. A line starts at its first letter, at a field's edge, at a button's edge when the button draws one (a padded clickable row with no edge of its own starts at its first letter), or at a labeled checkbox's, radio's or switch's drawn mark; a list's bullets may hang in the margin. Controls, menus, dialogs, a selected row, quotes, centered lines and anything in a fixed or sticky bar are skipped, and so is an element marked `data-layout-allows="box"`, `"margin"` or `"indent"`. Each finding is a `{ rule, text, detail }` it returns and prints as an `[app-kit layout]` line; inside a test it also attaches a picture with each one outlined and numbered (`layout-<name>.png`, `name` `page` by default) and adds a `layout` annotation per finding, so both sit in the test's report. `fail: ['box', 'edge']` fails the test on the rules named; `within` measures one part of the page. It moves the pointer off the page first, since a hover fill reads as a box, reads the field holding the cursor from an unseen copy beside it, since a field may be shaded while typed in (the cursor never moves, so nothing closes or saves; a shade drawn from `:focus` or MUI's `Mui-focused` is off on the copy, one drawn from the app's own state is still on it), and runs animations that end to their end, leaving ones that repeat forever, such as a spinner, running. In the plain look, MUI's `ListItemButton` insets its text 16px unless given `disableGutters`, and a `Switch` in a `FormControlLabel` sits 11px left of the edge; both are reported.

```ts
import { expect } from '@playwright/test';
import { expectFits, largestTextSize, noNewWindows, reportLayout } from 'app-kit/web/playwright';
import { testWithOfflineAudio } from 'app-kit/web/playwright-offline-audio';

export const test = testWithOfflineAudio({ startsOnTap: true }).extend<{ noNewWindows: void }>({ noNewWindows });

test('the home screen fits at the largest Text Size', async ({ page }) => {
  await largestTextSize(page);
  await page.goto('/');
  await expectFits(page);
  await reportLayout(page, { name: 'home' });
});
```

Every init script in these steps reaches the page as its source, so it holds no class fields, which Playwright's compiler turns into helpers that exist only in the test's own file; an app's own init scripts take the same care.

#### A Tauri build's page

`app-kit/tauri/playwright` runs a page as the app's Tauri build, for the parts of the kit that run only there, with names copied from the kit's names files and held to them by a test:

- `fakeTauri(page, options)`, before the page loads, puts a stand-in for the shell's bridge (`window.__TAURI_INTERNALS__`) in the page, answering the kit's plugins as they answer: `iphoneNotifications: { granted, token, environment }`, `iphoneSignIn: { ticket, nonce }` with the nonce `asked`, `other` or `cancel`, `macApp: true` for the Mac app, whose `window.open` goes to the default browser and so only records the address here, and `answers` for an app's own plugins' commands. Any other command is refused with "no <command> here". The window's redeem of the code its sign-in link carries is answered with that code as the ticket, so a test hands over a ticket where the code goes; the app's own server tests hold the real route. The iPhone plugins need `test.use({ userAgent: IPHONE_USER_AGENT })`, since the kit's iPhone halves run only in an iPhone's app, and throw without it. `tauriCalls(page)` lists the commands the page sent.
- `tapNotification(page, address)` is a notification tapped with the app open; `launchedByTap(page, address)` one that launched the app, which the next load of the page takes.
- `windowAsksForSignIn(page, click)` presses the app's Continue with Google and returns the nonce the window asked the browser's sign-in page with. With `macApp` it reads the address the page asked the shell to open; otherwise the sign-in page's load is cancelled, in the page or a window it opened, so the page stays put. Cancelled, never answered with No Content: Playwright 1.64 reports a 204 for a page load in Chromium as finished, and the click then waits for a page that never comes (microsoft/playwright#43279, fixed for 1.65).
- `handOverSignIn(page, { ticket, nonce })` is the shell handing the browser's sign-in to a page that listens for it, after `fakeTauri`, with the ticket where the link's code goes; `loadWithSignIn(page, { ticket, nonce }, path)` is the shell loading a page still on its way with the sign-in in its fragment.

#### Against Clerk's development instance

`app-kit/authentication/clerk/playwright`, with `@clerk/testing` installed beside it, signs a browser test in to a real Clerk development instance:

- `throwawayUser({ secretKey, domain, prefix })` makes a user at `<prefix>-<10 hex>+clerk_test@<domain>`, with a random password for an instance that asks one, and returns its `email`, `userId`, `ticket()`, a one-time sign-in ticket made from its id, and `remove()`. A test's fixture removes it when the test ends, so the instance, capped at 100 users, holds only the users of tests still running.
- `signInWithTicket(page, ticket)` signs a page of the app in, once it has loaded Clerk, through Clerk's testing library, and waits until the page has a signed-in user. It logs every answer of 400 or more from Clerk with the page it came from, and when Clerk refuses for too many requests it waits as the refusal's Retry-After says and adds the wait to the test's time limit.
- `removeThrowawayUsers({ secretKey, domain, prefix, olderThanMs })` removes the users of that shape older than an hour, the ones a run stopped before its fixtures could, for a global setup or teardown. It never touches a user at any other address, such as a fixed `owner+clerk_test@example.com`, or one young enough to belong to another run still going.
- `withClerkBackoff(what, call, options)` runs a call to Clerk's Backend API and waits as long as a 429 asks, up to 20 seconds unless told more, as every step above does: the instance counts requests across every run on the machine.

Clerk's testing library needs `clerkSetup()` in the suite's global setup, which reads the instance's keys and sets the testing token the sign-in sends; without it the sign-in throws saying so:

```ts
// e2e/global-setup.ts, named as globalSetup in playwright.config.ts
import { clerkSetup } from '@clerk/testing/playwright';
export default () => clerkSetup();
```

The development instance answers every sign-in from Playwright's WebKit with "Too many requests", so sign-ins run in Chromium.

##### One user per worker

Clerk allows a machine about 5 sign-ins every 10 seconds, shared by every app and every checkout on it, so a suite that signs a new user in for each test fails on "Too Many Requests" once it runs on several workers: argon-watcher's 118 tests on 9 workers lost 58 that way. `testSignedInPerWorker(test, options)` signs in once per worker instead. It takes the app's `test` (from `@playwright/test`, or one made by `testWithOfflineAudio`) and returns it with one throwaway user per worker: made and signed in on `signInPath` (`/` unless told) when the worker's first test needs it, its sign-in kept in memory and given as `storageState` to every test the worker runs, and removed when the worker ends, or when its sign-in fails. Before each of those tests it runs `cleanAccount` with the user, the app's own step that puts that account back as a new one's in its database; `clerkUser` gives a test the user's `email` and `userId`. Every context gets Clerk's testing token, and the page the worker signs in on gets `offlineAudio`, though none of the project's other options.

```ts
// e2e/test.ts, which every spec imports `test` from
import { test as base } from '@playwright/test';
import { testSignedInPerWorker } from 'app-kit/authentication/clerk/playwright';
import { db, profiles } from './test-database';
import { eq } from 'drizzle-orm';

export const test = testSignedInPerWorker(base, {
  secretKey: process.env.CLERK_SECRET_KEY!,
  domain: 'example.com',
  prefix: 'errands',
  // The account as a new person's: none of the shared user's rows survive the last test.
  cleanAccount: async ({ userId }) => void (await db.delete(profiles).where(eq(profiles.clerkUserId, userId))),
});
export { expect } from '@playwright/test';
```

A test takes a user of its own when sharing would change what later tests see: one that signs out, since signing out ends the shared session for every later test in the worker; one about sign-in itself; and one that changes the user in Clerk (its name, email or password), which the app's clean step does not reach. It starts signed out and signs in as tests did before:

```ts
test.describe('signing out', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('goes back to the sign-in screen', async ({ page }) => {
    const user = await throwawayUser({ secretKey, domain: 'example.com', prefix: 'errands' });
    try {
      await page.goto('/');
      await signInWithTicket(page, await user.ticket());
      // ...
    } finally {
      await user.remove();
    }
  });
});
```

The empty `storageState` replaces the shared one, so such a test neither waits on the worker's sign-in nor runs the clean step, as long as it does not ask for `clerkUser`. A worker's first sign-in may wait while Clerk refuses the others starting with it; it waits up to `signInWaitMs`, two and a half minutes, on a time limit of its own. Playwright starts a new worker after a failed test, and that worker signs in again, so a run that fails often signs in about once per failure. A worker that runs longer than an hour can see its user removed by another checkout's `removeThrowawayUsers`, which takes users of the prefix past that age: a suite that long gives `olderThanMs` more time, or each run a prefix of its own.

The kit's own test of it, `scripts/e2e-clerk.sh`, runs against the kit's development instance (`authentication/clerk/e2e`): five signed-in tests on one worker's user, a test that signs out with a user of its own, then one more on the shared user, which is still signed in; and the same five making a user each. A pass-through to Clerk's Backend API counts the users made, the tickets minted and the users removed, and the run fails unless the shared five made one of each, where the other five made five; each test prints the requests its pages sent to Clerk, 8 on the shared user against 23 on its own. The gates run it when a change touches `authentication/clerk/` or a Clerk package's version.

### Sound in browser tests

A page's Web Audio in an app's browser tests plays on the browser's offline engine, so the tests never open the Mac's speakers. A gain of zero before the speakers is not enough: a running AudioContext opens the output device whatever it plays, in Chromium and in WebKit, and what reaches it is heard, except from Playwright's headless Chromium, which it starts muted. Sending the test browsers to BlackHole, as a silent iPhone Simulator does, is no answer here, since macOS chooses one output device for the whole Mac and the person's own sound would go with it. An app makes its tests' `test` once, in one file its specs share, from `app-kit/web/playwright-offline-audio`:

```ts
// e2e/test.ts
import { testWithOfflineAudio } from 'app-kit/web/playwright-offline-audio';

export const test = testWithOfflineAudio({ startsOnTap: true });
export { expect } from '@playwright/test';
```

Every spec imports `test` from that file, never from `@playwright/test`, which a lint rule can hold (oxlint's or eslint's `no-restricted-imports`, naming `test` from `@playwright/test` in the specs). A step in one spec's `beforeEach` covers that spec alone: an app that had it in one file still played the sea aloud from another spec that took a call. `testWithOfflineAudio(options)` returns Playwright's `test` with `offlineAudio` on every browser context it gives a test, and so on its `page`; an app with fixtures of its own adds them with `.extend` on what it returns. A context a test makes itself with `browser.newContext()` is not covered and takes `offlineAudio` by hand.

`offlineAudio(contextOrPage, options)` adds an init script that makes every AudioContext the pages create, and `webkitAudioContext` where the browser has one, an OfflineAudioContext, the engine that renders into memory, paced to the clock: it renders 20ms ahead, suspends itself and goes on once the clock catches up. Sources, filters, gains, scheduled ramps and analysers run as they would on a speaker, `onended` fires, and `currentTime` moves with time. `state`, `statechange`, `resume()`, `suspend()` and `close()` behave as a page sees them on a speaker; the engine's own suspension at each step never reaches the page. They settle whatever the page's timers do, as a browser's do, so they work under Playwright's clock installed and paused; the sound itself is paced by the page's clock, so under Playwright's clock `currentTime` moves only as that clock does. Without options, a context starts running on its own a moment after it is made, as in a browser that lets a page play sound. With `startsOnTap: true` it follows an iPhone's rule: it starts suspended, and `resume()` starts it only during a tap, rejecting with NotAllowedError otherwise, until it has started once. Playwright runs `page.evaluate` as a tap, so a test of the rule itself makes its context from the page's own script.

A context holds ten minutes of stereo sound, at 48,000 samples a second unless the page asks for another rate; past that its graph stops and `currentTime` holds. Both engines take memory only as the sound renders, about 380 KB for each second a context runs (ten contexts that each ran a second and closed added 18 MB to Chromium), and a closed context keeps what it rendered until its page goes away. What only a speaker has is missing: `createMediaElementSource` and the media stream nodes, while `baseLatency` and `outputLatency` read 0 and `setSinkId` changes nothing. An `<audio>` or `<video>` element plays outside Web Audio and is not covered.

**Scripts with no such step.** A script a thread writes for itself, to take a picture or check a change, opens the app with a plain `webkit.launch()` and is heard, since nothing in it asks for silence. So the app asks: it makes its AudioContext with `newAudioContext`, from `app-kit/web/sound`, in place of `new AudioContext()`, and changes nothing else.

```ts
import { newAudioContext } from 'app-kit/web/sound';

const context = newAudioContext();
```

For a person that is `new AudioContext()`. While a script drives the browser it is a context on the same offline engine as above, which starts on its own, so the app's sounds start, run and end as they would and no speaker opens; the page's console says so once, on a line starting `[app-kit sound]`. A test on `testWithOfflineAudio` keeps the engine and the options that test gave it. A script drives the browser when `navigator.webdriver` is true: in every browser Playwright launches, headless or not, and in a browser under WebDriver. It is false in a person's browser and in an app's own window (a Mac app's web view was read). Three scripts are still heard: one driving a Chrome started normally or with a debugging port of its own, as `app-kit/command-line/signed-in-chrome` starts one with a window; Playwright's MCP server and its command line tool, which hide the mark in Chromium; and any playing an `<audio>` or `<video>` element or `speechSynthesis`, which are outside Web Audio. A context that takes the microphone stays `new AudioContext()`, since the offline engine has no media stream nodes.

`web/e2e/offline-audio.e2e.ts` holds it. A test made by `testWithOfflineAudio`, with no step of its own, plays a graph and opens no device, while a context it makes by hand opens one. While a page plays a graph through the step, in Chromium and in the kit's WebKit, it records macOS's audio service, which says of each process whether it has an output device open (Core Audio's list of processes, which needs no permission, read by `web/e2e/audio-output.swift`), and fails if the test's own browser opens one. The same page without the step must be seen opening one, played through a gain of zero so it is silent, so a record that hears nothing cannot pass. Other sessions playing sound at the same time are told apart by process: Chromium's audio process descends from the test's own process, and WebKit's GPU process, which macOS starts with no parent of the browser's, runs from the test's own copy of WebKit. A page built with `newAudioContext` is recorded the same way, with no step in the test, and again as a person's browser, which must be seen opening the output.

### Driving the app headless

`app-kit web drive <address> <steps.json> <out folder>` drives an app's seeded server in a fresh hidden Chromium from a steps file, for two jobs: a persona walk-through (practices' persona-walkthrough skill), where an agent reads each screen, and a store's screenshots, at each store's exact size. The browser ends with the run. Only `<address>` is reached: an image from anywhere else gets a stand-in (a grey square, or the steps file's `outsideImage`), and every other request is refused and printed, so a link to another site is reported, never followed. Every AudioContext runs on the browser's offline engine (`offlineAudio`, above), so nothing plays on the Mac's speakers. Nothing opens on the screen.

```json
{
  "size": "iphone-6.9",
  "settledWhenGone": "^Loading ",
  "cookies": [{ "name": "test-person", "value": "new-person" }],
  "timeZone": "America/New_York",
  "locale": "en-US",
  "initScript": "extension-stand-in.js",
  "steps": [
    { "clockAt": "2026-11-02T09:00:00-05:00" },
    { "goto": "/sign-in" },
    { "signIn": { "email": "ana@example.com" } },
    { "waitFor": { "role": "heading", "name": "Your list" } },
    { "click": { "role": "button", "name": "Add" } },
    { "fill": { "role": "textbox", "name": "Something you need" }, "value": "Oat milk" },
    { "advance": 3600000 },
    { "read": "list" },
    { "shot": "1-list" }
  ]
}
```

- `goto` a path on the address; `click`, `fill` (with `value`) and `waitFor` an element by `role` and `name`, or by `text`, the whole name unless `partial` is true.
- `signIn` types the address and the kit's stand-in code into the sign-in screen shown, as `signInByCode` does, so it needs an app on the stand-in provider.
- `clockAt` starts the page's clock at that date before the first `goto`, and it runs on from there; `advance` jumps it that many milliseconds, firing each timer that falls due once, as a phone does after its screen sleeps. A clock that stopped would stop the page's frames and timers too, and every step after it would wait for good.
- `read` prints the screen's accessibility tree and saves `<label>-<size>.png`, the whole page, for the agent to look at.
- `shot` saves `<name>.png`, the screen at the size, with animations stopped and the caret hidden, and fails its step when the image is not the size's exact pixels: a page with no `<meta name="viewport" content="width=device-width, initial-scale=1">` is laid out 980 wide on a phone and comes out a pixel or so off what a store takes.

Paths in the steps file (`outsideImage`, `initScript`) are read from the steps file's own folder. `initScript` is a script of the app's own that runs in every page before the page's scripts, for a stand-in the page needs. Playwright leaves its order among the kit's own set-up (offline audio, the iPhone app's `fakeTauri`) undefined, so it must not rely on them. For example, an app that asks its browser extension through `chrome.runtime.sendMessage` gets a file that defines it and answers as the extension would, since the driver's Chromium has no extension. `cookies` are set on the address before the first step, so a seeded server can tell which made-up person a run is: one with orders, one just signed up. `timeZone` and `locale` fix how the page draws dates and times; without them it takes the Mac's, so a store image made on another Mac, or the same image made again after a trip, could differ. With a `timeZone` set, `clockAt` names its offset (`-05:00`, or `Z`), since a date with none would be read in the zone of the Mac running the drive.

After each step the run waits until the page is settled: no request in flight, two frames drawn, still none in flight, and nothing on screen matching `settledWhenGone` when it is given. It exits 1 at the first step that fails, printing the page as it was.

| `size` | Screen | Image |
| --- | --- | --- |
| `phone` (the default) | 390 by 844, touch | |
| `desktop` | 1280 by 900 | |
| `chrome-store` | 1280 by 800 | the Chrome Web Store's screenshot, 1280 by 800 |
| `iphone-6.3` | 402 by 874 at 3x, touch | the App Store's iPhone with Dynamic Island, medium display, 1206 by 2622 |
| `iphone-6.9` | 440 by 956 at 3x, touch | the App Store's 6.9-inch iPhone, 1320 by 2868 |
| `ipad-13` | 1032 by 1376 at 2x, touch | the App Store's 13-inch iPad, 2064 by 2752 |

At the three App Store sizes the page runs as the app's iPhone build, with `fakeTauri` and the iPhone user agent from `app-kit/tauri/playwright`, so an app that draws differently inside its iPhone app draws those screens. The images start at the app's content: a browser has no status bar and gives the page no safe-area insets. Apple's specifications page (read 2026-11-06) names the medium iPhone display as required and still takes the 6.9-inch, so an app may write both; a store's images are made again by the command in seconds, so an app keeps its steps files in git and its images in an ignored folder.

For AI testers who see pictures only and share one day, see [AI testers](#ai-testers). A project offers persona walk-throughs with three things, named in a Personas section of its AGENTS.md: its persona files (`.claude/personas/*.md`), a command that serves the seeded app on a free port and prints `ready <address>` (Sightline's `scripts/persona-app.ts` is the example), and this command. A serve script that starts the run with a pipe, and should take the browser with it when it ends, sets `APP_KIT_DRIVE_STOP_WHEN_PARENT_ENDS=on`; it is off by default, since an agent's shell gives the run no input and watching would end it at once.

### AI testers

`app-kit people` has AI testers play an app's made-up people: each one is an agent that sees pictures of the screen and nothing else, never the page's text, taps and types as that person would, and says after every act what they think it did. The app stays open between two acts, so what is misread builds up as it does for a person, and several people share one served app and one day, so one can wait for what another does. What each of them thought is kept beside what the app really held. At the end their problems are one list, every line of which needs an outcome, and a whole run on the app's main becomes a section of the project's `.claude/plans/ai-tester-runs.md`. Use `app-kit web drive` for a store's screenshots; use this to learn where people stumble.

A project supplies four things: its persona files, its command that serves the seeded app (it prints `ready <address>` on a line of its own within 10 minutes, and stops on SIGTERM), a people file, and a script in its `package.json` that names the command, such as `"people": "app-kit people"`. The people file, in the checkout:

```ts
// .claude/personas/people.ts
import { definePeople } from 'app-kit/web/people'

export default definePeople({
  app: 'Clinic',
  serve: ['bun', 'scripts/persona-app.ts'],
  people: {
    'front-desk': { persona: '.claude/personas/front-desk.md', cookies: [{ name: 'test-person', value: 'front-desk' }] },
    doctor: {
      persona: '.claude/personas/doctor.md',
      cookies: [{ name: 'test-person', value: 'doctor' }],
      tasks: { 1: { after: { person: 'front-desk', task: 2 } }, 3: { acts: 40 } },
    },
  },
  truth: async ({ person, address }) => (await fetch(`${address}/api/day`, { headers: { cookie: `test-person=${person}` } })).json(),
})
```

- **A persona file** says who the person is, then `## Scenarios` with their tasks as a numbered list, each in the words of their own life. Only what is above that heading reaches their agent as a file, and the tasks one at a time. What a task should teach them goes in an answers file beside it (`front-desk-answers.md`), which nothing here reads; a persona file that still holds an answer (a `Should learn:` or `Today:` line) is refused, since a person who has read what they should learn reports having learned it.
- **A task that comes after another person's** (`after`) is handed over only once that one is finished or given up. The waiting person's record then gets a line saying which task let it come and what the app really held at that moment. Tasks that would wait for each other in a circle are refused at the start. `minutesBefore` lets real minutes pass before a task, and `acts` is the most acts they spend on one, 20 unless given.
- **Their way in** is `cookies` on the app's address, a `link` (`/invite/abc`) their first screen opens at, once on each of their devices, or `prepare`, called with their browser's context before its first page. `devices` is `phone`, `computer` (the default) or both, the first in hand at the start.
- **`truth`** is what is really so in the app for a person now, for the record: asked before each act, and again as each picture of the screen is begun, so what lands a moment later is in neither. An answer that takes long can still be newer than its picture.
- **`buying`** is for an app that sells something. `things(truth)` is each thing they could buy, by its name on the screen with the products it is shown as, its own first, or `''` where it has none yet, then any it offers. `tapped(label, truth, part)` is what pressing a button would buy: it is told the button's name or words, and `part`, the `aria-label` of the nearest `section` around it that has one, so two parts of a page can have a button with the same words; outside any, `part` is undefined. `got(truth)` is what is bought, such as what the cart holds. Only with `buying` are an app's people told of buying, and asked whether they would really buy a thing before they do. A yes to a thing with no product of its own covers whichever they then choose of those it offers at that moment, until they say otherwise; any other answer covers none of them, and one whose words fit only some of those offered is about those alone. Said after a tap that was refused for want of an answer, it is about what that tap would have bought, where the words fit that. What was bought without a word from them, as when the app picks for them, they are asked about once its name has been on their screen, and about all of it before they finish or give up a task or hand in their report.
- **`designer: true`** has a designer look at pictures picked by rule once everyone is done, and adds what they would send back.
- **`outside`**, **`picture`** and **`arrives`** are the made-up page or picture to show in place of another site's, and what reaches a person off the screen, such as an email with a code. Without them another site is a plain page with its name. No other site is ever reached, and no sound plays.
- **`minutes`** is the most a run may take, 120 unless given, and **`model`** a name from the kit's table or a model's id, the best unless given.

A run, with the run folder a new one outside every checkout:

1. `app-kit people serve .claude/personas/people.ts <run folder>`, started detached with its output to a log. It serves the app, opens a hidden browser per person, writes each one's locked folder, and prints `ready <address>`. What the app's own command prints is in `serve.log`.
2. `app-kit people start <run folder>` starts each person's agent once their first task can come, waits for everyone, then stops the app. When one ends without handing in their report and giving it in words, the run ends for all.
3. `app-kit people findings <run folder>` writes `findings.md`: each problem handed in, task given up and screen that confused someone badly, worst first. Check each against its picture, the record and the code, and give each an outcome: `ticket <id>`, `fixed <sha>`, `thread <project/name>`, `same as <n>` or `dropped: <why>`. `--check` fails while one has none.
4. `app-kit people record <run folder>` writes the run's section into the checkout it was served from, and lands nothing.

```
## 2026-12-28 03:41 -05:00 · run on a7d2636f8
Commit: <the full sha the served app was built from>
People: front-desk 41 acts, doctor 96 acts
Findings: 2: 1 ticket, 1 dropped
- stopped · front-desk · <what went wrong> · ticket <id>
- hesitated · doctor · <what went wrong> · dropped: <why>
Took: 48 minutes
```

- **What counts.** The record is written only when everyone in the people file was played, every task ended in finished or given up, each person opened their pictures, handed in their report and gave it in words, every finding has an outcome, and the commit was on origin's default branch when the run began. Otherwise nothing is written, and the command says why. `serve` refuses a checkout with changes, or a commit not on that branch, before anything is started.
- **Trying it.** `serve --no-record` plays any checkout as it stands, and `--only <person>` plays just the ones named; neither can become a record.
- **A run is never carried on.** One that was cut off, by its time or by anything else, is served again in a new folder.
- **The agents** run on the Claude plan this Mac is signed in to, through `claude -p` with the API key variables unset, never an API key ([Anthropic on using a plan this way](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)). Each starts in a folder holding who they are and how to act, with none of the project's or the owner's instructions, and may run only its own act command. A plan's usage limit that lifts before the run's time is up is waited out (`CLAUDE_CODE_RETRY_WATCHDOG`).
- **A wait outlasts a shell.** An agent's command waits with them for a task that comes after someone else's. Their shell's limits are set to the run's time, and if a wait is cut off all the same, whatever they send next brings the task's words again, and never ends a task they were not told of.
- **What it can't tell.** An AI tester reads every word and is patient, so getting lost is strong evidence and managing is weak. It cannot choose a file or read a PDF, and says nothing of how an app feels.

### Server tests

Two pieces let an app's server tests under Bun ask its real routes as a real caller:

- `fakeClerkApi()` from `app-kit/authentication/clerk/testing` answers Clerk's Backend API for Clerk's own middleware, so the middleware and `clerkCaller` run as they do in production. It sets `CLERK_SECRET_KEY` and `CLERK_PUBLISHABLE_KEY` for the middleware, and gives `signedIn(personId, { authorizedParty })`, headers with a session token signed by a key it serves as Clerk's, `withKey('valid' | 'notFound')`, headers with a key for agents answered from Clerk's recorded answers, `key`, the person, id and name of the valid one, `setAllowlist(identifiers)`, the instance's allowlist that `clerkAllowlist` reads, empty until set, `setEmails(personId, { verified, unverified })`, a person's addresses that `clerkVerifiedEmails` reads, and `restore()`, called after each test, which puts back the fetch and the environment. Nothing is put in place of a module: Bun keeps a module replaced with `mock.module` replaced for every test file after it in the same run, which would hand the stand-in to files testing the real thing.
- `routesLetThrough({ app, prefix, openPaths, readableByKey, as })` from `app-kit/authentication/agent-keys/testing` walks every route the app registered under `prefix` and returns a line for each that answered otherwise than `requireCaller` would: nobody gets 401 everywhere but the open paths, and a key gets past the check only on the routes listed for it, GET or ALL, and 403 on everything else. `as('nobody' | 'key')` gives each request's headers. No route under the prefix is a line too.

```ts
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { fakeClerkApi, type FakeClerkApi } from 'app-kit/authentication/clerk/testing';
import { routesLetThrough } from 'app-kit/authentication/agent-keys/testing';
import { SIGN_IN_RECORD_PATH } from 'app-kit/server/start';
import { app, READABLE_BY_KEY } from './app';

// Clerk's middleware reads its keys on each request, so the stand-in can start after the app is made.
let clerk: FakeClerkApi;
beforeEach(() => (clerk = fakeClerkApi()));
afterEach(() => clerk.restore());

test('every API route is guarded, and a key reads only the routes listed for it', async () => {
  const as = (who: 'nobody' | 'key') => (who === 'key' ? clerk.withKey() : {});
  expect(await routesLetThrough({ app, prefix: '/api', openPaths: ['/api/health', SIGN_IN_RECORD_PATH], readableByKey: READABLE_BY_KEY, as })).toEqual([]);
});
```

### The look

`lookTheme(look, options)` is the MUI theme for one of the kit's two looks, built from the tokens file (`app-kit/look`), so the app keeps no copy of the colors. The plain look is the system typeface on warm paper, #f6f5f2 in light and #1d1e20 in dark, following the system's setting through MUI's CSS variables, with the app's accent for actions and links; the console look is the console apps' theme, JetBrains Mono on #050505 in dark and #fbfbfb in light, its body text at 14 and its smaller text at 13. Both follow the system's light or dark setting through MUI's CSS variables, unless someone chose one on this device with the Appearance row (below): the dark colors are keyed to the page's `data-scheme` mark, which MUI and the first frame's script set. An app sets its look, and in plain may set its accent, and its paper with its highlight (the selected row's fill), each in light and dark; the lines follow the paper, the text colors stay the kit's, and `lookTheme` throws, naming each, when any text color but the faintest reads under 4.5 to 1 on the paper or the highlight. A selected `MenuItem` or `ListItemButton` fills with the highlight rather than MUI's tint of the accent:

```tsx
import { lookTheme, fieldsNeverZoom } from 'app-kit/web'

const theme = lookTheme({ name: 'plain', accent: { light: '#2f5fa7', dark: '#8fb0e6' } }, { components: fieldsNeverZoom })
// with its own paper and highlight:
// lookTheme({ name: 'plain', background: { paper: { light: '#f7f8fa', dark: '#1b1d21' }, highlight: { light: '#e1e5ec', dark: '#2f3540' } } })
// or, for a console app: lookTheme({ name: 'console' })

<ThemeProvider theme={theme}><CssBaseline />…</ThemeProvider>
```

- **The kit builds the theme.** MUI works out the palette's light, dark and contrast colors, the typography and the color schemes only from `createTheme`'s first argument, and merges later arguments in raw, so a palette passed after would draw without them. The app's own options go in `lookTheme`'s second argument, merged into the kit's before MUI computes anything: components, breakpoints, `fieldsNeverZoom`.
- **The plain look's pieces in MUI.** A section's label is `<Typography variant="overline">` (12 at 600 in muted, no capitals); a title `variant="h6"` (17); a row is a `ListItem` (at least 48 high, a hairline below, no side padding), with what goes on the right, a status word, an action, a `Switch` or a menu, as a child after its `ListItemText` rather than a `secondaryAction`, which sits over the row and keeps only 48 pixels clear; status is `<Typography variant="body2" color="success">` and its siblings; an action is a `Button`, a word in the accent with nothing filled, and a removal `<Button color="error">`; the `Switch` is the kit's, 28 by 16; a menu that reads as text is `<Select variant="standard">`; a text field is a `TextField` in a hairline box. No paper, card or app bar has a shadow or a box of its own.
- **Page width and row height stay the app's**, as the console apps' `layout` objects hold them; the theme carries neither.
- **Colors by role, light or dark.** Both themes hold every one of the look's colors under the palette's `look` key, so MUI writes a variable for each, `--mui-palette-look-<role>`, that takes the light or the dark value with the system's setting. `colorVariables` names them: `colorVariables.secondary` is `var(--mui-palette-look-secondary)`. An app whose code names colors by role, as the console apps' `colors` objects do, swaps that object for `colorVariables` in one file. A see-through tint is `color-mix(in srgb, ${colorVariables.info} 30%, transparent)`, never hex digits added after a variable.
- **Under CSS variables, `theme.palette` holds the light colors only.** Code that reads a color in JavaScript reads `theme.vars.palette`, which names the variables, or, for a value a library needs as a hex string (a terminal, a canvas), `CONSOLE[scheme]` or `plainColors({ accent, background })[scheme]`, with the scheme from MUI's `useColorScheme()`.
- **A book face for a work's own words.** In the plain look, a work's title and its reading text (its About, its story, a script read aloud) may be set in a book face, `FONTS.book`, Iowan Old Style then Charter, Georgia and the device's serif, nothing downloaded: Macs and iPhones draw Iowan, Windows Georgia, Android and Linux their own serif. `bookTitle` is the title, 36 regular, and `readingText` the reading text, 17 at a line height of 1.6, at most 62 of the face's zeros wide (`62ch`, about 78 characters of English in Iowan), both in rem so they follow the Text Size, from the Lifeform Work Page Studies page. They are plain styles, not Typography variants, so they go on any text under either theme: `<Typography component="h1" sx={bookTitle}>`, `<Typography sx={[readingText, { mt: 2 }]}>`, `styled(Typography)(readingText)`. Controls, labels and everything else stay in the system face.
- **Dark styles go through the theme**, never `@media (prefers-color-scheme: dark)`, which follows the device even when someone chose Light on it. In `sx` or `styled`, `theme.applyStyles('dark', { … })` writes the page's mark for you; in a stylesheet, `[data-scheme="dark"] .card { … }`. A public page read with no script copies the theme's dark rules and those in `writePublicPages`' `style` for the device's dark setting; a rule in the app's own stylesheet file gets no copy, so one a public page needs goes in `style`. A color from `colorVariables` or `theme.vars` needs neither, since it changes by itself.
- `CONSOLE`, `plainColors({ accent, background })`, `PLAIN_SIZES`, `BOOK_SIZES` and `FONTS` from `app-kit/look` give the values to code that draws outside MUI, as a chart or a canvas does.

`web/e2e/look.e2e.ts` draws a settings page in both looks, each in light and in dark, in the fixture's hidden Chromium, and holds its colors and the role variables to the tokens.

### Text size

An iPhone's web view, Safari's and the one a Tauri app runs in, ignores the Text Size set in Settings unless the page asks for it, and Apple has said it will stay that way (WebKit bug 187013). `followTextSize()`, called once at start, asks: it measures an element in Apple's body text style, which does take the setting, against its default of 17 pixels, and multiplies the page's root font size by that scale, the app's own root size if it sets one, from about 0.82 at the smallest size to about 3.12 at the largest accessibility size. Text Size changed from Control Center leaves the app in front with no page event, so the kit keeps that element in the page and reads again the moment it resizes, as a simulated iPhone's Safari showed; a size set for one app alone, in Control Center or Settings' Per-App Settings, reaches that app's web view the same way, by WebKit's source (not yet run on a device).

A person can also choose a size on this device: 85%, 100%, 115%, 125%, 150%, 175% or 200%, the Mac window's zoom steps in that range (`TEXT_SIZES`). A chosen size replaces the phone's rather than multiplying it, is kept in the browser's own storage, apart from any account, and applies off a phone too, where there is no Text Size to follow. Put the row on the app's settings page:

```tsx
import { TextSizeSetting } from 'app-kit/web'

<Typography variant="overline" component="h2">Display</Typography>
<List disablePadding><TextSizeSetting /></List>
```

It reads "Same as the phone", with the phone's own size beside it in the menu, or "Standard" off a phone, then the seven sizes, in the plain look's menu that reads as text (Text Size Studies, https://share.worktron.com/Pr3FS9jBNFa5YCzy, option A). The page resizes as the menu closes, so nothing moves under the finger, and at the largest sizes the menu goes under its name. `chooseTextSize(size)` sets it from code, null to follow the phone again, and `useTextSize()` gives `{ scale, choice, phone }` to a setting of the app's own. A choice made in another tab is read when this one comes back in front.

- **Do not add `<meta name="text-scale">`** to an app that calls `followTextSize()`. Browsers are starting to scale the root size by the system's text size under that tag, and the kit would then scale it a second time.

- **Size text in rem.** MUI's theme does by default, so its typography follows with nothing more. A size in pixels follows only when the app multiplies it: `calc(14px * var(--text-scale, 1))`, the variable the kit sets beside the root size. Spacing in pixels stays as it is, as in Apple's own apps.
- **Lay screens out for the largest sizes.** At three times the default, a row of buttons or a fixed-height card no longer fits. `useTextScale()` gives the scale to code that changes a layout at large sizes, and re-renders when it changes; it follows the setting too, so an app using only the hook needs no `followTextSize()` call.
- **Off an iPhone or iPad the scale is 1** until a size is chosen, and the root size is left alone. A Mac's Safari knows Apple's style but answers 13 pixels, its own fixed size, so the kit reads only on a touch device that answers at least 14, the smallest iPhone size. Playwright's WebKit, with an iPhone profile or without, is a Mac's and reads 1 too; only the iPhone Simulator shows the setting, as `web/text-size.ts` says how.
- **Text fields stay at 16 pixels or more.** At the smallest Text Size a field sized 1rem is about 13 pixels, and iPhone Safari zooms the page into a field under 16 as it takes focus, and stays zoomed. `FIELD_FONT_SIZE` is `max(16px, 1rem)`; for MUI's fields, every one built on InputBase, pass `fieldsNeverZoom` as `createTheme`'s second argument, `createTheme(appTheme, { components: fieldsNeverZoom })`, which merges it into the app's own `MuiInputBase` settings. An outlined field and its label take the size too, on rules the plain look's smaller field size and an app's own `MuiOutlinedInput` settings give way to, so the label still rests where the text starts and rises into its gap. A font size the app sets on the input slot overrides it, so set none there. Turning zoom off in the viewport tag instead would also stop pinch zoom on Android and in the iPhone app.
- **`rem(px)`** turns a size in pixels at the default root of 16 into rem, for a theme written in pixels, where MUI's own `theme.typography.pxToRem` does not exist yet.

### Appearance

Someone may want an app dark on a light phone, or light on a dark Mac. `AppearanceSetting` is the settings row that chooses: "Same as the device", "Light" or "Dark", in the same menu that reads as text as the Text size row, above it (Appearance Studies, https://share.worktron.com/1PwbGFBqkkuJ080O?v=1, option A with C). Put it under a theme from `lookTheme`:

```tsx
import { AppearanceSetting, TextSizeSetting } from 'app-kit/web'

<Typography variant="overline" component="h2">Display</Typography>
<List disablePadding><AppearanceSetting /><TextSizeSetting /></List>
```

- **The choice is MUI's mode**, which its `ThemeProvider` keeps in this browser's storage, apart from any account, and follows from another tab. The page changes as the menu closes. Code of the app's own reads and sets it with MUI's `useColorScheme()`.
- **Every later load starts in it.** `firstPaint`'s script reads the same storage before the first paint, so the page's colors, `color-scheme` and the phone's bar are the chosen mode's from the first frame, with no frame of the other, and it repaints them when the mode changes after.
- **Dark styles of the app's own go through the theme** (The look, above), or they follow the device instead of the choice.
- An app that keys its dark colors to a mark of its own (`cssVariables.colorSchemeSelector`) keeps it, and the row then switches that mark.

### Pull to refresh

An installed app has no browser controls, so without a pull a stuck page or a new deploy means killing the app. `<PullToRefresh />`, mounted once outside the app's `ErrorBoundary` so a crashed page can still be pulled, reloads the page on a pull past the line from the top. `isInstalledApp()` says where it runs: the Tauri iPhone or Android app, or a web app opened from the home screen; a browser tab keeps its own reload and Safari's own pull, and a Tauri app's Mac window has no touch.

```tsx
<ErrorBoundary placeholder={<Wordmark />}>…</ErrorBoundary>
<PullToRefresh top={BAR_HEIGHT} onPull={refetchEverything} ignoreWhile={() => dragging.current} />
```

- `onPull` refreshes in place instead, for an app that fetches everything again without losing its view. The mark spins until a promise it returns settles, and the page looks for a newer deploy at once (`lookForNewBuild`). A second pull while it has not settled reloads the page, so a refresh that hangs never leaves the app without one.
- A pull never reloads over text typed into a field; the mark says why and nothing happens.
- Before it reloads, a pull asks the server (`configureConnection`'s `probePath`), for up to 10 seconds: with no answer the page stays and the mark says "Refresh failed. Pull down to try again.", rather than giving way to the browser's own page saying there is no connection. An app's test that fakes `fetch` and pulls has to answer that request too.
- It starts only with the page at its top, outside a field, a menu, a dialog or a scrolled element, and only when the finger moves down more than sideways, so a row swipe never turns into one. `ignoreWhile` holds it off during a drag of the app's own.
- `top` places the mark below the app's bar; the top safe area is added. The mark draws in the theme's paper, divider and text colors.
- The default reload loads a newer build only where no service worker holds the old page. An app with one passes an `onPull` that updates the worker first.

### Pull past the top

A conversation that opens on its newest message keeps its earlier messages closed above it, and a pull down past the top opens them, as metamax's thread page does. `usePullPastTop` says whether a drag under way would open them on release, for the app's own line to say so; the kit draws nothing.

```tsx
const past = usePullPastTop({ on: hasEarlier && !earlierOpen, act: openEarlier });
<TextAct onClick={openEarlier}>{past ? 'Release for earlier messages' : 'Earlier messages'}</TextAct>
```

- It counts finger travel past the top, `PULL_PAST`, 70 points, from where the page first reaches its top in the same touch: one drag from inside the newest message that runs on past the top opens them, and a flick that reaches the top only after the finger lifts never does.
- One finger, and only a drag more down than sideways, so a swipe back or a row's swipe is never a pull. A drag that starts in a dialog, a menu or a list scrolled inside the page is never one either.
- It opens once the page has come to rest after the finger lifts, so iOS's spring back from its stretch, or what is left of the drag, never carries the page off the newest message as earlier ones are drawn above it. Keep the newest message where it was on the screen as they are drawn, by scrolling the page by what they added.
- `on` false while a pull would do nothing: everything above already open, or being read.
- Without `scroller` it watches the page's own scroll. A page that scrolls inside a box of its own passes the box's ref, `scroller: body`, and give the box `overscroll-behavior-y: contain` so iOS draws its stretch there; until the box is drawn nothing is watched.
- In a Safari tab on an iPhone, Safari's own pull to refresh takes a pull past the top of the page's own scroll after about 40 points, and the page hears no more of it, so there the pull opens nothing: on the page's own scroll it is for an installed app, the iPhone app or a web app opened from the home screen. A box's scroll pulls in a Safari tab too.
- While a pull would open something, the kit's `PullToRefresh` stands aside, and reloads again once nothing is left. An app with its own pull to reload calls `pullPastTopTakes(event.target)` as its pull starts and stands aside while it answers true.

### Zoom on one thing

`PinchZoom` goes around one element, fits it whole in its parent and zooms it alone, as metamax's photos do. The parent needs a width and a height.

```tsx
import { PinchZoom } from 'app-kit/web';

const [size, setSize] = useState({ width: 0, height: 0 });
const measure = () => setSize({ width: video.current.videoWidth, height: video.current.videoHeight });
<Box sx={{ position: 'absolute', inset: 0 }}>
  <PinchZoom width={size.width} height={size.height} onTap={() => setButtonsShown((shown) => !shown)}>
    <video ref={video} muted playsInline onLoadedMetadata={measure} onResize={measure} />
  </PinchZoom>
</Box>
```

- `width` and `height` are the content's own size: a picture's `naturalWidth` and `naturalHeight` from its `onLoad`, a video's `videoWidth` and `videoHeight`. Pass 0 until it is known: the content has the whole box until then. When either changes, or the box does, as when a phone turns, the zoom stays as far in as it was, with the same part in the middle.
- The element inside is never mounted again by a zoom, a new size or a new box, so a playing video plays on. Keep the `PinchZoom` itself in one place in the app's tree: moved to another parent, React mounts it, and the video, anew.
- Fingers: two pinch about the point between them, one moves it while zoomed and it glides on when let go, and a double tap zooms in to 2.5 times where it lands, or back out. A pinch reaches 5 times. Fingers that land on a button drawn over it are not counted.
- At fitted one finger scrolls the page as anywhere else. Where the page should never move, as with a video over the whole screen, give the parent `touchAction: 'none'`, which holds for everything in it.
- A computer: a trackpad's pinch, in Chrome, Firefox and Safari, or Control with a wheel, zooms about the pointer; two fingers or a mouse's drag move it while zoomed; a double click zooms in and out. At fitted a plain scroll is the page's.
- `onTap` is a single tap by a finger, such as for hiding the buttons over a video: no drag, no pinch, no press and hold, and not the first half of a double tap, so it comes 300 milliseconds after the finger came down. A mouse's click is not one.
- Its box carries `data-zoomed` while zoomed in. The kit's `PullToRefresh` and `usePullPastTop` leave a touch there alone, and an app's own swipe back does by looking for `event.target.closest('[data-zoomed]')`.
- Put buttons beside the `PinchZoom`, over it, not inside: what is inside zooms.
- With reduced motion set on the device, it jumps to where it would have moved.

### Trackpad or Mouse in a React Flow drawing

React Flow zooms on every scroll, so two fingers on a Mac trackpad zoom a drawing instead of moving it, and it hears a pinch only as Chrome sends one, so in Safari and a Mac app's window a pinch does nothing. `app-kit/web/flow-scrolling` gives a drawing a Trackpad or Mouse switch, remembered once per app in each browser, for the drawing's own row of zoom buttons. Trackpad, the start: two fingers move the drawing as far as they move, a pinch zooms, Cmd with the wheel zooms. Mouse: the wheel zooms, a pinch zooms. A drag moves the drawing in both. It is a choice rather than a guess, since a Magic Mouse reaches a Mac's browser as a trackpad does. Needs `@xyflow/react` 12 or 13.

```tsx
import { FlowScrollSwitch, useFlowScrolling } from 'app-kit/web/flow-scrolling';

const scrolling = useFlowScrolling({ minZoom: 0.15, maxZoom: 2.5 });
<ReactFlow nodes={nodes} edges={edges} {...scrolling.props}>
  <Box className="nopan" sx={{ position: 'absolute', right: 12, bottom: 12, zIndex: 5, display: 'flex', gap: 1 }}>
    <FlowScrollSwitch scrolling={scrolling} />
    <ZoomButtons />
  </Box>
</ReactFlow>
```

- `scrolling.props` takes the place of the drawing's own `panOnScroll`, `panOnScrollSpeed`, `zoomOnScroll`, `zoomOnPinch`, `zoomActivationKeyCode`, `minZoom` and `maxZoom`: spread it after them, or drop them. The zoom limits go to `useFlowScrolling`, which hands them on, since the switch holds a Safari pinch to them too.
- `FlowScrollSwitch` goes inside `<ReactFlow>`, among the drawing's controls, and stays there on every screen: it also zooms the drawing on Safari's pinch (its gesture events, which React Flow ignores), around the point under the fingers. On a phone, or an iPad with no trackpad, it draws nothing and the drawing keeps React Flow's own pinch and drag. `sx` styles its box, two buttons 32 pixels high in the theme's paper, divider and text colors.
- While a Safari pinch is under way the drawing takes no Control wheel, so a pinch Safari also sends as Chrome does zooms once.
- `useFlowScrolling` reads the choice for every drawing in the app; a choice made on one reaches every drawing on the page and in the app's other tabs.

### The first frame and the fonts

Until the app's code loads, a page with no background paints white, or in the wrong scheme, on every load, and text drawn before its font file arrives swaps a moment later. `firstPaint`, in the app's `vite.config.ts`, puts a style and a few lines of script at the end of `index.html`'s head that set the page's colors before the first paint:

```ts
import { firstPaint } from 'app-kit/web/first-paint';

plugins: [
  react(),
  firstPaint({ schemes: { light: { background: '#fff8f0', color: '#2c2420' }, dark: { background: '#14110f', color: '#efe6dc', dark: true } } }),
],
```

- The script sets `--page-background` and `--page-color` on the root (or the names given in `variables`), `color-scheme`, `data-scheme`, and every `theme-color` tag, making one if the page has none; the style paints `html, body` in those variables. The app's styles read the same variables, and its own code changes them later.
- Without `choose` it follows the light or dark chosen on this device with the Appearance row, else the system's setting, and follows it again when that changes. When the app's code marks the page with another of its schemes (`data-scheme`, as MUI does once someone chooses), it repaints the page's edge, `color-scheme` and the bar in that one. `choose` is a JavaScript expression run in the head that names the scheme, for a choice of the app's own, such as the hour of day: `choose: "new Date().getHours() >= 20 ? 'night' : 'day'"`.
- It is plain JavaScript, since a Vite config loads it in Node, which refuses TypeScript from inside `node_modules`.

`waitForFonts(faces)` resolves once each face is in, or after `FONT_WAIT_MS`, 1.5 seconds, and never rejects. Draw the app in its `then`, and let `index.html` show the app's wordmark until then, so the page is never blank: `#root:empty::before { content: 'Shop'; … }`.

```tsx
void waitForFonts(['500 1em "Cormorant Variable"', '400 1em "DM Sans Variable"']).then(() => createRoot(root).render(<App />));
```

Each face's `@font-face` must already be in a stylesheet the page has, or there is nothing to wait for; the console says so. It asks with `document.fonts.load`, since WebKit's `document.fonts.check()` answers true for a face not yet loaded.

#### The name before the code, in one picture or two

The name `index.html` draws before the code loads stands where the first screen will want it, and the sign-in gate holds the same picture (its `placeholder`, with `waitForFirstDraw`) until that screen draws whole. Where that is depends on whether the person was signed in, and the page knows before its first paint: `firstPaint`'s script sets `data-signed-in-before` on `<html>` when the gate remembers this browser as signed in, from the same record the gate reads. Pick one of two ways by where the signed-in screen draws the name:

- **One picture**, for an app whose signed-in screen does not show its name, as Getter's: the name where the signed-out home page draws its title, and the finished screen replaces it whole. One `#root:empty::before` rule, and nothing more; the gate's `whileReturning` defaults to the `placeholder`.
- **Two pictures**, for an app whose signed-in screen shows the name in a bar, as Neighbors': the name where the home page draws it for everyone else, and where the bar draws it for a browser signed in last time, so it never jumps from the middle to the bar. `whileReturning` is the second rule's React twin, the name in the bar alone, drawn while the provider loads and until the first screen draws.

```css
html:not([data-signed-in-before]) #root:empty::before { content: 'Neighbors'; display: block; padding-top: 20vh; text-align: center; font: 700 2.5rem/1 'Figtree First Frame', sans-serif; }
html[data-signed-in-before] #root:empty::before { content: 'Neighbors'; display: block; padding: 12px 16px; font: 600 1rem/1.25rem 'Figtree First Frame', sans-serif; }
```

```tsx
<SignInGate provider={provider} placeholder={<HomeName />} whileReturning={<BarName />} signedOut={<Home />} updateLine={{ scheme: null }} waitForFirstDraw>
```

- The mark comes only with `firstPaint`; an app with a head script of its own sets it there, from `localStorage['app-kit.signedIn'] === '1'` unless `sessionStorage['app-kit.heldForSignIn'] === '1'` (a Mac or iPhone window loading again for the provider's renewal in the middle of a sign-in, which keeps the signed-out picture until the app draws), or takes `firstPaint`, whose `choose` and `variables` cover a scheme of its own.
- A browser signed in somewhere else since, or with storage blocked, gets the signed-out picture, then the bar, as before. The local run with no sign-in provider never remembers a sign-in, so it always shows the signed-out picture.
- Never `whileReturning={null}`: it leaves the page blank while sign-in loads.
- `index.html` has no body tags: the element the name is drawn on is the first thing after the head, and its own tag makes the body. With a `<body>` before it, Chromium starts painting once the body exists, and when it stops reading the page between the two tags, on a busy computer or where the network splits the page, it paints the body's paper with no name on it. Without one, the parser makes the body and puts the root in it in one step, so no frame comes between them; a script tag left in that spot goes into the head. A comment there saying why holds no tag markup, since Vite's injection finds tags inside comments too.

```html
  </head>
  <div id="root"></div>
  <script type="module" src="/src/main.tsx"></script>
</html>
```

- `web/e2e/first-frame.e2e.ts` holds it on the kit's fixture in a hidden Chromium and the kit's hidden WebKit: each reload is held just before the root, with no body yet, and then on its scripts; reloaded signed in, the name before the code, the gate's and the bar's are the same pixels. An app's own test reloads with `watchFrames`, `holdBeforeRoot` and its scripts held, as that test does; `expectSteady` counts the name before the code as drawn, though a face with `font-display: block` still loading holds it invisible.

The wordmark itself needs its font before the app's stylesheet arrives, since the browser asks for a font file only when a stylesheet names it, and fontsource's faces use `font-display: swap`, so the wordmark first draws in Helvetica and changes a moment later. `firstPaint`'s `font` gives the wordmark a face of its own that is never drawn in a fallback:

```ts
firstPaint({ schemes, font: { family: 'Figtree First Frame', file: 'figtree-latin-wght-normal.woff2' } }),
```

```css
#root:empty::before { content: 'Finances'; font: 600 2rem 'Figtree First Frame', 'Figtree Variable', 'Helvetica Neue', Helvetica, sans-serif; }
```

- `file` is the woff2 by the name it has before the build, as the app's stylesheet package names it: for `@fontsource-variable/figtree`, `figtree-latin-wght-normal.woff2` covers Latin letters. Vite builds it as `assets/figtree-latin-wght-normal-<hash>.woff2`.
- In a build, each page whose HTML names `family` gets, at the start of its head, `<link rel="preload" as="font" type="font/woff2" crossorigin>` for the built file, so the file is asked for before the stylesheet, and once: the bare `crossorigin` is what a font's own fetch uses, and without it the browser fetches it twice. Beside the first frame's style it gets an `@font-face` named `family` on that same file, with every descriptor of the stylesheet's own face for it (the weight range, `unicode-range`, the `woff2-variations` format) and `font-display: block`.
- `family` is a name of its own, never the stylesheet's: a face sharing the stylesheet's family loses to the stylesheet's later face, drawn with `swap` (the browser checks faces newest first). The build fails when the file is not in it, when no built stylesheet's face uses it, or when `family` is the stylesheet's own.
- On a slow network the wordmark shows nothing for up to about three seconds, the browser's block period, rather than Helvetica; after that it draws in the next family named. A page served by Vite's dev server gets neither tag, since there is no build to name the file, so there the wordmark draws as before.
- `web/e2e/pieces.e2e.ts` holds it in a hidden Chromium against the fixture's `wordmark.html`: the file is asked for while the stylesheet is held, the wordmark shows no mark while the stylesheet's own face is in and the file is held, it draws once the file arrives, and the file is fetched once.

### A request sent as the page is left

`request` waits for the sign-in provider's token before it sends, and a page being left may be gone before the token arrives, so what it sent never leaves: a deleted item is back on the next load. Marked `keepalive`, a request starts at once, with the token the provider holds now, and goes on after the page is gone:

```ts
const send = () => void request(`/api/tasks/${id}`, { method: 'DELETE', keepalive: true });
window.addEventListener('pagehide', send);
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && send());
```

- Send on the page being hidden as well as on `pagehide`: iOS fires no `pagehide` when an app is swiped away. A send on both reaches the server twice, so it must be one the server takes twice.
- A token that expired while the phone slept is not sent, and the session cookie holds the same expired token, so the server refuses it; the retry then waits for a fresh token, which works while the page is still open. A page already gone loses that request, and the console says a keepalive request went without a token.
- The browser holds all keepalive requests in flight to 64 KB of body between them; over that it refuses the request, which fails as one the server never answered does.
- A provider gives that token through `tokenNow()` on its session; the Clerk adapter and the stand-in have it.

### A read while the page is being left

A page that is reloaded or left still runs until the next one arrives. Safari cancels its requests as the leaving starts, and refuses any it starts after that, logging "due to access control checks" as an error. `request` fails then as it does with no answer, status 0, and the server-unreachable line stays away. A read the app starts by itself, on a timer, asks `pageLeaving()` first and waits while it is true:

```ts
function readLater(ms: number): void {
  setTimeout(() => (pageLeaving() ? readLater(1000) : void load()), ms);
}
```

- It answers only once `reloadOnFailedLoad()` has been called, which starts the watching; before that it is always false.
- A page can stay after all, as when the person answers Stay to a warning. It is false again at their next click or key press, or after a minute without one. A server that is down by then gets its line from the next request that fails.
- Hold only reads. Work to save goes at once, with `keepalive` (above).
- The window of an app that loads another address itself is not always told the page is being left, so there a cancelled read may still show the line.

### Notifications on the Home Screen

`webPushState`, `turnOnWebPush`, `turnOffWebPush` and `startWebPush` from `app-kit/web` for the page, `pushWorker` from `app-kit/web/push/vite` for the worker, and `sendWebPush` from `app-kit/web/push/server` for the server. Together they give Web Push to a web app on a phone's Home Screen, on an iPhone with iOS 16.4 or later and on Android. The server sends through each browser's own push service, Google's for Chrome, Apple's for Safari and Mozilla's for Firefox, with no account at any of them. A Tauri app's iPhone build has the kit's iPhone notifications instead, and in its window this part says `unsupported`.

#### The key pair

Each app has one key pair, made once and kept: a new one stops every phone's subscription, and each phone subscribes again at its next start. Make it with:

```sh
bun -e "const { makeWebPushKeys } = await import('app-kit/web/push/server'); const k = makeWebPushKeys(); console.log('WEB_PUSH_PUBLIC_KEY=' + k.publicKey + '\nWEB_PUSH_PRIVATE_KEY=' + k.privateKey)"
```

Keep both in 1Password and set them on the server, with `WEB_PUSH_CONTACT`, a `mailto:` or `https:` address the push services can reach the app's owner at. Apple refuses one at localhost, and the server half refuses it too. With any of the three missing, the server sends nothing.

#### The worker

The Vite plugin serves the kit's worker at `/push-worker.js`, from the dev server and in the build:

```ts
import { pushWorker } from 'app-kit/web/push/vite';

export default defineConfig({ plugins: [react(), pushWorker()] });
```

The worker shows each push as a notification and opens its page on a tap: it brings forward a window of the app it controls and moves it there, or opens one. It never calls `skipWaiting` or `clients.claim`, so a new version takes over at the next launch and never under an open page. It has no fetch handler, so it never answers for the page, and the new-deploy line and the crash reload work as they do without it. `serveBuiltPage` sends it with `no-cache`. An app that opens with no network has the kit's offline worker, which takes this one in by itself ("An app that opens with no network", below).

An app with a service worker of its own keeps it. It takes the kit's in with `importScripts('/push-worker.js')`, and with vite-plugin-pwa that is workbox's `importScripts: ['push-worker.js']`. It then passes `ownWorker: true` to the page's calls, which take the app's worker. Without that option they register the kit's, which would replace the app's.

#### The page

```ts
import { request, startWebPush, turnOffWebPush, turnOnWebPush, webPushState, type WebPushOptions } from 'app-kit/web';

const push: WebPushOptions = {
  publicKey: async () => (await request<{ key: string }>('/api/push/key')).key,
  register: (subscription) => request('/api/push/subscriptions', { method: 'POST', body: JSON.stringify(subscription) }),
};

startWebPush(push); // after sign-in, at every start

// In Settings, straight from the switch's click handler:
const state = await turnOnWebPush(push);
// and to turn them off, and before signing out:
await turnOffWebPush({ forget: (endpoint) => request('/api/push/subscriptions/forget', { method: 'POST', body: JSON.stringify({ endpoint }) }) });
```

`webPushState()` asks the person nothing and says what Settings shows:

| State | What it means | What Settings shows |
| --- | --- | --- |
| `needs-home-screen` | An iPhone or iPad browser tab. Web Push there is only for an app opened from the Home Screen. | The steps below. |
| `off` | It can be turned on. | The switch, off. |
| `on` | This phone has a subscription. | The switch, on. |
| `denied` | The person said no. Only the phone's settings can change it. | Where in the phone's settings to allow it. |
| `unsupported` | This browser has no Web Push, or this is a Tauri app's window. | Nothing. |

`turnOnWebPush` asks for permission first, with nothing awaited before it, so call it straight from the tap: iOS asks the person only while a tap is fresh, and without one it answers no without asking. It then subscribes with the app's public key and gives the server the subscription. It returns the state it ends in, and throws when the browser or the server fails, for the app to say so.

`startWebPush` registers the worker, and when notifications are on it gives the server this phone's subscription again. That lets the server keep when it last heard from each phone. It subscribes afresh when Safari dropped the subscription while permission stayed on (Safari tells nobody), or when the app's key changed. When the server answers 409, the subscription belongs to another account: someone signed out without turning notifications off. The page then drops that subscription and gives a fresh one, once. A start asks the person nothing and never throws.

`turnOffWebPush` unsubscribes and has the server forget the phone, and a start then leaves it off until the person turns it on again. Call it before signing out too, so the next person on the phone never gets the last one's notifications.

#### Getting onto the Home Screen on an iPhone

An iPhone has no install prompt, and Safari gives Web Push only to a site opened from the Home Screen, so Settings in a Safari tab (`needs-home-screen`) says how to put it there. Following Apple's iPhone guide for iOS 26 and later:

1. Tap the Page Menu button (the three dots), then Share. With the Bottom or Top tab layout, tap the Share button instead.
2. Scroll down the list and tap Add to Home Screen. If it is not there, tap Edit Actions at the bottom and add it.
3. Leave Open as Web App on, and tap Add.
4. Open the app from its new icon on the Home Screen, sign in there, and turn notifications on in Settings.

The app on the Home Screen keeps its own cookies apart from Safari's, so the person signs in again there. Only then, from a tap on the switch, does the app ask for permission. The app needs a manifest with `display: standalone`, as `rules/mobile-apps.md` lists.

On Android, Chrome takes back notification permission from sites people rarely visit, but not from installed web apps, so an Android person installs the app from Chrome's menu (Install app, or Add to Home screen) before turning notifications on.

#### The subscriptions table

The server keeps one row per phone, under the person it belongs to. Its endpoint, the address the push service gave the phone, is unique. A phone's subscription is refreshed only by the person whose row it is, so nobody who learns another person's endpoint can move that phone's notifications to their own account. `test/web-push-table.test.ts` runs the two blocks below against Postgres.

```ts
// The subscriptions table, in the app's Drizzle schema.
import { pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core';

export const webPushSubscriptions = pgTable('web_push_subscriptions', {
  id: serial('id').primaryKey(),
  userId: text('user_id').notNull(),
  endpoint: text('endpoint').notNull().unique(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  seenAt: timestamp('seen_at', { withTimezone: true }).notNull().defaultNow(),
});
```

```ts
// Keeping a phone's subscription for the person signed in, and forgetting it.
import { and, eq, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type { WebPushSubscription } from 'app-kit/web/push/server';
import { webPushSubscriptions } from './schema';

type Database = PgDatabase<PgQueryResultHKT>;

/** False when the endpoint is another account's: the route answers 409, and the page subscribes afresh. */
export async function keepWebPushSubscription(db: Database, userId: string, subscription: WebPushSubscription): Promise<boolean> {
  const { endpoint, keys } = subscription;
  const [row] = await db
    .insert(webPushSubscriptions)
    .values({ userId, endpoint, p256dh: keys.p256dh, auth: keys.auth })
    .onConflictDoUpdate({
      target: webPushSubscriptions.endpoint,
      set: { p256dh: keys.p256dh, auth: keys.auth, seenAt: sql`now()` },
      // Only the person whose row it is refreshes it; anyone else gets no row back.
      setWhere: sql`${webPushSubscriptions.userId} = ${userId}`,
    })
    .returning({ id: webPushSubscriptions.id });
  return row !== undefined;
}

/** Forgets a phone, only the caller's own. */
export async function forgetWebPushSubscription(db: Database, userId: string, endpoint: string): Promise<void> {
  await db.delete(webPushSubscriptions).where(and(eq(webPushSubscriptions.endpoint, endpoint), eq(webPushSubscriptions.userId, userId)));
}
```

The routes read the person from the session, never from the body. They check the body's shape: an endpoint `isPushService` (from `app-kit/web/push/server`) accepts, which is one at Google's, Apple's, Mozilla's or Microsoft's push service, and both keys. Since the page sends the endpoint, a route that kept any address would have the server POST wherever a signed-in caller chose; `sendWebPush` also refuses one, and never follows a redirect. They answer `/api/push/key` with `webPushConfig()?.publicKey`, a kept subscription with 204, and one `keepWebPushSubscription` refused with 409.

A success from a push service is not proof a phone shows anything: Apple's has been seen answering one for phones that will never show a notification. So `seenAt` is the app's own record of whether a phone still has the app. A good start is to show "last checked in" beside each phone in Settings, and to forget a phone not seen in 60 days. The kit removes nothing by age.

#### Sending

```ts
import { sendWebPush } from 'app-kit/web/push/server';

const rows = await db.select().from(webPushSubscriptions).where(eq(webPushSubscriptions.userId, parentId));
const result = await sendWebPush(
  rows.map((row) => ({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } })),
  { title: 'Sam asked for more time', body: '30 minutes of Minecraft', url: '/requests/7', tag: 'requests' },
  { origin: 'https://app.example.com', ttlSeconds: 4 * 60 * 60, icon: '/icon-192.png' },
);
for (const endpoint of result.gone) await db.delete(webPushSubscriptions).where(eq(webPushSubscriptions.endpoint, endpoint));
```

The payload has the iPhone notifications' fields in their alert form, so one message goes to both kinds of phone: `title`, `body`, `url` (the page a tap opens, on the app's own site; anything else opens its root), `tag` (a newer one with the same tag replaces the older, and still sounds), `quiet` and `badge` (the number on the app's icon; 0 clears it). A badge alone is for the iPhone app only. Every web push must show something, since Safari removes a subscription after three that show nothing, so TypeScript refuses a web payload with no title.

It goes in Apple's declarative form, which Safari on iOS 18.4 and later shows with no code running, so it can never count as one that showed nothing. Everywhere else the kit's worker reads the same message and shows it, always inside the push's own lifetime. A send is marked high urgency, so a phone saving power still gets it now; a quiet one is normal. Each push service's signed token is kept for an hour, as Apple asks.

`result` is `{ sent, gone, failed }`. `gone` holds the endpoints a push service says will never work again (404, 410, and Apple's 400 BadDeviceToken), for the app to delete. Anything else is a failure, logged with the service's answer and the endpoint cut short. A failure includes Apple's 403 VapidPkHashMismatch, a key that is not the one the phone subscribed with: fixing the key brings those phones back, so they are not removed. A send that has not been answered in 15 seconds counts as failed. A message over 3,993 bytes, which push services refuse, throws, and so does a `ttlSeconds` under 1.

#### What it cannot do

- `quiet` keeps a notification silent on Android only. Safari on an iPhone has no silent notifications.
- With the app already open in the background on an iPhone, a tap on a notification can bring the app forward without opening the notification's page (WebKit bug 282935, still open on iOS 27). A tap with the app closed opens its page.
- Safari never says when it drops a subscription, and no browser sends the server a new one by itself. The check-in at each start is how the server learns, so a phone that never opens the app is never heard from again.

### Undo after a removal or a change

A removed or changed item leaves one line in its own slot, at the height its row had: what happened, in the row's quiet tone, and Undo (the Undo Row Studies page, https://share.worktron.com/1FJerlzg8s6SMah0, option A). Nothing below it moves. The server keeps what it needs to put the item back for ten minutes unless the app sets its own time, so the line comes back in the same slot after a reload and Undo still works; once the time is up a clock in the server finishes the act for good, such as deleting the removed item, and the line says it can no longer be undone. Two halves: `UndoRow` in `app-kit/web`, and `undoable` in `app-kit/web/undo/server`, with its table in `app-kit/web/undo/table`.

The removal or change is written at once, never held back in the page, since a held-back write is lost or forced through by a reload. A removal is a soft one, a column the app's own table keeps; the kit's record says who did what to which item, its words, until when, and, for a change, what it replaced. Each kind of act names how it is undone and how it is finished; the kit decides who may undo it and until when, and runs each in one transaction.

```ts
// The app's schema, with the kit's undo table beside its own.
import { pgTable, text, timestamp } from 'drizzle-orm/pg-core';
export { undoActs } from 'app-kit/web/undo/table';

export const tasks = pgTable('tasks', {
  id: text('id').primaryKey(),
  personId: text('person_id').notNull(),
  title: text('title').notNull(),
  status: text('status').notNull().default('open'),
  removedAt: timestamp('removed_at', { withTimezone: true }),
});
```

`bunx drizzle-kit generate` then writes the table into the app's own migrations, and `openDb` runs them, as any table of the app's.

```ts
// The undo server half: how each kind of act is undone, and finished once its time is up.
import { and, eq, isNotNull } from 'drizzle-orm';
import { undoable } from 'app-kit/web/undo/server';
import { db } from './db';
import { tasks } from './schema';

export const undo = undoable({
  db,
  kinds: {
    'remove-task': {
      undo: async (tx, act) => {
        const back = await tx.update(tasks).set({ removedAt: null }).where(and(eq(tasks.id, act.itemId), isNotNull(tasks.removedAt))).returning();
        return back.length > 0 ? 'undone' : 'changed';
      },
      finish: (tx, act) => tx.delete(tasks).where(and(eq(tasks.id, act.itemId), isNotNull(tasks.removedAt))),
    },
    'mark-done': {
      keepMs: 60 * 60_000,
      undo: async (tx, act) => {
        const { status } = act.before as { status: string };
        const back = await tx.update(tasks).set({ status }).where(and(eq(tasks.id, act.itemId), eq(tasks.status, 'done'))).returning();
        return back.length > 0 ? 'undone' : 'changed';
      },
    },
  },
});
```

```ts
// The app's routes: each removal or change records its act in the same transaction, and the list sends the open acts.
import { Hono } from 'hono';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { UNDO_PATH } from 'app-kit/web/undo/server';
import { db } from './db';
import { tasks } from './schema';
import { personOf } from './sign-in';
import { undo } from './undo';

export const api = new Hono();

api.get('/api/tasks', async (c) => {
  const personId = personOf(c);
  const open = new Map((await undo.open(personId, 'remove-task')).map((act) => [act.itemId, act]));
  const rows = await db.select().from(tasks).where(eq(tasks.personId, personId));
  return c.json(rows.filter((row) => !row.removedAt || open.has(row.id)).map((row) => ({ ...row, removed: open.get(row.id) ?? null })));
});

api.delete('/api/tasks/:id', async (c) => {
  const personId = personOf(c);
  const { act } = await c.req.json<{ act: string }>();
  const recorded = await db.transaction(async (tx) => {
    const [task] = await tx.select().from(tasks).where(and(eq(tasks.id, c.req.param('id')), eq(tasks.personId, personId)));
    if (!task) return null;
    await tx.update(tasks).set({ removedAt: sql`now()` }).where(and(eq(tasks.id, task.id), isNull(tasks.removedAt)));
    return undo.record(tx, { id: act, personId, kind: 'remove-task', itemId: task.id, words: `Removed ${task.title}.` });
  });
  return recorded ? c.json(recorded) : c.json({ error: 'There is no such task.' }, 404);
});

api.post('/api/tasks/:id/done', async (c) => {
  const personId = personOf(c);
  const { act } = await c.req.json<{ act: string }>();
  const recorded = await db.transaction(async (tx) => {
    const [task] = await tx.select().from(tasks).where(and(eq(tasks.id, c.req.param('id')), eq(tasks.personId, personId)));
    if (!task) return null;
    await tx.update(tasks).set({ status: 'done' }).where(eq(tasks.id, task.id));
    return undo.record(tx, { id: act, personId, kind: 'mark-done', itemId: task.id, words: `Marked ${task.title} done.`, before: { status: task.status } });
  });
  return recorded ? c.json(recorded) : c.json({ error: 'There is no such task.' }, 404);
});

api.route(UNDO_PATH, undo.routes(personOf));
```

The server's `listen` stops its clock with the database: `onStop: async () => { await undo.stop(); await db.close(); }`.

The page draws the line in the slot, with the row's height and whether the keyboard was on it read as it goes:

```tsx
const remove = (task: Task) => (event: MouseEvent<HTMLButtonElement>) => {
  const row = event.currentTarget.closest('li')!;
  const act = { id: crypto.randomUUID(), words: `Removed ${task.title}.` };
  const pending = request(`/api/tasks/${task.id}`, { method: 'DELETE', body: JSON.stringify({ act: act.id }) })
    // The server's record carries endsAt, for the line to say when its time is up.
    .then((recorded) => setRemoved((now) => (now[task.id] ? { ...now, [task.id]: { ...now[task.id], act: recorded as UndoLineAct } } : now)));
  setRemoved((now) => ({ ...now, [task.id]: { act, pending, height: row.offsetHeight, takeFocus: row.contains(document.activeElement) } }));
};

// In the list, in the task's own slot: the line just drawn, or the one the list route sent after a reload.
removed[task.id] ? <UndoRow {...removed[task.id]} onUndone={reload} />
  : task.removed ? <UndoRow act={task.removed} onUndone={reload} />
  : <TaskRow task={task} onRemove={remove(task)} />
```

- **The line.** "Removed Dish soap." and Undo, a word in the accent, in a `ListItem` (`component` for another element, `sx` for the app's own row shape over the kit's). Given `height`, it holds that height and drops the kit's own padding, so a row shorter than the kit's 48 pixels stays its height. Its words come from the app, and the server's record keeps them, so the line after a reload says the same; the kit adds the rest, from `UNDO_WORDS`, so every app says the same thing.
- **Undo.** It waits for `pending`, the removal still on its way, since an undo that arrives first finds nothing. A removal the server refused (a 4xx) changed nothing, so the line hands the row back at once through `onUndone`, Undo pressed or not, and logs why. One whose answer was lost (the server unreachable, or a 5xx) may have been written, so the line stays and logs that; Undo then asks the server, and when it has no such act (never written, or finished since) the line claims neither, says "Not undone: the server has no record of it." with Try again, and calls `onUndone`, for the app to draw the list again from the server. It then sends `POST /api/undo/<act id>` through `request` and says Undoing… until the answer: undone calls `onUndone`, for the app to draw its row again; the server not answering says so with Try again; an item changed since (another device put it back, or changed it again) says "Not undone: it was changed since." with no Undo.
- **The keyboard.** The line takes the keyboard, onto Undo, only when `takeFocus` says the removed row had it, so Enter puts it back; never after a reload, and never from anywhere else. Undo's accessible description is the line's words. The kit takes no key: ⌘Z is the browser's own undo in text fields. An app with keys of its own calls `undo.undo` through its route.
- **The end.** Once `endsAt` passes, the line says "… It can no longer be undone." and loses Undo, but only once the pointer and the keyboard have left it, so nothing changes under either. It marks itself `data-undo-due="true"` then, for a test to wait on. The next load leaves the line out.
- **The route's answers.** 200 `{ state: 'undone' }`, also for an act already undone; 409 `changed`; 410 `ended`, before the clock has finished it; 404 for an act that is not there or is another person's, which the line takes as ended too, since the clock deletes an act once it has finished it; 401 when `personOf` gives no one.
- **The record.** `record(tx, { id, personId, kind, itemId, words, before })` runs inside the app's own transaction. The id is the page's, so a removal sent twice records one act; the same id for another person, kind or item, or for an act already undone or past its time, throws, so the app's write rolls back rather than leave an item removed that nothing can undo or finish. An item id names one item for its kind, whoever acts on it, as the kind's own `undo` and `finish` take it. `open(personId, kind?)` lists a person's acts still undoable, oldest first, as `{ id, kind, itemId, words, endsAt }`.
- **An undo before its removal.** An undo that finds no act by its id leaves a marker under that id, so a removal still on its way, its answer lost, refuses when it arrives and rolls back instead of landing after the page drew the list again; the clock forgets the marker after ten minutes.
- **One item at a time.** Recording an act and the clock finishing an older act on the same item each hold that item, by a Postgres advisory lock on its kind and id, until their transaction ends, so a removal from another tab landing as the clock runs is either seen by the clock or waits for it.
- **The clock.** `undoable` starts it at once, every minute (`clockMs`), so there is no step to forget. Each run finishes every act whose time is up with its kind's `finish`, each in its own transaction, and forgets the acts already undone without it. An act whose item has a later act of the same kind still open, as when it was removed again after an undo or from another tab, is forgotten without its `finish` too, since the later act's own end finishes it. A `finish` that throws is logged and left for the next run. It logs `undo: finished 3 acts whose time was up`. An undo and the clock never both act on one act: each claims it with one conditional write first, the undo setting `undone_at` only while it is unset and the time is not up, the clock deleting the record only while `undone_at` is unset and the time is up, and Postgres holds the row until that transaction ends, so whichever comes second finds nothing to do.
- **What `finish` checks.** That the item is still removed, as the example's `isNotNull(tasks.removedAt)` does: it may have been put back another way since.
- **Renaming or dropping a kind.** The record keeps the kind's name, so a build without that name can neither undo nor finish the acts already recorded under it: Undo answers `ended`, and the removed item is never deleted. Keep the old name in `kinds` beside the new one, with the same `undo`, `finish` and `keepMs`, record under the new one only, and have a list route that asks `open` for one kind ask for both. The clock looks for a later act on the same item by kind, so it does not see one under the new name, as when another tab removes the item again after the deploy: the old name's `finish` first looks in `undoActs` for an act of the new kind on that item that is not undone and whose `endsAt` is still ahead, and leaves the item to it when there is one. Do the same for a kind you drop, with nothing recording it. Take the old name out in a later deploy, once its time (ten minutes, or its `keepMs`) and a minute for the clock have passed since the last server that recorded it stopped. When acts past their time are of a kind `kinds` does not have, the clock leaves them as they are and logs `undo: 3 acts of the kind "remove-task" are past their time and left unfinished: this build has no kind by that name`, each kind once per start: put the name back, and the next run finishes them. While a deploy has two builds running, one can log a kind the other is about to finish.
- **What it does not do.** No trash screen of things removed earlier, no step history with redo (an editor's ⌘Z), and nothing in another service, such as an email archived in Gmail, whose way back stays the app's own.

`test/undo-server.test.ts` holds the server half on Postgres, `test/undo-readme.test.ts` runs the three blocks above as they are, `test/undo-row.test.tsx` the line, and `web/e2e/undo.e2e.ts` a grocery list in the fixture (`undo.html`) in Chromium. Needs `hono` and the Postgres piece's drizzle-orm.

### An app that opens with no network

`useOfflineCopy` and `openedFromCopy` from `app-kit/web` for the page, and `offlineCopy` from `app-kit/web/offline/vite` for the worker. After one visit, the app opens from a copy kept on the device when its server does not answer: in a browser tab, on a phone's Home Screen and in a Mac app's window. The app's data is not in it: that is the app's to keep, as with `savedCopies` above, whose copies are deleted at sign-out.

Turn it on in two places. The Vite plugin is given the app's addresses that open without a network, as exact paths, each of which the server answers with the app's one index page:

```ts
import { offlineCopy } from 'app-kit/web/offline/vite';

export default defineConfig({ plugins: [react(), offlineCopy({ pages: ['/', '/account'] })] });
```

The hook goes in the component that draws the app, inside the sign-in gate and the error boundary that would catch its crash:

```tsx
import { openedFromCopy, useOfflineCopy } from 'app-kit/web';

function Screens() {
  useOfflineCopy();
  // …
}
```

What is kept, and when:

- The page keeps the copy itself, once it has drawn, so a build that crashes as it opens never becomes the copy. It keeps its own index page, and the built files, fonts and Clerk scripts it loaded; the code of a screen opened later is added when it loads. A screen never opened on this device is not there offline.
- There is one copy per build. A new build's is whole before the older one is deleted, so a page closed partway leaves the copy from before. A tab still open on the older build then loads a screen it had not opened from the server, as with no copy, and `reloadOnFailedLoad` reloads it once when a deploy removed that code. When the server already serves another build than the one running, nothing is kept until that build's own page has drawn.
- The first visit keeps it, and the next page load can come from it.

What the worker answers, and what it leaves alone:

- A page load at one of `pages`, and Clerk's scripts (`/npm/@clerk/` on Clerk's host): the network first. The copy answers when the network fails, when a proxy answers 502, 503 or 504 for a server that is down, or when nothing has answered in five seconds.
- A file the build made, under `/assets/`: the copy first, since its name says what it holds. So a page from the copy never waits for its own code, or gets a 404 for it after a deploy. The worker knows the files of the build it came with: until every window has closed once after a deploy, it asks the network first for the newer build's files, and takes them from the copy when no answer comes. A file the app puts in `public/assets/` itself keeps its name when a deploy changes it, so that one comes from the network first.
- Everything else goes to the network untouched, the app's API and the page's own looks for a newer build included, so the new-deploy line and the crash reload work as they do without it. In a browser whose static routes for service workers take a `not` rule (Chrome 127, Safari 27), the worker is not even asked about those requests, and so a request sent with `keepalive` as its page leaves still reaches the server: Chromium loses one that has to ask a worker first, and an older Chrome still does. Firefox has no static routes and loses none (tried in Firefox 157).
- It never calls `skipWaiting` or `clients.claim`, so a new version of it takes over at the next launch and never under an open page.

A page opened from the copy has `data-from-copy` on its `<html>` element from its first frame, for the app's styles, and `openedFromCopy()` says the same in code. It asks the server at once; while there is no answer `useServerReachable` is false and `ConnectionLine` shows, and as soon as there is one, `onReconnect` is called and a page that uses `useNewBuild` looks for a newer build.

With Clerk, a page with no connection waits 10 to 16 seconds while Clerk tries its own servers, then opens signed in from Clerk's cookie. `usePerson()` has the person's `id` then, and `null` for their email and name, which only Clerk's servers have, so an app that shows either shows the one it saved. The kit does not renew that cookie without a connection (see "An app built on it"): the next open with one does.

With notifications too (`pushWorker()` among the plugins), nothing more is needed. One site has one worker, so the offline worker takes the notification worker in, and `startWebPush` and `turnOnWebPush` register the offline one. A phone that had the notification worker alone keeps its subscription, and gets the offline one once every window of the app has closed. An app with a service worker of its own, such as vite-plugin-pwa's, does not take this part: the two would replace each other.

To take it off, remove the plugin and leave the hook for a while: on each device, the next page to draw deletes the copy, and the worker left behind then only passes requests on.

What it cannot do:

- A Tauri app's iPhone window has no service worker unless the app limits which sites it can open (Apple's app-bound domains), so there it does nothing and the console says so. The same app on the Home Screen has it.
- Safari deletes what a site stored after seven days of Safari use without a tap or key press on the site. An app on the Home Screen is not affected.
- It needs `https`, or localhost, as every service worker does, and the server must send `/offline-worker.js` to be asked for again each time, as `serveBuiltPage` does.

The console says what was decided in lines starting `[offline copy]`: what was kept, what was not and why, and, from the worker, why a page opened from the copy.

## extension/: the extension kit

`app-kit/extension`: what every browser extension of ours ships with. `rules/extensions.md` is its list. The worker files are plain JavaScript Chrome loads with no build step; the rest is TypeScript run by Bun on the Mac.

| Piece | Where | What it does |
| --- | --- | --- |
| Self-reload | `extension/worker/self-reload.js` | An extension loaded unpacked from its checkout reloads itself when the checkout's commit changes, when a file it loads is deleted, or, for a built folder, when the build on disk changes. A listed file still missing after that reload is named in the worker's console, and the worker runs. A Web Store install never does. |
| Build identity | `extension/worker/build.js` | The version and the commit the worker loaded from, as `0.1.0-src (abc1234)`, and a record in `storage.local` of when this profile first ran that build. |
| Account identity | `extension/worker/account.js` | The profile's signed-in account from `chrome.identity.getProfileUserInfo`, with `identity.email` an optional permission asked for when a feature needs it. |
| Jobs on a clock | `extension/worker/alarms.js` | Work on a clock runs on `chrome.alarms`, which survive Chrome stopping the worker, unlike `setInterval`, one run at a time, with a record of each run in `storage.local`, a time limit on the run and on each request, and an error kept when the job has gone quiet. See below. |
| Recorded errors | `extension/worker/errors.js` | The worker's uncaught errors, each with its time and build, kept in `storage.local`. |
| Toolbar icon in dark mode | `extension/worker/toolbar-icon.js`, with `color-scheme.html`, `color-scheme.js` and `color-scheme-tab.js` | `toolbarIconFollowsMode()` shows the light copies of the toolbar icons, which `app-kit icons render --toolbar-color` draws, while Chrome's toolbar is dark, and the manifest's own while it is light, following Chrome's own Light, Dark or Device setting and the Mac's appearance. Needs the `offscreen` permission, `scripting` too when the extension reaches websites (neither warns at install), and `color-scheme.js` in the extension's own pages. See below. |
| Showing a link | `extension/worker/show.js` | `showLink(url)` brings forward a tab already showing the address, raising its window, before it opens a new tab, as the extensions rule asks. Needs the `tabs` permission or access to the sites it shows. See below. |
| Native port | `extension/worker/port.js` | The worker's port to a native host, which reconnects, says hello with its build, answers the host's status question with its build, commit and errors, and answers every other request: with the extension's reply, a refusal when it has none, or the error it threw, so no caller waits out the host's timeout. |
| Never-sent Amazon requests | `extension/worker/amazon-never-sent.js` | `refusal(method, path, body)` gives the reason a request to www.amazon.com is never sent, or null: checkout, placing an order, payment, addresses, sign-in and changes to subscriptions, in the path, the query or the body, however the body is encoded. See below. |
| Native host | `app-kit/extension/host` | The host Chrome starts: it serves a unix socket for callers on the Mac (a command line, an MCP server, a server) and relays their requests to the extension. Also the client callers use, the status they read, the extension's ID from its key, and the manifest that tells Chrome about the host. |
| Install command | `app-kit extension install-host` | Tells Chrome about the native host: a launcher that runs it with Bun's absolute path, and the manifest Chrome reads, naming the extension's ID from its key. |
| Status command | `app-kit extension status <socket>` | Prints what the host says: whether the extension is connected, its build, its commit and its kept errors; when nothing is connected, why and the fix. |
| Plain look | `extension/look.css`, copied as `look.css` | The plain look for a popup or an options page, plain CSS with no build step: the look's colors as CSS variables, light and dark by the system's setting, written from the tokens file as it is copied, and the kit's rules for its pieces and controls. |
| Harness | `app-kit/extension/harness` | Loads the real extension in a hidden Chromium from a scratch git checkout, with its native host, for the extension's own tests: fire an alarm, whether the worker is running or stopped, commit, wait for the reload, stop the worker as Chrome does when it is idle, set the light or dark mode its hidden page sees, count tabs. Its Chromium runs from a copy kept out of the Dock (`app-kit/testing/playwright-dock`), so a test run flashes no icon. |
| Chrome stand-in | `app-kit/extension/testing/chrome` | An in-memory `chrome` for an extension's unit tests, with the network refused unless the test answers it. See below. |
| Host test helper | `app-kit/extension/testing/host` | Runs a native host the way Chrome does, with the test as the extension answering as the kit's port does, for the host's own tests. |
| Layout check | `app-kit/extension/layout` | `layoutProblems(folder)` says what is wrong with where the extension's manifest sits, and is empty when it is at the root of its git checkout. See below. |
| Store listing check | `app-kit extension listing`, `app-kit/extension/listing` | Holds the extension's Chrome Web Store listing, `store-listing.md` beside the manifest, to the manifest, and lists the steps only the owner can take in the Store's dashboard. See below. |

An extension's `manifest.json` sits at the root of its repository, and its paths point into a folder for the code, so Chrome's Load unpacked takes the checkout itself, the main one, which follows main:

```
manifest.json          "service_worker": "extension/worker.js", pages and icons under extension/
extension/worker.js
extension/kit/         the kit's copied files
extension/icons/
src/host.ts            the native host, when there is one
```

Two things need it there. The owner is told to load the checkout and picks its top folder, so a manifest in a subfolder means picking the wrong folder. And the kit's self-reload reads the commit from `.git` under the extension's own root: loaded from a subfolder, it finds no `.git`, never sees a new commit, and every profile keeps the old code after a landing until someone reloads it by hand. An extension may keep its code at the root instead of in a folder; the manifest's place is what counts. `layoutProblems` holds it in the extension's own test, beside the kit copy's (below), `app-kit extension install-host` refuses a manifest anywhere else before it writes anything, and the harness takes the checkout's root as its `source`.

An extension installs app-kit the same way an app does, then copies the files Chrome loads into a folder of its own and commits them, because an unpacked extension loads from its checkout and a landing updates a checkout with git alone:

```sh
bun add github:worktron/app-kit#v0.123.4
bun run app-kit extension copy extension/kit
```

`bun run` runs the installed command and never downloads one, as `bunx` would from npm when the kit is not installed. The files land directly in the folder given, the one the worker imports them from, with `look.css`, the plain look's stylesheet for the extension's pages; `copy` refuses, writing nothing, a folder that holds none of them while a folder below it holds copies, and a file of the same name that is not a copy. Each copy's first line names the kit version it came from. A test in the extension keeps the copy current, comparing the code below that line, so a release that changes no worker file asks for no new copy, another checks that the worker's list for self-reload names every file it imports, and a third that the manifest is at the checkout's root:

```ts
import { unlistedImports, workerCopyDiffers } from 'app-kit/extension/copy'
import { layoutProblems } from 'app-kit/extension/layout'
import { LOADED_FILES } from '../extension/worker.js'
test('the kit copy is current', () => expect(workerCopyDiffers('extension/kit')).toEqual([]))
test('the worker lists every file it loads', () => expect(unlistedImports('.', LOADED_FILES)).toEqual([]))
test('the manifest is at the root of the checkout', () => expect(layoutProblems('.')).toEqual([]))
```

To upgrade, run the same `bun add` at the new tag, then the copy command again.

A page in the plain look links the copied stylesheet, says it follows dark too, and sets no colors of its own:

```html
<meta name="color-scheme" content="light dark" />
<link rel="stylesheet" href="kit/look.css" />

<main class="page">
  <p class="title">Belongs in work@example.com</p>
  <p class="subtitle">This tab is in client@example.com</p>
  <div class="label">Profiles</div>
  <div class="rows">
    <div class="row"><span class="name"><b>work@example.com</b><small>Where it belongs</small></span><button class="action">Open it there</button></div>
    <div class="row"><span class="name">client@example.com<small>This tab</small></span><span class="status ok">Signed in</span></div>
    <label class="row"><span class="name">Ask before moving a tab</span><input class="switch" type="checkbox" role="switch" /></label>
    <label class="row"><span class="name">Open others in</span><select class="menu"><option>Personal</option></select></label>
    <div class="row"><label class="name">Test a link<input class="field" /></label><button class="action">Test</button></div>
    <div class="row"><span class="name">Link memory</span><button class="action remove">Forget all</button></div>
  </div>
  <p class="build">Answered by My Extension 1.0.0 (abc1234)</p>
</main>
```

An extension that sets its own accent, or its own paper with its highlight, writes them in `look.json` beside its manifest, each color `#rrggbb` in light and dark, and copies again: `app-kit extension copy` reads it, works the lines out from the paper, and writes the values into the copied stylesheet, refusing, with nothing written, a file in another shape or colors whose text would read under 4.5 to 1, as `plainColors` refuses them. A page's own CSS never sets the look's colors, since the copy could not check them; `workerCopyDiffers` and `app-kit extension check` fail once `look.json` no longer matches the copy.

```json
{ "accent": { "light": "#2a2c30", "dark": "#e6e4df" },
  "background": { "paper": { "light": "#f7f8fa", "dark": "#1b1d21" }, "highlight": { "light": "#e1e5ec", "dark": "#2f3540" } } }
```

Its pieces: `.page` (20 pixel sides, as a popup's; an options page sets `--side: var(--side-window)`, `--row: var(--row-window)` and `--title: var(--title-window)`), `.title`, `.subtitle`, `.label` above a section, `.text`, `.rows` of `.row` between hairlines (at least 44 high, a `.name` with a `<small>` detail, and one thing on the right), `.status` in `.ok`, `.warn`, `.error` or `.waiting`, `.action` (a word in the accent; `.main` for the page's main one, `.remove` in the error color, `.block` for one on a line of its own with a `<small>` under it), `.switch` on a checkbox, `.menu` on a select, `.field` on an input, `.note`, and `.build` at the foot, with the version and commit from `worker/build.js`. The stylesheet declares `color-scheme: light dark`, so Chrome's own scrollbars and form parts follow dark too. Its copy opens with a CSS comment naming the kit version, since a `//` line would be read as part of the rule after it, and `workerCopyDiffers` and `app-kit extension check` hold it current as they do the worker files. `extension/e2e/harness.e2e.ts` draws the fixture's popup with it, light and dark, in the hidden Chromium.

A worker built on it:

```js
import { every } from "./kit/alarms.js";
import { buildName, recordBuild } from "./kit/build.js";
import { watchWorkerErrors } from "./kit/errors.js";
import { nativePort } from "./kit/port.js";
import { checkForNewCheckout } from "./kit/self-reload.js";

export const LOADED_FILES = ["extension/worker.js", "extension/kit/self-reload.js" /* every file the worker loads */];
let commit = null;

const port = nativePort({
  host: "com.example.tool",
  describe: () => ({ version: buildName(commit), commit }),
  // The reply, without type or id, which the port adds; null for a request it has no answer for, which the port refuses.
  answer: async (message) => (message.type === "lookup" ? { found: "what the extension found" } : null),
});

async function start() {
  const checked = await checkForNewCheckout(LOADED_FILES);
  commit = checked.commit;
  if (checked.reloading) return;
  await recordBuild(commit);
  port.connect();
}

// Only inside Chrome: the Chrome stand-in has no runtime.id, so a unit test can import the worker without starting it.
if (globalThis.chrome?.runtime?.id) {
  watchWorkerErrors(self, () => buildName(commit));
  every("check", 1, start);
  chrome.runtime.onStartup.addListener(start);
  chrome.runtime.onInstalled.addListener(start);
  start();
}
```

`extension/test/fixture/worker.js` is a whole one, which the kit's own hidden-Chromium test loads.

A link the extension opens, from its popup, a menu or the native host, goes through `showLink`:

```js
import { showLink } from "./kit/show.js";

const { how, tabsUnreadable } = await showLink("https://mail.example.com/inbox");
```

A tab already showing the address (compared as an address, so `HTTPS://EXAMPLE.COM` finds `https://example.com/`) comes forward, its window focused and brought back when minimized, and the answer is `existing-tab`. With none, or when Chrome will not bring that tab forward, as when it closes at that moment, the link opens in a new tab of the last focused window, which is raised (`new-tab`), or in a new focused window when the profile has none (`new-window`). Incognito windows and tabs, which an extension the person allowed there sees too, are never used: with one focused last, the link opens in the normal window opened last. Only a web address (http or https) or one of the extension's own pages opens; anything else is `refused`, and a call Chrome refuses is `failed`, never thrown.

Chrome gives an extension a tab's address only with the `tabs` permission or access to that page's site, and ignores `tabs.query`'s address filter without them, so `showLink` reads every tab and compares each address itself. Without either for the link's site it cannot find the tab already open: the answer carries `tabsUnreadable: true`, the worker logs it once, and the link opens in a new tab. The extension's own pages count only under `tabs`. Requests for one link take turns: the second, with its own options, finds the tab the first opened when the extension may read it, so two at once open one tab; without that, each opens its own, as every request does then. `tabs` warns "Read your browsing history" at install; access to the extension's own site is the narrower choice when its links go only there. Name the permission to the owner before an extension ships it, as the rule asks.

Two options, for an extension with more to it: `skip(tab)`, for tabs never brought forward, such as the extension's own check tabs, and `open(url, opening)`, which wraps the opening of a new tab or window (`opening()` opens it and gives back the new tab's id), for a hold that must let this link through.

The host:

```ts
import { serveHost } from 'app-kit/extension/host'
await serveHost({ socketPath, logPath, refuse: (request) => (allowed(request) ? null : 'never sent') })
```

An error thrown in `refuse` is answered to that caller and nothing is passed on; one thrown in `describe` leaves the answer as it is and the log a plain line. The log names the error's kind, never its words, and the host serves the next request.

A caller writes one JSON line with an `id` and a `type` to the socket and reads one line back with the same `id`; `ask(socketPath, line)` does both. It rejects with `NotConnected` when no host listens; a connection that breaks before the answer, as when the extension reloads, is another error, since the request may already have been carried out. The type `status` is the host's own, and `hostStatus(socketPath)` asks it. With the extension in two Chrome profiles, the newest one's host has the socket, and when it exits the one still running serves it again within a few seconds. The socket belongs in the tool's Application Support folder (`applicationSupport(name)`); keep its path under 104 bytes, since Bun reaches a longer one but a Node or Python caller on macOS cannot. What arrives on the socket is whatever a caller wrote, unchecked: `refuse` gets it as plain JSON and checks the fields it reads.

Tell Chrome about the host from the main checkout, never a worktree, which goes away when its work lands:

```sh
bun run app-kit extension install-host com.example.tool src/host.ts . --description "Relays the tool's requests to the extension"
```

It reads the extension's ID from the key in `./manifest.json`, writes a launcher at `~/Library/Application Support/com.example.tool/host` that runs `src/host.ts` with the absolute path of the Bun running the command (Chrome started from the Dock has launchd's short `PATH`), with the host's errors appended to `host-errors.log` beside it, and writes `com.example.tool.json` into Chrome's `NativeMessagingHosts` folder. It prints both, and the folder to pick in Load unpacked. It checks the name against Chrome's rule, the description, the host, the manifest's key, that the manifest is at the root of its checkout, and the checkout before it writes anything, and refuses a worktree unless `--from-worktree` says it is meant. Chrome starts the host in the launcher's folder, so Bun reads no `.env` from the checkout.

When no host answers, `app-kit extension status <socket> com.example.tool .` says why, with the fix: Chrome has no registration for the host, or one it cannot read or would ignore; the launcher, its Bun or its script is gone, as when it pointed into a worktree since removed; it runs from a worktree; the registration allows another extension than the folder's; or, with all of that right, the extension is not running, with the newest lines of the host's error log. An app's own status command calls the same check, `diagnoseHost({ name, extensionFolder })` from `app-kit/extension/host`.

A host's own test runs it as Chrome would, with the test as the extension:

```ts
import { startHostAsChrome } from 'app-kit/extension/testing/host'
const host = await startHostAsChrome({ command: [process.execPath, 'src/host.ts'], env: { TOOL_DIR: dir }, logPath: join(dir, 'host.log'), answer: (message) => ({ echoed: message.text }) })
// ... ask(socketPath, ...) ...
await host.stop()
```

### Jobs on a clock

`every(name, minutes, run)` is the one owner of a job's runs. Call it at the worker's top level, so its listener is in place when Chrome starts the worker to deliver the alarm:

```js
import { every, within } from "./kit/alarms.js";

const readNow = every("read", 1, async (signal) => {
  const answer = await fetch("https://api.example.com/work", { signal: within(signal) });
  if (!answer.ok) throw new Error(`the server said ${answer.status}`);
});

// A page's or the host's ask for a run outside the clock takes the same lock:
// { ran: true, outcome: "ok" }, or { ran: false, running: true, since } while another run goes on.
const answer = await readNow();
```

- **The record.** Each run's start, end, outcome and error are kept in `storage.local` under `job:<name>` (`jobKey(name)`, read with `getJobRecord(name)`): `{ minutes, limitMs, started, ended, outcome, error, lastOk }`, times as ISO strings, the error at most 200 characters, `lastOk` when the job last succeeded. The outcome is `running`, `ok`, `failed` (the run threw), `aborted` (its signal fired before it ended, whether it threw or returned), `over limit` or `cut short`. A write storage refuses is logged, and the run goes on. A reader outside the worker, such as a status command, works out from `started` and `minutes` whether the job is overdue at the moment it reads, worker or no worker.
- **One run at a time.** A run holds a Web Lock named `job:<name>` until it settles. A run that starts while another holds it is skipped and logged, never queued. Chrome frees the lock when the worker stops, so a stopped worker never leaves one behind.
- **Limits.** `run` gets an `AbortSignal` that fires at the run's limit, four minutes unless `{ limitMs }` sets one, under the five minutes Chrome lets one event or call run. `within(signal, ms)` gives each request its own limit, 25 seconds unless given, under the 30 seconds after which Chrome stops a worker waiting on a `fetch`, so a request that hangs ends in an error the record keeps. A run still going a second after its limit is logged and kept as an error, and holds the lock until it ends or Chrome stops the worker.
- **Kept alive.** Chrome stops a worker 30 seconds after the last event or extension API call, whatever the run is awaiting, so a run inside its limit calls `chrome.runtime.getPlatformInfo` every 20 seconds, as Chrome's own guide does, and stops at the limit.
- **Errors.** A failed run is kept in the worker's errors (`errors.js`, kind `job`) when the job starts failing or its error changes, not on every run, so a job that fails each minute never pushes out every other error.
- **At every worker start.** The alarm is made when Chrome no longer holds it, and logged. A run with a start and no end was cut short by the worker stopping: it is marked so and logged. A last run more than two periods ago is a quiet job, kept as an error ("read last ran 23 hours ago, every 1 minute expected", kind `quiet job`), unless Chrome's own alarm shows Chrome was not running the clock: it arrives within ten seconds of Chrome's answer about it (`{ quietWaitMs }`) carrying a due time more than a period old, as Chrome hands over an alarm missed while the Mac slept or Chrome was closed, which it fires as soon as either comes back. An alarm on time, or none, keeps the error. Then the gap is a log line. A quiet job is kept once for each silence, however often something wakes the worker during it. `every` also listens for the profile's start, so Chrome starts the worker then even when the alarm is gone.

What it cannot see: a worker whose alarms reach nothing does not run until something else starts it, a page's message or the browser's start, so the quiet-job error is written only then. The timely word comes from outside the worker, from a reader of the record or from the extension's own server, which knows when it last heard from it.

Its decisions (started, ended, skipped, cut short, over its limit, quiet, resumed after a gap, the alarm made again) go to the worker's console for now; the worker's log will keep them in storage.

### Alarms after a self-reload

An unpacked extension reloads itself with `chrome.runtime.reload()` after every landing. By Chromium's source, a reload deletes the extension's alarms and the event listeners Chrome saved for its worker, and Chrome starts a stopped worker for an alarm only through a saved listener. So the clock keeps going only if the first worker after the reload adds its alarm listener again at its top level and makes the alarm again, which `every` does. A known class of Chromium fault leaves alarms reaching nothing after a reload until something else starts the worker, and it was the likeliest cause of an extension of ours going quiet for a day and a half.

It did not happen when tried on 2026-11-08. `extension/e2e/reload-alarms.ts` loads a worker built on `every` and the self-reload, with no native host, in a headless browser that nothing attaches to, so Chrome stops the worker after its 30 idle seconds as it does for a person. It then commits in the checkout, as a landing does, and waits for the next alarm to start the worker, whose job sees the commit and reloads. On Chrome for Testing 156.0.8078.4 (Playwright's Chromium) and 156.0.8078.80, 200 reloads each, the alarm after every reload reached the stopped worker and ran the job, 30 seconds after the commit, give or take half a second. No alarm was missing and none was held but undelivered for two minutes. Each of the 402 first starts after a load or a reload found the alarm gone and made it again. That is two builds of one Chrome release and not Google Chrome itself, which has refused `--load-extension` since 137, so the quiet-job check above stays the defence.

Run it by hand, never in the gates: 200 reloads take about three and a half hours, with each cycle a line in a file it names and the counts at the end. `--browser chrome-for-testing` downloads Chrome for Testing at the version of the Google Chrome installed on the Mac, or at `--version`:

```sh
bun extension/e2e/reload-alarms.ts --browser chromium --reloads 200
bun extension/e2e/reload-alarms.ts --browser chrome-for-testing --reloads 200
```

The harness's test "after a self-reload, an alarm starts the stopped worker and its job runs" holds one such reload in the gates. It stops the worker with `stopWorker()`, sets the alarm from an extension page, and reads the job's record from that page, never through the worker, because DevTools attached to a worker starts it and keeps it from stopping.

### Toolbar icon in dark mode

Chrome draws an extension's toolbar icon as the extension gave it, in either mode, so a dark one-colour icon nearly disappears on a dark toolbar, and Chrome's `theme_icons` key works only in Firefox (its own `icon_variants` is switched off, and its toolbar never reads it). `app-kit icons render --toolbar-color` draws a light copy of the 16 and 32 beside them (below, under icons), and the worker shows it while Chrome's toolbar is dark:

```js
import { toolbarIconFollowsMode } from "./kit/toolbar-icon.js";

// At the top of the worker, as it starts, so a page's message reaches it.
toolbarIconFollowsMode();
```

and each of the extension's own pages, the popup, the options page and the side panel, loads the kit's page script, by a tag or an import from its own script:

```html
<script type="module" src="kit/color-scheme.js"></script>
```

with `kit/toolbar-icon.js`, `kit/color-scheme.html`, `kit/color-scheme.js` and `kit/color-scheme-tab.js` in the worker's list of the files it loads (the check `unlistedImports` names them). The manifest asks for `offscreen`, and, when it has or may ask for access to any website (`host_permissions` or `optional_host_permissions` with an http or https address, or `<all_urls>`), for `scripting`; Chrome installs neither with a warning, so an update adding them is not held for the person's yes. It names the icons the command drew, under `icons` or `action.default_icon`; the dark-mode copies are found beside them (`icon-16.png` and `icon-16-dark-mode.png`). `store-listing.md` gives each permission its reason, such as: "`offscreen`: reads whether the Mac is in light or dark mode, so the toolbar icon stays visible on a dark toolbar" and "`scripting`: reads whether Chrome is in light or dark mode in the pages the extension already reaches, so the toolbar icon stays visible." The apps report counts an extension as having the feature only with all of this.

- **How it sees the mode.** Chrome tells an extension nothing about its mode, and its pages see two different things. A page Chrome draws, a tab, the popup, the options or side panel page, sees Chrome's own Light, Dark or Device setting, as the toolbar does. A page Chrome never draws sees only the Mac's appearance. A worker has no `matchMedia`, so it reads both through pages:
  - The Mac: one hidden page, `chrome.offscreen` for the reason `MATCH_MEDIA`, which reads `(prefers-color-scheme: dark)` every two seconds, since a page never drawn gets no change event, and messages the worker when it changes, which starts a stopped worker. The page lasts until Chrome closes or the extension reloads; the worker opens it again at each start, and listens for Chrome's start, which Chrome starts a worker for only when it has a listener.
  - Chrome: the extension's own pages, through `color-scheme.js`, as each loads and at each change; and, for an extension that reaches websites, its open tabs on them. The worker reads one tab (`chrome.scripting.executeScript`) at the browser session's first start and at each Mac change, and keeps `color-scheme-tab.js` registered for every web page, which Chrome runs only where the extension has access, and which tells the worker when a page's mode differs from the icon shown or changes. At install or update it puts that script into the tabs already open.
- **Chrome's setting.** The last reading of Chrome's mode is kept in `storage.local`, with the Mac's at that moment. When the two differed, Chrome is set to a fixed Light or Dark, and the icon holds that mode through Mac changes. When they agreed, Chrome is taken to be on Device, its default, and the icon follows the Mac until a reading says otherwise.
- **What each extension gets.** One that reaches websites has the icon right as soon as any tab on those sites is open, and follows a change to Chrome's setting within a second. One that reaches none follows the Mac until one of its own pages opens; from then on it holds Chrome's fixed Light or Dark, and after a change to Chrome's setting it is right again at the next page it opens. Reaching every site would close that gap, but Chrome warns about that at install, which is not worth an icon.
- **What it cannot see.** A custom theme's colours, so a light-mode Chrome with a very dark theme keeps the dark icon, and Chrome's Page colors (contrast) setting, which changes what pages see and not the toolbar. Incognito tabs see the device's mode whatever Chrome is set to, so their readings are left out.
- **What it records.** Chrome gives no way to read the toolbar icon back, so each icon Chrome accepted (it loads the images, and refuses a file that is not there) is kept in `storage.session` under `toolbarIcon`, `{ mode, path, at }`, for a test or a status to read, and its mode in `storage.local` under `toolbarIconMode`, for the tabs' script to compare with. The manifest's paths are passed from the extension's root, since Chrome reads one without a leading `/` from the worker's own folder.
- **One hidden page.** Chrome allows an extension one hidden page. An extension that keeps its own for something else cannot use this; the worker's errors say so, as they do for a missing permission or a missing dark-mode icon.

The harness tests it in headless Chromium, which follows Chrome's own Mode as a windowed one does. Started with `followChromeMode`, it lets every page show the mode Chromium gives it (Playwright otherwise paints each page it watches light); `setChromeMode('light' | 'dark' | 'device')` sets Chrome's Mode from its settings page, as a person would; `macDark` starts Chromium with `--force-dark-mode`, which it takes as a dark Mac; and `setColorScheme('light' | 'dark')` moves the mode the hidden page sees, as a Mac change would, through the DevTools protocol. The kit's `extension/e2e/toolbar-icon.e2e.ts` checks the icon against an ordinary tab in each of Chrome's modes, on a light and a dark Mac, with and without site access.

### Amazon requests never sent

An extension that reaches Amazon in the person's own signed-in browser keeps its own short list of the paths it asks for, and checks every request against `extension/worker/amazon-never-sent.js` besides, so neither a mistake in its own list nor a request its server hands it whole ever starts a purchase:

```js
import { landedOutside, refusal } from "./kit/amazon-never-sent.js";

const reason = refusal(method, path, body) ?? ownListRefusal(method, path);
if (reason) return { ok: false, reason };
const answer = await fetch(`https://www.amazon.com${path}`, { method, body, credentials: "include" });
if (landedOutside(answer.url)) return { ok: false, reason: "The answer came from a page that is never read" };
```

| Export | What it does |
| --- | --- |
| `refusal(method, path, body)` | Null when nothing in the request is on the list, else the reason. Only GET and POST are sent, only to a path on www.amazon.com, and a GET carries no body. The path and the query are checked against the list (checkout, placing an order, Buy Now, payment and the wallet, addresses, sign-in, account settings, devices, and every subscription page but the list of them) as written and decoded as Amazon reads them, so `/check%6fut` is checkout and `/dp/%2e%2e/ap/signin` is sign-in, leaving out the search words, so a search for "address book" is a search, and, for a GET, the product's name in its page's address, so `/Example-Slim-Leather-Wallet/dp/B000000001` is a page to read. The body is checked for the phrases that start a purchase after decoding it as Amazon would, each `%XX` and JSON `\uXXXX` escape on its own and again until nothing changes. |
| `landedOutside(url)` | Whether an answer that ended at `url`, after its redirects, left www.amazon.com or ended on a page from the list, so its text is not handed back. A product's page is not on the list, whatever the product is called. A redirect to sign-in is not counted: it is how Amazon answers someone signed out. |
| `plainText(body)` | A body decoded as `refusal` reads it. |
| `NEVER_SENT`, `AMAZON_ORIGIN` | The reason `refusal` gives for a request on the list, and `https://www.amazon.com`. |

The list is amazon-connector's, where it was worked out against Amazon's real pages; `app-kit/amazon-cart`'s `addRequest` gives requests that pass it.

### The Chrome stand-in

The worker's unit tests run against an in-memory `chrome`. Importing `app-kit/extension/testing/chrome` installs it on `globalThis`; name it in the test start-up file (bunfig.toml's `preload`) or import it first in each test file, and call `reset(files, manifest)` before each test:

```ts
import { addTab, answerNetwork, reset, sendToWorker, shim } from 'app-kit/extension/testing/chrome'

beforeEach(() => reset({}, { version: '1.0.0', permissions: ['tabs'] }))

test('the popup asks which tabs show the inbox', async () => {
  const tab = addTab({ url: 'https://mail.example.com/inbox', active: true })
  answerNetwork((request) => Response.json({ unread: 3 }))
  start()
  expect(await sendToWorker({ type: 'inbox-tabs' })).toEqual({ tabs: [tab.id], unread: 3 })
  expect(shim.networkRequests).toEqual([{ url: 'https://api.example.com/unread', method: 'GET', signal: true }])
})
```

What it fakes, each behaving as Chrome does where a test could tell:

- **The network.** A request to anything but the extension's own files (`shim.files`, by path) and `data:` or `blob:` addresses is recorded in `shim.networkRequests` and refused with Chrome's offline error, `TypeError: Failed to fetch`, unless the test answers it with `answerNetwork(request => Response)`. A test cannot reach the internet without saying so. Each record says whether the request carried a signal in fetch's options, and an answer still on its way when that signal fires is given up with the signal's reason, as a browser's fetch does. An extension's own test holds that every request carried one, so no request can hang a job: `expect(shim.networkRequests.every((request) => request.signal)).toBe(true)`.
- **Storage.** `storage.local` and `storage.session`: `get` by one key, several, an object of defaults, or `null` for all, each a copy; `set`, `remove`, `clear`. A test reads them as `shim.local` and `shim.session`.
- **Tabs and windows.** `addWindow()` and `addTab({ url, active, windowId })` make them; the first window is focused, and the tab given back is the live one. `tabs.query` takes address patterns (one or a list, as Chrome's match patterns, a port matching that port alone and `*` any), `active`, `windowId`, `currentWindow`, `groupId` and `pinned`; `tabs.get`, `create`, `update` and `remove` fire `onCreated`, `onUpdated`, `onActivated` and `onRemoved`. Closing the active tab makes the next one active, the rest move up, and a window left with no tab closes. A tab's address, title and icon are left out, and an address pattern matches it not at all, unless the manifest or a grant holds `tabs`, or an origin covers the page. `windows.get`, `getAll` and `getLastFocused` (`populate` for the tabs), `create`, `update` and `remove`, with `onFocusChanged` and `onRemoved`; closing the focused window hands the focus to another. A tab or window that is gone throws Chrome's `No tab with id: 7.`. Ids are never reused in a run.
- **Messages.** `sendToWorker(message, sender)` sends a page's message to the worker's `runtime.onMessage` listeners and gives back the answer: what was passed to `sendResponse` after a listener returned true, or what a returned promise resolved to (Chrome 148 and later), the first to answer winning, as in Chrome's message passing guide. An async listener answers every message, with `null` when it returns nothing. A promise rejected with an Error rejects with its message. The worker's own `runtime.sendMessage` is recorded in `shim.sentMessages` and refused, as Chrome does with no page open to hear it.
- **The native host.** `sendNativeMessage` is answered by `shim.nativeHost(host, message)` and refused with Chrome's "Specified native messaging host not found." when there is none; each is recorded in `shim.nativeMessages`. `connectNative` gives a port recorded in `shim.ports`, whose `posted` lists what the worker sent, `deliver(message)` sends it one from the host, and `close(error)` closes it with the error in `runtime.lastError` for the disconnect listeners, as Chrome does for a host it could not start.
- **Permissions and the account.** `permissions.contains`, `request`, `remove` and `getAll`, with origins, counting what the manifest holds and a wider origin as covering a narrower one, never the reverse, and reading a host permission's path as `/*`, as Chrome does, and `onAdded` and `onRemoved`; `grant({ permissions, origins })` grants as the person would. `identity.getProfileUserInfo` leaves the email out unless the manifest or a grant holds `identity.email`; `signIn(account)`, or `signIn(null)`, fires `onSignInChanged`.
- **Alarms.** `create`, `get`, `getAll`, `clear` and `clearAll`; `fireAlarm(name)` delivers one as it comes due, and `deliverAlarm({ name, periodInMinutes, scheduledTime })` one as Chrome hands it over, made or not, with the due time it was set for, hours ago for one missed while the Mac slept.
- **The rest.** The manifest (`runtime.getManifest`), `runtime.getURL`, `runtime.reload` (counted in `shim.reloads`), `runtime.getPlatformInfo` (counted in `shim.platformInfoCalls`), `onInstalled`, `onStartup` and Web Locks, which Bun lacks, with `ifAvailable` giving the callback null while the lock is held or already asked for. There is no `runtime.id`, so a worker that starts only inside Chrome stays still when a test imports it. `reset()` clears every listener, as a kit worker adds its own when it starts.

What one extension alone uses, it adds with `extend`, once, in its start-up file or at the top of a test file. What it adds stays across `reset()`, and its events, made with `ChromeEvent` (whose `emit` a test calls as Chrome would), are cleared by it. `extend` refuses to replace what the stand-in has, so a test never runs against two versions of one call. What `extend` itself added it replaces, as when a test file runs again in one process (`bun test --rerun-each`), and a later addition of the same member holds for the rest of the run:

```ts
import { ChromeEvent, extend } from 'app-kit/extension/testing/chrome'

export const badge = { text: '' }
extend({
  action: { setBadgeText: async ({ text }: { text: string }) => void (badge.text = text) },
  contextMenus: { create: () => {}, onClicked: new ChromeEvent() },
  identity: { getAuthToken: async () => ({ token: 'token-1' }) },
})
```

### The Store listing

The Chrome Web Store's API uploads and publishes an extension's zip and nothing else: the listing text, the privacy answers, the screenshots and the visibility are typed into the Store's developer dashboard, and an item whose answers disagree with what it does can be removed. So an extension headed for the Store keeps those answers in `store-listing.md` beside its `manifest.json`, and `app-kit extension listing` holds the file to the manifest:

- the Summary is the manifest's `description`, which is what the Store shows, and is at most 132 characters (a `__MSG_…__` description from `_locales` is left to the owner);
- the Description, Single purpose, Remote code and Privacy policy answers are there, since Google rejects an item without the remote-code answer, and the Privacy policy answer holds a web address;
- every permission, optional permission, host permission and content script's site in the manifest has its reason under Privacy practices, and no reason is left for one the manifest no longer asks for;
- each data use named under Data collected is one of the nine the dashboard has a box for: Personally identifiable information, Health information, Financial and payment information, Authentication information, Personal communications, Location, Web history, User activity, Website content;
- the manifest's 128 icon is a 128 by 128 PNG, by its header (the image itself is not decoded);
- the privacy policy's address answers with a page (the command only, within five seconds).

It prints a line per item, `passed`, `failed` or `yours`, or a JSON list with `--json`, and exits 1 when any check failed, so a release script runs it before it uploads:

```json
"extension:publish": "app-kit extension listing && bun scripts/extension-zip.ts --upload"
```

The `yours` lines are the dashboard's: the dashboard says what the file says (which `app-kit extension dashboard fill`, below, types in and proves), at least one 1280 by 800 screenshot uploaded, visibility and testers, and the first release, and the first after any visibility change made in the dashboard, submitted for review there rather than through the API. The checks compare the file with the manifest; whether each sentence is true stays the owner's to read. An extension can hold the same checks in its own tests, with `listingChecklist(folder)` from `app-kit/extension/listing`, failing on any item whose `result` is `failed`.

The file's shape, which the check reads by its headings and its bullet labels (a permission or a host is quoted, the lines indented under a bullet are its answer, a blank line between them keeps a paragraph break, and the bullets indented under Data collected are its data uses):

```markdown
# Shelf in the Chrome Web Store

## Store listing

- Name: Shelf (from the manifest)
- Summary (from the manifest's description): Reads your orders on shop.example.com for Shelf.
- Category: Shopping
- Language: English
- Description:

  Shelf keeps the list of things you need.

  It reads nothing until you connect it.

## Privacy practices

- Single purpose: Reads the person's own orders for Shelf.
- `alarms`: Reads orders every few hours, which Chrome's alarms survive the worker being stopped to do.
- `storage`: Keeps the key Shelf's page gives it.
- Host `https://shop.example.com/*`: Reads the person's order history with their own sign-in.
- Remote code: No, I am not using remote code.
- Data collected:
  - Website content: the order pages' content.
- Certifications: all three (not sold to third parties; not used for purposes unrelated to the single purpose; not used for creditworthiness or lending).
- Privacy policy: https://shelf.example.com/privacy

## Distribution

- Visibility: Unlisted, to invited testers.

## Test instructions

Shelf is by invitation only, so without an invited account the extension reads nothing. Reply and one will be added.
```

### The Store dashboard

`app-kit extension dashboard fill` types `store-listing.md` into the item's dashboard and proves it, so an agent can fill a Store item for the owner and stop at Submit for review. Google's API sets none of these pages, and Chrome refuses every extension on Web Store pages, so it drives Google Chrome itself (the signed-in Chrome, under command-line/), headless, with no window or Dock icon, in a profile of its own under `~/.local/state/app-kit/store-dashboard`, through Chrome's DevTools connection, listening on this Mac only, and only while a run lasts.

1. `app-kit extension dashboard sign-in` opens that profile's Chrome, started with no automation or debugging switch, at Google's sign-in. The owner signs in with the account that owns the item and quits Chrome. It is the owner's to run in their own terminal: run by an agent's thread (`METAMAX_JOB_ID` or `AI_AGENT` set, which `runByThread` in `app-kit/command-line` reads), it opens nothing and prints the line for the owner. Nothing types into it or watches it, and no command ever types a password or works around a Google check: when Google asks to sign in again, a run stops and says to run sign-in.
2. `app-kit extension dashboard read [<folder>] [--zip <file>]` compares each page with the file, box by box, and changes nothing. The item is the one the manifest's `key` gives (`--item <id>` names another).
3. `app-kit extension dashboard fill [<folder>] [--zip <file>] [--screenshots <folder>] [--visibility]` sets each box on the Store listing, Privacy and Test instructions pages, saves the page as a draft, reloads it and reads every box back, exiting 1 on any that differs. It uploads the manifest's 128 icon into an empty icon slot, the screenshots in file-name order after those the dashboard already shows (five at most, 1280 by 800 or 640 by 400), and the zip only when it holds this extension at a version above the dashboard's. Every data-use box is ticked or cleared as the file names it, and the three certifications only when the file says "all three". On an item never published it first checks the listing's Visibility line: anything but Unlisted, or no line, stops the run before the zip or any page is saved, and read reports the same line. Visibility is set only with `--visibility`, on an item never published, and only after the owner says yes to that change. The test account's username and password are left alone.

It never presses Submit for review, Publish, Unpublish, Cancel review or Delete: every click goes through a guard that refuses those by name. Each run saves every page's screenshot and accessibility tree under the profile's `runs/` folder, which is how the labels were found, and how they are found again when Google changes the dashboard. The agent's side is the `chrome-web-store` skill in `extension/dashboard/skill/`.

### Going to market

An extension's first Store release is Unlisted, as practices' extensions rule says; these are the steps.

1. The listing says `- Visibility: Unlisted, to invited testers.`, and `app-kit extension dashboard fill --visibility` sets it on the draft, with the rest of the listing, on the owner's yes.
2. The owner presses Submit for review. Once Google approves it, it publishes by itself: anyone with the Store link can install it, and it shows in no Store search, though Google's dashboard warns that web search engines may still list it.
3. Testers are invited in the app itself, which is what lets them in, and sent the Store link. They install from the Store, so they get every update.
4. Every later release goes through the extension's publish script and the Store's API.
5. Going Public, once the app takes people beyond its invite list and the listing is written for strangers, is the owner's change of visibility in the dashboard, submitted and published there once. Until a visibility change made in the dashboard has been published by hand, the API refuses to publish, so the publish script fails until then.
6. Private, for an item whose Store page itself must stay hidden, takes an unpublish, the change, and a new submission once an item has been published.

## tauri/: Mac and iPhone apps

What a Tauri app's page, shell and server share: a window onto the hosted site, Mac releases the installed app updates itself to, desktop sign-in, reading Apple Messages on the Mac, iPhone notifications, iPhone sign-in, a run on the Simulator or an iPhone, an iPhone Simulator that runs silent, TestFlight builds after each landing, and the Android app, with a run on a windowless emulator and Google Play's internal testing.

### A window onto the hosted site

A Tauri plugin for the shell, in `tauri/window/plugin/` (`tauri-plugin-app-kit-window`), and `app-kit/tauri/window` for the page: a Mac, Windows or iPhone app whose window loads its own hosted site gets what every such shell wrote by hand. The window loads the site, so sign-in, data and every deploy are the site's. The plugin adds:

- Desktop sign-in's shell half (step 3 below). It reads the browser's `<scheme>://sign-in` link off Tauri's own open event, takes only a code (in the link's `ticket` field) and a nonce in the characters they are written in, and hands both to the page as JSON in a window event; one that comes while the window is still on its start page, or before the window is made, as when Android ends the app behind the browser and the link starts it again, is kept until the site's page has loaded and then handed to it. The kit holds the names, so an app keeps no copy of them and no test that reads its Rust.
- The app's open link, `<scheme>://open`, which any web page can open to bring the window to the front, as a Dock click does: shown again if it was closed, unminimized and focused (see [Bringing the window back from a page](#bringing-the-window-back-from-a-page)).
- Links. The site and its subdomains stay in the window; other sites go to the default browser, and mail, phone and text links to their apps; files, scripts and other schemes do nothing; desktop sign-in's browser page always goes out. A request for a new window (a link with target=_blank, `window.open`) goes out the same way, on the iPhone too, whose web view otherwise drops it, except a popup of the site's own on the Mac and Windows (next).
- On the Mac and Windows, a page's popup of its own site opens as a window of the app's own. A `window.open(address, name, 'popup,width=…,height=…')` that asks for a size, of the site's own origin, opens a second window at that size, made to fit inside its screen as the main window is when it is larger or partly off it, which window-state leaves alone through `keeps_window_state` (below), built on the main window's web view setup, so it shares the site's storage, its page has `window.opener`, and the page's grant reaches it (`site.capability()` names its windows, `opened-*`, beside the main one, and grants the plugin's command that brings one forward); it follows the main window's link rules, so another site from it goes to the default browser. A later `window.open` with the same name loads in that same window and brings it forward, which the app does itself, since WebKit ignores a page's `focus()` in an app; the popup moving on to another page by itself stays where it is. Its title is its page's. A `window.open` with no size, which a browser opens as a tab, a link with target=_blank, a subdomain and desktop sign-in's page still go to the browser, as before. It closes like any window, never hidden as the Mac's main window is; on Windows closing the main window closes it too, so the app quits. On the Mac its calls into the app arrive as the main window's, since it shares the main window's web view setup, so its page closes itself with `window.close()`, never the app's window commands, and the menu's Reload, Back, Forward and Find act on its page while it is the window in front, where the zoom acts on the main window. The log says `opened a window of the app's own, opened-1, for a popup of https://app.example.com` and `brought opened-1 forward for a window.open of its name`. An app whose own test holds `site.capability()`'s windows to `MAIN` alone now expects `MAIN` and `opened-*`.
- On the iPhone, the swipe from the left edge back, and from the right edge forward, as in every iOS app, which iOS keeps off unless an app turns it on and Tauri has no setting for. It goes through the site's page loads and its in-page moves (`history.pushState`), except a move the page made without a tap (on scroll or on a timer), which WebKit skips on purpose. The page goes back as it does with a browser's Back, so a page that moves within itself listens for `popstate`.
- On the iPhone, no "Undo Typing" alert when the phone is shaken after typing: the plugin turns off iOS's shake to undo for the whole app. Typed text still undoes with a three-finger swipe left or a three-finger double tap.
- The page's grant, named as local and remote. A built app counts a page under `frontendDist` as local, and a grant for remote pages alone left an installed app's page with no permissions at all, which a debug build hid.
- On the Mac: closing hides the window and the app runs on, leaving full screen first when it is in it, so no empty space stays up; a Dock click brings it back; the page is not suspended while hidden (WebKit suspends a hidden page after about five minutes, which stops its polls); the window opens centered, back where it was, and maximized without the zoom animation, and one larger than its screen, or partly off it, is made to fit inside the screen less the menu bar and the Dock, never below the app's minimum size, also when it first shows after an update that installed by itself, which shows it behind the other windows, on the page it was on, when it was open behind a locked screen; View's Actual Size, Zoom In and Zoom Out are kept across launches; and the page hears when the window goes into or out of full screen and when a newer build has been installed over the running one, for it to offer a restart into it, which `UpdateLine` offers as Update.
- On the Mac and Windows, updates from the app's releases, when its `tauri.conf.json` has `plugins.updater` (Releases and updates, below).
- On the Mac, downloads. A link the page marks `download`, or a file WebKit cannot show, is saved to the Downloads folder under the name the site gives it, numbered `Exhibit A (1).pdf` when that name is taken, and once it has arrived Finder comes forward with it selected. The window never opens it, since a file from the site can come from anyone. Before this a Download link did nothing, since wry cancels every download in a window with no download handler. The iPhone's window takes no download.
- On the Mac, the menu bar practices' desktop app rule asks for (`AppMenu`): the app's menu with About, which shows the version and the commit the build was made from, Check for Updates… when the app updates itself, Settings… (⌘,) and Sign Out when the app has them, Services, Hide and Quit; File's Close Window (⌘W); the Edit menu, without which a text field loses ⌘C and ⌘V, with Find… (⌘F), Find Next (⌘G) and Find Previous (⇧⌘G), which open a find bar at the top right of the window in front that marks every match on its page, its frames' included, and says which one of how many is shown ("3 of 12"), with Escape to close it, or, for an app whose page has its own search, Find… handed to the page and the find bar on Find in Page… (⇧⌘F); View's zoom, Reload (⌘R) and Enter Full Screen; History's Back (⌘[) and Forward (⌘]), which move the page of the window in front back and forward a page as a browser's buttons do, where Safari and Chrome keep them; and Window's Minimize (⌘M), Zoom and Bring All to Front, where macOS lists the open windows.
- On the Mac, the kit's own Settings window, with the switch that opens the app when you log in, which the desktop app rule asks of every Mac app (Settings and opening at login, below).
- On Windows: one copy of the app, so desktop sign-in's link reaches the window, which comes forward; the window opens centered or back where it was, made to fit inside the screen less the taskbar when it is larger than that, as 1100 by 860 is on a 1024 by 768 screen, never below the app's minimum size, its first frame the start page's background; closing it quits the app, as Windows apps do, unless the app asks to [work in the background](#working-in-the-background-on-windows); and updates from the app's releases, once a release publishes its installer (Windows releases, below). The menu bar, the Settings window and Restart are the Mac's alone (Windows, below).

Each decision is logged by host only, never a path, query or fragment, where a sign-in ticket can be.

In `src-tauri/Cargo.toml`, after `bun install`, with the path from `src-tauri` to the `node_modules` that holds the kit. Tauri 2.12.5 or later, whose restart opens the app through macOS, which the plugin's own restart (below) falls back to:

```toml
[dependencies]
tauri = "2.12.5"
tauri-plugin-app-kit-window = { path = "../node_modules/app-kit/tauri/window/plugin" }
tauri-plugin-deep-link = "2"
tauri-plugin-opener = "2"
# tauri::generate_context! writes the plugins' settings from tauri.conf.json as serde_json values.
serde_json = "1"

[target.'cfg(any(target_os = "macos", target_os = "windows"))'.dependencies]
tauri-plugin-window-state = "2"
```

The shell, for the Mac, Windows and the iPhone, which `main` (or `run`) runs with `shell(tauri::Builder::default()).run(tauri::generate_context!())`:

```rust
use tauri::window::Color;
use tauri::{Manager, Runtime};
use tauri_plugin_app_kit_window::{log_to_file, show_once_placed, Site, StartPage};
#[cfg(target_os = "macos")]
use tauri_plugin_app_kit_window::AppMenu;

/// The site this build loads: a dev server's address when the build is given one, else the site.
const PAGE: &str = match option_env!("TAURI_PAGE_ADDRESS") {
    Some(address) => address,
    None => "https://app.example.com",
};

/// The commit About names, which the release command passes in (`APP_COMMIT=$(git rev-parse --short HEAD)`).
#[cfg(target_os = "macos")]
const COMMIT: &str = match option_env!("APP_COMMIT") {
    Some(commit) => commit,
    None => "development",
};

fn shell<R: Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    let site = Site::new(PAGE.parse().expect("PAGE is an address")).scheme("com.example.app");
    #[cfg(target_os = "windows")]
    let builder = tauri_plugin_app_kit_window::single_instance(builder);
    let builder = builder
        .plugin(log_to_file("example_app"))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init());
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    let builder = builder.plugin(
        tauri_plugin_window_state::Builder::new()
            .with_state_flags(tauri_plugin_window_state::StateFlags::all() - tauri_plugin_window_state::StateFlags::VISIBLE)
            .with_filter(tauri_plugin_app_kit_window::keeps_window_state)
            .build(),
    );
    #[cfg(target_os = "macos")]
    let builder = builder.menu(|app| AppMenu::new().settings_window().sign_out().commit(COMMIT).build(app));
    let builder = builder.plugin(site.plugin());
    builder.setup(move |app| {
        app.add_capability(site.capability())?;
        let window = site
            .start_page_window(app, StartPage::new(Color(5, 5, 5, 255), Color(230, 230, 230, 255)))
            .title("Example")
            .inner_size(1280.0, 860.0)
            .build()?;
        show_once_placed(&window);
        Ok(())
    })
}
```

- The order matters. The opener comes before the window plugin, which otherwise stops the app at launch saying so; on the Mac and Windows, window-state comes before it too, registered without `StateFlags::VISIBLE`, since that flag shows the window before it zooms, and with `keeps_window_state` as its filter, which leaves out the windows a page's popup opens: on Windows window-state restoring a size it saved for one freezes the app as the window opens. On Windows `single_instance(builder)` comes before every other plugin, and the deep-link plugin before the window plugin, or the app stops at launch saying which.
- `scheme` is the app's own link scheme, which the deep-link plugin registers from `tauri.conf.json`. Desktop sign-in's link arrives on it and the page restarts the app through it; an app with no sign-in and no update line leaves it out, and then needs no deep-link plugin.
- The window opens on the kit's start page, which goes on to the site as soon as the site's health route answers, so a window with no connection is never blank. Until then, after two seconds it says "Reaching app.example.com"; when it cannot reach the site it says "Example can't reach app.example.com." with Try again, naming the app by its `productName`, and it tries again by itself every 30 seconds and when the device comes back online. Once the site has answered, its page is left to load, however slowly, with "Reaching app.example.com" showing; only one that has not come after a minute, or that was coming as the device went offline, counts as out of reach. It is in the app's own colors: `StartPage::new(background, text)`, the background also the window's first frame, so a load is never a white flash, and the site's background, so the step onto it does not flash either. It asks `/api/health`, which every server on `app-kit/server/start` answers; `.health("/path")` names another. The page is in the kit, so the app keeps no copy: `src-tauri/tauri.conf.json` points `frontendDist` at its folder in the kit bun installed, which holds only it and the Settings page (below), since Tauri bundles the whole folder:

  ```json
  "build": { "frontendDist": "../node_modules/app-kit/tauri/window/start" }
  ```

  The page uses no Tauri permission, so `site.capability()` is all it needs; an app adds only what its own site uses, such as `.permission("core:window:allow-start-dragging")` for a window with no title bar. The window plugin hands the page the site's address, the name and the colors in a script that runs before the page's own and sets nothing on the site's own pages. An app with a start page of its own opens `site.window(app, WebviewUrl::App("index.html".into()))` instead, and one that opens the site directly, `WebviewUrl::External(site.address().clone())`, is blank with no connection. After an update that installed behind a locked screen, the kit's start page and the site opened directly go back to the page the window was on; an app's own start page opens as it always does.
- The address comes in at build time. An iPhone build compiles inside an Xcode step that Tauri passes only variables whose names start with `TAURI_`, so the variable is named that way for the Mac too.
- A frame the page embeds from another site (a video, a map) goes to the browser on every load, since WebKit asks about every frame, unless `.keep_in_window(host)` keeps its host. Each address sent out is logged with a reminder of this. Cloudflare's bot check, which Clerk's sign-up shows, is kept already. An app's own `on_navigation` on the window runs first and can only refuse an address, never keep one.
- `log_to_file("example_app")`, with the app's crate name as Rust writes it, logs the app's and the kit's decisions to `~/Library/Logs/<identifier>/` on the Mac and `%LOCALAPPDATA%\<identifier>\logs\` on Windows, one file of up to a megabyte, and warnings from anything else. Each time the window finishes loading a page it logs `the window finished loading <scheme>://<host>`, the start page and the site alike, which a check of an installed app reads to know the window reached the site, and each link it sends to the browser it logs before asking the browser.
- On the Mac, `AppMenu` builds the menu bar: `.settings_window()` adds Settings…, which opens the kit's Settings window (below); `.settings()` instead hands Settings… to the page, for an app whose window loads its site directly and so bundles no page; and `.sign_out()` adds Sign Out, which the page carries out (below), and `.find_handed_to_page()`, for a page with a search of its own, hands it Find… (⌘F) and moves the kit's find bar to Find in Page… (⇧⌘F), with Find Next (⌘G) and Find Previous (⇧⌘G) as they were: an open find bar closes first, so the web view has the keys again when the page's own search field asks for them. `.commit(COMMIT)` names in About the commit the release command builds from, which Cargo builds into the app again whenever `APP_COMMIT` changes; a build without it says `development`. The plugin carries out Reload, the zoom, Back and Forward itself; the rest are macOS's own items, with its shortcuts. Reload, Back and Forward act on the window in front, the main one, a page's popup or one the app opened itself, and do nothing while the kit's Settings window is in front; with none of the app's windows in front they act on the main window. Find acts on the main window or a page's popup, whichever is in front, and on the main window with neither there; there is one find bar, so finding in one window closes a search left open in another. With `.find_handed_to_page()`, the page in that same window is the one that hears `find`, so a popup's page listens for it too. The zoom is the main window's. Back and Forward step through the web view's own list of pages, the site's in-page moves included, and with nothing that way they do nothing, as in Safari; they are never greyed out. `.check_back_and_forward(from, to)` names two of the site's pages, as paths from its address (`"/inbox"`, `"/inbox?item=7"`), for the release's menu check (below) to step between: it opens `from`, then `to`, chooses Back and requires `from`, then Forward and requires `to`, and logs the page's address before and after each, naming only these two paths and any other address by its host; the pages must stay on the site for every release to pass. Without it, the check chooses Back and Forward as any other item, on a page with nothing to go back to. An app adds items of its own to File or View through `menu.get(FILE_MENU)` or `menu.get(VIEW_MENU)` and the submenu's `insert`, and handles them in its own `on_menu_event`. `show(app)` brings the window to the front, as for a global shortcut, `zoom_items(app)` gives View's three zoom items to an app that builds its own menu, `history_items(app)` gives it Back and Forward, for a History menu between View and Window, and `find_items(app)` gives it Edit's three find items, for a Find submenu of its Edit menu. The find bar is the Mac's own controls over the page, and the search is WebKit's, so the page is granted nothing and hears nothing of it while the bar's field takes the keys; on a macOS whose WebKit lacks the find the kit uses, the bar says Not available and the app's log says why.
- Settings and opening at login. With `.settings_window()`, Settings… (⌘,) opens a small window of the kit's own, a page bundled beside the start page (`start/settings.html`, so the app's `frontendDist` is the kit's start folder), with one switch, "Open Example when you log in", off until the person turns it on. It adds or removes the app in macOS's own login items (System Settings › General › Login Items, through `SMAppService.mainApp`), where it can be turned off too, and shows what macOS reports, read when the window opens, each time it comes forward and after every change, never stored: on; on with "macOS is waiting for you to allow Example in Login Items." and Open Login Items, when macOS wants approval; off, which is also macOS's answer for an app it knows nothing of; and on macOS before 13 a disabled switch saying it needs macOS 13. Whether a change worked is judged by what macOS reports after it, and one that did not shows macOS's own words. The window takes the start page's colors, or macOS's own light or dark look for an app that opens on no start page, and opens once: Settings… again brings it forward. Its three commands are the plugin's, granted only to that window on a page bundled in the app, by a grant the plugin adds when it first opens, so the main window and the hosted site are refused by Tauri's own permission check, and the plugin's default permission grants nothing. The app depends on the plugin directly, as above, since Tauri reads a plugin's permissions only from an app's own dependencies, and does not set `build.removeUnusedCommands`, which would leave out commands granted only once the app runs. The log says `Settings opened`, `open at login: macOS says enabled` (or `requires approval`, `not registered`, `not found`), `open at login: turned on, macOS says enabled` and `open at login: could not turn on (<domain> <code>: <words>), macOS says …`. An app whose bundle has no settings page gets no window, and the log says so.
- Opening at login by default. `.open_at_login_by_default()` in place of `.settings_window()` gives the same Settings window, and the app turns its switch on by itself once: at the first launch of a copy `app-kit mac release` built, on macOS 13 or later. It never touches it again, so a person who turns it off, in the window or in System Settings, keeps it off. The app's data folder keeps a mark (`open-at-login-set-once`) that it was set once, written before macOS is asked and taken away again when macOS refuses, so a refusal is tried again at the next launch, and nothing is turned on when the mark cannot be written, since an item on with no mark could be turned on again after the person turned it off. Every change made through the switch writes the mark too, whatever macOS answered, so a person's own choice is never overridden. A change made through the switch is held until a first launch's turn-on has its answer, so it is made after it and stands. Switch changes leave the mark only from this version on, and macOS answers the same for an item turned off as for one never turned on, so an app that already shipped `.settings_window()` turns the switch on once for everyone at its first release with this option, people who had turned it off before included; such an app weighs that before taking it. The mark records the app's past, never the switch's state, which is still read from macOS every time. Only a copy the release command built does this, which it marks by building with `APP_KIT_MAC_RELEASE` set to the commit: a hand build, a release-profile one included, leaves the login item as it is, and so does a copy started by the release's menu check (`APP_KIT_MENU_CHECK` set), so the worker Mac's Login Items stay as they were. A later `.settings()` takes its place, and an app whose bundle has no settings page leaves it off and logs why, since only the kit's window has the switch that turns it off. The log says `open at login: turned on at first launch, macOS says enabled` (or `requires approval`), `open at login: could not turn on at first launch (<domain> <code>: <words>), macOS says not found; the next launch tries again`, `open at login: set once already, so left as the person has it`, or why it was left: `since the release command did not build this copy`, `under the menu check`, `since it needs macOS 13 or later`, `since the app bundles no settings.html with the switch that turns it off`, `since the mark that it did could not be kept (<why>)`.
- Downloads on the Mac. macOS may ask once, the first time a download is saved, whether the app may use the Downloads folder, and shows the app's reason, which the app writes as `NSDownloadsFolderUsageDescription` in its Mac Info.plist: the file `tauri.conf.json` names in `bundle.macOS.infoPlist`, which Tauri merges into the Mac app's and never the iPhone's, such as `<key>NSDownloadsFolderUsageDescription</key><string>Example saves the files you download to your Downloads folder.</string>`. The log says `downloading a file from https://app.example.com to the Downloads folder`, then `downloaded a file from https://app.example.com to the Downloads folder, selecting it in Finder` or `a download from https://app.example.com failed, so nothing was saved`, by host only, never the file's name.
- An iPhone page with a service worker: `.limit_navigations_to_app_bound_domains(true)` on the window, with the site and `localhost` in `WKAppBoundDomains` in `Info.ios.plist`, since an iPhone web view runs a service worker only for app-bound domains.

The page:

```tsx
import { useWindowFullScreen, useWindowMenu } from 'app-kit/tauri/window';

const fullScreen = useWindowFullScreen(); // the window's buttons are hidden: the top bar starts at its usual margin
useWindowMenu('settings', () => navigate('/settings')); // Settings… (⌘,) with .settings(), the window already brought forward
useWindowMenu('sign-out', () => void signOut());
useWindowMenu('find', () => searchField.current?.focus()); // Find… (⌘F) with .find_handed_to_page(); in a browser ⌘F stays the browser's
```

The sign-in gate, given `updateLine={{ scheme: 'com.example.app' }}`, draws "Example has an update." with Update for a deploy, a release or a newer build installed (see [The update line](#the-update-line)).

The restart link (`restartLink(scheme)`, which `UpdateLine` opens) works only once a newer build is installed, so no page or frame can restart the app at will. The plugin's restart, into a newer build or after an update installs, quits the app first and opens it again through macOS once the old copy has exited, so it comes back in front and in the Dock icon the person pinned: Tauri's own restart (tauri-apps/tauri#16449) opens the new copy while the old one still runs, and the Dock gives that copy an icon of its own. The helper that opens it waits at most ten seconds, starts the app's program itself if macOS's opener fails, and falls back to Tauri's restart if it cannot start; the log says `restarting once this copy has quit`, then `relaunch helper started, waiting for process <pid> to quit` or `could not start the relaunch helper (...), restarting through Tauri`, and `plugin/src/relaunch.rs`'s tests run the helper against a stand-in opener and old process. The update that brings this to an app is still restarted by the old code, so the second icon shows once more; reading Apple Messages' `reopen` is the one other restart a page can ask for, and only while the app cannot yet read Messages. The window tells the page by a flag as well as an event, and again as each page loads, so a page that listens late still knows. A menu item is told once, by its event, as a click is, but Settings… or Sign Out chosen while the page is still loading, or while the start page waits for the site, is kept for ten seconds: `useWindowMenu` runs it as soon as the page is up, once, and only the last one chosen; after ten seconds it is forgotten. It takes a site and an installed app both on this version or newer; with either older, one chosen before the page listens does nothing, as before.

Windows. Windows sends a running app nothing when its link is opened: it starts a second copy of the app with the link as its one argument. `single_instance(builder)` registers Tauri's single-instance plugin, with its `deep-link` feature, ahead of everything else, so that copy hands its arguments to the running one and quits before any other plugin starts; the running copy's deep-link plugin reads the link from them and the window plugin takes it as it takes the Mac's, handing the sign-in to the page or loading the site with it, and brings the window forward. A second copy started with no link, as from the Start menu, only brings the window forward. A copy the link starts with none running reads it from its own arguments once it is ready. The link is taken only when its scheme is in `tauri.conf.json`'s `plugins.deep-link.desktop.schemes`, which the installer registers with Windows; nothing calls `register_all`, so a development build never takes the installed app's links. The log says `another copy of the app was started, so it handed over and quit` and then `a sign-in came back from the browser, handing it to the page` (or `before the site loaded`). Closing the window quits the app, since a hidden window with no taskbar button is a program nobody can find, unless the app asks for an icon by the clock ([Working in the background on Windows](#working-in-the-background-on-windows)); the page's own Account menu holds Sign Out, and WebView2 gives Ctrl+C, Ctrl+V, Ctrl+R and the zoom keys. `app-kit icons render --tauri` writes the `icon.ico` the installer and the taskbar show (`app-kit icons render`, below). An installer the release publishes is signed by the app's Windows workflow and updates itself (Windows releases, below); an MSI is not here.

An app moving onto the plugin drops its own copy of the sign-in Rust and the test that held it to the kit's names. An app that had its own names for full screen or a newer build ships its shell on the plugin first and moves its page to these hooks once that build is installed, or the first install misses its offer to restart into the newer build.

The decisions are tested in Rust (`cargo test` in `tauri/window/plugin/`), with the Settings window's grant checked by Tauri's own permission check built from the plugin's permission files, the menu bar as macOS holds it in `plugin/tests/menu.rs`, which builds it on the main thread and reads it back, never shown, a download in a real Mac web view in `plugin/tests/downloads.rs`, a hidden window that clicks a Download link on a page the test serves and finds the file in a Downloads folder of its own, with Finder never asked, the open link in `plugin/tests/open_link.rs`, which closes a real window kept off every screen and sends the test's own process the Apple Event macOS sends to open a link, the Settings page in a browser in `web/e2e/settings-page.e2e.ts`, and the shared names, the page hooks and the iPhone's `window.open` script in `test/tauri-window.test.ts`; `plugin/tests/readme.rs` compiles the shell above. What needs a screen is checked in the first app that takes the plugin, by its log: `the window was closed, so it is hidden`, `a newer build is installed`, `sending a link for https://… out of the window`.

#### Bringing the window back from a page

A page in the person's browser that ends something the app started, such as a consent Google will not show in the window, sends the person back by opening the app's open link, `<scheme>://open`. It brings the window to the front as a Dock click does, a closed (hidden) window too, and logs `brought the window forward for a link to <scheme>://open`, which a check of the installed app reads from `~/Library/Logs/<identifier>/`. A link that starts the app logs `a link to <scheme>://open came before the window was made; it opens as at launch` if it arrives before the window is made. The page names it with `openAppLink(scheme)` from `app-kit/tauri/window/names`, a file that imports nothing, so a page the server builds can use it as well as a React page:

```ts
import { openAppLink } from 'app-kit/tauri/window/names';

location.href = openAppLink('com.example.app');
```

Any page or app can open the link, so the window reads nothing from it but its host: a query or fragment is ignored, and a path after `open` makes it an unknown link, logged and ignored. It loads nothing and changes nothing. Chrome asks "Open Example?" the first time a site opens an app's link, unless the person ticked to always allow that site, and it refuses an app link a page opens with no click when the page already opened one since the person's last click, so a page opens the link once as it loads and offers it as a link to click too ("Open Example"). On Windows the running window already comes forward for any second launch, and on the iPhone and Android the system brings the app forward when it opens the link, so there the link changes only the log line.

#### Working in the background on Windows

A Windows app can ask to stay running with its window closed, as a Mac app does. Closing the window then hides it, an icon by the clock brings it back and shows a menu of the app's own items, the app opens when the person signs in to Windows, its window closed, and it installs updates by itself while its window is closed ([Updates by themselves](#updates-by-themselves)). An app that does not ask is as before: closing its window quits it.

The app writes the menu, a function that builds it from what the kit says. The kit calls it once the app's setup is done and again each time an update moves on or a switch changes, on the main thread, so the menu keeps no facts of its own and the app needs no other sign of a change. Its items call back into `background` from the app's own menu events:

```rust
use tauri::menu::{CheckMenuItem, Menu, MenuEvent, MenuItem, PredefinedMenuItem};
use tauri::{AppHandle, Runtime};
use tauri_plugin_app_kit_window::background::{self, Update};
use tauri_plugin_app_kit_window::Site;

/// The menu of the icon by the clock, built again by the kit each time something it reads here changes.
fn clock_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let (update, can_choose) = match background::update(app) {
        Update::Nothing => ("Check for updates".to_string(), true),
        Update::Checking => ("Checking for updates…".to_string(), false),
        Update::Found(version) => (format!("Update to {version}"), true),
        Update::Installing(version) => (format!("Updating to {version}…"), false),
        Update::Failed(version) => (format!("Could not update to {version}, try again"), true),
    };
    let version = format!("Version {}", app.package_info().version);
    Menu::with_items(
        app,
        &[
            &MenuItem::with_id(app, "open", "Open", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "update", update, can_choose, None::<&str>)?,
            &CheckMenuItem::with_id(app, "updates", "Updates by themselves", true, background::updates_by_themselves(app), None::<&str>)?,
            &CheckMenuItem::with_id(app, "sign-in", "Open at sign-in", true, background::opens_at_sign_in(app), None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "version", version, false, None::<&str>)?,
            &MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?,
        ],
    )
}

fn clock_menu_chosen<R: Runtime>(app: &AppHandle<R>, event: MenuEvent) {
    match event.id().as_ref() {
        "open" => background::open(app),
        "update" => match background::update(app) {
            Update::Found(_) | Update::Failed(_) => background::install_update(app),
            _ => background::check_for_updates(app),
        },
        "updates" => background::set_updates_by_themselves(app, !background::updates_by_themselves(app)),
        "sign-in" => background::set_opens_at_sign_in(app, !background::opens_at_sign_in(app)),
        "quit" => background::quit(app),
        _ => {}
    }
}

/// Goes over the shell's site and builder before `site.plugin()` is taken.
fn in_background<R: Runtime>(site: Site, builder: tauri::Builder<R>) -> (Site, tauri::Builder<R>) {
    (site.in_background(clock_menu::<R>), builder.on_menu_event(clock_menu_chosen))
}
```

In the shell above, under `#[cfg(target_os = "windows")]`: `let (site, builder) = in_background(site, builder);` before `site.plugin()`, and the two uses of `background` with these functions under the same condition, since the kit has them on Windows alone. `background` holds:

- `open(app)` shows the window, and is how an app that started with it closed opens it. A left click on the icon, the Start menu and the app's link do the same.
- `update(app)`, where an update stands, `last_checked(app)`, when the releases last answered, `check_for_updates(app)` and `install_update(app)`.
- `updates_by_themselves(app)` and `set_updates_by_themselves(app, on)`: off, nothing installs by itself, the releases are still asked and Update still installs. On until the person turns it off.
- `opens_at_sign_in(app)` and `set_opens_at_sign_in(app, on)`. The installed app turns it on once, at its first start, and never again. The answer is Windows' own each time, so turned off in Task Manager is off, and stays off. A build that is not installed leaves it alone. An installer run by hand over the app removes the entry, as Tauri's does, and the kit does not put it back: the log says so and the menu shows it off. An app run as an administrator writes the entry for every user of the machine, which uninstalling leaves behind and the switch can then turn off only as an administrator; an app installed for one person, as Tauri's installer does by default, does not run as one.
- `refresh(app)` builds the menu again when something of the app's own in it changed. While the person has the menu open it stays as it is, and is built again once it closes, so call it as often as something changes. `TRAY_ID` finds the icon to change its picture: `app.tray_by_id(background::TRAY_ID)`, then `set_icon`. The picture is otherwise the app's own icon (`bundle.icon`).
- `quit(app)`, which closing the window no longer does.

`site.may_restart(function)` asks the app itself, after its page, whether an update may end it now, for work the page knows nothing of. It is called on a thread of its own, with `update(app)` already `Installing`, so an app that reads that before starting such work never starts it too late. An update by itself waits until it answers true. A pressed Update asks every second for up to ten minutes, then stands as failed.

What to know before turning it on:

- The page is asked too, through `window.__APP_KIT_MAY_RESTART__`, which the kit's update line installs. The kit's start page answers yes. A page of the app's own without the update line has to answer for itself, "yes", "held" or "entered", or no update ever installs by itself.
- If Windows makes no icon, closing quits the app, since nothing would bring the window back, and an app that started with its window closed opens it.
- `bundle.windows.nsis.installMode` stays `currentUser`, Tauri's default. Any other asks for an administrator at every update, which nobody is there to answer, and `updates check` names it.
- Going back to an earlier version is the app's own to build. It should turn updates by themselves off first, or the next look installs the newer version again.
- window-state writes the window's place as the app quits, which an update does not wait for, so a window moved since the app started may come back where it was before.

The log says `the app works in the background: closing its window hides it, and the icon by the clock brings it back`, `the icon by the clock is made`, `the window was closed, so it is hidden and the app runs on; the icon by the clock, at …, brings it back`, `the window stays closed, as the app started; the icon by the clock opens it`, and for the switch `open at sign-in: turned on at the first start`, `open at sign-in: on` or why it is off.

What the kit decides is tested on a Mac, with a stand-in for Windows, in `plugin/src/background.rs`, `plugin/src/sign_in_entry.rs` and `plugin/src/updates/in_background.rs`. `plugin/tests/background.rs` runs on GitHub's Windows machine at each push that changes the plugin: the real icon, closing, opening again, the menu and picture changing, a menu changed twenty times while it is open staying as it is and its chosen line reaching the app, the sign-in entry written and removed, and a start with the window closed. Only an installed app on a person's own Windows machine can show the rest, so the first app to turn this on checks each once:

1. The icon is by the clock, a left click opens the window, a right click shows the menu beside it, and it comes back after Explorer restarts.
2. Closing leaves no taskbar button, and the Start menu brings back the same window.
3. After a real sign-in the app is running, with no window and no flash of one.
4. An update by itself shows nothing, and the page says it updated the next time the window opens. A pressed one shows the installer's progress bar and comes back in front.
5. The page of a window closed for hours, and after the machine slept, still answers whether a restart would lose anything.
6. An installer that fails leaves an app that opens, with Update offered.
7. Turned off in Task Manager, the menu shows it off, and uninstalling removes the entry.
8. Signing out and shutting down are not held up.
9. SmartScreen and Windows' antivirus let the silent installer run.
10. An icon dragged beside the clock stays there after an update. Tauri has no setting yet that would hold it.
11. The app uses no processor time after the pointer has passed over the icon, which the tray library Tauri uses has a fault in.
12. The menu open while something in it changes, as a download's percentage does, stays as it is, and shows the change the next time it opens.

### Releases and updates

`app-kit mac release`, `app-kit mac watch` and `app-kit mac key`, and the window plugin's half: a Mac app on the kit publishes a release after each landing that changes it, with nobody running anything, or with one command by hand, and every installed copy finds it and offers to update, so a Mac without a checkout stays current. The releases live in a public GitHub repository of the app's own, which holds only built apps; Tauri's updater reads its newest release's `latest.json` and checks the update's signature against the public key in the app's `tauri.conf.json` before it puts the update in place.

Once per Mac that releases: a code signing identity in its keychain, the same for every build, since macOS ties an app's permissions (Full Disk Access, for one) to its signature, and a build signed ad hoc is signed differently each time. A self-signed one is enough for apps that run only on your own Macs: Keychain Access, Certificate Assistant, Create a Certificate, type Code Signing. `security find-identity -p codesigning` lists what the keychain holds; the release takes one macOS does not trust, as a self-signed one is until it is marked trusted.

An app other people download, such as Messages Service, is signed with the team's Developer ID Application certificate instead, and the release notarizes it, since macOS blocks a Developer ID app that is not notarized on any Mac but the one that built it. `signingIdentity` may then be the certificate's SHA-1 fingerprint, the 40 hex digits `security find-identity -p codesigning` lists before its name, so the config never holds the name, which for a Developer ID is a person's: the release looks the name up in that listing, notarizes when it starts with `Developer ID Application`, checks after the build that the app's leaf certificate has that fingerprint, and never prints the name. It notarizes with the team's App Store Connect key, the one the TestFlight upload reads (TestFlight, below), through the TestFlight vault's service account when the keychain holds its token and else the signed-in `op`. Tauri's build notarizes and staples when it is given that key, and Tauri reads it only from a file, so the key is written readable by you alone into a folder of its own named for the release's process, handed to that one build in `APPLE_API_KEY`, `APPLE_API_ISSUER` and `APPLE_API_KEY_PATH`, and removed however the build ends; each release that notarizes also removes such folders of releases no longer running, which a hard kill left. Tauri only warns when it is given no key and ignores a failed staple, so before publishing the release unpacks the archive it is about to upload and requires `xcrun stapler validate` to pass on the app in it and `spctl -a -t exec -vv` to say `source=Notarized Developer ID`.

Once per app, from anywhere in its checkout, the command that does the four steps below for every Mac shell the repository holds, and for its iPhone apps what TestFlight needs (TestFlight, below) and the declaration that keeps the page clear of the notch ([An iPhone turned sideways](#an-iphone-turned-sideways)):

```sh
bun run app-kit updates check     # says what is missing, changes nothing
bun run app-kit updates set-up    # makes what is missing; safe to run again
```

A Mac shell is a `src-tauri` whose Rust builds the window plugin's Mac menu (`AppMenu::new`, or its pieces), or whose config already names an updater or a signing identity, or that has a `tauri.macos.conf.json`. `set-up` makes the releases repository and the key when they are missing, writes only the updater settings and identity the config lacks, and writes the step 4 line last, once the rest is in place, so the watcher publishes the first release after the landing that adds it. It never replaces what the app has: an updater address is kept, and its repository is the one checked (Mythic's releases repository is not named after Mythic); a config with a public key and no 1Password item by the app's name, or an item whose public key differs, stops with a line for a person, since a new key would strand every installed copy. The identity is the config's, else `--identity <fingerprint>`, else the keychain's one Developer ID Application identity, read by fingerprint so no name is printed or written; with none or several it asks for `--identity`. Every line starts `[updates]` and says `made`, `already there`, `missing`, `a person must`, or `not checked` for a native app's icon its `project.yml`'s `options.preGenCommand` may draw, which only the upload's generate makes; it exits 0 when everything is set up, 3 when something is missing or waits on a person, and 1 when a step failed. `check` reads 1Password only through the TestFlight vault's service account, as the watchers do, so it never asks on the screen, and says so when the keychain holds no token; `set-up` may ask the signed-in `op`. Since `set-up` publishes a repository and starts the first release, an app's thread runs `check` by itself and `set-up` on the owner's yes. The apps report names an app whose files lack any of it (Mac releases set up in its files).

By hand, the four steps:

1. The releases repository, public and not empty: `gh repo create <owner>/<app>-releases --public --add-readme`.
2. The key that signs its updates, from the folder holding `src-tauri`: `bun run app-kit mac key <owner>/<app>-releases`. It makes the key with no password, keeps it in 1Password's TestFlight vault as "<productName> update signing key" (the private key and the public key as two fields), where the release reads it through the TestFlight vault's read-only service account with nobody there (TestFlight, below), and prints the block for `tauri.conf.json`. It never replaces an item that exists in that vault or in Personal, where keys were kept before, and makes none when `tauri.conf.json` already names an update key, as a renamed app's does, since a new key would strand every installed copy; the key is in no program's arguments and no file.
3. In `src-tauri/tauri.conf.json`, the printed block under `plugins`, and the identity:

   ```json
   "bundle": { "macOS": { "signingIdentity": "Example Code Signing" } },
   "plugins": {
     "updater": {
       "pubkey": "<the public key>",
       "endpoints": ["https://github.com/<owner>/<app>-releases/releases/latest/download/latest.json"],
       "requireSignedVersion": true
     }
   }
   ```

   `requireSignedVersion` has the updater refuse a release whose signature was made for another version, so nobody can pass an older signed build off as a newer one in `latest.json`. Anything the build needs made before Tauri's own (Argon's icon, compiled by `actool`) goes in `build.beforeBuildCommand`, which the release's `tauri build` runs first.
4. To release after each landing with nobody running anything (Releasing after each landing, below), in the repository's root `package.json`, the folder holding `src-tauri`, `"."` when that is the root:

   ```json
   "app-kit": { "mac-release": "shell" }
   ```

   It is the one place that says the app releases on every landing, so it goes in last, once steps 1 to 3 are in place: the watcher publishes the first release after the landing that adds it, since the releases repository has none yet. `updates set-up` writes it only then.

Each release, from the folder holding `src-tauri`, at landed code:

```sh
bun run app-kit mac release
```

It refuses a Mac that is not Apple silicon, a checkout with uncommitted changes anywhere in it, a HEAD not on `origin/main`, and a folder that differs from `origin/main` (after fetching it); a config with no signing identity, one the keychain lacks, or no updater settings; an endpoint that is not a GitHub release's `latest.json`; a releases repository that is not public, is empty, or gh may not write to; and a key whose public half is not the config's. The version is one past the higher of the last release and the config's `version`, so raising the config's version starts a new minor version; only gh's "release not found" counts as no releases, and any other failure stops it. It reads the key from 1Password's TestFlight vault through the service account's token in the login keychain, or, on a Mac without the token, through the signed-in `op`, which asks for Touch ID; `--token-only`, as the watcher runs it, never asks and stops when the token is missing. It runs `bun install --frozen-lockfile`, and builds with `bunx tauri build --bundles app --config '{"version": …, "bundle": {"createUpdaterArtifacts": true}}'`, the key in the build's environment alone and `APP_COMMIT` set to the commit, which About shows, and `APP_KIT_MAC_RELEASE` too, the mark of a copy it built, which alone opens at login by default (above). It takes out any `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`, `APPLE_CERTIFICATE` and `APPLE_CERTIFICATE_PASSWORD` the shell holds, which Tauri would use in place of the config's identity and the team's key. It then refuses a build not signed by the identity, an update whose signature does not name the version (Tauri's command-line tool records it from 2.12.0), a checkout that changed during the build, and for a Developer ID app, an archive whose app is not stapled or that Gatekeeper does not call notarized. It then tries the app in the archive about to go up on a worker Mac, through fleet's `worker-run`, so nothing runs on the Mac whose screen is its owner's: there the app is started with `APP_KIT_MENU_CHECK=1`, which the window plugin's menu check reads, and chooses every item in its own menu bar and the submenus under it, the app's own items too, as a click reaches it, with Quit last. It leaves alone macOS's Hide, Hide Others, Show All, Start Dictation and Emoji & Symbols, known by what they do so an app's own Hide item is still chosen, macOS's AutoFill and its Services, Writing Tools and Speech submenus, an update item offering to install, and any item greyed out or hidden. It passes when the app answers within 10 seconds of each choice, each of the kit's own items logs that it acted, each line counting for one item (`Settings opened`, `Reload chosen`, `Back chosen`, `Forward chosen`, the zoom, Settings… or Sign Out handed to the page, an answer from Check for Updates), for an app that names two pages with `check_back_and_forward` Back and Forward land on them, the kit logs no warning or error, and Quit is chosen and ends the app; a stuck app's main thread is printed from `sample`. The worker clears only the app's folders under `~/Library` that the check itself made, and refuses to run where the app is already running or its folders are there without the check's record, since the test copy shares a real copy's folders: a record counts only while nothing in its folders changed after its check could have written them, and a copy opened during the run keeps the folders. What it clears it moves to `~/.local/state/app-kit/menu-check/set-aside/` on the worker, kept 7 days, so a real copy's data a check misjudged can be put back. While every worker is busy it waits, however long, asking again every 30 seconds and saying once a minute that it waits. On a Mac whose metamax keeps a line for the worker Macs (`~/.metamax/worker-line`, or the folder `METAMAX_WORKER_LINE` names), it holds a place there meanwhile, so no landing that started after it takes a worker first, unless it is high priority. It asks whatever its place, so now and then it gets a worker ahead of a landing that started before it. With no worker reachable, or on a Mac without `worker-run`, nothing is published. Every test passed for a release whose Settings… froze the app the first time it was chosen, since none chose a menu item the way macOS delivers a click; this check would have refused it. It publishes the archive under a name GitHub keeps as it is (`Past.the.Break.app.tar.gz` for "Past the Break"), its signature and `latest.json` as release `v<version>`, marked the latest, with notes naming the commit it was built from (`built from 1a2b3c4 (<the full commit>).`), which the watcher reads; gh makes the release a draft until every file is up, so no installed copy sees half of one. Every line starts `[mac release]`; it exits 0 published, 3 when the app did not compile, 4 when the build holds this Mac's folder paths, 5 when the built app failed its menu check, and 1 for anything else. It does not install the build: the copy in Applications takes it as an update, as every other Mac does.

Once the release is published, or fails or is stopped after its build started, it deletes the app the build left in `src-tauri/target/release/bundle/macos/` and the copy it unpacked from the update archive to check, and runs `lsregister -u` on each, since macOS registers a Mac app within a minute of its making and never drops it: the copy left in the watcher's folder was one macOS could hand the installed app's links to. The update archive and its signature stay. It first deletes Xcode's build folders of Tauri checkouts that are gone, as `iphone run` does ([Running on the Simulator or an iPhone](#running-on-the-simulator-or-an-iphone)).

The releases are public, and Rust writes each source file's full path into a program's error and log messages, so a build made in a home folder would publish the login name in it hundreds of times. The release rewrites them as it builds: Rust's `--remap-path-prefix`, in `CARGO_BUILD_RUSTFLAGS`, turns the home folder into `~` and the checkout into `app`, and `-ffile-prefix-map`, added to `CFLAGS` and `CXXFLAGS`, does the same for C a Rust library compiles. Cargo joins these with an app's own `build.rustflags`; it ignores them when `RUSTFLAGS` or `CARGO_ENCODED_RUSTFLAGS` is set, which the release takes out of the build's environment, and when an app's Cargo config sets `target.<triple>.rustflags`, so an app does not. A home or checkout folder with a space in its name is refused before the build, since Cargo splits the variable on spaces. Before publishing, it unpacks the archive about to go up and searches every file of the app in it, and the `frontendDist` folder, which Tauri stores compressed inside the program, byte for byte for the home folder and `/Users/`; one found stops the release with exit 4, naming how many and the first five with the file each is in. No rewrite reaches a library's `env!("CARGO_MANIFEST_DIR")`, or the object file paths the linker keeps when `[profile.release]` turns `debug` on, which `strings` does not show; the refusal names these. The TestFlight upload does none of this: an iPhone build goes only to Apple and the app's testers.

#### Windows releases

An app that ships on Windows and has no Mac build is released by the same command and watcher ([below](#an-app-that-ships-only-on-windows)). A Mac app that also builds for Windows publishes its Windows installer in the same release, so one `latest.json` names both, and its Windows copies update themselves as the Mac's do. Windows builds and Authenticode-signs the installer, since only Windows can, in a GitHub workflow of the app's own; the Mac release starts it, checks what it made, and signs the update with the key that never leaves the Mac. In the root `package.json`, beside `mac-release`, the workflow's file name in `.github/workflows/`:

```json
"app-kit": { "mac-release": ".", "windows-release": "windows-release.yml" }
```

The workflow's side of it, which the release relies on:

- It is started with `gh workflow run <file> --ref main -f version=<version> -f commit=<the full commit>`, so it takes `version` and `commit` inputs under `workflow_dispatch`, checks out that commit, and builds that version (`tauri build --bundles nsis --config '{"version": "<version>"}'`).
- Its run is named for both, `run-name: Windows release ${{ inputs.version }} ${{ inputs.commit }}`, which is how the release finds the run it started, and never one an earlier try left or one started from another branch, whose workflow anyone who may push a branch could change: only a run on main is taken.
- It uploads one artifact, `windows-installer`, holding the signed `*-setup.exe` and `signature.json`: `{ "status", "subject", "sha256", "builtCommit", "builtVersion" }`, the status and signer `Get-AuthenticodeSignature` gives, the installer's SHA-256, the commit it checked out (`git rev-parse HEAD`) and the version read back from the installer's file version.

The release starts the workflow once it knows the version, so Windows builds while the Mac app builds and is tried, and waits for it until 40 minutes after it started. When its watch of the run breaks off, it asks GitHub how the run stands: it takes the installer of a run that completed with success, and watches again after 30 seconds when the run is still going or GitHub cannot be reached. Once the 40 minutes are over it asks once more, so a Mac half that took longer still takes the installer of a run that finished, and a run still going is left out and cancelled. It refuses the installer unless the status is `Valid`, the checksum is the downloaded file's (the Mac cannot check an Authenticode signature, so the checksum ties the report to the file), and the commit and version are the release's; it then signs the update with `tauri signer sign --app-version <version>`, the key in that command's environment alone, and refuses a signature that names another version. The installer goes up as `<name>_x64-setup.exe` (`Past.the.Break_x64-setup.exe`), with no version in its name, so a website's link to `releases/latest/download/<name>_x64-setup.exe` always gives the newest, and `latest.json` lists it as `windows-x86_64`. The release's title then says `for Mac and Windows`.

When the Windows step fails (no run started, the run failed or ran out of time, or a check above refused it), the Mac release still publishes: `latest.json` names the Mac alone, so Windows copies stay where they are, and the previous release's installer is carried into the new release under the same name, as the download only. If that installer does not download in three tries, the release stops with nothing published, since one without it would break the website's Windows download; a previous release that holds none is followed by one without it. The release says `published for the Mac only; Windows left out: <why>`. A release stopped or failed before the installer is taken cancels the run it found; a run GitHub has not listed 2 minutes after the start is left to finish, and nothing it builds is used. An installed Windows copy, one with the installer's `uninstall.exe` beside its program, checks at launch and each time the window comes forward; the page's Update runs the installer passively, which closes the app and opens it again, and a copy run from a build folder never asks. Its checks and downloads go through the proxy Windows itself uses ([Windows' proxy](#windows-proxy)).

##### An app that ships only on Windows

Its root `package.json` declares its Windows workflow and no Mac release:

```json
"app-kit": { "windows-release": "windows-release.yml" }
```

`app-kit mac release` then builds nothing for the Mac: it starts the workflow, holds what comes back to every check above, signs the update and publishes the installer with a `latest.json` that names Windows alone, titled `<productName> for Windows <version>`. The command keeps its name and still runs on an Apple silicon Mac, where the update's signing key is read. The workflow is the one described above, the releases repository is public as any other, and the config needs the same updater settings but no signing identity, since Windows signs in the workflow. The app sits at the repository's root, its `src-tauri` beside that `package.json`, never in a subfolder.

With no Mac app to publish beside it, a Windows step that fails publishes nothing, and the release says `… ships only on Windows and its installer is not ready, so nothing is published: <why>`. It exits 3 when the same code would fail again (the run failed, took longer than 40 minutes, or its installer was refused) and 1 when GitHub could not be reached.

The watcher finds the app by that line and releases it after each landing that changes it, the workflow file counted as part of it. After an exit 3 it builds again at once when a landing changes the app or that file, or, once six hours have passed, when main has moved at all; after an exit 1 it tries again in an hour. An app that declares `windows-release` alone while its config names a Mac signing identity is held with a line, since which it means is the app's to say.

`updates set-up` and `updates check` know the app by that line, or by a `bundle.targets` of `nsis` alone with no Mac menu, identity or `tauri.macos.conf.json`. They make or name the releases repository, the key and the updater settings, ask for no identity, and write the line last, once exactly one workflow in the repository has `workflow_dispatch`, runs on Windows and uploads `windows-installer`. The workflow itself is a person's to write, as is moving an app out of a subfolder.

#### Releasing after each landing

The watcher, one pass over every app the accounts after `--owner` declare, with gh asking and publishing as the account named after `--gh-user` rather than whichever account another session last made active:

```sh
bun bin/app-kit.ts mac watch --gh-user <login> --owner worktron --owner <another account>
```

An app is one of them when its repository's root `package.json` on main declares `"app-kit": { "mac-release": "<folder>" }` (step 4 above), or `windows-release` alone for an app that ships only on Windows (above), so an app starts or stops releasing by a landing in its own repository and nothing on the Mac changes. Each pass asks GitHub's GraphQL API once per account, for every 100 repositories, which repositories the account owns (never a fork, an archived one, or one it only collaborates on, since what is found is signed and published), with each one's main head and root `package.json`, at one point of the 5,000 an hour GitHub allows. An app found for the first time, or no longer found, is a line. When GitHub cannot be asked, the apps found last are watched as before, with a line when it starts failing and one when it works, and the pass exits 1. Git addresses after the accounts, `<git url>[#<folder>]`, are watched whether or not they declare, as given, and not a second time when found; an app whose Tauri project is in a subfolder names it after a `#`, as the TestFlight watcher's do (TestFlight, below). A found app is cloned over SSH, `git@github.com:<owner>/<app>.git`, since https would go through gh's active account.

A background job runs it every five minutes from a copy of the kit at a release tag, on the Mac whose keychain holds the apps' signing identities, as the TestFlight watcher runs. The launchd job of either watcher leaves `ProcessType` at `Standard`: `Background` holds every build it starts at the lowest priority, where a busy Mac gives it a few percent of a core. For each app whose main GitHub gives as the head it judged last, it does nothing, not even a fetch. For any other it fetches main into its own clone under `$XDG_STATE_HOME/app-kit/mac-release/<app>/` (`~/.local/state/app-kit/mac-release/<app>/` by default), refusing a clone of another repository, such as another account's of the same name, and pointing one of the same repository made from another address (https, say) at the new one, and when main's head is the one it judged last it does nothing and writes nothing. Otherwise it checks out main's commit, removes everything not committed but `node_modules` and `src-tauri/target`, and reads the latest release of the releases repository the app's updater asks. The commit its notes name decides: the changes from it to main's head are judged together, so a release by hand is never repeated, and an app change followed by a documentation-only landing still releases. Which files count is the TestFlight watcher's rule, and also never Rust test modules (`*_test.rs`, `*_tests.rs`, `test_*.rs`), folders named `test-` something, such as a check server or a test app, or `playwright.config.*`. A last release whose notes name no commit on main, as releases before the notes named one do, holds the app with a line until one release by hand from main, so starting the watcher never publishes by itself. An app to release runs `bun install --frozen-lockfile` and its own `bun run app-kit mac release --token-only` at utility priority, below the apps in use and above the lowest, keeping the Mac awake while it runs, so each app's pinned kit decides how it is built; an app whose kit has no `--token-only` waits with a line, and the landing that upgrades it releases. The install has 10 minutes and the release 75, which holds Apple's notarization and the wait for a worker Mac; a release that did not compile, whose build holds this Mac's folder paths, or whose built app failed its menu check, is held, since the same code builds the same way, and any other failure is tried again after an hour. After a held build, a landing that changes the app's own files since the held commit is built at once. When only the rest of the repository changed, main is built at most once every six hours, counted from the held build, since the menu check can pass on a later try: a landing inside the six hours writes one line saying when main is tried again, and once they have passed main's newest commit is built without waiting for another landing. Main that has not moved since the held commit is not built again. A release published by hand from the held commit or a later one ends the wait. A pass in which a step failed for any app exits 1, and a watcher stopped mid-pass stops the release it started.

Every decision is one line in `~/.local/state/app-kit/mac-release/mac-release.log`, with its reason:

```
2026-11-10T13:55:02.000Z messages-service: watching: main's package.json declares a Mac release from the repository's root
2026-11-10T13:55:02.000Z timescale: watching: main's package.json declares a Mac release from desktop/
2026-11-10T14:00:03.000Z messages-service: releasing 1a2b3c4: app files changed since v0.1.4 (9f8e7d6) (src/App.tsx)
2026-11-10T14:12:41.000Z messages-service: released 0.1.5 from 1a2b3c4
2026-11-10T15:20:02.000Z messages-service: skipped: no app files changed since v0.1.5 (1a2b3c4)
2026-11-10T15:20:04.000Z timescale: held: the last release v0.1.8 names no commit on main; release once by hand from main, and the next landing is judged from it
2026-11-10T15:40:12.000Z messages-service: held: 5e6f7a8's built app failed its menu check: Messages Service 0.1.6 failed its menu check, so it is not published: menu check: failed on worker-a: the app stopped answering after Settings… (2 of 9) was chosen; held until a landing changes the app, or main has moved and six hours have passed (build-412.log)
2026-11-10T15:55:02.000Z messages-service: skipped: 7b8c9d0 is not built: the build of 5e6f7a8 was held and no app files changed since; main is tried again at 2026-11-10T21:40:12.000Z, or once a landing changes the app
2026-11-10T16:00:01.000Z github: failed: asking GitHub which apps declare a Mac release: gh could not ask GitHub about worktron's repositories: HTTP 502; watching the 2 apps found last, with a line when it works
2026-11-10T16:05:02.000Z github: asking GitHub which apps declare a Mac release works again (failing since 2026-11-10T16:00:01.000Z)
```

Each release's output is in `<app>/build-<n>.log`, `n` main's commit count, with the try before it, for the ten newest.

Once per Mac that runs it:

1. The TestFlight vault's service account token in the login keychain (TestFlight, below).
2. Codesign allowed to use each signing identity's private key without asking, or the first release with nobody there waits on a question on the screen. From Terminal, sign a scratch copy of a program with the identity: `cp /usr/bin/true /tmp/codesign-check && codesign --force --sign <signingIdentity> /tmp/codesign-check`. If macOS asks whether codesign may use the key, type the login password and click Always Allow; a second run that asks nothing shows it took.

Once per app that released before its key lived in the TestFlight vault, move the key there, which the release names when it finds none:

```sh
op item move "<productName> update signing key" --current-vault Personal --destination-vault TestFlight
```

1Password moves an item by copying it and deleting the original, so check that the copy has its "private key" and "public key" (`op item get "<productName> update signing key" --vault TestFlight --format json`), that the public key is `plugins.updater.pubkey`, and leave the original in Recently Deleted until a release from the TestFlight vault has published: a lost key strands every installed copy.

The first install on a Mac, from the release, with nothing marked as downloaded from the web, so macOS opens it without asking:

```sh
gh release download --repo <owner>/<app>-releases --pattern '*.app.tar.gz' --dir /tmp/<app>-release && tar -xzf /tmp/<app>-release/*.app.tar.gz -C /Applications
```

The installed app, on the window plugin, with no line in its shell: when `tauri.conf.json` has `plugins.updater`, the plugin registers Tauri's updater itself and asks the releases at launch, each time the window comes forward, and on the Mac once an hour by itself, never two asks at once and never while an update installs. A newer version found is offered in the menu, whose Check for Updates… after About asks at once and shows the answer in place (up to date, Update to 0.1.9, Updating to 0.1.9…, or that it could not), and to the page by `useAppUpdate`, which `UpdateLine` (above) offers as Update, told again as each page loads. Update, from the menu or the page's link to `updateLink(scheme)`, downloads the update, checks its signature, puts it in place of the app and restarts into it; a later release found meanwhile takes the place of the one offered, and one withdrawn since, so that the releases name no newer version, is offered and installed no more. With none found yet, Update asks the releases at once and installs what they name, and otherwise reloads the page, so the page's Update for a newer deploy never leaves a release unseen. A build run outside an app bundle, as `tauri dev` runs one, never asks, and its menu says updates come only in the installed app. A copy built by hand carries the config's version, below every release, so it is offered the last release; nothing is lost by taking it. An app that builds its own menu instead of `AppMenu` adds `update_item(app)` to it. Each decision is in the app's log: `updates are on`, `version 0.1.9 is released, running 0.1.8, offering Update`, `no newer version is released`, `version 0.1.9 installed, restarting into it`, then the restart's lines (above), and in the new copy `updated from version 0.1.8 to 0.1.9; the update line says so`.

#### Updates by themselves

On the Mac a release found also installs with nobody pressing anything, so a person who keeps the app's window closed, as an app that works in the background is kept, still runs the newest version. Once a minute the app looks: when the person has been away for five minutes, it downloads the release, checks its signature and puts it in place, telling neither the page nor the menu. Away is the screen locked, whatever windows are open, or no window of the app on screen (closed, minimized or hidden with ⌘H; the Settings window counts as on screen). A Mac nobody touches with its screen unlocked is not away, since someone may be reading. The screen unlocked onto an open window, or a window opened, while it downloads keeps it from going in place, and it waits again. Then it asks the page whether a restart would lose anything, through `window.__APP_KIT_MAY_RESTART__`, which the kit's update line installs (`mayRestart`): "held" while the app holds a `holdNewBuild`, while a `request` that changes something (any method but GET and HEAD) is unfinished, or while the update line has `restartsWhileAway` false; "entered" while the page holds text in a field or a changed choice; and otherwise "yes". `restartsWhileAway` is what `reloadsItself` is unless given, since a view that keeps something only in memory loses it in a restart as in a reload. An app that never reloads for a deploy, but loses nothing to a restart while the person is away, gives `reloadsItself: false, restartsWhileAway: true`.

On "yes", with the person still away, it restarts into the new version in the background (`open -g`), without taking the keyboard: the plugin turns away Tauri's own request to bring the app forward as it starts, so the app's shell needs no line for it. A window that was closed, minimized or hidden is left closed. One that was open behind the locked screen shows again, behind the other apps' windows, where it was and on the address it was on, its query and fragment included, when that address is on the app's own site, handed over in a file in the app's data folder that only this account can read and the new copy deletes; one in full screen comes back as a plain window. The page loads anew there, so an app restores its own scroll position and drafts, which a function given to `holdNewBuild` is asked in time to put away (see [A newer build at a move to another screen](#a-newer-build-at-a-move-to-another-screen)). The update line then says "Argon updated to 0.1.9." with OK. Any second window of the app still open, a popup one of its pages opened or Settings, hidden or minimized included, keeps it from restarting until it is closed, since the restart would close it with anything typed in it, and only the main window's page is asked. A page that does not answer, as one on an older kit, never restarts by itself: the version waits in place, and the line's Update restarts into it. An app that does work a restart would cut off and `request` does not carry (an upload by another way, a recording) wraps that work in `holdNewBuild()` and lets it go when it ends. An app in a folder it cannot write without an administrator's password, which nobody is there to give, and an install that failed, wait for Update until the next hourly ask. On Windows only an app that works in the background installs by itself (below); any other quits when its window closes, so its updates wait for Update.

The log names each decision, and each wait once, then once an hour: `version 0.1.9 waits to install by itself: a window of the app is on screen`, `… until no window has been on screen for 5 minutes`, `no window has been on screen for 5 minutes, installing version 0.1.9 by itself` (with `(the screen is locked)` after the minutes when it is, which every line here counts as no window on screen), `version 0.1.9 downloaded, but a window of the app came on screen meanwhile, so it waits to install by itself`, `version 0.1.9 installed by itself; it restarts into it once no window is on screen and the page says nothing would be lost`, `version 0.1.9 is installed and waits to restart: the page holds it (holdNewBuild, a request still writing, or restartsWhileAway false)` (or `holds something the person entered`, or `did not say it may`, or `another window of the app is still open`), `restarting into version 0.1.9 quietly: no window is on screen and the page says nothing would be lost`, and in the new copy `updated from version 0.1.8 to 0.1.9, by itself while the window was closed, so the window stays closed; the update line says so` and `the window stays closed, as it was when the update installed by itself; the Dock opens it`, or, after a locked screen, `…, by itself while the screen was locked, so the window shows again where it was; the update line says so` and `the window shows again where it was, without taking the keyboard, since it was open when the update installed by itself`. The window plugin's `tests/updates_by_itself.rs` runs the whole path in a real window off screen, from a release published while the app runs to the quiet restart, a window opened during the download included, a window open behind a screen a stand-in says is locked, which installs, restarts and shows again on its address without taking the keyboard, and not while unlocked, with a second window open or while the page holds it, and Update pressed before any release was found asking the releases and installing the one they name, into a scratch app bundle, through a stand-in for macOS's opener. A Windows copy does the same with no menu, once the release publishes its installer (Windows releases, above): Update runs the installer passively and Windows' installer opens the app again, logging `downloading version 0.1.9; Windows then runs its installer, this copy ends and the app opens again`.

An app that [works in the background on Windows](#working-in-the-background-on-windows) does the same there, with these differences:

- Windows' installer ends the running app before it changes anything, so the page is asked before the install, not after, and then the app (`Site::may_restart`). The order is: no window open for five minutes, the download and its signature, no window opened meanwhile, the page's yes, still no window, the app's yes, a last look for a window, the installer. That last look and the installer's start are one step no window can open in between. A download that waits on the page or the app is kept, not made again.
- A minimized window counts as open, so an update never closes a window the person left in the taskbar. A window never closed waits until it is closed, or until the next sign-in.
- An app that started with its window closed, at sign-in or after an update by itself, does not wait the five minutes until its window has been opened, and asks releases that did not answer again a minute later, since the network may come up after the app.
- By itself the installer runs silently and the app opens again with its window closed. Pressed, from the menu or the page, it shows its progress bar and the app opens again with its window, whatever the page holds, since the person asked.
- A version whose installer ran and left the app on the older one is not tried by itself again: it waits for Update, and the next version is tried as usual. When Windows refuses to start the installer the app stays as it was, with its icon, and says it could not update.

Its lines are `the app started with its window closed, downloading version 0.1.9 to install by itself` (or `no window has been open for 5 minutes, …`), `version 0.1.9 is downloaded, and its signature is the app's`, `version 0.1.9 is downloaded and waits to install by itself: …` with the reason, `installing version 0.1.9 by itself: no window is open, and the page and the app say nothing would be lost; the app opens again with its window closed`, and in the new copy the same `updated from version …` as the Mac's.

The release is tested against stand-ins for gh, 1Password, the keychain, codesign, Tauri's build, stapler and Gatekeeper in `test/mac-release.test.ts`, the watcher against real git repositories and stand-ins for gh, with GitHub's recorded answer to its question (`test/fixtures/github/`), bun and the release in `test/mac-watch.test.ts`, and the key in `test/mac-key.test.ts`; the window's half in Rust (`plugin/src/updates.rs`), against a releases feed the test serves with a release signed as Tauri signs one, through the check, the offer to the page and a download whose signature is checked, and a feed signed by another key or for another version, which is refused. Putting an update in place of a running app and restarting it need the app installed and its window on the screen, so they are checked in the first app that takes it, by its log.

#### Windows' proxy

A company can have every program reach the web through its proxy, and tell Windows which one by an address, by a script ("Use setup script" in Windows' proxy settings, an automatic configuration or PAC file) or by a script Windows finds on its network ("Automatically detect settings"). The page's requests heed all three, since WebView2 makes them. Rust's HTTP libraries read only the address, so a company that names its proxy by a script would let the page through and nothing else.

The kit's update checks and downloads on Windows go through the proxy Windows uses for each address, with nothing to turn on. An app that makes requests of its own from Rust, as one that asks its releases for something the updater does not, asks for the same answer, on Windows alone:

```rust
let client = reqwest::Client::builder();
#[cfg(target_os = "windows")]
let client = client.proxy(reqwest::Proxy::custom(tauri_plugin_app_kit_window::proxy_for_address));
let client = client.build()?;
```

`proxy_for_address(&url)` gives the proxy's address, or none when the request goes straight out. Handed to reqwest as above it is asked for each request, a redirect to another host included, so one client serves for as long as the app runs. An app with another HTTP library calls it with each address it is about to ask. What to know:

- Looking for a script on the network can take seconds the first time, so it is never called on the main thread.
- When there is no script to find, or it cannot be run, the proxy set by address counts, then none, as in Windows. A script that failed is tried again after 30 seconds.
- Where a script names several proxies the first one is given. SOCKS proxies are passed over.
- A proxy that asks for a name and password is given none, so it refuses the request. A script's server that asks for them is given none either, and the script counts as one that cannot be run.
- `HTTPS_PROXY` and the like are not read, since the page does not heed them either.

The log says `requests to github.com go through the proxy proxy.example.com:8080, as Windows' settings say`, or `go straight out`, once for each host and again when it changes, and `the script Windows' settings name for proxies could not be run (WinHTTP error …)`. How the settings are read is tested on a Mac (`plugin/src/windows_proxy.rs`), and `plugin/tests/windows_proxy.rs` has GitHub's Windows machine ask a release, and download it, through a proxy only a script names.

### Desktop sign-in

`app-kit/tauri/sign-in` and, for the server, `app-kit/tauri/sign-in/server`: Google refuses to sign in inside a desktop app's web view, so the app's window opens the default browser for it, and the browser hands the sign-in back through the app's own link. Practices' `rules/desktop-apps.md` and `rules/tauri.md` say why. The kit holds every decision and request; the app draws its own screens from the states the hooks give, and its shell passes the link into the page. The window's page is the app's own site, served by the server that mounts the routes, as a Tauri window onto the hosted app is, since the browser page and the routes are on the page's origin.

Any app on the computer can claim the app's link scheme, and any can open the browser page, so two things keep another app from signing in as the person. The link carries only a one-time code, which the server turns into a ticket only for the secret the window keeps and never sends, so a caught link is worth nothing. And the browser page hands over only when the person clicks, since nothing in its address tells the app's window from another app that made up its own secret: the page names the account and the app, and says to go on only if the person just started signing in from the app. Only links the operating system proves belong to the app (Apple's associated domains) make this safe without the click, which so far only the iPhone's sheet does (iPhone sign-in, below).

1. The window opens `desktopSignInAddress(account)` in the browser, or `desktopSignInAddress(account, 'microsoft')` for Microsoft, which adds `with=microsoft` (`WITH_PARAM`) to the address and notes the provider in the window's tab, so the account it signs in as is remembered as Microsoft's: `/desktop-sign-in`, with the fingerprint of a secret kept in the window's own storage as its nonce, and the account chosen in the window: `{ account }` for Continue as that account, `'choose'` for Use a different account, which shows Google's list even when the browser is signed in, or `null` for Continue with Google with no account remembered, which takes whoever the browser is signed in as. A second click for the same provider asks with the same secret; a click for the other provider asks with a new one, so a tab still open at the first provider cannot sign the window in.
2. In the browser, signed out, the sign-in gate given `iphoneSignIn` goes to Google itself (iPhone sign-in, below); without it, the app's sign-in screen goes to the provider the window asked for, `desktopSignInRequest().with` (Google unless the address names Microsoft, as from a window built before it could), once per tab when `startGoogleHere()` says so, for `desktopSignInRequest().account` (the provider's list for `'choose'` or `null`): `signIn[asked.with](asked.account ?? 'choose')`. A window that asked for Microsoft always goes there from this tab before handing over, even when the browser is signed in to the app as the account named, so pressing Microsoft never hands over a session made with Google. Signed in, `useDesktopSignInBrowserPage({ session, scheme })` decides; signed in as another account than the one named, or asked for Google's list, it signs out first, and the sign-in screen goes to Google; back from Google, whoever was picked there goes over. Back from Google means this tab went from the page. When the account picked at Google belongs to another Chrome profile, Chrome moves the return into that profile, whose tab has none of the first tab's storage and whose provider cannot finish a sign-in another profile started. The address Google returns to carries the page to go back to, so that tab comes back to it signed out and, being a new tab, goes to Google once from there for the account asked. The account belongs to that profile, so Chrome keeps the return there, and the tab lands on the hand-over with its click. Refused again, it stops at the sign-in screen saying Google did not finish. A tab there already signed in to the app as someone else signs out and goes to Google as usual. Then it is `ready`: the app draws the account and a button that calls `handOver()`, as one plain step nobody takes for being signed in already: a heading such as "Finish signing in to Example", the line "Signed in as ana@example.com. Continue only if you just started signing in from Example.", and a button "Continue to Example", which names no address, so it fits a phone. The condition is what the click is for, since another app can open this page. On the click it asks the server for a one-time code for the window's fingerprint, opens `<scheme>://sign-in?ticket=<code>&nonce=…`, and closes the tab once the server says the app has signed in. After a trip to Google the browser will not close the tab, so the app says the window is signed in. `again()`, for a link that expired or a sign-out that failed, is the person's click too. In another site's frame the page is `not-from-app` and never offers the click. Opened by the iPhone's sheet waiting for the hand-back over https, with `back=https`, in an iPhone's or iPad's browser, it skips `ready` and goes to `backLink`, `<site>/desktop-sign-in/back#ticket=<code>&nonce=…`, instead; in any other browser it ignores `back=https`, since a program on a Mac could add it and read the address from the browser's history.
3. The shell, given that link, dispatches `DESKTOP_SIGN_IN_EVENT` with `{ ticket, nonce }` when the page has set `DESKTOP_SIGN_IN_LISTENING`, else loads the app's address with `TICKET_PARAM` and `NONCE_PARAM` in its fragment, which the browser never sends, so the code is in no server's log. The fields keep the names installed shells take, so the code travels as `ticket`. It JSON-encodes both values into its script and checks their characters, since any app on the Mac can open the link. The kit's window plugin does all of this (A window onto the hosted site, above), held to these names by the kit's own test; an app that writes its own shell instead holds it to them with a test that reads its Rust.
4. The page calls `listenForDesktopSignIn()` from its first script, and `useDesktopSignInWindow(session)`, only when the nonce is the window's own fingerprint, turns the code into a ticket at the server with its secret and signs in with it through the adapter's `ticket`. The secret is used up once the ticket works, so a fresh code after an expired one still signs in; links that come while one is being taken, or while signed in, are dropped. An iPhone app runs the browser page in Apple's sign-in sheet instead, which returns the link to the page (iPhone sign-in, below).

A later Google consent, such as asking for calendar access after sign-in, starts in the browser the same way: Google refuses it in the window, and Clerk refuses to finish a trip to Google that the window started (`authorization_invalid`), since Google returns to Clerk in the browser.

The server mounts the routes where the kit asks for them, behind its own sign-in check, which lets through `DESKTOP_SIGN_IN_OPEN_PATH` alone: there the window, still signed out, turns its code into a ticket, and the secret is its proof. An app tests that through its whole server, with the check in front, since the kit's own tests mount the routes bare. The ticket is made only then, so it never travels in a link; every refusal there logs a line starting `[desktop-sign-in]`.

```ts
import { DESKTOP_SIGN_IN_OPEN_PATH, DESKTOP_SIGN_IN_ROUTES, desktopSignInRoutes } from 'app-kit/tauri/sign-in/server';

// The paths the app's sign-in check lets through with no one signed in.
const OPEN_PATHS = new Set(['/api/health', DESKTOP_SIGN_IN_OPEN_PATH]);

app.route(DESKTOP_SIGN_IN_ROUTES, desktopSignInRoutes({
  // A session's person only, never a key for agents': a code signs its holder's window in as that person.
  userId: (c) => getAuth(c, { acceptsToken: 'session_token' })?.userId ?? null,
  makeTicket: async (userId) => (await clerk.signInTokens.createSignInToken({ userId, expiresInSeconds: 60 })).token,
}));
```

Every request the part makes carries the session's own token, so it works without the gate. The server half needs Hono 4.

### Reading Apple Messages

`app-kit/tauri/apple-messages` for the page, `app-kit/tauri/apple-messages/server` for the server, and a Tauri plugin for the Mac shell, in `tauri/apple-messages/plugin/`: a Mac app reads the texts in Apple Messages, with names from Contacts, and hands them to its server batch by batch from where the last upload stopped. Apple offers no server access to Messages and no API for it on the Mac: macOS keeps every text in `~/Library/Messages/chat.db` and opens it only to an app the person has added to Full Disk Access, which no prompt can ask for. argon-watcher is the first app.

What it reads: every text, in the order Messages wrote them, with its chat, the chat's people, the sender, the service (iMessage, SMS or RCS) and when it was sent; the words from the text column or decoded from the archived body Messages has written since macOS 13. Names come from the Contacts database files, read under the same Full Disk Access, all or nothing: when Contacts cannot be read, nobody is called unknown. A text's sender is on a card when the last 10 digits of both are the same. When no card has them, as for a friend abroad whose number was saved without its country code, the whole numbers are compared, without zeros at the front (a "(0)" after a country code included) or an extension, and match when one ends with the whole of the other and the shorter has at least 8 digits. When that fits contacts with different names, the text has no name, so an app shows the number instead of a guess. What it leaves: reactions, texts the person deleted (in Recently Deleted), a group text Messages names no sender for, edits and unsends after a text is first read, texts Messages has in no chat, and attachments beyond a line, "[photo]" or "[attachment]". Messages may write a text a moment before its chat, so a text with no chat waits, and the texts after it with it, only while it may still be being written: while its own date is within five minutes (`HOLD_WITHIN_MS`), or while no later text has a chat, as when a Mac that was off takes in older texts, when there is nothing after it to hold up. It waits at most 20 reads (`HOLD_READS`); any other is skipped the first time it is read. It never writes to either database, and opens them read-only while Messages writes, which is right for a database in write-ahead-log mode. Every decision logs a line starting `[apple-messages]` in the app's log, including a text whose body did not decode, which is left out rather than guessed at.

The shell builds the plugin from the kit that bun installed, for the Mac build only. In `src-tauri/Cargo.toml`, with the path from `src-tauri` to the `node_modules` that holds the kit:

```toml
[target.'cfg(target_os = "macos")'.dependencies]
tauri-plugin-apple-messages = { path = "../node_modules/app-kit/tauri/apple-messages/plugin" }
```

The plugin reads with rusqlite 0.41 and its bundled SQLite, and Cargo lets an app hold only one version of SQLite's library: an app that also uses another SQLite crate (sqlx, Tauri's SQL plugin) takes a version that agrees with it.

In the shell, the plugin and its permission both only on the Mac, since a permission the shell names that no plugin defines stops the app at launch, as it would on the iPhone:

```rust
use tauri::ipc::CapabilityBuilder;
use tauri::Runtime;

/// Only the Mac has Messages to read, so the plugin is registered for the Mac build only.
fn with_messages<R: Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    #[cfg(target_os = "macos")]
    let builder = builder.plugin(tauri_plugin_apple_messages::init());
    builder
}

/// The page's capability, which on the iPhone must not name a plugin that is not built there.
fn page_capability(page: CapabilityBuilder) -> CapabilityBuilder {
    #[cfg(target_os = "macos")]
    let page = page.permission("apple-messages:default");
    page
}
```

The page's four reading commands, through `macMessages()` (the plugin's other two, for Messages Service, are below):

- `status()`: `{ access, contactsRead }`, where `access` is `granted`, `denied` (not in Full Disk Access yet, or added and not reopened since) or `no_database` (Messages never used on this Mac).
- `since(afterRowid, sinceMs)`: up to 500 texts after a row, or with `afterRowid` null from the first text sent since `sinceMs`, as `{ texts, scannedTo, maxRowid, contactsRead }`. It rejects with its reason as a string.
- `openFullDiskAccess()`: System Settings at Privacy & Security, Full Disk Access, that address only.
- `reopen()`: quits and opens the app again, since macOS may apply a new grant only at launch. It works only while `status()` is not `granted`, so no page can restart the app at will, and rejects otherwise.

The setup page is the app's, in words like these: what the app reads and where the texts go; then "Open System Settings" (`openFullDiskAccess`), "Turn on the switch beside the app, or add it with the + button", and once the person comes back still denied, "Reopen" (`reopen`). Check `status()` again whenever the window comes back into view.

The person chooses how far back the app reads when they turn reading on, from `HOW_FAR_BACK`: the last 2 weeks, the last 3 months, the last year, or everything, with `HOW_FAR_BACK_DEFAULT_DAYS` (the last 3 months) picked to start. Messages Service's window offers the same choices. `readFromFor(days, now)` turns the choice into the first day read, `readFrom`, which the app keeps beside its mark; it throws for a number that is not one of the choices. Both are in the page's entry and the server's.

`catchUp` reads from the app's mark to the end, batch by batch, and hands each batch to the app's upload; the app runs it on its own clock (once a minute, beside its other polls) for each place its texts go:

```ts
import { catchUp, macMessages } from 'app-kit/tauri/apple-messages';

const messages = macMessages();
const { uploaded, toEnd } = await catchUp({
  mark: { readMark, readFrom }, // the server's mark (null before the first upload), and the first day read
  read: messages.since,
  upload: (batch) => request('/api/messages', { method: 'POST', body: JSON.stringify(batch) }),
});
```

Each batch is `{ texts, scannedTo, reset }`. The server stores the texts keyed by `guid`, so a repeat stores nothing twice, and keeps `scannedTo` as the mark for the next read. `scannedTo` counts rows the reader skipped (reactions, rows older than `readFrom`), so a batch of only reactions still moves it. `reset` is true when Messages rebuilt its database below the mark: the read starts again from `readFrom`, so nothing the person chose is left out, and the mark moves back to `scannedTo`. Rows count only in the Mac's own database, so the app keeps which Mac a mark belongs to, and refuses another Mac's upload, under the same lock it stores with. A first read starts at `readFrom`, and every later read keeps to it, so an old text Messages syncs in late from before it stays out.

The server checks each upload against the limits the plugin cuts to, so a batch the plugin read is never refused: `MAX_TEXT_UNITS` (20,000), `MAX_FIELD_UNITS` (300, for a chat's id and name and a person's handle and name), `MAX_PARTICIPANTS` (100), `MAX_GUID_UNITS` (200), `MAX_SERVICE_UNITS` (40) and `BATCH_SIZE` (500), each counted as JavaScript counts a string's length:

```ts
import { MAX_FIELD_UNITS, MAX_TEXT_UNITS, type MacText } from 'app-kit/tauri/apple-messages/server';
```

A development build run from a terminal is checked against the terminal's Full Disk Access, not the app's, and reads that Mac's real Messages if the terminal has it: a check of the reader runs its tests, which read made-up databases, never a development build against the Mac's own.

**Through Messages Service.** Messages Service is a Mac app, in its own repository, that holds the one Full Disk Access grant and pushes texts to the server of each app the person connects, as they arrive, whether or not the app has a Mac app or is open. An app takes it in from the kit in three parts.

The server mounts the routes the service talks to, at `MESSAGES_SERVICE_ROUTES` (`/api/messages-service`), and its sign-in check lets through `SERVICE_OPEN_PATHS` under it (`/about`, `/connect`, `/texts/…`): the service has no session, so `/connect` is proven by a one-time code and each push by the connection's signature. The app keeps each connection (its person and secret) and stores texts keyed by `guid`, so a batch sent again stores nothing twice:

```ts
import { MESSAGES_SERVICE_ROUTES, messagesServiceRoutes } from 'app-kit/tauri/apple-messages/server';

app.route(MESSAGES_SERVICE_ROUTES, messagesServiceRoutes({
  name: 'Example', // shown in the service's window under the app's host
  userId: (c) => getAuth(c, { acceptsToken: 'session_token' })?.userId ?? null, // a session's person, never an agent's key
  account: (userId) => people.email(userId), // shown in the service's window, so a link made for someone else's account is seen
  connect: (userId, secret) => connections.add(userId, secret), // answers the connection's id
  connectionOf: (id) => connections.get(id), // null once the person turned it off: the service's next push gets 410 and stops
  store: (userId, batch) => savedTexts.add(userId, batch),
}));
```

A connection's pushes are signed the Standard Webhooks way (`webhook-id`, `webhook-timestamp` within five minutes, `webhook-signature`, with the `standardwebhooks` package) with the secret the service made for it; anything else is refused and logged with a line starting `[apple-messages]`, never with a text's words. A batch is at most `BATCH_SIZE` texts, each within the limits above (`checkTexts`). The service keeps its place in the person's texts and moves it only on a 2xx answer, so a server that was down gets the texts it missed.

The page, signed in, asks its server for a code and opens the connect link; the service asks the person in its own window, naming the app's host, the name from `/about` and the account the code was made for (`account`), so a link someone made for their own account and sent to another person shows that account, and nothing flows until they say yes there:

```ts
import { MESSAGES_SERVICE_ROUTES, connectLink, messagesService } from 'app-kit/tauri/apple-messages';

const { code } = await request(`${MESSAGES_SERVICE_ROUTES}/code`, { method: 'POST' }); // with the session's bearer token
const link = connectLink({ address: `${location.origin}${MESSAGES_SERVICE_ROUTES}`, code });
// In the Mac app: open the service, installing it first when it is missing, then hand it the link.
await messagesService().installService('ABCDE12345'); // the 10-character Apple Developer team that signs the service
await messagesService().openConnectLink('ABCDE12345', link);
// In a browser: location.href = link, with a link to the service's download (SERVICE_LATEST_JSON's release) beside it.
```

`installService` opens an installed copy and never replaces it: macOS refuses one app changing another's files unless the same team signs both, and the service updates itself. When it is missing, it downloads the latest release, the same archive the service's updater takes, unpacks it into a fresh folder beside Applications, and checks it there with codesign: Apple's chain, the given team, notarized by Apple, and the service's bundle identifier. Only a copy that passes is moved into `/Applications` (`~/Applications` when that is not writable) and opened. A refused install leaves nothing behind, and the hidden folder left by one the app quit under is removed by the next install. The check is the only one, since a file an app downloads itself carries no quarantine mark and macOS does not check it on opening. An installed copy goes through the same codesign check before it is opened, and one that fails is refused rather than opened, so a bundle that only borrows the service's name and identifier never gets the person's Full Disk Access grant. `openConnectLink` hands the connect link, and nothing else, to that checked copy by its path, so another app that claims the `messages-service:` scheme never sees the code: the window opens no other app's links itself.

An app moving onto the plugin from its own reader ships its Mac release first: the page comes from the server and the shell from the installed build, so a page that calls the plugin before that build is installed reads nothing.

### An iPhone turned sideways

A Tauri iPhone app that turns with the phone declares its scenes in `src-tauri/Info.ios.plist`:

```xml
<key>UIApplicationSceneManifest</key>
<dict>
  <key>UIApplicationSupportsMultipleScenes</key>
  <false/>
</dict>
```

Without it, tao, the library Tauri makes windows with, makes the app's window before iOS has the scene it belongs to, and the window never learns which way the phone is turned. Sideways, iOS then keeps giving the page the upright margins: on an iPhone 17, `env(safe-area-inset-left)` and `env(safe-area-inset-right)` stay 0 where they should be 62, so the page runs under the notch, and 62 is kept empty at the top. Every iPhone app should have it, since Tauri's iPhone project lets the phone turn unless the app says otherwise.

`bun run app-kit updates set-up` adds it and keeps everything else the file holds, its comments too; `updates check` says when it is missing. A scene declaration the app already has, in any plist Tauri's build reads, is left as it is. tao older than 0.36 crashes a release build at launch with the declaration (https://github.com/tauri-apps/tao/issues/1244), so with an older one in the app's `Cargo.lock`, or no `Cargo.lock` to read, the command asks for that first and leaves the declaration out: `cargo update` in `src-tauri` raises Tauri, and tao with it. A native Xcode app has no tao and is not asked.

To see it, turn a windowless Simulator with an XCUITest that sets `XCUIDevice.shared.orientation = .landscapeLeft`, which `simctl` cannot do, on a page that prints its margins.

### iPhone notifications

`app-kit/tauri/iphone-notifications` for the page, `app-kit/tauri/iphone-notifications/server` for the server, and a Tauri plugin for the shell, in `tauri/iphone-notifications/plugin/`: an iPhone build gets notifications through Apple's push service, and a tap opens the page the notification is about, whether the app was closed, in the background or in front. Tauri's own notification plugin shows only notifications the app makes itself. The plugin is the kit's copy of tauri-plugin-mobile-push 0.1.4 (MIT or Apache 2.0), changed so that a tap reaches the page: the original receives it but never hands it over, and listens for taps only once the page asks for a token, after a tap that launched the app is gone. argon-watcher is the first app.

How a tap reaches the page: the plugin keeps the notification's page until the page takes it, and the page takes it when it starts (a tap that launched the app), each time it comes back in front (a tap with the app in the background), and when the plugin dispatches `TAPPED_EVENT` (a tap on a banner with the app in front). Only a page on the app's own site opens; anything else is refused and logged. Every step logs a line starting `[iphone-notifications]`, in the page's console and in the phone's log, and a tap that opened its page logs `[iphone-notifications] opened /alerts/3 from a tap`.

The shell builds the plugin from the kit that bun installed, so `package.json` stays the only place that names the kit's version and the page and the plugin always come from one release. Run `bun install` before any Rust build. In `src-tauri/Cargo.toml`, with the path from `src-tauri` to the `node_modules` that holds the kit:

```toml
[target.'cfg(target_os = "ios")'.dependencies]
tauri-plugin-iphone-notifications = { path = "../node_modules/app-kit/tauri/iphone-notifications/plugin" }
```

In the shell, registered after `tauri_plugin_notification` when the app has it, and with the permission granted to the page; a permission the shell names that no plugin defines stops the app at launch:

```rust
#[cfg(target_os = "ios")]
let builder = builder
    .plugin(tauri_plugin_notification::init())
    .plugin(tauri_plugin_iphone_notifications::init());
// ...
let page = CapabilityBuilder::new("page").remote(format!("{origin}/*")).window(MAIN)
    .permission("iphone-notifications:default");
```

Only one object can be iOS's notification delegate. Tauri's notification plugin takes it when it starts and ignores pushes, so this plugin takes it when it starts and again once the window loads, logging which plugin it took it from. On an iPhone, taps on notifications the app made through Tauri's plugin then do nothing, as they did with the original plugin.

The page, from its first script after sign-in; `register` sends the device to the app's server, and `open` is the router's navigate (without it the page loads the address):

```ts
import { startIphoneNotifications } from 'app-kit/tauri/iphone-notifications';

startIphoneNotifications({
  register: (device) => request('/api/push/apple', { method: 'POST', body: JSON.stringify(device) }),
  open: (page) => navigate(page),
});
```

It runs only in a Tauri app whose user agent names an iPhone (or an iPad, which by default names a Mac and so is left out) and does nothing elsewhere, so the Mac app shares the page. It registers on every launch, which covers Apple changing the token. When Apple gives no token in time or `register` rejects, as with a poor signal or a server that is restarting, it registers again the next time the app comes back in front, until one try works. So `register` returns the request's promise, which must reject when the server did not save the phone, a 500 included. `device` is `{ token, environment }`: the plugin says which of Apple's services the token is for, `development` for a debug build (installed from Xcode) and `production` for a release build (TestFlight and the App Store). A release build signed for development would say production, and Apple calls its token bad; the server logs each retired token with the service it was sent to. The app's build needs the Push Notifications capability, `aps-environment` in its entitlements.

The server keeps the devices and sends:

```ts
import { sendToApple } from 'app-kit/tauri/iphone-notifications/server';

const result = await sendToApple(devices, { title, body, url: '/alerts/3', tag }, { topic: 'com.example.app', ttlSeconds: 4 * 60 * 60 });
for (const token of result.gone) await forgetAppleDevice(token);
```

`topic` is the iPhone app's bundle id. `ttlSeconds` is how long Apple keeps the push for a phone that is offline. Apple keeps only one push per app for an offline phone, normally the last sent, so a later push replaces an earlier one; `ttlSeconds: 0` tells Apple to try once and not store it, so it reaches a phone that is online and never replaces a push waiting for one that is not. The push key comes from `APPLE_PUSH_KEY_ID`, `APPLE_PUSH_TEAM_ID` and `APPLE_PUSH_KEY` (the .p8 file's contents); with any missing it sends nothing. `url` is the page a tap opens, and the payload carries only its path, query and fragment, so a debug build whose page runs on a dev server opens the same page there. A device Apple calls unregistered or bad comes back in `gone` for the app to remove; since the phone registers again on its next launch, a token removed by mistake comes back. A send that Apple has not answered in 15 seconds counts as failed.

Two more fields keep a notification quiet and put a count on the app's icon:

```ts
await sendToApple(devices, { title, body, url: '/alerts/3', quiet: true, badge: 3 }, options); // quiet, with a count
await sendToApple(devices, { badge: 3 }, options); // only the count
await sendToApple(devices, { badge: 0 }, options); // clears the icon
```

`quiet: true` sends the alert at Apple's passive level with no sound: it goes to the Notification Center list without lighting the screen or playing anything, and with the app in front the plugin leaves out the banner. Apple's interruption levels start at iOS 15, so an older phone shows a quiet notification as a normal alert, with no sound. Without `quiet`, a notification sounds and shows as it always has.

`timeSensitive: true` sends the alert at Apple's time-sensitive level, with its sound: it comes through a Focus and the Scheduled Summary, for an alarm the person must not miss.

```ts
await sendToApple(devices, { title: 'Morning routine is due', body, url: '/routines/2', tag: 'routine-2', timeSensitive: true }, options);
```

iOS honors the level only for an app signed with the Time Sensitive Notifications entitlement, and shows it as a plain alert otherwise, with no error anywhere. So the app asks for it in its iPhone entitlements, `src-tauri/gen/apple/<app>_iOS/<app>_iOS.entitlements`:

```xml
<key>com.apple.developer.usernotifications.time-sensitive</key>
<true/>
```

or, when the app's `src-tauri/gen/apple/project.yml` declares the target's entitlements under `entitlements: properties:`, as Health's do, there as `com.apple.developer.usernotifications.time-sensitive: true`, then `xcodegen generate` in that folder and commit both, since a new generation writes the file from that list. And once per app, on Apple's developer site, Certificates, Identifiers & Profiles, Identifiers, App IDs, open the app's bundle id, tick Time Sensitive Notifications, Save, Confirm: Apple's API cannot switch it on, and the TestFlight upload stops before it builds with those steps when the profile lacks it. Ticking it makes Apple mark the app's profiles invalid, and the next upload makes one that allows it. The person still decides: the app's Time Sensitive switch in Settings, Notifications, each Focus's own allowance, and "Turn off Time Sensitive" on a notification all hold it back, and iOS explains the level the first time one arrives and asks again from time to time. TypeScript refuses an alert that is both `quiet` and `timeSensitive`, and takes a `timeSensitive` worked out at run time. The level needs iOS 15, like `quiet`.

`badge` sets the number on the app's icon, and 0 clears it. The count is the server's: the plugin asks for permission to show it, and nothing on the phone changes or clears it, so the number drops only when the server sends a lower one. With the app in front, iOS applies it only when the shell's `ForegroundPresentationOptions` include `badge`, as the default and `silent()` do and `none()` does not.

With no `title` and no `body` the push carries only the badge, with no alert and no sound, and with no `url` it leaves out the address too. TypeScript refuses a title without a body, `quiet` without an alert, and a payload with neither an alert nor a badge. It stays an `alert` push at priority 10, which is the push type Apple names for a badge, and it has no `content-available`, which Apple reserves for a silent update that leaves out `alert`, `badge` and `sound`.

#### Removing notifications handled elsewhere

When the thing a notification is about gets handled somewhere else, such as answered on the Mac, the server can take the notification off the phone. It sends the list of tags whose notifications stay:

```ts
await sendToApple(devices, { keep: ['thread-4', 'thread-9'] }, options);
```

The plugin removes each delivered notification sent before the list whose tag is not on it. A notification's tag is its identifier on the phone (Apple's collapse id, the first 64 bytes of `tag`), so a notification sent with no tag is removed by any later list. An alert that stands for several things, such as a summary, names them in `covers` and stays while any of them is on the list:

```ts
await sendToApple(devices, { title: '3 threads waiting', body, tag: 'summary', covers: ['thread-4', 'thread-9', 'thread-12'] }, options);
```

Every alert and every list carries the time `sendToApple` sent it, and a list removes only notifications sent before it, since Apple can deliver pushes out of order and a late list must never remove a newer alert. A notification from before this version has no send time and counts as older. A list touches only notifications a push brought: one the app made on the phone, through Tauri's notification plugin, always stays.

A list goes as Apple's silent update, a `background` push at priority 5 with only `content-available` in `aps`: no alert, badge, sound or collapse id, which Apple refuses on one. iOS starts the app in the background for it when it is not running, with no window or page, and the plugin handles it there. Apple delivers these when it chooses: it advises no more than two or three an hour, keeps only the newest one it holds for a phone, and never wakes an app the person swiped away. The iPhone Simulator never hands one to an app at all, even a real push from Apple's development service to a Simulator's own token: its push daemon receives it, and SpringBoard logs that content-available pushes are supported only on a device. So the background half is checked on a phone, through the record below; the page half, the record and the removal rules work in the Simulator. So the page makes the same removal as soon as it knows what is still waiting, such as when it comes to the front:

```ts
import { keepIphoneNotifications } from 'app-kit/tauri/iphone-notifications';

await keepIphoneNotifications(waitingIds, serverTimeOfThisList);
```

`before` is in milliseconds since 1970 on the server's clock, the time of the server's answer the list comes from, so it compares with the send times the server wrote. It resolves to how many it removed, and anywhere but an iPhone app it does nothing. Each decision logs a line starting `[iphone-notifications]`, such as `[iphone-notifications] keep list: removing thread-4`.

Those lines stay in the phone's own log, which nothing on the Mac reads reliably, so the plugin also keeps a record of each keep list it handles, each `keepIphoneNotifications` call and each press of a notification's button (Buttons on a notification, below), for the page to send wherever the app keeps its logs:

```ts
import { clearIphoneKeepRecord, readIphoneKeepRecord } from 'app-kit/tauri/iphone-notifications';

const records = await readIphoneKeepRecord();
if (records.length > 0 && (await sendToTheServer(records)).ok) await clearIphoneKeepRecord(records[records.length - 1].at);
```

Each record (`KeepRecord`) says when the plugin saved it (`at`, on the phone's clock, and always later than the record before, so clearing through a record the page read never clears one saved after), whether it was a silent push's list or the page's call (`source`), whether the app was in the background, coming to the front or in front (`state`), the list's send time (`sent`) and how many tags it kept (`keep`), how many notifications were delivered, the identifiers it removed, how many it kept by reason (`kept`: on the list, sent after the list, made on the phone), and how many iOS still listed five seconds after removing them (`left`). A push with no list, or a list with no send time, is recorded too, with why in `skipped`. Records hold tags and counts, never a notification's title or text.

The phone keeps the newest 50, in the app's UserDefaults under `app-kit.iphone-notifications.keep-record`, each saved before the plugin tells iOS the push is handled. They stay until the page clears them: `clearIphoneKeepRecord` clears those at or before the time it is given, so pass the `at` of the newest record the page sent, only after the send worked, and a record that landed meanwhile stays. A phone that is locked keeps them too, as long as it was unlocked once since it started. Before the phone's first unlock after a restart iOS keeps saved data unreadable, and writing then would replace the records, so the plugin writes none and logs why. It tells the two apart by a small file of its own in the app's Application Support folder, `app-kit-iphone-notifications-unlocked`, which iOS keeps unreadable until that first unlock. Checked by its rules on the Mac and a build for the Simulator, not yet on a locked iPhone. Anywhere but an iPhone app, or when the plugin fails, reading gives none and clearing does nothing. The command is `keep_record`, in the plugin's default permission.

The shell's Info.plist needs the background mode, or iOS never hands the app a list. With Tauri's generated project, in `src-tauri/gen/apple/project.yml` under the app target's `info: properties:`:

```yaml
UIBackgroundModes: [remote-notification]
```

#### Buttons on a notification

A notification can carry buttons, such as Done and a red Not done, that answer the app's server without opening the app. iOS shows them on the lock screen, in Notification Center and on the copy an Apple Watch gets of the iPhone's notifications, with no watch app. A press runs on the iPhone in the background, and the plugin POSTs the answer to the app's site. Tapping the notification itself still opens its page.

The shell names the buttons and the site answers go to, in groups (Apple's categories) a notification picks by id:

```rust
use tauri_plugin_iphone_notifications::{Builder, NotificationButton, NotificationCategory};

#[cfg(target_os = "ios")]
let builder = builder.plugin(
    Builder::new()
        .notification_buttons(PAGE, vec![NotificationCategory::new("routine", vec![
            NotificationButton::new("done", "Done"),
            NotificationButton::new("not-done", "Not done").destructive(),
        ])])
        .build(),
);
```

`PAGE` is the site the shell loads (the shell's code under A window onto the hosted site); answers go only there. The site is https, or in a debug build http too, so a build with `TAURI_PAGE_ADDRESS` pointing at a dev server answers that server. The plugin registers the buttons with iOS when it starts, before launch finishes, since a press can start the app in the background with no window. A site or a button it refuses registers no buttons at all, and the phone's log says why. A destructive button shows red, and an Apple Watch's double tap (Series 9 and Ultra 2) presses the first button that is not destructive, so put the one meant for a double tap first.

The server sends the group's id as `buttons`, and where a press answers as `answer`:

```ts
await sendToApple(devices, {
  title: 'Meditate is due',
  body,
  url: '/routines/7',
  tag: 'routine-7',
  buttons: 'routine',
  answer: { path: '/api/notification-answers', body: { routine: 7, occurrence, code } },
}, options);
```

`buttons` is written as Apple's `aps.category`, and `answer` beside the address. On a press the plugin POSTs `{ ...answer.body, button: '<the button's id>' }` as JSON to the site plus `answer.path`; `button` replaces any `button` in the body. The request carries no sign-in, since the app may have no window and no page, so `body` carries what the server needs to trust it, such as a code made for this one notification, and the route is open past the server's sign-in gate. The app's write guard (`appServer`) lets it through, as a native request sends no `Origin` or `Sec-Fetch-Site`. A path that is not a path on the site (`https://…`, `//host`, or one without a leading `/`) sends nothing. A notification with buttons and no `answer` shows the buttons, and a press of one sends nothing. TypeScript refuses `buttons` and `answer` on a badge alone or a keep list.

The plugin sends with an ordinary web session under a background task, never a background session, which iOS cancels when the person swipes the app away, and it follows no redirect, so the answer and the code in its body never leave the site; a redirect is recorded as its 3xx status. It waits 20 seconds for the site, then tells iOS the press is handled. An app swiped out of the app switcher most likely gets no time to send until it is opened again (Apple's developer support says such an app should not run in the background), so the server must treat a press that never arrives the same as no press.

Each press goes into the plugin's record, the same one `readIphoneKeepRecord` reads, with `source: 'button'`, the button's id in `button`, and the site's HTTP status in `status`, or why it never answered in `error` (the network's error, or `no answer in 20 seconds`), or why nothing was sent in `skipped` (such as `the notification has no answer`). So a press that never reached the server still reaches it the next time the page sends its record. Each step logs a line starting `[iphone-notifications]`, such as `[iphone-notifications] press of done: https://app.example.com/api/notification-answers answered 200`.

iOS keeps one list of categories for the whole app, and the last plugin to set it wins. So never use tauri-plugin-notification's `registerActionTypes` beside this: it would replace these buttons, or these would replace its.

### Calls

`app-kit/tauri/calls` for the page, `app-kit/tauri/calls/server` for the server, and a Tauri plugin for the shell, in `tauri/calls/plugin/`: an app's iPhone or Android phone rings for a call on the app's website, also when the app is closed and the phone is locked. The page carries the call itself, camera, microphone and WebRTC; this piece only rings, and opens the call's page on an answer. What follows is the iPhone's half and what both share; [Android phones](#android-phones), below, says what differs there and how an app takes it in. Yuzu is the first app.

What happens in a call:

1. The server sends each of the person's phones Apple's call push. iOS starts the app if it is closed, and the plugin reports the call to CallKit at once, which rings.
2. While it rings, the phone asks the server once a second whether the call still rings. The caller giving up, or an answer elsewhere, ends the ring within about a second. A server that does not answer ends nothing; the phone stops by itself after 45 seconds.
3. On Answer the phone tells the server, and waits for the unlock and for the app to be in front. Then it ends the system's call and waits for iOS to switch that call's sound off and for the server to take the answer, and only then gives the page the call's address, so the page can take the microphone and speaker at once. A server that has not answered 3 seconds after the tap is not waited for, so the call's page also checks that the call is still there. An answer that is not unlocked within 30 seconds is hung up, and the server told it was declined.
4. A ring nobody answered leaves a notification on the phone, with no sound, and a tap on it opens the app at `/`. A declined call leaves none. No call goes in the phone's Recents.

A Focus or Do Not Disturb makes iOS refuse the call and show nothing at all: the phone tells the server `silenced` and leaves the missed call's notification.

In `src-tauri/Cargo.toml`, for an app that rings iPhones alone:

```toml
[target.'cfg(target_os = "ios")'.dependencies]
tauri-plugin-calls = { path = "../node_modules/app-kit/tauri/calls/plugin" }
```

In the shell, given the address its window opens, which is the only site the phone asks or opens (https, or http in a debug build), and with the permission granted to the page. It goes beside iPhone notifications in either order, and needs no other plugin:

```rust
#[cfg(target_os = "ios")]
let builder = builder.plugin(tauri_plugin_calls::init(PAGE));
// ...
let page = CapabilityBuilder::new("page").remote(format!("{origin}/*")).window(MAIN)
    .permission("calls:default");
```

The app's entitlements need `aps-environment` (the Push Notifications capability), and its Info.plist, such as `src-tauri/Info.ios.plist`, needs:

```xml
<key>UIBackgroundModes</key>
<array>
  <string>voip</string>
  <string>audio</string>
</array>
<key>NSCameraUsageDescription</key>
<string>So the person you are calling can see you.</string>
<key>NSMicrophoneUsageDescription</key>
<string>So the person you are calling can hear you.</string>
```

Without `voip` or the entitlement the phone never rings. Without `audio`, WebKit mutes the page's microphone when the person leaves the app in a call ([WebKit bug 233419](https://bugs.webkit.org/show_bug.cgi?id=233419)). Without the two sentences iOS ends the app when the page opens the camera or microphone. `app-kit testflight upload` refuses a build that has the plugin and lacks any of them.

The page, from its first script after sign-in:

```ts
import { askForMissedCallNotifications, canRing, startCalls } from 'app-kit/tauri/calls';

startCalls({
  open: (page) => navigate(page), // an answered call's page; without `open` the page loads the address
  onDevice: (device) => request('/api/ringing-devices', { method: 'POST', body: JSON.stringify(device) }), // { platform: 'iphone', token, environment }, or { platform: 'android', token }
});
```

`onDevice` is called at each launch, and again when Apple changes the token or gives it late, as after a launch with no network. It returns the request's promise, which must reject when the server did not save the phone, a 500 included: the phone is then sent again the next time the app comes to the front. `ringingDevice()` answers the same device once, for a page that asks at a time of its own: null in a browser, on a Mac, in an app built without the plugin, and when Apple has given no token, which takes up to 10 seconds to say. `canRing()` is true where it is not null: there the phone rings by itself, so the page draws no incoming call of its own. `askForMissedCallNotifications()` asks to allow notifications, for the one a missed call leaves; call it when the page is ready to ask, since iOS asks once and shares the answer with iPhone notifications. The phone rings without it. The page asks for the camera and microphone itself.

The server rings:

```ts
import { ringApple } from 'app-kit/tauri/calls/server';

const result = await ringApple(devices, {
  call: id,
  name: 'Sam',                    // the caller; empty, the phone shows the app's name
  address: `/call/${id}`,         // the page an answer opens
  ring: `/api/ring/${id}`,        // the route the phone asks, below
  secret,                         // made for this one ring
  missed: { title: 'Sam', body: 'You missed a call at 6:20 PM.' },
}, { topic: 'com.example.app' });
for (const token of result.gone) await forgetRingingDevice(token);
```

`topic` is the app's bundle id; `ringApple` adds the `.voip` Apple's call pushes go to. The push key and what comes back are the ones [iPhone notifications](#iphone-notifications) has. A phone that is offline is not rung later. Keep these tokens apart from the notification tokens: Apple gives an app one of each, and neither works for the other.

The route a ringing phone asks, `POST <site><ring>`, is the app's own. It carries no sign-in, since the app may have no page, so the secret is what the server trusts, and the route is open past the sign-in gate:

| The phone sends | When | The server answers |
|---|---|---|
| `{ secret, phone }` | once a second while it rings | `{ ringing: true }`, or `{ ringing: false, missed }` once the call is over |
| the same with `what: 'answered'` | at the tap on Answer | `{ ringing: true }` to go on, or `{ ringing: false, missed }` when the caller hung up first or another phone took it, which, heard within 3 seconds of the tap, ends the call here with no page opened |
| the same with `what: 'declined'` | at Decline, at a hang-up before the page opened, or when an answered phone was never unlocked | anything |
| the same with `what: 'silenced'` | when a Focus refused the call | anything |

`missed` says whether to leave the notification: true when nobody dealt with the call, false when the person answered or declined it elsewhere. A `ringing: false` without it, and a 404, count as missed. `phone` is an id the phone makes for this one ring, so two phones of one person can be told apart. A word the server did not hear is sent again after 1, 2, 4 and 8 seconds, with the same `phone`, so the same phone saying `answered` twice is one answer. `declined` is a phone's last word: the phone never sends `answered` after it, and one already on its way that arrives later changes nothing. The phone follows no redirect.

Every step logs a line starting `[calls]` in the phone's log, in the page's console and on the server, and none holds the secret.

Apple sends the Simulator no calls, and its CallKit ends a call at once with no call screen. So in a Simulator build `ringSimulator(ring)`, from `app-kit/tauri/calls`, takes what `ringApple` takes and rings with an alert that has Answer and Decline; the server's route, the page opening and the missed call's notification are then the real ones. `ringingDevice()` is null there. What only a phone shows: the ring on a locked phone, the unlock, a Focus, the sound passing from CallKit to the page, and the microphone while the app is in the background, which the Simulator always ends. In an app's browser tests, `fakeTauri`'s `answers` stand in for the plugin: `{ 'plugin:calls|ringing_device': { token: 'ab12', environment: 'production' }, 'plugin:calls|take_address': null }`.

#### Android phones

An Android phone rings through Firebase Cloud Messaging, Google's push service. The server's message wakes the app, which shows Android's own incoming call notification with the phone's ringtone, and a full screen with Answer and Decline over a locked phone. From there it goes as on an iPhone: the same route asked once a second, the same words, 45 seconds, and Answer waiting for the unlock and for the server before the page opens. An app that rings only iPhones takes none of this in, and an Android build without the plugin is unchanged.

What differs:

- Do Not Disturb is not reported: Android has no dependable way to read whether a call was silenced, so the phone never says `silenced`, and the ring ends as one nobody answered.
- The person can turn the app's notifications off, which stops the ring altogether, or its full screen, which leaves the call a notification at the top of the screen.
- A person using the phone sees the call as a notification at the top of the screen, never the full screen.
- An app force-stopped in Android's settings does not ring until it is opened again, which is Android's rule for every push.

An app takes it in with six steps, after those of [Android](#android):

1. In `src-tauri/Cargo.toml` the plugin is for both phones, and the shell's lines are under the same condition:

   ```toml
   [target.'cfg(any(target_os = "ios", target_os = "android"))'.dependencies]
   tauri-plugin-calls = { path = "../node_modules/app-kit/tauri/calls/plugin" }
   ```

2. A Firebase project of the app's own, with an Android app of the app's identifier added to it. The build takes no `google-services.json` and no Google Gradle plugin. It takes the four values that file holds, none of them secret, as `src-tauri/gen/android/app/src/main/res/values/firebase.xml`:

   ```xml
   <resources>
       <string name="google_app_id" translatable="false">mobilesdk_app_id</string>
       <string name="gcm_defaultSenderId" translatable="false">project_number</string>
       <string name="google_api_key" translatable="false">current_key</string>
       <string name="project_id" translatable="false">project_id</string>
   </resources>
   ```

   Each value above is the name it has in `google-services.json`. Without them the app builds and runs, `ringingDevice()` is null, and the log says why.
3. The page's camera and microphone, in `src-tauri/gen/android/app/src/main/AndroidManifest.xml`, which the plugin leaves to the app: `CAMERA`, `RECORD_AUDIO` and `MODIFY_AUDIO_SETTINGS`.
4. On the server, `FIREBASE_SERVICE_ACCOUNT`: the JSON key of a service account in that project that may send its messages (the role Firebase Cloud Messaging API Admin), whole, in one variable. It is a secret.
5. The server rings Android phones beside iPhones, with the same ring:

   ```ts
   import { ringAndroid } from 'app-kit/tauri/calls/server';

   const result = await ringAndroid(androidDevices, ring); // devices whose platform is 'android'
   for (const token of result.gone) await forgetRingingDevice(token);
   ```

   It goes through Firebase's HTTP v1 API, at once or not at all. `gone` holds the phones Firebase says will never ring again. The token is Firebase's installation id for the app on that phone, which takes the place of the registration token Google has deprecated, so a server that sends to Firebase itself sends it as `fid`.
6. One step in the app that gets the phone ready, since Android starts with notifications off, and Google Play turns full screen calls off at install for an app that has not declared in Play Console that it takes calls:

   ```ts
   import { askForMissedCallNotifications, openRingingSetting, ringingPermissions } from 'app-kit/tauri/calls';

   const allowed = await ringingPermissions(); // { notifications, fullScreen }, or null anywhere but Android
   if (allowed && !allowed.notifications && !(await askForMissedCallNotifications())) await openRingingSetting('notifications');
   if (allowed && !allowed.fullScreen) await openRingingSetting('fullScreen'); // Android's own page, with its switch
   ```

   Call each from a button, and ask again when the app comes back to the front. Before Android 14 full screen needs no permission and is always true. `canRing()` is false on an Android phone whose notifications are off.

The words on the call screen and the two notification channels' names are string resources, in `tauri/calls/plugin/android/src/main/res/values/app_kit_calls.xml`; the app's own string of the same name takes the place of one, for another language as well.

`ringSimulator(ring)` rings a debug build on an emulator or a phone with no Firebase project, through everything but Google's delivery. The kit's own check is `bun scripts/android-calls-e2e.ts`, on an emulator with no window: it hands a test app the message Firebase would deliver, with the app closed and the phone locked behind a PIN, and takes it through the answer and unlock, Decline, the caller giving up, an answer elsewhere, a call nobody answers, a phone in use, a sleeping phone and notifications turned off, leaving screenshots and the log in `test-results/android-calls-e2e/`. Two things are not proven yet, since both need a Firebase project: a phone getting its id from Firebase, and a real message arriving through it. The first app to take this in checks both.

### iPhone Health

`app-kit/tauri/iphone-health` for the page, and a Tauri plugin for the shell, in `tauri/iphone-health/plugin/`: the sleep stretches in Apple Health, which the Apple Watch writes through the night (in bed, core, deep, REM, awake), sent by the app to its own server, and, for an app that gives a second address, every heart rate reading in Health too (below, Heart rate). The page gives the plugin the server's address once. From then on the plugin sends every new stretch, and the id of every stretch deleted in Health, by itself, from the phone's native side: when the app opens, each time it comes to the front, and when iOS wakes it in the background because new sleep reached the phone. Only a 2xx answer counts as delivered; anything else sends the same stretches again next time. No Tauri plugin reads Health, and Capacitor's reads sleep with no background wakes, so the plugin is the kit's own. Mosquito is the first app.

When it can send: Health cannot be read while the phone is locked (`errorDatabaseInaccessible`), and the Watch's night often reaches the phone while it is locked, so a background wake then sends nothing and is kept, and the stretches go the next time the app opens. The Watch also passes sleep to the phone in its own time, not at once, so a wake comes minutes to hours after waking. Opening the app always works; the background wake is a bonus. Each wake is answered to iOS when its send ends, failures and the 25 second deadline included, since iOS stops waking an app that fails to answer three times, and each send asks iOS for time to finish when the person leaves the app. Before the first unlock after a restart, the saved address and place in Health's history read as empty, so nothing is read, sent or saved until then.

What the server gets, POSTed as JSON (`SleepPayload` in `app-kit/tauri/iphone-health`, for the server to import):

```json
{
  "trigger": "background wake",
  "state": "in the background",
  "samples": [{ "uuid": "…", "start": 1763430000000, "end": 1763431800000, "value": "asleepCore", "source": "com.apple.health.…", "device": "Watch7,1" }],
  "deleted": ["…"],
  "earlier": [{ "at": 1763452000000, "trigger": "background wake", "state": "in the background", "outcome": "locked", "status": null }]
}
```

- `trigger` is what started the send: `open`, `front` or `background wake`. Health's watcher also runs at every launch and whenever sleep changes with the app open, and on the Simulator as the app goes to the background, so a wake iOS gave the app is proven only by `background wake` with `state` `in the background` and stretches it had not sent.
- Times are milliseconds since 1970. `value` is Apple's case name: `inBed`, `asleepUnspecified`, `asleepCore`, `asleepDeep`, `asleepREM` or `awake`. The Watch writes `awake` only between two sleep stretches, so the night's final wake is the end of its last sleep stretch.
- `source` is the bundle id of the app that wrote the stretch, and `device` the device as Health gives it (`Watch7,1`, `iPhone17,1`), or null. The Watch's own sleep is a `source` starting `com.apple.health.` with a `device` starting `watch`, compared without case, since Apple's own example is `watch2,4`; a sleep app on the Watch also writes a Watch device.
- The same stretch can arrive twice, after a success whose answer was lost, so the server keeps stretches by `uuid`. `deleted` is best effort: Health may drop its record of a deletion before a send.
- `earlier` lists the sends that delivered nothing since the last success (`locked`, `server refused` with its `status`, `no answer`, `read failed`), at most 50, and is cleared by the success that carries it.
- The first send after an address is given goes back through all the sleep history Health shares, 1000 stretches and deletions per request. A new address starts the history over for it. From iOS 27 Health's sheet asks the person how much history to share, the past 30 days or everything, and the app sees only that.
- The plugin keeps no keys and adds no headers, and refuses redirects, so the sleep goes only to the address given. iOS refuses plain `http` except to the Mac's own `localhost` on a Simulator. An app whose server is open to the internet needs a key added to the plugin first.

#### Heart rate

An app that wants the Watch's heart rate as well gives `startIphoneHealth` a second address, `heartRateEndpoint`, and its server a second route. Heart rate is sent by the same rules as sleep (on opening, on coming to the front and on Health's background wakes, 2xx only, kept attempts carried as `earlier`), with its own place in Health's history, its own kept attempts and its own address, so neither holds the other back. What that address gets (`HeartRatePayload`):

```json
{
  "trigger": "front",
  "state": "coming to the front",
  "samples": [
    { "uuid": "…", "index": 0, "start": 1763430000000, "end": 1763430000000, "bpm": 58, "series": false, "source": "com.apple.health.…", "device": "Watch7,1" },
    { "uuid": "…", "index": 3, "start": 1763452800000, "end": 1763452805000, "bpm": 61, "series": true, "source": "com.apple.health.…", "device": "iPhone17,1" }
  ],
  "deleted": ["…"],
  "earlier": []
}
```

- The server keeps each reading by `uuid` and `index` together, and a `uuid` in `deleted` removes every reading under it. Months later, Health condenses old workout readings into series, sometimes more than once, and deletes the originals: the series' readings arrive with `series` true under the series' own `uuid`, numbered from 0, and `deleted` names the originals, so the server keeps every reading once.
- A server can still get a beat twice: Health may drop its record of a deletion before a send, and a history that starts over (a new address, a reinstall, an address dropped and given again) sends condensed series with no deletions. A condensed reading spans the time of the originals it replaced and names the iPhone that condensed it as its `device`, not the Watch, so a server that wants no doubles drops a `series` reading whose span covers readings it already holds from the same `source`, rather than matching on time and device.
- `bpm` is beats per minute. The Watch takes a reading every few minutes while you are still and every few seconds in a workout, so a first send carries all the heart rate Health holds, often hundreds of thousands of readings, in requests of at most 5,000 readings and deletions. It goes oldest first, and stops at the same 25 seconds per send as sleep, so it takes several opens or returns to the front: each such send answers `no answer` with the readings it did send, which is the catch-up going on, not a failure, and last night's readings come last.
- iOS wakes the app for new heart rate at most hourly, not at once as for sleep, since the Watch writes heart rate all night while the phone is locked and a locked phone cannot be read.
- iOS never says whether heart rate was allowed, so a refusal looks like a Watch that recorded none: the start's answer carries heart rate's counts in `heartRate`, for the app to log.
- A call to `startIphoneHealth` without `heartRateEndpoint` stops heart rate's sends: its address, place and kept attempts are forgotten, and given again it starts from the beginning of Health's history.

The shell builds the plugin from the kit that bun installed. In `src-tauri/Cargo.toml`:

```toml
[target.'cfg(target_os = "ios")'.dependencies]
tauri-plugin-iphone-health = { path = "../node_modules/app-kit/tauri/iphone-health/plugin" }
```

In the shell, with the permission granted to the page:

```rust
#[cfg(target_os = "ios")]
let builder = builder.plugin(tauri_plugin_iphone_health::init());
// ...
#[cfg(target_os = "ios")]
let page = page.permission("iphone-health:default");
```

The app needs Health's entitlements and says why it asks, or iOS ends the app at the question; the plugin checks the reason first and answers `no permission text` instead. With Tauri's generated project, in `src-tauri/gen/apple/project.yml`, under the app target's `entitlements: properties:` and `info: properties:`, then `xcodegen generate` in that folder (background delivery needs iOS 15 or later):

```yaml
entitlements:
  properties:
    com.apple.developer.healthkit: true
    com.apple.developer.healthkit.background-delivery: true
info:
  properties:
    NSHealthShareUsageDescription: Reads your sleep from Apple Health to show when you were asleep and awake.
```

An app that takes heart rate says so in the same reason, such as "Reads your sleep and heart rate from Apple Health to show when you were asleep and awake."

A development or TestFlight build also needs HealthKit turned on for the app's identifier in the Apple Developer account (Certificates, Identifiers & Profiles), so its profile carries the entitlements.

The page starts it once it knows the address, such as at start-up:

```ts
import { startIphoneHealth } from 'app-kit/tauri/iphone-health';

const answer = await startIphoneHealth({ endpoint: `${window.location.origin}/api/sleep` });
// { outcome: 'sent', samples: 6, deleted: 0, status: 200 }, or null anywhere but an iPhone app with the plugin

// With heart rate too:
const both = await startIphoneHealth({ endpoint: `${window.location.origin}/api/sleep`, heartRateEndpoint: `${window.location.origin}/api/heart-rate` });
// { outcome: 'nothing new', samples: 0, deleted: 0, status: null, heartRate: { outcome: 'sent', samples: 132, deleted: 0, status: 200 } }
```

The first call shows iOS's Health sheet, once; a call that adds heart rate to an app already allowed for sleep shows it once more, for heart rate alone, so sleep is never back in a sheet. A second call, or `simulatorSleep`, made while the sheet is up waits for its answer, since iOS loses the answer to a sheet when another Health question comes while it is up; until the question is answered, the plugin neither reads nor watches. If iOS's question fails, start answers `health not asked` and saves and sends nothing. While any Health sheet about sleep is up, even one asking only to write, iOS fails every read of sleep and a watcher started then never wakes, so an app that asks Health its own questions about sleep asks them before start or after its first send. A Tauri app's window is never made the key window, and HealthKit then never shows its sheet, so the plugin makes the window key before it asks. iOS never tells an app whether reading was allowed: a refusal reads as no sleep, so a server that never gets any is checked in the phone's Settings, Health, Data Access & Devices, under the app.

On the Simulator, `simulatorSleep('add')` writes a made-up night to the Simulator's Health (in bed from 22:45, core, deep, REM, a short wake, core again until 4:45), and `simulatorSleep('delete')` deletes the newest stretch the app wrote, since nothing else puts sleep there (`simctl privacy` has no Health grant). It needs `NSHealthUpdateUsageDescription` in the Info.plist as well, and with it, on the Simulator, start's sheet asks to write sleep too, so `simulatorSleep` shows no second sheet; a phone build asks only to read, and `simulatorSleep` answers there with an error. `simulatorHeartRate('add')` writes the same night's heart rate, a reading every 5 minutes from 22:45 to 4:40 and then a condensed series of 60 readings 5 seconds apart rising to the 4:45 wake (its answer lists what Health made of the series, which it may split), and `simulatorHeartRate('delete')` deletes the newest heart rate sample the app wrote; start then asks to write heart rate too. The Simulator runs no background Health queries, so the background wake is proven only on a phone, by what its sends report.

Every step logs a line starting `[iphone-health]` in the phone's log, such as `[iphone-health] front (coming to the front): sent` and `[iphone-health] background wake (in the background): locked`.

### iPhone sign-in

`app-kit/tauri/iphone-sign-in` for the page, and a Tauri plugin for the shell, in `tauri/iphone-sign-in/plugin/`: Google refuses to sign in inside the app's web view, so an iPhone build runs desktop sign-in's browser page in Apple's sign-in sheet (`ASWebAuthenticationSession`) instead of the default browser. The sheet slides over the app, shares Safari's Google sign-in, and closes when that page opens the app's sign-in link, which it hands back to the page instead of to iOS: no switch to Safari, no "open this app?" question, and no page load. The server's routes and the browser page are desktop sign-in's, above. The plugin is the kit's copy of tauri-plugin-web-auth 1.0.0 (MIT), changed so the sheet shows: the original keeps no hold on the sheet and looks for a window the way scene-based apps have none, so iOS shows it in a window nobody sees. argon-watcher is the first app.

The plugin keeps the original's names where the page and the shell see them, the plugin `web-auth` and its command `authenticate`, since the page comes from the app's server and the plugin from the installed build: a renamed plugin would leave every phone not reinstalled at that deploy unable to sign in with Google.

In `src-tauri/Cargo.toml`, after `bun install`, with the path from `src-tauri` to the `node_modules` that holds the kit:

```toml
[target.'cfg(target_os = "ios")'.dependencies]
tauri-plugin-web-auth = { path = "../node_modules/app-kit/tauri/iphone-sign-in/plugin" }
```

In the shell, with the permission granted to the page:

```rust
#[cfg(target_os = "ios")]
let builder = builder.plugin(tauri_plugin_web_auth::init());
// ...
let page = CapabilityBuilder::new("page").remote(format!("{origin}/*")).window(MAIN)
    .permission("web-auth:default");
```

The page gives the sign-in gate its iPhone sign-in; `scheme` is the app's own link scheme, the one desktop sign-in's link opens:

```tsx
import { iphoneSignInForGate } from 'app-kit/tauri/iphone-sign-in';

const iphoneSignIn = iphoneSignInForGate({ scheme: 'com.example.app', handBackOverHttps: true });

<SignInGate
  provider={provider}
  placeholder={<Wordmark />}
  iphoneSignIn={iphoneSignIn}
  signedOut={<SignInScreen />}
  updateLine={{ scheme: 'com.example.app' }}
  waitForFirstDraw
>
```

From the tap on Continue with Google to the app's screen, one picture stands, the gate's `placeholder`, with no line under it that changes at each step and never the app's sign-in screen, faded or not: the screen tapped on goes at once, and nothing between has a form or a disabled button. `firstPaint` draws the same picture before the code loads, so the page loads on the way (Google's return, and Clerk's renewal in the app's own window) show nothing either. The gate holds this, so the app's sign-in screen only calls `useSignIn().google(…)`, with no sheet, no `useDesktopSignInWindow`, no going to Google from an effect and no busy state of its own:

- In the iPhone app, `google('remembered')` opens Apple's sheet for the account last used, or Google's list with none remembered, and `google('choose')` for Google's list; `microsoft(...)` opens it for Microsoft the same way. The gate shows the wordmark from the tap, behind Apple's prompt, while the sheet is open and while the window signs in with what it hands back, until the app has drawn its first screen. A sheet the person closes brings the sign-in screen back ready; a hand-over the window refuses brings it back with the reason as `notice`. A Sign out later shows the sign-in screen as always.
- On the page the sheet opens, signed out, the gate goes to Google for the account the app asked for, once per tab, showing the wordmark, and never draws the sign-in screen. That screen shows only after Back from Google, whether the page loads again or the browser kept it as it was, when the browser's storage is blocked so the page cannot note that it went, or when the trip cannot start, with the reason. React's development mode, which runs each effect twice, still goes once. Signed in, the wordmark stands over the app's own hand-over page while that page has nothing to ask (`useHandOverHeld`), so a sheet that takes the sign-in back over https never shows it; it shows once `useDesktopSignInBrowserPage` waits for the click (`ready`), fails or expires, and stays from then on. A desktop app's browser page, which is the same page, goes straight to Google too, and shows its click. In WebKit, Clerk loads the page once more by itself when Google's sign-in made the account or linked it to one, under the same wordmark; the kit's own renewal never runs on this page. An app that draws two pictures before its code (The name before the code, in one picture or two, above) keeps this page on the signed-out one with a line of its own in its head script, `if (location.pathname === '/desktop-sign-in') document.documentElement.removeAttribute('data-signed-in-before')`, or in a browser signed in last time the first load draws the name in the bar and then moves it.
- An app that draws its own screens for these steps leaves `iphoneSignIn` out and calls `signInInSheet` and `useDesktopSignInWindow` itself.

Only one listener takes what the sheet hands back: an app that passes `iphoneSignIn` and still calls `useDesktopSignInWindow` loses the sign-in to whichever mounted last, and the page logs `[desktop-sign-in] a second listener took the hand-back from one still mounted`. An app's own test holds the rule with `expectQuietSignIn` from `app-kit/web/playwright` (Steps every app's tests wrote for themselves, above), as the kit's `web/e2e/iphone-sign-in.e2e.ts` does with the fixture app:

```ts
await expectQuietSignIn(page, () => page.getByRole('button', { name: 'Continue with Google' }).click());
await expectQuietSignIn(page, () => page.goto(`/desktop-sign-in?nonce=${nonce}&account=choose`));
```

Underneath, the gate calls `signInInSheet`, which an app that draws its own steps calls directly:

```ts
const handedOver = await signInInSheet(desktopSignInAddress(account), { scheme: 'com.example.app' });
```

It hands the link to `useDesktopSignInWindow`, which signs in only when the nonce is the window's fingerprint and the server takes its secret, and answers whether it handed one over: false when the sheet was cancelled or failed, or closed on any link that is not the app's sign-in. iOS asks the person once whether the app may use the site to sign in. One sheet is open at a time; a second call while one is up is refused. Every step logs a line starting `[iphone-sign-in]`, in the page's console and in the phone's log, and a sheet that opened logs `[iphone-sign-in] sheet started for <host>, waiting for <scheme or address>`.

#### Sign-in with one tap

The browser page's click is there because any app can claim the app's link scheme. From iOS 17.4 the sheet can wait instead for an address on the app's own site, `<site>/desktop-sign-in/back`, which iOS gives only to the app that site names, so the page hands over with no click and sign-in is one tap, Apple's prompt. `handBackOverHttps: true` asks for it:

```ts
const handedOver = await signInInSheet(desktopSignInAddress(account), { scheme: 'com.example.app', handBackOverHttps: true });
```

The plugin then adds `back=https` to the address and waits for the site's address over https. On older iOS, with a build whose plugin predates it, or when iOS refuses it, it waits for the app's link and the page asks for the click, as without the option. iOS refuses it, before the sheet shows, when the build has no entitlement for the site, when the site's file does not name the app, and when the phone has not fetched that file, which it does when the app is installed or updated and about once a week after (an iOS 27.2 Simulator fetched it too, on 2026-11-20); on iOS 26 a phone sometimes misses that fetch, and a second ask a moment later can get through (Apple's forum thread 805606). So after a refusal the plugin asks once more two seconds later, behind the gate's wordmark, and only after a second refusal waits for the app's link. To see that path on a Simulator, build a scratch copy of the app whose entitlements leave out the site: iOS then refuses both asks, and the app's log shows the line the page sends.

Apple's reason for a refusal is one sentence whatever the cause ("Application with identifier … is not associated with domain …"), and a TestFlight install's own log is out of reach, so the plugin puts what tells the causes apart on the browser page's address, as `refused=`: the iOS version, the app's build, how long after the app started, and whether one tap ever worked on that install, with Apple's reason. Once signed in, the page in an iPhone's browser that stops for the click tells the app's server, which logs `[desktop-sign-in] the iPhone's sign-in stopped for a tap: <why>`, through `POST <routes>/stopped-for-a-tap` with the page's bearer token; with no refusal on the address it says none came, with the iOS version, which means a build from before the retry, iOS before 17.4, a page that does not ask for one tap, or `back=https` lost on the way. Every step also logs a line starting `[iphone-sign-in]` in the phone's own log. The page takes only the address exactly as the browser page writes it, since iOS also matches it with another port, case or a slash at the end.

In this order, since Apple's servers keep a failed fetch of the file and a phone keeps it until the next build:

1. The site serves `/.well-known/apple-app-site-association` as `application/json`, with no redirect, before the page's catch-all and outside any sign-in check, with the app's team and bundle id under `webcredentials` alone (an `applinks` entry would also send the path to the app from Safari):

   ```json
   { "webcredentials": { "apps": ["<team id>.com.example.app"] } }
   ```

2. `https://app-site-association.cdn-apple.com/a/v1/<site's host>` answers with that file: Apple's servers have it.
3. In Apple's developer portal, the app's identifier has Associated Domains, and the build's provisioning profile is made again after it.
4. The iPhone build's entitlements, `src-tauri/gen/apple/<app>_iOS/<app>_iOS.entitlements`, hold the site with no `?mode=developer`:

   ```xml
   <key>com.apple.developer.associated-domains</key>
   <array><string>webcredentials:<site's host></string></array>
   ```

   Tauri's deep-link plugin before 2.6.3 deletes this entry whenever its build script runs, which is a checkout's first iPhone build, so an app with that plugin locks 2.6.3 or later (`cargo update -p tauri-plugin-deep-link` in src-tauri); `app-kit iphone run` and `app-kit testflight upload` refuse to build until it does.

5. A build with them is installed, then the page passes `handBackOverHttps: true`. A page that asks before then costs only the click.

### iPhone dictation

`app-kit/tauri/iphone-dictation` for the page, and a Tauri plugin for the shell, in `tauri/iphone-dictation/plugin/`: dictation with periods, question marks and commas, through Apple's speech recognizer (`SFSpeechRecognizer` with `addsPunctuation`, iOS 16 and later). The web's `SpeechRecognition` on an iPhone hands back bare words with no punctuation, and WebKit has no switch for it. On iOS 15 and earlier Apple's recognizer has no punctuation either, so there it hands back bare words, as the web's does. The plugin is the kit's own; tauri-plugin-stt was not taken, since it adds no punctuation and pushes its words as events, and its audio session setup was the model for this one's.

The page half, `AppRecognition`, has the web `SpeechRecognition`'s shape (`continuous`, `interimResults`, `lang`, `onresult`, `onerror`, `onend`, `start`, `stop`, `abort`), so a page's dictation written against the web takes it in place of `webkitSpeechRecognition`. Each `onresult` carries one result whose `[0].transcript` is everything heard since the start, punctuated, with `isFinal`; a page that joins the results' transcripts gets the words whole. Errors carry the web's names (`not-allowed`, `service-not-allowed`, `audio-capture`, `language-not-supported`, `no-speech`, `network`, `aborted`) or the system's own words. It differs from the web's in two ways a page notices: it listens through pauses until `stop()`, whatever `continuous` says, and its last words take longer after `stop()`, so it has a `stopWait` of 3000 ms, how long to wait for its `onend` before calling `abort()` and keeping what came.

How the words are kept: Apple's results revise earlier words as more is heard (a "for" becomes "four", a comma becomes a question mark), so each partial result replaces the words not yet settled, and words settle only on Apple's last result or, on iOS 18 and later, on the pause marker it sends after a pause, after which iOS starts a fresh transcript (Apple's forum threads 762952, 764809, 770278).

When the microphone is on: each start has a token, and a stop, a cancel, the app going to the background, a page starting to load and a newer start each make it stale. A permission answer that comes back with a stale token starts nothing, so the microphone never turns on after the person left. `stop()` turns the microphone off at once and the recognizer finishes the words it has; every end turns it off and gives the audio back to other apps. When the microphone stops by itself, because a call or Siri takes it or a headset connected or taken off stops the audio, the dictation ends as a stop does: the recognizer finishes the words it has, for up to 3 seconds, the last `onresult` carries them, and `onerror` then says `audio-capture`, for the app to show that the microphone stopped. It never starts listening again by itself, and the phone's log says which it was. With keyboard dictation off in Settings, iOS refuses the dictation hint (`kLSRErrorDomain` 201), and the plugin tries once more without it and without on-phone recognition.

Apple's recognizer does not run on the iPhone Simulator, so a Simulator build of the plugin runs a stand-in that hands back made-up punctuated words in stages, a pause that resets the transcript, and an end ("How is the weather today? It looks like rain, so bring a coat."), and asks for no permission. A phone build never has it.

The shell builds the plugin from the kit that bun installed. In `src-tauri/Cargo.toml`:

```toml
[target.'cfg(target_os = "ios")'.dependencies]
tauri-plugin-iphone-dictation = { path = "../node_modules/app-kit/tauri/iphone-dictation/plugin" }
```

In the shell, with the permission granted to the page, and the microphone turned off when the page's web process ends, since a page that is gone cannot stop it (the plugin itself turns it off when a page starts to load):

```rust
#[cfg(target_os = "ios")]
let builder = builder
    .plugin(tauri_plugin_iphone_dictation::init())
    .on_web_content_process_terminate(|_| tauri_plugin_iphone_dictation::end_dictation());
// ...
let page = CapabilityBuilder::new("page").remote(format!("{origin}/*")).window(MAIN)
    .permission("iphone-dictation:default");
```

The shell's Info.plist says why the app asks, or iOS ends the app at the question; the plugin checks first and fails with a line naming the missing key instead. With Tauri's generated project, in `src-tauri/gen/apple/project.yml` under the app target's `info: properties:`, then `xcodegen generate` in that folder:

```yaml
NSMicrophoneUsageDescription: Dictation listens to what you say.
NSSpeechRecognitionUsageDescription: Dictation turns what you say into text.
```

The page asks whether the installed build has the plugin, since a build from before it still loads the newest page, and keeps the web's recognizer when it does not:

```ts
import { AppRecognition, iphoneDictationReady } from 'app-kit/tauri/iphone-dictation';

const Recognition = (await iphoneDictationReady()) ? AppRecognition : window.SpeechRecognition ?? window.webkitSpeechRecognition;
```

Every step logs a line starting `[iphone-dictation]`, in the page's console and in the phone's log, such as `[iphone-dictation] start 3: listening, on the phone` and `[iphone-dictation] start 3: microphone off (the last result came)`.

### iPhone vibrations

`app-kit/tauri/haptics`: a light tick, an error buzz, and a tick once per crossing of a line. A web page on an iPhone cannot vibrate it by itself, so the app's shell has to, through Tauri's own plugin, `tauri-plugin-haptics`; the kit ships no Rust for it.

```ts
import { errorBuzz, lineTick, tick } from 'app-kit/tauri/haptics';

void tick('answer accepted'); // one light tick
void errorBuzz('answer refused'); // iOS's own error vibration, which feels unlike the tick

const line = lineTick(); // ticks as a drag passes its line, so a thumb knows letting go will act
line.reset(); // as each touch starts
line.update(travel, width / 2, 'swipe past halfway'); // as it moves: how far it has gone and where the line is, in px
```

`lineTick` ticks once per crossing: after a tick, the drag has to drop more than 12 px back under the line before passing it ticks again, so a thumb resting on the line ticks once. It calls `tick` unless it is given a function of the app's own, `lineTick((line) => void tick(line, { log }))`.

In any app but the iPhone's, and in a browser, nothing is asked and nothing is logged. In the iPhone app each request logs a line with the words it was given, `[haptics] tick: answer accepted` or `[haptics] buzz: answer refused`, to the console or to the `log` given in its options (`tick('answer accepted', { log })`). A shell that refuses, as a build from before the plugin does, is logged once per page, `[haptics] the phone did not tick: <why>`, and never thrown, so a vibration never breaks what it goes with. The promise settles once the shell has answered.

In `src-tauri/Cargo.toml`, for the iPhone only. Take 2.4.2 or later: it marks the plugin's entry point public, without which a release build made with Xcode 27 does not link:

```toml
[target.'cfg(target_os = "ios")'.dependencies]
tauri-plugin-haptics = "2.4.2"
```

In the shell, with both permissions granted to the page, since the plugin has no default set:

```rust
#[cfg(target_os = "ios")]
let builder = builder.plugin(tauri_plugin_haptics::init());
// ...
#[cfg(target_os = "ios")]
let page = page
    .permission("haptics:allow-impact-feedback")
    .permission("haptics:allow-notification-feedback");
```

iOS ignores a request while System Haptics is off in Settings, while the app is in the background and while the microphone records, dictation included, and the plugin still reports success. So a log line says a vibration was asked for, never that it was felt, and only a hand on a real phone can judge the feel. In an app's browser tests, `fakeTauri(page, { answers: { 'plugin:haptics|impact_feedback': null, 'plugin:haptics|notification_feedback': null } })` accepts both, and `tauriCalls(page)` lists what was asked.

### Running on the Simulator or an iPhone

`app-kit iphone run sim` and `app-kit iphone run phone`, run from a Tauri app's checkout, build its iPhone app and start it, in place of the `scripts/iphone.sh` each app carried:

- **sim** builds for the Simulator and starts the app on the checkout's own Simulator: one named after the app's `productName`, or in a linked worktree `<productName> (<worktree folder>)`, so two threads on the same app never install over each other's build or screenshot the other's. The kit records which checkout each one belongs to and finds it by that, so two checkouts whose names come out the same still get one each (only one made before the kit recorded them is still found by its name alone, so two full clones of an app share it until it is deleted by hand), and a run given the udid of one made for another checkout that still exists stops before its build. It is made once the build is done and a place is free, as an iPhone 17 with no runtime named, so simctl takes the newest runtime that runs one; naming the newest runtime failed with "Incompatible device" once a runtime made for a single new model was installed. `sim --device-type "iPad (A16)"` runs it on another screen size, any iPhone or iPad by its name in `xcrun simctl list devicetypes` (another name stops the run before its build), on a second Simulator of the checkout's own with the same name, made at the first run that asks for it and found again by the next; one size a run, so a check on an iPhone and an iPad is two runs, and each size is one of the four the Mac keeps. The sound step of [A silent iPhone Simulator](#a-silent-iphone-simulator) runs before the boot, which also boots it without its wallpaper, widgets and downloads, and a line after the boot says whether they stayed off; an app that tests dictation, spoken text or Siri runs `sim --downloads`, which lets iOS fetch the 1.3 GB of files those need; booting through simctl opens no Simulator window. It then stops the copy running, installs, starts the app, and prints the `xcrun simctl io <udid> screenshot` line for a look without a window.
- **A Simulator it boots shuts itself down.** A booted Simulator runs about 250 processes and 4 GB until someone shuts it down, and Apple's tools never do; three left booted for hours made a Mac with 64 GB barely usable. So each one `sim` boots shuts down 10 minutes after its app starts, which the run prints as a time, and `app-kit iphone-simulator keep <udid> [<minutes>]` moves to that many minutes from now (10 by default, 30 at most) while a check is still going. A watcher process started with it, in a session of its own, shuts it down at that time, or at once when the checkout it belongs to is deleted, whatever happened to the run, the agent's shell or its thread. A run that fails after the boot, or is stopped, shuts its Simulator down itself.
- **A Simulator booted any other way shuts down once nothing uses it.** `app-kit iphone-simulator shut-down-idle`, which a background job runs once a minute (fleet installs it on each Mac), times every booted Simulator `sim` did not boot: one booted with `xcrun simctl boot` or by a project's own script, which an `xcodebuild test` run may then use. (Xcode 27's `xcodebuild test` shuts down a Simulator it booted itself, and leaves one that was already booted as it was.) It gives each one 10 minutes, counted again from every look that finds a program using it, and shuts it down at the first look after they pass with nothing using it. A program using it is a running `xcodebuild`, `xcrun`, `simctl`, `devicectl`, `axe` or `idb` whose arguments name its udid, its name, or simctl's `booted`; only those programs count, so a shell loop or a `grep` that names it does not keep it up, and a tap or a screenshot ends before the next look sees it. A look that cannot read the Mac's whole list of programs shuts nothing down. So a check made by hand that runs longer than 10 minutes runs `app-kit iphone-simulator keep <udid> [<minutes>]`, which works on these Simulators too, or starts the app with `sim`, whose app start gives the Simulator its 10 minutes and never shuts down one it did not boot. While Xcode's Device Hub (the Simulator app before Xcode 27) is open, every Simulator counts as in use, since agents never open it and an open one means a person is looking; the 10 minutes count from its closing. `shut-down-idle <udid>` looks at that Simulator alone.
- **The Mac keeps the four the kit made that were used last**, and a worktree's goes with the worktree. Each Simulator holds an iOS data folder of about 1 GB, 2 to 3 with the downloads, and Apple's tools never delete one, so a Simulator per checkout piled up. The kit records each one it makes, in `made/<udid>.json` beside the files below. A run that would make a fifth first deletes the one unused longest with `xcrun simctl delete`, and the idle check deletes any past four; a checkout whose Simulator went gets a new one at its next run, about 30 to 40 seconds slower to boot, with the app signed out. One that is booted, held by a run, that a run is still building for, named by a running program, or asked for in the last 10 minutes is never the one deleted; while that is all of them the Mac holds a fifth rather than failing a check, until the next run or the idle check's next look. Once a checkout's folder is gone its Simulator is deleted whatever the count: by the watcher right after shutting it down, and by every later `sim` run on the Mac. Only a recorded Simulator is ever deleted, never one made by hand; one recorded by an older version of the kit does not count toward the four and goes only with its checkout. A delete simctl refuses, or that takes over 30 seconds, is tried again at the next run, with its reason in the log.
- **At most two Simulators run on the Mac at once**, counted from the Mac's own list of booted ones, whoever booted them. After its build, a run that finds both places taken waits until the soonest shut-down time among them, saying which Simulators hold the places and until when, and boots once one has gone; when none of them has a time from the kit, it fails at once, naming them. A Simulator booted some other way has a time once the idle check has seen it, so a run may wait for it, until a minute past its time. Each decision is a line with its reason in `~/.local/state/app-kit/simulators/simulators.log` (under `$XDG_STATE_HOME` when set), beside one file per Simulator the kit holds a time for.
- **phone** takes the iPhone paired with this Mac, a connected one first, and prints its name. Signing needs the phone in the team's development profile for the app; Xcode adds it only during a build for that phone, and Tauri's build never is one, so when no profile holds the phone, one `xcodebuild -allowProvisioningDeviceRegistration` of the project's scheme runs first, with Xcode signed in to the team (Xcode, Settings, Accounts). Then it builds signed for development, installs and starts the app. A locked phone installs it but opens nothing, and the command exits 1 with Apple's reason and says to unlock it.
- Every build and Xcode call runs without the terminal's `FORCE_COLOR`, the 1Password token and the App Store Connect key, with Rust's folder first on the path (`tauri/build-env.ts`, the environment the TestFlight upload builds in too): Tauri's Xcode project passes `${FORCE_COLOR}` to its Rust step as a flag, where a terminal's `3` reads as a chip architecture. A project that already has a value written there, by a regeneration outside the kit, is refused before the build, with the line to fix.
- **The apps it built go once it is done with them.** macOS registers every app bundle it finds, an iPhone build's hours after it was made, and never drops a registration, even when the file is gone, so each build left behind used to become another registered copy of the app: Argon had 19. Once the app is installed, or the run fails or is stopped after its build started, the run deletes the apps its build made, the Simulator copy in `src-tauri/gen/apple/build/arm64-sim/`, the app inside each archive there, and Xcode's copy in its build folder for the checkout, and runs `lsregister -u` on each path. The `.ipa`, the archive's debug symbols and the Rust and Xcode caches stay; Xcode builds its copy in place, so the next run links and signs it again. Every run first deletes Xcode's build folders (`~/Library/Developer/Xcode/DerivedData/`) whose `info.plist` names a Tauri app's Xcode project in a checkout folder that no longer exists, with the apps in them forgotten the same way, so a closed worktree's build folder goes at the next run of any app; a checkout that still exists keeps its folder, whatever state it is in. A run refused before its build deletes nothing, so a refused command never takes another build's app. Each delete is a line in the build's output (`tauri/built-apps.ts`).
- A `<udid>` after `sim` or `phone` picks another Simulator, one made by hand, or another phone. Ctrl-C stops the build with the command. Each choice prints one line starting `[iphone]`; the exit code is 0 when the app is running, 1 otherwise.

Tauri's own `tauri ios run` opens the Simulator's window and never registers a phone, so the kit does not use it.

An app replaces its script with two lines in its package.json, and deletes `scripts/iphone.sh` and its test:

```json
"iphone": "app-kit iphone run sim",
"iphone:phone": "app-kit iphone run phone"
```

The script's `SIMULATOR=`, `PHONE=` or `ARGON_PHONE=` becomes the udid argument, `bun run iphone <udid>`. An app that sets something before the build keeps a short script that ends with `exec bun run app-kit iphone run sim "$@"`, as Argon does for its page's address from its dev server (Tauri passes only `TAURI_`-prefixed variables into the Xcode step). The Simulator the old script made, such as `argon`, is no longer used; `xcrun simctl delete argon` removes it.

#### Testing the iPhone app yourself

For an agent, with any version of the kit: run the real app on a Simulator, tap it and look at it before asking anyone to try something. None of this puts a window on the screen or plays a sound.

0. **Check whether the Simulator is needed at all.** A booted Simulator costs the Mac hundreds of processes, and at most two run at once, so a check that a browser can make goes to the app's own Playwright tests at phone size instead. For an app that is a window onto its hosted site, the page is the app, and a phone-sized browser test checks: the layout at iPhone width and height; what each tap on the page does; slides, swipes and pull to refresh's page side, through the kit's `finger` (Chromium only, in `app-kit/web/playwright`); the notch and home-bar safe areas, with Chromium's `Emulation.setSafeAreaInsetsOverride` through `page.context().newCDPSession(page)`; fields large enough that iOS never zooms on them, as their computed font size; text and colors; sign-in through the stand-in; and the page's calls to the shell, its half of notifications and of sign-in, through `app-kit/tauri/playwright`. What only iOS draws needs the Simulator: native controls inside the page (the date and time wheels, `<select>` menus, the on-screen keyboard and how the page moves around it), the phone's Text Size, the insets iOS really gives, Apple's sign-in sheet, the notification permission prompt and a notification arriving, the shell opening the right address and sending outside links to Safari, and the app's own log.
1. **Choose the page.** A build loads what was compiled into it, and an app whose page is a hosted site loads the deployed site unless told otherwise, so a page changed on this branch never shows and a pass means nothing. For an app whose shell reads `TAURI_PAGE_ADDRESS`, as in [its shell's code above](#a-window-onto-the-hosted-site), run this checkout's server and page and build with `TAURI_PAGE_ADDRESS=http://localhost:<port> bun run iphone`, using the page's port as this checkout's dev server printed it, since a worktree's differs from the one the app declares. Check that address with `curl` before the build: Vite on its default settings answers on `localhost` and refuses `127.0.0.1`, and an address that does not answer still builds and exits 0, with a blank app. An app with another variable or a script of its own says so in its README. An app that bundles its page (`frontendDist` a folder) needs none of this.
2. **Get past sign-in.** Signed-in screens need no real account: run the local server and page with the app's test sign-in, the kit's stand-in or the app's own bypass settings, which its README names. Only what a person's own account alone shows needs that person.
3. **Run it.** `bun run iphone` builds the app, starts it on this checkout's own Simulator and prints its udid and the time it shuts down, 10 minutes on. Drive only that one: other threads have their own running. A check that needs longer runs `app-kit iphone-simulator keep <udid>` before the time comes; a Simulator past its time is gone, and the next `bun run iphone` brings it back after a build that has little left to do.
4. **Look.** `xcrun simctl io <udid> screenshot <file.png> && sips --resampleWidth <width> <file.png>`, then read the file. `<width>` is the screen's width in points: 402 on the iPhone 17 the kit makes, otherwise the first `frame` in `axe describe-ui --udid <udid>`. A pixel of the shrunk picture is then one tap point, so a position read off it is the position to tap, whatever size the agent's image reader shows the full one at. Leave the shrink off to read small detail.
5. **Tap.** `axe tap --udid <udid> -x <x> -y <y> --post-delay 1.5`, or `axe swipe --udid <udid> --start-x <x> --start-y <y> --end-x <x> --end-y <y> --post-delay 1.5`, or `axe type '<text>' --udid <udid>` and `axe key 40 --udid <udid>` for Return, which take no delay. Exit 0 means the tap was sent, not that it landed: on iOS 27 a tap with no delay can be dropped with no error. Keep the delay and look after every step, which also catches what iOS puts in the way: on a new Simulator, the first tap in a text box raises a sheet about sliding to type, with a Continue button. `axe type` acts as a hardware keyboard, so the on-screen keyboard drops away and positions read before it move; to see that keyboard, tap the box and do not type. A swipe down at the top of a page in an installed app is a pull to refresh, which reloads it.
6. **Read what is at a position.** `axe describe-ui --point <x>,<y> --udid <udid>` reads the page: the text is in `AXLabel` or `AXValue`, with the exact frame in points, and it answers for whatever is on top there. `axe describe-ui` with no point and `axe tap --label` see only native pieces, such as a menu the page opens; the page itself is not in that tree.
7. **Shut it down** as soon as the check is done, without waiting for its time: `xcrun simctl shutdown <udid>`, the checkout's own Simulator only. That frees its place for another thread at once.

`axe` installs with `brew install cameroncooke/axe/axe`. The Simulator also takes `xcrun simctl push <udid> <bundle id> <payload.json>` for a notification and `xcrun simctl addmedia <udid> <file>` for a photo, and the app's data, its log included, is under `xcrun simctl get_app_container <udid> <bundle id> data`.

A Simulator is not a phone. What only a phone shows, and is worth asking a person to try once all the above has passed: how the app feels and how fast it runs, the sensors, Apple's real push service, and the one-tap hand-back of [Sign-in with one tap](#sign-in-with-one-tap) on the build people install, since whether a phone has the site's file depends on when it fetched it.

### A silent iPhone Simulator

`app-kit iphone-simulator quiet <udid>`: a simulator booted with `xcrun simctl boot`, with no window, plays its notification tones and keyboard clicks on the Mac's speakers; silent mode still plays the notification tone at full volume. Xcode 27's `xcrun devicectl device settings audio --device <udid> --output-device BlackHole2ch_UID` moves the sound of one that is already booted (`--output-device systemDefault` moves it back), and Apple gives no command for one still shut down, so this step is what makes a boot silent from its start. The step sends the simulator's sound to BlackHole, a free virtual audio device that plays nowhere, the same setting as Xcode's Sound Output menu. The simulator reads that setting only at boot, so when a booted simulator's sound goes anywhere else the step shuts it down, saves BlackHole in its audio settings file and boots it again, once; a later run finds it silent and touches nothing. On a simulator that is shut down, the step only saves the setting, so its next boot already plays nowhere, with no boot of its own.

A simulator that is shut down when the step runs also boots without its wallpaper, widgets and downloads. Every boot, erased or not, starts about 15 animated wallpaper extensions at about a core each and dozens of widget extensions, which run for a minute or more after `bootstatus` says the device is ready, on top of the test that follows. The step saves Apple's wallpaper service, the widget service, Live Activities and the navigation service the Maps widget calls as switched off, in the file the simulator's launch manager reads as it boots, keeping every entry iOS wrote there itself; the file outlives `simctl erase`. On a Mac Studio with iOS 27.2, an iPhone 17's erased boot fell from about 600 CPU-seconds to about 350 and a boot as it was left from about 350 to about 175, and timescale's whole iPhone check, Safari, the home screen and its iPhone app, passed on it. The downloads are iOS's own fetch of Siri, speech and language files, the same 1.3 GB for every simulator and two thirds of what a used one holds; without them, on iOS 27.3, one held about 0.8 GB after its first check instead of 1.8, and installing, signing in, push addresses and Safari all worked. An app that tests dictation, spoken text or Siri runs `app-kit iphone-simulator quiet <udid> --downloads`, which leaves them on, or turns them back on in a simulator an earlier run switched them off in. A widget never draws in such a simulator, so an app checking its own home-screen widget has no use for the step yet. A booted simulator keeps its services as they are, since the launch manager rewrites the file while it runs; `app-kit iphone run sim` reads back after the boot which of them stayed off and prints a line saying so. Apple's `simctl boot --disabledJob=<service>` switches the same services off for the one boot that passes it, which `simctl bootstatus -b` cannot.

`app-kit iphone run sim` runs it before the boot. An app's own simulator script runs it before the boot too, so the boot is silent and light at once; one already booted is restarted once if its sound plays elsewhere. The script asks for its Simulator with `app-kit iphone-simulator for-checkout "<name>"`, which prints the udid of this checkout's own one of that name, made when it has none, so it is one of the four the Mac keeps and never another checkout's; `--device-type "iPad (A16)"` asks for another kind of device, as `simctl create` names it, and a checkout can have one of each. Asked for right before it is used, it is safe from the limit for 10 minutes and for as long as a program names it. The Simulator it boots is shut down by the idle check in [Running on the Simulator or an iPhone](#running-on-the-simulator-or-an-iphone) once nothing uses it:

```sh
udid=$(bun run app-kit iphone-simulator for-checkout "Den tests")
bun run app-kit iphone-simulator quiet "$udid"
xcrun simctl bootstatus "$udid" -b >/dev/null
xcrun simctl install "$udid" "$app"
```

A script that erases its simulator on every run runs it between the erase and the boot, since `simctl erase` deletes the saved sound setting and running the step after the boot would cost a second boot each time:

```sh
xcrun simctl erase "$udid"
bun run app-kit iphone-simulator quiet "$udid"
xcrun simctl boot "$udid"
xcrun simctl bootstatus "$udid" -b >/dev/null
```

An app's Playwright browsers are kept silent another way, since BlackHole for them would mean the whole Mac's output: see Sound in browser tests, under web/.

It prints one line starting `[iphone-simulator]` and exits 0 whatever it finds, so a Mac without BlackHole still runs the app, with a line saying how to install it (`brew install --cask blackhole-2ch`, then `sudo killall coreaudiod` so macOS's audio service sees it). It exits 1 only when the simulator did not boot again after its own restart, since the device is then down. When the setting is saved but the simulator still plays elsewhere, it says so and does not restart again.

### TestFlight

`app-kit testflight upload` and `app-kit testflight watch`: an iPhone build reaches TestFlight after each landing that changes the iPhone app, and again before the newest build expires, with nobody running anything. The upload builds the commit checked out, checks the build, uploads it and waits until App Store Connect has processed it. The watcher, run by a background job on a Mac every five minutes, notices when an app's main has moved and runs the app's own upload in a clone of its own.

The upload, from the app's checkout, or from the folder holding its Tauri project when that is a subfolder of the repository:

```sh
bun run app-kit testflight upload
```

It uploads only a commit on `origin/main`'s first-parent line, from a clean tree, since the build number is the commit count (`git rev-list --count HEAD`) and a branch's number above main's would make Apple refuse every lower one. A checkout cloned with a depth counts only the commits it holds, so it is refused until `git fetch --unshallow`. It puts Rust's own folder first on `PATH`, builds with `bunx tauri ios build --ci --export-method app-store-connect` and the build number as `bundleVersion`, signed with the team's distribution certificate from 1Password and the app's App Store provisioning profile from App Store Connect, so no Apple account need be signed in to Xcode, with Apple's `rsync` ahead of Homebrew's, and puts back only what Tauri wrote into `src-tauri/gen/apple/ExportOptions.plist` and each target's `src-tauri/gen/apple/<folder>/Info.plist`, the app's version included, so an edit made during the build survives. Each app extension in the app's committed Xcode project (a target of the app-extension kind, such as a share sheet entry) signs with its own App Store profile: the upload registers its App ID when the team has none, uses an active profile for each target that allows every App Group the target's entitlements ask for, and Time Sensitive Notifications when they ask for it, makes one when there is no active one, writes the extension's signing settings into the project for the build and puts them back after, and gives Xcode's export the extension's profile, which Tauri leaves out. It never deletes anything in the Apple account. Before building, it refuses an app whose App Store icon, the 1024 entry of `src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset` (dark and tinted entries aside), is missing or has a pixel that is not fully opaque, which Apple would refuse only after the whole build, and names `app-kit icons render` as the fix. It refuses an `.ipa` whose `CFBundleVersion` is not the build number or whose `Info.plist` does not say `ITSAppUsesNonExemptEncryption` false, and, with push, one not signed for production, and one whose app or extension's signature lacks an App Group or Time Sensitive Notifications its entitlements ask for, and one that builds the [calls](#calls) plugin and lacks what a call needs. It reads the App Store Connect key from 1Password once, writes it to a temporary folder for altool that is removed however the upload ends, and polls App Store Connect for up to 30 minutes until the build is processed, then prints its TestFlight state. A number App Store Connect already holds counts as uploaded. Stopped by a signal, as the watcher's time limit stops it, it stops the programs it started, removes the key's folder and puts the plists back. Every line starts `[testflight]`; it exits 3 when the app did not compile and 1 for any other failure. The comment at the top of `tauri/testflight/upload.ts` says what each step works around.

Once the upload is processed, or fails or is stopped after its build started, it deletes the app inside the archive the build left in `src-tauri/gen/apple/build/` and Xcode's copy in its build folder for the checkout, and runs `lsregister -u` on each, since macOS registers them hours after the upload and never drops them; the `.ipa` and the archive's debug symbols stay. It first deletes Xcode's build folders of Tauri checkouts that are gone, as `iphone run` does ([Running on the Simulator or an iPhone](#running-on-the-simulator-or-an-iphone)). These lines go to the build's output without the `[testflight]` prefix, so the watcher's reason for a failed upload stays the upload's own.

#### Native Xcode apps

A folder holding an XcodeGen `project.yml` and no `src-tauri/tauri.conf.json`, such as an Apple TV app written in Swift, uploads the same way, from that folder, with the same command. `project.yml` must name exactly one target of type `application`, for `tvOS` or `iOS`, and no `app-extension`; its bundle id is the target's `PRODUCT_BUNDLE_IDENTIFIER` (the Release config's, then the base settings', then XcodeGen's `bundleIdPrefix` and the target's name), written out plainly. The generated Xcode project must be ignored by git, since the upload writes its signing into it; `xcodegen` must be on `PATH` (`brew install xcodegen`).

It runs `xcodegen generate` and refuses a run that changed a committed file or wrote one git does not ignore, such as a generated `Info.plist` or a drawn icon catalog, which would leave the next run's tree unclean. It refuses an app whose generated `Info.plist` does not say `CFBundleVersion` is `$(CURRENT_PROJECT_VERSION)`, since XcodeGen writes a fixed `1` when a target has an `info:` block and every build after the first would carry that number; the fix is two lines in the target's `info.properties`:

```yaml
CFBundleVersion: $(CURRENT_PROJECT_VERSION)
CFBundleShortVersionString: $(MARKETING_VERSION)
```

It refuses an App Store icon with a pixel that is not fully opaque: for an Apple TV app, the back layer of the 1280x768 image stack in the brand assets the target's `ASSETCATALOG_COMPILER_APPICON_NAME` names (the front layers may be see-through), and for an iPhone app the 1024 entry of its app icon set. An icon drawn by a script is drawn before the check by XcodeGen's `options.preGenCommand`. It then signs by hand: it makes a keychain of its own in a temporary folder holding the team's distribution certificate from 1Password, puts it first on the keychain list beside yours, and uses the app's App Store profile for its platform (`TVOS_APP_STORE` for an Apple TV app), made in App Store Connect when there is none, writing the signing into the app target's settings in the generated project. It archives with `xcodebuild archive` and the build number as `CURRENT_PROJECT_VERSION`, exports with `xcodebuild -exportArchive`, checks the `.ipa` as the Tauri path does and that it carries the app's bundle id, and uploads it with `altool --type appletvos` for an Apple TV app. However it ends, stopped by a signal too, it deletes the keychain and puts the list back, and deletes the temporary folder with the archive and the apps in it, forgotten by macOS. An iPhone app built this way is held by the kit's tests alone so far.

The watcher, one pass over every app the accounts after `--owner` declare, with gh asking as the account named after `--gh-user`, as the Mac release watcher asks (Releasing after each landing, above):

```sh
bun bin/app-kit.ts testflight watch --gh-user <login> --owner worktron --owner <another account>
```

An app is one of them when its repository's root `package.json` on main declares it, the folder holding its Tauri project or its native `project.yml`, `"."` for the root, or a list of them, a second app of one repository with a name of its own after `=` (below):

```json
"app-kit": { "testflight": "." }
"app-kit": { "testflight": ["mobile", "tv=metamax-tv"] }
```

An app built from folders outside its own, as two apps of one repository build from one Swift package and the files they both ship, writes its item out and names those folders, from the repository's root, under `shared`:

```json
"app-kit": { "testflight": [
  { "folder": "ipad", "shared": ["QuestKit", "Seasons", "Art"] },
  { "folder": "tv", "name": "quests-tv", "shared": ["QuestKit", "Seasons", "Art"] }
] }
```

A change in a shared folder then counts as the app's, judged as an app that packs its pages is (below): every file but `*.md`, `.claude/`, `docs/`, `*.test.*`, `test/`, `tests/` and `e2e/`, even for an app that loads a website, so a landing that only adds files to `Seasons/` puts both apps up. An app at the root gives `"folder": "."`. A shared folder takes the characters an app's folder takes, and one main does not have, misspelt or renamed, holds the app with a line naming it until main moves (`held: build 41 (1a2b3c4) has no shared folder Season; held until main moves`). A watcher on a kit release from before shared folders refuses an item written out, and so uploads neither app, so an app writes `shared` only once its own package.json installs a release that has them and the watcher's Mac runs one (CHANGES.md names it). A change to an app's shared folders is one line, `now watching ipad/, counting shared folders QuestKit/, Seasons/, Art/`, and the app keeps its clone and record. The Mac release watcher refuses an entry with shared folders, as it refuses a name.

`app-kit updates set-up` writes it. GitHub is asked as the Mac release watcher asks it, once per account per pass; an app found for the first time, or no longer found, is a line, the apps found are kept in `apps.json` beside the log, and when GitHub cannot be asked the apps found last are watched as before and the pass exits 1. A found app is cloned over SSH. Git addresses after the accounts are watched whether or not they declare, and an app both given and found, by its name, is watched once:

```sh
bun bin/app-kit.ts testflight watch https://github.com/worktron/argon-watcher.git https://github.com/worktron/timescale.git
```

An app whose Tauri project is in a subfolder of its repository, with that folder's own `package.json` and `bun.lock`, names the folder after a `#` on its address, as Timescale names `desktop/`:

```sh
bun bin/app-kit.ts testflight watch https://github.com/worktron/timescale.git#desktop
```

A native Xcode app's folder is named the same way, as Lifeform names its Apple TV app's `tvos/`. Its bundle id is read from `project.yml`, and every file in the folder counts as the app's but its documentation, its `check/` folder and its test targets' source folders, unless the app's own sources share that folder. A kit without the native upload waits with a line (`waiting: main's app-kit cannot upload a native Xcode app`).

The install, the build and the upload then run in that folder, its `src-tauri/target` is kept, its `src-tauri/tauri.conf.json` is the one read, and only files under it, and under its shared folders (above), count as the app's. GitHub's repository names hold no `#`, and the folder may hold only letters, digits, `.`, `_`, `-` and `/`, since it reaches `git clean` as a pattern; any other entry, or a folder main does not have, is a failed pass for that app with a line naming it.

Each app is kept and logged under its repository's name, so a second app of one repository, in another folder, gives its own name after the folder with `=`, as metamax's Apple TV app beside its iPhone app:

```sh
bun bin/app-kit.ts testflight watch git@github.com:worktron/metamax.git#mobile git@github.com:worktron/metamax.git#tv=metamax-tv
```

On the command line, each shared folder follows a `+` after the folder and any name, as the item written out above becomes: `<git url>#ipad+QuestKit+Seasons+Art`, `<git url>#tv=quests-tv+QuestKit+Seasons+Art`, and `<git url>#.+Shared` for an app at the root.

The named app has a clone and a record of its own under `<name>/`, its lines carry that name, and it is judged against its own App Store Connect record by its own bundle id; the app with no name keeps the repository's name and its folder. A name takes lower-case letters, digits and `-`, starting with a letter or digit, since this Mac's disk takes `Metamax` and `metamax` for one folder. Two entries under one name, such as a second folder with no name, are refused with a line, since both would share one clone and one record and the second would be skipped unseen; an entry refused for how it is written claims no name, so the app beside it still runs. The Mac release watcher takes no name: a repository releases one Mac app. A folder that is one of the root's bun workspaces is not handled: its packages land in the root's `node_modules`.

A background job runs it from a copy of the kit at a release tag, with SSH addresses; fetches never prompt. For each app it fetches main into its own clone under `$XDG_STATE_HOME/app-kit/testflight/<app>/` (`~/.local/state/app-kit/testflight/<app>/` by default), and when main's head is the one it judged last it does nothing and writes nothing. Otherwise it checks out main's commit, removes everything not committed but `node_modules` and the Tauri project's `src-tauri/target`, runs `bun install --frozen-lockfile`, reads the key, and asks App Store Connect for the app's builds. Its newest build, by number, that Apple did not refuse decides: the changes from that build's commit to main's head are judged together, so two landings between passes count as one, and an app change followed by a documentation-only landing still uploads. Which files count follows from the app's Tauri setup: when `frontendDist` in `src-tauri/tauri.conf.json` is an address, the iPhone app is only `src-tauri/`, `package.json` and `bun.lock`, since the website reaches phones when it deploys; otherwise it is every file but `*.md`, `.claude/`, `docs/`, `*.test.*`, `test/`, `tests/` and `e2e/`.

TestFlight builds expire 90 days after their upload, and testers then see "Beta Has Expired", so an app whose iPhone shell rarely changes would stop opening. From 15 days before the day App Store Connect gives as the newest build's `expirationDate`, and after it, main's head goes up with no app file changed, once main has moved past that build; the build number is main's commit count, so until main moves the watcher writes one line saying the build expires and the next landing uploads a fresh one. An unmoved main is judged again once, on the day the newest build enters its last 15 days, so the key is read only then. A build App Store Connect gives no expiry date is never renewed, and neither is one expired early, by hand or by Apple, before its date. An upload runs the app's own `bun run app-kit testflight upload --token-only` at utility priority, below the apps in use and above the lowest, keeping the Mac awake while it runs, so each app's pinned kit decides how it is built. Each step has a time limit: the fetch 2 minutes, the install 10, the build 60, the upload and processing 45. A build that did not compile is held until main moves, and so is one Apple refused after its upload (its processing ended `FAILED` or `INVALID`), whose number cannot go up twice; the next landing goes up with what the refused build carried. Any other failure, a failed link included, is tried again after an hour. A pass in which a step failed for any app exits 1. A watcher stopped mid-pass, as launchd stops its job, stops the upload it started.

Every decision is one line in `~/.local/state/app-kit/testflight/testflight.log`, with its reason:

```
2026-10-25T14:00:03.000Z urge-surfer: uploading build 130 (1a2b3c4): app files changed since build 128 (src/coast.tsx)
2026-10-25T14:09:41.000Z urge-surfer: uploaded build 130 (1a2b3c4), processed
2026-10-25T15:20:02.000Z urge-surfer: skipped: no app files changed since build 130
2026-10-25T15:20:04.000Z argon-watcher: waiting: main's app-kit has no testflight upload
2026-12-30T09:05:01.000Z argon-watcher: uploading build 212 (5e6f7a8): build 209 expires on 2027-01-12
```

Each build's output is in `<app>/build-<n>.log`, with the try before it in `build-<n>.log.1`, for the ten newest builds, and `<app>/record.json` holds the main commit judged last, the last failure, and when an unmoved main is judged again for the newest build's expiry. An app whose newest TestFlight build names no commit on main, such as one uploaded from a branch, gets one upload to settle it; one whose newest build is above main's count is skipped until main passes it.

Once per Apple team, by its Account Holder:

1. An App Store Connect API team key: App Store Connect, Users and Access, Integrations, App Store Connect API, Team Keys, role App Manager. The `.p8` file downloads once. Keep it in 1Password as the item "App Store Connect API" with the fields "key id", "issuer id" and "private key" (the file's text). One key serves every app on the team.
2. The distribution certificate, below.
3. Rust's release tools: `rustup component add llvm-tools` and `rustup target add aarch64-apple-ios`. Without llvm-tools, Xcode 27's release build hides the Swift entry points of Tauri and its plugins and the link fails; a release build made before installing it needs `src-tauri/target/aarch64-apple-ios/release` removed.

Once per app, `bun run app-kit updates check` from anywhere in its checkout says which of these it lacks, and `updates set-up` writes the watcher's line (above) and step 2's plist, with the declaration [An iPhone turned sideways](#an-iphone-turned-sideways) needs, and checks the rest: the app record and a tester group that reaches every build at App Store Connect, and the App Store icon's opacity.

1. The app record: App Store Connect, Apps, +, New App. The API cannot make one, and altool fails with "Unable to find Apple ID for Bundle ID" until it exists.
2. `src-tauri/Info.ios.plist` saying `ITSAppUsesNonExemptEncryption` false, or App Store Connect asks the export question of every build; and `CFBundleIconName` `AppIcon` when `Info.plist` names a Mac icon.
3. A TestFlight tester group with access to every build, or a processed build reaches nobody. The API can make one with the same key (`POST /v1/betaGroups` with `isInternalGroup` and `hasAccessToAllBuilds` true) and add testers (`POST /v1/betaTesters`); `POST /v1/betaTesterInvitations` sends the invitation. An invitation that never arrives may be a mail filter on `email.apple.com`.
4. iPhone icons with no alpha channel. App Store Connect refuses an App Store icon with a pixel that is not fully opaque ("Invalid large app icon", 90717), and `bunx tauri icon` writes every iPhone icon with an alpha channel, some with edges a shade see-through. Draw them with `app-kit icons render --icon-set src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset` (icons/, below), which draws them with none, and commit them. The upload reads the App Store icon's pixels before it builds and refuses one with any see-through pixel; an alpha channel whose pixels are all opaque goes up.
5. For an app with an app extension, such as a share sheet entry, sharing an App Group with the app: the App Group, assigned to the app's App ID and the extension's, on Apple's developer site, since Apple's API can neither make one nor assign it. The extension is a target in the app's committed Xcode project, with its bundle id written out in full and its entitlements file naming the group. The upload registers the extension's App ID itself; when a profile for either lacks the group, it stops before building and prints, on one line, the clicks for every App ID that needs them, and the next upload after them makes profiles that allow it.
6. For an app that sends time-sensitive notifications (iPhone notifications, above): Time Sensitive Notifications ticked on its App ID on Apple's developer site, since Apple's API cannot switch it on. When the profile lacks it, the upload stops before building and prints the clicks, on the same one line as any App Group's.

The watcher reads the key without Touch ID through a 1Password service account that may read only the key's vault, whose token is kept in the Mac's login keychain. Once, by the 1Password account's owner:

1. In 1Password on the web: Developer, Service Accounts.
2. Create a vault named "TestFlight", and move the item "App Store Connect API" into it.
3. Create a service account named "TestFlight upload" with read access to the vault "TestFlight" only, and copy its token.
4. In Terminal on the Mac that runs the watcher, paste the token at this command's prompt:

   ```sh
   security add-generic-password -a "$USER" -s "app-kit testflight" -w
   ```

The token is handed only to the `op` call, never to the build's programs. Until it is in the keychain, the watcher logs "waiting for the 1Password token" each hour and uploads nothing; an upload run by hand without it uses the signed-in `op`, which asks for Touch ID.

#### The distribution certificate

The upload signs with the team's Apple Distribution certificate, kept in 1Password as the item "TestFlight distribution certificate" in the vault "TestFlight", with the fields "certificate" (the `.p12` file, base64) and "password" (the `.p12`'s password). A team has one distribution certificate, and Apple gives it a year. The upload matches it to Apple's record by its serial number and refuses to build once Apple says it has expired, or lists it no more, naming this section. Make it, and make it again when that happens, in a folder only you can read outside any checkout, with macOS's own `/usr/bin/openssl` (Homebrew's, often first on `PATH`, writes a `.p12` older Tauri cannot import):

1. `umask 077`, then `/usr/bin/openssl genrsa -out key.pem 2048` and `/usr/bin/openssl req -new -key key.pem -out request.csr -subj "/CN=TestFlight distribution/C=US"`.
2. Ask Apple for the certificate with the team key: `POST /v1/certificates` with `certificateType` `DISTRIBUTION` and the request's text as `csrContent`, and write the answer's `certificateContent` (base64) out as `certificate.cer`. An App Manager team key made it in November 2026; Apple's pages say only the Account Holder or an Admin may, so when the API refuses, the Account Holder uploads `request.csr` on Apple's developer site (Certificates, Identifiers & Profiles, Certificates, +, Apple Distribution) and downloads `certificate.cer`. Put the private key in 1Password before anything waits on a person, so it never sits in a file.
3. `/usr/bin/openssl x509 -inform DER -in certificate.cer -out certificate.pem`, a password from `/usr/bin/openssl rand -hex 24`, and `/usr/bin/openssl pkcs12 -export -inkey key.pem -in certificate.pem -name "Apple Distribution" -out certificate.p12` with it.
4. Keep the `.p12` in base64 and its password in the item's two fields, editing the item when it exists rather than making a second, then remove the folder.

Never revoke the certificate while builds are in testing: Apple says builds uploaded but not yet submitted for review may then be marked invalid. Its expiry does not affect apps already on the App Store.

Each upload fetches the app's active App Store profile for that certificate from App Store Connect, writes it into Xcode's profile folder by its uuid, and makes it when the app has none. Where Apple refuses the key making it, the upload says so and names the bundle id: make it once on the developer site (Profiles, +, App Store Connect, the app's bundle id, the certificate), and again after each new certificate. Tauri's way of signing with a given certificate leaves things behind that the upload puts back: a keychain of its own holding the private key, which is deleted, a copy of the profile, which is removed, and the signing settings in the committed Xcode project, which is put back when nothing else in it changed. One signing build runs on a Mac at a time; a second is refused while the first holds the lock. The upload needs Tauri CLI 2.12.1 or later, since earlier ones put the profile setting outside the iPhone target. `tauri/testflight/signing.ts` says the details.

### Android

A Tauri app on the window plugin builds for Android with nothing else in its shell: README's shell above runs there as it is, its window opening on the start page, going on to the site, sending other sites to the phone's browser and taking desktop sign-in's link back, Google refusing sign-in inside a web view. On Android the plugin's iPhone-only parts (the edge swipes, shake to undo) do nothing, and the Mac's (the menu bar, close hides, updates, Settings) are not built. Android draws an app edge to edge and its web view gives the page no safe-area insets, so the plugin keeps the page between the status bar and the navigation bar, and above the keyboard, with a small Kotlin half the app's Android build takes in by itself, as iOS keeps it in the safe area: the strips behind the bars take the start page's background, with the bars' icons dark on a light one and light on a dark one. Android's Back button goes back a page in the site and closes the app only on its first page, in every window Android makes: Android rebuilds the window for a font size change, and on its own on a newly installed app's first launch, and Tauri's web view library takes Back only in the first.

An app takes it in five steps:

1. `bunx tauri android init`, once, which writes `src-tauri/gen/android`; commit it, as an iPhone app commits `gen/apple`.
2. In `tauri.conf.json`, its link scheme for mobile too, which the deep-link plugin writes into the Android manifest, so the browser's sign-in link opens the app:

   ```json
   "plugins": { "deep-link": { "desktop": { "schemes": ["com.example.app"] }, "mobile": [{ "scheme": ["com.example.app"], "appLink": false }] } }
   ```

3. `app-kit icons render --tauri src-tauri --android-background '#rrggbb'`, which draws the launcher icons into the Android project (icons/, below).
4. On the page, `isAndroidApp()` from `app-kit/web` says it runs in the Android app; `isInstalledApp()` counts it, so pull to refresh works there, and desktop sign-in through the phone's browser already takes it in, as for every Tauri app that is not the iPhone's.
5. Android's tools on the Mac that builds it: Java, the Android command-line tools with the platform, the NDK, the emulator and its Android 36 image with Google Play, and Rust's `aarch64-linux-android` target, with `ANDROID_HOME`, `NDK_HOME` and `JAVA_HOME` set in every shell. Fleet's machine setup installs them; elsewhere, Tauri's prerequisites page lists them.

The plugin's log goes to Android's own (logcat) rather than a file: `adb logcat -d | grep -i <app's crate name>`.

#### Running on an Android emulator

`app-kit android run emulator`, from a Tauri app's checkout, builds the app's debug APK for the 64-bit ARM emulator a Mac with Apple silicon runs (`bunx tauri android build --ci --debug --apk --target aarch64`), starts an emulator with no window and no sound, installs the app and opens it. Tauri's own `tauri android dev` opens the emulator's window, so the kit does not use it.

- Every run uses one emulator image, `app-kit`, a Pixel 7 on Android 36 with Google Play, made the first time it is missing, and starts it read-only, so runs from two checkouts at once never write over each other's, and each boot starts from the same clean state. Its first boot takes a few minutes; Chrome then shows its first-run screens once per boot.
- When the page's address (`TAURI_PAGE_ADDRESS`) is this Mac's localhost, the run lets the emulator reach that port as its own localhost (`adb reverse`), and `--reverse <port>` adds another, such as the API's.
- **An emulator it starts shuts itself down.** Each shuts down 10 minutes after its app opens, which the run prints as a time; `app-kit android keep <serial> [<minutes>]` moves that to so many minutes from now (10 by default, 30 at most). A watcher started with it, in a session of its own, asks it to quit at that time, and kills it 20 seconds later if it will not, or at once when the checkout it belongs to is deleted. A run that fails after the start, or is stopped, shuts its emulator down itself.
- **At most two run on the Mac at once.** A third run waits for the soonest shut-down time among them, saying which emulators hold the places and until when, and fails naming them when they are still there 30 seconds past it. Each decision is a line in `~/.local/state/app-kit/emulators/emulators.log` (under `$XDG_STATE_HOME` when set), beside one file per emulator.
- It prints the emulator's serial (`emulator-5554`), the screenshot and log commands, and this README's section on testing it. Every line starts `[android]`; it exits 0 once the app is open and 1 otherwise, with the reason.

An app adds it to its package.json, as it does `iphone`:

```json
"android": "app-kit android run emulator"
```

#### Testing the Android app yourself

For an agent: the same order as [Testing the iPhone app yourself](#testing-the-iphone-app-yourself). A phone-sized browser test checks what the page alone does; the emulator is for what only Android draws or does: the shell opening the right address, links to other sites in Chrome, the sign-in round trip through Chrome, the launcher icon, the back button, the keyboard and the app's log. None of this puts a window on the screen.

1. **Choose the page**, as for the iPhone: build with `TAURI_PAGE_ADDRESS=http://localhost:<port> bun run android`, with the port this checkout's dev server printed, after checking it answers with `curl`.
2. **Run it.** `bun run android` prints the serial and the time it shuts down. Drive only that one.
3. **Look.** `adb -s <serial> exec-out screencap -p > <file.png>`, then read the file. The Pixel 7's screen is 1080 by 2400 pixels, and `adb shell input` taps in those pixels.
4. **Read what is on the screen.** `adb -s <serial> shell uiautomator dump /sdcard/window.xml && adb -s <serial> exec-out cat /sdcard/window.xml` lists every piece with its text and its bounds, the page's text and buttons included, so a tap goes to the middle of a piece's bounds.
5. **Tap and type.** `adb -s <serial> shell input tap <x> <y>`, `input swipe <x1> <y1> <x2> <y2> <ms>`, `input text '<text>'` (spaces as `%s`), and `input keyevent 4` for Back. Look after every step.
6. **Which app is in front.** `adb -s <serial> shell dumpsys activity activities | grep ResumedActivity`: `com.android.chrome` once a link went to the browser.
7. **The app's log.** `adb -s <serial> logcat -d`, or `logcat -c` first to see only what follows.
8. **Shut it down** once the check is done: `adb -s <serial> emu kill`, its own emulator only.

The kit's own check of all of this is `bun scripts/android-e2e.ts`, which builds a test app on the plugin and takes it through the start page, the site, the page measured between the bars, a link to Chrome and the sign-in round trip, with the app running and after Android ended it behind Chrome, leaving a screenshot of each step and the app's log in `test-results/android-e2e/`. Calls have a check of their own ([Android phones](#android-phones)).

#### Shipping to Google Play

`app-kit play upload`, from the app's checkout: builds the app's Android App Bundle signed with its upload key, numbered one past every build Google holds for it, and releases it to the internal testing track, which reaches its testers within minutes. `app-kit play key` makes the upload key once.

Once per team, in Play Console and Google Cloud: a service account in a Google Cloud project with the Google Play Android Developer API turned on, invited in Play Console's Users and permissions with permission to release to testing tracks, and its JSON key kept in 1Password as the item "Google Play service account" in the vault "TestFlight", in the field "json key".

Once per app:

1. `bun run app-kit play key`, which makes the app's upload key with Java's keytool and keeps it in 1Password as "<productName> Google Play upload key" (fields "keystore", "password" and "alias"). It never replaces one already there.
2. The release build signs from `keystore.properties`, which the upload writes for its build and deletes after, as Tauri's Android signing guide has it, in `src-tauri/gen/android/app/build.gradle.kts`:

   ```kotlin
   import java.io.FileInputStream
   import java.util.Properties

   android {
       signingConfigs {
           create("release") {
               val keystorePropertiesFile = rootProject.file("keystore.properties")
               val keystoreProperties = Properties()
               if (keystorePropertiesFile.exists()) keystoreProperties.load(FileInputStream(keystorePropertiesFile))
               keyAlias = keystoreProperties["keyAlias"] as String?
               keyPassword = keystoreProperties["password"] as String?
               storeFile = keystoreProperties["storeFile"]?.let { file(it as String) }
               storePassword = keystoreProperties["password"] as String?
           }
       }
       buildTypes {
           getByName("release") {
               signingConfig = signingConfigs.getByName("release")
           }
       }
   }
   ```

3. The app in Play Console, made by hand, and its first build uploaded there by hand, since Google takes a new app's first build only in Play Console: the first `play upload` finds Google does not know the app, builds and signs build 1 anyway and prints where the bundle is and the steps. Google re-signs every build with the app's own key (Play App Signing), so a lost upload key is reset in Play Console, not the app lost.

After that every `bun run app-kit play upload` sends the next build. A build number another upload took meanwhile is read again and the app built once more; an app whose store listing is not finished yet is still a draft in Play Console, which takes its builds only as draft releases, so the upload sends it as one and says so. Every line starts `[play]`; it exits 3 before building when the Android tools, the signing block or 1Password are missing, and 1 for any other failure.

## swift/: Mac apps built in Swift

What a Mac app written in Swift takes from the kit: the menu bar theme, with a window's pieces in the plain look, the Mac app package, what every Swift Mac app writes for itself, and its updates, from a signed feed on GitHub or its own server; and what an Apple TV app written in SwiftUI takes: its checks and its install. A Swift app builds the kit's Swift files as they are at a tag, from the copy bun installs, or from any copy of the folder at that tag.

### Menu bar theme

A menu bar app's panel, in one of two looks, one per app. The plain look, the default, is for people who never open a terminal: the system typeface on warm paper (#f6f5f2, and #1d1e20 in dark), the app's own accent for its actions, and no boxes, from the Plain Look Studies page's option C. The console look is the look of metamax and the console tools: their colors and JetBrains Mono. Both draw the same pieces at the same sizes: 13 point text, 44 point rows and 30 point compact ones, 3 point corners inside and 8 on the panel, and status said in colored words, never chips; the plain look's lines have 20 point sides, the console look's 14, and its header's title is 15 points, the console look's 13. The pieces are SwiftUI views; they sit in a panel under the menu bar icon that behaves as a menu does. They are the Fleet Menu Studies page's options F and G: F is a list with a page for each item, G lists every problem at once; and the Beeline Menu Studies page's D and E: a panel in sections, each under a label, with a problem as one row and a list as compact rows with no lines between them, so space rather than lines sets one section apart from the next.

An app chooses its look once, at launch, before anything draws, with `Look.app`:

```swift
Look.app = .plain(accent: Accent(light: 0x2f5fa7, dark: 0x8fb0e6))   // the default, here with Beeline's blue
Look.app = .plain(background: Background(paper: LightDark(light: 0xf7f8fa, dark: 0x1b1d21),
                                         highlight: LightDark(light: 0xe1e5ec, dark: 0x2f3540)))   // an app's own paper
Look.app = .console                                                     // an agent tool's
```

Every panel, side page and snapshot the app draws reads it as it draws. An app on the console look sets it everywhere a screen can be drawn before launch reaches it: at the top of `main.swift`, before any argument handling, so a `--snapshot` command that draws without launching draws in the console look too, and in the set-up of every test or test program that draws a snapshot. An app that took the theme before it had two looks drew in the console look without asking; after upgrading, it draws plain until it sets `.console`.

| Piece | What it draws |
| --- | --- |
| `MenuBarPanel(width:sideWidth:state:content:)` | The panel under the icon, `width` points wide, and a row's side page `sideWidth`, the list's width unless given, as Beeline's 380 point page beside its 480 point list: Escape closes it (after its `onEscape`, which a page uses to go back to its list), as does a click anywhere outside it; up and down move through the rows and Return acts; ⌘ with a footer item's or a compact row's key runs it, a row's in an open side page too, until the page closes. It takes the keys without making the app active, so the app in front stays in front, and opens on the Space in front, over a full-screen app too. `attach(to:)` hooks it to a status item: on macOS 27 and later through the item's expanded interface session, as Apple's header asks, and before that, or when the app is built with an older SDK, through the icon's button. It keeps 10 points of room at its top and bottom, so a first or last row never sits against an edge; a header draws out into that room, on the top edge, and a footer only by the paper under its items, so a lit footer item ends 10 points above the bottom edge, as a lit first row starts 10 below the top; the sides keep only the lines' own inset. It fits its content, and scrolls only when the screen is too short, keeping a line the keys choose in sight, and opens again at the top. A row's side page opens in a second panel beside it, its first line level with the row, on the right or, at the screen's edge, on the left, when the pointer holds on the row, on a click, or on Return or Right, which also select the page's first line; the list never moves, and its row stays lit. Up and down then move within the page, Left or Escape close it and go back to the row, resting on another row swaps it, and a click outside both panels closes everything. The side panel never takes the keys, so the app in front stays in front. `onOpen` runs as a closed panel opens, before it is sized and shown, so what it changes draws in the first frame: the place to read what SwiftUI cannot observe, and to hold a list still while the panel is open. |
| `Header(_:status:note:back:)` | The 40 point top line, always the panel's first, on its top edge: a back mark when `back` is given (then the whole line goes back), the title in bold on one line, 15 points in the plain look and 13 in the console look, cut in the middle when it is too long so a path keeps its start and its end, its status in words, and a note on the right in muted, such as how old the status is, which the title gives way to. |
| `Row(_:status:age:id:action:)` | The 44 point row: the name in a 92 point column, its status in words, cut short with an ellipsis, its age, and `›` on the right, as a menu's submenu arrow says a click opens something: in the plain look on the selected row only, its column kept so nothing moves, and in the console look on every such row, brightening when selected. A click anywhere on it acts. `Row(_:trailing:opens:id:action:)` is the same row without a name: its words run across it, such as a link, with a trailing text in secondary on the right, such as the account it opens in; `opens: false` leaves the `›` off a row whose click acts in place rather than opening a page. Either row takes a `page:` in place of its action, `Row(_:status:age:id:page:)` and `Row(_:trailing:id:page:)`, passed by its label: its side page, which opens beside the list as a menu's submenu does. |
| `SubLine(_:)` | A line of detail under a header, in secondary. |
| `ProblemBlock(_:hint:copy:)` | A problem on a page: its title in red, what to do in secondary, and the exact command or line in a `CodeBox`. |
| `CodeBox(_:id:)` | The thing to copy, wrapped to show all of it, with "copy" in blue that turns to "copied" in green once it is on the pasteboard. A click anywhere on the box copies. |
| `ItemGroup(_:age:items:)`, `ItemLine(_:copy:id:)` | G's group: a 36 point heading with the age, and a 26 point line for each problem in red, with "copy" on the right, or "by hand" in muted when there is nothing to copy. |
| `GroupLine(_:status:age:)` | A group with nothing under it, such as a Mac that is fine. |
| `Footer(_:trailing:lineAbove:)`, `FooterItem(_:key:action:)` | The 36 point last line, always the panel's last, with 6 of the panel's bottom room under it, so a lit item ends 10 points above the bottom edge, as a lit first row starts 10 below the top: its actions with their ⌘ keys, the last ones (Quit) on the right. The arrow keys reach them after the lines above, as a menu's last items. `lineAbove: true` draws the 1 point line along its top, for a footer under compact rows, which have no line of their own. A menu bar app's are Settings… (⌘,), Check for Updates…, About and Quit (⌘Q), as practices' desktop app rule lists. |
| `PanelSectionLabel(_:first:)` | A section's label: 12 points at semibold in secondary, at the panel's sides, 24 below what is above it and 8 above what it labels; the panel's `first`, under the header, sits 14 below it, and with no header 24 below the panel's edge, its 10 of room and the 14. In a row's side page in the plain look, a line across the page sits 8 below the group above, inside those 24, since a side page's groups are short and run together on room alone; never above the page's first label. The arrow keys pass over it. |
| `ProblemRow(_:tone:detail:fix:id:action:)` | A problem as one row, which a click anywhere on it acts on: its title in a tone, red unless `tone` is given, the `fix` on the right of the title's line in the accent at semibold ("Set it up…"), and `detail` under it in secondary. Selected, it fills as a compact row does. |
| `CompactRow(_:icon:count:time:trailing:dot:key:opens:id:action:)` | The 30 point row with no line below it, as a Mac menu's recent items: its words cut short with an ellipsis and a `count` after them in muted ("×2"), a `time` in a 62 point column, right-aligned, and a `trailing` word in secondary, in a 56 point column when there is a time, so a list's times and profiles line up, and as wide as it is otherwise ("In effect"); then `›` unless `opens: false`. Its words take a tone, `CompactRow(Words("Copy the whole link", .info), …)`, for an action. As a Mac menu's items, it may take an `icon` on the left, a `RowIcon`, in a 32 point column 8 before the words and centered on the row; a `dot` in a tone after the trailing word, `dot: .error` for a row that needs the person; and a ⌘ `key` after that, drawn "⌘O" in muted, which runs the row's action while the panel is open, as a footer item's does. The arrow stays last, so arrows line up down a list, and a row without them keeps no room for them. Fleet's machines: `CompactRow(Words(machine.name, machine.online ? .text : .muted), icon: RowIcon(Image(systemName: "laptopcomputer"), tone: machine.online ? .text : .muted), trailing: machine.online ? "" : "offline", dot: machine.needsYou ? .error : nil, opens: false, id: machine.id) { open(machine) }`, and its own actions stacked under them, `CompactRow("Settings…", key: ",", opens: false, id: "settings") { openSettings() }`. Selected, its fill sits 6 points in from the panel's sides with 3 point corners, and a click anywhere on its width acts. `CompactRow(_:icon:count:time:trailing:dot:id:page:)` takes a side page, as `Row`'s does, and no key, since what it does is open the page. |
| `RowIcon(_:tone:)`, `RowDot(_:)` | A row's icon and dot, which a compact row draws and a row of an app's own, as a window's side column, places as it likes. `RowIcon` takes any image, an Apple symbol (`Image(systemName: "macmini")`), one from the app's assets or one it drew, fitted to 28 points wide and 18 tall; a one-color image, as a symbol or a template image is, draws in its tone, and a full-color one keeps its colors. A symbol draws hierarchically, as the laptop's screen filled faintly in its tone, whatever the symbol's own default, and a symbol name the Mac lacks draws nothing. Apple's terms let an app on its platforms draw its symbols, and say `macmini` and `macstudio` may stand only for those products. `RowDot` is an 8 point circle in its tone, red unless given, with 3 points of room each side. |
| `CompactList(closing:rows:)` | Compact rows as one list, with 4 points below the last. `closing: true` is a page's last actions ("Change it in Settings…"): a line across the panel 8 below what is above, 4 to the rows and 10 below them, the panel's edge room, before the footer. |
| `Words`, `Tone` | Status in colored words: `Words("has never reported", .error).then("+1", .muted)`. |
| `Look`, `Accent`, `Background`, `LightDark` | The app's look, `Look.app`: `.plain(accent:background:)`, the default, with the app's accent as a light and a dark sRGB value, Beeline's blue (`Look.defaultAccent`) unless given, and its `Background`, a paper and a highlight set together, the kit's unless given; or `.console`. Setting a plain look whose colors leave a text tone under 4.5 to 1 stops the app with a message naming each (`Look.unreadable`), as the tokens file refuses them. |
| `Palette`, `Metrics`, `Typeface` | The tokens: the twelve colors metamax's web client and the console tools share, and `hover`, the selected line's fill, each with its console dark value, its `light` one and its `plain(accent:background:)` pair, the lines mixed from the paper toward the text as the tokens file mixes them, `hex(for:in:)` giving the one a look and appearance draw; the heights and sizes, with `Metrics.inset` the look's sides; and the faces: the system font in plain, its monospaced face for a command in a `CodeBox`, and in console the bundled JetBrains Mono 2.304 (Regular, SemiBold and Bold, under the SIL Open Font License in `Fonts/OFL.txt`). |
| `snapshot(width:scale:appearance:look:state:edgeRoom:content:)` | Any screen drawn to a PNG with nothing on the screen, through the same hosting view the panel uses, for an app's headless checks. With `state.openSide(_:)` called on a row's id, it draws that row's side page beside the panel, as the side panel shows it. It draws in the dark appearance unless `appearance` is `NSAppearance(named: .aqua)`, never in the machine's own setting, so a render is the same at any hour, and in `Look.app` unless `look` is given, which it sets for the draw and puts back after. In the console look it throws when the bundled font is not loaded, rather than draw in another. A `PanelState` given to it shows a row as selected or a box as copied. `edgeRoom: false` leaves out the room the panel keeps at its top and bottom, to measure a piece alone or draw a side page's content as a page of its own. |

Each line the arrow keys stop on has an id, unique in its panel and its side pages together: a row's is its name (a row without one is given its `id:`, as a compact row always is), a problem row's its title, an item line's its group, text and command, a code box's its block's title and text, a footer item's its label, and `id:` sets one where those could repeat.

Each look has a dark appearance and a light one, and the panel draws in the app's appearance: the Mac's Light or Dark setting unless the app pins one, switching while it is open when the setting changes. In the plain look, every word in a tone but muted reads at 4.5 to 1 or better on the panel and a selected line, in light and in dark; the info tone, "copy" among it, is the app's accent, and an app's own accent, paper and highlight are held to the same: setting a look in which any of them fails stops the app, naming each. The default blue reads 4.66 to 1 on the kit's highlight. In the console look's light, every word in a tone but muted reads at 4.5 to 1 or better on the panel, a code box and a selected line; muted, the faint ages, counts, notes and ⌘ keys, is as faint as it is in dark, on purpose. An app that wants the dark appearance always pins it, as any Mac app does: `NSApp.appearance = NSAppearance(named: .darkAqua)`.

Hover follows the pointer as a menu's highlight does, once the pointer has moved: after the panel opens or a key is pressed, the pointer's next position is where it rests, and once it has travelled 16 points from there, a line lights as the pointer enters it and goes dark as it leaves. A still pointer, a bump under 16 points, and a list scrolled by the keys under a still pointer light nothing, so the keys' choice stands. A row's side page waits for the pointer to hold on the row within 6 points for 100ms, so crossing other rows on the way into an open page leaves it open. The selected line, whether the keys or the pointer chose it, fills in `hover`. A click always acts at once. `PointerIntent` holds the rule, the same one as the web's `HoverIntent`, whose numbers it is held to.

An app takes it in in three steps. First the kit, at a release tag:

```sh
bun add github:worktron/app-kit#v0.123.4
```

Then the build. An Xcode project or a Swift package adds `node_modules/app-kit/swift/menu-bar` as a local package (in Xcode, Add Package Dependencies, then Add Local; in a Package.swift, `.package(path: "node_modules/app-kit/swift/menu-bar")`) and depends on its `MenuBarTheme` product, whose fonts come with it. A bare `swiftc` build compiles the theme into a module of its own first, so its names never meet the app's (Fleet has a `Row` of its own), and copies the fonts into the app's resources:

```sh
kit=node_modules/app-kit/swift/menu-bar
swiftc -parse-as-library -emit-library -static -emit-module -module-name MenuBarTheme \
  -emit-module-path build/MenuBarTheme.swiftmodule -o build/libMenuBarTheme.a "$kit"/Sources/MenuBarTheme/*.swift
swiftc -I build -L build -lMenuBarTheme Sources/*.swift -o My.app/Contents/MacOS/My
cp -R "$kit/Sources/MenuBarTheme/Fonts" My.app/Contents/Resources/
```

A build that decides whether to rebuild from a hash of its sources, as Fleet's does, puts the kit's version in that hash too. Last, the app's Info.plist sets `LSUIElement` to true, so the app has no Dock icon. The theme runs on macOS 14 and later. It builds with the macOS 26 SDKs too, which have no status item session: the session is compiled only when AppKit is the macOS 27 SDK's (`canImport(AppKit, _version: 2700)`), and the gates build it against the newest macOS 26 SDK the Command Line Tools keep.

```swift
import AppKit
import MenuBarTheme
import SwiftUI

struct Menu: View {
    let model: Fleet   // the app's own @Observable model
    var body: some View {
        if let mac = model.page {
            Header(mac.name, status: Words("\(mac.problems.count) problems", .error), note: mac.age) { model.page = nil }
            ForEach(mac.problems) { ProblemBlock($0.title, hint: $0.hint, copy: $0.copy) }
        } else {
            Header("fleet", status: model.summary, note: model.readAt)
            ForEach(model.macs) { mac in Row(mac.name, status: mac.worst, age: mac.age) { model.page = mac } }
        }
        Footer([FooterItem("settings", key: ",") { openSettings() }, FooterItem("about") { openAbout() }],
               trailing: [FooterItem("quit", key: "q") { NSApp.terminate(nil) }])
    }
}

if !Typeface.register() { log("menu bar font: \(Typeface.problem ?? "unknown")") }
let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
item.button?.image = NSImage(named: "MenuBarIcon")
let panel = MenuBarPanel(width: 400) { Menu(model: model) }
panel.onOpen = { model.reload() }   // what the app reads from disk, drawn in the first frame
panel.onEscape = {
    guard model.page != nil else { return false }
    model.page = nil
    return true
}
panel.attach(to: item)
```

A panel in sections, as the Beeline Menu Studies page's D draws Beeline's: a label over each section, the problem as one row, and the links as compact rows, each with the side page E draws, whose own sections are labels over compact rows ending in a closing list. The footer draws the line above it, since compact rows have none.

```swift
Header("Beeline")
if let problem = model.problem {
    PanelSectionLabel("Needs you", first: true)
    ProblemRow(problem.title, detail: problem.detail, fix: "Set it up…") { openSettings() }
}
PanelSectionLabel("Opened recently", first: model.problem == nil)
CompactList {
    ForEach(model.links) { link in
        CompactRow(Words(link.address), count: link.count, time: link.time, trailing: link.profile, id: link.id, page: {
            PanelSectionLabel("Open once in")
            CompactList { ForEach(link.others) { profile in CompactRow(Words(profile.name), opens: false, id: ["once", profile.id]) { link.open(in: profile) } } }
            CompactList(closing: true) { CompactRow(Words("Change it in Settings…", .info), opens: false, id: "settings") { openSettings() } }
        })
    }
}
Footer([FooterItem("Settings…", key: ",") { openSettings() }, FooterItem("About") { openAbout() }],
       trailing: [FooterItem("Quit", key: "q") { NSApp.terminate(nil) }], lineAbove: true)
```

`swift/menu-bar/e2e/compare-mockups.ts` checks the theme against two Studies pages: a headless Chromium draws the five screens of `e2e/mockups.html`, the Fleet Menu Studies page's, and the two of `e2e/beeline-mockups.html`, the Beeline Menu Studies page's D and E (each the page's own CSS and markup, with stand-in names, since this repository is public), the theme draws the same screens in the look their mockups are in, console for Fleet's and plain light for Beeline's, and each is held to the mockup's size, backgrounds, lines and the place and color of every run of text, within 2 points. It writes the pairs side by side to `test-results/menu-bar/console/side-by-side` and `test-results/menu-bar/plain/side-by-side`. It is run by hand after a change to the look, not by the gates, since it holds one text engine's letters to another's. The gates run the theme's Swift tests (`swift test` in `swift/menu-bar`) and build it the bare `swiftc` way (`e2e/swiftc-build.sh`), against the current SDK and again against the newest macOS 26 SDK the Command Line Tools keep, at the theme's macOS 14 floor, as a Mac not yet on macOS 27 builds it. That second build uses the current Swift compiler with the older SDK, so it catches an API only the new SDK declares, not a language feature only the new compiler has. What no test reaches is a real click on a real menu bar icon: the session's start and end call the same open and close the tests drive.

### Windows in the plain look

The same package draws a Mac window in the plain look, as the Plain Look Studies page's option C draws Beeline's setup window and Settings: a page on the paper with no boxes or grouped forms, sections under a label in secondary, rows between hairlines, status in colored words, actions as words in the accent, and the kit's own controls instead of macOS's. They read `Look.app` for their colors, as the panel does, and `PlainMetrics` for their sizes: 24 point sides, 24 between sections, 8 from a label to what it labels, rows of 48 at least.

```swift
WindowPage {
    SectionLabel("Starting", first: true)
    Lines {
        WindowRow("Open Beeline when you log in", detail: "Starts at login. Turn off to start it yourself.") {
            Switch("Open Beeline when you log in", isOn: $settings.opensAtLogin)
        }
        WindowRow("Open them in") { TextMenu(selection: $settings.profile, options: profiles.map { (value: $0.id, name: $0.name) }) }
        WindowRow("Test a link") { HairlineField("A link", text: $link) } trailing: { ActionWord("Test") { test(link) } }
    }
    SectionLabel("Chrome profiles")
    Lines {
        ForEach(profiles) { profile in
            WindowRow(profile.name, detail: profile.email, strong: true, open: { model.show(profile) }) { StatusWord("Connected", .ok) }
        }
    }
    FootNote("Each profile lists the sites Beeline saw it signed in to.")
    BuildLine("Beeline \(version), \(commit)")
}
```

| Piece | What it draws |
| --- | --- |
| `WindowPage(content:)` | The window's content on the paper, 24 points in from each side, 20 above and 24 below. |
| `PageTitle(_:subtitle:)` | A page's title at 17 in semibold, and what the page is for under it in secondary. |
| `SectionLabel(_:first:tone:)` | A section's label, 12 at semibold in secondary, the panel's `PanelSectionLabel` text, 24 below what is above it and 8 above what it labels; the page's `first` sits 4 from the top. A label that says something is wrong takes a `tone`, as `SectionLabel("Issues 2", tone: .error)` while any is open. |
| `Lines(content:)`, `WindowRow(_:detail:strong:tone:detailTone:lit:open:below:trailing:)` | Rows between hairlines: the name (in semibold when `strong`, for a thing's name rather than a setting's, in a `tone` for a problem's, red for that), a detail in secondary unless `detailTone` says otherwise, what goes under them (a field), and on the right a status word, an action, a switch, a menu or a `WindowButton`. A row given `open`, as an issue whose page it opens, takes the click anywhere on it and lights in the highlight under a pointer that has travelled, or while `lit`, out to the page's edges, 24 points past its words on each side, from the Fleet Window Studies page's U with Y; a button in it keeps its own click and, while the pointer lights it, darkens the row, and VoiceOver reads it as a button named by its name and detail. |
| `.opens(_:lit:_:)` | The same click and light for a row of an app's own layout, as one with a red edge or step lines under it: `.opens("8 minor issues") { model.show(minor) }`. A click anywhere on the view calls the action, and the view fills in the highlight, edge to edge of itself, so its own padding is the room round its words. VoiceOver reads it as a button named by the label, its own buttons inside it, and presses it with its default action. |
| `StatusWord(_:_:)` | A status in a colored word, in a `Tone`. |
| `ActionWord(_:main:removes:action:)` | An action as a word in the accent, `main` in semibold for the page's main one, `removes` in the error color, which means removal and failure only. |
| `ActionBar(leading:trailing:)`, `FootNote(_:)`, `BuildLine(_:)` | The page's foot: what is said there and its main action; a line of explanation in secondary; and the build, as About shows it. |
| `Switch(_:isOn:)`, `SwitchStyle`, `.lookSwitch` | The switch, 28 by 16: a muted outline and knob when off, the accent with a paper knob when on. A `ToggleStyle`, so any `Toggle` can take it; the label is what VoiceOver reads, since the row says what it sets. With the Mac's Keyboard navigation on, Tab reaches it, with macOS's focus ring round it, and Space flips it. |
| `TextMenu(selection:options:)` | A choice among a few that reads as text: the chosen name and a chevron over a hairline, opening a menu on a click. SwiftUI takes no custom picker style, so it is a view of its own. |
| `HairlineField(_:text:)` | A text field in a hairline box with 4 point corners, its text at 12. SwiftUI takes no custom text field style, so it is a view of its own. |
| `windowSnapshot(width:scale:appearance:look:content:)` | A window's page drawn to a PNG with nothing on the screen, as tall as it lays out, in the appearance and look given, as `snapshot` does for the panel. |

`menu-bar-snapshots render` draws the Studies page's three window screens after the panel's (`window-setup`, `window-profiles`, `window-general`), a window with a side column (`window-side-column`), and rows that open, one of them lit (`window-rows-open`). `test/look-swift.test.ts` reads `Tokens.swift` and `Look.swift` and holds every color and size to the tokens file, `look/index.ts`, so the Swift side cannot drift from the web's and the extension's.

#### One window with a side column

An app whose things each have a page, as Fleet's Macs and Buddy System's buddies do, shows them in one window: its things down a side column, the chosen one's page beside it, from the Fleet Window Studies page's A and the Buddy System Window Studies page's D.

```swift
let window = AppWindow(size: CGSize(width: 880, height: 640), minimum: CGSize(width: 720, height: 480), name: "MyApp.main",
                       title: "My App", arrows: { model.moveSelection($0) }) {
    SideColumn {
        SideRow("Everything", selected: model.chosen == nil) { model.chosen = nil }
        SideDivider()
        ForEach(model.things) { thing in
            SideRow(thing.name, under: thing.summary, icon: RowIcon(Image(systemName: thing.symbol)), dot: thing.needsYou ? .error : nil,
                    dimmed: thing.away, selected: model.chosen == thing.id) { model.chosen = thing.id }
        }
    } page: {
        ScrollView { ThingPage(thing: model.chosenThing).padding(.top, 18) }
    }
}
log.note("window", "opened \(window.opening)")
```

| Piece | What it does |
| --- | --- |
| `AppWindow(size:minimum:maximum:name:title:arrows:content:)` | The window, titled, closable and resizable, its title bar see-through and the window draggable by its empty background. It opens at `size`, centered, the first time, and after that where and as large as the person left it, saved by macOS under `name`, while that place is at least `minimum` and wholly on one display, the Dock's strip included; anything else, as a place on a display that has gone, opens at `size` again, but for a place larger than every display, which macOS itself shrinks onto one as it restores it. It never measures its content: a page longer than the window scrolls. `opening` says which, for the app's log: "at 880×640 (saved place)", "(default, nothing saved)", "(default, the saved place did not fit a display)", or "(default, another window has this name)" when a window still open holds the name. `arrows` hears -1 and +1 for the up and down keys while no control has the keyboard (a text field, a slider or a list keeps its own), whether or not the Mac's Keyboard navigation is on, so the app moves its column's selection as a Mac sidebar does. It puts a `PanelState` in its content's environment, for `CodeBox` and the other pieces that copy, whose lines light by the rule of `\.pointerTravelled`; closing the window ends "copied", so it opens again saying "copy". |
| `SideColumn(rows:page:)`, `SideDivider()` | The column, 240 wide on the raised surface with a hairline on its right and 38 points at its top for the window's own buttons, and the page beside it in the rest of the width; both are as tall as the taller, so a page in a `ScrollView` fills the window. The divider is the line under its first row. |
| `SideRow(_:under:icon:dot:dimmed:selected:action:)` | A thing in the column: its `RowIcon` in a 28 point column, its name in semibold and a line under it in secondary, a `RowDot` on the right when it needs the person, the selected one filled in the highlight, and a `dimmed` one, as a thing that is away, a step quieter. A `Button`, so VoiceOver reads it, with "needs you" for the dot, and says which is selected. |
| `WindowButton(_:filled:enabled:action:)` | A row's button, 28 tall: `filled` in the text color for the one step the window waits on, outlined otherwise, and outlined in muted when not `enabled`. Under a pointer that has travelled, an outlined one fills in the highlight and a filled one fades to three quarters of its color, and a row that opens goes dark while its button is lit, so only the button shows lit. A `Button`, which VoiceOver reaches, and Tab once the Mac's Keyboard navigation is on, as every Mac button. |
| `\.pointerTravelled` | Whether the pointer has travelled 16 points since it last rested, in an `AppWindow`: the side rows and buttons light under the pointer only then, every key press darkens them, and the window leaving the front starts it again, the rule the panel keeps. An app's own row that lights on hover reads it with `@Environment(\.pointerTravelled)`. |

`menu-bar-snapshots window-check` makes the window for real, never shown, with nothing saved, a saved place that fits, one equal to the default, one larger than every display, and a second window under a name in use, and exits 1 unless each opens as it should; a theme test runs it. A named window's place is saved in the running program's own preferences, which a scratch home folder (`CFFIXED_USER_HOME`) does not move, so the check runs only as its own program, under a window name of its own run, and removes that name's place after each case. VoiceOver's reading of the side rows and buttons needs a window on the screen, so no test reads it: the tests hold that they are buttons and what each says.

### Mac app

What every Swift Mac app writes for itself, as practices' desktop app rule lists it: its log, launch at login, the Dock icon while a window is open, the native messaging host when the app is its own, the build it runs for About, work on a clock that catches up after the Mac wakes, and running another program with a time limit. It is one Swift package, `swift/mac-app`, with one module, `MacApp`, and no part of it depends on the menu bar theme. Each piece takes the app's names (its folder, its host, its extensions, its Info.plist key) as inputs, and what it touches on the Mac (the login item, the Dock, Chrome's folder, macOS's notification centers) has a default the app uses and a stand-in its tests pass.

| Piece | What it does |
| --- | --- |
| `AppLog(file:limit:)` | The app's log: `note("step", "detail", …)` writes the time in UTC to the millisecond, then its fields, tab-separated, tabs and line breaks in a field turned into spaces. Past `limit` (1 MiB) the file is cut to its newest half at a line start and renamed into place. The app and its native host may write the same file: each line goes in under a lock, and a writer whose file another trimmed away while it waited opens it again, so no line is lost. `tail(n)` gives the newest lines, for an app's `log` command. `AppLog.link(_:keepPath:)` writes a link without its query, fragment or credentials, and without its path for one that carries a token. `AppLog.applicationSupport("My App")` is the folder in Application Support. |
| `LaunchAtLogin(item:log:)`, `LaunchAtLoginToggle(_:launch:)` | Opening at login, through macOS's own login item (`SMAppService.mainApp`), which System Settings lists and lets the person turn off: `isEnabled` reads it from macOS each time, and `set(_:)` answers what macOS has afterwards, so a refusal leaves the switch where macOS left it, with the reason in the log. `startIfAsked()` turns it on when the app was started with `--start-at-login` and prints `start at login: <status>`, the line an installer waits for. The toggle is the switch for Settings. An app whose launch agent restarts it after an update, as Fleet's does, keeps its agent instead. |
| `DockIcon.follow()`, `AppWindows.show(log:open:)`, `AppWindows.openSettingsScene(log:)` | No Dock icon, except while one of the app's windows is open: `follow` sets the app regular each time a window becomes key and accessory when the last one closes, whatever made the window, and panels never count. `show` brings a window to the front from the menu bar: it gives the app its icon, asks macOS to bring it forward, runs the app's opener, and on the next turn of the run loop brings the window forward and asks again, because since macOS 14 activating is only a request; it logs when the app still was not in front. `openSettingsScene` opens SwiftUI's Settings scene through the app menu's Settings… item (⌘,), since SwiftUI's `openSettings` does nothing from a menu bar panel, and logs when the item is missing. |
| `NativeHost(name:description:extensionIDs:)` | The app as Chrome's native messaging host for its extensions: `install(executable:in:)` writes the manifest into `NativeHost.chromeHostsFolder()`, renamed into place and only when it changed, naming the running executable; `NativeHost.claims(executable:installed:testFolder:)` says whether this build should, so a Debug build never takes Chrome's host from the installed copy in Applications; `allows(origin:)` checks the extension Chrome started the host for (its first argument); `frame` and `readMessage` are Chrome's framing; `NativeHost.extensionID(key:)` is an extension's ID from the `key` in its manifest. A command line tool's host is the extension kit's, `app-kit/extension/host`. |
| `AppBuild(commitKey:)` | The running build: its version, and the commit the installer stamped into Info.plist under the app's key, or "development build" for one nothing stamped. `description` is "1.2.0, 683f92e"; `showAbout()` is the standard About panel with both. |
| `Refresh(every:afterWake:work:)` | Work on a clock, such as a poll: it runs every `every` seconds and `afterWake` seconds after each wake, on NSWorkspace's notification center, the only one macOS posts the wake on. It does not run at once. Keep it for as long as the app runs; `stop()` ends it. |
| `Program.run(_:arguments:directory:environment:limit:)` | Another program run to its end, at most `limit` seconds, off the main thread, synchronously or with `await`: it gives back the exit code or signal, the output and error output, and whether the limit stopped it. The program runs in a process group of its own, which the limit stops whole (SIGTERM, then SIGKILL a second later for whatever is left), so a script's children end with it before the app is answered; a program it started in a group of its own, as a background service, is left running, and the app is answered all the same, with what was read so far; it inherits nothing of the app's but input from /dev/null and its two outputs, which are read at once. An app started from Finder has launchd's short PATH: `Program.searchPath(adding: Program.toolFolders())` puts bun's and Homebrew's folders in front. |

An app takes it in as it takes the theme: the kit at a release tag, then `node_modules/app-kit/swift/mac-app` as a local package (in Xcode, Add Package Dependencies, then Add Local; in a Package.swift, `.package(path: "node_modules/app-kit/swift/mac-app")`) with a dependency on its `MacApp` product, or, in a bare `swiftc` build, a module of its own, so its names never meet the app's:

```sh
kit=node_modules/app-kit/swift/mac-app
swiftc -parse-as-library -emit-library -static -emit-module -module-name MacApp \
  -emit-module-path build/MacApp.swiftmodule -o build/libMacApp.a "$kit"/Sources/MacApp/*.swift
swiftc -I build -L build -lMacApp Sources/*.swift -o My.app/Contents/MacOS/My
```

The installer stamps the commit as the build's Info.plist key (`<key>MyCommit</key><string>$(MY_COMMIT)</string>`, with `MY_COMMIT="$(git rev-parse --short HEAD)"`, and " with uncommitted changes" after it when `git diff --quiet HEAD` fails), and names the log's file in the app's AGENTS.md. A menu bar app's delegate then reads:

```swift
import AppKit
import MacApp

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    let log = AppLog(file: AppLog.applicationSupport("My App").appendingPathComponent("events.log"))
    let build = AppBuild(commitKey: "MyCommit")
    let model = Model()   // the app's own
    var dock: DockIcon.Following?
    var refresh: Refresh?

    func applicationDidFinishLaunching(_ notification: Notification) {
        let launch = LaunchAtLogin(log: log)
        launch.startIfAsked()
        log.note("started", build.description, "launch at login \(launch.statusWords)")
        dock = DockIcon.follow()
        model.read()
        refresh = Refresh(every: 300, afterWake: 5) { [weak self] in self?.model.read() }
    }

    /// Opening the app again (Spotlight, Finder, the Dock) opens Settings: the menu bar icon is the only other way in.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        log.note("reopen", "opened Settings")
        AppWindows.openSettingsScene(log: log)
        return false
    }
}
```

and a status read in the model is `let outcome = try await Program.run(bun, arguments: ["bin/status.ts", "--json"], directory: checkout, limit: 30)`, with `outcome.timedOut` written to the log when the limit stopped it.

The gates run the package's Swift tests (`swift test` in `swift/mac-app`) and its bare `swiftc` build (`e2e/swiftc-build.sh`), in Swift 5 mode and against the newest macOS 26 SDK at the macOS 14 floor, at no warnings. Every test writes only to its own folder in `/tmp/app-kit-tests/<pid>`, and `StaysOffTheMachineTests` fails a test file that reaches the Mac's own login item, Dock, app in front, Chrome folder or notification centers. What no test reaches is macOS itself: a real login item, a real window coming forward, and Chrome starting the host, which each app checks once it takes the package in.

### Updates for a Swift app

A Swift Mac app on the kit updates itself from a signed feed of its own, with Sparkle, the updater most Mac apps outside the App Store use, at the one version the kit pins (2.10.1). Two halves: `swift/updates`, a Swift package with one module, `AppUpdates`, that the app runs, and `app-kit mac release`, which builds, signs and publishes each release. The app checks quietly at launch and each time it comes forward, at most hourly; a newer build is downloaded without a word and offered as "Update to <version>", which installs it and restarts the app into it, and Sparkle also puts it in place when the app next quits. Check for Updates… shows its answer in the menu item itself, in the same words as the Tauri apps' item ("Checking for Updates…", "<App> <version> Is Up to Date", "Could Not Check for Updates, Try Again"), and a version it finds is on offer at once and downloaded the same way, so it too goes in when the app quits if nobody chooses it. Where installing needs a password, as for a person who may not write to Applications, a version goes in only when chosen, and canceling the prompt leaves "Could Not Update to <version>, Try Again". An app that refuses to quit for its update keeps it on offer, and choosing it asks the app to quit again; an offer that can no longer install goes back to Check for Updates…. Only a build the release made asks the feed, so a build from a checkout never replaces itself with a release.

Where the releases live is chosen per app, in its `package.json`:

- A public GitHub repository of the app's own, which holds only built apps, for an app anyone may download. Each release is a GitHub release, `v<version>`, marked the latest, holding the archive and the feed, and installed copies read `https://github.com/<owner>/<repository>/releases/latest/download/appcast.xml`.
- A folder the app's own deploy copies to its server, for an app whose server already serves it, such as a hub on the owner's private network. The release writes the archive and `appcast.xml` into the folder, the feed naming the archive by its file name, which Sparkle reads beside the feed, and keeps the newest three archives. The folder is outside the checkout or ignored by git, since the release refuses a checkout with changes. The server serves the folder's files at the address in `SUFeedURL`; that address ends in `/appcast.xml`, and it is https unless the app's Info.plist lets it read that host over http (App Transport Security: `NSAllowsLocalNetworking` for an IP address or a `.local` name, an `NSExceptionDomains` entry for another), which only the app's own private network should need.

```json
"app-kit": {
  "swift-release": {
    "build": "bash scripts/build.sh",
    "app": "build/My App.app",
    "identity": "Example Code Signing",
    "entitlements": "My App.entitlements",
    "publish": { "github": "<owner>/my-app-releases" }
  }
}
```

or `"publish": { "folder": "../my-app-site/public/mac" }`. `build` is the app's own build command, run by `/bin/sh` in the app's folder, and `app` the app it leaves; `entitlements` is optional, and an app sandboxed by it is refused, since Sparkle's updater needs helpers a sandboxed app must carry that the release takes out. `identity` is a code signing identity's name or SHA-1 fingerprint, as for a Tauri app (Releases and updates, above): the same one for every build, since macOS ties an app's permissions to its signature, and a Developer ID Application certificate for an app other people download, which the release then signs with the hardened runtime and a secure timestamp, notarizes and staples, through the same App Store Connect key the Tauri release uses.

Once per app:

1. For a GitHub target, the releases repository, public and not empty: `gh repo create <owner>/<app>-releases --public --add-readme`.
2. The key that signs its updates, from the app's folder: `bun run app-kit mac key`. It makes an Ed25519 key in this process, keeps it in 1Password's TestFlight vault as "<App> Sparkle update signing key" (the private key and the public key as two fields), handing it to 1Password on standard input, so it is in no program's arguments and no file, and prints the Info.plist lines. It never replaces an item that exists, since a new key would strand every installed copy.
3. In the app's Info.plist, the printed lines: `SUPublicEDKey`, and `SUFeedURL`, the GitHub address above or the folder's address on the app's server.
4. Sparkle in the build, at the kit's version. An app built by Swift's package manager or Xcode adds `node_modules/app-kit/swift/updates` as a local package with a dependency on its `AppUpdates` product, which brings Sparkle with it; Xcode embeds the framework, and a build by Swift's package manager alone copies it into the app with `app-kit mac sparkle`, below. A bare `swiftc` build compiles the module as it does the Mac app package, against the framework `app-kit mac sparkle` puts in the app (downloaded once into `~/Library/Caches/app-kit/sparkle/2.10.1` and checked against its SHA-256):

   ```sh
   kit=node_modules/app-kit/swift/updates
   bun run app-kit mac sparkle "My App.app/Contents/Frameworks"
   swiftc -parse-as-library -emit-library -static -emit-module -module-name AppUpdates -F "My App.app/Contents/Frameworks" \
     -emit-module-path build/AppUpdates.swiftmodule -o build/libAppUpdates.a "$kit"/Sources/AppUpdates/*.swift
   swiftc -I build -L build -lAppUpdates -F "My App.app/Contents/Frameworks" -framework Sparkle \
     -Xlinker -rpath -Xlinker @executable_path/../Frameworks -file-prefix-map "$PWD"=app \
     Sources/*.swift -o "My App.app/Contents/MacOS/My App"
   ```

   `-file-prefix-map` keeps this Mac's folder paths out of the program, which Swift otherwise writes in for `#file` and `fatalError`: the release searches an app bound for a public GitHub repository for them and refuses it (exit 4).
5. In the app, one `Updates` for as long as it runs:

   ```swift
   import AppUpdates

   let updates = Updates { log.note("updates", $0) }
   appMenu.addItem(updates.menuItem)          // an AppKit menu: the item keeps its own words
   // or a menu bar panel's footer item: its words updates.item.title, choosable while updates.item.isEnabled,
   // its action updates.choose(); and updates.cameForward() each time the panel opens, since a menu bar app is not
   // always made active when it is
   ```

   Every decision goes to the app's log. The app is started through LaunchServices, as Finder, the Dock, `open` and launch at login start it: Sparkle finds the running copy that way, and takes a copy started by running its program file for one that has quit, installing over it at once.

Each release, from the app's folder, at landed code:

```sh
bun run app-kit mac release                    # the next version
bun run app-kit mac release --first-release    # a folder target whose feed is not served yet
```

It refuses a Mac that is not Apple silicon, a checkout with changes, a HEAD not on `origin/main`, and a folder that differs from it, as the Tauri release does; settings it cannot use; an identity the keychain lacks; a sandboxed app; for GitHub, a repository that is not public, is empty, or gh may not write to; and a key whose public half is not the Info.plist's. It runs `bun install --frozen-lockfile`, so the build holds the kit version the lockfile names, and the build with `APP_COMMIT` set to the commit and `APP_KIT_MAC_RELEASE=1`, then refuses a built app whose `SUFeedURL` is not its target's, whose public key is not the key's, or that does not embed Sparkle at the kit's version. The version is one past the higher of the last release and the app's own (1.0 counts as 1.0.0, and a version that is not one to three numbers stops the release): the latest GitHub release, or for a folder the feed read at `SUFeedURL`, where installed copies read it, never the local folder; a folder feed that is not found stops the release unless `--first-release` says there is none yet. It stamps a copy with the version, marks it as the release's (`AppKitMacRelease`), allows Sparkle's quiet download and turns off Sparkle's own schedule, signs Sparkle's helpers and then the app, never with `--deep`, and for a Developer ID notarizes, staples and checks it with Gatekeeper. It signs the archive with the key read from 1Password into its own process, as the Tauri release reads its key (the service account's token, or `op` signed in; `--token-only` never asks), and publishes. Every line starts `[mac release]`; it exits 0 published, 3 when the app did not build, 4 when it holds this Mac's folder paths, and 1 for anything else. A Swift app releases by hand: the watcher that releases after each landing (above) takes Tauri apps only.

The gates run the package's Swift tests and its bare `swiftc` build at no warnings, and `swift/updates/e2e/install.ts`, which runs the whole path off the screen: a fixture app released twice by `app-kit mac release` to a folder served over HTTP on this Mac, signed with a throwaway certificate in a keychain of its own, and the first release, started as Finder starts it, finds the second through Sparkle, refuses to quit for it once and is offered it again, installs it, restarts into it, and its Check for Updates… says it is up to date; then another copy finds it by Check for Updates…, never chooses it, and has it once it quits. The fixture never draws or comes to the front, and the run deletes what it made, keychain included. What no check reaches is a Developer ID release, notarized, to a real GitHub repository, which each app proves with its first release.

### Checking and installing an Apple TV app

An Apple TV app written in SwiftUI, with its Xcode project generated by XcodeGen from a `project.yml` in its own folder (`brew install xcodegen`), runs its tests and installs itself on the TV through two commands, run from that folder. Both read the app from `project.yml`, as the TestFlight upload does: the project's `name`, the one target of type `application` (its scheme too), its bundle id, the built app's name, and its test targets, one of type `bundle.unit-test` and one of type `bundle.ui-testing` for the screen tests. When the folder has a `package.json` and `bun.lock`, both run `bun install --frozen-lockfile` there first, then `xcodegen generate`, so an app's own step before every generate (`options.preGenCommand`: drawing its icons, writing an ignored settings file) runs as it does for TestFlight. One check or install runs at a time in a folder: a second stops at once, naming the run that holds it.

`app-kit apple-tv check` runs every test, `apple-tv check unit` the unit tests alone, and `apple-tv check ScreenTests/testTheListOpens` one screen test, by its class and name. Each run makes a tvOS Simulator of its own, `<project name> check <process id>` (an Apple TV 4K at 1080p, on the newest tvOS runtime), sends its sound to BlackHole before it boots (A silent iPhone Simulator, above), and stops without booting it unless the kit can say it is silent; it boots it with no window and deletes it however the run ends, Ctrl-C included, and deletes the Simulators and folders of earlier runs whose process has ended, found by that name, so a run still going is never touched. What it leaves in the app's `build/`: `test.log`, xcodebuild's whole output, whose errors and each test's verdict it also prints; `app.log`, the app's own log on the Simulator from its first line, under `--log-subsystem` (the bundle id unless given); and `screenshots/`, which the screen tests write to, cleared of PNGs and `failed-*.txt` listings at the start of each run. It fails a built app whose asset catalog lacks App Icon, Top Shelf Image or Top Shelf Image Wide, or whose Info.plist names no icon, since tvOS then shows a blank tile.

- `--stand-in <file>`: a TypeScript file, from the app's folder, that serves what the screen tests read. It runs under Bun from the top folder of the checkout, with `RUN_DIR` set to a folder of the run's own, and prints `[stand-in] ready at http://127.0.0.1:<port>` on a port it chose; one that has not within 2 minutes is taken to hang, and fails the run. The screen tests read that address from the environment variable `TEST_RUNNER_STAND_IN`, and the screenshot folder from `TEST_RUNNER_SCREENSHOTS`. It is stopped after the tests, and a stand-in still running 5 seconds after it was asked to stop fails the run. Unit tests alone start none.
- `--setting NAME=value`, as often as needed: a build setting for the tests. The kit passes none of its own: an app whose tests run unsigned passes `--setting CODE_SIGNING_ALLOWED=NO`, while one that keeps a key in the Keychain leaves signing on.

`app-kit apple-tv install` builds the app's Release configuration signed for the team `project.yml` names (`--setting DEVELOPMENT_TEAM=<id>` when it names none), letting Xcode make the profile, installs it with `devicectl` on the Apple TV paired with this Mac (`apple-tv install "Den"` names one when several are), and prints the version and build the TV then lists, with the time it read them. The build number is the checkout's commit count, as TestFlight's is; `--commit-setting NAME` gives the build setting `NAME` the short commit, with `+changes` when the app's folder has changes not committed, and `--setting` passes more. Its whole output is in `build/install.log`. The app is not opened on the TV. A copy installed this way replaces the one TestFlight installed, and TestFlight stops updating it until it is installed from TestFlight again. The TV is paired once, on the TV under Settings > Remotes and Devices > Remote App and Devices and in Xcode's Devices and Simulators window; the kit never pairs or unpairs one, since an unpair from the Mac leaves the TV still listing the Mac, offering no code to pair again until the Mac is removed on the TV.

Two apps, as they would call it from their TV folders:

```sh
# Unsigned tests, a server address blanked, a log subsystem of its own, and the commit in the installed build:
app-kit apple-tv check --stand-in check/stand-in.ts --log-subsystem com.example.couch.tv --setting CODE_SIGNING_ALLOWED=NO --setting COUCH_SERVER=
app-kit apple-tv install --commit-setting COUCH_COMMIT
# Signed tests, one screen test, and a team the project leaves blank:
app-kit apple-tv check ScreenTests/testTheSlideshowWaits --stand-in check/stand-in.ts
app-kit apple-tv install --setting DEVELOPMENT_TEAM=TEAM000000
```

They need Xcode, XcodeGen and a tvOS Simulator (`xcodebuild -downloadPlatform tvOS`).

## command-line/: command-line tools

`app-kit/command-line`: what every command-line tool ships from its first version, as practices' command-line rules list it, so each tool answers the same way. The `app-kit` command itself is built on it.

```ts
import { join } from 'node:path';
import { readArguments, versionLine } from 'app-kit/command-line';
import packageJson from '../package.json';

const USAGE = `tool <command>

  sync [--json]     send the notes up; --json prints what changed, as JSON

Exit codes: 0 done; 1 the command failed; 2 wrong usage`;

const args = process.argv.slice(2);
const { values, positionals } = readArguments(args, {
  usage: USAGE,
  version: () => versionLine(packageJson, join(import.meta.dir, '..')),
  options: { json: { type: 'boolean' } },
  allowPositionals: true,
});
```

- **`versionLine(packageJson, folder)`** is `<name> <version> (<commit>)`, `folder` being the tool's own (where its `package.json` is). The commit is that checkout's own when the folder is the top of one; installed from GitHub into an app's `node_modules`, it is the commit the app's `bun.lock` pinned, never the app's own, which git would find by looking upward; with neither it says the commit is unknown.
- **Help and wrong usage.** `readArguments(args, { usage, version, options, allowPositionals })` answers no arguments, `help`, `-h` and `--help` (alone, or `-h` and `--help` after a subcommand) with the usage on stdout, and `--version` alone with the version line, both exiting 0; then reads the rest with `util.parseArgs` in its strict mode, so an unknown flag or a flag missing its value prints what was wrong and the usage on stderr and exits 2, never ignored. A tool that reads its own subcommands calls `answerHelpOrVersion(args, { usage, version })` first and `wrongUsage(usage, reason)` for anything it does not take. The usage lists the exit codes; each means one thing.
- **`useColor(stream, env)`**, `process.stdout` and `process.env` by default: true only when the output goes to a terminal and `NO_COLOR` is unset or empty. `FORCE_COLOR` is not looked at: agents' shells set it, and Bun's own `styleText` then colors output piped to a file.
- **`runByThread(env)`**, `process.env` by default: the variable that says an agent's thread runs the command, `METAMAX_JOB_ID` (metamax names its thread) or `AI_AGENT` (Claude Code and other agents set it), or undefined when a person does. A command whose purpose is a window for the owner, such as `app-kit extension dashboard sign-in`, refuses when one is set and prints the line for the owner to run in their own terminal.
- **`openInBrowser(url, { offSwitch })`** prints the full address, which a terminal makes clickable, and opens it only when a person runs the command: its output goes to a terminal and `runByThread` names no thread. Run by an agent's thread (no terminal in Claude Code, and `METAMAX_JOB_ID` or `AI_AGENT` set, which also covers an agent that gives its commands a terminal), from a script or through a pipe, it prints the address with the reason it stays closed, for the person to open, and opens nothing. It never opens when the environment variable `offSwitch` names (`DFRACT_NO_OPEN`) is set, or under `bun test`, which sets `NODE_ENV` to `test`. A tool's own tests pass `open`, a stand-in, and `stream`, standing in for `process.stdout`, so a mistake can never open a browser on the screen.
- **`warnIfWorktree(folder)`**, for an install command: a tool run from its checkout runs from the main one, which follows main, never a worktree, which goes away when its work lands. It prints the warning on stderr, naming the main checkout to install from, and returns it; `worktreeOf(folder)` gives both folders.
- **`opRead(reference)`** reads an `op://` reference with 1Password's `op read`, with nothing added, under a time limit of a minute that leaves room for Touch ID's prompt. A failure throws with the reference and `op`'s own last line, never the secret, and anything that is not a reference is refused without printing it, since it may be the secret pasted by mistake.
- **`runCommand(command, { cwd, env, input, timeoutMs, output })`** runs another program in a process group of its own, and gives back its exit code, the end of its output and errors together as they came (`out`), and each apart (`stdout`, `stderr`), so a tool that parses a program's output never reads a warning such as `du`'s "Permission denied" as part of it. `output(chunk, stream)` hears each piece as it comes, with `'stdout'` or `'stderr'`, for a tool that shows a long scan's progress line by line. Past `timeoutMs` the whole group is stopped, everything the program started included, which `Bun.spawn`'s own timeout does not do: it signals the program alone. A program that ignores the polite signal is forced to stop five seconds later, and when the program ends, whatever it left running in its group goes with it. `stopRunning(signal)` passes a signal on to every group still running, for a command stopped itself (`STOP_SIGNALS`), and a test stands in for every outside program by passing its own `Run`. The kit's TestFlight, `iphone run` and `icons render` commands run every outside program through it; the Swift Mac app package has the same for a Swift app.

### A signed-in Chrome

`app-kit/command-line/signed-in-chrome`: Google Chrome with a profile of its own, which the owner signs in to by hand once, driven through Playwright for pages only a signed-in Google account reaches. The Store dashboard (below, under extension/) and an app's demo videos use it.

- **`withProfile(folder, name, work)`** holds the profile's lock (`<folder>/profile.lock`) while `work` runs with the profile's path (`<folder>/profile`): a second run, or a Chrome left open on the profile, fails at once naming the process.
- **`signIn(profile, address, log)`** opens the profile's Chrome in front with no debugging or automation switch, so Google's sign-in sees an ordinary browser, and waits for the owner to quit it. It is the owner's to run: a command that calls it refuses when `runByThread()` names a thread.
- **`drive(profile, log, window?)`** starts the same profile with a debugging port on this Mac only and connects Playwright. With no `window` it is headless: no window and no Dock icon. Inside a sandbox where Chrome cannot start its own, as in metamax's threads, which set `PUPPETEER_DANGEROUS_NO_SANDBOX=true`, a headless run starts Chrome without it; a run with a window never does. With `window` (`left`, `top`, `width`, `height`, in points from the main display's top left) Chrome opens no window of its own and the run makes one there in the background, which leaves focus where it was; Chrome is told to keep drawing when covered. A run with a window shows Chrome's icon in the Dock while it lasts (a copy of Chrome marked a background app, which keeps Playwright's WebKit out of the Dock, does not start), so a command that opens one is one the owner approves first.
- **A Chrome `drive` started quits with its caller.** Beside it runs a small guard, `quitWithCaller(pid, profile)`, a shell holding a pipe from the caller in a process group of its own, started in the step right after Chrome with nothing waited on between (a caller killed in that instant is the one case it misses). When the caller goes without calling `close()` (killed outright, or stopped by a signal before it set up its own stop handling), the system closes that pipe, and the guard asks Chrome to quit, then kills it 5 seconds later if it has not. Before each signal it checks that the process number still holds this run's `--user-data-dir`. Without the guard such a Chrome runs on forever, and while it runs macOS sends every AppleScript message to "Google Chrome" to it instead of the owner's own. The guard holds nothing on the caller's event loop, and `close()` stops it. Its live test, `bun test ./command-line/e2e/signed-in-chrome-quits.e2e.ts`, kills a caller of a real headless Chrome while Chrome starts and after `drive` returns, and finds nothing of that profile left. It is run by hand, never in the gates, since its Chrome takes AppleScript's "Google Chrome" while it lasts; `test/signed-in-chrome-guard.test.ts` holds the guard against a stand-in program.

- **`signedInProfileFolder(address)`** is the folder of the profile signed in to the Google account `address`, `~/.local/state/app-kit/demo-chrome/<address>`, lower-cased, which `withProfile` takes.
- **`keepSignedIn(folder, domains)`** and **`staysSignedIn(folder)`** record and read the sites the profile in `folder` must stay signed in to (`<folder>/stays-signed-in`, one domain a line, none until one is recorded); `app-kit google demo-grant` records google.com before the owner signs the demo profile in. An entry covers its subdomains, accounts.google.com included, and clearing every site's cookies signs out of all of them, so a caller that clears a profile's cookies, such as a video run signing out of the app's own site first, refuses any clearing that reaches a listed site.

Playwright's own launch is not used: it adds `--use-mock-keychain`, which would make the profile the owner signed in to read as signed out.

### Window recording

`app-kit/command-line/window-recording`: one program's window recorded to an mp4 on a display nobody sees, for a video that must show a real browser window, address bar included. The Swift program in `swift/window-recording` makes the display (macOS's virtual display, which no public header declares; BetterDisplay, DeskPad and Chromium's tests use the same classes) past the far corner of the owner's displays, for its own life only, and records the window with ScreenCaptureKit's single-window filter.

```ts
import { drive } from 'app-kit/command-line/signed-in-chrome';
import { buildRecorder, openHiddenDisplay, watchWindows } from 'app-kit/command-line/window-recording';

const display = await openHiddenDisplay({ width: 1280, height: 800, out: 'take.mp4' }, await buildRecorder());
const watch = await watchWindows('Google Chrome', display.left, display.top); // before Chrome's window can exist
const chrome = await drive(profile, log, { left: display.left, top: display.top, width: 1280, height: 800 });
const startedAt = await display.record(chrome.pid); // the first frame's time, the video's clock zero
// ... drive chrome.page ...
void display.ended.then(() => chrome.close()); // a recorder that crashed took the display: Chrome goes at once
await display.stop(); // throws if Chrome came to the front while it recorded
await chrome.close();
await display.close(); // the display goes
const sightings = await watch.stop(); // each time Chrome's window touched one of the owner's displays
```

`buildRecorder()` builds the program with `swift build` into `~/.local/state/app-kit/window-recording`, never into the installed kit; an unchanged package builds in a second or two. macOS asks once for Screen Recording permission for the app the run is started from (System Settings, Privacy & Security, Screen & System Audio Recording); without it `record` throws a `RecordingFailed` of kind `screen-recording` and nothing is recorded. While it records, macOS shows its screen recording mark in the menu bar, as it does for every screen recording; the program carries an Info.plist in its binary for it, without which ScreenCaptureKit stops the program. While it records, the app in front is checked every half second, and `stop` throws if the recorded program was ever in front, since the owner's keys could then have reached it. With the Mac locked or all its screens asleep, `openHiddenDisplay` throws a `RecordingFailed` of kind `display` that says so before it makes anything: macOS then makes a display but does not place it, and goes on listing it after the program ends. When the display first appears macOS slots it beside the main display for a moment, shifting the owner's other displays, before it moves to the corner; it is removed while still there. Close the recorded program before `close()`: macOS moves a window still on a display that goes onto the owner's screen. The program runs in a process group of its own, so the Ctrl-C a terminal sends its whole foreground group never reaches it; only `close()` ends it, or its standard input closing when the caller goes. If the recorded program still runs then (the caller went without closing it, as Ctrl-C ends a caller that does not catch it), the program ends it first, asked to quit and then stopped outright after five seconds, and removes the display only once it is gone, so its window never lands on the owner's screen.

`watchWindows(name, left, top)` watches the screen's window list every 20 milliseconds for a window of a program named `name`, started after the watch, that touches any display but the hidden one (the one holding `left`, `top`). It is a second program in the same Swift package, built the same way, and reads only the window list, so it needs no permission of its own. Start it before the recorded program's window can exist and stop it after the display is gone; `stop()` gives each sighting, and throws when the watch cannot vouch for the run: it ended before it was asked to, never said it finished, or saw no window of the program anywhere, the hidden display included (macOS does not promise a window's owner name, and a watch that matched nothing would pass having watched nothing).

Its live tests, `bun test ./swift/window-recording/e2e/record.e2e.ts` and `bun test ./command-line/e2e/chrome-recording.e2e.ts`, each watched by `watchWindows`, show a test window of its own on the hidden display and records it. It is the owner's to run in their own terminal, never an agent's or the gates', since a fault in the placement puts that window on the owner's screen.

## authentication/: who is calling

A person signed in through a sign-in provider, or an agent with a person's key. Nothing outside `authentication/clerk/` imports Clerk, which `test/clerk-imports.test.ts` holds, so every other part works with another provider.

| Piece | Import | What it does |
| --- | --- | --- |
| Clerk | `app-kit/authentication/clerk` | `clerkSignIn({ publishableKey })`, the first adapter for the web kit's sign-in gate; `signInFromEnvironment(import.meta.env)`, which picks Clerk, the stand-in or nobody from the page's build settings; and `useClerkSession`, the adapter's session inside an app's own ClerkProvider. |
| Clerk for the server | `app-kit/authentication/clerk/server` | `clerkCaller`, which reads a request's caller from Clerk for `requireCaller`; `clerkVerifiedEmails`, which reads a user's verified addresses from Clerk for `ownerCheckByEmail` and `invitedCheckByEmail`; `clerkAllowlist`, which reads the email entries of Clerk's allowlist for `invitedCheckByEmail`; and `clerkServerSignIn`, the server check below with Clerk's keys. |
| Sign-in when hosted | `app-kit/authentication/server-sign-in` | `serverSignIn`: a server refuses to start hosted without its sign-in settings, and without any of them on the dev Mac runs open to this machine only. See below. |
| Stand-in | `app-kit/authentication/stand-in` | `standInSignIn()`, a provider with no network for tests of the kit and of apps built on it. |
| Playwright steps | `app-kit/authentication/stand-in/playwright` | `showPage`, `hidePage`, `lockFor`, `serveNewerBuild`, `signInByCode` and `STAND_IN_CODE`, for an app's browser tests. See Browser tests above. |
| Clerk development instance steps | `app-kit/authentication/clerk/playwright` | `testSignedInPerWorker`, `throwawayUser`, `signInWithTicket`, `removeThrowawayUsers` and `withClerkBackoff`, for browser tests against a real development instance. See Browser tests above. |
| Clerk for server tests | `app-kit/authentication/clerk/testing` | `fakeClerkApi`, a stand-in for Clerk's Backend API under Clerk's own middleware. See Server tests above. |
| Route check | `app-kit/authentication/agent-keys/testing` | `routesLetThrough`, which says which routes nobody or a key reaches otherwise than `requireCaller` would. See Server tests above. |
| Shared test steps | `app-kit/web/playwright`, `app-kit/tauri/playwright` | Page loads, steady frames, a finger, no new windows, the largest Text Size, a fit check and a layout report; the Tauri bridge faked for the kit's plugins and desktop sign-in. See Browser tests above. |
| WebKit out of the Dock | `app-kit/web/playwright-webkit` | `webkitWithoutDockIcon`, the launch options that run Playwright's WebKit from a copy macOS keeps out of the Dock. See Browser tests above. |
| Any Playwright browser out of the Dock | `app-kit/testing/playwright-dock` | `withoutDockIcon(browserType)`, the launch options that run Playwright's WebKit or full Chromium from a copy macOS keeps out of the Dock. See Browser tests above. |
| Sound in browser tests | `app-kit/web/playwright-offline-audio` | `testWithOfflineAudio`, Playwright's `test` with every context's Web Audio on the browser's offline engine, so no speaker opens, and `offlineAudio`, the step it adds to each context. See Sound in browser tests above. |
| Sound, silent for a script | `app-kit/web/sound` | `newAudioContext`, the AudioContext an app plays through: the browser's own for a person, and one that plays into memory while a script drives the browser. See Sound in browser tests above. |
| Keys for agents | `app-kit/authentication/agent-keys` | `requireCaller` and `callerOf`: a person's key reads the GET routes the app lists. |
| API reference | `app-kit/authentication/agent-keys/openapi` | The OpenAPI descriptions and reference page that show a key those routes. |
| Owner only | `app-kit/authentication/owner` | `requireOwner` and `ownerCheckByEmail`: a server that serves one person lets only them in. |
| Invited only | `app-kit/authentication/owner` | `requireInvited`, `invitedCheckByEmail`, `isInvited` and `holdAnswers`: a server that serves the people on a list lets only them in. |

### The adapter

A provider is `{ Root, useSession, GoogleReturn }` (`web/sign-in/provider.ts`): its own context around the app; a hook giving whether it has loaded, who is signed in (an id, the address, and the name when it knows one), a token (fresh on demand), Google sign-in to a callback path naming an account or asking for the list, an emailed code sent and checked, a sign-in with a one-time ticket from the app's server, and sign-out that stays on the page; and a component that finishes the return from Google. Another provider is another adapter, and the apps change only which one they pass to the gate.

Clerk-specific, by design: the Clerk adapter starts Google by making Clerk's classic sign-in with the account to sign in as, which Clerk hands Google as `login_hint`, or with the ask for Google's list, and sends the page to the Google address Clerk answers with, as Clerk's own Expo kit does: Clerk's `authenticateWithRedirect` takes no account, and neither does the newer sign-in's `sso()`. A sign-in Clerk answers with no Google address shows the try-again line and logs `[app-kit clerk] Google did not start` with its status; Microsoft starts the same way, with `oauth_microsoft`, and logs `Microsoft did not start`. A return that ends with no session logs Clerk's own sign-in status and its first factor's error after `Clerk ended with no session in this browser`, as when Clerk will not take an address Microsoft has not said is verified. Clerk's codes `sign_up_mode_restricted`, `sign_up_restricted_waitlist`, `not_allowed_access` and `external_account_not_found` reach the gate as a person with no account; by Clerk's reference only `not_allowed_access`, the allowlist's refusal, carries the address (`test/fixtures/clerk-refused-return.json`). Back from Google, when Clerk had to make or link an account on the way, it finishes on the return page and moves to it again; the adapter keeps that move in the page, so the trip still costs no load but Google's, and logs each move Clerk asks for while a return finishes (`[app-kit clerk] back from Google: Clerk moved to /sso-callback, kept in the page`, or `loading it` for any other address). Every other move Clerk makes loads the page, as it does with no router. The adapter finishes the return with the loaded Clerk, `window.Clerk`, since Clerk React's own `handleRedirectCallback` neither waits for it nor passes on what to do when the sign-in is not done, so the gate hears of a return with no session. A part of an app that needs more of Clerk than the adapter asks for uses Clerk's own hooks inside the gate, whose provider is Clerk's. An app with its own `ClerkProvider` and no gate reads the adapter's session with `useClerkSession()` inside it. While nobody is signed in, the adapter keeps the place where Clerk's bot check draws its challenge (`<div id="clerk-captcha" />`) after the app, so a sign-up Clerk suspects can still prove it is a person.

**Sign-up by emailed code**, with the gate's `signUp`, goes through Clerk's sign-in-or-sign-up flow: the sign-in is started with `signUpIfMissing`, so an address with or without an account gets a code alike and nobody learns from the first step who has one; a right code for an address with no account then makes the account (`signUp.create({ transfer: true })`) and signs in to it. The instance must take sign-ups (sign-up mode public, not restricted or waitlist), and must need nothing at sign-up beyond the verified email: no password, no required name, no legal consent. Otherwise the account is left unfinished, the person is told "Making your account did not finish", and the server log names the fields Clerk still wants. An instance that takes no new accounts answers with a line saying so. What Clerk answers was recorded against a development instance (`test/fixtures/clerk-sign-up.json`), except the right code's answer for a new address, which comes from Clerk's documentation.

The Clerk instance needs Google on for sign-in and emailed codes as an email sign-in strategy, since the adapter signs in with both. In the settings Clerk's command line tool reads and writes (`clerk config patch`), that is `connection_oauth_google` with `enabled` and `authenticatable` true, and `auth_email` with `used_for_sign_in` true and `email_code` among its `sign_in_strategies`. A production instance copies them from development when it is created as a clone, and Google there also needs the app's own Google OAuth client.

**How long a sign-in lasts** is the production instance's `session_settings`. Clerk starts every instance with `maximum_lifetime` at 604800 seconds, which ends each sign-in 7 days after it was made however much the app is used, in every browser and app window, and the kit's renewal of the cookie cannot extend it. Set it for no fixed limit, ending after 90 days unused:

```json
{ "session_settings": { "maximum_lifetime": { "enabled": false, "duration_seconds": 0 }, "inactivity_timeout": { "enabled": true, "duration_seconds": 7776000 } } }
```

It is sent to production with Clerk's `PATCH /platform/applications/<application id>/instances/<instance id>/config` and needs Clerk's paid plan there. What it costs: a lost device that is still in use stays signed in until its session is revoked. A change reaches only sign-ins made after it; one already made is lengthened or shortened by itself, with Clerk's `updateSession`. Leave a development instance that browser tests sign in to at 7 days, as Clerk advises, or their sessions pile up. Two limits of the browser's stay: Chrome ends any cookie within 400 days, and in WebKit a sign-in made in the page renews its cookie only at the next open, so an app not opened again within 7 days of it asks once more. Clerk's page: https://clerk.com/docs/guides/secure/session-options (read 2026-12-23).

Microsoft is `connection_oauth_microsoft` with `enabled` and `authenticatable` true; a development instance uses Clerk's shared Microsoft credentials, which the kit's own instance has on for its browser test (`authentication/clerk/e2e/microsoft.e2e.ts`). Production needs the app's own registration in Microsoft Entra, per Clerk's guide (https://clerk.com/docs/guides/configure/auth-strategies/social-connections/microsoft, read 2026-11-25): supported account types "Accounts in any organizational directory and personal Microsoft accounts", since Clerk supports only that (`common`) audience; a Web platform with Clerk's redirect address, which its dashboard gives, also as the front-channel logout address; under Token configuration, the optional claims `email` and `xms_pdl` on both the ID and the access token; in the manifest, `"acceptMappedClaims": true`, then `xms_pdl` renamed to `xms_edov`, the claim Clerk reads to know Microsoft verified the address (the portal may call it invalid; Clerk says to ignore that); and a client secret, which lasts at most two years, so whoever owns the app keeps a reminder to replace it. Without `xms_edov`, Clerk may refuse the address and the return ends with no session, which the person sees as Microsoft not finishing.

### Sign-in when hosted

`app-kit/authentication/server-sign-in`: a server decides from its environment whether it requires sign-in, and can never come up open where others reach it.

```ts
import { getAuth } from '@clerk/hono';
import { clerkServerSignIn, clerkVerifiedEmails } from 'app-kit/authentication/clerk/server';
import { ownerCheckByEmail, requireOwner } from 'app-kit/authentication/owner';

const port = Number(process.env.PORT ?? 6301);
const signIn = clerkServerSignIn({ env: process.env, also: ['OWNER_EMAIL'], port });
app.use('/api/*', signIn.middleware);
if (signIn.required) {
  const isOwner = ownerCheckByEmail(signIn.values.OWNER_EMAIL, clerkVerifiedEmails({ secretKey: signIn.values.CLERK_SECRET_KEY }));
  app.use('/api/*', requireOwner({ identify: (c) => getAuth(c).userId ?? null, isOwner, appName: 'Getter' }));
} else {
  // Open on this machine: every request is the local owner.
  app.use('/api/*', async (c, next) => {
    c.set('userId', 'local');
    await next();
  });
}
Bun.serve({ hostname: signIn.hostname, port, fetch: app.fetch });
```

- **Every setting set** (`CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY` and the app's `also`): sign-in is required, the server listens on every interface, and `middleware` is Clerk's. With `APP_ORIGIN` set, Clerk takes only sessions made for that site.
- **None set, on the dev Mac**: the server runs open. It listens on 127.0.0.1 only, and `middleware` answers 403 to a request from any other machine, read from the socket and from the `X-Forwarded-For` a proxy on this machine such as Caddy adds, so a forgotten `hostname` or a local proxy fails closed. Open means none of the settings is in the server's environment. Anything that reaches the open server, a Vite proxy or a test's health check, names `127.0.0.1`, not `localhost`, which can resolve to the IPv6 address first; the log line names the address.
- **Hosted** (any of `RAILWAY_ENVIRONMENT`, `RAILWAY_ENVIRONMENT_NAME`, `RAILWAY_PROJECT_ID`, or `NODE_ENV=production`) **without every setting**, or **only some set anywhere**: it refuses to start, naming each missing setting.

Each decision logs one `[sign-in]` line with its reason. Another provider calls `serverSignIn({ env, settings })` with its own settings and puts its own middleware in front when sign-in is required; nothing in `app-kit/authentication/server-sign-in` imports Clerk.

### Owner only

`app-kit/authentication/owner`: a server that serves one person, its owner, lets only them in. The owner is whoever signed in with the owner's email address, verified; an address the sign-in provider has not verified never counts.

```ts
import { Hono } from 'hono';
import { clerkMiddleware, getAuth } from '@clerk/hono';
import { every } from 'hono/combine';
import { clerkVerifiedEmails } from 'app-kit/authentication/clerk/server';
import { ownerCheckByEmail, requireOwner, type OwnerEnv } from 'app-kit/authentication/owner';

const isOwner = ownerCheckByEmail(process.env.OWNER_EMAIL!, clerkVerifiedEmails({ secretKey: process.env.CLERK_SECRET_KEY }));
const app = new Hono<OwnerEnv>();
app.use('/api/*', every(clerkMiddleware(), requireOwner({ identify: (c) => getAuth(c).userId ?? null, isOwner, appName: 'Argon' })));
app.get('/api/items', (c) => listItems(c.get('userId')));
```

- **The answers.** Nobody signed in gets 401 `{"error":"Sign in first"}`; someone signed in who is not the owner gets 403 `{"error":"This account is not allowed to use <appName>"}`, and a log line naming the route and the user id. The owner goes on, with their user id as `userId` on the context.
- **Asked once per user.** `ownerCheckByEmail` keeps each user's answer, yes or no, for the life of the process, and requests that arrive together share one lookup, so the provider is asked once per user, not per request. A lookup that fails, such as the provider unreachable, is not kept. So a change to a user's addresses takes a restart of the server: a user whose owner address is taken off stays let in, and an owner refused before verifying the address stays refused, until then.
- **Another provider** passes its own `identify` and its own reader of a user's verified addresses; nothing in `app-kit/authentication/owner` imports Clerk.

Needs `hono` 4.12 or later; with Clerk, `@clerk/hono` 0.1.93 or later and `@clerk/backend` 3 or later.

### Invited only

`app-kit/authentication/owner` also lets in a list of people: whoever signed in with an invited address, verified. The list is given as it is, or as a function that reads it; with Clerk, `clerkAllowlist` reads the instance's own allowlist (Restrictions, Allowlist, in Clerk's dashboard), so one list both stops strangers making an account and, read by the server, ends access for someone taken off it.

```ts
import { getAuth } from '@clerk/hono';
import { clerkAllowlist, clerkServerSignIn, clerkVerifiedEmails } from 'app-kit/authentication/clerk/server';
import { invitedCheckByEmail, requireInvited, type InvitedEnv } from 'app-kit/authentication/owner';

const signIn = clerkServerSignIn({ env: process.env, port });
app.use('/api/*', signIn.middleware);
if (signIn.required) {
  const secretKey = signIn.values.CLERK_SECRET_KEY;
  const isInvited = invitedCheckByEmail(clerkAllowlist({ secretKey }), clerkVerifiedEmails({ secretKey }));
  app.use('/api/*', requireInvited({ identify: (c) => getAuth(c).userId ?? null, isInvited, appName: 'Finances' }));
}
```

- **The answers** are the owner check's: 401 `{"error":"Sign in first"}` for nobody, 403 `{"error":"This account is not allowed to use <appName>"}` for someone not invited, with a log line ending `not on the invited list`, and the person's id as `userId` for someone invited.
- **What an entry invites.** An address invites that address, in any case. `*@example.com` invites every address at example.com, as Clerk's allowlist does for sign-up, and no other domain, its subdomains included: an address Clerk let in by a broader reading would be refused by the server, never the other way round. Anything else, such as a phone number, invites nobody; `clerkAllowlist` leaves phone numbers and wallets out.
- **When a change takes effect.** Each user's verified addresses are held for two minutes (`holdMs`, `INVITED_HOLD_MS`), so an invited address taken off an account stops counting within them, and requests that arrive together share one lookup. The list is read on every check: a list given as it is changes with a restart, and `clerkAllowlist` holds Clerk's answer for two minutes too, so someone taken off the allowlist is refused within two minutes, with no redeploy. Checks that arrive together share one read.
- **When Clerk cannot be reached**, `clerkAllowlist` keeps using the list it read before, logs `[auth] could not read Clerk's allowlist`, and asks again 15 seconds later, and the invited check does the same with a user's addresses; before any answer has been read, the request fails with Clerk's error. A list function of the app's own that throws fails the request. `holdAnswers` is that holding, for an app's own reader.
- **In server tests**, `fakeClerkApi().setAllowlist(['ana@example.com', '*@example.org'])` sets what `clerkAllowlist` reads. Clerk's own answer to the list was recorded against the kit's development instance (`test/fixtures/clerk-allowlist.json`): a domain is an `email_address` entry written `*@example.org`, and Clerk answers the whole list whatever page was asked for.

### Keys for agents

`app-kit/authentication/agent-keys`: a person makes a key in the app's Settings, and an agent or script sends it as `Authorization: Bearer <key>` to read that person's own data. The app's server names the GET routes a key may read; every other route stays session-only. Clerk holds the keys: it makes, lists and revokes them in the API keys tab of its own profile screen (or its `<APIKeys />` component), and checks each one on every request.

```ts
import { clerkMiddleware } from '@clerk/hono';
import { requireCaller, callerOf } from 'app-kit/authentication/agent-keys';
import { clerkCaller } from 'app-kit/authentication/clerk/server';

app.use('/api/*', clerkMiddleware());
app.use(
  '/api/*',
  requireCaller({
    caller: clerkCaller,
    readableByKey: ['GET /api/profiles/:id/decisions', 'GET /api/profiles/:id/matters', 'ALL /api/*'],
    openPaths: ['/api/oauth/gmail/callback'],
  }),
);

app.get('/api/profiles/:id/decisions', (c) => listDecisions(callerOf(c).personId, c.req.param('id')));
// ...
app.all('/api/*', (c) => c.json({ error: 'not found' }, 404));
```

- **The list decides.** Each entry is the method and the path as the app registered it. The check reads every route Hono matched for the request after it, and lets a key through only when all of them are listed, since any of them could run: the first unless it passes the request on with `next()`, and an `app.all` handler cannot be told from middleware. So the app lists its catch-alls too, such as a not-found answer `ALL /api/*` and a page fallback registered as `*`, which Hono records as `GET /*`. A literal route such as `/api/items/export`, registered beside a listed `/api/items/:id`, is never let through by mistake. A refusal's log line names the unlisted route. A key is refused on anything but GET (and HEAD, which runs the GET route), but a GET can still write, so a listed route must never write, not even behind a query flag such as `?check=1`.
- **Mount the check last.** After `clerkMiddleware()` and every other middleware, right before the routes: middleware mounted after it, the app's or a sub-app's, could answer a key's request, so a key is refused wherever any matches, and the log names it. Hono records middleware and an `app.all` route the same way, method `ALL` and its path, so a listed `ALL /api/*` also lets through middleware mounted at `/api/*` after the check.
- **Handlers read the person with `callerOf(c).personId`.** A handler that asks Clerk for a session itself, such as `getAuth(c, { acceptsToken: 'session_token' })`, refuses every key the check let through. An app swaps its one helper for `callerOf`.
- **The answers.** A key on a write or on a route not listed gets 403 with why. No sign-in, or a revoked, expired or unknown key, gets 401. A key Clerk could not check, because Clerk could not be reached or answered with an error, gets 503, so an agent does not report a working key as revoked. Every decision about a key is logged with the key's name and id, never its secret.
- **Only a person's own keys.** A key owned by an organization, and Clerk's other kinds of machine token, are refused.
- **Revoking takes about a minute.** Measured on 2026-10-24: Clerk's key check kept accepting a revoked key for 55 seconds, though its key lookup said revoked at once.
- **Switching it on.** In the Clerk Dashboard, for each instance: Configure, Developers, API keys, Enable API keys, with user API keys on and organization keys off. The page under Instance, also called API keys, is the app's own Clerk secret keys, not this.
- **The agent's side.** The person pastes the key into 1Password, and the agent reads it where it calls: `curl -H "Authorization: Bearer $(op read 'op://<vault>/<item>/credential')" https://<app>/api/...`. An agent starts at the app's `/api/reference.json` (below), which lists what its key may read.

Needs `hono` 4.12 or later and `@clerk/hono` 0.1.93 or later.

### API reference

`app-kit/authentication/agent-keys/openapi`: the app describes its routes next to their code with `hono-openapi`, and the kit generates two OpenAPI descriptions from them: the whole one for a signed-in person, and one holding only the GET routes a key may read, for an agent. Both end with a section on calling the API with a key, written from the key's description, so no app writes that prose by hand. People read it on a Scalar reference page.

```ts
import { describeRoute, resolver, validator } from 'hono-openapi';
import { z } from 'zod';
import { Scalar } from '@scalar/hono-api-reference';
import { callerOf } from 'app-kit/authentication/agent-keys';
import { openApiDescriptions, REFERENCE_PAGE_SETTINGS } from 'app-kit/authentication/agent-keys/openapi';

const READABLE = ['GET /api/reference.json', 'GET /api/profiles/:id/decisions', 'ALL /api/*'];
// ...requireCaller({ caller: clerkCaller, readableByKey: READABLE }) as above, then the routes:

app.get(
  '/api/profiles/:id/decisions',
  describeRoute({ summary: 'List the decisions on a profile', responses: { 200: { description: 'The decisions', content: { 'application/json': { schema: resolver(Decisions) } } } } }),
  validator('param', z.object({ id: z.string().uuid() })),
  (c) => listDecisions(callerOf(c).personId, c.req.valid('param').id),
);

const descriptions = openApiDescriptions(app, { title: 'Argon', description: 'What the app keeps for you.', readableByKey: READABLE });
app.get('/api/reference.json', describeRoute({ summary: "This API's OpenAPI description" }), async (c) =>
  c.json(await descriptions.forCaller(callerOf(c))),
);
app.get('/api/reference', Scalar({ ...REFERENCE_PAGE_SETTINGS, pageTitle: 'Argon API', url: '/api/reference.json' }));
// ...then the not-found catch-all, last.
```

- **One list.** The same `READABLE` goes to `requireCaller` and to `openApiDescriptions`, and lists `GET /api/reference.json`, so an agent with a key reads its own description there and a signed-in person reads the whole one. The page itself is not listed: only a signed-in person opens it. A signed-out person sees `{"error":"unauthorized"}`, so the app links the page from its own signed-in screens.
- **Generated once.** Each description is generated on first use, after every route is registered, and kept for the life of the server.
- **A key's description is generated from only its routes**, the same strings the key check compares, so it holds no schema that only another route uses.
- **The test.** `undescribedForKey(app, READABLE)` names each listed GET route a key would not see described: no `describeRoute`, only a `validator`, or a route the generator drops. Catch-alls are skipped. An app's test expects `[]`.
- **Describing a route.** `describeRoute` gives the summary; `validator` from `hono-openapi` replaces `zValidator` from `@hono/zod-validator` and puts the schema in the description. Its 400 answer differs: `{ success: false, error: [issues], data }`, which echoes the input back. Zod 4, or Zod 3.25 with `zod-to-json-schema`.
- **The reference page stays on the app's host.** `REFERENCE_PAGE_SETTINGS` turns off what Scalar does by default that leaves it:
  - its AI agent, on by default on localhost, which uploads the description to Scalar;
  - its hosted proxy, through which a test request from a deployed app goes to Scalar's server with any key typed into the page;
  - its developer toolbar, whose Share and Deploy send the description to Scalar's cloud;
  - its fonts and its telemetry.

  It also pins Scalar's script to one release on jsDelivr, so a page that carries the session never runs a newer script than the one checked, and draws its first frame in the system's light or dark. The page asks only the app and `cdn.jsdelivr.net`. An app with a content security policy allows `https://cdn.jsdelivr.net/npm/@scalar/` and inline scripts on that page, or passes Scalar its nonce (`nonce: c.get('secureHeadersNonce')`).

Needs `hono-openapi` 1.5 or later, and `@scalar/hono-api-reference` for the page.

## server/: for an app's server

### Starting the server

`app-kit/server/start`: every app's server starts the same way. `appServer({ service })` is a Hono app with six things on it already: the request log, the refusal of writes other websites send, `GET /api/health`, the sign-in record, errors answered as JSON, and a JSON 404 under `/api/`. `listen(app, options)` serves it and stops it cleanly. A whole server, with the database, keys for agents and the built page:

```ts
import { clerkMiddleware } from '@clerk/hono';
import { requireCaller, callerOf } from 'app-kit/authentication/agent-keys';
import { clerkCaller } from 'app-kit/authentication/clerk/server';
import { openDb } from 'app-kit/server/postgres';
import { appServer, listen } from 'app-kit/server/start';
import { serveBuiltPage } from 'app-kit/web/server';
import { join } from 'node:path';
import * as schema from './schema';

const db = await openDb(process.env.DATABASE_URL || '.data/db', { schema, migrationsFolder: join(import.meta.dir, '../drizzle') });

const app = appServer({ service: 'argon-watcher' });
app.use('/api/*', clerkMiddleware());
// The page's catch-all, registered as `*`, matches /api/items too, so a key's read lists it (Hono records it as GET /*).
app.use('/api/*', requireCaller({ caller: clerkCaller, readableByKey: ['GET /api/items', 'GET /*'] }));
app.get('/api/items', async (c) => c.json(await listItems(db, callerOf(c).personId)));

const page = serveBuiltPage(join(import.meta.dir, '../dist'));
app.get('*', (c) => page(c.req.raw));

listen(app, { onStop: () => db.close() });
```

and in Railway's settings file, `.railway/railway.ts`, so Railway checks the health route after a deploy and waits for the clean stop instead of killing the server at once ("Railway's settings" below):

```ts
import { defineRailway, preserve, project, service } from 'railway/iac';

export default defineRailway(() =>
  project('argon-watcher', {
    resources: [
      service('web', {
        healthcheck: '/api/health',
        env: { DATABASE_URL: preserve(), CLERK_SECRET_KEY: preserve(), RAILWAY_DEPLOYMENT_DRAINING_SECONDS: '20' },
      }),
    ],
  }),
);
```

The `env` names every variable the service has: the ones `railway config migrate` wrote as `preserve()` keep their values in Railway, and the draining time goes in beside them. An `env` that names only the draining time would have the apply delete the rest.

- **Writes other websites send.** A page on any site the person has open can send a write to any server, one on this machine included, and a browser's cross-origin rules stop the page reading the answer, never the write. So a request that can change something (any method but GET, HEAD and OPTIONS, and a websocket's opening) is refused `403 { error: 'This server takes no writes sent from another website.' }`, with a log line naming the site, unless the browser says the app's own page sent it (`Sec-Fetch-Site: same-origin`, or `none` for an address typed or an extension's request) or it carries neither `Sec-Fetch-Site` nor `Origin`, as a script, a webhook or curl does: every browser names one on a cross-site write. The body's type is not looked at, so an app's own `cors()` cannot open a write to another site. A site whose pages must call the server, such as the same app on another Mac, is named in `otherSites` (`appServer({ service, otherSites: ['http://192.168.1.20:5900'] })`): its writes pass, its page may send the person's cookies with them, and its cross-origin questions are answered, which no other site's are. The page served through Vite's proxy in development is the app's own page. `otherSiteCheck()` is exported alone too, for an app not built on `appServer`. A server running open on this machine (`serverSignIn` with no settings) also refuses a request sent to any name but `localhost`, `*.localhost`, a `127.` address and `[::1]`: a page whose own name is pointed at 127.0.0.1 is the same site as the server to the browser, and only the name it used gives it away. A proxy on this machine in front of an open server, such as Caddy, serves it under a `*.localhost` name for the same reason.
- **The health route** answers `{ ok: true, service, commit }` before any sign-in check, since the app's routes and checks go on after it. `commit` is the commit Railway built from (`RAILWAY_GIT_COMMIT_SHA`), null elsewhere, so a check after a deploy can confirm which code production serves.
- **The sign-in record** prints a line starting `[sign-in]` for each step a sign-in page sends to `POST SIGN_IN_RECORD_PATH`, before any sign-in check (The sign-in record, above). `signInRecordRoute(print)` is exported alone too, for an app not built on `appServer`.
- **The request log** prints one line per request once it is answered, `GET /api/items?[redacted] 200 12ms`, with any query replaced whole. Hono's own logger prints the query as it came, and on an OAuth callback that is a live sign-in code in the hosted log. `requestLog()` is exported alone too, for an app not built on `appServer`.
- **Errors.** An `HTTPException` a route or middleware throws goes out as it was made, so the agent keys' 401 keeps its `{ error: 'unauthorized' }` and a check its WWW-Authenticate header. Any other error is logged with its stack, or as a failed database query (An error in the log, below), and answered `500 { error: 'Something went wrong on the server.' }`, never the error's own message, which could carry what the person should not see. An address under `/api/` that no route takes is `404 { error: 'Not found' }`.
- **Listening.** `listen` hands Bun.serve every option it is given as it is (`hostname`, `websocket`, `maxRequestBodySize`, `idleTimeout`), takes `PORT` when no port is given, then 3000, and logs the address once. A websocket route uses Hono's `upgradeWebSocket` and passes Hono's `websocket` from `hono/bun` to `listen`.
- **Stopping.** On SIGTERM, which Railway sends before a deploy replaces the server, or SIGINT, it stops taking requests and gives open ones `graceMs` (5 seconds unless given) to finish. Then it closes what is still open, since a live-update stream never ends by itself and Bun waits for every connection, with websockets told 1001, going away. It runs `onStop` (a database's `close()`, a repeating job's stop) and exits. `onStop` has 10 seconds (`ON_STOP_MS`), a background job it waits for included: a stop still waiting then logs `Stopped before a background job finished.` and exits with 1, so a job that is stuck never keeps the server up, and one that needs longer is cut off partway. A second Control C or stop signal exits at once, with nothing more waited for; one that comes within a second of the first (`SAME_STOP_MS`) counts as the same one, since `bun run` hands a single Control C to the server twice. Railway sends SIGKILL at once unless the service's `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` variable is set, so set it longer than `graceMs` and those 10 seconds together: 20 with the grace as it is.

Needs `hono` 4.12 or later.

#### Railway's settings

Railway stops reading `railway.json` and `railway.toml` on 2027-01-01. Until then it reads them on each deploy and uses their values for that deploy only, never writing them into the service's settings, so a service still deploying from one loses its start command, its pre-deploy command (a database migration), its health check and its draining time on that date. They move to `.railway/railway.ts`, which Railway's command line reads and applies to the project when asked; a deploy never reads it, so a change to it takes effect only once it is applied. The file imports `railway/iac`, so the app adds Railway's package, `railway`, as a dev dependency. The commands are in Railway's command line 5.71.1 and later (4.42 has no `config`, and 5.71.0's plan shows a change to the restart rule that is not there). The move, in the checkout linked to the app's Railway project (`railway link`; a worktree is linked on its own):

1. `railway config migrate --variables=managed` shows the file it would write from every `railway.json` and `railway.toml` in the repository, and `railway config migrate --apply --variables=managed` writes it, on disk only: the services keep reading the old file until the switch in step 6. Without `--variables` it stops when no one is at a terminal, and `unmanaged` refuses an `env`, which the draining time needs. `railway config pull` is not the way: it writes what Railway holds, and Railway never held the old file's values.
2. Read the file against the old one. It carries the builder, the Dockerfile's path and the watch paths, so read the builder against how the app really builds. It leaves out three settings, which go in by hand:
   - The restart rule, as `deploy: { restartPolicyType, restartPolicyMaxRetries }` on the service with the old file's values. Railway holds it once it is applied.
   - `drainingSeconds` and `overlapSeconds`, as `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` and `RAILWAY_DEPLOYMENT_OVERLAP_SECONDS` in the `env` it wrote, beside the variables it wrote as `preserve()`, as above. Not as `deploy: { drainingSeconds }`, though the package's types have it: Railway's command line has reported that field saved when Railway never stored it (https://github.com/railwayapp/cli/issues/1324).

   It also writes `variables: { managed: true }` into `project(...)`, which the `railway` package's types declare only from 3.21.0, so on an older one the typecheck in step 3 fails. Delete the line or take a newer package: managed is what Railway does without it.
3. Add `.railway/**/*` to the `include` of the app's typecheck, so a wrong field in the file fails there, and `.railway/.cac-migration.json`, the undo file a cutover writes, to `.gitignore`. Commit these with the file. Yuzu's `.railway/railway.ts` is a worked example, and its `server/railway-settings.test.ts` holds each moved setting to the old file's value. Commit the old file's deletion on its own, and push it only in step 6: until then Railway reads the old file on every deploy.
4. `railway config plan --out <file>`, with the file outside `.railway/`, lists what applying would change in Railway and saves it, changing nothing, so the owner sees the exact plan before anything is switched. It is right when it lists only the settings moved from the old file; a plan that removes anything, such as a variable or a volume, is wrong, and is not applied.
5. `railway config apply --plan <file> --yes`, on the owner's yes, since it changes the production service. It applies that plan and no other: when Railway's settings for the environment or the files in `.railway/` have changed since, it refuses, and step 4 is run again. Never pass `--confirm-destructive`: without it Railway refuses a plan that deletes something, which a move never does.
6. Push the old file's deletion, which is the switch for a service that reads a root `railway.json` Railway found by itself. Then read the next deploy's log for the pre-deploy command, the start command and the health check the old file set. That log, not `railway config migrate status`, says the move is done.

Such a service needs no `railway config migrate cutover`. Before 5.80.0 the command says "No declared services are still on Config as Code", does nothing and writes no undo file. From 5.80.0 it lists the service as `auto-detected railway.toml/json` and switches it, and `railway config migrate undo` cannot switch it back.

A service whose Config File setting names the old file, which `railway config migrate status` shows beside it, needs the cutover, and before step 4: Railway refuses to plan for it until then, and a build fails when the setting names a file that is gone. `railway config migrate cutover --yes`, on the owner's yes, clears that setting and saves it in `.railway/.cac-migration.json`, which `railway config migrate undo` reads from this checkout to put it back, so keep the checkout until the deploy is checked. Before 5.76.2 it also says it redeploys the service; from then on it starts no deploy, and the next one stops reading the old file. Ask the owner once for the cutover and the apply, and run the cutover and steps 4 and 5 back to back, since a deploy in between runs without the old file's settings. On a failed or wrong plan or apply, `railway config migrate undo --yes` at once.

### A job on a clock

`app-kit/server/every`: a server's job that runs every so often, such as a check for new mail or a digest. `every(name, intervalMs, job, { runAtStart })` runs it every `intervalMs`, and gives back `stop`, which `listen`'s `onStop` calls:

```ts
import { every } from 'app-kit/server/every';
import { appServer, listen } from 'app-kit/server/start';

const app = appServer({ service: 'argon-watcher' });
const stopTriage = every('mailbox triage', 30 * 60_000, () => triageMailboxes(db), { runAtStart: true });

listen(app, { onStop: async () => { await stopTriage(); await db.close(); } });
```

- **Never two at once.** The next run is set only once the last has settled, one interval after the last one started, or at once when the last took longer than that. setInterval starts a run while the last one goes on, so a slow run sends an alarm twice or changes the same mailbox twice; here a due run is never skipped and a slow one is never stacked.
- **The computer's clock.** Set back while a run goes on, by hand or by a time server, it does not hold the next run, which still comes one interval after the last one started. A run the computer slept through is followed at once when its interval passed in that sleep.
- **A failure.** A run that throws is logged as `mailbox triage failed:` with its stack, or as a failed database query (An error in the log, below), to `print`, console.log unless given, and the next run still happens. Bun.cron, which also never stacks runs, ends the process on a throw unless the app listens for unhandled rejections.
- **Stopping.** `stop()` ends the clock and waits for a run in progress, so the database is closed after the last run, not under it. In `listen`'s `onStop` that wait has 10 seconds, after which the server exits with the run unfinished (Starting the server, above). Bun.cron's stop does not wait.
- `runAtStart` runs the job as soon as `every` is called, rather than first after one interval. An interval that is not a number of milliseconds above 0, or is past the longest delay a timer holds (`LONGEST_DELAY_MS`, about 24.8 days, which Bun cuts to 1ms), is refused, since the job would run back to back.
- It imports only `app-kit/server/error-for-log`, which imports nothing, so a worker with no web server takes it too. It is for one server: two copies of the app on two machines each run it, and a job that must run once across them takes a lock of its own.

### An error in the log

`app-kit/server/error-for-log`: `errorForLog(error)` is an error as a server's log prints it. For most errors that is the stack, then `caused by: ` and the stack of each of its causes, since an error such as a model's "Connection error." gives the reason only there. An error a database query caused is printed without the values the query was given, which are what people typed: Drizzle's message lists them, and the database's own sentence can quote one ("invalid input syntax for type integer: …"). The line has the database's code, the constraint or column it broke, the query, and the stack's lines:

```
POST /api/notes failed: a database query failed (23505, notes_email_key)
insert into "notes" ("body", "email") values ($1, $2)
    at queryWithCache (…/drizzle-orm/pg-core/session.js:41:19)
```

The kit's own lines print a failed query this way: a failed request, a failed `onStop`, a failed run of `every`, the clocks of undo and equal owners, and the lines that say the app's `makeTicket` or `verifiedEmailsOf` failed. Where the app prints an error it caught that a query can have caused, or has its own `onError`, it does the same:

```ts
import { errorForLog } from 'app-kit/server/error-for-log';

await saveDigest(db).catch((error) => console.error(`[digest] not saved: ${errorForLog(error)}`));
```

- **Never beside the error itself.** `console.error('not saved:', error)`, `error.message` and `error.stack` all print the values.
- **An error made from another** keeps it as its cause, `new Error('could not save', { cause: error })`, and is then printed the same way. One that only copies its words is an ordinary error, words and all.
- **A cause that is neither an error nor text**, such as an answer's body, is left out, since it may hold what a person typed. Put the reason in the error's own message.
- **To keep an error's other fields**, such as a provider's reasons, print `failedQuery(error) ?? error`: `failedQuery` gives the same line for a query's error and undefined for any other.
- **Quoted text and numbers in the query's own text** are printed as `…`, since `sql.raw` may have put a value there. A word there without quotes is printed: Postgres reads it as a name, never a value, so pass every value beside the query.
- **Where** is mostly the request or the job the line names, since the stack of a query Drizzle ran holds Drizzle's files and rarely the app's.
- **A query nobody waits for** (`void db.insert(…)`) that fails never reaches a line of the kit's: Bun prints it whole and ends the process. Await it, or catch it and print `errorForLog(error)`.
- It knows Drizzle's errors, PGlite's and postgres.js's by their shape and imports nothing.

### Asking a model

`app-kit/server/ask-model`: one question to Claude from an app's server, with instructions, the question, an optional shape for the answer, effort and the longest answer allowed. On the owner's Mac it goes through their own signed-in Claude Code, so their Claude plan answers it rather than a metered key; hosted, it goes through the app's `ANTHROPIC_API_KEY`. Both stop at a daily dollar limit, and each call writes one line saying which way it went and why.

```ts
import { askModel, NoAnswer } from 'app-kit/server/ask-model';

try {
  const answer = await askModel({
    label: 'rank the projects',
    system: 'You rank projects by what to work on next.',
    user: digest,
    schema: { type: 'object', properties: { first: { type: 'string' } }, required: ['first'], additionalProperties: false },
    model: 'balanced',
    effort: 'low',
    maxTokens: 2000,
  });
  return answer.json; // the schema's value; answer.text without a schema
} catch (error) {
  if (error instanceof NoAnswer) return c.json({ error: error.message }, 503); // a line written to show as it is
  throw error;
}
```

- **The way, decided on every call** (`modelWay()` says which, for a start-up line or a health route):
  - `ASK_MODEL_WAY` is `sign-in`, `api-key` or `off` when it is set: `api-key` on the Mac tests the key on purpose.
  - Unset, it is off under tests (`bun test` sets `NODE_ENV=test`), so an app's tests never reach a real model. An app's browser tests start its server with no `NODE_ENV=test`, so their web server's environment sets `ASK_MODEL_WAY=off`.
  - Then the sign-in, on a Mac that is not hosted, even when the app's key is set, since development keys sit in every app's local settings. A Mac whose server has no `claude` on its PATH gets no answer, never the key by itself.
  - Then, on a server that is hosted or not a Mac, the key when `ANTHROPIC_API_KEY` is set; else nothing is set up.
- **The sign-in is the owner's alone.** Anthropic's terms keep a plan's sign-in to the owner's own ordinary use of Claude Code and forbid routing other people's requests through it (https://code.claude.com/docs/en/legal-and-compliance). So the sign-in way is refused, even when `ASK_MODEL_WAY` names it, on a server that is hosted (any of Railway's variables, or `NODE_ENV=production`) or is not a Mac. An app that lets other people in from the owner's Mac sets `ASK_MODEL_WAY=api-key` there.
- **What runs on the Mac.** `claude -p` with `--safe-mode` (none of the Mac's instructions, plugins, hooks or MCP servers), no tools, no saved session, the instructions as the whole system prompt and the question on standard input, and a schema through `--json-schema`. It starts without `SIGN_IN_ENV`, the variables that would bill in place of the sign-in: in print mode an `ANTHROPIC_API_KEY` silently wins over it. `CLAUDE_CONFIG_DIR` picks the account, `~/.claude` otherwise. A server runs two at once and queues the rest. One past `timeoutMs` is told to stop, and five seconds later it is ended by force with whatever it started, so a stuck Claude Code never holds a place for good. A failed call (the plan's usage limit, signed out) fails with Claude Code's own reason and never falls back to the key.
- **What goes to the key.** `@anthropic-ai/sdk` (0.78 or later, which the app installs; loaded only on this way), streamed, with `output_config` carrying the effort and a schema as the structured output format. A question stops at `timeoutMs`, whatever stage it is at and however many tries it took. Only an answer that ended by itself is returned: a refusal, one cut off at `maxTokens` or one that stopped early any other way fails with that reason.
- **Model names.** `best`, `balanced` or `fast`, never an id: `MODELS` is the one table (Opus, Sonnet and Haiku today), so a kit release moves every app to the next model.
- **The daily limit.** $5 a day unless `ASK_MODEL_DAILY_DOLLARS` or `dailyDollars` says otherwise, counted on both ways: the key's cost, and on the Mac what Claude Code says the call would have cost, so a loop in development cannot eat the plan the owner's coding sessions share. Before a call, the most it could cost (a token for each byte of its question, and its longest answer) must fit in what is left, and a question that alone could cost more than the day allows says so; once it ends its real cost replaces that, and a call that failed keeps it, since Anthropic may bill a call that never answered. A failed call whose cost is known counts that instead: what Claude Code's own answer says it cost, nothing when it is signed out, and nothing when the API refused the key (401). A `dailyDollars` or `ASK_MODEL_DAILY_DOLLARS` that is not a number of dollars, zero or more, is a setting to fix, never no limit: every question is refused with `not-set-up`. A question whose `maxTokens` is not a whole number above zero is refused with `failed` before anything is counted. The day is the UTC date, as Anthropic's cost report counts it. The count lives in the server's memory, so a restart starts it again: it stops a runaway inside a running server, and the spending limits set in Anthropic's console stay the hard stop.
- **The line.** `[ask-model] rank the projects: sign-in (~/.claude), claude-opus-5-5 (the owner's Mac, not hosted), 1203 in, 40 out, 6.2s, would have cost $0.02, $0.41 of $5.00 today`, or `api key, ... (hosted: RAILWAY_ENVIRONMENT is set), ... $0.0021, ...`, or `no answer, over-limit: Claude has used today's $5.00 for this app and comes back in about 5 hours.` It never holds the question.
- **What it is not for.** A conversation with tools, web search, images or text streamed to the page stays on the app's own client; this answers one question. The free API credits that come with a Claude Max or Ultra plan need nothing here: Anthropic spends them first for every key in the Console organization linked to the plan.
- **Moving an app.** Each call that sends one question and reads one answer becomes `askModel`, its model a name from the table, its "key not set" branch a catch of `NoAnswer`. A script that only ever runs on the Mac, such as a demo's story writer, takes the same call and never needs the SDK. A tool that runs Claude Code its own way imports `SIGN_IN_ENV` rather than keeping a copy.

### What a Mac process has used

`app-kit/server/process-usage`: one reading of one macOS process's CPU time, memory and disk, finished child processes included. `ps` and every other reader miss a process that lived between two samples. The kernel adds a child's CPU time, and all its own children's, to its parent's child total when the child is reaped, so that time is still there to read in the parent.

```ts
import { readProcessUsage } from 'app-kit/server/process-usage';

const usage = readProcessUsage(pid);
if (usage) console.log(usage.ownCpuSeconds + usage.finishedChildrenCpuSeconds, usage.footprintBytes);
```

| Field | What it is |
| --- | --- |
| `pid` | The pid it read. |
| `startedAt` | A bigint, only for comparing: the same pid and the same `startedAt` is the same process, since macOS reuses a pid. |
| `ownCpuSeconds` | User and system CPU time of the process itself, as `ps -o time=` shows it. |
| `finishedChildrenCpuSeconds` | User and system CPU time of its reaped children and of theirs, which `ps` never shows. A child still running, or one that has ended and is not yet reaped, is not in it. |
| `residentBytes`, `footprintBytes` | Memory in physical pages, as `ps -o rss=` shows it, and the physical footprint Activity Monitor calls Memory, which counts what is compressed and swapped too. |
| `diskReadBytes`, `diskWriteBytes` | What it has read from and written to disk since it started. A read the file cache answers is not in it. |

- **Null.** It answers null when macOS will not say: another user's process, a process gone, or not macOS. A pid that is not a whole number a C int holds is null too, since the kernel would read some other process.
- **One reading.** Every number is a total since the process started. Sampling and who owns a process stay in the app. A difference is only good between two readings with the same `pid` and `startedAt`, which `coresBetween` below takes care of.
- **Where to run it.** It calls `proc_pid_rusage` through `bun:ffi`, which Bun marks experimental and which a Bun runtime alone has, and it takes a process of its own for a server that must not go down with a crash there. Importing it loads nothing: `bun:ffi` and the two libraries are opened at the first reading on a Mac, and never off one.

#### Cores per process between two readings

`coresBetween(first, second, readableUid)` turns two readings of the machine into the cores each process alive at the second used since the first: its own, and its finished children's, which is where a test runner's or a build's short-lived processes show. It is pure: the app runs `ps`, reads each pid, and keeps the readings.

```ts
import { coresBetween, parsePs, psArguments, readProcessUsage, type MachineReading } from 'app-kit/server/process-usage';

function readMachine(): MachineReading {
  const rows = parsePs(Bun.spawnSync(['ps', ...psArguments('name')]).stdout.toString());
  const usage = new Map(rows.flatMap((r) => { const u = readProcessUsage(r.pid); return u ? [[r.pid, u] as const] : []; }));
  return { at: Date.now(), rows, usage };
}

const first = readMachine();
// ... some seconds later
const cores = coresBetween(first, readMachine(), process.getuid!());
cores.get(pid); // { ownCores, finishedChildrenCores }
```

- **`ps`.** `psArguments()` lists every process with its program's path, `psArguments('name')` with its name alone (`ps -c`), and `parsePs` reads either into rows of `pid`, `ppid`, `uid`, `cpuSeconds` (`time`), `cpuPercent` (`pcpu`), `residentBytes` (`rss`) and `program`. A process that ended and is not yet reaped is a row too, its program `<defunct>` and its `cpuSeconds` 0; read its pid like any other, since `readProcessUsage` still gives its real time and `coresBetween` needs it when the parent reaps it. `cpuPercent` and `residentBytes` are for what `coresBetween` cannot give: the first reading, which has nothing before it, and memory for a process the reader cannot read.
- **A process alive at both** counts the change in its own time and its finished children's time. A child that was already running at the first reading and ends inside the window would bring all its earlier time into its parent's child total; that earlier time is taken back from its nearest ancestor alive at both readings, at any depth, so a whole tree ending in one window counts only what it used inside it. No figure goes under zero.
- **A new process** at the second reading counts whole. A pid is the same process only with the same `startedAt`, so one on a reused pid counts as new, and the old one is taken from its parent like any process gone.
- **A process the reader cannot read** (another user's, such as a root daemon) counts the change in `ps`'s time, which `ps` reads for every user, and has no child time. `readableUid` is the uid the reader runs as; a process of that uid that `ps` listed and the reader then could not read ended between the two and is counted as gone. With `readableUid` null, as when the reader failed, `ps` is all there is for every process.
- **What it cannot charge.** A child orphaned to launchd before it ends leaves its time with launchd, which cannot be read, and the kernel's own threads are in no process. Those are the gap between the sum of the cores here and the machine's total.

### What a refusal from Google means

`app-kit/server/google`, for an app's server: what a refusal from Google means, read the same way in every app. It takes the answer to a call made with a grant the app holds, whether the token came from Clerk or from the app's own Google sign-in: any Google API (Gmail, Calendar, Drive), or a refresh at Google's token endpoint. A sign-in's first exchange of its code is not one: Google answers `invalid_grant` there too, for a code that is stale or used, and the sign-in starts again. It has no React and no packages.

```ts
import { readGoogleResponse } from 'app-kit/server/google';

let response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
let refusal = response.ok ? null : await readGoogleResponse(response);
if (refusal?.kind === 'freshToken') {
  response = await fetch(url, { headers: { Authorization: `Bearer ${await freshToken()}` } });
  refusal = response.ok ? null : await readGoogleResponse(response, { tokenWasFresh: true });
}
```

| Google's answer | Reads as |
| --- | --- |
| The token endpoint's `invalid_grant`: revoked, expired (Testing mode ends a grant after about 7 days) or a changed password | `reconnect`, why `revoked` |
| A 403 with `insufficientPermissions` or `ACCESS_TOKEN_SCOPE_INSUFFICIENT`: the grant lacks the permission, usually a box left unticked on Google's consent screen | `reconnect`, why `missingAccess` |
| A 401 from an API | `freshToken`; with `tokenWasFresh`, `reconnect`, why `revoked` |
| `rateLimitExceeded`, `userRateLimitExceeded`, `quotaExceeded` or `RATE_LIMIT_EXCEEDED` (sent as a 403 as often as a 429), a 429, or a 500, 502, 503 or 504 | `later`, with `retryAfterMs` from Retry-After |
| Anything else: an API the Google Cloud project has not switched on (`accessNotConfigured`), a permission on the item itself, a 404, a 410 `fullSyncRequired`, the token endpoint's `invalid_client` | `failed` |

A permission is known to be missing only from Google's own answer, `missingAccess` above: the list of permissions Clerk reports for a token it holds has been seen to name one the grant no longer carries. Every reading carries Google's own `reason` and a one-line `message` for the log. Only answers with a recorded or Google-documented sample have a meaning; anything else reads as `failed` until one is recorded. What the person sees is the app's: its server sends the words with the status, a reconnect names the service ("Reconnect Google Calendar"), says how old what is shown is, and for `missingAccess` says to tick the box on Google's screen.

### Connecting a Google account

`app-kit/server/google/connect`, for an app's server: a person connects any number of Google accounts through the app's own OAuth client, for the scopes the app asks for and never for signing in. It is for an app that reads several accounts for one person, or an account they do not sign in with; one that needs only the account a person signs in with asks Clerk for its token instead. It stores nothing and has no packages.

```ts
import { googleConnection, GoogleConnectionError, missingScopes } from 'app-kit/server/google/connect';

const SCOPES = ['https://www.googleapis.com/auth/calendar.events'];
const google = googleConnection({ clientId, clientSecret, redirectAddress: 'https://app.example.com/api/google/connected' });

// The person presses Add, or Reconnect on an account the app has.
const { address, state, verifier } = google.start({ scopes: SCOPES }); // or { scopes: SCOPES, reconnect: account.email }
// Keep state and verifier for this person for a few minutes, where the page cannot read them, then redirect to address.

// Google sends them back with ?code=…&state=…, or ?error=access_denied when they said no.
const grant = await google.exchange({ code, verifier }); // only once state is the one kept, for the person signed in
const unticked = missingScopes(SCOPES, grant.scopes); // not empty: save nothing, say which box to tick, offer to connect again
await save({ id: grant.account.sub, email: grant.account.email, refreshToken: await sealing.seal(grant.refreshToken) });

// Later, with the refresh token opened: keep what comes back, since Google may send a new one.
const { accessToken, accessTokenEndsAt, refreshToken } = await google.refresh(saved);

// Disconnect: at Google first, then the app's own rows.
await google.revoke(saved);
```

- **Adding and reconnecting.** Adding always asks which account; reconnecting names the one the app has. Both ask for consent, since without it Google gives a refresh token only the first time. A person can still pick another account while reconnecting, so compare `grant.account.sub` with the account's: `sub` is its id at Google and never changes, and the email address, which can, is only its label. `openid` and `email` are always asked for beside the app's scopes, to name it.
- **Scopes left out.** Google's consent screen has a checkbox for each scope, so an account can connect without the one the app needs. `missingScopes(wanted, granted)` names those. A refresh's `scopes` is null when Google does not say, and then the ones the app has stand.
- **A time-limited grant.** `grantEndsAt` is when Google ends the grant however often it is refreshed, and null for the usual one with no limit. The exchange also writes a line for it, since it almost always means the Google Cloud project is still in Testing, where every connection ends after 7 days.
- **Several refreshes at once.** Refresh one account once at a time and keep its access token until `accessTokenEndsAt`. Google keeps 100 refresh tokens for each account and client and drops the oldest without a word.
- **Revoking ends more than one connection.** Google removes everything the account granted the whole Google Cloud project, so an app whose Google sign-in uses a client in the same project asks that person for consent again at their next sign-in.

Every refusal is thrown as a `GoogleConnectionError`. Its `message` is for the log, and neither it nor any line written here holds a token, a code, the verifier or the client secret; the words the person reads are the app's, chosen by its `kind`:

| `kind` | What happened | What the app does |
| --- | --- | --- |
| `reconnect` | The grant is gone: revoked at Google, expired, or the password changed | Keep what was last read, say how old it is, stop calling Google, offer Reconnect |
| `blockedByAdmin` | The account's Workspace admin blocks the app (`admin_policy_enforced`) | Say an admin has to allow it; reconnecting does not help. At a first connection Google says so on its own page |
| `startAgain` | The code was stale or used, or Google sent no refresh token | Offer to connect again |
| `later` | No answer within 20 seconds, a limit, or Google's own trouble | Try again, after `retryAfterMs` when it is there; a Disconnect keeps the account and says so |
| `failed` | Anything else, such as a wrong client secret | Log it: it is the app's set-up |

`revoke` counts a grant already gone at Google as ended, and throws for everything else that is not a yes. A test answers for Google by passing its own `fetch` as `googleConnection(client, { fetch, log })`. With the grant in hand, a refusal from Gmail, Calendar or Drive itself is read by `readGoogleResponse`, above.

### Sealing a saved secret

`app-kit/server/sealed`, for an app's server: a secret, such as a Google refresh token or a bank's key, encrypted before it is saved (AES-256-GCM), so the database, its backups and anyone who can only read it hold nothing usable.

```ts
import { sealer } from 'app-kit/server/sealed';

const sealing = await sealer(process.env.DATA_KEY!); // refuses one that is not 32 bytes in base64
const saved = await sealing.seal(refreshToken); // 'v1.…', a different text each time
const opened = await sealing.open(saved); // throws when it was sealed with another secret, or changed since
```

The sealing secret is 32 random bytes in base64, as `openssl rand -base64 32` prints them, kept in the server's settings and in 1Password and never in the database. Lost, nothing sealed with it opens again, and there is no changing it without opening and sealing every row. No message quotes a saved secret or the sealing secret.

### A demo Google account for videos

`app-kit google demo-reset <fixture file>` and `app-kit/server/google/demo`: a demo Google account set to a known inbox and calendar before an app's Google verification or demo video is recorded, so every run starts from the same state, mail the app itself sent last run included. Every message in the account's Inbox and Sent goes to Trash and every event on its primary calendar is deleted, then the file's messages and meetings are added:

```json
{
  "account": "demo@example.com",
  "mail": [{ "from": "Dana Ortiz <dana@example.com>", "subject": "Invoice 1042 is due Friday", "body": "Hi, the invoice is attached.", "minutesAgo": 40 }],
  "events": [{ "summary": "Logo review", "startsInMinutes": 1440, "minutes": 30 }]
}
```

A message is unread unless `"read": true`; a meeting starts at the quarter hour at or after its minutes from now. The reset acts only on the account its grant is for, refusing any other address, and one run at a time holds each account (`withDemoAccount(address, work)`). A recording holds the demo profile's lock (`withProfile`) from before its first reset to the end of its take instead, so a reset run by hand in another terminal during a recording is not stopped. Its grant is a demo-only one, never a Workspace service account, which can act as every person in the domain:

1. The owner makes a Google Cloud project of its own for demos, in the demo account's Workspace, with the Gmail and Google Calendar APIs on, an OAuth consent screen of type Internal (an Internal app's grant does not expire after 7 days), and a Desktop app OAuth client. If the Workspace admin console restricts Gmail or Calendar under Security, API controls, the demo app is marked Trusted there.
2. The client's id and secret go into a 1Password item in the agents vault, "Google demo grant demo at example.com" for demo@example.com (1Password refuses to read a reference with an @ in it), in fields `client id` and `client secret`.
3. `app-kit google demo-grant <address>`, in the owner's own terminal, opens Google's consent for `gmail.modify` and `calendar.events` in the demo account's own Chrome profile (`signedInProfileFolder(address)`, `~/.local/state/app-kit/demo-chrome/<address>`, the one its videos are recorded in, which this signs in to the demo account too), first recording that the profile stays signed in to google.com, so a grant that fails after the sign-in still leaves it guarded. The owner signs in as the demo account, allows it and quits Chrome; the refresh token goes into the item's `refresh token` field through 1Password's app, which asks once. Run by a thread it opens nothing and prints the line for the owner.

A grant Google no longer honors (revoked, the demo account's password changed, or unused for six months) stops the reset with Google's reason and the line to run the grant again.

What Google's reviewers look for in the verification video, from Google's pages as read on 2026-11-09 ([Demo Video](https://support.google.com/cloud/answer/13804565), [Prepare for verification](https://support.google.com/cloud/answer/13464321)):

- The complete OAuth consent screen, showing the exact scopes the app asks for, with its language setting at the bottom left set to English.
- The app as submitted, with its name and branding, and its whole flow from sign-in to each use: every scope's use shown in the app, every point where it calls a Google API, and every consent flow it has.
- The OAuth client ID readable in the address bar on the consent screen. Google's pages do not say so, but reviewers' emails ask for it, so the window is recorded wide enough for the whole address.
- Google shows the consent screen only the first time an account grants an app's Google Cloud project access ([OAuth 2.0 for web server applications](https://developers.google.com/identity/protocols/oauth2/web-server)). So the app's own reset revokes the demo account's grant to the app at `https://oauth2.googleapis.com/revoke`, which removes every scope it granted the project, for every client in it, and can take a while to take effect; the video run's consent step checks that a scope's wording is on screen, so a consent screen that did not show fails by name.
- Before verification Google shows its unverified-app screen before the consent screen ([Unverified apps](https://support.google.com/cloud/answer/7454865)); it is expected in every video recorded before then.

### The Postgres database

`app-kit/server/postgres`, for an app's server on Drizzle: one way to open its database, Railway's Postgres in production and PGlite, Postgres compiled to WebAssembly and run in the process, everywhere else. Each call takes the app's own schema and the folder drizzle-kit generates its migrations into, and brings the database up to date with Drizzle's migrator before it returns.

```ts
import { openDb } from 'app-kit/server/postgres';
import { join } from 'node:path';
import * as schema from './schema';

// On Railway the URL is required: without it the server would run on a folder in its container, which the next
// deploy throws away. Elsewhere a folder keeps the laptop's data.
const location = process.env.DATABASE_URL || (process.env.RAILWAY_ENVIRONMENT_NAME ? undefined : '.data/db');
if (!location) throw new Error('DATABASE_URL is not set: give this service a reference to the Postgres service');

export const db = await openDb(location, {
  schema,
  migrationsFolder: join(import.meta.dir, '../drizzle'),
});
```

| `openDb(location, ...)` with | Opens |
| --- | --- |
| A `postgres://` or `postgresql://` URL, such as Railway's `DATABASE_URL` | A Postgres server, through postgres-js |
| A folder | PGlite kept on disk in that folder, for local use, making the folder and any missing folders above it, readable only by the account |
| `:memory:` | PGlite in memory, gone when it closes |

An empty location is refused, never read as a folder. Each open logs one line naming what it opened, `database: opened Postgres at <host>/<database>, migrated` or `database: opened PGlite in <folder>, migrated`, never the password, so a deploy log shows which database the server is on. Every database it gives has `close()`, which ends the connection or shuts PGlite down; an open whose migration fails closes it before it throws. Migrations are only ever drizzle-kit's: `bunx drizzle-kit generate` writes them from the schema, and the next open runs them, on Railway as on the laptop. Drizzle applies the pending ones in one transaction and takes no lock, so two instances opening the same database at once can both try a pending migration: one applies it, the other fails to start with nothing half done, and its restart finds the migration applied. An app run as one Railway instance never meets this.

In tests, `openTestDb({ schema, migrationsFolder })` gives an empty, migrated in-memory database, one per call. Migrating takes most of a second, so the first call in a test process migrates one database and keeps its files, and every later call for the same folder starts from a copy of them. Each one holds a few hundred megabytes, and `bun test` runs every file in one process, so a test file closes them all after each test:

```ts
import { afterEach, test } from 'bun:test';
import { closeTestDbs, openTestDb } from 'app-kit/server/postgres';

afterEach(closeTestDbs);

test('records a visit', async () => {
  const db = await openTestDb({ schema, migrationsFolder });
  // ...
});
```

Needs `drizzle-orm` 0.45, `@electric-sql/pglite` 0.5 and `postgres` 3.4, which the kit names as optional peers, so an app without a database installs none of them. An app that uses it installs all three as dependencies, not dev dependencies, whichever database it opens: the one module imports both drivers, so a server that opens only Railway's Postgres still loads PGlite at start, and one on PGlite still loads `postgres`.

An app with tests also installs `@electric-sql/pglite-prepopulatedfs`, PGlite's ready-made empty database, as a dev dependency at exactly its `@electric-sql/pglite` version, and moves the two together. The first test database in a process, each `:memory:` open, and the first open of a folder that holds no database yet start from it instead of making an empty database, which takes about four times the processor time, 1.6 to 1.9 seconds on a Mac, and which a busy machine stretched past a test set-up's 15 seconds. PGlite promises the ready-made database works only with its own version, so without the package, or at another version, they make one as before and log once why, `PGlite: making an empty database, since @electric-sql/pglite-prepopulatedfs is not installed; add @electric-sql/pglite-prepopulatedfs 0.5.8 as a dev dependency to start from PGlite’s ready-made one`. The ready-made database runs in UTC. Under `bun test`, which runs in UTC, a made one does too, so tests see no change; a `:memory:` open or a new folder outside tests on PGlite below 0.5.12 moves from the machine's fixed offset to UTC, which 0.5.12 and later give either way, as Railway's Postgres runs.

### Several people who own one account as equals

`app-kit/server/equal-owners` lets two or more people own one account in an app, each with their own sign-in, so nobody shares a password and nobody is the main account holder. It is for any people: roommates, brothers, business partners, friends planning a trip. An account is whatever they share, all of the app or one thing in it. An app that serves one person per sign-in needs none of this.

What it holds every app to:

- **All owners are alike.** Nothing says who started the account, and no owner can remove another, however many agree.
- **Joining takes everyone.** An owner invites an email address, every other owner agrees, and the person signed in with that address, verified, accepts. It is not a link or a code, since whoever opened a forwarded one would be an owner for good.
- **Deleting can be put back** for 30 days (`keepDays`), and an account is one of two kinds, set when it starts and never changed. `for everyone`, the usual one: what one owner deletes is deleted for all, and any of them can put it back. `for yourself`: it is deleted for whoever deleted it and stays for the others, and it is erased only once every owner has deleted it and each one's 30 days are over.
- **Closing takes every owner's yes.** Then all of it is erased at once.
- **Anyone can leave** at any time with a full copy, deleted items that can still be put back included, in a new account of their own. The others carry on in the old one, and a later change to either never reaches the other.

It has no screens, sends no email and keeps no history of changes: those are the app's. The app's tables hang off the account, never off a person:

```ts
// The app's schema, with the kit's four tables beside its own.
import { boolean, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import { sharedAccounts } from 'app-kit/server/equal-owners/table';
export { sharedAccounts, sharedDeletions, sharedInvitations, sharedOwners } from 'app-kit/server/equal-owners/table';

const accountId = () => uuid('account_id').notNull().references(() => sharedAccounts.id, { onDelete: 'cascade' });

export const lists = pgTable('lists', {
  accountId: accountId().primaryKey(),
  name: text('name').notNull(),
});

export const items = pgTable(
  'items',
  {
    accountId: accountId(),
    id: text('id').notNull(),
    words: text('words').notNull(),
    done: boolean('done').notNull().default(false),
    changedBy: text('changed_by').notNull(),
  },
  (table) => [primaryKey({ columns: [table.accountId, table.id] })],
);
```

`bunx drizzle-kit generate` then writes them into the app's own migrations, and `openDb` runs them.

```ts
// The equal owners, with the three things only the app can do: copy, erase, and what closing needs first.
import { and, eq, getTableColumns, inArray, sql } from 'drizzle-orm';
import { equalOwners } from 'app-kit/server/equal-owners';
import { db } from './db';
import { items, lists } from './schema';
import { verifiedEmailsOf } from './sign-in';

export const shared = equalOwners({
  db,
  // With Clerk, clerkVerifiedEmails from app-kit/authentication/clerk/server.
  verifiedEmailsOf,
  // Every row of each table, with the new account's id in place of the old one's.
  copy: async (tx, { from, to }) => {
    const accountId = sql<string>`${to}::uuid`.as('account_id');
    await tx.insert(lists).select(tx.select({ ...getTableColumns(lists), accountId }).from(lists).where(eq(lists.accountId, from)));
    await tx.insert(items).select(tx.select({ ...getTableColumns(items), accountId }).from(items).where(eq(items.accountId, from)));
  },
  eraseItems: (tx, accountId, itemIds) => tx.delete(items).where(and(eq(items.accountId, accountId), inArray(items.id, itemIds))),
  // An app with a paid plan ends it here. A throw keeps the account open.
  beforeClose: async () => {},
});
```

```ts
// The app's routes: who is asking always comes from the session, and every write holds the account first.
import { Hono } from 'hono';
import { and, eq } from 'drizzle-orm';
import { db } from './db';
import { items, lists } from './schema';
import { shared } from './shared';
import { personOf } from './sign-in';

export const api = new Hono();
const none = { error: 'There is no such list of yours.' };

api.post('/api/lists', async (c) => {
  const { name } = await c.req.json<{ name: string }>();
  const id = await db.transaction(async (tx) => {
    const accountId = await shared.start(tx, personOf(c));
    await tx.insert(lists).values({ accountId, name });
    return accountId;
  });
  return c.json({ id });
});

api.get('/api/lists', async (c) => c.json(await shared.accountsOf(personOf(c))));

// What is deleted is hidden from the list, and shown beside it while it can be put back.
api.get('/api/lists/:id', async (c) => {
  const id = c.req.param('id');
  const deleted = await shared.deleted(id, personOf(c));
  if (!deleted) return c.json(none, 404);
  const hidden = new Set(deleted.map((item) => item.itemId));
  const [list] = await db.select().from(lists).where(eq(lists.accountId, id));
  const all = await db.select().from(items).where(eq(items.accountId, id)).orderBy(items.id);
  return c.json({
    name: list?.name,
    owners: await shared.owners(id, personOf(c)),
    invitations: await shared.invitations(id, personOf(c)),
    closing: await shared.closing(id, personOf(c)),
    items: all.filter((item) => !hidden.has(item.id)),
    deleted: deleted.filter((item) => Date.parse(item.endsAt) > Date.now()),
  });
});

api.put('/api/lists/:id/items/:item', async (c) => {
  const [accountId, id, changedBy] = [c.req.param('id'), c.req.param('item'), personOf(c)];
  const { words, done } = await c.req.json<{ words: string; done: boolean }>();
  const written = await db.transaction(async (tx) => {
    if (!(await shared.hold(tx, accountId, changedBy))) return false;
    // An edit from a page that still showed it would be hidden, and erased with the item.
    if ((await shared.deleted(accountId, changedBy, tx))!.some((item) => item.itemId === id)) return 'deleted';
    await tx.insert(items).values({ accountId, id, words, done, changedBy }).onConflictDoUpdate({ target: [items.accountId, items.id], set: { words, done, changedBy } });
    return true;
  });
  if (written === 'deleted') return c.json({ error: 'It was deleted. Put it back to change it.' }, 409);
  return written ? c.body(null, 204) : c.json(none, 404);
});

// Never a delete of the app's own row: the kit's clock asks for that once its time is up.
api.delete('/api/lists/:id/items/:item', async (c) => {
  const [accountId, id] = [c.req.param('id'), c.req.param('item')];
  const removed = await db.transaction(async (tx) => {
    if (!(await shared.hold(tx, accountId, personOf(c)))) return false;
    // Only what is there: a deletion of nothing would hide an item made later under the same id.
    const [item] = await tx.select({ id: items.id }).from(items).where(and(eq(items.accountId, accountId), eq(items.id, id)));
    return item ? shared.remove(tx, accountId, personOf(c), id) : false;
  });
  return removed ? c.body(null, 204) : c.json({ error: 'There is no such item on a list of yours.' }, 404);
});

api.post('/api/lists/:id/items/:item/put-back', async (c) => {
  const back = await db.transaction((tx) => shared.putBack(tx, c.req.param('id'), personOf(c), c.req.param('item')));
  return back ? c.body(null, 204) : c.json({ error: 'It is not deleted, or its days are over.' }, 404);
});

api.post('/api/lists/:id/invitations', async (c) => {
  const { email } = await c.req.json<{ email: string }>();
  const invitation = await shared.invite(c.req.param('id'), personOf(c), email).catch((error: unknown) => {
    if (error instanceof RangeError) return 'not an address' as const;
    throw error;
  });
  if (invitation === 'not an address') return c.json({ error: 'Type one email address.' }, 400);
  return invitation ? c.json(invitation) : c.json(none, 404);
});

const answer = (did: boolean) => (did ? ({ status: 204 } as const) : ({ status: 404 } as const));
api.post('/api/invitations/:id/agree', async (c) => c.body(null, answer(await shared.agree(c.req.param('id'), personOf(c)))));
api.post('/api/invitations/:id/withdraw', async (c) => c.body(null, answer(await shared.withdraw(c.req.param('id'), personOf(c)))));
api.post('/api/invitations/:id/decline', async (c) => c.body(null, answer(await shared.decline(c.req.param('id'), personOf(c)))));
api.get('/api/invitations', async (c) => c.json(await shared.invitedTo(personOf(c))));
api.post('/api/invitations/:id/accept', async (c) => {
  const id = await shared.accept(c.req.param('id'), personOf(c));
  return id ? c.json({ id }) : c.json({ error: 'That invitation is no longer open.' }, 404);
});

api.post('/api/lists/:id/leave', async (c) => {
  const left = await shared.leave(c.req.param('id'), personOf(c));
  if (left === 'alone') return c.json({ error: 'Nobody else has this list. You can close it.' }, 409);
  return left ? c.json(left) : c.json(none, 404);
});
api.post('/api/lists/:id/close', async (c) => {
  const state = await shared.close(c.req.param('id'), personOf(c));
  return state ? c.json({ state }) : c.json(none, 404);
});
api.post('/api/lists/:id/keep-open', async (c) => c.body(null, answer(await shared.keepOpen(c.req.param('id'), personOf(c)))));
```

The server's `listen` stops the clock with the database: `onStop: async () => { await shared.stop(); await db.close(); }`.

What the app has to do, since the kit cannot do it for it:

- **Hold before every write.** `hold(tx, accountId, personId)` comes first in the write's transaction. It answers whether the person owns the account and holds the account until the transaction ends, so a write is either in the copy a leaving owner takes or refused to them. `remove` and `putBack` hold it themselves. A transaction holds one account, never two, or two of them could wait on each other. Reads ask `owns`. A read made inside a transaction is given it as its last argument, `owns(accountId, personId, tx)`, as the write above does with `deleted`: without it, it waits for a second connection to the database, and on PGlite waits forever.
- **Delete only through `remove`,** after checking the item is there, as the route above does. A row the app deletes itself is gone for every owner at once, with nothing to put back. An app that kept its own deleted mark on an item drops it for the kit's: a mark on the shared row would delete the item for everyone in an account that is `for yourself`. `deleted` gives everything to hide from a person; past its `endsAt` an item stays hidden and cannot be put back, though the clock may take up to an hour to erase it, or, in an account that is `for yourself`, until the others have deleted it too. An edit to a deleted item is refused, as the route above does, or it would be hidden with it.
- **Say what joining means, beside Accept.** `invitedTo` gives `deleting`. `for everyone`: "You will own this together. What one of you deletes is deleted for everyone, and can be put back for 30 days. Nobody can remove you, closing it takes all of you, and you can leave with a copy of everything." `for yourself`: "You will own this together. What you delete stays for the others. Nobody can remove you, closing it takes all of you, and you can leave with a copy of everything."
- **Test that the copy holds everything.** Every table that hangs off the account is copied, and a table added later joins it. `insert ... select` takes every column, one added later included, and no account is too large for it, where rows read and written back in one statement fail past 65,535 values. Anything tied to the account's id, such as content sealed for it, is opened and sealed again. When the items cannot keep their ids, `copy` gives back a `Map` from each item's old id to its new one, or what was deleted would be live again in the copy.
- **Files outside the database.** `copy` gives each file a copy of its own, or one side's erasing would take the other's. `eraseItems` and `beforeClose` run before the change is saved, so a file is deleted only after: note it in a table in the same transaction, and delete it from there.
- **Settings and billing belong to the account; notices go to each owner.** Either of two owners can change the card or end the plan. When the owner whose card pays leaves, ask for a new card or end the plan. A notice goes to everyone `owners` gives, at their own address and by their own choices.
- **Show who did what** from the app's own rows (`changedBy` above) and `deletedBy`. In an account that is `for yourself`, the kit tells nobody what another owner deleted. Anything else owners see of each other, such as when a device was last used, is the app's to show or not.
- **Edits are not held back.** An owner can still empty an item rather than delete it. An app where that matters keeps earlier versions.
- **Being invited does not let anyone into the app.** An app with an invited list (Invited only, above) still refuses an address that is not on it.
- **Someone closing their sign-in** leaves each account they share, then closes the copies and their other accounts. A person who is gone but still an owner would hold up every later yes.
- **An account for each person at first sign-in**, for an app where everyone has one, is made under a lock on the person, so two requests at once make one:

```ts
// The account a person has, or a new one of their own the first time they are here.
import { sql } from 'drizzle-orm';
import { db } from './db';
import { shared } from './shared';

export const accountFor = (personId: string) =>
  db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${personId}, 0))`);
    const [mine] = await shared.accountsOf(personId, tx);
    return mine?.id ?? (await shared.start(tx, personId));
  });
```

When one owner of several stops answering, the others cannot close the account or add anyone, and cannot remove them. One of them leaves with a copy and invites the rest into it.

An app that already has people gives each of them an account, in three steps. Add the kit's tables and a nullable `account_id` to the app's own, and generate that migration. Then `bunx drizzle-kit generate --custom --name an_account_each`, with this in it, for a table `notes` whose rows are a person's:

```sql
-- One account for each person with notes, theirs alone, and their notes in it.
WITH people AS MATERIALIZED (
  SELECT person_id, gen_random_uuid() AS account_id FROM (SELECT DISTINCT person_id FROM notes) AS everyone
), accounts AS (
  INSERT INTO shared_accounts (id) SELECT account_id FROM people
)
INSERT INTO shared_owners (account_id, person_id) SELECT account_id, person_id FROM people;
--> statement-breakpoint
UPDATE notes SET account_id = shared_owners.account_id FROM shared_owners WHERE shared_owners.person_id = notes.person_id;
```

Then make `account_id` not null, drop `person_id` or keep it as who wrote the note, and generate that. The three go out together, in one deploy.

Clerk's organizations are not used for this: the role that creates one must be able to remove its members and delete it (https://clerk.com/docs/guides/organizations/control-access/roles-and-permissions, read 2026-12-28), and who belongs would be kept at Clerk while the content is in the app's database, so leaving with a copy could not be one step.

`test/equal-owners.test.ts` holds the rules on Postgres, and `test/equal-owners-readme.test.ts` runs the blocks above as they are, with two and then three people signed in through Clerk's own middleware. Needs `hono` for the routes and the Postgres piece's drizzle-orm.

### Reading Amazon's order pages

`app-kit/amazon-orders`, kept in `server/amazon-orders/`, for a server or a tool that holds Amazon's order pages: the page's HTML goes in and orders come out, read the same way everywhere, so a change at Amazon is fixed once. It fetches nothing: Amazon has no API and only the person's own browser can get these pages, so `ordersPath` and `orderDetailsPath` say what to ask Amazon for, and whoever asks hands the answer over as text.

```ts
import { orderDetailsPath, ordersPath, readOrderPage, readOrders } from 'app-kit/amazon-orders';

const page = await pageFromTheBrowser(ordersPath('months-3', 0));
for (const order of readOrders(page)) {
  // A card names a few products. A grocery order's own page has every line, with its count, weight, price and what it replaced.
  const { orderedOn, lines } = readOrderPage(await pageFromTheBrowser(orderDetailsPath(order.orderNumber)));
}
```

| Export | What it gives |
| --- | --- |
| `readOrders(html)` | One page of order history as `Order[]`: `orderNumber`, `placed` (Amazon's "Order placed" as an ISO date, or null, which for an evening order can be the next day), `inStore` (bought in a Whole Foods Market store), `deliveredOn` (the day the card says it was delivered, as an ISO date, when it names exactly one: with no year, the first that does not put it before the order was made; null for "today" and "yesterday", whose day depends on a time zone, and for a regular order shipped in parts on several days), `total` (dollars or null), `status` (Amazon's own delivery line, whole, the first on a card with several, such as "Delivered October 18", "Delivered today", "Arriving tomorrow by 8 PM", "Now arriving January 2 - January 3", "Out for delivery", "Cancelled" or "Refunded", or null), `items`, `moreItems`, the products the card counted and did not name, and `packages`, each an `OrderPackage`: `line` (Amazon's line for that package, or, when none reads as a delivery line, the words it marks there as they are, or null), `stillComing` (whether that line says it is on its way; false for a line not known too) and its own `items`. An order sent in parts can have the status "Delivered" with a part still to come, so go by `packages` for what is on its way. A page with no order cards, such as a sign-in page, reads as none. |
| `readOrderPage(html)` | One order's own page as `OrderPage`: `orderedOn`, the day it was made ("Ordered September 10, 2026") or bought ("Purchased on Wednesday, February 18, 2026"), or null; `inStore`, true for an in-store receipt; and `lines`, each an `OrderLine`: `asin` (null for a receipt line with no product link, such as loose produce), `name`, `store`, `count` (what came), `weight` (as printed, such as "0.50 lb", when the line is priced by weight, else null), `priceCents` (the line's own total, after promotions and less any out-of-stock credit) and `replaces` (the product it was delivered in place of). A line out of stock in full is kept at count 0 and price 0, so a reader that saved it from the order list knows it never came; one partly filled has the count that came. A regular order's page reads as no lines: `readRegularOrderPrices` reads it. |
| `readRegularOrderPrices(html)` | What each item of a regular order cost, from the order's own page, as `RegularOrderPrice[]`: `asin`, `quantity` and `unitCents`, the price of one in cents, before tax and any discount on the whole order. An item whose product number, price or quantity cannot be read plainly is left out. An item Amazon cancelled is still listed at its price, so take whether it came from the order list. A grocery order's page, a receipt and a page that is not an order's read as none. |
| `readOrderDetails(html)` | The products on one order's page that came and have a product number, as `OrderItem[]`: `asin`, `name` and `store`, each once: `readOrderPage`'s lines without their counts and prices. |
| `ordersPath(period, page)`, `orderDetailsPath(orderNumber)` | The address on amazon.com of each page. The history is asked for in the clear, through the page's own fallback for when its decryption library is missing. An in-store order's card links to another address; Amazon answers this one by sending it to the receipt. |
| `PERIODS` | The periods the history filters by: `last30`, `months-3`, then this year and the twelve before it, worked out when the module loads. |
| `parse`, `textOf`, `dollars`, `onePriceCents`, `isoDate`, `shownSignedOut` | What the readers read a page with, for another reader of Amazon's pages: whether a parsed page was shown to someone not signed in, a page to search with `querySelector` and `querySelectorAll`, with its scripts and styles dropped, an element's text with its whitespace collapsed, "$5.97" as a number, the one price an element shows in cents or null when it shows a range, two prices or anything else, "Oct 17, 2026" as "2026-10-17". |
| `STORES`, `STORE_NAMES`, `storeOfBrand`, `Store` | Amazon's three stores by the names people see (Amazon Fresh, Whole Foods Market, Amazon), and the store for a brand id in Amazon's addresses. |

- **What never comes out.** A details page also holds the delivery address, the card's last digits and products Amazon recommends. The readers read item rows only, so none of them reaches an answer, but the HTML itself holds them: a server keeps what is read and discards the page, and logs no part of it.
- **A page sent to a server.** Reading fetches nothing a page names and runs nothing in it, since a page is parsed into a template, which is never attached to a document. A test holds that with a page full of preload links, stylesheets, frames and scripts pointed at a server of its own. The size of a page a server accepts is the server's to limit: the largest real order page recorded is about 1 MB and reads in about 350 ms, and a page nested tens of thousands of levels deep throws a RangeError, which the server catches as it would any page it cannot read.

Needs `happy-dom` 21, which the kit names as an optional peer, so an app that does not take this part installs none of it. An app that does installs it as a dependency, since its server loads it to read a page. This import name has no folder in it because a tool on a person's own Mac takes it as a server does.

### Reading an Amazon cart page

`app-kit/amazon-cart`, kept in `server/amazon-cart/`, reads one store's cart page the way `app-kit/amazon-orders` reads order pages: the page's HTML goes in, the cart's lines come out, and nothing is fetched. `cartPath(store)` says what to ask Amazon for. It reads with `app-kit/amazon-orders`' `parse`, so it needs `happy-dom` the same way, and takes its `Store` names from there.

```ts
import { cartPath, NotTheCart, readCart } from 'app-kit/amazon-cart';

const page = await pageFromTheBrowser(cartPath('Amazon Fresh'));
try {
  const cart = readCart(page, 'Amazon Fresh');
  // cart.lines: what is in the cart now; an empty list is a cart with nothing in it.
  // cart.subtotal and cart.freeDelivery: a grocery cart's total and whether its delivery is free yet, each null when unsure.
} catch (error) {
  if (!(error instanceof NotTheCart)) throw error;
  // A grocery cart that may be empty, as after a checkout: an add may go ahead, but do not say the cart is empty.
  if (error.kind === 'may-be-empty') return addTheFirst();
  // Not the cart: say nothing about what is in it, and log error.kind and error.message.
}
```

| Export | What it gives |
| --- | --- |
| `readCart(html, store)` | The store's cart as `Cart`: `store`, `lines` (each `asin`, `name`, `price` in dollars or null, `quantity` and `lineId`, Amazon's id for the line), `items`, Amazon's own count of the items, which can differ from the lines' quantities added up, `url`, the cart's address, where the person checks out, `subtotal`, a grocery cart's total in dollars after Amazon's item discounts, and `freeDelivery`, a grocery cart's `{ at, reached }`: the subtotal its delivery is free from and whether the cart has reached it. "Buy it again" suggestions, saved-for-later items and the other stores' carts shown on the same page are not lines. |
| `NotTheCart` | What `readCart` throws for a page that is not that store's cart, so it never reads as an empty cart: `kind` is `signed-out` when Amazon showed the page to someone not signed in, `may-be-empty` for a signed-in grocery cart page with no checkout box and no cart line, which may be its cart with nothing in it, and `not-this-cart` for anything else (another store's cart, a page refusing the request, a change at Amazon, including a cart Amazon counts items in with no line the reader knows), with `store` and a message giving the reason. |
| `cartPath(store)` | The address on amazon.com of the store's cart page: each grocery store has its own, and regular Amazon's shows the grocery carts collapsed. |
| `Cart`, `CartLine`, `FreeDelivery`, `NotTheCartKind` | The types. `Cart`'s `subtotal` and `freeDelivery` are optional, so a cart built elsewhere still types; `readCart` always gives both. |

- **How a page is known as the store's cart.** A grocery cart page (Amazon Fresh, Whole Foods Market) has one expanded grocery cart whose checkout box names the store's brand id; regular Amazon's has its active cart; and a header reading "Hello, sign in" is a signed-out page, whatever else it holds. These marks are read from real pages, recorded on 2026-10-22, 2026-11-05 and 2026-11-16.
- **An empty grocery cart has never been recorded.** Whether its page keeps the checkout box naming the store is unknown. If it does, it reads as a cart with no lines; if not, `readCart` throws `NotTheCart` with the kind `may-be-empty`, rather than guessing that the cart is empty, and the app chooses: an add can take it as empty, since the cart read after it must show the line, while telling the person what is in the cart should say it could not be read and may be empty. A page counts as one only when it has the frame every recorded grocery cart page has (`#sc-cart-above-actions`), which no regular cart page has, and shows no cart line, of that store or another. A signed-in empty regular cart has not been recorded either: signed out, its active cart is there, empty, so it is expected to read as a cart with no lines. `test/fixtures/amazon-cart/README.md` keeps what is known and how to record the rest.
- **A subtotal and free delivery are null rather than a guess.** Both are read only inside the open grocery cart's checkout box, since regular Amazon's page carries each collapsed grocery cart's box too. `subtotal` is null when the box shows none, as on an empty cart. `freeDelivery` is null when the box has no free-delivery amount (delivery that is never free, for someone without Amazon's grocery delivery subscription) and when its numbers disagree: it counts only when the progress bar is full and the amount is at or below the subtotal, or the bar is short, the amount is above the subtotal, and the bar is the subtotal's share of the amount and could not be read as the dollars still to go. Only full bars have been recorded. Regular Amazon's cart gives null for both: its own total has not been recorded in a fixture yet.
- **What never comes out.** A cart page's header holds the person's name and delivery town; the reader reads the cart's lines, counts and totals only. A server keeps what is read and discards the page.

### Adding to an Amazon cart

`app-kit/amazon-cart` also reads a product's page into the one request Amazon's own add button makes for one of it, for the person's own browser to send with its cookies. Nothing here sends it: a server reads the page the browser fetched, and hands the request back to the browser, which checks it against the never-sent list (`extension/worker/amazon-never-sent.js`) and posts it as given.

```ts
import { addRequest, NotTheProduct, productPath, readGroceryAddAnswer } from 'app-kit/amazon-cart';

const page = await pageFromTheBrowser(productPath(asin, 'Whole Foods Market'));
try {
  const request = addRequest(page, asin, 'Whole Foods Market');
  if ('notForSale' in request) return { added: false, reason: request.notForSale };
  for (let added = 0; added < quantity; added++) {
    const answer = await postFromTheBrowser(request.path, request.body, request.headers);
    if (!readGroceryAddAnswer(answer, asin)) break; // Not confirmed: post no more.
  }
  // Read the cart after (cartPath, readCart) to say how many are in it.
} catch (error) {
  if (!(error instanceof NotTheProduct)) throw error;
  // Not the product's page: send nothing, and log error.kind and error.message.
}
```

| Export | What it gives |
| --- | --- |
| `productPath(asin, store)` | The address on amazon.com of the product's page as the store sells it: each grocery store's has its brand id, regular Amazon's is the bare product page. |
| `addRequest(html, asin, store)` | `{ path, body, headers }`, the POST that adds one, or `{ notForSale }` with the reason in plain words ("Whole Foods Market does not sell it right now", "Amazon sells it only through Amazon Fresh or Whole Foods Market"). A grocery store's add is its button's own data, posted as JSON to `/alm/addtofreshcart`. Regular Amazon's is the add form's token, client name, product and offer with a quantity of one, posted form-encoded to `/cart/add-to-cart?ref=dp_start-bbf_1_glance`, never to the form's own address, which also takes Buy Now. |
| `productPrice(html, asin)` | What regular Amazon asks for one of the product today, in cents, from its page at `productPath(asin, 'Amazon')`, or null when the page shows no price of its own plainly. |
| `NotTheProduct` | What `addRequest` and `productPrice` throw for a page that is not the product's page, so nothing is sent from it: `kind` is `signed-out` when Amazon showed the page to someone not signed in, and `not-this-product` for anything else (another product's page, a page refusing the request, an add button or form naming another product, and for an add a form with no token), with `asin`, `store` and a message giving the reason. |
| `readGroceryAddAnswer(text, asin)` | What Amazon answered a grocery store's add, from the text that came back: `{ quantity, amountInCart }`, how many of the product are now in the cart and Amazon's words for it ("2 in cart"), or null when the answer does not confirm the add. It confirms one only when it says the add succeeded and lists the product with a quantity, so a sign-in page, an error and an answer not recorded are null. Regular Amazon answers its add with a page, which this does not read. |
| `AddRequest`, `NotTheProductKind`, `GroceryAddAnswer` | The types. |

- **How a page is known as the product's page.** Its canonical link ends in the product number, on every product page recorded on 2026-10-22 and 2026-11-05, a store's page of a product it does not sell included, which has neither add button nor form. A signed-out product page has the whole add form, so a header reading "Hello, sign in" is checked first.
- **Another store's offer is never posted for the store asked.** Recorded on 2026-11-05: an Amazon Fresh product's page on regular Amazon offers it for delivery with a form that fills a grocery cart (its `cartType` is `LOCAL_MARKET`) and for pickup with Whole Foods Market's button. So regular Amazon's add refuses a form with a cart type, and a grocery add refuses a button naming another store, saying which store sells it.
- **A price is null rather than a guess.** `productPrice` reads only the product's own price block (`#corePriceDisplay_desktop_feature_div`), and in it the price of buying the product once, new: never the Subscribe & Save price beside it, the list price, the price per ounce or another product's. It is null when regular Amazon has no offer to add (unavailable, a choice of other sellers only, or sold only through Amazon Fresh or Whole Foods Market), for a price range, for a page whose price blocks are marked as only Subscribe & Save or used, and when the price differs from the one the page's own add form names. Another seller's offer that Amazon's add button adds counts, since it is what the person would pay. No page with a range, a used offer or nothing to buy has been recorded, so those are null by the rule and not from a recording, and a used offer on a page that marks no way to buy would read as the price.
- **One at a time.** The grocery button adds one per press, so a quantity is that many posts of the same request, each sent only once `readGroceryAddAnswer` confirmed the one before, stopping at the first it does not; reading the cart before and after says how many went in.

### Searching an Amazon store

`app-kit/amazon-search`, kept in `server/amazon-search/`, reads one store's search page (Amazon Fresh, Whole Foods Market or regular Amazon) the way `app-kit/amazon-cart` reads a cart page: the page's HTML goes in, the results come out, and nothing is fetched. It needs `happy-dom` the same way, and takes its `Store` names from `app-kit/amazon-orders`.

```ts
import { NotTheSearch, readSearch, searchPath } from 'app-kit/amazon-search';

const page = await pageFromTheBrowser(searchPath('Amazon Fresh', 'greek yogurt'));
try {
  const results = readSearch(page, 'Amazon Fresh');
  // An empty list is Amazon's own "No results" page: the store has nothing for those words.
  const toOffer = results.filter((result) => result.canAdd && !result.sponsored);
} catch (error) {
  if (!(error instanceof NotTheSearch)) throw error;
  // signed-out: ask the person to sign in to Amazon. Anything else: say the search failed, never that nothing was found,
  // and log error.kind and error.message.
}
```

| Export | What it gives |
| --- | --- |
| `searchPath(store, query)` | The address on amazon.com of the store's search for those words, each grocery store in its own department. |
| `readSearch(html, store)` | The results in Amazon's order, each `asin`, `name`, `price` in dollars or null, `unitPrice` ("$0.22 / ounce") or null, `purchased`, the month in Amazon's "Purchased Sep 2026" note when the person bought it before, `sponsored`, whether it is an ad, `canAdd`, whether it has an add button, which Amazon shows only when the store sells it now, `picture`, the id of the product's picture or null, and `rating`, its `stars` (0 to 5) and the `count` of ratings they come from, or null unless both were read. A result whose name cannot be read is left out. An empty list is Amazon's own "No results" page and nothing else. |
| `NotTheSearch` | What `readSearch` throws for a page that is not that store's search, so it never reads as no results: `kind` is `signed-out` when Amazon showed the page to someone not signed in, and `not-this-search` for anything else (another store's search, a page refusing the request, a change at Amazon, including a page with no result the reader knows that does not say there are none), with `store` and a message giving the reason. |
| `SearchResult`, `NotTheSearchKind` | The types. |

A result's picture is an id, never an address, so no address from an Amazon page reaches an app's own page. `app-kit/amazon-search/picture` makes the address, and is a name of its own because a page can import it: it imports nothing, where `app-kit/amazon-search` would bring `happy-dom` into the browser's bundle (a type from there, with `import type`, brings nothing).

```tsx
import type { SearchResult } from 'app-kit/amazon-search';
import { pictureUrl } from 'app-kit/amazon-search/picture';

const Picture = ({ result }: { result: SearchResult }) => (result.picture ? <img src={pictureUrl(result.picture, 320)} alt={result.name} /> : null);
```

| Export | What it gives |
| --- | --- |
| `pictureUrl(id, size)` | The picture's address on Amazon's picture server, its longest side `size` pixels. It throws on an id that is not letters, digits, `+`, `-` and `_` alone, and on a size that is not a whole number of at least 1. The browser that shows it asks Amazon's server for it. |
| `isPictureId(id)` | Whether `pictureUrl` takes an id, for one that comes from anywhere but `readSearch`, such as a saved one. |

- **How a page is known as the store's search.** The search box in its header has the store's department selected, on all 11 search pages recorded from 2026-10-22 to 2026-12-20, and a header reading "Hello, sign in" is a signed-out page, whatever else it holds. `test/fixtures/amazon-search/README.md` keeps what is known and what has not been recorded.
- **Results can be ads alone.** A search that matches little can answer with sponsored results and no "No results" message: Amazon Fresh did for a real word beside a made-up one, and regular Amazon did for made-up words. A caller that wants only what Amazon found leaves the `sponsored` ones out.
- **What never comes out.** A search page's header holds the person's name and delivery town; only the results are read. A server keeps what is read and discards the page.

## look/: the two looks

`app-kit/look`: the only owner of the looks' values, plain TypeScript with no packages, which `lookTheme` (web), the copied `look.css` (extension) and the Swift package's tokens all take from. `CONSOLE` holds the console look's colors, light and dark; `plainColors({ accent, background })` the plain look's, with `DEFAULT_ACCENT`, Beeline's blue, as info and `DEFAULT_BACKGROUND`'s paper and highlight unless the app gives its own, the lines mixed from the paper toward the text by `PLAIN_LINE_MIX`, and an error naming each tone that `unreadable` finds under `READABLE`, 4.5 to 1, on the paper or the highlight; `PLAIN_SIZES` and `CONSOLE_SIZES` the sizes, and `BOOK_SIZES` the plain look's book face sizes, a work's title and reading text, which the Swift copy leaves out; `FONTS` the typefaces, with `book` the book face. A change to a value here changes every surface at once: the extension's copy at its next `app-kit extension copy`, and the Swift copy by hand in `swift/menu-bar/Sources/MenuBarTheme/Tokens.swift`, which `test/look-swift.test.ts` fails until it matches.

## icons/: one drawing, every icon

`app-kit icons render` draws every icon an app ships from the drawings it commits, so no app keeps an icon script of its own. An app commits its drawings in one folder, `design/icon` by default:

- `app-icon.svg`, 1024 square, with its tile on Apple's macOS grid: an 824 rounded square at 100, with a corner radius near 186, and see-through around it. The Mac's icons are this drawing as it is; drawn on that grid, macOS 26 and later show it without the grey plate they put under an icon of another shape. The iPhone's icons and the Apple touch icon are its tile alone, its corners filled in the tile's own colour (read just inside the middle of its top edge) and with no alpha channel, since iOS rounds the corners itself and the App Store refuses an icon with any see-through pixel. The favicon is the tile alone with its rounded corners kept, so it reads on a light or a dark tab bar.
- `mark.svg`, square, the drawing with no tile, when the app has an extension: its icons.
- `glyph.svg`, when the app has a menu bar icon: copied into the menu bar's image set as a vector template image.

A drawing may link to another beside it, as `<image href="mark.svg">` draws the mark on the tile; a link to anything outside the folder is refused, since it would draw nothing there. Text is drawn in whatever font this Mac has, so a drawing turns its text into paths. A drawing that fills its whole square, as many iPhone and web icons were drawn, goes on the grid inside a 1024 frame:

```svg
<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <clipPath id="tile"><rect x="100" y="100" width="824" height="824" rx="186"/></clipPath>
  <image href="full-bleed.svg" x="100" y="100" width="824" height="824" clip-path="url(#tile)"/>
</svg>
```

The command names where each set goes, so an app keeps it as a script in `package.json` and runs it after changing a drawing, then commits what it wrote with the drawings:

```json
"icons": "app-kit icons render --icon-set Beeline/Assets.xcassets/AppIcon.appiconset --menu-bar Beeline/Assets.xcassets/MenuBarIcon.imageset --extension extension/icons --toolbar-color '#1f1f1f'"
```

- `--icon-set <AppIcon.appiconset>`, as often as the app has sets: every image its `Contents.json` lists, at its size and scale, to its file name, a Mac entry from the app icon and an iPhone, iPad or App Store entry from the tile. Dark and tinted entries are left to the system, which makes them from the light one. A set with no `Contents.json` is refused: Xcode makes the set, and for a Tauri iPhone app `bunx tauri ios init` makes `src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset`. An Icon Composer icon (`AppIcon.icon`) beside a set is what macOS and iOS 26 and later show; the command says so, and the set covers older systems.
- `--tauri <src-tauri>`: the icons `tauri.conf.json` lists under `bundle.icon`, from the app icon: `NxN.png`, `NxN@2x.png`, `icon.png` at 512, `icon.icns`, made by macOS's `iconutil`, and Windows' `icon.ico` (16, 32, 48 and 256), the tile drawn to the square's edges as the favicon is. A Liquid Glass `.icon` or `Assets.car` is left as it is. Once the app has an Android project (`src-tauri/gen/android`), its launcher icons too, which need `--android-background <#hex>`, the app's own background colour: an adaptive icon of `mark.svg` on that colour, with the mark again in one colour for Android's themed icons, the older square and round icons cut from the app icon's tile as the iPhone's are, and the 512 Play Store icon beside the res folder (`ic_launcher-playstore.png`). Android's mask crops about a sixth off each edge of an adaptive icon, so the mark is drawn inside its middle two thirds.
- `--menu-bar <MenuBarIcon.imageset>`: `glyph.svg`, under the `.svg` name the set's `Contents.json` gives, with a template `Contents.json` written when it has none.
- `--extension <folder>`: `icon-16.png` and `icon-32.png` for the toolbar, and `icon-48.png` drawn at 40 and `icon-128.png` at 96 with see-through edges, the inset Chrome's image guidelines ask for. `--toolbar-color <#hex>` draws the 16 and 32 in one colour, every pixel keeping its own transparency, however the mark's shapes are coloured, where a mark's shades blur together at toolbar size, and then `icon-16-dark-mode.png` and `icon-32-dark-mode.png` in `#e3e3e3`, Chrome's text grey in dark mode and the mirror of the `#1f1f1f` of its text in light mode, which the extension kit's toolbar icon in dark mode shows (above).
- `--web <folder>`, the folder the app serves as its root: `favicon.ico` (16, 32 and 48), `apple-touch-icon.png` (180), and `icon-192.png` and `icon-512.png` for the manifest, the app icon as it is, which Chrome on the Mac shows in the Mac's own shape. The page and the manifest name them:

```html
<link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
```

```json
"icons": [
  { "src": "/icon-192.png", "sizes": "192x192", "type": "image/png" },
  { "src": "/icon-512.png", "sizes": "512x512", "type": "image/png" }
]
```

It draws with sharp, whose prebuilt binaries carry librsvg, the engine `rsvg-convert` draws with, so it needs neither Homebrew nor a browser; Beeline's icons drawn by it match those its own script drew with `rsvg-convert` within one shade in 255. The kit names sharp as an optional peer, so an app that draws icons adds it with `bun add -d sharp`, and the command says so when it is missing. A drawing not 1024 square, a set entry with no file name or one that leads out of its folder, or any failure while drawing stops it before it writes anything, and each file is written under another name and renamed into place, so none is left cut short. The same drawings draw the same bytes, so a rerun changes nothing in git.

## testing/: what every kind's tests share

### The test start-up file

`app-kit/testing/start-up`: every `bun test` process keeps its temporary files in a folder of its own, `/tmp/<project>-tests/<pid>`, outside the system temporary folder, which slows every process started in it as it fills. A project names it in `bunfig.toml`:

```toml
[test]
preload = ["app-kit/testing/start-up"]
```

- **The folder's name** is the `name` in `package.json` where `bun test` runs, with a scope's `@` dropped and its `/` made a `-`, so `@perf-buddy/server` is `/tmp/perf-buddy-server-tests`; with no name, it is the folder's own name.
- **Only a folder of this user's.** `/tmp` is shared by every account, so the folder is used only when it is a real folder this user owns that no one else can write to. Anything else (a link, a file, a folder of another account or one others can write to) stops the tests with what it found, before any test runs.
- **What it sets.** `TMPDIR` is the process's folder, and `os.tmpdir()` reads it on every call, so every `mkdtempSync(join(tmpdir(), ...))` lands there. `TEST_SHARED_TMPDIR` keeps the system folder, for what every test process shares, such as port reservations. A child started with `Bun.spawn` and no `env` keeps the start-up `TMPDIR`; pass `env: process.env`.
- **Cleaning up.** `bun test` runs no exit handler, so each process removes the folders of processes that have ended rather than its own, and macOS forgets every app a test left in one ([Deleting a Mac app so macOS forgets it](#deleting-a-mac-app-so-macos-forgets-it)). Under `--parallel` the file runs once per test file, each time with the environment the worker started with, so only the first file in a process sweeps.

- **A test that waits for the clock.** A test file that loops until the clock moves fails as it loads, before any of it runs ([A test never waits for the clock](#a-test-never-waits-for-the-clock)).

It is the setup skill's test start-up file, held in one place.

### A test never waits for the clock

A test may stop the clock, and a loop that ends only when time passes then never ends. No test limit ends it either: Bun and Playwright cannot stop a test whose loop lets nothing else run. On 2026-12-30 one such loop, `while (Date.now() <= at) {}` in a helper six test files shared, hung a run for over an hour. The kit finds these loops by reading the code and refuses them in three places:

| Where | How an app takes it | What it reads |
| --- | --- | --- |
| `bun test` | The test start-up file above does it. A project with a start-up file of its own calls `refuseClockWaitsAtLoad(process.cwd())` there, from `app-kit/testing/clock-waits/at-load`. | Each test file, and each helper it imports named `-harness` or `fixtures`, as it loads. That file fails, and the run goes on to the next. |
| Browser tests | `globalSetup: 'app-kit/testing/clock-waits/playwright'` in Playwright's configuration, or first in an array: `['app-kit/testing/clock-waits/playwright', './e2e/global-setup.ts']`. | Everything in the tests' folder, before the first test. |
| Lint | In `.oxlintrc.json`, `"jsPlugins": ["app-kit/testing/clock-waits/oxlint"]` and, under `"rules"`, `"app-kit/clock-waits": "error"`. | Every file lint reads, so a helper with an ordinary name and the app's own code too. |

An app with no oxlint adds one test that reads the whole app instead:

```ts
import { expect, test } from 'bun:test';
import { clockWaitsUnder } from 'app-kit/testing/clock-waits';

test('nothing waits for the clock to move', async () => {
  expect(await clockWaitsUnder(process.cwd())).toEqual([]);
});
```

- **What is refused.** In any file, a loop or a condition handed to `until`, `waitFor` or `poll` that only the clock can end, whatever it does between looks. In test code, also a loop that waits for a fact up to a time limit and never awaits a timer or an answer, since its own limit stops with the clock. The message names the line and what to write instead.
- **What to write instead.** Wait for the fact, with a pause between looks: `while (!done() && Date.now() < deadline) await Bun.sleep(25)` is sound. For time to pass, move a fake clock. For the next event to carry a later timestamp, call `nextMillisecond()` (below).
- **No exceptions in tests.** Code of the app's own that keeps the processor busy on purpose is never read as its tests load, unless a test file holds it; lint turns the rule off for that one file under `overrides`, with the reason beside it.
- **What gets past.** It reads text, so a clock behind a function in another file, a loop in a language other than JavaScript or TypeScript, or a helper with an ordinary name in a run that starts before lint.

`app-kit/testing/next-millisecond`: `nextMillisecond()` makes the test's clock read a later millisecond at once, on a running clock, one stopped by `setSystemTime`, or under fake timers; `nextMillisecond(at)` makes it read later than `at`. Only the test's own process moves, not a program it starts.

```ts
import { nextMillisecond } from 'app-kit/testing/next-millisecond';

save('first');
nextMillisecond();
save('second'); // saved later than the first, by its timestamp too
```

It moves the clock in `app-kit/testing/clock-ahead`, whose `moveClock().ahead(ms)` runs a whole test process some days ahead, to find a test that passes only near today. A test's own `setSystemTime`, fake timers or `Date.now` stay the test's: it asks Bun whether one is on (`vi.getMockedSystemTime`, which Bun 1.5.0 has).

### Browsers out of the Dock

`app-kit/testing/playwright-dock`: `withoutDockIcon(browserType)` gives the launch options that run Playwright's WebKit or full Chromium from a copy macOS keeps out of the Dock. `app-kit/web/playwright-webkit` and the extension harness use it; see Browser tests under `web/` for why and how. A copy it throws away, one whose Playwright browser is gone or one another run finished first, is forgotten by macOS as it goes.

### Deleting a Mac app so macOS forgets it

`app-kit/testing/forget-apps`: `removeAppsNow(paths)` deletes each path, an app or a folder holding apps, then has macOS forget every app that was at or in it, the helper apps inside a Chromium included. macOS registers every app bundle it finds or starts, wherever it is, and never drops a registration when the file is deleted, so a test that makes a copy of a browser, or a stand-in app, and deletes it the usual way leaves one more entry in macOS's list of apps on every run; on 2026-11-22 the kit's own tests had left about 1,700, and macOS's storage scanner spent 2 to 3.4 cores looking through them. A test that makes an app in a temporary folder removes that folder with it:

```ts
import { removeAppsNow } from 'app-kit/testing/forget-apps';

afterAll(() => removeAppsNow([scratch]));
```

- **Delete first, then forget.** Deleting first leaves macOS no moment to register the copy again, and `lsregister -u`, the only way to have macOS forget an app, takes a path that is gone. A path that names an app is forgotten even when it was deleted before it was given.
- **As macOS named it.** Each path is resolved first, so a folder under `/tmp` is forgotten as `/private/tmp`, where macOS registered it.
- **Only inside what it was given.** It never follows a link, so a test folder that links to the checkout's packages never reaches an app outside it.
- **It fails nothing.** A forget macOS refuses (it never registered the path, the usual case) is ignored. It returns the paths it could not delete, with why; those are not forgotten. Off macOS it only deletes.
- The test start-up file uses it for the folders of test processes that ended, and `iphone run`, the TestFlight upload and the Mac release for the apps their builds made when stopped by a signal. It is plain JavaScript, so Playwright's tests can import it from inside `node_modules`.

## bin/, scripts/ and test/: develop

`bun test`, `bun run typecheck`, `bun run lint`, `bun run test:e2e` for the web fixture in a hidden Chromium and the kit's WebKit kept out of the Dock, `bun test ./extension/e2e/harness.e2e.ts` for the extension fixture through the harness, and `bun test ./extension/e2e/dock.e2e.ts` for the harness's Chromium kept out of the Dock (`bunx playwright install --no-remove chromium webkit` first). `scripts/gates.sh` installs those browsers itself, since another project's Playwright install can delete them from the cache every checkout on the Mac shares, then runs all six (for a landing, which passes `--landing`, the unit tests and the web fixture's go through metamax's line for heavy runs where `METAMAX_HOME` is set, to a free worker Mac when there is one), then builds, lints and tests the Rust and Swift of the Tauri plugins the branch changes, or of all seven when Rust, Cargo, Clippy, Xcode, the Android NDK, a Cargo setting or the gates' own scripts have changed since a landing on this Mac last passed them all (`scripts/plugins-to-build.ts`, which says which and why in a `gates:` line), with Rust from rustup and its targets for the iPhone, its simulator, Android and Windows, in a build folder of the checkout's own under `~/Library/Caches/app-kit/rust-build/`, which `scripts/rust-build-folder.ts` deletes once the checkout is gone or its gates have not built a plugin for 3 days, and runs the menu bar theme's Swift tests and its bare swiftc build. A change to `extension/worker/` is followed by `bun bin/app-kit.ts extension copy extension/test/fixture/kit`, which a test checks.

Releases are tags, `v<version>`, matching `package.json`'s version, on the commit main lands at, so a release is always a commit main holds. A tag never moves; a fix is a new tag. While the version is 0.x, a patch release needs no change in the apps and a minor one may, which its commit messages say.

A branch never sets the version. Its commits say what kind of change it is, with a line beside Co-Authored-By:

```
Release: minor
```

`minor`, `patch` or `none`; a branch that changes only plan files needs none. `scripts/land-main.sh` lands it: it rebases onto main, works out the next version from main's, commits it along with the install lines above, runs `scripts/gates.sh`, moves main and pushes the tag. If another branch lands while the gates run, it starts again with the next number, for up to three full runs of the gates. If only plan files arrived, such as a ticket, it runs just `test/public.test.ts`, the check for personal facts, on top of them and pushes, and runs all the gates again only when that does not pass. It refuses a branch that edits the version itself or says no kind of change, and a run that stops before main moves leaves the branch as it was, with no version commit on it. One that moved main but could not push the tag says so, and the next landing pushes that tag first.

The repository is public. Main moves forward with a push that is never forced, which adds no commit, so every commit keeps Worktron as its author and committer. A pull request's merge buttons write a new committer, the merging account, for every commit, merge, squash and rebase alike. `test/public.test.ts` fails on any personal email, home folder or name in the files or the history.
