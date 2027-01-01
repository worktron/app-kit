#!/usr/bin/env bun
// app-kit <part> <command>: the kit's command line. The extension kit copies the
// kit's worker files and the plain look's stylesheet into an extension, checks the copy, prints an extension's
// ID, tells Chrome about a native host, and prints a native host's status, or
// why nothing is connected. The iPhone part builds a Tauri app and starts it on
// a Simulator or a paired iPhone. The iPhone simulator part sends a
// simulator's sound to BlackHole so it plays nowhere. The TestFlight part uploads
// an iPhone build, and watches apps' main to upload after each landing. The Mac
// part publishes a Mac app's release, which its installed copies update to, and
// makes the key that signs it. The icons part draws every icon an app ships from
// its drawings. The Android part builds a Tauri app and starts it on a headless
// emulator, and the Play part uploads an Android build to Google Play's internal
// testing. The people part has AI testers play an app's made-up people and
// writes the run's record. The google part sets a demo Google account's inbox and calendar
// for an app's verification and demo videos. The Apple TV part runs an Apple TV
// app's tests on a silent Simulator and installs it on the paired Apple TV.

import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { answerHelpOrVersion, versionLine, wrongUsage } from '../command-line/index.ts'
import packageJson from '../package.json'

// Each part loads only when its command is asked for, after its arguments are checked here, so help, --version and
// wrong usage start in the time Bun itself takes, and one part's dependencies never slow another's command.
// test/command.test.ts runs wrong usage from a kit that holds no other part. extension dashboard, google and people are
// the commands whose parts read their own arguments, so they load those parts first.

