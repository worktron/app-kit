# Changes

What an app does when it moves to each version, newest first, written by the landing from each change's Urgency and Apps lines. A version not listed asks nothing of an app. The kit starts no upgrades: each app keeps itself current by reading this, when it is next worked on, from the oldest version any of its package.json files installs, and taking in what that work needs. Urgency says what a version asks: now (a security hole, lost data, or something broken people hit; take it first, and its landing names the apps on an older version to the owner and files a catch-up ticket in each), next round (something an app must change or will want, taken when the app is next worked on) or rides along (nothing for an app to do). scripts/owed.ts lists the now and next round versions an app has not taken, for metamax's landing of the app's code to hold on once one is more than 14 days old.

## v0.123.4

Urgency: rides along

- nothing to change; the Mac's scheduled idle check takes it from fleet's pin.

## v0.123.3

Urgency: rides along

- nothing to change in the app.

## v0.123.2

Urgency: next round

- an app that prints errors with errorForLog takes this version: for an error no database query caused, the line had the error's stack and not its cause, so "Connection error." came with no reason; it now has each cause after "caused by: ". Nothing to change in the app. The kit's own lines (a request, a repeating job, undo, equal owners, a failed stop) print causes too.

## v0.123.1

Urgency: rides along

- nothing to change. An app whose people file has buying can read a third argument in tapped, the aria-label of the section the pressed button is in, to tell two buttons with the same words apart (README, "AI testers").

## v0.123.0

Urgency: next round

- in an iPhone app built with Tauri, run `bun run app-kit updates set-up`, which adds the scene declaration to src-tauri/Info.ios.plist, then build and turn the phone. If it asks for tao 0.36 or newer, run `cargo update` in src-tauri first. Until then `updates check` lists it as missing. A native Xcode app has nothing to do.

## v0.122.0

Urgency: next round

- ConnectionLine is now pinned along the bottom of the window wherever you place it; keep it placed once on every screen, and remove any wrapper of your own that pins it or styles it in the page. A page that scrolls as a whole changes nothing else. A page exactly the window's height with a box scrolling inside adds the line's height to that box's bottom padding, `padding-bottom: calc(24px + var(--app-kit-connection-line, 0px))` (`CONNECTION_LINE_HEIGHT`), or its last row is under the line while the server is away, and a short screen stretched to the window (`min-height: 100dvh`) has `margin-bottom: var(--app-kit-connection-line, 0px)`. The line covers a bar of your own along the bottom of the window, such as a message box, while it shows: there, leave ConnectionLine out and draw the words yourself above the bar, from useServerReachable and unreachableMessage.

## v0.121.4

Urgency: rides along

- nothing to change in the app. One that put data-kept-elsewhere around an empty multi-line field only to get past this can take it off.

## v0.121.3

Urgency: rides along

- nothing to change. An app that renames or drops a kind of undo keeps the old name in `kinds` until its last acts are finished, as the README's undo section says; a log line starting `undo:` that ends "this build has no kind by that name" means one was taken out too early, and putting the name back finishes those acts.

## v0.121.2

Urgency: next round

- an extension that reaches Amazon runs `bun run app-kit extension copy <its kit folder>` after moving the version, as for any worker change, and can then read the page of a product named like a wallet or an address book. Nothing else changes.

## v0.121.1

Urgency: rides along

- nothing to change. On Xcode 27.3, `app-kit iphone run phone` finds the paired iPhone again, so a phone's udid passed only to get round this can go.

## v0.121.0

Urgency: next round

- an app that builds Order values by hand adds packages, and one that passes a whole order on leaves packages out or takes it. One that reads what is on its way off the order list can go by each package's line and stillComing in place of its own reading of the card (README "Reading Amazon's order pages").

## v0.120.0

Urgency: rides along

- nothing to change. To let a person zoom a picture or a video, put `<PinchZoom width={width} height={height} onTap={onTap}>` from `app-kit/web` around the one element, in a parent with a size of its own: `width` and `height` are the content's own (`naturalWidth` and `naturalHeight`, or `videoWidth` and `videoHeight` from `onLoadedMetadata` and `onResize`), 0 until known, and `onTap`, which may be left out, hears a finger's single tap (README, "Zoom on one thing").

## v0.119.2

Urgency: now

- an app with `offlineCopy`, on v0.118.0 or any later version before this one, takes this version; nothing in its own code changes. Until then, in Chromium, a write sent with `keepalive` as its page reloads or closes is lost. A device gets the new worker at the first launch after every window of the app has closed.

## v0.119.0

Urgency: next round

- The Mac app now restarts by itself into a release while the screen is locked, its window open, once the page says nothing would be lost, and the window comes back on the address it was on. Put what a fresh load would lose (a scroll position, drafts in sessionStorage) away in a function given to holdNewBuild, which is asked last before the restart and answers whether the page must stay; wrap writes that do not go through request in a hold; mark a field whose words are saved elsewhere with data-kept-elsewhere, or its text keeps the app from restarting. An app with reloadsItself false that loses nothing to a restart while the person is away gives restartsWhileAway: true, and one that overwrote window.__APP_KIT_MAY_RESTART__ for that drops its own. An app that wants no restart by itself gives restartsWhileAway: false.

## v0.118.0

Urgency: rides along

- nothing to change. A web app that should open with no network adds `offlineCopy({ pages: ['/'] })` from `app-kit/web/offline/vite` to its Vite plugins, naming each address that opens offline, and calls `useOfflineCopy()` from `app-kit/web` in the component that draws the app (README, "An app that opens with no network"); its data stays the app's own to keep. An app with a service worker of its own does not take it. With Clerk, a page opened with no connection now stays on the app when its cookie's renewal is due.

## v0.117.0

Urgency: next round

- take the version, and a test file that waits for the clock to move fails as `bun test` loads it, naming the line and what to write instead. An app without the kit's test start-up file, as Icarus and Mosquito are, names `app-kit/testing/start-up` in `bunfig.toml`'s `preload`, or calls `refuseClockWaitsAtLoad(process.cwd())` from `app-kit/testing/clock-waits/at-load` in its own. Turn on the other two: `globalSetup: 'app-kit/testing/clock-waits/playwright'` in Playwright's configuration, first in an array where the app has a setup of its own; and in `.oxlintrc.json`, `"jsPlugins": ["app-kit/testing/clock-waits/oxlint"]` with the rule `"app-kit/clock-waits": "error"`. An app with no oxlint adds one test that expects `await clockWaitsUnder(process.cwd())`, from `app-kit/testing/clock-waits`, to equal `[]`. Loops to change as each app takes this: Argon Watcher `e2e/mobile.spec.ts`; Caticorn `e2e/game.e2e.ts` (two); Icarus `demo/scripts/speed.test.ts` (two); Mosquito `server/api/home.test.ts`; Xplnr `tests/walkthrough/overlays-while-zoomed.test.ts`, which goes red on taking the version. Perf Buddy keeps the processor busy on purpose in `apps/server/src/routes/ballast.ts`: its lint turns the rule off for that one file, with the reason. A test that needs a later timestamp calls `nextMillisecond()` from `app-kit/testing/next-millisecond` (README, "A test never waits for the clock").

## v0.116.14

Urgency: next round

