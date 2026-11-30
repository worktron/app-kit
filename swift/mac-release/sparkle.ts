/*
 * Sparkle, the updater a Swift Mac app on the kit embeds (swift/updates), at the one version the kit pins: the release's
 * tarball is downloaded once into the user's caches, checked against its SHA-256, and unpacked there, and
 * `app-kit mac sparkle <folder>` copies its Sparkle.framework into the app (`<App>.app/Contents/Frameworks`), so an app
 * built with bare swiftc compiles against it with `-F` and an app built by Swift's package manager embeds the same
 * framework its package resolved. swift/updates/Package.swift names the same version, which
 * test/swift-update-words.test.ts holds.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { lastLine } from '../../tauri/testflight/key.ts';
import { runCommand, type Run } from '../../command-line/run.ts';

export const SPARKLE_VERSION = '2.10.1';
/** The SHA-256 of Sparkle-2.10.1.tar.xz as Sparkle's GitHub release serves it (read 2026-11-30). */
export const SPARKLE_SHA256 = '1a856d2a9edb8e628de88121d7be04cf0e2167f8641650b78fca00b14244cf27';
export const SPARKLE_URL = `https://github.com/sparkle-project/Sparkle/releases/download/${SPARKLE_VERSION}/Sparkle-${SPARKLE_VERSION}.tar.xz`;

/** The folder the pinned release is unpacked into, which holds Sparkle.framework and Sparkle's own tools in bin/. */
export function sparkleFolder(home: string = homedir()): string {
  return join(home, 'Library/Caches/app-kit/sparkle', SPARKLE_VERSION);
}

export type SparkleOptions = { home?: string; run?: Run; download?: (url: string) => Promise<Uint8Array> };

async function downloadBytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

/**
 * The unpacked folder of the pinned release, downloaded and checked the first time; or why it could not be had. A
 * tarball whose SHA-256 is not the pinned one is never unpacked. The folder is renamed into place whole, so a run
 * stopped halfway leaves nothing that looks unpacked.
 */
export async function sparkle(options: SparkleOptions = {}): Promise<{ folder: string } | { error: string }> {
  const folder = sparkleFolder(options.home);
  if (existsSync(join(folder, 'Sparkle.framework'))) return { folder };
  const run = options.run ?? runCommand;
  let bytes: Uint8Array;
  try {
    bytes = await (options.download ?? downloadBytes)(SPARKLE_URL);
  } catch (error) {
    return { error: `could not download Sparkle ${SPARKLE_VERSION}: ${error instanceof Error ? error.message : String(error)}` };
  }
  const sum = createHash('sha256').update(bytes).digest('hex');
  if (sum !== SPARKLE_SHA256) return { error: `Sparkle ${SPARKLE_VERSION}'s download has SHA-256 ${sum}, not the pinned ${SPARKLE_SHA256}, so it was not used` };
  mkdirSync(dirname(folder), { recursive: true });
  const unpacking = mkdtempSync(`${folder}.unpacking-`);
  try {
    const tarball = join(unpacking, 'Sparkle.tar.xz');
    writeFileSync(tarball, bytes);
    const unpacked = join(unpacking, 'unpacked');
    mkdirSync(unpacked);
    const untar = await run(['tar', '-xJf', tarball, '-C', unpacked]);
    if (untar.code !== 0 || !existsSync(join(unpacked, 'Sparkle.framework'))) return { error: `could not unpack Sparkle ${SPARKLE_VERSION}: ${lastLine(untar.out)}` };
    // Another run may have finished first; its copy is the same bytes.
    if (!existsSync(join(folder, 'Sparkle.framework'))) {
      rmSync(folder, { recursive: true, force: true });
      renameSync(unpacked, folder);
    }
    return { folder };
  } finally {
    rmSync(unpacking, { recursive: true, force: true });
  }
}

/**
 * `app-kit mac sparkle <folder>`: copies the pinned Sparkle.framework into `folder` (made when missing), replacing one
 * there, with `ditto`, which keeps the framework's symbolic links. Exit codes: 0 copied; 1 anything else.
 */
export async function copySparkle(target: string, options: SparkleOptions & { print?: (line: string) => void; fail?: (line: string) => void } = {}): Promise<0 | 1> {
  const run = options.run ?? runCommand;
  const print = options.print ?? ((line: string) => console.log(line));
  const fail = (line: string): 1 => {
    (options.fail ?? ((text: string) => console.error(`[mac sparkle] ${text}`)))(line);
    return 1;
  };
  const got = await sparkle(options);
  if ('error' in got) return fail(got.error);
  mkdirSync(target, { recursive: true });
  const framework = join(target, 'Sparkle.framework');
  rmSync(framework, { recursive: true, force: true });
  const copied = await run(['ditto', join(got.folder, 'Sparkle.framework'), framework]);
  if (copied.code !== 0) return fail(`could not copy Sparkle.framework into ${target}: ${lastLine(copied.out)}`);
  print(`Sparkle ${SPARKLE_VERSION} is in ${framework}; compile against it with -F ${target}`);
  return 0;
}