const USAGE = `app-kit <part> <command>

  android run emulator [--reverse <port>]...
                              from a Tauri app's checkout: build its Android app for
                              debugging and start it on an Android emulator with no window
                              and no sound, from the one image every checkout shares; the
                              emulator reaches this Mac's localhost on the page's port and
                              each --reverse port. At most two run on the Mac at once, and
                              each shuts down 10 minutes after the app starts, or when the
                              checkout is gone. How to tap and look at it: the README's
                              "Testing the Android app yourself"
  android keep <serial> [<minutes>]
                              move the shut-down time of an emulator android run started
                              to <minutes> from now, 10 by default and 30 at most
  apple-tv check [all|unit|<Class>/<test>] [--stand-in <file>] [--log-subsystem <name>] [--setting NAME=value]...
                              from an Apple TV app's folder (its XcodeGen project.yml): run
                              its tests, every one, the unit tests, or one screen test, on a
                              tvOS Simulator of the run's own, made silent before it boots
                              and deleted after, with no window; the screen tests reach the
                              app's stand-in server, a TypeScript file run from the checkout's
                              top folder with RUN_DIR set, that prints "[stand-in] ready at
                              http://127.0.0.1:<port>"; keeps build/app.log under the log
                              subsystem (the bundle id by default), build/test.log and
                              build/screenshots, and fails a built app without its icon and
                              top shelf images
  apple-tv install [<TV name>] [--commit-setting NAME] [--setting NAME=value]...
                              build the app signed for its team, install it on the paired
                              Apple TV (the named one when several are paired) and print
                              the version and build the TV then holds; the build number is
                              the commit count, and the setting --commit-setting names gets
                              the commit. Never pairs or unpairs a TV
  extension copy <folder>     write the kit's worker files directly into <folder>, the
                              folder the worker imports them from, as extension/kit,
                              with look.css, the plain look's stylesheet for its pages;
                              refuses a folder whose copies live in a folder below it
  extension check <folder>    exit 3 when <folder>'s worker files or look.css differ from this kit's
  extension id [<folder>]     the extension's ID, from the key in <folder>/manifest.json
  extension listing [<folder>] [--json]
                              hold <folder>'s store-listing.md, the Chrome Web Store
                              listing, to its manifest.json, . by default: the summary,
                              each permission's reason, the remote-code answer, the 128
                              icon and the privacy link; prints passed, failed or yours
                              (the dashboard's steps) per line, or a JSON list with
                              --json, and exits 1 when any failed
  extension dashboard sign-in
                              open the Chrome Web Store dashboard in Google Chrome with a
                              profile kept for it, for you to sign in to Google once and quit
  extension dashboard read [<folder>] [--item <id>] [--zip <file>]
                              compare the item's dashboard (the extension in <folder>, . by
                              default; the item its manifest's key names) with its
                              store-listing.md, box by box, changing nothing; exits 1 when
                              any box differs
  extension dashboard fill [<folder>] [--item <id>] [--zip <file>] [--screenshots <folder>] [--visibility]
                              type store-listing.md into the item's Store listing, Privacy and
                              Test instructions pages, upload the 128 icon, the screenshots
                              and a newer zip, save each page as a draft, reload it and read
                              every box back; sets visibility only with --visibility, on an
                              item never published. Submits nothing; exits 1 when any box
                              does not read back
  extension install-host <name> <host> [<folder>] --description <text> [--from-worktree]
                              tell Chrome about the native host <name>: a launcher that
                              runs <host> (a program, or a TypeScript or JavaScript file
                              run by this Bun) and the manifest Chrome reads, allowing
                              the extension whose manifest.json is in <folder>, . by
                              default; refuses a worktree unless --from-worktree
  extension status <socket> [<name> [<folder>]]
                              the status a native host serving <socket> gives, as JSON:
                              the extension's build, commit and kept errors; when no
                              host answers, why and the fix, checking how Chrome is
                              told of the host <name> and the extension in <folder>
  google demo-reset <fixture file>
                              set the demo Google account the file names to its
                              messages and meetings: every message in its Inbox and Sent
                              goes to Trash and every event on its calendar is deleted
                              first; acts only on the account the demo grant is for
  google demo-grant <address> the owner's one-time step: allow the demo app (its client id
                              and secret in 1Password, "Google demo grant <address, with ' at ' for @>") in
                              <address>'s own Chrome, and save the refresh token beside them
  icons render [<drawings>] [--icon-set <set>]... [--tauri <src-tauri>] [--menu-bar <imageset>]
               [--extension <folder>] [--toolbar-color <#hex>] [--web <folder>]
               [--android-background <#hex>]
                              draw every icon an app ships from the drawings in
                              <drawings> (design/icon by default): app-icon.svg, 1024
                              square with its tile on Apple's grid, mark.svg and
                              glyph.svg. --icon-set fills an Xcode AppIcon.appiconset
                              from its Contents.json, the Mac's from the app icon and the
                              iPhone's from its tile; --tauri the icons tauri.conf.json
                              lists; --menu-bar copies glyph.svg into a template image
                              set; --extension writes icon-16, -32, -48 and -128 from
                              the mark, the 16 and 32 in --toolbar-color when given,
                              and then icon-16-dark-mode and icon-32-dark-mode for
                              Chrome's dark mode in #e3e3e3;
                              --web writes favicon.ico, apple-touch-icon.png, icon-192.png
                              and icon-512.png. A --tauri app with an Android project
                              (gen/android) gets its launcher icons too: the adaptive
                              icon, the mark on --android-background with a one-colour
                              layer for themed icons, the older square and round icons
                              from the tile, and ic_launcher-playstore.png, the 512 Play
                              Store icon, beside the res folder.
                              Needs sharp: bun add -d sharp
  iphone run sim [<udid> | --device-type <type>] [--downloads]
                              from a Tauri app's checkout: build its iPhone app and start
                              it on this checkout's own Simulator (made when it has none, an
                              iPhone 17, named after the app, and in a worktree after its
                              folder too), with no window and its sound sent to BlackHole;
                              <udid> picks another Simulator, never one made for another
                              checkout. At most two run on the Mac at once, and one this
                              boots shuts down 10 minutes after the app starts, or when the
                              checkout is gone; the Mac keeps the four used last.
                              --device-type runs it on this checkout's own Simulator of
                              another size, an iPhone or iPad as xcrun simctl list
                              devicetypes names it ("iPad (A16)", "iPhone 17 Pro Max"),
                              one a run, each one of the four.
                              --downloads lets iOS fetch its Siri, speech and language
                              files, 1.3 GB, for an app that tests dictation or speech.
                              How to tap and look at it: the README's "Testing the iPhone
                              app yourself"
  iphone run phone [<udid>]   build it signed for development and start it on the paired
                              iPhone, first adding the phone to the team's development
                              profile when none holds it; <udid> picks the phone
  iphone-simulator keep <udid> [<minutes>]
                              move the shut-down time of a booted Simulator to <minutes>
                              from now, 10 by default and 30 at most
  iphone-simulator shut-down-idle [<udid>]
                              one look of the idle check a background job runs each minute:
                              a booted Simulator iphone run sim did not boot shuts down
                              once 10 minutes pass with no program using it; <udid> looks
                              at that one alone; each decision is a line in simulators.log
  iphone-simulator for-checkout "<name>" [--device-type <type>]
                              print the udid of this checkout's own Simulator of that name
                              for the app's own script to boot, made when it has none: an
                              iPhone 17, or the device <type> names as simctl create takes
                              it ("iPad (A16)"). It is one of the four the Mac keeps
  iphone-simulator quiet <udid> [--downloads]
                              send the simulator <udid>'s sound to BlackHole: a booted
                              one restarts once when it plays elsewhere, a shut-down
                              one has the setting saved for its next boot, and its
                              wallpaper, widgets and downloads switched off for that boot
                              (--downloads leaves the downloads on); prints one line, and
                              exits 0 even when BlackHole is missing, 1 only when the
                              simulator did not boot again
  mac release [--token-only]  from a Tauri app's folder, at landed code: build its Mac app
                              signed by the identity tauri.conf.json names, sign the update
                              with the key in 1Password's TestFlight vault, and publish it
                              as the next release in the public GitHub repository its
                              updater asks, which every installed copy then offers as an
                              update; --token-only reads the keys only through the
                              keychain's 1Password token, never the signed-in op;
                              an app whose root package.json declares
                              "app-kit": { "windows-release": "<workflow file>" } and no
                              Mac release ships only on Windows: its workflow's signed
                              installer is what is published, and nothing when it fails
  mac watch [--gh-user <login>] [--owner <login>]... [<git url>[#<folder>]...]
                              one pass: for each app whose main moved and changed its Mac
                              app since its last release, release main's commit from a
                              clone of its own; the apps are those named, and each one in
                              an --owner account's own repositories whose root package.json
                              declares "app-kit": { "mac-release": "<folder>" }, or
                              "windows-release" alone for an app that ships only on
                              Windows; gh asks and
                              publishes as <login>; one line per decision in
                              ~/.local/state/app-kit/mac-release/mac-release.log;
                              exits 1 when a step failed for any app
  mac key <owner>/<repository>
                              make the key that signs the app's updates, once, keep it in
                              1Password's TestFlight vault, and print the plugins.updater
                              block for tauri.conf.json, with <owner>/<repository> the
                              releases' public repository; refuses when the key exists
  mac release [--token-only] [--first-release]
                              from a Swift app's folder, whose package.json has
                              "app-kit": { "swift-release": … }: build it with its own
                              build command at landed code, sign it, notarize it for a
                              Developer ID, sign the update with its Sparkle key from
                              1Password's TestFlight vault, and publish it to its target,
                              a public GitHub repository's releases or a folder its own
                              deploy serves; --first-release takes a folder feed that is
                              not found as no release yet; exits 0 published, 3 the app
                              did not build, 4 it holds this Mac's folder paths, 1 else
  mac key                     from a Swift app's folder: make its Sparkle update key,
                              once, keep it in 1Password's TestFlight vault, and print the
                              Info.plist lines; refuses when the key exists
  mac sparkle <folder>        copy the kit's pinned Sparkle.framework into <folder>, an
                              app's Contents/Frameworks, downloading and checking it once
  people serve <people file> <run folder> [--no-record] [--only <person>]...
                              serve the app of a project's AI testers: start its seeded
                              serve command, open a hidden browser for each of the people
                              its people file names, all on one address, make each one's
                              locked folder in <run folder>, which is new and outside every
                              checkout, and print "ready <address>"; stops on SIGTERM, when
                              start is done, or when the run's time is up. Refuses, before
                              anything starts, a checkout with changes or a commit not on
                              origin's default branch, unless --no-record or --only says
                              the run is for trying and writes no record
  people start <run folder>   start each person's agent on this Mac's Claude Code sign-in,
                              never an API key, once their first task can come; wait for
                              everyone, then stop the app; exits 1 when anyone did not
                              hand in their report, which ends the run for all
  people act <run folder> <person> <act file>
                              do one act at the app and print what the person is told; the
                              one command an agent may run
  people findings <run folder> [--check]
                              write findings.md: every problem, task given up and stumble,
                              worst first, each waiting for its outcome; --check changes
                              nothing and exits 1 while one has none
  people record <run folder>  add the run to .claude/plans/ai-tester-runs.md in the checkout
                              it was served from, landing nothing; exits 1 and writes
                              nothing unless everyone in the people file played every task
                              to its end, every finding has an outcome, and the commit was
                              on origin's default branch when the run began
  play upload                 from a Tauri app's checkout: build its Android App Bundle
                              signed with its upload key from 1Password's TestFlight vault,
                              numbered one past every build Google Play holds, and put it
                              on the internal testing track; an app Play does not know yet
                              is built as build 1 with the steps to upload it by hand
  play key                    make the app's upload key, once, and keep it in 1Password's
                              TestFlight vault; refuses when the key exists
  testflight upload [--token-only]
                              from a Tauri app's checkout at a commit of origin/main,
                              or a folder holding an XcodeGen project.yml: build its
                              iPhone or Apple TV app, check it, upload it to TestFlight
                              and wait until App Store Connect has processed it.
                              --token-only reads the key only through the keychain's
                              1Password token, never the signed-in op
  testflight watch [--gh-user <login>] [--owner <login>]... [<git url>[#<folder>[=<name>][+<shared>]...]...]
                              one pass: for each app whose main moved and changed its
                              iPhone app, or whose newest build expires within 15 days,
                              build main's commit in a clone of its own and upload it;
                              the apps are those named, and each one in an --owner
                              account's own repositories whose root package.json
                              declares "app-kit": { "testflight": "<folder>" }, or a
                              list of them; gh asks as <login>; #<folder> names a
                              Tauri project, or an XcodeGen project.yml, in a
                              subfolder; =<name> names a second app of one
                              repository, kept and logged under it; +<shared> names
                              a folder outside the app's own it is built from, whose
                              changes count as the app's; one line per
                              decision in
                              ~/.local/state/app-kit/testflight/testflight.log;
                              exits 1 when a step failed for any app
  updates set-up [--identity <fingerprint>]
                              from an app's checkout: set up every Mac, Windows and
                              iPhone or Apple TV shell it holds so each landing reaches installed
                              copies and TestFlight with nobody running anything: a Mac
                              app's public releases repository, its update key in
                              1Password's TestFlight vault, its updater settings and
                              signing identity, then "app-kit": { "mac-release": … }; an
                              app that ships only on Windows the same, less the
                              identity, then "windows-release" once its workflow is
                              there; an
                              iPhone app's "app-kit": { "testflight": … }, its
                              export-compliance answer and, built with Tauri, the
                              scene declaration that keeps its page clear of the
                              notch when the phone is sideways; checks the App Store icon and
                              App Store Connect's app record and tester group; never
                              replaces a key, address or identity the app has; safe to
                              run again; --identity names the signing identity by its
                              fingerprint when the keychain holds no one Developer ID;
                              exits 3 when something waits on a person
  updates check               the same, asking only: says what is missing and changes
                              nothing; exits 3 when anything is
  web drive <address> <steps.json> <out folder>
                              drive the app served at <address> in a fresh hidden
                              Chromium from a steps file, for a persona walk-through or a
                              store's screenshots: goto, click, fill, waitFor, signIn,
                              clockAt, advance, read (the accessibility tree printed and a
                              screenshot) and shot (an image at the steps file's size:
                              phone, desktop, chrome-store, iphone-6.3, iphone-6.9,
                              ipad-13); refuses every request not to <address>, and plays
                              no sound; the README's "Driving the app headless" has the
                              format; exits 1 when a step failed
  --version                   this kit's version and the commit it runs from

Exit codes: 0 done; 1 the command failed; 2 wrong usage; 3 check found worker
files that differ, or testflight upload's or mac release's app did not compile, or
play upload needs a person first (a tool, the signing block, a 1Password item),
or updates set-up or check found something missing or waiting on a person;
4 status found no host answering.`


