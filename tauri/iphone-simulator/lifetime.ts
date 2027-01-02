/*
 * How long an iPhone Simulator that `app-kit iphone run sim` boots stays up, and how many run on the Mac at once.
 *
 * A booted Simulator runs about 250 processes and 4 GB, and nothing in Apple's tools ever shuts one down: three left
 * booted by threads that had finished with them, for over four hours, made a Mac with 64 GB barely usable. So each one
 * the kit boots has a shut-down time, 10 minutes after its app starts, which `app-kit iphone-simulator keep <udid>`
 * moves while an agent is still tapping it, and a watcher process of its own that shuts it down at that time, or at once
 * when the checkout it belongs to is gone. The watcher runs in a session of its own, so it outlives the run, the agent's
 * shell and its thread; it runs from the state folder, since a process whose folder was deleted cannot start another
 * program there. A run that fails after the boot, or is stopped, shuts its Simulator down itself.
 *
 * At most two Simulators run at once, counted from the Mac's own list of booted ones, whoever booted them, together
 * with runs that have taken a place and not yet booted. A run that finds both places taken waits until the soonest of
 * the kit's shut-down times, and fails at once naming them when no holder has one. The count and the place are taken
 * under one lock, so two runs never take the last place together.
 *
 * A Simulator booted any other way (`xcrun simctl boot`, a project's own script; Xcode 27's `xcodebuild test` shuts down
 * one it booted itself, and leaves one already booted as it was) is timed by
 * `app-kit iphone-simulator shut-down-idle`, which a background job runs once a minute: it gives each one 10 minutes,
 * counted again from every look that finds a program using it, and shuts it down once they pass with nothing using it.
 * A program using it is a running xcodebuild, xcrun, simctl, devicectl, axe or idb whose arguments name its udid, its
 * name, or simctl's `booted`; only those programs count, so a shell loop or a grep that names it does not keep it up.
 * A list of the Mac's programs that could not be read whole shuts nothing down.
 * While Xcode's Device Hub (the Simulator app before Xcode 27) is open, every one counts as in use, since agents never
 * open it and an open one means a person is looking. `keep` moves its time, and a run that finds one booted uses it
 * without taking it over, so a failed run never shuts down a Simulator it did not boot; its app's start moves the time
 * as `keep` does. The kit's own runs' Simulators are left to their watchers. Every decision is one line, with its
 * reason, in simulators.log.
 *
 * Each checkout has a Simulator of its own, made at its first run once a place is free and recorded with the checkout, so
 * no check meets another's app, data or sign-in. A run finds its own by that record, since two checkouts can share a
 * name, and is refused one recorded for another checkout that still exists, passed by its udid. The one it finds by name
 * alone is one no record holds, made before the kit recorded a main checkout's: two full clones of one app share that
 * one, as before, until it is deleted by hand. An app's own script gets its checkout's the same way (`ownSimulator`,
 * `app-kit iphone-simulator for-checkout`). Both take another kind of device, an iPad or a small iPhone, and a checkout
 * has one of each kind it asks for.
 *
 * A Simulator holds an iOS data folder of its own, and Apple's tools never delete one, so they piled up as worktrees came
 * and went. The Mac keeps at most four of those the kit made, the two that may run and the two used last: every run,
 * and every look of the idle check, deletes the one unused longest while there are more. Only one that is shut down,
 * that no run holds or is still building for, that no running program names and that was last asked for over 10 minutes
 * ago is deleted, so a script that was just given its udid still finds it. While none may be deleted the Mac holds a fifth
 * rather than failing a check, and the next run or look deletes it. One whose checkout is gone is deleted whatever the count: by its watcher,
 * right after shutting it down, and by every later run. Only a recorded Simulator is ever deleted: one made by hand
 * never is, and one recorded before the kit kept a time of last use goes only with its checkout.
 *
 * Files, under $XDG_STATE_HOME/app-kit/simulators (~/.local/state/app-kit/simulators by default):
 *   <udid>.json      the Simulator's name, checkout, shut-down time, the run's and the watcher's process ids, and whether
 *                    the run has seen it booted; written under another name and renamed into place
 *   made/<udid>.json a Simulator the kit made: its name, checkout, kind of device, time of last use and the run that asked,
 *                    kept until it is deleted
 *   idle/<udid>.json a Simulator booted some other way that the idle check times: its name, shut-down time and what
 *                    last used it; a folder of its own, since older kits that share this folder never read it
 *   simulators.lock  held while places are counted and taken
 *   simulators.log   one line per decision, rotated to simulators.log.1 at 1 MB
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { runCommand, type Run } from '../../command-line/run.ts';
import { alive, appendLog, lock } from '../state.ts';

/** How many Simulators run on the Mac at once. */
export const AT_ONCE = 2;
/** How many Simulators the kit made the Mac keeps, running or not. */
export const KEPT = 4;
/** The iPhone a new Simulator is unless a script asks for another: the one the apps' scripts made. */
export const DEVICE_TYPE = 'com.apple.CoreSimulator.SimDeviceType.iPhone-17';
/** How long a Simulator stays up after its app starts, and how long `keep` gives it, in minutes. */
export const MINUTES = 10;
/** How long a run has from taking its place to its app's start, when the 10 minutes begin: a first boot and install can be slow. */
export const STARTING_MINUTES = 20;
/** The most `keep` gives at once, in minutes. */
export const MOST_MINUTES = 30;
/** How often the watcher looks, in milliseconds. */
export const WATCH_EVERY_MS = 15_000;
/** How often a run waiting for a place looks again, in milliseconds. */
const WAIT_EVERY_MS = 5_000;
/** How long past the soonest shut-down time a waiting run goes on waiting: two of the watcher's looks. */
const WAIT_PAST_MS = 2 * WATCH_EVERY_MS;
/** How long a run waits for the lock, which is held while a few simctl calls run. */
const LOCK_WAIT_MS = 60_000;
/** How long a delete may take, held under the lock: past it, the record is kept for the next run. */
export const DELETE_LIMIT_MS = 30_000;
/** How long making a Simulator may take, held under the lock. */
export const CREATE_LIMIT_MS = 30_000;
/** How long the idle check's shut-down may take, held under the lock: past it, the look stops and tries at the next. */
export const SHUTDOWN_LIMIT_MS = 30_000;
/**
 * The most characters of ps's listing of every program that is read: one of a Mac with many agent sessions passed
 * 1,280,000, and macOS lets a single command line reach about 1,000,000. A longer one counts as unread.
 */