- an app that reads Apple Messages needs a new Mac release to show these names, since the matching is in its shell. Texts it uploaded before keep the sender they were stored with.
- on Railway, set RAILWAY_DEPLOYMENT_DRAINING_SECONDS to 20 or more, longer than graceMs and the 10 seconds onStop now has. A job or an onStop that needs longer than 10 seconds at a stop is now cut off partway, so make it save as it goes.

## v0.116.12

Urgency: next round

- an iPhone app on iphone-health takes this version; nothing in its own code changes.
- an iPhone app that passes heartRateEndpoint to startIphoneHealth takes this version; nothing in its own code changes.

## v0.116.11

Urgency: next round

- nothing to change in the app; take this version and a sign-in finished in the browser is no longer lost when the page at the front address was still loading.

## v0.116.10

Urgency: rides along

- nothing to change; an app that reads on a timer can ask `pageLeaving()` from app-kit/web first, since Safari refuses a read started while the page is being left.

## v0.116.8

Urgency: next round

- a Swift Mac app with the kit's update item takes the version, with nothing to change in its code: the item no longer sticks on "Updating to…" after a canceled password prompt, a refused quit or a failed update, greys out in an AppKit menu when it cannot be chosen, and an update found by Check for Updates… goes in when the app quits.

## v0.116.7

Urgency: next round

- an extension that copies the kit's worker files runs app-kit extension copy to take this.
- take the version. ask() rejects with a plain Error, no longer NotConnected, when the connection breaks after it was made; an app that shows only NotConnected's message shows this one's too.

## v0.116.5

Urgency: rides along

- to check another screen size, `app-kit iphone run sim --device-type "iPad (A16)"` in place of a Simulator made with `simctl create`; nothing else changes.

## v0.116.4

Urgency: next round

- nothing to change; take this version and the kit's switch can be reached with Tab and flipped with Space while the Mac's Keyboard navigation is on.
- nothing to change; take this version and an AppWindow opened again says "copy" on its copy boxes.
- nothing to change; take this version and copy boxes in an AppWindow light under the pointer and go dark when it leaves.

## v0.116.3

Urgency: next round

- take this version and a repeating job on app-kit/server/every keeps its interval when the computer's clock is set back while it runs, by hand or by a time server; before, its next run waited as long as the clock had moved. Nothing to change in the app.

## v0.116.2

Urgency: next round

- nothing to change; an app that reads Apple Messages takes this version so old texts with no chat stop delaying new ones, and a test of its own that expects a text with no chat to wait dates that text within the last five minutes
- nothing to change; an app that shows its own words for onerror's audio-capture may say the microphone stopped, since it now also ends a dictation that a call, Siri or a headset change cut off

## v0.116.1

Urgency: next round

- an app whose root package.json names a Windows workflow ("windows-release") takes this version before its next release, so a dropped connection or a slow Mac build no longer leaves its Windows copies on the old version. An app without one changes nothing.

## v0.116.0

Urgency: next round

- take the version, and test iPhones shrink with nothing to turn on. An app whose own script makes its Simulator with `simctl create` asks for it with `udid=$(bun run app-kit iphone-simulator for-checkout "<name>")` instead, with `--device-type "iPad (A16)"` for an iPad, right before it is used (README, "A silent iPhone Simulator"); the one the old script made can then be deleted. An app that tests dictation, spoken text or Siri runs `app-kit iphone run sim --downloads`, or `app-kit iphone-simulator quiet <udid> --downloads`. `iphone run sim <udid>` now refuses a Simulator made for another checkout: leave the udid out.

## v0.115.0

Urgency: next round

- a Windows app takes the version, and its updates go through the proxy Windows uses, one named by a script included, with nothing to turn on. Where its Rust makes requests of its own, as to its releases, it hands them the same proxy on Windows: reqwest::Client::builder().proxy(reqwest::Proxy::custom(tauri_plugin_app_kit_window::proxy_for_address)), or calls proxy_for_address(&url) with another HTTP library, never on the main thread (README "Windows' proxy"). An app with a menu by the clock changes nothing: call background::refresh as often as something changes, and an open menu waits until it closes. An app not on Windows changes nothing.

## v0.114.2

Urgency: next round

- a request given AbortSignal.timeout that runs out fails with that signal's TimeoutError, where it failed with ApiError status 0 and showed the server-unreachable line; an app that reads status 0 for it reads the TimeoutError instead.
- nothing to change in the app.
- nothing to change in the app; take this version and a page left in front over a dead connection recovers by itself.
- nothing to change in an app on the plain look; take this version and the keyboard's place shows on its buttons and switches.

## v0.114.1

Urgency: rides along

- nothing to change; the copy of the kit the TestFlight and Mac release watchers run from takes this version for its watcher fixes.

## v0.114.0

Urgency: next round

- an app with people in `.claude/personas` can have them played: write a people file (README, "AI testers"), move any answers out of the persona files, and run `app-kit people serve`, `start`, `findings` and `record`. An app that does not want AI testers changes nothing.

## v0.113.4

Urgency: rides along

- nothing to change in the app.

## v0.113.3

Urgency: rides along

- an extension that copies the kit's worker files runs app-kit extension copy to take this.

## v0.113.2

Urgency: next round

- nothing to change in the app.
- nothing to change in an app on the Clerk adapter; take this version and a page that loses its connection for over a minute says so and recovers. An app with a sign-in adapter of its own rejects its token with NoConnectionError, from app-kit/web, when there is no connection.
- an app that calls holdNewBuild() during a recording or a call takes this version, and a crash or failed screen code no longer reloads over it; nothing else changes.

## v0.113.1

Urgency: next round

- an app that releases for the Mac moves to this version before its next release, with nothing else to change. A Swift app whose CFBundleShortVersionString is not one to three numbers changes it to three, such as 1.0.0, or its release stops.

## v0.113.0

Urgency: rides along

- nothing for an app already released. An app that ships only on Windows declares "windows-release" alone in its root package.json (README, "An app that ships only on Windows"). A Windows app that should keep running when closed asks for it in its shell (README, "Working in the background on Windows"), and the first to do so checks that section's list on a real Windows machine.

## v0.112.5

Urgency: rides along

- nothing to change in the app; take this version and a move to another screen with no connection opens in place while a newer build waits. An app that holds the newer build back itself while offline (holdNewBuild) can drop that hold (README "A newer build at a move to another screen").

## v0.112.4

Urgency: next round

- an app with iPhone notifications takes the version and checks that its register returns the request's promise and that it rejects when the server did not save the phone, a 500 included; nothing else changes.

## v0.112.3

Urgency: rides along

- nothing to change in the app; take this version and a pull with no signal keeps the screen instead of showing the browser's error page. An app's own test that fakes fetch and pulls to refresh has to answer the pull's request to the server too, and expects the reload after it (README "Pull to refresh").

## v0.112.2

Urgency: now

- take this version: when a database query fails, the kit's log lines (a request, a repeating job, undo, equal owners, a failed stop) used to print the values the query was given, which are what people typed; they now print the query's text, the database's code and where it ran. Nothing to change for those. Where the app prints a caught error that can come from a database query, or has its own onError, print errorForLog(error) from app-kit/server/error-for-log instead of the error, its message or its stack (README, An error in the log). A search of the log for "Failed query" becomes "a database query failed".

## v0.112.0

Urgency: rides along

