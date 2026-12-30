/*
 * The Mac release's Windows step, for an app whose root package.json names its Windows workflow
 * (`"app-kit": { "windows-release": "<workflow file>" }`): GitHub builds and Authenticode-signs the Windows installer at
 * the release's commit and version, and the release signs that installer's update on this Mac, where the update key
 * stays. The workflow's side of it is README's "Windows releases":
 * - It is started by `gh workflow run <file> --ref main -f version=<v> -f commit=<40-character sha>`, names its run
 *   `Windows release <version> <commit>` (`run-name`), which is how the release finds it, and checks out that commit.
 * - It uploads one artifact, `windows-installer`, holding the signed `*-setup.exe` and `signature.json`:
 *   `{ status, subject, sha256, builtCommit, builtVersion }`, from Windows' own signature check, the file's checksum,
 *   the commit the run checked out and the version read back from the installer.
 *
 * The release refuses the installer unless the report says Valid, its checksum is the file's (the Mac cannot check an
 * Authenticode signature, so the checksum is what ties the report to the file), and its commit and version are the
 * release's, which prove the installer holds the release's code, not what main held when the run began. The update's
 * own signature must name the release's version too. The run is started as soon as the version is known, so it works
 * while the Mac app builds and is tried, and is given until 40 minutes after it was started, over a connection that
 * breaks too, since GitHub is asked how the run stands before it counts as failed or late; a release that stops or fails cancels it. Each step answers `{ ok }` or `{ failed: why, sameCodeFails }`. A failed Windows step never stops a Mac
 * release. An app that ships only on Windows publishes nothing without it, and `sameCodeFails` is what its release tells
 * the watcher by: a run that failed or an installer refused fails again from the same code, and GitHub out of reach does not.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { signedVersion, WINDOWS_DECLARATION_KEY, windowsAssetName } from './app.ts';
import { lastLine } from '../testflight/key.ts';
import type { Env } from '../build-env.ts';
import type { Run } from '../../command-line/run.ts';

/** Why a Windows step failed, and whether building the same code again would mostly fail the same way. */
export type WindowsFailure = { failed: string; sameCodeFails: boolean };

/** GitHub, or the way to it, failed: the same code may well build on the next try. */
const outOfReach = (failed: string): WindowsFailure => ({ failed, sameCodeFails: false });
/** The run itself failed, or what it made is not what the release takes. */
const refused = (failed: string): WindowsFailure => ({ failed, sameCodeFails: true });

/** The artifact the Windows run leaves, holding the signed installer and its report. */
export const INSTALLER_ARTIFACT = 'windows-installer';

/** The report's file in the artifact. */
export const REPORT_FILE = 'signature.json';

/** How long after it was started the release waits for the Windows run. */
export const WINDOWS_RUN_MS = 40 * 60_000;

/** How long the release leaves GitHub alone after its watch of the run broke off, before it watches again. */
export const WATCH_AGAIN_MS = 30_000;

/** How often, and how many times, the release asks GitHub for the run it started, which GitHub lists a few seconds later. */
export const FIND_EVERY_MS = 5_000;
export const FIND_TRIES = 24;

/** The title the workflow gives its run, by which the release finds the one it started. */
export function runTitle(version: string, commit: string): string {
  return `Windows release ${version} ${commit}`;
}

/** The workflow file the app's root package.json names, null when it names none, or why it cannot be read. */
export function readWindowsWorkflow(checkoutRoot: string): string | null | { problem: string } {
  const path = join(checkoutRoot, 'package.json');
  if (!existsSync(path)) return null;
  let declared: unknown;
  try {
    declared = (JSON.parse(readFileSync(path, 'utf8')) as { 'app-kit'?: Record<string, unknown> })?.['app-kit']?.[WINDOWS_DECLARATION_KEY];
  } catch (error) {
    return { problem: `the root package.json is not JSON (${error instanceof Error ? error.message : String(error)})` };
  }
  if (declared === undefined) return null;
  if (typeof declared !== 'string' || !/^[A-Za-z0-9._-]+\.ya?ml$/.test(declared)) {
    return { problem: `the root package.json's "app-kit"."${WINDOWS_DECLARATION_KEY}" is ${JSON.stringify(declared)}, not a workflow file's name such as windows-release.yml` };
  }
  return declared;
}

/** `owner/name` of a GitHub remote's address, https or ssh, or null. */
export function githubRepository(remote: string): string | null {
  const match = remote.trim().match(/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/);
  return match ? `${match[1]}/${match[2]}` : null;
}

export type WindowsRun = { repository: string; workflow: string; id: number; startedAt: number };

type Context = { run: Run; env: Env; now: () => Date; wait: (ms: number) => Promise<void> };

type Listed = { databaseId: number; displayTitle: string; headBranch: string };

