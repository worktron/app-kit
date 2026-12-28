/*
 * What the kit's checks on an Android emulator share (android-e2e.ts, android-calls-e2e.ts): the app started with
 * `app-kit android run emulator`, what the screen shows and taps on it, and the log, streamed to a file, with every
 * failure naming its step and leaving a screenshot. Each run drives only the emulator it started, and ends it.
 */
import { closeSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runCommand } from '../command-line/run.ts';
import { tools } from '../tauri/android-run/index.ts';

const ROOT = resolve(import.meta.dir, '..');
/** How long one step may take on the emulator before the run fails naming it. */
export const STEP_MS = 90_000;

/** A piece of the screen with words on it, and its centre. */
export type Piece = { text: string; x: number; y: number };

export function emulatorSteps({ evidence, env, say }: { evidence: string; env: Record<string, string | undefined>; say: (line: string) => void }) {
  const adbPath = tools(env).adb;
  const logFile = join(evidence, 'logcat.txt');
  let serial = '';
  let logcat: Bun.Subprocess | undefined;
  let ending = false;
  /** The link to the emulator coming back, while it is down. */
  let relinked: Promise<void> | null = null;

  /** Runs one of the kit's or Tauri's commands, its output shown as it comes. */
  async function runScript(command: string[], cwd = ROOT, commandEnv: Record<string, string | undefined> = process.env): Promise<string> {
    const result = await runCommand(command, { cwd, env: commandEnv, output: (chunk) => void process.stdout.write(chunk) });
    if (result.code !== 0) throw new Error(`${command.join(' ')} exited ${result.code}`);
    return result.stdout;
  }

  /** Builds the fixture app and starts it, giving the emulator's serial. */
  async function start(fixture: string): Promise<string> {
    const output = await runScript(['bun', join(ROOT, 'bin/app-kit.ts'), 'android', 'run', 'emulator'], fixture, env);
    serial = /-s (emulator-\d+) /.exec(output)?.[1] ?? '';
    if (!serial) throw new Error('app-kit android run printed no emulator');
    say(`the app runs on ${serial}`);
    // Android's log is a ring of a few megabytes that its own services fill within a minute, so it is streamed to the
    // file from here (from the start of what the ring still holds, the app's start-up included) rather than read at the end.
    writeFileSync(logFile, '');
    streamLog([]);
    return serial;
  }

  function streamLog(from: string[]): void {
    const file = openSync(logFile, 'a');
    const stream = Bun.spawn([adbPath, '-s', serial, 'logcat', ...from], { env, stdout: file, stderr: 'ignore' });
    closeSync(file);
    logcat = stream;
    // The stream holds the link for the whole run, so its end is the link's.
    void stream.exited.then(() => {
      if (!ending) relinked ??= relink().finally(() => (relinked = null));
    });
  }

  /**
   * The emulator drops its link to adb now and then in its first minutes, when a large answer meets a busy phone
   * (adbd's "connection terminated: write failed", with the emulator and the app still running), and adb comes back to it
   * within a second. What went with the link is put back: the address the app reaches this Mac by, and the log.
   */
  async function relink(): Promise<void> {
    say('the link to the emulator dropped; waiting for it to come back');
    await runCommand([adbPath, '-s', serial, 'wait-for-device'], { env, timeoutMs: STEP_MS });
    const port = new URL(env.TAURI_PAGE_ADDRESS!).port;
    await runCommand([adbPath, '-s', serial, 'reverse', `tcp:${port}`, `tcp:${port}`], { env });
    const last = [...readFileSync(logFile, 'utf8').matchAll(/^(\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}) /gm)].at(-1)?.[1];
    streamLog(last ? ['-T', last] : []);
  }

  /**
   * What a command on the phone prints. Only for a question, which can be asked again when the link dropped under it: a
   * tap or a message sent twice is another test. Filter a long answer on the phone (`dumpsys … | grep …`), since long
   * answers are what drop the link.
   */
  async function ask(command: string): Promise<string> {
    for (let tries = 1; ; tries++) {
      const result = await runCommand([adbPath, '-s', serial, 'shell', command], { env });
      if (result.code === 0) return result.stdout;
      const dropped = relinked !== null || /device offline|not found|closed/.test(result.stderr) || (result.code === 255 && !result.stderr.trim());
      if (!dropped || tries === 3) throw new Error(`adb shell ${command} exited ${result.code}: ${result.stderr.trim()}`);
      await runCommand([adbPath, '-s', serial, 'wait-for-device'], { env, timeoutMs: STEP_MS });
      await relinked;
    }
  }

  async function adb(...args: string[]): Promise<string> {
    const result = await runCommand([adbPath, '-s', serial, ...args], { env });
    if (result.code !== 0) throw new Error(`adb ${args.join(' ')} exited ${result.code}: ${result.stderr.trim()}`);
    return result.stdout;
  }

  async function screenshot(name: string): Promise<void> {
    // Bun's own spawn, since the PNG is bytes and the kit's run keeps text.
    const shot = Bun.spawn([adbPath, '-s', serial, 'exec-out', 'screencap', '-p'], { env, stdout: 'pipe', stderr: 'ignore' });
    const bytes = new Uint8Array(await new Response(shot.stdout).arrayBuffer());
    if ((await shot.exited) !== 0 || bytes.length === 0) throw new Error(`no screenshot for ${name}`);
    const file = join(evidence, `${name}.png`);
    writeFileSync(file, bytes);
    say(`screenshot ${file}`);
  }

  /**
   * What the screen shows, as Android's accessibility tree has it: every node with text or a description, and its centre.
   * That is the window in use, or with `everyWindow` each one, which a notification over another app needs, though Android
   * then lists the closed notification list too.
   */
  async function screen(everyWindow = false): Promise<Piece[]> {
    const xml = await ask(`uiautomator dump ${everyWindow ? '--windows ' : ''}/sdcard/window.xml > /dev/null && cat /sdcard/window.xml`);
    const pieces: Piece[] = [];
    for (const match of xml.matchAll(/<node [^>]*?text="([^"]*)"[^>]*?content-desc="([^"]*)"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g)) {
      const [, text = '', description = '', x1, y1, x2, y2] = match;
      const words = (text || description).replaceAll('&amp;', '&').replaceAll('&quot;', '"').replaceAll('&#39;', "'")
        // A notification's button writes its icon as a letter, inside marks for the reading direction.
        .replace(/[\p{Bidi_Control}\p{Co}\p{So}]/gu, '').trim();
      if (words) pieces.push({ text: words, x: (Number(x1) + Number(x2)) >> 1, y: (Number(y1) + Number(y2)) >> 1 });
    }
    return pieces;
  }

  /**
   * Waits for the screen to show `wanted`, tapping through any of `passing` (Chrome's first-run screens) on the way.
   * Fails naming the step and what the screen showed instead.
   */
  async function waitFor(step: string, wanted: RegExp, passing: RegExp[] = [], everyWindow = false): Promise<Piece> {
    const deadline = Date.now() + STEP_MS;
    let seen: Piece[] = [];
    while (Date.now() < deadline) {
      seen = await screen(everyWindow).catch(() => []);
      const found = seen.find((piece) => wanted.test(piece.text));
      if (found) return found;
      const pass = seen.find((piece) => passing.some((words) => words.test(piece.text)));
      if (pass) {
        say(`${step}: tapping "${pass.text}"`);
        await adb('shell', 'input', 'tap', String(pass.x), String(pass.y));
      }
      await Bun.sleep(1000);
    }
    await screenshot(`failed-${step.replaceAll(' ', '-')}`);
    throw new Error(`${step}: the screen never showed ${wanted}; it showed ${JSON.stringify(seen.map((piece) => piece.text).slice(0, 30))}`);
  }

  async function tap(step: string, words: RegExp, passing: RegExp[] = [], everyWindow = false): Promise<void> {
    const piece = await waitFor(step, words, passing, everyWindow);
    await adb('shell', 'input', 'tap', String(piece.x), String(piece.y));
  }

  /** The activity in front, as `<package>/<class>`. */
  async function activityInFront(): Promise<string> {
    const activities = await ask('dumpsys activity activities | grep ResumedActivity || true');
    return (
      /mResumedActivity: ActivityRecord\{\S+ \S+ ([\w.]+\/[\w.]+)/.exec(activities)?.[1] ??
      /topResumedActivity=ActivityRecord\{\S+ \S+ ([\w.]+\/[\w.]+)/.exec(activities)?.[1] ??
      ''
    );
  }

  /** The package of the activity in front. */
  async function inFront(): Promise<string> {
    return (await activityInFront()).split('/')[0]!;
  }

  async function waitInFront(step: string, wanted: string): Promise<void> {
    const deadline = Date.now() + STEP_MS;
    let front = '';
    while (Date.now() < deadline) {
      front = await inFront();
      if (front === wanted) return;
      await Bun.sleep(500);
    }
    await screenshot(`failed-${step.replaceAll(' ', '-')}`);
    const seen = await screen().catch(() => []);
    throw new Error(`${step}: ${wanted} never came to the front; ${front || 'nothing'} is there, showing ${JSON.stringify(seen.map((piece) => piece.text).slice(0, 30))}`);
  }

  /** The app's process, or empty when it does not run. */
  async function processOf(app: string): Promise<string> {
    return (await runCommand([adbPath, '-s', serial, 'shell', 'pidof', app], { env })).stdout.trim();
  }

  /** How much of the app's log (logcat, as the run keeps it) is written so far. */
  function logLength(): number {
    return readFileSync(logFile, 'utf8').length;
  }

  /** The log written after `from`. */
  function logSince(from: number): string {
    return readFileSync(logFile, 'utf8').slice(from);
  }

  /** Waits for the app's log to have a line matching `wanted` written after `from`, failing as `step`. */
  async function waitForLog(step: string, wanted: RegExp, from: number): Promise<void> {
    const deadline = Date.now() + STEP_MS;
    while (Date.now() < deadline) {
      if (wanted.test(logSince(from))) return;
      await Bun.sleep(500);
    }
    await screenshot(`failed-${step.replaceAll(' ', '-')}`);
    throw new Error(`${step}: the app's log never had ${wanted}`);
  }

  /**
   * Ends the run's own emulator, however the run went, with the log's lines matching `lines` printed; its watcher would
   * end it only at its time. With `keep` a failed run leaves it up until the run is stopped, for looking into the failure.
   */
  async function end(lines: RegExp, failed: unknown, keep: boolean): Promise<void> {
    if (!serial) return;
    ending = true;
    logcat?.kill();
    await logcat?.exited;
    for (const line of logSince(0).split('\n').filter((line) => lines.test(line))) say(`log: ${line}`);
    say(`the app's log ${logFile}`);
    if (failed && keep) {
      say(`failed: ${failed instanceof Error ? failed.message : String(failed)}`);
      say(`kept: ${serial} and the site stay up until this run is stopped (ANDROID_E2E_KEEP)`);
      await new Promise(() => {});
    }
    await runCommand([adbPath, '-s', serial, 'emu', 'kill'], { env });
  }

  return { runScript, start, adb, ask, screenshot, screen, waitFor, tap, activityInFront, inFront, waitInFront, processOf, logLength, logSince, waitForLog, end };
}