- optional, for an app where people share something: app-kit/server/equal-owners lets two or more people own one account as equals, each with their own sign-in; re-export its four tables from app-kit/server/equal-owners/table in the app's schema and generate the migration (README "Several people who own one account as equals"). A server test whose code reads addresses with clerkVerifiedEmails can set them with fakeClerkApi's setEmails.

## v0.111.0

Urgency: rides along

- an app that rings iPhones and has an Android build can ring Android phones too: README, Calls, "Android phones", six steps, of which a Firebase project of the app's own is the first to start. An app that rings only iPhones changes nothing.

## v0.110.1

Urgency: next round

- an app that sets a demo Google account with app-kit google demo-reset takes this version, or the reset stops at 1Password; name the account's item "Google demo grant demo at example.com" for demo@example.com. Nothing for any other app.

## v0.110.0

Urgency: rides along

- an iPhone app that should ring for calls on its website adds the calls plugin with its window's address, aps-environment, the voip and audio background modes and the camera and microphone words, calls startCalls, whose onDevice sends the phone to its server, and rings with ringApple beside a route the ringing phone asks (README, Calls).

## v0.109.1

Urgency: next round

- an app or tool whose agents run Chrome headless through app-kit/command-line/signed-in-chrome from a metamax thread takes this version, or those runs crash as the first page opens; nothing else to change.

## v0.109.0

Urgency: rides along

- optional, for an app that connects Google accounts through its own client, as Argon Watcher and Metamax do with their own copies: googleConnection and missingScopes from app-kit/server/google/connect (README "Connecting a Google account"). Finances: import sealer and Sealer from app-kit/server/sealed in place of server/sealed.ts and delete that file and its test; what it has sealed opens as it is, with the same PLAID_KEY_SECRET (README "Sealing a saved secret"). An app that saves any secret takes the same sealer.

## v0.108.1

Urgency: rides along

- nothing to change; the watcher's own version decides. After a Mac build is held (it did not compile, holds the Mac's folder paths, or failed its menu check), the watcher builds the app again at once when a landing changes the app's own files, and otherwise at most once every six hours, where it used to build on every landing in the repository; its log says when main is tried again.

## v0.108.0

Urgency: rides along

- optional, for an app that reads Amazon's searches: each result of readSearch from app-kit/amazon-search has picture, an id or null, and rating, its stars and count or null, and pictureUrl from app-kit/amazon-search/picture, which a page can import, makes the picture's address; an app whose own code or tests build a SearchResult adds both, null where there is none (README "Searching an Amazon store").

## v0.107.3

Urgency: rides along

- optional, for an app that reads Amazon's pages: productPrice from app-kit/amazon-cart gives what regular Amazon asks for a product today, or null (README "Adding to an Amazon cart"), and readRegularOrderPrices from app-kit/amazon-orders what each item of a past regular order cost (README "Reading Amazon's order pages").

## v0.107.2

Urgency: rides along

- nothing to change; the watcher's own version decides, and a launchd job that runs one leaves ProcessType at Standard.

## v0.107.1

Urgency: rides along

- nothing to change; take this version if a Mac app's release check still stops on v0.106.2 because it could not open the page for Back and Forward to step between.

## v0.107.0

Urgency: rides along

- optional, for an app with something to finish before the session ends: give AccountMenu beforeSignOut, which answers true to sign out or false to stay; an app with Sign Out in the Mac menu bar asks in its useWindowMenu function too (README "A home page at the root").
- nothing to change for an app whose request calls name paths on its own site; one that calls another origin with request and wants a token there sets its own Authorization header (README "web/: the web client kit", Fetch wrapper).

## v0.106.2

Urgency: rides along

- nothing to change; take this version if a Mac app's release check stops because it could not open the page for Back and Forward to step between.

## v0.106.1

Urgency: rides along

- nothing to change; take this version for both messages, which the sign-in gate draws itself (README "When sign-in cannot load, or a sign-out does not work"). An app with a sign-in provider of its own: its signOut rejects when the person may still be signed in.
- nothing to change; an iPhone app with notifications needs a new build to keep its records while the phone is locked.

## v0.106.0

Urgency: rides along

- optional, for an app that plays sound through Web Audio: make its AudioContext with newAudioContext from app-kit/web/sound in place of new AudioContext(), and any script that opens the app in a browser of its own plays it into memory instead of on the Mac's speakers; for a person nothing changes (README "Sound in browser tests").

## v0.105.0

Urgency: now

- every app with iPhone or Mac sign-in takes this version and deletes placeholderWithLine and lines from SignInGate, and any use of OPENING_GOOGLE, SIGNING_IN_WITH_GOOGLE, OPENING_MICROSOFT and SIGNING_IN_WITH_MICROSOFT, a first frame that draws one of those lines and tests of those words included; the type check names each one. The app's pages come from its server, so a deploy reaches the installed iPhone and Mac apps with no new build. An app that draws two pictures before its code keeps /desktop-sign-in on the signed-out one (README "iPhone sign-in").

## v0.104.0

Urgency: rides along

- optional, for an app that reads Amazon's pages: searchPath and readSearch from app-kit/amazon-search read a store's search, where an empty list is Amazon's own no results page and any other page throws NotTheSearch with a kind (README "Searching an Amazon store"); an app posting a grocery add several times for a quantity sends the next only once readGroceryAddAnswer from app-kit/amazon-cart gives the product's line (README "Adding to an Amazon cart"); an app that tells NotTheCart's kinds apart handles the new may-be-empty, a grocery cart that may have nothing in it, which was not-this-cart before (README "Reading an Amazon cart page").

## v0.103.0

Urgency: rides along

- optional, for an iPhone app built with Tauri that wants a light tick, an error buzz or a tick as a swipe passes its line: import tick, errorBuzz and lineTick from app-kit/tauri/haptics, and add tauri-plugin-haptics 2.4.2 and its two permissions to the shell (README "iPhone vibrations").

## v0.102.0

Urgency: next round

- a desktop app on the window plugin that registers window-state adds .with_filter(tauri_plugin_app_kit_window::keeps_window_state) to its Builder, as the README's shell shows, or on Windows a popup window.open freezes the app from the second run that opens one (README "A window onto the hosted site").
- a page's popup of its own site (window.open with a size) now opens a window of the app on the Mac and Windows instead of the default browser; move to this version to take it, and a test that holds site.capability()'s windows to MAIN alone now expects MAIN and "opened-*" (README "A window onto the hosted site").

## v0.101.2

Urgency: rides along

- an app that runs reportLayout sees a text field shaded at rest reported as a box; draw it with a rule under it (or a hairline outline) and shade it only while someone types in it, or mark it data-layout-allows="box".

## v0.101.1

Urgency: rides along

- a layout report for browser tests (reportLayout in app-kit/web/playwright), optional

## v0.101.0

Urgency: next round

- an Apple TV app with an XcodeGen project.yml replaces its own check and install scripts with app-kit apple-tv check and apple-tv install (README "Checking and installing an Apple TV app"), passing its stand-in, log subsystem and build settings as options; a script that ran one screen test by bare name now passes <Class>/<test>.
- an Apple TV app with an XcodeGen project.yml replaces its own check and install scripts with app-kit apple-tv check and apple-tv install (README "Checking and installing an Apple TV app").

## v0.100.1

Urgency: rides along

- an app whose iPhone or Apple TV app builds from folders outside its own may list them under "shared" in its "testflight" item (README, TestFlight), once its package.json installs this release and the TestFlight watcher's Mac runs it, since an older watcher refuses the written-out item and uploads neither app.

