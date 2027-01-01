/*
 * A release's place in the line for the worker Macs. Metamax keeps that line on the Mac that sends jobs to them, a folder
 * with one file for each landing waiting, and a landing asks for a free worker only while none that started before it
 * waits. A release asked outside the line until app-kit 0.117.0 and lost nearly every freed worker to the landings, so it
 * gave up with the app built (menu-check.ts). With a place, every landing that started after it, but a high-priority
 * one, holds off until it has its worker.
 *
 * The file is what metamax's own `joinLine` writes and its `readLine` reads (server/lib/worker-line.ts there):
 * - `reached` is what its line calls a job that goes before any landing's turn that started later and after every one
 *   that started earlier. A place without it goes after every turn, however late, and could wait for ever.
 * - `start` is the process's start time, so a place left by a release that was killed is dropped even once its process
 *   number is another's. With none a place could hold every landing back, so then none is taken.
 *
 * The release only holds its place: who goes first is metamax's to say, and nothing here reads the line. So the release
 * goes on asking while landings that started before it wait, and now and then takes a worker ahead of one.
 */
import { existsSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Run } from '../../command-line/run.ts';

export type WorkerLineOptions = {
  run: Run;
  env: Record<string, string | undefined>;
  /** The checkout the release runs in, which metamax names the place by. */
  checkout: string;
  now: () => number;
};

/** A place held until `leave`, or why there is none. */
export type WorkerPlace = { leave: () => void } | { none: string };

/** The line's folder, which metamax makes: METAMAX_WORKER_LINE where that is set, as metamax reads it. */
export const workerLineFolder = (env: Record<string, string | undefined>): string => env.METAMAX_WORKER_LINE || join(env.HOME || homedir(), '.metamax/worker-line');

export async function joinWorkerLine({ run, env, checkout, now }: WorkerLineOptions): Promise<WorkerPlace> {
  const folder = workerLineFolder(env);
  if (!existsSync(folder)) return { none: 'this Mac keeps no line for the worker Macs' };
  // Asked as metamax asks it, in English and UTC, since it compares the two as text.
  const asked = await run(['ps', '-o', 'lstart=', '-p', String(process.pid)], { env: { ...env, LC_ALL: 'C', TZ: 'UTC' } });
  const start = asked.stdout.trim();
  if (asked.code !== 0 || !start) return { none: "ps did not say when this release started, which a place in the line needs" };
  const at = now();
  const name = `${String(at).padStart(15, '0')}-${process.pid}-0`;
  const file = join(folder, name);
  const half = join(folder, `.${name}.tmp`);
  try {
    writeFileSync(half, JSON.stringify({ pid: process.pid, start, high: false, why: null, reached: true, checkout, what: "a Mac release's menu check", at }));
    renameSync(half, file);
  } catch (error) {
    rmSync(half, { force: true });
    return { none: `its place in the line could not be written: ${error instanceof Error ? error.message : String(error)}` };
  }
  return { leave: () => rmSync(file, { force: true }) };
}