export const LISTING_LIMIT = 64_000_000;
/** How often the background job runs the idle check, in milliseconds: a time it holds is met by the next look. */
export const IDLE_EVERY_MS = 60_000;

/** What the kit keeps for a Simulator it booted. */
export type Held = {
  udid: string;
  name: string;
  /** The checkout the run started in; the Simulator goes when it is gone. */
  checkout: string;
  /** When the Simulator shuts down, in milliseconds since 1970. */
  until: number;
  /** The run that took the place; a place not yet booted counts only while it runs. */
  runPid: number;
  watcherPid: number | null;
  /**
   * Whether the run has seen it booted. Until then a shut-down Simulator is one still on its way up, through the sound
   * step's own restart too, so the watcher waits for its time instead of taking the shut-down as the agent's.
   */
  booted: boolean;
};

/**
 * A Simulator booted some other way, which the idle check times. It lives in idle/, a folder older versions of the kit,
 * still installed in other apps and sharing this state folder, never read: a record beside theirs with no checkout would
 * read to them as one whose checkout is gone.
 */
export type Idle = {
  udid: string;
  name: string;
  /** When the idle check shuts it down, unless something uses it before then. */
  until: number;
  /** What the idle check last saw using it, so the log has a line only when that changes. */
  usedBy: string | null;
};

/** A Simulator the kit made, which it deletes once its checkout is gone, or to keep to `KEPT` of them. */
export type Made = {
  udid: string;
  name: string;
  checkout: string;
  /** The kind of device simctl was asked for; an iPhone 17 when left out, as every record before this field was. */
  deviceType?: string;
  /**
   * When a run or a script last asked for it, in milliseconds since 1970. A record written before the kit kept this, or
   * by an older kit in another app, has none: it does not count toward `KEPT` and only goes with its checkout.
   */
  lastUsed?: number;
  /** The process of the run that last asked for it: while it lives, its build may still be on the way to this Simulator. */
  runPid?: number;
};

/**
 * The Simulator a run asks for: its checkout's own of that kind, an iPhone 17 when left out, or the one `udid` names,
 * whatever its kind.
 */
export type Wanted = { udid?: string; name: string; checkout: string; kind?: DeviceKind };

/** A kind of device as simctl lists it: by either one it makes a Simulator, and a record can hold either. */
export type DeviceKind = { name: string; identifier: string };

const IPHONE_17: DeviceKind = { name: 'iPhone 17', identifier: DEVICE_TYPE };

/**
 * The kind of device `type` names, by its name or its identifier in simctl's list, or why there is none. A run asks it
 * for an iPhone or an iPad alone, since an iPhone app installs on nothing else, and before its build, so a mistyped name
 * costs no build.
 */
export async function deviceKind(lifetime: Pick<Lifetime, 'run'>, type: string, runsIphoneApps: boolean): Promise<DeviceKind | { refused: string }> {
  const listing = await (lifetime.run ?? runCommand)(['xcrun', 'simctl', 'list', 'devicetypes', '-j']);
  let listed: (DeviceKind & { productFamily: string })[];
  try {
    listed = (JSON.parse(listing.stdout) as { devicetypes: (DeviceKind & { productFamily: string })[] }).devicetypes;
  } catch {
    return { refused: `could not list the kinds of Simulator: ${listing.out.trim().split('\n').at(-1) ?? ''}` };
  }
  const kind = listed.find((k) => k.name === type || k.identifier === type);
  if (!kind) return { refused: `simctl knows no device called "${type}": xcrun simctl list devicetypes lists the names it takes` };
  if (runsIphoneApps && kind.productFamily !== 'iPhone' && kind.productFamily !== 'iPad') return { refused: `"${kind.name}" runs no iPhone app: name an iPhone or an iPad from xcrun simctl list devicetypes` };
  return { name: kind.name, identifier: kind.identifier };
}

export type Lifetime = {
  /** The state folder. */
  folder: string;
  run?: Run;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Starts the watcher for a Simulator and gives its process id. */
  startWatcher?: (udid: string) => number;
  /** The run's process id, kept in the file. */
  pid?: number;
  /** How often the watcher looks; tests make it short. */
  watchEveryMs?: number;
  waitEveryMs?: number;
  print?: (line: string) => void;
};

type SimDevice = { name: string; udid: string; state: string; isAvailable?: boolean };

const sleepFor = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Every Simulator in `xcrun simctl list devices -j`'s listing. */
export function listDevices(listing: string): SimDevice[] {
  const { devices } = JSON.parse(listing) as { devices: Record<string, SimDevice[]> };
  return Object.values(devices).flat();
}

/** The local hour and minute of a time, as a run prints it. */
export const clock = (time: number): string => new Date(time).toTimeString().slice(0, 5);

const fileOf = (folder: string, udid: string) => join(folder, `${udid}.json`);

export function readHeld(folder: string, udid: string): Held | null {
  try {
    return JSON.parse(readFileSync(fileOf(folder, udid), 'utf8')) as Held;
  } catch {
    return null;
  }
}