## v0.100.0

Urgency: next round

- an app with a Mac or iPhone shell runs bun run app-kit updates check from the folder holding src-tauri, and on the owner's yes updates set-up, which creates its releases repository and key, then lands what it wrote

## v0.99.0

Urgency: next round

- take the version; wrap background work a restart would cut off (sending, uploading, reading a database mid-write) in holdNewBuild() and let it go when the work ends, since the Mac app now restarts into an update by itself while its window is closed and the page says nothing is held. An app that draws its own update line handles the new 'updated' update with takeUpdate, and its own Update for a deploy with takeUpdate too.

## v0.98.0

Urgency: next round

- An app that draws with React Flow (12 or 13) calls const scrolling = useFlowScrolling({ minZoom, maxZoom }) from app-kit/web/flow-scrolling, spreads {...scrolling.props} onto <ReactFlow> in place of its own panOnScroll, panOnScrollSpeed, zoomOnScroll, zoomOnPinch, zoomActivationKeyCode, minZoom and maxZoom, and puts <FlowScrollSwitch scrolling={scrolling} /> inside <ReactFlow> beside its zoom buttons. The README's "Trackpad or Mouse in a React Flow drawing" shows it.

## v0.97.0

Urgency: next round

- a Swift Mac app takes updates by adding swift/updates (module AppUpdates), its release settings under "app-kit": { "swift-release": … } in package.json with publish set to { "github": "<owner>/<app>-releases" } or { "folder": "<path its server serves>" }, its key from `app-kit mac key`, and SUFeedURL and SUPublicEDKey in Info.plist (README, "Updates for a Swift app").

## v0.96.1

Urgency: rides along

- a page in the browser can bring the Mac window back by opening openAppLink(scheme) from app-kit/tauri/window/names (`location.href = openAppLink(scheme)`); the window logs "brought the window forward for a link to <scheme>://open". Chrome asks "Open <app>?" the first time a site opens it, so the page also offers it as a link to click.

## v0.96.0

Urgency: next round

- Remove every UpdateLine and NewBuildLine you place inside the sign-in gate, and give SignInGate updateLine={{ scheme: '<your link scheme>' }} (scheme: null with no Mac app, and reloadsItself: false where you passed it), or updateLine="own" if you draw your own line. The line now uses the name you gave nameApp. A page exactly the window's height with a box scrolling inside sets that height to calc(100dvh - var(--app-kit-update-line, 0px)).

## v0.95.0

Urgency: rides along

- an app whose page has its own search field can call `.find_handed_to_page()` on its AppMenu and `useWindowMenu('find', () => focus its search)` on the page, so ⌘F goes to that search and the kit's find bar moves to ⇧⌘F; nothing changes for an app that does not.

## v0.94.0

Urgency: next round

- an app that removes or changes items its people may want back takes UndoRow with app-kit/web/undo/server and re-exports undoActs from app-kit/web/undo/table in its schema, then generates its migration (README, Undo after a removal or a change), when it is next worked on.

## v0.93.0

Urgency: next round

- put <AppearanceSetting /> above <TextSizeSetting /> on the settings page; write dark styles through the theme (theme.applyStyles('dark', …) or [data-scheme="dark"]), never @media (prefers-color-scheme: dark), which ignores the choice

## v0.92.0

Urgency: next round

- an app's server that asks Claude one question at a time moves those calls to askModel from app-kit/server/ask-model when next worked on (README "Asking a model"), its model a name (best, balanced, fast) and its "key not set" branch a catch of NoAnswer; one that keeps its own client installs nothing new, and a tool that runs Claude Code itself imports SIGN_IN_ENV.

## v0.91.0

Urgency: next round

- take this version; an app on AppMenu gets Edit > Find with nothing else to do, and an app that builds its own menu bar adds find_items() to its Edit menu.

## v0.90.0

Urgency: rides along

- Every Mac app on `AppMenu` gains History, with Back (⌘[) and Forward (⌘]); an app with its own ⌘[ or ⌘] item moves it, and an app that builds its own menu adds `history_items`. `AppMenu::check_back_and_forward` names two of the app's pages for the release's menu check to step between.

## v0.89.0

Urgency: rides along

- an app that wants buttons on its notifications registers them with Builder::notification_buttons in its iPhone shell and sends buttons and answer with each alert (README, Buttons on a notification); an app that wants none changes nothing.

## v0.88.1

Urgency: rides along

- an app with its own head script instead of firstPaint leaves data-signed-in-before off while sessionStorage['app-kit.heldForSignIn'] is '1' (README, "The name before the code, in one picture or two"); an app on firstPaint does nothing.

## v0.88.0

Urgency: next round

- nothing to change.
- nothing to change: a Mac or iPhone window now keeps its signing-in line up until Clerk's renewal; appServer takes signInRecordLinesPerMinute for a test server many browser tests share.
- an app whose server test lists the routes reachable without signing in (routesLetThrough's openPaths) adds SIGN_IN_RECORD_PATH from app-kit/server/start to that list; an app that wants its own sign-in screens in the record calls recordSignInScreen from app-kit/web.

## v0.87.0

Urgency: next round

- right after the app's navigate pushes a move it counts as a safe moment, it calls loadWaitingBuild() and stops there when it returns true; it holds with holdNewBuild() while something it keeps across screens would be lost by a load (a recording, typing not yet saved, a docked draft). A page that never leaves the front still learns of a deploy only when it comes back in front. See README's "A newer build at a move to another screen".

## v0.86.0

Urgency: next round

- an app with a Mac release that builds for Windows adds "windows-release": "<workflow file>" under "app-kit" in its root package.json, with a workflow meeting README's "Windows releases", and its Windows copies then update themselves.

## v0.85.7

Urgency: next round

- take this version; a Chrome that app-kit's signed-in Chrome helper started (the Store dashboard command, demo videos) then quits when the command that started it is killed, instead of running on and taking AppleScript's messages to Google Chrome; nothing else changes.

## v0.85.6

Urgency: now

- take this version, never v0.85.4, whose renewal left a WebKit page opened signed in at an address the app does not know; nothing else changes.

## v0.85.5

Urgency: next round

- a Mac app on the window plugin moves to this version so its Download links save to the Downloads folder and select the file in Finder instead of doing nothing, and adds NSDownloadsFolderUsageDescription to its Mac Info.plist, the file bundle.macOS.infoPlist names (README, A window onto the hosted site).

## v0.85.4

Urgency: now

- move to this version; in Safari and the Mac and iPhone windows a Clerk sign-in, and one already made within its week, then lasts its full length, at the cost of one page load under the app's name.
- Correction: never take this version. Its renewal left a WebKit page opened signed in at an address the app does not know (`/%23app-kit-cookie-renewed`); take the later version whose entry says never to take v0.85.4, which fixes that (v0.85.5 does not).

## v0.85.3

Urgency: next round

- an Android app on the window plugin takes this version so Back goes back a page instead of closing the app on its first launch after install.

## v0.85.2

Urgency: next round

- move to this version; a window larger than a small screen then opens inside it, with nothing to change in the shell.

## v0.85.0

Urgency: rides along

- a Mac app that should open when the person logs in replaces .settings_window() with .open_at_login_by_default() in its AppMenu; its next release turns the switch on once (README, A window onto the hosted site, Opening at login by default). An app that already shipped .settings_window() turns it on once for everyone, people who had turned it off included. Other apps change nothing.

## v0.84.0

Urgency: rides along

- none; a Tauri app on the window plugin keeps its Android page clear of the bars once it moves to this version.
- a Tauri app on the window plugin builds for Android as README's Android section says; a desktop sign-in link that arrives before the site loads now waits for the site's page instead of reloading it.
- a Tauri app that ships on Android runs app-kit android run emulator to try it and app-kit play upload to send it to testers, as the README's Android sections say.
- a Tauri app that ships on Android gives app-kit icons render its androidBackground colour and reruns it for the Android icons, as README's Android section says.

## v0.83.1

Urgency: next round

- a Windows app on the window plugin takes this version, since before it the window opens its start page in the browser and never shows the site; Mac and iPhone apps gain only the new log line.

## v0.83.0

Urgency: rides along

- a Windows app on the window plugin calls tauri_plugin_app_kit_window::single_instance(builder) before every other plugin under #[cfg(target_os = "windows")], registers window-state for Windows as well as the Mac, lists its scheme in plugins.deep-link.desktop.schemes and icons/icon.ico in bundle.icon, and reruns app-kit icons render --tauri (README, A window onto the hosted site, Windows); Mac and iPhone apps change nothing.

## v0.82.2

Urgency: rides along

- nothing to change; an app's own code that makes its database folder's parent before openDb can go.

## v0.82.1

Urgency: rides along

- nothing to change; a swipe through finger(page).slide does the same thing, only sooner.

## v0.82.0

Urgency: rides along

- an app whose page opens what sits closed above it on a pull past the top calls usePullPastTop; an app with its own pull to reload calls pullPastTopTakes(event.target) as its pull starts and stands aside while it answers true (README, Pull past the top)

## v0.81.2

Urgency: rides along

- a TestFlight watcher's list (fleet's testflight_watch apps) adds a second app of one repository as <git url>#<folder>=<name>, such as git@github.com:worktron/metamax.git#tv=metamax-tv, whose clone, record and log lines go under that name (README, TestFlight); entries with no name keep theirs, and apps change nothing.