/** install-host's arguments: three words at most, and its two flags. Null for wrong usage. */
function installHostArguments(args: string[]) {
  const words: string[] = []
  let description: string | undefined
  let fromWorktree = false
  for (let at = 0; at < args.length; at++) {
    if (args[at] === '--description' && at + 1 < args.length) description = args[++at]
    else if (args[at] === '--from-worktree') fromWorktree = true
    else if (args[at]!.startsWith('-')) return null
    else words.push(args[at]!)
  }
  const [name, host, folder = '.', ...extra] = words
  if (!name || !host || extra.length || description === undefined) return null
  return { name, host, extensionFolder: folder, description, fromWorktree }
}

async function extension([command, ...args]: string[]): Promise<boolean> {
  if (command === 'dashboard') return await (await import('../extension/dashboard/command.ts')).dashboard(args)
  if (command === 'install-host') {
    const options = installHostArguments(args)
    if (!options) return false
    const installed = (await import('../extension/host/index.ts')).installHost(options)
    console.log(`Wrote ${installed.manifest}, which tells Chrome to start ${installed.launcher} for the extension ${installed.extensionId}.`)
    console.log(`The host's errors go to ${installed.errorLog}.`)
    console.log(`Load the extension in Chrome from: ${installed.extensionFolder}`)
    return true
  }
  if (command === 'status' && args.length >= 1 && args.length <= 3) {
    const [socket, name, folder] = args as [string, string?, string?]
    const { diagnoseHost, hostStatus, NotConnected } = await import('../extension/host/index.ts')
    try {
      console.log(JSON.stringify(await hostStatus(socket), null, 2))
    } catch (error) {
      if (!(error instanceof NotConnected)) throw error
      console.log(JSON.stringify({ connected: false, ...diagnoseHost({ name, extensionFolder: folder }) }, null, 2))
      process.exit(4)
    }
    return true
  }
  if (command === 'listing') {
    const json = args.includes('--json')
    const words = args.filter((word) => word !== '--json')
    if (words.length > 1 || words[0]?.startsWith('-')) return false
    const { listingChecklist, privacyPolicyAnswers, privacyPolicyLink } = await import('../extension/listing.ts')
    const folder = words[0] ?? '.'
    const items = listingChecklist(folder)
    const link = privacyPolicyLink(folder)
    const firstYours = items.findIndex((item) => item.result === 'yours')
    if (link) items.splice(firstYours === -1 ? items.length : firstYours, 0, await privacyPolicyAnswers(link))
    if (json) console.log(JSON.stringify(items, null, 2))
    else {
      for (const item of items) console.log(`${item.result.padEnd(6)}  ${item.line}`)
      console.log('These checks compare the listing file with the manifest. Whether each sentence is true is yours to read.')
    }
    if (items.some((item) => item.result === 'failed')) process.exit(1)
    return true
  }
  const [argument, ...extra] = args
  if (extra.length) return false
  if (command === 'copy' && argument) {
    const { copyWorker } = await import('../extension/copy.ts')
    console.log(`Copied ${copyWorker(argument).join(', ')} into ${argument}`)
  } else if (command === 'check' && argument) {
    const { workerCopyDiffers } = await import('../extension/copy.ts')
    const differs = workerCopyDiffers(argument)
    if (differs.length) {
      console.error(`${differs.join(', ')} in ${argument} differ from app-kit ${packageJson.version}; run: bun run app-kit extension copy ${argument}`)
      process.exit(3)
    }
  } else if (command === 'id') {
    const manifest = JSON.parse(readFileSync(join(argument ?? '.', 'manifest.json'), 'utf8'))
    if (!manifest.key) throw new Error('The manifest has no key, so its ID changes from profile to profile')
    console.log((await import('../extension/host/index.ts')).extensionId(manifest.key))
  } else {
    return false
  }
  return true
}