/** Writes `value` to `file` under another name and renames it into place, so no reader sees half of it. */
function writeJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.${process.pid}`, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(`${file}.${process.pid}`, file);
}

const writeHeld = (folder: string, held: Held) => writeJson(fileOf(folder, held.udid), held);

/** The udids of the `.json` files in `folder`. */
function udidsIn(folder: string): string[] {
  return existsSync(folder) ? readdirSync(folder).flatMap((name) => (name.endsWith('.json') ? [name.slice(0, -'.json'.length)] : [])) : [];
}

const allHeld = (folder: string): Held[] => udidsIn(folder).flatMap((udid) => readHeld(folder, udid) ?? []);

const forget = (folder: string, udid: string) => rmSync(fileOf(folder, udid), { force: true });

const madeFile = (folder: string, udid: string) => join(folder, 'made', `${udid}.json`);

export function readMade(folder: string, udid: string): Made | null {
  try {
    return JSON.parse(readFileSync(madeFile(folder, udid), 'utf8')) as Made;
  } catch {
    return null;
  }
}

const forgetMade = (folder: string, udid: string) => rmSync(madeFile(folder, udid), { force: true });
const allMade = (folder: string): Made[] => udidsIn(join(folder, 'made')).flatMap((udid) => readMade(folder, udid) ?? []);

const idleFile = (folder: string, udid: string) => join(folder, 'idle', `${udid}.json`);

export function readIdle(folder: string, udid: string): Idle | null {
  try {
    return JSON.parse(readFileSync(idleFile(folder, udid), 'utf8')) as Idle;
  } catch {
    return null;
  }
}

const writeIdle = (folder: string, idle: Idle) => writeJson(idleFile(folder, idle.udid), idle);
const forgetIdle = (folder: string, udid: string) => rmSync(idleFile(folder, udid), { force: true });
const allIdle = (folder: string): Idle[] => udidsIn(join(folder, 'idle')).flatMap((udid) => readIdle(folder, udid) ?? []);

function log(lifetime: Lifetime, line: string): void {
  appendLog(join(lifetime.folder, 'simulators.log'), `${new Date((lifetime.now ?? Date.now)()).toISOString()} ${line}`);
}

const label = (held: Pick<Held, 'name' | 'udid'>) => `"${held.name}" (${held.udid})`;

/** The Simulators simctl lists, or why it could not list them. */
async function devices(run: Run): Promise<SimDevice[] | string> {
  const listing = await run(['xcrun', 'simctl', 'list', 'devices', '-j']);
  if (listing.code !== 0) return `could not list the Simulators: ${listing.out.trim().split('\n').at(-1) ?? ''}`;
  try {
    return listDevices(listing.out);
  } catch {
    return `could not read simctl's list of Simulators: ${listing.out.slice(0, 200)}`;
  }
}

/** Why simctl did not shut a Simulator down, and whether that was its time limit running out. */
type Refusal = { why: string; timedOut: boolean };

/**
 * Shuts the Simulator down, giving whether it is down: simctl's refusal for one already shut down, or deleted, is a
 * success, read from its list rather than its words, and any other refusal leaves the kit's file for a later try.
 */
async function shutDown(run: Run, udid: string, timeoutMs?: number): Promise<true | Refusal> {
  const done = await run(['xcrun', 'simctl', 'shutdown', udid], timeoutMs ? { timeoutMs } : undefined);
  if (done.code === 0) return true;
  const listed = await devices(run);
  if (typeof listed !== 'string' && isDown(listed, udid)) return true;
  if (done.timedOut) return { why: `it took over ${timeoutMs! / 1000} seconds`, timedOut: true };
  return { why: done.out.trim().split('\n').at(-1) ?? `exit ${done.code}`, timedOut: false };
}

/** Whether simctl's list has the Simulator shut down, or no longer has it at all. */
const isDown = (listed: SimDevice[], udid: string) => (listed.find((d) => d.udid === udid)?.state ?? 'Shutdown') === 'Shutdown';

/** Records a Simulator the kit just made for a checkout, for finding it again and for deleting it. */
export function recordMade(lifetime: Lifetime, made: Made): void {
  writeJson(madeFile(lifetime.folder, made.udid), made);
  log(lifetime, `${label(made)}: made for ${made.checkout}; deleted once that checkout is gone, or once ${KEPT} others were used later`);
}

/** The git checkout a folder is in, by the nearest `.git` above it; the folder itself when it is in none or is gone. */
function checkoutOf(folder: string): string {
  if (!existsSync(folder)) return folder;
  for (let at = folder; ; at = dirname(at)) {
    if (existsSync(join(at, '.git'))) return at;
    if (at === dirname(at)) return folder;
  }
}

/** Whether two folders are in one checkout: an app's shell and its script can start in different folders of it. */
const sameCheckout = (a: string, b: string) => a === b || checkoutOf(a) === checkoutOf(b);

/** Why `checkout` may not use the Simulator `udid`: the kit made it for another checkout that still exists. Null when it may. */
function madeForAnother(folder: string, udid: string, checkout: string): string | null {
  const made = readMade(folder, udid);
  if (!made || sameCheckout(made.checkout, checkout) || !existsSync(made.checkout)) return null;
  return `the Simulator ${label(made)} was made for ${made.checkout}, which may be using it: leave the udid out to use this checkout's own`;
}

/**
 * Marks a Simulator the kit made as used now, by the run `runPid` when a run asks. A record with no time of last use stays
 * without one, as `Made` says.
 */
function markUsed(lifetime: Lifetime, udid: string, runPid?: number): void {
  const made = readMade(lifetime.folder, udid);
  if (made?.lastUsed !== undefined) writeJson(madeFile(lifetime.folder, udid), { ...made, lastUsed: (lifetime.now ?? Date.now)(), runPid });
}

/** The run's process id, kept with what it holds. */
const runPidOf = (lifetime: Lifetime) => lifetime.pid ?? process.pid;

/** How many of the kit's others the Mac keeps beside this one: one it did not make, or with no time of last use, takes no room. */
const besides = (folder: string, udid: string) => (readMade(folder, udid)?.lastUsed === undefined ? KEPT : KEPT - 1);

/** The checkout's own Simulator of that name and kind in simctl's list, by the kit's record of it. */
function ownRecorded(folder: string, listed: SimDevice[], name: string, checkout: string, kind: DeviceKind): SimDevice | undefined {
  // A record holds the identifier, or the words a script passed, from before the kit looked the kind up.
  const mine = allMade(folder).filter((made) => made.name === name && [kind.identifier, kind.name].includes(made.deviceType ?? DEVICE_TYPE) && sameCheckout(made.checkout, checkout));
  return listed.find((d) => d.isAvailable !== false && mine.some((made) => made.udid === d.udid));
}

