// A landing metamax starts by itself, with no go from the owner: scripts/land-main.sh passes --alone with the path of
// metamax's check (land-alone-check.ts in metamax's own checkout, never the branch's), and scripts/land.ts asks these
// steps in this order. A version release, a missing tag, or a branch of plans alone never gets this far: land.ts stops
// those itself, since each needs the owner's go.
//
//   review   metamax's landing review of the branch against the pinned main, in block mode, its lines shown as they come;
//            a high stops the landing as a fault in the work (exit 3), and a review that wrote no summary (it could not
//            run, or read nothing) is a no
//   check    metamax's check after that review, against the main it read: the switch still on, nothing on the owner's
//            list of stops, no open finding, the verifier and the done-when read passed
//   push     the check again right before the push, against the main it pushes onto
//   landed   the review ledger's line that it landed by itself, then the review's own after-landing step
//
// Any answer but yes from the check, or a check that cannot run, is a no: nothing is pushed and the thread asks the owner
// to land as usual. The values the check is given are worked out as metamax's shared landing script does
// (scripts/landing-skills/land-remote.sh alone_check).

import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

/** A step's answer: go on, or stop, as not landing by itself (the owner is asked) or as a review that stopped the work. */
export type AloneAnswer = { ok: true } | { ok: false; stop: 'not-alone' | 'review'; why: string };

export interface Alone {
  /** The block-mode review of the branch, checked out in the landing's folder, against `pin`. */
  review(pin: string): Promise<AloneAnswer>;
  /** The check after the review, against `pin`; `start` is the branch's commit before the landing rebased it. */
  check(pin: string, start: string): Promise<AloneAnswer>;
  /** The check right before the push onto `pin`. */
  push(pin: string): Promise<AloneAnswer>;
  /** After the push of `sha`: the landed-alone record; a line to say when it could not be written, else null. */
  landed(sha: string): Promise<string | null>;
  /** Removes what the steps kept; called however the landing ends. */
  done(): void;
}

const no = (why: string): AloneAnswer => ({ ok: false, stop: 'not-alone', why });

/** The reason in the check's answer, its last `land-alone: no:` line, else its last line. */
export function reasonOf(output: string): string {
  const lines = output.split('\n').map((line) => line.trim()).filter(Boolean);
  const last = lines.findLast((line) => line.startsWith('land-alone: no: ')) ?? lines.at(-1);
  return last ? last.replace(/^land-alone: no: /, '') : 'its check said nothing';
}

/**
 * The steps against metamax's check at `checkPath`, for the checkout at `cwd`. What the review and the check write is
 * kept in a folder of its own outside the checkout, a public repository, and removed by done(). A missing check is a
 * step that always says no, so a landing started by itself never pushes unchecked.
 */
export function metamaxAlone({ checkPath, cwd, env = process.env, write = (text) => process.stdout.write(text) }: { checkPath: string; cwd: string; env?: Record<string, string | undefined>; write?: (text: string) => void }): Alone {
  const missing = !checkPath ? 'METAMAX_HOME is not set, so metamax\'s check for a landing by itself cannot run' : !existsSync(checkPath) ? `metamax's check is not at ${checkPath}` : null;
  const review = join(dirname(checkPath), 'landing-skills', 'review.sh');
  const state = missing ? '' : mkdtempSync(join(tmpdir(), 'app-kit-land-alone-'));
  const keep = join(state, 'by-itself');
  const git = (...args: string[]) => {
    const done = Bun.spawnSync(['git', ...args], { cwd, env, stdout: 'pipe', stderr: 'pipe' });
    return done.exitCode === 0 ? done.stdout.toString().trim() : null;
  };
  // Shown as it comes, as the gates are: the thread reads the review's findings and ids in the landing's log.
  const shown = async (command: string[], extra: Record<string, string> = {}) => (await Bun.spawn(command, { cwd, env: { ...env, ...extra }, stdio: ['ignore', 'inherit', 'inherit'] }).exited);
  // The check's answer is shown, and its last line read for the reason.
  const asked = async (...args: string[]) => {
    const child = Bun.spawn(['bun', checkPath, ...args], { cwd, env, stdout: 'pipe', stderr: 'pipe' });
    const [out, err, status] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    const text = `${out}${err}`;
    if (text.trim()) write(text.endsWith('\n') ? text : `${text}\n`);
    return { status, text };
  };
  const answer = ({ status, text }: { status: number; text: string }): AloneAnswer => (status === 0 ? { ok: true } : no(reasonOf(text)));

  return {
    async review(pin) {
      if (missing) return no(missing);
      // A try after main moved reviews again: only this review's summary may answer whether it read the branch.
      rmSync(join(state, 'summary'), { force: true });
      const status = await shown(['bash', review, 'before', state], { METAMAX_REVIEW: 'block', METAMAX_REVIEW_BASE: pin });
      if (status === 3) return { ok: false, stop: 'review', why: 'the review stopped the landing (exit 3)' };
      if (status !== 0) return no(`the landing's own review could not run (exit ${status})`);
      const summary = join(state, 'summary');
      if (!existsSync(summary) || statSync(summary).size === 0) return no("the landing's own review did not read it");
      return { ok: true };
    },
    async check(pin, start) {
      if (missing) return no(missing);
      const since = git('log', '--reverse', '--format=%aI', `${pin}..HEAD`)?.split('\n')[0] || '1970-01-01T00:00:00Z';
      const common = git('rev-parse', '--path-format=absolute', '--git-common-dir');
      if (!common) return no('git could not say which project this checkout is');
      return answer(await asked('check', join(state, 'summary'), since, start, basename(dirname(common)), pin, keep));
    },
    async push(pin) {
      if (missing) return no(missing);
      return answer(await asked('push', keep, pin));
    },
    async landed(sha) {
      if (missing) return `landed by itself as ${sha.slice(0, 7)}, but its landed-alone line is missing from the review ledger: ${missing}`;
      // Main has moved by now, so nothing here may throw: a failure is a line, and the landing stays landed.
      const missed = (why: string) => `landed by itself as ${sha.slice(0, 7)}, but its landed-alone line is missing from the review ledger (${why}): say so in the notice; the two-week count will miss this landing`;
      let said: string | null;
      try {
        const { status, text } = await asked('landed', keep, sha);
        said = status === 0 ? null : missed(reasonOf(text));
      } catch (error) {
        said = missed(error instanceof Error ? error.message : String(error));
      }
      try {
        await shown(['bash', review, 'after', state, sha]);
      } catch (error) {
        write(`review: the after-landing step could not start: ${error instanceof Error ? error.message : String(error)}\n`);
      }
      return said;
    },
    done() {
      if (state) rmSync(state, { recursive: true, force: true });
    },
  };
}