/** A toolbar color, #rgb or #rrggbb. */
const isColor = (value: string) => /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value)

/** icons render's arguments: the drawings folder at most, and its flags. Null for wrong usage. */
function iconsArguments(args: string[]) {
  const words: string[] = []
  const iconSets: string[] = []
  const flags: Record<string, string> = {}
  const single = ['--tauri', '--menu-bar', '--extension', '--toolbar-color', '--web', '--android-background']
  for (let at = 0; at < args.length; at++) {
    const flag = args[at]!
    const value = args[at + 1]
    if ((flag === '--icon-set' || single.includes(flag)) && value !== undefined && !value.startsWith('--')) {
      at++
      if (flag === '--icon-set') iconSets.push(value)
      else if (flag in flags) return null
      else flags[flag] = value
    } else if (flag.startsWith('-')) return null
    else words.push(flag)
  }
  const [drawings = 'design/icon', ...extra] = words
  const color = flags['--toolbar-color']
  if (extra.length || (color !== undefined && (!isColor(color) || !flags['--extension']))) return null
  const background = flags['--android-background']
  if (background !== undefined && (!isColor(background) || !flags['--tauri'])) return null
  const options = {
    drawings,
    iconSets,
    tauri: flags['--tauri'],
    menuBar: flags['--menu-bar'],
    extension: flags['--extension'],
    toolbarColor: color,
    web: flags['--web'],
    androidBackground: background,
  }
  if (!iconSets.length && !options.tauri && !options.menuBar && !options.extension && !options.web) return null
  return options
}