/** Makes a Simulator for the checkout and records it, giving its udid, or why simctl would not. Called holding the lock. */
async function make(lifetime: Lifetime, run: Run, name: string, checkout: string, kind: DeviceKind): Promise<{ udid: string } | { refused: string }> {
  // No runtime named, so simctl takes the newest one that runs the device: the newest of all can be one made for a
  // single new model, and naming it failed with "Incompatible device".
  const done = await run(['xcrun', 'simctl', 'create', name, kind.identifier], { timeoutMs: CREATE_LIMIT_MS });
  // simctl can print a notice beside the udid, so the line that is one is taken.
  const udid = done.stdout.split('\n').map((line) => line.trim()).find((line) => /^[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}$/i.test(line));
  if (done.code !== 0 || !udid) {
    const why = done.timedOut ? `it took over ${CREATE_LIMIT_MS / 1000} seconds` : (done.out.trim().split('\n').at(-1) ?? `exit ${done.code}`);
    const line = `could not make the Simulator "${name}": ${why}. It needs an iOS Simulator runtime that runs the ${kind.name}: Xcode, Settings, Components`;
    log(lifetime, line);
    return { refused: line };
  }
  recordMade(lifetime, { udid, name, checkout, deviceType: kind.identifier, lastUsed: (lifetime.now ?? Date.now)() });
  return { udid };
}

/**
 * Deletes a recorded Simulator, for the reason `because`, and forgets it once simctl's list no longer has it. A refusal,
 * a delete past its time limit, or a list simctl cannot give keeps the record for the next run. Gives false only for a
 * delete past its time limit.
 */
async function deleteMade(lifetime: Lifetime, run: Run, made: Made, because = `its checkout ${made.checkout} is gone`): Promise<boolean> {
  const done = await run(['xcrun', 'simctl', 'delete', made.udid], { timeoutMs: DELETE_LIMIT_MS });
  if (done.code !== 0) {
    const why = done.timedOut ? `it took over ${DELETE_LIMIT_MS / 1000} seconds` : (done.out.trim().split('\n').at(-1) ?? `exit ${done.code}`);
    const listed = await devices(run);
    if (typeof listed === 'string' || listed.some((d) => d.udid === made.udid)) {
      log(lifetime, `${label(made)}: ${because}, and simctl would not delete it (${why}${typeof listed === 'string' ? `; ${listed}` : ''}); trying again at the next run`);
      return !done.timedOut;
    }
  }
  forgetMade(lifetime.folder, made.udid);
  log(lifetime, `${label(made)}: deleted, ${because}`);
  return true;
}

/**
 * Deletes every recorded Simulator whose checkout is gone and that simctl lists as shut down, other than `udid`, the
 * one this run is about to use; one the kit holds a time for is its watcher's. Called holding the lock, so it
 * stops at the first delete past its time limit, giving false, and its caller deletes no more: a few more would hold the
 * lock past other runs' minute of waiting.
 */
async function deleteGone(lifetime: Lifetime, run: Run, listed: SimDevice[], udid?: string): Promise<boolean> {
  for (const made of allMade(lifetime.folder)) {
    if (made.udid === udid || existsSync(made.checkout) || readHeld(lifetime.folder, made.udid)) continue;
    const device = listed.find((d) => d.udid === made.udid);
    if (!device) {
      forgetMade(lifetime.folder, made.udid);
      log(lifetime, `${label(made)}: its checkout ${made.checkout} is gone, and so is the Simulator; forgotten`);
    } else if (device.state === 'Shutdown') {
      if (!(await deleteMade(lifetime, run, made))) return false;
    }
  }
  return true;
}

/**
 * Deletes the Simulators the kit made that were used longest ago, until `most` are left beside `mine`, the one being
 * used now, as the module's comment says. Records whose Simulator is gone go first, so they never count. Called holding
 * the lock, so it too stops at the first delete past its time limit, giving false; what is left over goes at the next run
 * or look.
 */
async function deleteOldest(lifetime: Lifetime, run: Run, listed: SimDevice[], most: number, mine?: string): Promise<boolean> {
  const now = (lifetime.now ?? Date.now)();
  const counted: (Made & { lastUsed: number })[] = [];
  for (const made of allMade(lifetime.folder)) {
    if (made.lastUsed === undefined || made.udid === mine) continue;
    if (listed.some((d) => d.udid === made.udid)) counted.push({ ...made, lastUsed: made.lastUsed });
    else {
      forgetMade(lifetime.folder, made.udid);
      log(lifetime, `${label(made)}: deleted by someone else; forgotten`);
    }
  }
  let over = counted.length - most;
  if (over <= 0) return true;
  const idle = counted
    .filter((made) => now - made.lastUsed > MINUTES * 60_000 && !(made.runPid && alive(made.runPid)) && !readHeld(lifetime.folder, made.udid) && isDown(listed, made.udid))
    .sort((a, b) => a.lastUsed - b.lastUsed);
  if (!idle.length) return true;
  const processes = await macProcesses(run);
  if (typeof processes === 'string') {
    log(lifetime, `${processes}; no Simulator deleted to keep to ${KEPT}`);
    return true;
  }
  for (const made of idle) {
    // A script's xcodebuild boots the Simulator only once its build is done.
    if (over <= 0) return true;
    if (namedBy(processes, made)) continue;
    if (!(await deleteMade(lifetime, run, made, `the Mac keeps ${KEPT}, and it was unused since ${clock(made.lastUsed)}`))) return false;
    if (!readMade(lifetime.folder, made.udid)) over--;
  }
  return true;
}

/** In-process turns at the lock, which the file lock alone cannot give: its holder is this same process. */
let turn: Promise<unknown> = Promise.resolve();

/** Runs `step` holding the Simulators' lock, against other processes and other calls in this one. */
async function locked<T>(lifetime: Lifetime, step: () => Promise<T>): Promise<T> {
  const file = join(lifetime.folder, 'simulators.lock');
  const mine = turn.then(async () => {
    const sleep = lifetime.sleep ?? sleepFor;
    const now = lifetime.now ?? Date.now;
    const giveUp = now() + LOCK_WAIT_MS;
    while (!lock(file)) {
      if (now() > giveUp) throw new Error(`another run has held ${file} for over a minute`);
      await sleep(100);
    }
    try {
      return await step();
    } finally {
      rmSync(file, { force: true });
    }
  });
  turn = mine.catch(() => undefined);
  return mine;
}

/**
 * What `takePlace` gives: the Simulator is the kit's to shut down (`held`, with `made` when it is new), or was running
 * already (`borrowed`, its udid), or why no place.
 */
export type Place = { held: Held; made?: true } | { borrowed: string } | { refused: string };