## v0.81.1

Urgency: rides along

- an iPhone app whose alarms must come through a Focus passes timeSensitive: true to sendToApple, adds com.apple.developer.usernotifications.time-sensitive true to its iPhone entitlements (or project.yml's entitlements: properties, then xcodegen generate), and ticks Time Sensitive Notifications on its App ID on Apple's developer site, which the TestFlight upload prints when the profile lacks it (README, iPhone notifications); every other app changes nothing.

## v0.81.0

Urgency: rides along

- an app adds Microsoft with useSignIn().microsoft beside Google, Continue as with signIn[signIn.lastAccountWith]('remembered'), desktopSignInAddress(account, 'microsoft') in a Mac window, signIn[desktopSignInRequest().with] on desktop sign-in's browser page without iphoneSignIn, and its own Microsoft registration in production; README "Microsoft beside Google"

## v0.80.0

Urgency: rides along

- an iPhone app that wants the Watch's heart rate passes heartRateEndpoint to startIphoneHealth, names heart rate in NSHealthShareUsageDescription, and adds a route taking HeartRatePayload, keeping readings by uuid and index (README, iPhone Health, Heart rate); an app that takes only sleep changes nothing.

## v0.79.0

Urgency: rides along

- an app that should stay open to signed-out people passes open to SignInGate, routes its own sign-in page that moves on to its back address once signed in, and draws Sign in where it likes; README "An app open to people who are not signed in"

## v0.78.0

Urgency: next round

- an app that called demoChromeFolder from app-kit/server/google/demo calls signedInProfileFolder from app-kit/command-line/signed-in-chrome

## v0.77.0

Urgency: next round

- a browser test that finishes the stand-in's Google return in a second browser context now sees the stand-in refuse it, as Clerk does, and one more trip to Google from there: expect two returns to /sso-callback, not one. Nothing else changes; a refused start of Google now leaves Clerk's reason in the browser's console.

## v0.76.9

Urgency: next round

- an app that puts UpdateLine under its bar (Matter, Argon) gets the band for a waiting release by moving to this version, with no code change; an app that draws its own update line from useUpdate (Timescale) can give updates where restartsTheApp(update) is true the same stronger look.

## v0.76.8

Urgency: next round

- an app whose server tests use fakeClerkApi and that pinned @clerk/backend below 3.33 for them (3.28 and newer refused the stand-in's sign-ins) can move it and @clerk/hono to the newest once it takes this version; nothing else changes.

## v0.76.6

Urgency: rides along

- nothing to change; an app whose App Store Connect record holds more than one platform's builds now has each platform's uploads judged on their own

## v0.76.5

Urgency: now

- take this version; nothing else changes. Desktop sign-in no longer dead-ends on the app's home page when Chrome moves Google's return into another Chrome profile; an app's server already answers /sso-callback whatever its query.

## v0.76.4

Urgency: next round

- an iPhone app on the window shows no "Undo Typing" alert when the phone is shaken; nothing to change.

## v0.76.3

Urgency: rides along

- nothing to change; a native Xcode app (an XcodeGen project.yml) can now use `app-kit testflight upload` and the watcher

## v0.76.2

Urgency: rides along

- nothing to change; a Mac release's failed menu check no longer leaves the app's folders on the worker that ran it

## v0.76.1

Urgency: rides along

- an app whose tests make a Mac app in a temporary folder deletes it with removeAppsNow from app-kit/testing/forget-apps, so macOS forgets it.

## v0.76.0

Urgency: next round

- Leave the body tags out of every index.html that draws the name before the code, so the root's own tag makes the body and no frame paints the paper without the name (README, "The name before the code, in one picture or two"); a comment there saying why holds no tag markup. An app's first-frame test can hold its reload just before the root with holdBeforeRoot from app-kit/web/playwright, which fails while the page still has a body there. watchFrames now notes frames before the body as nothing drawn, and each blank frame's missing says whether the body or the root was missing.

## v0.75.1

Urgency: rides along

- an app changes nothing; the Mac release watcher (`app-kit mac watch --gh-user <login>`) asks gh for the account's token up to three times, five seconds apart, so gh giving up on a slow keychain no longer fails a pass or holds a release an hour, and when all three fail its line says how each ended.

## v0.75.0

Urgency: next round

- an extension on toolbarIconFollowsMode runs app-kit extension copy and adds kit/color-scheme-tab.js to its worker's list of loaded files, loads kit/color-scheme.js in its popup, options and side panel pages (a script tag or an import), and, when it has or may ask for access to websites, adds "scripting" (no install warning) with its reason in store-listing.md; on v0.72.0 its icon followed only the Mac, wrong whenever Chrome's own Light or Dark differs. The README's "Toolbar icon in dark mode" says how.

## v0.74.1

Urgency: rides along

- a test that suspends or closes a context through app-kit/web/playwright-offline-audio now reads a clock that holds once the promise settles.

## v0.74.0

Urgency: next round

- a Mac app on the window plugin changes nothing; its next Mac release tries every menu item on a worker Mac through fleet's worker-run before publishing, refuses to publish a build that freezes (exit 5, held until main moves), and publishes nothing while no worker can take it.

## v0.73.0

Urgency: next round

- an app locking tauri-plugin-deep-link below 2.6.3 (or a 3.0.0 pre-release) with an associated domain other than applinks in its iPhone entitlements runs `cargo update -p tauri-plugin-deep-link` in src-tauri, runs one iPhone build, and commits Cargo.lock with the Info.plist change it makes (CFBundleURLName becomes `$(PRODUCT_BUNDLE_IDENTIFIER).<scheme>`); until then `app-kit iphone run` and `app-kit testflight upload` refuse to build.

## v0.72.4

Urgency: next round

- an iPhone app on iPhone sign-in takes this version in a new build, so a refused one-tap sign-in is retried and its reason reaches the server log; its hand-over page takes the kit's words (README, Desktop sign-in), naming the app and no address in its button.

## v0.72.3

Urgency: rides along

- a new local database folder now starts from the ready-made database, in UTC, when @electric-sql/pglite-prepopulatedfs is installed

## v0.72.2

Urgency: next round

- an app on the plain look that turns on fieldsNeverZoom (Assay, Friends and Family, Lifeform) now gets 16-pixel fields with labels at the same size, so iPhone Safari no longer zooms into them; fields are about 6 pixels taller on every screen. Nothing to change in the app; Neighbors can drop its own MuiOutlinedInput fontSize.

## v0.72.1

Urgency: rides along

- an app's tests that call extend at the top of a file stop failing when rerun in one process; nothing to change.

## v0.72.0

Urgency: next round

- an extension whose icons script passes --toolbar-color reruns it and commits the two dark-mode icons, runs app-kit extension copy, adds "offscreen" to its manifest's permissions (no install warning) with its reason in store-listing.md, and calls toolbarIconFollowsMode() at the top of its worker; the README's "Toolbar icon in dark mode" says how.

## v0.71.4

Urgency: now

- an app whose AppMenu takes .settings_window() moves to this version at once: on 0.71.0 to 0.71.3, choosing Settings… freezes the app. Nothing in the app changes.

## v0.71.3

Urgency: next round

- an app on the plain look with labeled text fields takes this, with nothing to change: a resting label sits where the text starts and a multi-line field pads once; an app that set its own field padding or size (Friends and Family, Checkpoint) checks its risen labels, which now start 10 pixels in at the compact size.

## v0.71.1

Urgency: next round

- an iPhone app that asks Health its own questions about sleep asks them before startIphoneHealth or after its first send, since any Health sheet about sleep fails the plugin's reads while it is up.
- an iPhone app on iphone-health takes it; the person's answer to Health's sheet is no longer lost when the page asks Health twice at once, and startIphoneHealth answers health not asked when iOS's question fails.

## v0.71.0

Urgency: next round

- a Mac app whose window opens on the kit's start page adds .settings_window() to its AppMenu for Settings… with Open at Login (README, A window onto the hosted site).

## v0.70.3

Urgency: next round

- an iPhone app on the window goes back with a swipe from the left edge, through page loads and in-page moves made on a tap; nothing to change.

## v0.70.2

Urgency: next round

- an app whose server tests send a key through the Clerk stand-in (clerk.withKey()) gets the key's person instead of a 500.

## v0.70.1

Urgency: rides along

- an app may pass ttlSeconds 0 for a push Apple should not store; nothing to change

## v0.70.0

Urgency: rides along

- an iPhone app that wants Health's sleep on its server adds the iphone-health plugin, its entitlements and NSHealthShareUsageDescription, and calls startIphoneHealth with the address (README, iPhone Health).

## v0.69.3

Urgency: next round

- nothing to change; your iPhone check's test iPhone boots without its wallpaper and widgets, about half the CPU. An app that checks its own home-screen widget should not run the quiet step before that boot.

## v0.69.2

Urgency: next round

- nothing to change; a row's WindowButton now shows its hover, and a row that opens goes dark while the pointer is on its button.

## v0.69.1

Urgency: next round

- take this version; nothing to change. From the second update or restart after it, the app comes back in the Dock icon the person pinned.

## v0.69.0

Urgency: next round

- an app whose signed-in screen shows its name in a bar adds the signed-in picture and passes it as whileReturning, with firstPaint in its Vite config, which sets the mark; an app whose page is blank until its code loads, or that passes whileReturning={null}, draws its name instead (README, "The name before the code, in one picture or two").

## v0.68.0

Urgency: next round

- an Amazon-reading app can show a grocery cart's total and whether it has reached free delivery from readCart's subtotal and freeDelivery, each null when the page does not show it plainly; an app that does not read them changes nothing

## v0.67.0

Urgency: next round

- a Mac app that releases after each landing adds `"app-kit": { "mac-release": "<the folder holding src-tauri>" }` ("." at the root) to its repository's root package.json; once the Mac running the watcher passes --owner, an app without it stops releasing.

## v0.66.1

Urgency: next round

- an app whose test signals its server the moment it prints "listening on" (reminder-x's shutdown test) stops failing with 143.

## v0.66.0

Urgency: rides along

- an app that sends keep lists can read what each did on the phone with readIphoneKeepRecord and clear what it has sent on with clearIphoneKeepRecord (README, iPhone notifications, "Removing notifications handled elsewhere"); an app that does not need it changes nothing.

## v0.65.1

Urgency: rides along

- an iPhone app that wants dictation with punctuation adds the plugin to its shell, the two Info.plist keys, and uses AppRecognition when iphoneDictationReady() says yes; README section iPhone dictation; nothing changes for one that does not.

## v0.65.0

Urgency: next round

- a Mac window whose rows open a page gives each WindowRow `open: { ... }`, or puts `.opens("what VoiceOver reads") { ... }` on a row of its own layout, in place of its own hover fill and tap.

## v0.64.0

Urgency: next round

- to clear handled notifications, send applePayload({ keep }) through sendToApple when something is handled, pass covers on a summary alert, call keepIphoneNotifications(tags, sentAt) when the page learns what still waits, and add UIBackgroundModes remote-notification to project.yml; apps that do none of this see no change.

## v0.63.0

Urgency: next round

- a Mac or iPhone shell on the window plugin that opens WebviewUrl::External opens its window with site.start_page_window(app, StartPage::new(background, text)) and sets build.frontendDist to "../node_modules/app-kit/tauri/window/start" (README, "A window onto the hosted site"); a Mac app on app-kit mac release needs nothing, and its next release rewrites the build's folder paths and refuses one that still holds the home folder (README, "Releases and updates").

## v0.62.0

Urgency: next round

- a Mac app on `app-kit mac release` moves its update signing key from the Personal vault into the TestFlight vault with `op item move "<productName> update signing key" --current-vault Personal --destination-vault TestFlight`, checks the copy's fields and public key, and keeps the original in Recently Deleted until a release from the new vault publishes (README, "Releasing after each landing").

## v0.61.0

Urgency: next round

- an app with a privacy, terms or about page writes them after vite build with writePublicPages from app-kit/web/public-pages, and passes publicPages: true to serveBuiltPage.

## v0.60.0

Urgency: now

- An app on Railway moves every setting in railway.json or railway.toml into Railway before 2026-12-01, when Railway stops reading them, with Railway's command line 5.71.0 or later: railway config migrate --apply writes .railway/railway.ts, the draining time goes in the service's env as RAILWAY_DEPLOYMENT_DRAINING_SECONDS, railway config migrate cutover then railway config plan and apply on the owner's yes, then push the old file's deletion and check a deploy (README, "Railway's settings").

## v0.59.0

Urgency: next round

- on the sign-in screen, mark the email field autocomplete="username" (keeping type="email") and the code field autocomplete="one-time-code" with inputMode="numeric"; signInByCode fails until both are set, and an app whose tests sign in through a step of their own checks the two markers there. The README's Password managers section has the icon request to send 1Password.

## v0.58.2

Urgency: rides along

- a menu bar app's panel stops playing the alert sound for keys it does not use once the app takes this version.

## v0.58.0

Urgency: next round

- an app run from a phone's Home Screen can take Web Push (see the README's "Notifications on the Home Screen"); Lighthouse is the first, and argon-watcher can move from its own copy

## v0.57.0

Urgency: rides along

- a Mac app with one window and a side column may draw it from AppWindow, SideColumn, SideRow and WindowButton, with SectionLabel's and WindowRow's new tones; Fleet and Buddy System are the two

## v0.56.2

Urgency: next round

- An app whose own tests start Playwright's full Chromium (launchPersistentContext with the chromium channel, as extension tests do) spreads withoutDockIcon(chromium) from app-kit/testing/playwright-dock into its launch options; apps on the extension harness change nothing in their code: from this version the harness starts its Chromium from a copy kept out of the Dock, so taking it is the fix; apps on openInBrowser change nothing.

## v0.56.1

Urgency: rides along

- a work's title and reading text can take bookTitle and readingText from app-kit/web, in the book face FONTS.book from app-kit/look

## v0.56.0

Urgency: rides along

- an app on catchUp drops its `now` argument and sets `readFrom` from the person's choice (HOW_FAR_BACK, readFromFor); FIRST_READ_DAYS is gone

## v0.55.2

Urgency: rides along

- a menu bar app may give a CompactRow an icon on the left with RowIcon, and a dot and a ⌘ key on the right, and place RowIcon and RowDot in its own rows; nothing to change

## v0.55.0

Urgency: rides along

- An extension's first Web Store release goes Unlisted: on an item never published, app-kit extension dashboard fill now stops before saving anything unless store-listing.md's Visibility line says Unlisted; make it "- Visibility: Unlisted, to invited testers."

## v0.54.0

Urgency: rides along

- an app with a demo Google account for its verification video can use app-kit google demo-reset

## v0.53.0

Urgency: next round

- an app on the plain look may set its own paper and highlight together, light and dark, beside its accent: Look.plain(accent:background:) on the Mac (Accent is now LightDark, the default accent Look.defaultAccent), lookTheme({ name: 'plain', accent, background }) on the web, and for an extension a look.json beside its manifest, which takes the place of a page's --accent-light and --accent-dark (Getter moves its accent there, then runs app-kit extension copy); the kit refuses colors whose text reads under 4.5 to 1; plainColors takes { accent, background }; a side page takes its own width with MenuBarPanel(width:sideWidth:) and snapshot(width:sideWidth:) (Beeline sets 380 beside its 480 list); in the plain look a row's arrow shows only when it is selected and a side page's groups sit under a hairline.

## v0.52.4

Urgency: next round

- nothing to change; a worktree's iPhone Simulator made from this version on is deleted once the worktree is gone.

## v0.52.3

Urgency: next round

- An app whose Xcode project embeds an app extension, such as metamax's share extension, uploads it signed, after assigning its App Group on Apple's developer site as the upload's stop line says; others change nothing.

## v0.52.2

Urgency: next round

- An app that passes signUp to SignInGate takes this so a new address gets an emailed code instead of "There is no account"; others need nothing.

## v0.52.1

Urgency: rides along

- Nothing to change; app-kit/command-line also exports runByThread(env) for any command whose purpose is a window for the owner.

## v0.52.0

Urgency: next round

- an app that builds Order values by hand adds inStore and deliveredOn; one that reads an order's page can take readOrderPage for counts, weights, prices and substitutions.

## v0.51.0

Urgency: rides along

- nothing to change; an app that works out CPU between two readings can call coresBetween, parsePs and psArguments from app-kit/server/process-usage, as the README's Cores per process between two readings section shows

## v0.50.0

Urgency: next round

- An extension headed for the Chrome Web Store can run `app-kit extension dashboard fill` to type store-listing.md into its dashboard item and read it back; a store-listing.md whose Data collected names a data use the dashboard has no box for (such as "Web browsing activity" for "Web history") now fails `app-kit extension listing`.

## v0.49.0

Urgency: next round

- copy the kit's worker files again (bun run app-kit extension copy), pass each job's signal to every fetch it makes through within(signal), drop the job's own one-run-at-a-time flag, and have the extension's unit test hold that every request in shim.networkRequests carried a signal, as the README's Jobs on a clock section shows

## v0.48.0

Urgency: now

- add @electric-sql/pglite-prepopulatedfs as a dev dependency at exactly your @electric-sql/pglite version, and move the two together, so test databases stop timing out on a busy Mac; without it tests run as before and print one line saying so.

## v0.47.2

Urgency: rides along

- Messages Service moves to this tag for its first release; an app signed with a Developer ID certificate now notarizes on release and may name the certificate by its fingerprint.

## v0.47.1

Urgency: next round

- an app whose tsconfig sets noUncheckedIndexedAccess, or leaves out allowImportingTsExtensions, can now import app-kit/command-line, app-kit/extension/host and the other exports without errors inside the kit

## v0.47.0

Urgency: rides along

- a menu bar app in the plain look can draw its panel in sections with PanelSectionLabel, ProblemRow, CompactRow and CompactList, and Footer(lineAbove:), as the README's menu bar theme section shows; on upgrade every plain app's selected fill is darker and its ok and warn words a shade darker in light, a Swift window's section labels are secondary gray, and a plain panel's header title is 15 points, with nothing to change

## v0.46.1

Urgency: rides along

- a steps file's outsideImage path is read from the steps file's folder, no longer the folder the command ran in
- a steps file for store images sets timeZone and locale, and names clockAt's offset

## v0.46.0

Urgency: rides along

- an app that lets in a list of people can use requireInvited with invitedCheckByEmail and clerkAllowlist, and an app whose index.html draws a wordmark before its code loads can pass firstPaint a font, as the README says

## v0.45.6

Urgency: next round

- an app that mounts messagesServiceRoutes passes `account` (how the person knows their own account, such as their email), and a page calls openConnectLink(teamId, link)
- an app that wants texts from Messages Service mounts messagesServiceRoutes from app-kit/tauri/apple-messages/server (README "Reading Apple Messages"); nothing changes for one that does not

## v0.45.4

Urgency: rides along

- CHANGES.md gives each version's urgency (now, next round or rides along); app-kit's apps round now starts each app's upgrade thread itself, so an app's own threads need do nothing

## v0.45.3

Urgency: next round

- an app that reads Apple Messages on the Mac can take app-kit/tauri/apple-messages (README "Reading Apple Messages"); nothing changes for one that does not

## v0.45.2

Urgency: rides along

- CHANGES.md says what each version asks of an app; read it from your tag forward when you move to a newer one.

## v0.45.1

Urgency: rides along

- An extension can hold its Chrome Web Store listing in store-listing.md and check it against its manifest with `app-kit extension listing`. Nothing changes for an extension that does not.

## v0.45.0

Urgency: next round

- An extension's manifest.json must sit at its checkout's root, its paths pointing into its code folder: `app-kit extension install-host` refuses a manifest in a subfolder, and the kit's self-reload reads the commit from `.git` beside the manifest. Move it there, and call `layoutProblems` from `app-kit/extension/layout` in the extension's own test.

## v0.44.0

Urgency: next round

- Browser tests against a Clerk development instance can sign one user in per test worker with `testSignedInPerWorker` from `app-kit/authentication/clerk/playwright`, which keeps a suite under Clerk's request limit. Switch to it where a suite signs in per test.

## v0.43.1

Urgency: now

- Google sign-in through Clerk: "Continue as" tells Google which account, and a first sign-in comes back with one page load. Take it in by moving to this version; nothing else changes.

## v0.43.0

Urgency: next round

- An iPhone app with Google sign-in in Apple's sheet passes `iphoneSignIn` to the sign-in gate, which then draws the wordmark with one line during the steps, never a form. Drop any in-between screens the app drew itself.

## v0.42.0

Urgency: next round

- `app-kit/amazon-cart` builds the request that adds a product to a cart from its page, and the extension worker's `amazon-never-sent.js` lists the Amazon requests no extension sends. Only Amazon-reading apps are concerned.

## v0.41.0

Urgency: next round

- An app on the Mac window draws one `UpdateLine` from `app-kit/tauri/window` in place of `NewBuildLine` and of 0.40's `AppUpdateLine`, which is gone: `<UpdateLine appName="Argon" scheme="com.example.argon" />`. `appUpdateMessage` became `updateMessage`, with `useUpdate` and `takeUpdate` for an app that draws its own line.

## v0.40.0

Urgency: next round

- A Mac app built with Tauri publishes releases with `app-kit mac release` and updates itself from them through the window plugin; `app-kit mac key` makes the signing key. An app with no Mac app is not concerned.

## v0.39.0

Urgency: next round

- `app-kit/amazon-cart` reads one store's Amazon cart page, and throws on a page that is not that store's cart. Only Amazon-reading apps are concerned.

## v0.38.0

Urgency: next round

- A Tauri Mac app can publish a release with one command and update itself from its releases (the window plugin's updates). Adopt it in place of an app's own release script.

## v0.37.1

Urgency: rides along

- `app-kit/server/process-usage` reads a macOS process's CPU time, memory and disk. Nothing changes for an app that does not use it.

## v0.37.0

Urgency: next round

- `lookTheme` always returns a theme with color schemes, light and dark, and gives its colors as CSS variables (`colorVariables`); a console-look app follows the system's light or dark. An app that passed the theme a fixed mode checks its screens in both.
- A web app on a phone can offer `TextSizeSetting`, a size chosen on this device from 85% to 200% over the phone's Text Size.

## v0.36.0

Urgency: rides along

- `app-kit iphone run sim` shuts each Simulator it boots down ten minutes after its app starts, with at most two at once. Nothing to change.

## v0.35.0

Urgency: next round

- `app-kit testflight upload` signs with a distribution certificate read from 1Password, and deletes only the keychain its own build made. An app that uploads to TestFlight adds the certificate's item as the README says.

## v0.34.0

Urgency: next round

- `app-kit/amazon-orders` reads Amazon's order pages from their HTML. Only Amazon-reading apps are concerned.

## v0.33.6

Urgency: next round

- An app's install of the kit no longer carries the kit's own AGENTS.md and CLAUDE.md, so an app's agents stop reading the kit's maintainer rules. Move to it.

## v0.33.4

Urgency: next round

- `AccountMenu`, a quiet button at the right of the app's bar that says who is signed in, the app's own items and Sign out. Replace an app's own account menu with it.

## v0.33.2

Urgency: next round

- The window plugin builds the standard Mac menu bar, with About naming the build's commit. A Tauri Mac app drops its own menu code.

## v0.33.1

Urgency: rides along

- iPhone notifications can be quiet and can set a count on the app's icon.

## v0.33.0

Urgency: next round

- `showLink` in the extension worker brings forward a tab already showing a link before it opens another, and two requests for one link share one answer. An extension that opened its own tabs switches to it.

## v0.32.0

Urgency: next round

- The Chrome stand-in for extension tests covers what extensions' own copies needed (tabs, windows, host permissions) and refuses the network. Delete an extension's own copy of a Chrome stand-in.

## v0.31.2

Urgency: next round

- `app-kit/server/every` runs a job on a clock that never runs twice at once and stops with the server. Replace an app's own setInterval jobs with it.

## v0.31.1

Urgency: next round

- `age` and `useNow` say how long ago something happened in one set of words ("5m ago", "yesterday", "Oct 9"). Replace an app's own "how long ago" with them.

## v0.31.0

Urgency: rides along

- The command-line runner gives back a program's output and its errors apart (`stdout`, `stderr`) as well as together (`out`).

## v0.30.0

Urgency: next round

- `app-kit/command-line`: the `--version` line with its commit, help and wrong usage with their exit codes, color on a terminal only, opening the browser, the worktree warning, a 1Password read, and the runner for outside programs. A command-line tool replaces its own copies with it.

## v0.29.0

Urgency: now

- A server on `appServer` refuses writes other websites send. A site that must call the app with the person's cookies is listed in `appServer({ otherSites })`; check that every legitimate caller still gets through.

## v0.28.0

Urgency: next round

- One tokens file, `app-kit/look`, owns both looks' colors and sizes; the MUI themes, the extension stylesheet and the Swift pieces are built from it. An extension's pages can take the plain look's `look.css`, which `app-kit extension copy` writes. Drop an app's own copies of the colors.

## v0.27.0

Urgency: next round

- The menu bar theme draws in the plain look by default; a Swift app that wants the console look chooses it.

## v0.26.1

Urgency: rides along

- The crash screen and the not-found page draw their message in the theme's grey again.

## v0.26.0

Urgency: next round

- Every project's test start-up file is `app-kit/testing/start-up`: name it in bunfig.toml's preload and delete the project's own copy.

## v0.25.2

Urgency: rides along

- `app-kit testflight upload` works for a Tauri project in a subfolder.

## v0.25.0

Urgency: next round

- `app-kit/server/start`: `appServer({ service })` gives a health route with the commit, a request log that never prints a query, JSON errors, and `listen` stops cleanly on a redeploy. Replace a server's own start with it.

## v0.24.0

Urgency: next round

- The Swift Mac app package (`swift/mac-app`): the log, launch at login, the Dock icon while a window is open, the native messaging host, the build for About and the refresh after wake. A Swift Mac app replaces its own copies with it.

## v0.23.1

Urgency: next round

- `app-kit icons render` draws every icon an app ships (Mac, iPhone, Tauri, menu bar, extension and web) from its drawings. Replace an app's own icon script with it.

## v0.23.0

Urgency: next round

- `nameApp` and `useTitle` give each screen a page title, and `NotFound` draws at an address the app does not know, never a redirect home. Use them in place of an app's own.

## v0.22.0

Urgency: next round

- Signing out forgets the account the gate offers to continue as, and a session the server ends keeps it. Move to it; nothing else changes.

## v0.21.0

Urgency: rides along

- A menu bar row can open its page beside the list, as a menu's submenu does.

## v0.20.0

Urgency: next round

- The menu bar theme draws a light look on a Mac set to Light, and switches while open. Check a menu bar app's own colors in both.

## v0.19.0

Urgency: rides along

- The menu bar panel opens again at its top, takes rows without a name, an on-open hook and one-line header titles.