async function icons([command, ...args]: string[]): Promise<boolean> {
  const options = command === 'render' ? iconsArguments(args) : null
  if (!options) return false
  const { renderIcons } = await import('../icons/render.ts')
  const written = await renderIcons(options)
  console.log(`Drew ${written.length} icon files from ${options.drawings}; commit them with the drawings.`)
  return true
}

/**
 * A watcher's arguments, `[--gh-user <login>] [--owner <login>]... [<git url>...]`, both watchers' way: at least one
 * account or address. Null for wrong usage.
 */
function watchArguments(args: string[]): { urls: string[]; owners: string[]; ghUser?: string } | null {
  let ghUser: string | undefined
  const owners: string[] = []
  let rest = args
  while (rest[0] === '--gh-user' || rest[0] === '--owner') {
    const value = rest[1]
    if (!value || value.startsWith('-')) return null
    if (rest[0] === '--owner') owners.push(value)
    else if (ghUser === undefined) ghUser = value
    else return null
    rest = rest.slice(2)
  }
  if ((owners.length === 0 && rest.length === 0) || rest.some((url) => url.startsWith('-'))) return null
  return { urls: rest, owners, ghUser }
}

async function mac([command, ...args]: string[]): Promise<boolean> {
  let code: number
  // A Swift app's folder (release settings in its package.json, no src-tauri) releases and makes its key the Swift way.
  const swift = (await import('../swift/mac-release/app.ts')).isSwiftApp(process.cwd())
  const flags = new Set(args)
  if (command === 'release' && swift && args.every((arg) => arg === '--token-only' || arg === '--first-release') && flags.size === args.length) {
    code = await (await import('../swift/mac-release/release.ts')).releaseSwift({ cwd: process.cwd(), tokenOnly: flags.has('--token-only'), firstRelease: flags.has('--first-release') })
  } else if (command === 'key' && swift && args.length === 0) {
    code = await (await import('../swift/mac-release/key.ts')).makeSwiftKey({ cwd: process.cwd() })
  } else if (command === 'sparkle' && args.length === 1 && !args[0]!.startsWith('-')) {
    code = await (await import('../swift/mac-release/sparkle.ts')).copySparkle(args[0]!)
  } else if (command === 'release' && !swift && (args.length === 0 || (args.length === 1 && args[0] === '--token-only'))) {
    code = await (await import('../tauri/mac-release/release.ts')).release({ cwd: process.cwd(), tokenOnly: args[0] === '--token-only' })
  } else if (command === 'watch') {
    const watched = watchArguments(args)
    if (!watched) return false
    // Each failure is a line in the watcher's log; the exit code says a pass had one.
    code = (await (await import('../tauri/mac-release/watch.ts')).watch(watched)) > 0 ? 1 : 0
  }
  else if (command === 'key' && args.length === 1 && !args[0]!.startsWith('-')) code = await (await import('../tauri/mac-release/key.ts')).makeKey({ cwd: process.cwd(), repository: args[0]! })
  else return false
  if (code !== 0) process.exit(code)
  return true
}

