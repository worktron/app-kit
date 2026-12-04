/*
 * What `app-kit apple-tv check` and `apple-tv install` share: the Apple TV app as its project.yml says, read by the
 * TestFlight upload's reader (tauri/testflight/native.ts) so the facts live in one place; the one run at a time an app's
 * folder holds, since a check and an install both write its build folder and generate its project, and the app's own
 * generate step (XcodeGen's preGenCommand) may redraw files the other run is building from; and the project's
 * preparation, the folder's own packages and then XcodeGen.
 */
import { closeSync, existsSync, openSync, readFileSync, rmSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { nativeProject, PROJECT_YML, type NativeProject } from '../../tauri/testflight/native.ts';
import { lastLine } from '../../tauri/testflight/key.ts';
import { lock } from '../../tauri/state.ts';
import type { Run } from '../../command-line/run.ts';

/** The app's project, or why the commands cannot build it. */
export function appleTvProject(folder: string): NativeProject | { error: string } {
  if (!existsSync(join(folder, PROJECT_YML))) return { error: `no ${PROJECT_YML} in ${folder}: run this from the Apple TV app's folder, the one holding its XcodeGen project` };
  const project = nativeProject(folder);
  if ('error' in project) return { error: project.error.replace('the upload builds', 'app-kit builds') };
  if (project.platform.name !== 'tvOS') return { error: `${project.target} in ${PROJECT_YML} is a ${project.platform.name} app; apple-tv builds tvOS apps` };
  return project;
}

/** The lock file one check or install in `folder` holds. */
export const lockFile = (folder: string) => join(folder, 'build', 'apple-tv.lock');

/**
 * Takes the folder's one run for this process: a release function, or the process id of the live run that holds it. A
 * lock whose run has ended is taken over.
 */
export function holdFolder(folder: string, pid = process.pid): (() => void) | { heldBy: string } {
  const file = lockFile(folder);
  if (!lock(file, pid)) {
    let holder = 'unknown';
    try {
      holder = readFileSync(file, 'utf8').trim();
    } catch {
      // gone since
    }
    return { heldBy: holder };
  }
  return () => {
    try {
      if (readFileSync(file, 'utf8').trim() === String(pid)) rmSync(file, { force: true });
    } catch {
      // already gone
    }
  };
}

/**
 * Installs the folder's own packages when it has them (an Apple TV app's folder often does: its fonts, its icon
 * renderer, the kit itself), then generates the Xcode project, which runs the app's own preGenCommand first. Gives why
 * it failed, or null.
 */
export async function prepareProject(folder: string, run: Run, env: Record<string, string | undefined>): Promise<string | null> {
  if (existsSync(join(folder, 'package.json')) && existsSync(join(folder, 'bun.lock'))) {
    const installed = await run(['bun', 'install', '--frozen-lockfile'], { cwd: folder, env });
    if (installed.code !== 0) return `bun install --frozen-lockfile in ${folder} failed: ${lastLine(installed.out)}`;
  }
  const generated = await run(['xcodegen', 'generate', '--quiet'], { cwd: folder, env });
  if (generated.code === 127) return 'no xcodegen on this Mac: brew install xcodegen';
  if (generated.code !== 0) return `xcodegen generate failed in ${folder}: ${generated.out.trim() || `exit ${generated.code}`}`;
  return null;
}

/** A file a program's whole output is written to as it comes, since the runner's result keeps only its end. */
export function logFile(path: string) {
  const fd = openSync(path, 'w');
  return { write: (chunk: string) => void writeSync(fd, chunk), close: () => closeSync(fd) };
}