/**
 * Takes one of the places for the Simulator `wanted` names, or for the checkout's own, made when it has none, waiting as
 * the module's comment says, and starts its watcher. A Simulator past its time is shut down first, whichever checkout it
 * belongs to.
 */
export async function takePlace(lifetime: Lifetime, wanted: Wanted): Promise<Place> {
  const run = lifetime.run ?? runCommand;
  const now = lifetime.now ?? Date.now;
  const sleep = lifetime.sleep ?? sleepFor;
  const print = lifetime.print ?? (() => {});
  let waitUntil: number | null = null;
  for (;;) {
    const answer = await locked(lifetime, async (): Promise<Place | { full: string; soonest: number | null }> => {
      let onTime = await shutDownPast(lifetime, run);
      const listed = await devices(run);
      if (typeof listed === 'string') return { refused: listed };
      // Looked up first: a gone checkout's of the same name still has its record, so it is never taken for this one's.
      const found = lookUp(lifetime, listed, wanted);
      if (found && 'refused' in found) return found;
      if (onTime) onTime = await deleteGone(lifetime, run, listed, found?.udid);
      const up = (udid: string) => listed.some((d) => d.udid === udid && d.state !== 'Shutdown');
      const device = { udid: found?.udid ?? '', name: wanted.name, checkout: wanted.checkout };
      const mine = readHeld(lifetime.folder, device.udid);
      if (up(device.udid) && !mine) {
        markUsed(lifetime, device.udid, runPidOf(lifetime));
        // Its 10 minutes start again now, so the idle check never shuts it down between here and the app's start.
        const idle = readIdle(lifetime.folder, device.udid);
        if (idle) writeIdle(lifetime.folder, { ...idle, until: Math.max(idle.until, now() + MINUTES * 60_000) });
        log(lifetime, `${label(device)}: was running already, booted some other way; used and left to app-kit's idle check`);
        return { borrowed: device.udid };
      }
      const holders = [
        ...listed.filter((d) => d.state !== 'Shutdown' && d.udid !== device.udid).map((d) => ({ udid: d.udid, name: d.name })),
        ...allHeld(lifetime.folder)
          .filter((h) => h.udid !== device.udid && !h.booted && !up(h.udid) && alive(h.runPid))
          .map((h) => ({ udid: h.udid, name: h.name })),
      ];
      if (!up(device.udid) && holders.length >= AT_ONCE) {
        // One the idle check times goes at its first look past its time, so a run waits that much longer for it.
        const times = holders.map((h) => {
          const idle = readIdle(lifetime.folder, h.udid);
          return readHeld(lifetime.folder, h.udid)?.until ?? (idle ? idle.until + IDLE_EVERY_MS : null);
        });
        const named = holders.map((h, i) => `${label(h)} ${times[i] ? `until ${clock(times[i])}` : 'with no shut-down time, booted without app-kit'}`);
        const known = times.filter((t): t is number => t !== null);
        return { full: `${holders.length} Simulators are running, the most at once: ${named.join(', ')}`, soonest: known.length ? Math.min(...known) : null };
      }
      // Room for it first, so the Mac holds one more than it keeps only while none may be deleted.
      if (onTime) await deleteOldest(lifetime, run, listed, found ? besides(lifetime.folder, found.udid) : KEPT - 1, device.udid);
      if (found) markUsed(lifetime, device.udid, runPidOf(lifetime));
      else {
        const made = await make(lifetime, run, wanted.name, wanted.checkout, wanted.kind ?? IPHONE_17);
        if ('refused' in made) return made;
        device.udid = made.udid;
      }
      const held: Held = {
        ...device,
        until: now() + STARTING_MINUTES * 60_000,
        runPid: runPidOf(lifetime),
        watcherPid: null,
        booted: false,
      };
      writeHeld(lifetime.folder, held);
      held.watcherPid = (lifetime.startWatcher ?? startWatcher(lifetime.folder))(device.udid);
      writeHeld(lifetime.folder, held);
      log(lifetime, `${label(device)}: place taken, shuts down by ${clock(held.until)} unless its run moves the time; watcher ${held.watcherPid}`);
      return found ? { held } : { held, made: true };
    });
    if (!('full' in answer)) return answer;
    const who = wanted.udid ? label({ udid: wanted.udid, name: wanted.name }) : `"${wanted.name}" for ${wanted.checkout}`;
    if (answer.soonest === null) {
      const line = `${answer.full}. app-kit has no shut-down time for any of them, so waiting would not free a place: shut one down with xcrun simctl shutdown <udid> if it is yours, or run again once another thread has finished with its own`;
      log(lifetime, `${who}: refused, ${line}`);
      return { refused: line };
    }
    if (waitUntil === null) {
      waitUntil = answer.soonest + WAIT_PAST_MS;
      print(`${answer.full}; waiting until ${clock(answer.soonest)} for one to shut down`);
      log(lifetime, `${who}: waiting, ${answer.full}`);
    } else if (now() > waitUntil) {
      const line = `${answer.full}; waited until ${clock(waitUntil)} and none shut down`;
      log(lifetime, `${who}: refused, ${line}`);
      return { refused: line };
    }
    await sleep(lifetime.waitEveryMs ?? WAIT_EVERY_MS);
  }
}

/**
 * Before the build: the Simulator `takePlace` will use is kept from the limit for as long as this run lives, however
 * long its build takes. Gives why the run cannot have the one it asks for, so it says so before building, or null.
 */
export async function reserve(lifetime: Lifetime, wanted: Wanted): Promise<string | null> {
  return locked(lifetime, async () => {
    const listed = await devices(lifetime.run ?? runCommand);
    if (typeof listed === 'string') return listed;
    const found = lookUp(lifetime, listed, wanted);
    if (found && 'refused' in found) return found.refused;
    if (found) markUsed(lifetime, found.udid, runPidOf(lifetime));
    return null;
  });
}

/** The Simulator the run asks for in simctl's list, why it may not have it, or undefined when the checkout has none yet. */
const lookUp = (lifetime: Lifetime, listed: SimDevice[], wanted: Wanted) =>
  wanted.udid ? given(lifetime, listed, wanted.udid, wanted.checkout) : ownNamed(lifetime.folder, listed, wanted);

/**
 * The Simulator a person or a script passed by its udid, or why this checkout may not use it. One the kit made for a
 * checkout that is gone is this one's from now on and loses its record, so it is never deleted under it.
 */