async function android([command, ...args]: string[]): Promise<boolean> {
  const port = (text: string | undefined) => Number.isInteger(Number(text)) && Number(text) > 0 && Number(text) < 65536
  if (command === 'run' && args[0] === 'emulator') {
    const rest = args.slice(1)
    if (rest.length % 2 !== 0 || rest.some((arg, index) => (index % 2 === 0 ? arg !== '--reverse' : !port(arg)))) return false
    const reverse = rest.filter((_arg, index) => index % 2 === 1).map(Number)
    const code = await (await import('../tauri/android-run/index.ts')).runAndroid({ cwd: process.cwd(), reverse })
    if (code !== 0) process.exit(code)
    return true
  }
  const [serial, ...extra] = args
  if (!serial || !/^emulator-\d+$/.test(serial)) return false
  const { stateFolder } = await import('../tauri/state.ts')
  const lifetime = await import('../tauri/android-run/lifetime.ts')
  const { tools } = await import('../tauri/android-run/index.ts')
  const { runCommand } = await import('../command-line/run.ts')
  const { adb } = tools(process.env)
  // adb by its path in the SDK, as android run calls it, since a shell's PATH may lack it.
  const run: import('../command-line/run.ts').Run = (command, more) => runCommand(command[0] === 'adb' ? [adb, ...command.slice(1)] : command, more)
  const folder = stateFolder('emulators')
  // The watcher android run starts for each emulator, in a session of its own; not a command for people.
  if (command === 'watch' && extra.length === 1 && /^\d+$/.test(extra[0] ?? '')) {
    const emulatorPid = Number(extra[0])
    await lifetime.watchEmulator({ folder, run }, serial, emulatorPid > 0 ? emulatorPid : null)
    return true
  }
  if (command !== 'keep' || extra.length > 1 || (extra.length === 1 && !(Number.isInteger(Number(extra[0])) && Number(extra[0]) >= 1))) return false
  const minutes = extra.length ? Number(extra[0]) : lifetime.MINUTES
  const held = await lifetime.keep({ folder, run }, serial, minutes)
  if (!held) {
    console.error(`[android] app-kit holds no running emulator ${serial}`)
    process.exit(1)
  }
  console.log(`[android] ${serial} shuts down at ${lifetime.clock(held.until)}, in ${Math.min(minutes, lifetime.MOST_MINUTES)} minutes`)
  return true
}