async function listRuns(context: Context, repository: string, workflow: string): Promise<Listed[] | string> {
  const listed = await context.run(
    ['gh', 'run', 'list', '--repo', repository, '--workflow', workflow, '--branch', 'main', '--event', 'workflow_dispatch', '--limit', '20', '--json', 'databaseId,displayTitle,headBranch'],
    { env: context.env, timeoutMs: 60_000 },
  );
  if (listed.code !== 0) return `gh could not list ${workflow}'s runs in ${repository}: ${lastLine(listed.out)}`;
  let runs: unknown;
  try {
    runs = JSON.parse(listed.stdout);
  } catch {
    return `gh's list of ${workflow}'s runs is not JSON: ${lastLine(listed.out)}`;
  }
  if (!Array.isArray(runs)) return `gh's list of ${workflow}'s runs is not a list: ${lastLine(listed.out)}`;
  // Only a run on main is taken, since a run dispatched from another branch runs that branch's workflow, which anyone
  // who may push a branch can change, and its report would vouch for its own installer.
  return runs.filter(
    (run): run is Listed =>
      typeof run === 'object' && run !== null && typeof run.databaseId === 'number' && typeof run.displayTitle === 'string' && run.headBranch === 'main',
  );
}

/**
 * Starts the workflow on main for this version and commit and finds its run: the one on main titled for both that was
 * not listed before the start, so a run an earlier try of the same release left, or one started from another branch, is
 * never taken for it.
 */
export async function startWindowsRun(
  context: Context,
  target: { repository: string; workflow: string; version: string; commit: string },
): Promise<{ ok: WindowsRun } | WindowsFailure> {
  const { repository, workflow, version, commit } = target;
  const title = runTitle(version, commit);
  const before = await listRuns(context, repository, workflow);
  if (typeof before === 'string') return outOfReach(before);
  const earlier = new Set(before.filter((run) => run.displayTitle === title).map((run) => run.databaseId));
  const startedAt = context.now().getTime();
  const started = await context.run(['gh', 'workflow', 'run', workflow, '--repo', repository, '--ref', 'main', '-f', `version=${version}`, '-f', `commit=${commit}`], {
    env: context.env,
    timeoutMs: 60_000,
  });
  if (started.code !== 0) return outOfReach(`gh could not start ${workflow} in ${repository}: ${lastLine(started.out)}`);
  // Once GitHub has taken the start, a list that fails is asked again, since the run is cancelled only once it is found.
  let lastProblem = '';
  for (let tries = 0; tries < FIND_TRIES; tries++) {
    const runs = await listRuns(context, repository, workflow);
    if (typeof runs === 'string') lastProblem = ` (the last list failed: ${runs})`;
    else {
      const found = runs.find((run) => run.displayTitle === title && !earlier.has(run.databaseId));
      if (found) return { ok: { repository, workflow, id: found.databaseId, startedAt } };
    }
    await context.wait(FIND_EVERY_MS);
  }
  return {
    // A run-name the release cannot find is the workflow's own fault, unless the lists themselves failed.
    sameCodeFails: !lastProblem,
    failed: `${workflow} was started in ${repository}, but no run titled "${title}" was found in 2 minutes, so it is not cancelled and nothing it builds is used${lastProblem}: its run-name must be "Windows release \${{ inputs.version }} \${{ inputs.commit }}"`,
  };
}

/** How the run stands by GitHub's own word: going, or ended with a conclusion; or why GitHub could not say. */
async function askRun(context: Context, { repository, id }: WindowsRun): Promise<{ going: true } | { conclusion: string } | { unknown: string }> {
  const viewed = await context.run(['gh', 'run', 'view', String(id), '--repo', repository, '--json', 'status,conclusion', '--jq', '.status + " " + .conclusion'], { env: context.env, timeoutMs: 60_000 });
  if (viewed.code !== 0) return { unknown: lastLine(viewed.out) };
  const [status, conclusion = ''] = viewed.stdout.trim().split(' ');
  return status === 'completed' ? { conclusion } : { going: true };
}

/**
 * Waits until the run has completed with success, which is null, or gives why its installer is not to be had: the run
 * ended otherwise, or its 40 minutes are over. gh's watch exits 1 for a run that failed and for a connection lost while
 * watching, so GitHub is asked which it was, and a run still going, or one GitHub cannot be asked about, is watched again.
 * GitHub is asked once more when the time is up, since a Mac half that took longer than that leaves a run that finished
 * long before.
 */
async function waitForRun(context: Context, windows: WindowsRun): Promise<WindowsFailure | null> {
  const { repository, id, startedAt } = windows;
  const left = () => startedAt + WINDOWS_RUN_MS - context.now().getTime();
  for (;;) {
    const time = left();
    const watched = time > 0 ? await context.run(['gh', 'run', 'watch', String(id), '--repo', repository, '--exit-status', '--interval', '30'], { env: context.env, timeoutMs: time }) : null;
    if (watched?.code === 0) return null;
    const stands = await askRun(context, windows);
    if ('conclusion' in stands) {
      if (stands.conclusion === 'success') return null;
      return refused(`the Windows run ${id} failed: GitHub says it completed with ${stands.conclusion} (https://github.com/${repository}/actions/runs/${id})`);
    }
    const rest = watched?.timedOut ? 0 : left();
    if (rest <= 0) {
      return 'unknown' in stands
        ? outOfReach(`GitHub could not say how the Windows run ${id} stands 40 minutes after it was started: ${stands.unknown}`)
        : refused(`the Windows run ${id} was not done 40 minutes after it was started`);
    }
    await context.wait(Math.min(WATCH_AGAIN_MS, rest));
  }
}