function given(lifetime: Lifetime, listed: SimDevice[], udid: string, checkout: string): { udid: string } | { refused: string } {
  if (!listed.some((d) => d.udid === udid)) return { refused: `simctl lists no Simulator ${udid}: it was deleted, or the udid is wrong; leave the udid out to use this checkout's own` };
  const refused = madeForAnother(lifetime.folder, udid, checkout);
  if (refused) {
    log(lifetime, `refused ${checkout}: ${refused}`);
    return { refused };
  }
  const made = readMade(lifetime.folder, udid);
  if (made && !sameCheckout(made.checkout, checkout)) {
    forgetMade(lifetime.folder, udid);
    log(lifetime, `${label(made)}: made for ${made.checkout}, which is gone, and now used from ${checkout}, so never deleted by app-kit`);
  }
  return { udid };
}

/**
 * The checkout's own Simulator of the kind asked for in simctl's list, by the kit's record. An iPhone 17 is also taken by
 * its name alone when no record holds it, as for those made before the kit recorded a main checkout's, which were all
 * iPhone 17s; so no other kind ever is.
 */
function ownNamed(folder: string, listed: SimDevice[], { name, checkout, kind = IPHONE_17 }: Wanted): SimDevice | undefined {
  const recorded = ownRecorded(folder, listed, name, checkout, kind);
  if (recorded || kind.identifier !== DEVICE_TYPE) return recorded;
  return listed.find((d) => d.name === name && d.isAvailable !== false && !readMade(folder, d.udid));
}

/**
 * `app-kit iphone-simulator for-checkout`: the checkout's own Simulator of that name and kind, made when it has none,
 * for an app's own script to boot. It counts toward `KEPT` as a run's does; the script boots it, so it takes no place
 * and the idle check shuts it down.
 */
export async function ownSimulator(lifetime: Lifetime, wanted: { name: string; checkout: string; deviceType?: string }): Promise<{ udid: string; made: boolean } | { refused: string }> {
  const run = lifetime.run ?? runCommand;
  const kind = wanted.deviceType ? await deviceKind(lifetime, wanted.deviceType, false) : IPHONE_17;
  if ('refused' in kind) return kind;
  return locked(lifetime, async () => {
    const listed = await devices(run);
    if (typeof listed === 'string') return { refused: listed };
    const onTime = await deleteGone(lifetime, run, listed);
    const found = ownRecorded(lifetime.folder, listed, wanted.name, wanted.checkout, kind);
    if (found) markUsed(lifetime, found.udid);
    if (onTime) await deleteOldest(lifetime, run, listed, found ? besides(lifetime.folder, found.udid) : KEPT - 1, found?.udid);
    if (found) return { udid: found.udid, made: false };
    const made = await make(lifetime, run, wanted.name, wanted.checkout, kind);
    return 'refused' in made ? made : { udid: made.udid, made: true };
  });
}

/**
 * Shuts down every Simulator a run booted that is past its time, for a watcher that is gone; called holding the lock.
 * Gives false when a shut-down ran past its time limit and the look stopped there: more would hold the lock past a
 * run's minute of waiting.
 */
async function shutDownPast(lifetime: Lifetime, run: Run, only?: string): Promise<boolean> {
  const now = (lifetime.now ?? Date.now)();
  for (const held of allHeld(lifetime.folder)) {
    if (held.until > now || (only && held.udid !== only)) continue;
    const down = await shutDown(run, held.udid, SHUTDOWN_LIMIT_MS);
    if (down !== true) {
      log(lifetime, `${label(held)}: past its time of ${clock(held.until)}, and simctl would not shut it down (${down.why}); trying again at the next run`);
      if (down.timedOut) return false;
      continue;
    }
    forget(lifetime.folder, held.udid);
    log(lifetime, `${label(held)}: shut down, past its time of ${clock(held.until)} with no watcher to do it`);
  }
  return true;
}

/** The run has seen its Simulator booted; from now on a shut-down is someone's own. */
export function markBooted(lifetime: Lifetime, udid: string): void {
  const held = readHeld(lifetime.folder, udid);
  if (held) writeHeld(lifetime.folder, { ...held, booted: true });
}

/** Sets the Simulator's shut-down time `minutes` from now, at most 30, and gives it, or null when the kit holds no time for it. */
export function setTime(lifetime: Lifetime, udid: string, minutes = MINUTES): Held | null {
  const held = readHeld(lifetime.folder, udid);
  if (!held) return null;
  const next: Held = { ...held, until: (lifetime.now ?? Date.now)() + Math.min(minutes, MOST_MINUTES) * 60_000 };
  // A watcher that is gone, stopped by hand, is started again, so the new time is kept.
  if (!next.watcherPid || !alive(next.watcherPid)) next.watcherPid = (lifetime.startWatcher ?? startWatcher(lifetime.folder))(udid);
  writeHeld(lifetime.folder, next);
  log(lifetime, `${label(next)}: shuts down at ${clock(next.until)}`);
  return next;
}

/**
 * `app-kit iphone-simulator keep`, under the lock the idle check holds: a run's Simulator has its time set by `setTime`;
 * one the idle check times, or one booted a moment ago that it has not seen yet, has its idle time set to `minutes`
 * from now, at most 30, with no watcher, since the idle check keeps that time. Gives null when the kit holds no time for
 * it and it is not booted.
 */
export async function keep(lifetime: Lifetime, udid: string, minutes = MINUTES): Promise<Pick<Held, 'name' | 'until'> | null> {
  return locked(lifetime, async () => {
    if (readHeld(lifetime.folder, udid)) return setTime(lifetime, udid, minutes);
    let idle = readIdle(lifetime.folder, udid);
    if (!idle) {
      const listed = await devices(lifetime.run ?? runCommand);
      const device = typeof listed === 'string' ? undefined : listed.find((d) => d.udid === udid && d.state === 'Booted');
      if (!device) return null;
      idle = { udid, name: device.name, until: 0, usedBy: null };
      log(lifetime, `${label(device)}: booted without app-kit's run; timed by app-kit's idle check from now`);
    }
    const next: Idle = { ...idle, until: (lifetime.now ?? Date.now)() + Math.min(minutes, MOST_MINUTES) * 60_000 };
    writeIdle(lifetime.folder, next);
    log(lifetime, `${label(next)}: shuts down at ${clock(next.until)} unless something uses it after then`);
    return next;
  });
}