async function play([command, ...args]: string[]): Promise<boolean> {
  if (args.length) return false
  let code: number
  if (command === 'upload') code = await (await import('../tauri/play/upload.ts')).playUpload({ cwd: process.cwd() })
  else if (command === 'key') code = await (await import('../tauri/play/key.ts')).makeUploadKey({ cwd: process.cwd() })
  else return false
  if (code !== 0) process.exit(code)
  return true
}

async function testflight([command, ...args]: string[]): Promise<boolean> {
  if (command === 'upload' && (args.length === 0 || (args.length === 1 && args[0] === '--token-only'))) {
    const code = await (await import('../tauri/testflight/upload.ts')).upload({ cwd: process.cwd(), tokenOnly: args[0] === '--token-only' })
    if (code !== 0) process.exit(code)
  } else if (command === 'watch' && watchArguments(args)) {
    // Each failure is a line in the watcher's log; the exit code says a pass had one.
    if ((await (await import('../tauri/testflight/watch.ts')).watch(watchArguments(args)!)) > 0) process.exit(1)
  } else {
    return false
  }
  return true
}

async function updates([command, ...args]: string[]): Promise<boolean> {
  const identity = args[0] === '--identity' && args.length === 2 && /^[0-9A-Fa-f]{40}$/.test(args[1]!) ? args[1]!.toUpperCase() : undefined
  if (!((command === 'set-up' && (args.length === 0 || identity)) || (command === 'check' && args.length === 0))) return false
  const code = await (await import('../tauri/updates-set-up/index.ts')).updatesSetUp({ cwd: process.cwd(), check: command === 'check', identity })
  if (code !== 0) process.exit(code)
  return true
}

async function appleTv([command, ...args]: string[]): Promise<boolean> {
  if (command !== 'check' && command !== 'install') return false;
  const words: string[] = [];
  const settings: string[] = [];
  const flags: Record<string, string> = {};
  const single = command === 'check' ? ['--stand-in', '--log-subsystem'] : ['--commit-setting'];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const value = args[i + 1];
    if (arg === '--setting' || single.includes(arg)) {
      if (value === undefined || value.startsWith('-')) return false;
      i++;
      if (arg === '--setting') {
        if (!/^[A-Za-z_][A-Za-z0-9_]*=/.test(value)) return false;
        settings.push(value);
      } else {
        if (arg in flags) return false;
        flags[arg] = value;
      }
    } else if (arg.startsWith('-')) return false;
    else words.push(arg);
  }
  if (words.length > 1) return false;
  if (flags['--commit-setting'] !== undefined && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(flags['--commit-setting'])) return false;
  const code =
    command === 'check'
      ? await (await import('../swift/apple-tv/check.ts')).checkAppleTv({ folder: process.cwd(), only: words[0] ?? 'all', standIn: flags['--stand-in'], logSubsystem: flags['--log-subsystem'], settings })
      : await (await import('../swift/apple-tv/install.ts')).installAppleTv({ folder: process.cwd(), name: words[0], commitSetting: flags['--commit-setting'], settings });
  if (code !== 0) process.exit(code);
  return true;
}

async function iphone([command, target, ...args]: string[]): Promise<boolean> {
  if (command !== 'run' || (target !== 'sim' && target !== 'phone')) return false
  let downloads = false
  let deviceType: string | undefined
  let udid: string | undefined
  while (args.length) {
    const arg = args.shift()!
    if (target === 'sim' && arg === '--downloads') downloads = true
    else if (target === 'sim' && arg === '--device-type' && deviceType === undefined) {
      deviceType = args.shift()
      if (!deviceType || deviceType.startsWith('-')) return false
    } else if (arg.startsWith('-') || udid !== undefined) return false
    else udid = arg
  }
  // A udid is one Simulator of one kind already.
  if (udid !== undefined && deviceType) return false
  const code = await (await import('../tauri/iphone-run/index.ts')).runIphone({ target, udid, deviceType, downloads, cwd: process.cwd() })
  if (code !== 0) process.exit(code)
  return true
}