/** What the Windows run says of the installer it signed. */
type Report = { status?: unknown; subject?: unknown; sha256?: unknown; builtCommit?: unknown; builtVersion?: unknown };

/**
 * Waits for the run until its time is up, takes its installer, checks its report, copies it to `folder` under its
 * published name and signs its update there with the update key, through the signer's environment alone. Answers the
 * installer's path and its update signature.
 */
export async function collectWindowsRun(
  context: Context & { cwd: string },
  windows: WindowsRun,
  release: { version: string; commit: string; productName: string; folder: string; key: { privateKey: string; password: string } },
): Promise<{ ok: { installer: string; signature: string } } | WindowsFailure> {
  const { repository, id } = windows;
  const notSucceeded = await waitForRun(context, windows);
  if (notSucceeded) return notSucceeded;

  const downloads = join(release.folder, 'windows-run');
  const downloaded = await context.run(['gh', 'run', 'download', String(id), '--repo', repository, '-n', INSTALLER_ARTIFACT, '-D', downloads], { env: context.env, timeoutMs: 10 * 60_000 });
  // A run that kept no such artifact says so; anything else is the download itself.
  if (downloaded.code !== 0) return (/no (valid )?artifact/i.test(downloaded.out) ? refused : outOfReach)(`gh could not download the Windows run's ${INSTALLER_ARTIFACT} artifact: ${lastLine(downloaded.out)}`);
  const files = existsSync(downloads) ? readdirSync(downloads) : [];
  const installers = files.filter((file) => file.endsWith('-setup.exe'));
  if (installers.length !== 1) return refused(`the ${INSTALLER_ARTIFACT} artifact holds ${installers.length} installers ending in -setup.exe, not one`);
  if (!files.includes(REPORT_FILE)) return refused(`the ${INSTALLER_ARTIFACT} artifact holds no ${REPORT_FILE}`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(join(downloads, REPORT_FILE), 'utf8'));
  } catch {
    return refused(`the Windows run's ${REPORT_FILE} is not JSON`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return refused(`the Windows run's ${REPORT_FILE} is not an object`);
  const report: Report = parsed;
  const downloadedInstaller = join(downloads, installers[0]!);
  if (report.status !== 'Valid') return refused(`Windows called the installer's signature ${JSON.stringify(report.status)}, not Valid`);
  const sha256 = createHash('sha256').update(readFileSync(downloadedInstaller)).digest('hex');
  if (typeof report.sha256 !== 'string' || report.sha256.toLowerCase() !== sha256) {
    return refused(`the report's checksum ${JSON.stringify(report.sha256)} is not the installer's (${sha256}), so the report is not of this file`);
  }
  if (report.builtCommit !== release.commit) return refused(`the installer was built from ${JSON.stringify(report.builtCommit)}, not the release's commit ${release.commit}`);
  if (report.builtVersion !== release.version && report.builtVersion !== `${release.version}.0`) {
    return refused(`the installer's version is ${JSON.stringify(report.builtVersion)}, not ${release.version}`);
  }

  const installer = join(release.folder, windowsAssetName(release.productName));
  copyFileSync(downloadedInstaller, installer);
  const signed = await context.run(['bunx', 'tauri', 'signer', 'sign', '--app-version', release.version, installer], {
    cwd: context.cwd,
    env: { ...context.env, TAURI_SIGNING_PRIVATE_KEY: release.key.privateKey, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: release.key.password },
    timeoutMs: 5 * 60_000,
  });
  // A refused installer leaves nothing under its published name, where the previous release's installer is carried.
  const refuse = (why: string) => {
    rmSync(installer, { force: true });
    rmSync(`${installer}.sig`, { force: true });
    return refused(why);
  };
  if (signed.code !== 0 || !existsSync(`${installer}.sig`)) return refuse(`the update key could not sign the installer: ${lastLine(signed.out)}`);
  const signature = readFileSync(`${installer}.sig`, 'utf8').trim();
  const signedFor = signedVersion(signature);
  if (signedFor !== release.version) return refuse(`the installer's update signature names version ${signedFor ?? 'none'}, not ${release.version}`);
  return { ok: { installer, signature } };
}

/** Cancels a run the release no longer waits for; a run already done answers so, which is fine. */
export async function cancelWindowsRun(context: Pick<Context, 'run' | 'env'>, windows: WindowsRun): Promise<void> {
  await context.run(['gh', 'run', 'cancel', String(windows.id), '--repo', windows.repository], { env: context.env, timeoutMs: 30_000 });
}