/** The programs that count as using a Simulator when their arguments name it, by the base name of their path. */
const USERS = new Set(['xcodebuild', 'xcrun', 'simctl', 'devicectl', 'axe', 'idb', 'idb_companion']);
/** The ones whose `booted` stands for every booted Simulator. */
const BOOTED_SHORTHAND = new Set(['xcrun', 'simctl', 'devicectl']);
/** Xcode 27's Device Hub, either of its programs, and the Simulator app before it. */
const DEVICE_HUB = ['/DeviceHub.app/Contents/MacOS/', '/Simulator.app/Contents/MacOS/Simulator'];

/** A process: its id, its program's path and base name, and its whole command line. */
export type Process = { pid: number; path: string; program: string; command: string };

/** Each line of a `ps -axww -o pid=,<column>=` listing, by process id. */
function byPid(listing: string): Map<number, string> {
  return new Map(listing.split('\n').flatMap((line) => {
    const found = line.match(/^\s*(\d+)\s+(\S.*)$/);
    return found ? [[Number(found[1]), found[2]] as const] : [];
  }));
}

/**
 * The processes in ps's `comm` listing, each program's path, and its `command` listing, each whole command line. The
 * program comes from its own column, since a path can hold spaces (`/Applications/Xcode 26.app/...`) and a command line
 * can hold another program's path in its arguments (`zsh -c '... /usr/bin/xcrun ...'`).
 */
export function parseProcesses(programs: string, commands: string): Process[] {
  const lines = byPid(commands);
  return [...byPid(programs)].flatMap(([pid, path]) => {
    const command = lines.get(pid);
    return command === undefined ? [] : [{ pid, path, program: path.slice(path.lastIndexOf('/') + 1), command }];
  });
}

/** The Mac's processes, or why they could not be read whole: a program missing from a cut listing would read as not running. */
async function macProcesses(run: Run): Promise<Process[] | string> {
  // Programs and command lines are two columns of their own, since either can hold spaces.
  const programs = await run(['ps', '-axww', '-o', 'pid=,comm='], { keepOutput: LISTING_LIMIT });
  const commands = programs.code === 0 ? await run(['ps', '-axww', '-o', 'pid=,command='], { keepOutput: LISTING_LIMIT }) : programs;
  if (commands.code !== 0) return `could not list the Mac's processes (${commands.out.trim().split('\n').at(-1) ?? `exit ${commands.code}`})`;
  if (programs.cut || commands.cut) return `could not read the whole list of the Mac's processes (over ${LISTING_LIMIT} characters)`;
  return parseProcesses(programs.out, commands.out);
}

/** What is using the Simulator, as the module's comment says, named with its process id; null when nothing is. */
export function usedBy(processes: Process[], device: Pick<SimDevice, 'udid' | 'name'>): string | null {
  // Device Hub by its own program's path, so a command line that only mentions it is not the app.
  const hub = processes.find((p) => DEVICE_HUB.some((path) => p.path.includes(path)));
  if (hub) return `Device Hub (${hub.pid})`;
  const named = namedBy(processes, device);
  if (named) return named;
  const user = processes.find((p) => BOOTED_SHORTHAND.has(p.program) && /(^|\s)booted(\s|$)/.test(p.command));
  return user ? `${user.program} (${user.pid})` : null;
}

/** The program whose arguments name this Simulator, by its udid or its name; null when none does. */
function namedBy(processes: Process[], device: Pick<SimDevice, 'udid' | 'name'>): string | null {
  // A destination names a Simulator as `name=<name>` up to a comma, the next flag or the end, so `name=iPhone 17 Pro`
  // is not a use of a Simulator named iPhone 17.
  const escaped = device.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const named = new RegExp(`name=${escaped}(?=,| -|$)`);
  // simctl and devicectl also take the name itself where the udid goes, as a whole argument.
  const bare = new RegExp(`(^| )${escaped}( |$)`);
  const user = processes.find(
    (p) =>
      USERS.has(p.program) &&
      (p.command.includes(device.udid) ||
        (device.name !== '' && (named.test(p.command) || (BOOTED_SHORTHAND.has(p.program) && bare.test(p.command))))),
  );
  return user ? `${user.program} (${user.pid})` : null;
}


/**
 * The idle check, `app-kit iphone-simulator shut-down-idle [<udid>]`, one look as the module's comment says: under the
 * lock, it shuts down a run's Simulator past its time with no watcher left, times every booted Simulator no run of the
 * kit holds, and shuts down each one whose time has come with nothing using it, then deletes the kit's own past `KEPT`:
 * last, so a delete that hangs never keeps a Simulator up. With `only`, it looks at that Simulator alone and deletes none.
 */
export async function shutDownIdle(lifetime: Lifetime, only?: string): Promise<void> {
  const run = lifetime.run ?? runCommand;
  await locked(lifetime, async () => {
    if (!(await shutDownUnused(lifetime, run, only)) || only) return;
    if (allMade(lifetime.folder).filter((made) => made.lastUsed !== undefined).length <= KEPT) return;
    // Listed again: a shut-down can take half a minute, in which someone may have booted one.
    const listed = await devices(run);
    if (typeof listed !== 'string') await deleteOldest(lifetime, run, listed, KEPT);
  });
}