async function iphoneSimulator([command, udid, ...extra]: string[]): Promise<boolean> {
  // The idle check a background job runs each minute, over every Simulator or only <udid>.
  if (command === 'shut-down-idle' && extra.length === 0 && !udid?.startsWith('-')) {
    const { stateFolder } = await import('../tauri/state.ts')
    await (await import('../tauri/iphone-simulator/lifetime.ts')).shutDownIdle({ folder: stateFolder('simulators') }, udid)
    return true
  }
  if (!udid || udid.startsWith('-')) return false
  if (command === 'for-checkout') {
    if (extra.length && (extra.length !== 2 || extra[0] !== '--device-type' || !extra[1] || extra[1].startsWith('-'))) return false
    const { stateFolder } = await import('../tauri/state.ts')
    const lifetime = await import('../tauri/iphone-simulator/lifetime.ts')
    const own = await lifetime.ownSimulator({ folder: stateFolder('simulators') }, { name: udid, checkout: process.cwd(), deviceType: extra[1] })
    if ('refused' in own) {
      console.error(`[iphone-simulator] ${own.refused}`)
      process.exit(1)
    }
    // The udid alone on standard output, for udid=$(...); the rest is for whoever reads the script's output.
    console.error(`[iphone-simulator] ${own.made ? 'made' : 'using'} the Simulator "${udid}" (${own.udid})`)
    console.log(own.udid)
    return true
  }
  const keep = command === 'keep' && extra.length <= 1 && (extra.length === 0 || (Number.isInteger(Number(extra[0])) && Number(extra[0]) >= 1))
  // The watcher `iphone run sim` starts for a Simulator it boots, in a session of its own; not a command for people.
  const watch = command === 'watch' && (extra.length === 0 || (extra.length === 2 && extra[0] === '--every' && Number(extra[1]) > 0))
  if (keep || watch) {
    const { stateFolder } = await import('../tauri/state.ts')
    const lifetime = await import('../tauri/iphone-simulator/lifetime.ts')
    const folder = stateFolder('simulators')
    if (watch) {
      await lifetime.watchSimulator({ folder, watchEveryMs: extra.length ? Number(extra[1]) : undefined }, udid)
      return true
    }
    const minutes = extra.length ? Number(extra[0]) : lifetime.MINUTES
    const held = await lifetime.keep({ folder }, udid, minutes)
    if (!held) {
      console.error(`[iphone-simulator] ${udid} is not booted, and app-kit holds no shut-down time for it`)
      process.exit(1)
    }
    console.log(`[iphone-simulator] "${held.name}" (${udid}) shuts down at ${lifetime.clock(held.until)}, in ${Math.min(minutes, lifetime.MOST_MINUTES)} minutes`)
    return true
  }
  const downloads = extra[0] === '--downloads'
  if (command !== 'quiet' || extra.length > (downloads ? 1 : 0)) return false
  const { code, line } = (await import('../tauri/iphone-simulator/index.ts')).quietSimulator(udid, undefined, undefined, { downloads })
  if (code === 0) console.log(line)
  else {
    console.error(line)
    process.exit(code)
  }
  return true
}

async function web([command, ...args]: string[]): Promise<boolean> {
  if (command !== 'drive' || args.length !== 3 || args.some((arg) => arg.startsWith('-'))) return false
  const [address, stepsFile, out] = args as [string, string, string]
  if (!/^https?:\/\//.test(address)) return false
  mkdirSync(out, { recursive: true })
  const { drive, readSteps } = await import('../web/drive.ts')
  const code = await drive({ address: address.replace(/\/$/, ''), steps: readSteps(readFileSync(stepsFile, 'utf8'), dirname(resolve(stepsFile))), out })
  // Exits here whatever the outcome: with the parent watch on, its read of the pipe would keep a finished run waiting.
  process.exit(code)
}

async function main(args: string[]) {
  if (answerHelpOrVersion(args, { usage: USAGE, version: () => versionLine(packageJson, join(import.meta.dir, '..')) })) return
  const [part, ...rest] = args
  if (part === 'android' && (await android(rest))) return
  if (part === 'apple-tv' && (await appleTv(rest))) return
  if (part === 'extension' && (await extension(rest))) return
  if (part === 'google' && (await (await import('../server/google/demo-command.ts')).google(rest))) return
  if (part === 'icons' && (await icons(rest))) return
  if (part === 'iphone' && (await iphone(rest))) return
  if (part === 'iphone-simulator' && (await iphoneSimulator(rest))) return
  if (part === 'mac' && (await mac(rest))) return
  if (part === 'people' && (await (await import('../web/people/command.ts')).people(rest))) return
  if (part === 'play' && (await play(rest))) return
  if (part === 'testflight' && (await testflight(rest))) return
  if (part === 'updates' && (await updates(rest))) return
  if (part === 'web' && (await web(rest))) return
  wrongUsage(USAGE)
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