/** The idle check's shut-downs, under its lock. Gives false when it could not look, or a shut-down ran past its time limit. */
async function shutDownUnused(lifetime: Lifetime, run: Run, only?: string): Promise<boolean> {
  const now = lifetime.now ?? Date.now;
  if (!(await shutDownPast(lifetime, run, only))) return false;
  const listed = await devices(run);
  if (typeof listed === 'string') {
    log(lifetime, `idle check: ${listed}; nothing shut down`);
    return false;
  }
  for (const idle of allIdle(lifetime.folder)) {
    if ((only && idle.udid !== only) || !isDown(listed, idle.udid)) continue;
    forgetIdle(lifetime.folder, idle.udid);
    log(lifetime, `${label(idle)}: shut down or deleted by someone else; the idle check forgets it`);
  }
  // A run's Simulator is its watcher's; the rest are this check's.
  const timed = listed.filter((d) => d.state === 'Booted' && (!only || d.udid === only) && !readHeld(lifetime.folder, d.udid));
  if (!timed.length) return true;
  const processes = await macProcesses(run);
  if (typeof processes === 'string') {
    log(lifetime, `idle check: ${processes}; nothing shut down`);
    return false;
  }
  for (const device of timed) {
    const held = readIdle(lifetime.folder, device.udid);
    const user = usedBy(processes, device);
    if (!held) {
      const next: Idle = { udid: device.udid, name: device.name, until: now() + MINUTES * 60_000, usedBy: user };
      writeIdle(lifetime.folder, next);
      log(lifetime, `${label(device)}: booted without app-kit's run${user ? `, in use by ${user}` : ''}; shuts down at ${clock(next.until)} unless something uses it`);
      continue;
    }
    if (user) {
      const until = Math.max(held.until, now() + MINUTES * 60_000);
      writeIdle(lifetime.folder, { ...held, until, usedBy: user });
      if (user !== held.usedBy) log(lifetime, `${label(held)}: in use by ${user}; shuts down no sooner than ${clock(until)}`);
      continue;
    }
    if (held.until > now()) {
      if (held.usedBy) {
        writeIdle(lifetime.folder, { ...held, usedBy: null });
        log(lifetime, `${label(held)}: no longer in use by ${held.usedBy}; shuts down at ${clock(held.until)} unless something uses it`);
      }
      continue;
    }
    const down = await shutDown(run, device.udid, SHUTDOWN_LIMIT_MS);
    if (down === true) {
      forgetIdle(lifetime.folder, device.udid);
      log(lifetime, `${label(held)}: shut down by the idle check, its time of ${clock(held.until)} came with nothing using it`);
      continue;
    }
    log(lifetime, `${label(held)}: its time of ${clock(held.until)} came with nothing using it, and simctl would not shut it down (${down.why}); trying again at the next look`);
    // Past its time limit, more shut-downs would hold the lock past a run's minute of waiting.
    if (down.timedOut) return false;
  }
  return true;
}

/**
 * Shuts the Simulator down now and forgets it, for a run that failed or was stopped after taking its place. Gives true
 * once it is down, or, when simctl would not shut it down, why and when its watcher tries again.
 */
export async function release(lifetime: Lifetime, udid: string, why: string): Promise<true | string> {
  const held = readHeld(lifetime.folder, udid);
  if (!held) return true;
  const down = await shutDown(lifetime.run ?? runCommand, udid);
  if (down !== true) {
    // The file stays, so its watcher tries again at its time.
    const still = `simctl would not shut it down (${down.why}); its watcher tries again at ${clock(held.until)}`;
    log(lifetime, `${label(held)}: ${why}, and ${still}`);
    return still;
  }
  forget(lifetime.folder, udid);
  log(lifetime, `${label(held)}: shut down, ${why}`);
  return true;
}

/** The same, for a signal handler, which cannot wait on a promise. */
export function releaseNow(folder: string, udid: string, why: string, spawnSync = Bun.spawnSync): void {
  const held = readHeld(folder, udid);
  if (!held) return;
  const done = spawnSync(['xcrun', 'simctl', 'shutdown', udid], { stdout: 'ignore', stderr: 'pipe' });
  if (!done.success) {
    // Already shut down or not, the watcher settles it at its time: it reads the Simulator's state.
    appendLog(join(folder, 'simulators.log'), `${new Date().toISOString()} ${label(held)}: ${why}, and simctl would not shut it down (${done.stderr.toString().trim().split('\n').at(-1)}); its watcher tries again at ${clock(held.until)}`);
    return;
  }
  forget(folder, udid);
  appendLog(join(folder, 'simulators.log'), `${new Date().toISOString()} ${label(held)}: shut down, ${why}`);
}

/** Starts `app-kit iphone-simulator watch <udid>` in a session of its own, from the state folder, and gives its process id. */
export function startWatcher(folder: string, everyMs?: number): (udid: string) => number {
  return (udid) => {
    mkdirSync(folder, { recursive: true });
    const bin = join(import.meta.dir, '../../bin/app-kit.ts');
    const args = [bin, 'iphone-simulator', 'watch', udid, ...(everyMs ? ['--every', String(everyMs)] : [])];
    const child = spawn(process.execPath, args, { cwd: folder, detached: true, stdio: 'ignore' });
    child.unref();
    return child.pid ?? 0;
  };
}

/** Why the watcher stopped: it shut the Simulator down, or found nothing left to do. */
export type Watched = 'shut down' | 'nothing to do';

/** The watcher's loop, as the module's comment says. */
export async function watchSimulator(lifetime: Lifetime, udid: string): Promise<Watched> {
  const run = lifetime.run ?? runCommand;
  const now = lifetime.now ?? Date.now;
  const sleep = lifetime.sleep ?? sleepFor;
  const pid = lifetime.pid ?? process.pid;
  for (;;) {
    const held = readHeld(lifetime.folder, udid);
    if (!held) return 'nothing to do';
    // A later run of the same checkout started a watcher of its own. Null is the moment before the run writes this one's.
    if (held.watcherPid !== null && held.watcherPid !== pid) return 'nothing to do';
    const gone = !existsSync(held.checkout);
    if (gone || now() >= held.until) {
      const down = await shutDown(run, udid);
      if (down === true) {
        forget(lifetime.folder, udid);
        log(lifetime, `${label(held)}: shut down by its watcher, ${gone ? `its checkout ${held.checkout} is gone` : `its time of ${clock(held.until)} came`}`);
        const made = gone ? readMade(lifetime.folder, udid) : null;
        if (made && !existsSync(made.checkout)) await deleteMade(lifetime, run, made);
        return 'shut down';
      }
      log(lifetime, `${label(held)}: its watcher could not shut it down (${down.why}); trying again`);
    }
    if (held.booted) {
      const listed = await devices(run);
      if (typeof listed !== 'string' && isDown(listed, udid)) {
        forget(lifetime.folder, udid);
        log(lifetime, `${label(held)}: shut down by someone else, before its time; its place is free`);
        return 'nothing to do';
      }
    }
    await sleep(lifetime.watchEveryMs ?? WATCH_EVERY_MS);
  }
}
