// What every command-line tool ships (app-kit/command-line): the version line, help and wrong usage, color, the
// browser opened only for a person, the worktree warning, the 1Password read, and the runner's time limit.
import { afterEach, expect, jest, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  answerHelpOrVersion,
  type CommandOutput,
  type RunOptions,
  helpAsked,
  openInBrowser,
  opRead,
  readArguments,
  runByThread,
  runCommand,
  useColor,
  versionLine,
  warnIfWorktree,
  wrongUsage,
} from '../command-line/index.ts';
import { scratch } from './testflight-stand-in.ts';

const USAGE = 'tool <command>\n\nExit codes: 0 done; 1 the command failed; 2 wrong usage';

/** A command's output kept, and its exit thrown, so a test sees where it would have stopped. */
class Exited extends Error {
  constructor(readonly code: number) {
    super(`exit ${code}`);
  }
}
function kept() {
  const said = { out: [] as string[], err: [] as string[] };
  const output: CommandOutput = {
    out: (text) => said.out.push(text),
    err: (text) => said.err.push(text),
    exit: (code) => {
      throw new Error('', { cause: new Exited(code) });
    },
  };
  const exitOf = (run: () => unknown) => {
    try {
      run();
    } catch (error) {
      if ((error as Error).cause instanceof Exited) return ((error as Error).cause as Exited).code;
      throw error;
    }
    return null;
  };
  return { said, output, exitOf };
}

const git = (cwd: string, ...args: string[]) => {
  const done = Bun.spawnSync(['git', '-c', 'user.name=app', '-c', 'user.email=app@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, stderr: 'pipe' });
  if (done.exitCode !== 0) throw new Error(done.stderr.toString());
  return done.stdout.toString().trim();
};

test("the version line names the tool's own checkout's commit, the one an app's bun.lock pinned, or says it is unknown", () => {
  const kit = join(import.meta.dir, '..');
  expect(versionLine({ name: 'app-kit', version: '1.2.3' }, kit)).toBe(`app-kit 1.2.3 (${git(kit, 'rev-parse', '--short', 'HEAD')})`);
  const place = scratch('command-line-version-');
  try {
    git(place.folder, 'init', '-q');
    git(place.folder, 'commit', '-q', '--allow-empty', '-m', 'the app');
    const tool = join(place.folder, 'node_modules', 'some-tool');
    mkdirSync(tool, { recursive: true });
    expect(versionLine({ name: 'some-tool', version: '0.4.0' }, tool)).toBe('some-tool 0.4.0 (commit unknown: no checkout of its own and no bun.lock naming it)');
    writeFileSync(join(place.folder, 'bun.lock'), '{\n  "packages": {\n    "some-tool": ["some-tool@github:example/some-tool#9ab12cd", {}, "example-some-tool-9ab12cd", "sha512-x"],\n  }\n}\n');
    expect(versionLine({ name: 'some-tool', version: '0.4.0' }, tool)).toBe('some-tool 0.4.0 (9ab12cd)');
  } finally {
    place.done();
  }
});

test('no arguments, help, -h and --help print the usage on stdout, and --version alone the version', () => {
  for (const args of [[], ['help'], ['-h'], ['--help'], ['copy', '--help'], ['copy', 'folder', '-h']]) {
    const { said, output } = kept();
    expect(helpAsked(args)).toBe(true);
    expect(answerHelpOrVersion(args, { usage: USAGE, version: () => 'tool 1.0.0 (abc1234)' }, output)).toBe(true);
    expect(said.out).toEqual([USAGE]);
  }
  const { said, output } = kept();
  expect(answerHelpOrVersion(['--version'], { usage: USAGE, version: () => 'tool 1.0.0 (abc1234)' }, output)).toBe(true);
  expect(said.out).toEqual(['tool 1.0.0 (abc1234)']);
  // After `--` the arguments are another program's: `tool exec -- ls -h` runs ls.
  for (const args of [['help', 'extra'], ['--version', 'extra'], ['copy', 'folder'], ['exec', '--', 'ls', '-h'], ['exec', '--', '--help']]) expect(answerHelpOrVersion(args, { usage: USAGE }, kept().output)).toBe(false);
});

test('wrong usage, an unknown flag and a flag missing its value print what was wrong and the usage on stderr, and exit 2', () => {
  const wrong = kept();
  expect(wrong.exitOf(() => wrongUsage(USAGE, 'no such command: bogus', wrong.output))).toBe(2);
  expect(wrong.said).toEqual({ out: [], err: [`no such command: bogus\n\n${USAGE}`] });
  const options = { json: { type: 'boolean' }, limit: { type: 'string' } } as const;
  for (const args of [['--bogus'], ['--limit']]) {
    const { said, output, exitOf } = kept();
    expect(exitOf(() => readArguments(args, { usage: USAGE, options }, output))).toBe(2);
    expect(said.out).toEqual([]);
    expect(said.err[0]).toEndWith(USAGE);
    expect(said.err[0]).toContain(args[0]);
  }
  const help = kept();
  expect(help.exitOf(() => readArguments(['--help'], { usage: USAGE, options }, help.output))).toBe(0);
  expect(help.said.out).toEqual([USAGE]);
  const read = readArguments(['--json', '--limit', '5', 'folder'], { usage: USAGE, options, allowPositionals: true }, kept().output);
  expect(read.values).toEqual({ json: true, limit: '5' });
  expect(read.positionals).toEqual(['folder']);
});

test('a thread is named by METAMAX_JOB_ID or AI_AGENT, and a person by neither', () => {
  expect(runByThread({ METAMAX_JOB_ID: 'job' })).toBe('METAMAX_JOB_ID');
  expect(runByThread({ AI_AGENT: 'claude-code' })).toBe('AI_AGENT');
  expect(runByThread({ METAMAX_JOB_ID: '', AI_AGENT: '' })).toBeUndefined();
  expect(runByThread({ PATH: '/usr/bin' })).toBeUndefined();
});

test('color only on a terminal with NO_COLOR unset or empty, whatever FORCE_COLOR says', () => {
  expect(useColor({ isTTY: true }, {})).toBe(true);
  expect(useColor({ isTTY: true }, { NO_COLOR: '' })).toBe(true);
  expect(useColor({ isTTY: true }, { NO_COLOR: '1' })).toBe(false);
  expect(useColor({ isTTY: true }, { NO_COLOR: '1', FORCE_COLOR: '3' })).toBe(false);
  // Agents' shells set FORCE_COLOR=3, and their output is piped.
  expect(useColor({ isTTY: false }, { FORCE_COLOR: '3' })).toBe(false);
  expect(useColor({}, {})).toBe(false);
});

test('the browser opens with the full address printed, and stays closed under its off switch and in a test', () => {
  const opened: string[] = [];
  const printed: string[] = [];
  // A person's terminal, so only the off switch and the test's own environment keep the browser closed here.
  const options = { offSwitch: 'TOOL_NO_OPEN', stream: { isTTY: true }, print: (line: string) => printed.push(line), open: (url: string) => opened.push(url) };
  expect(openInBrowser('https://example.com/sign-in?code=1', { ...options, env: {} })).toBe(true);
  expect(opened).toEqual(['https://example.com/sign-in?code=1']);
  expect(printed).toEqual(['Opening https://example.com/sign-in?code=1']);
  expect(openInBrowser('http://localhost:4000', { ...options, env: { TOOL_NO_OPEN: '1' } })).toBe(false);
  expect(openInBrowser('http://localhost:4000', { ...options, env: { TOOL_NO_OPEN: '' } })).toBe(true);
  // The test's own environment, which bun test marks with NODE_ENV, so nothing opens. The opener is still a stand-in,
  // so a broken check fails here instead of opening a browser on the screen.
  expect(process.env.NODE_ENV).toBe('test');
  expect(openInBrowser('http://localhost:4000', options)).toBe(false);
  expect(opened).toEqual(['https://example.com/sign-in?code=1', 'http://localhost:4000/']);
  expect(printed.slice(1)).toEqual([
    'Open http://localhost:4000/ in your browser (TOOL_NO_OPEN is set).',
    'Opening http://localhost:4000/',
    'Open http://localhost:4000/ in your browser (a test never opens it).',
  ]);
  expect(() => openInBrowser('/sign-in', { ...options, env: {} })).toThrow();
});

test("a thread's run gets the address and no browser, and a person's terminal opens it", () => {
  const opened: string[] = [];
  const printed: string[] = [];
  const as = (stream: { isTTY?: boolean }, env: Record<string, string>) =>
    openInBrowser('https://example.com/sign-in', { offSwitch: 'TOOL_NO_OPEN', stream, env, print: (line) => printed.push(line), open: (url) => opened.push(url) });
  // A thread's Bash call: no terminal, and its thread named, by metamax or by the agent.
  expect(as({ isTTY: false }, { METAMAX_JOB_ID: 'job' })).toBe(false);
  expect(as({ isTTY: false }, { AI_AGENT: 'claude-code' })).toBe(false);
  // An agent that gives its commands a terminal is still a thread.
  expect(as({ isTTY: true }, { AI_AGENT: 'codex' })).toBe(false);
  // A person's own script or pipe: no thread, but no terminal either.
  expect(as({}, {})).toBe(false);
  expect(opened).toEqual([]);
  expect(printed).toEqual([
    "Open https://example.com/sign-in in your browser (METAMAX_JOB_ID is set, so an agent's thread runs this and leaves the browser to you).",
    "Open https://example.com/sign-in in your browser (AI_AGENT is set, so an agent's thread runs this and leaves the browser to you).",
    "Open https://example.com/sign-in in your browser (AI_AGENT is set, so an agent's thread runs this and leaves the browser to you).",
    'Open https://example.com/sign-in in your browser (the output is not a terminal, so no one may be there to see it).',
  ]);
  // The person at their own terminal, with no thread named.
  expect(as({ isTTY: true }, { METAMAX_JOB_ID: '', AI_AGENT: '' })).toBe(true);
  expect(opened).toEqual(['https://example.com/sign-in']);
});

test('run as a thread runs it, with its output piped and its thread named, the tool opens nothing', () => {
  const place = scratch('command-line-thread-');
  try {
    // An `open` and an `xdg-open` that record any call, first on PATH, so a broken check is caught rather than shown.
    const bin = join(place.folder, 'bin');
    mkdirSync(bin);
    const calls = join(place.folder, 'calls');
    for (const name of ['open', 'xdg-open']) {
      writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> ${JSON.stringify(calls)}\n`, { mode: 0o755 });
    }
    const tool = join(place.folder, 'tool.ts');
    writeFileSync(
      tool,
      `import { openInBrowser } from ${JSON.stringify(join(import.meta.dir, '../command-line/index.ts'))};\nconsole.log(openInBrowser('http://localhost:4000', { offSwitch: 'TOOL_NO_OPEN' }));\n`,
    );
    const ran = Bun.spawnSync([process.execPath, tool], { env: { PATH: `${bin}:/usr/bin:/bin`, HOME: place.folder, METAMAX_JOB_ID: 'job' }, stdout: 'pipe', stderr: 'pipe' });
    expect({ code: ran.exitCode, out: ran.stdout.toString(), err: ran.stderr.toString() }).toEqual({
      code: 0,
      out: "Open http://localhost:4000/ in your browser (METAMAX_JOB_ID is set, so an agent's thread runs this and leaves the browser to you).\nfalse\n",
      err: '',
    });
    expect(existsSync(calls)).toBe(false);
  } finally {
    place.done();
  }
});

test('with no opener on the machine, the tool goes on with the address printed', () => {
  const place = scratch('command-line-no-opener-');
  try {
    // PATH is an empty folder, so neither open nor xdg-open is there to find, and nothing can reach the screen.
    const empty = join(place.folder, 'bin');
    mkdirSync(empty);
    const tool = join(place.folder, 'tool.ts');
    writeFileSync(
      tool,
      `import { openInBrowser } from ${JSON.stringify(join(import.meta.dir, '../command-line/index.ts'))};\nimport { spawn } from 'node:child_process';\nopenInBrowser('http://localhost:4000', { offSwitch: 'TOOL_NO_OPEN', env: {}, stream: { isTTY: true } });\n// A second missing program, started after the opener: its failure comes after the opener's, so the line it prints\n// shows the tool lived through the opener's.\nspawn('no-such-program', []).on('error', () => console.log('went on'));\n`,
    );
    const ran = Bun.spawnSync([process.execPath, tool], { env: { PATH: empty, HOME: place.folder }, stdout: 'pipe', stderr: 'pipe' });
    expect({ code: ran.exitCode, out: ran.stdout.toString() }).toEqual({ code: 0, out: 'Opening http://localhost:4000/\nwent on\n' });
  } finally {
    place.done();
  }
});

test('an install run from a worktree is warned, naming the main checkout, and one from the main checkout is not', () => {
  const place = scratch('command-line-worktree-');
  try {
    const main = join(place.folder, 'tool');
    mkdirSync(main);
    git(main, 'init', '-q');
    git(main, 'commit', '-q', '--allow-empty', '-m', 'the tool');
    git(main, 'worktree', 'add', '-q', join(place.folder, 'feature'));
    const printed: string[] = [];
    expect(warnIfWorktree(main, (line) => printed.push(line))).toBeNull();
    const warning = warnIfWorktree(join(place.folder, 'feature'), (line) => printed.push(line));
    expect(warning).toContain('goes away when its work lands');
    expect(warning).toContain(`main checkout, ${git(main, 'rev-parse', '--show-toplevel')},`);
    expect(printed).toEqual([warning!]);
  } finally {
    place.done();
  }
});

test("a 1Password reference is read as it is, and a failure names the reference and op's own words, never the secret", async () => {
  const place = scratch('command-line-op-');
  try {
    const op = join(place.folder, 'op');
    writeFileSync(
      op,
      [
        '#!/bin/sh',
        '[ "$1 $2" = "read --no-newline" ] || { echo "[ERROR] called wrongly: $*" >&2; exit 1; }',
        'case "$3" in',
        '  op://Personal/Tool/credential) printf "s3cret value" ;;',
        '  op://Personal/Slow/credential) exec sleep 600 ;;',
        '  *) echo "[ERROR] 2026/10/30 12:00:00 could not find item in vault Personal" >&2; exit 1 ;;',
        'esac',
      ].join('\n'),
    );
    chmodSync(op, 0o755);
    expect(await opRead('op://Personal/Tool/credential', { program: op })).toBe('s3cret value');
    await expect(opRead('op://Personal/Missing/credential', { program: op })).rejects.toThrow(
      'op read op://Personal/Missing/credential failed: [ERROR] 2026/10/30 12:00:00 could not find item in vault Personal',
    );
    await expect(opRead('op://Personal/Slow/credential', { program: op, timeoutMs: 200 })).rejects.toThrow('gave no answer within 0.2s');
    const raw = await opRead('s3cret-pasted-by-mistake', { program: op }).catch((error: Error) => error.message);
    expect(raw).toStartWith('Not a 1Password reference');
    expect(raw).not.toContain('s3cret');
  } finally {
    place.done();
  }
});

test('a result says when it printed more than it keeps, and keeps more when asked', async () => {
  const whole = await runCommand(['printf', 'first middle last']);
  expect(whole).toEqual({ code: 0, out: 'first middle last', stdout: 'first middle last', stderr: '', timedOut: false });
  expect(await runCommand(['printf', 'first middle last'], { keepOutput: 17 })).toEqual(whole);
  expect(await runCommand(['printf', 'first middle last'], { keepOutput: 4 })).toEqual({ ...whole, out: 'last', stdout: 'last', cut: true });
  const long = ['sh', '-c', 'echo first; head -c 1500000 /dev/zero | tr "\\0" x'];
  const cut = await runCommand(long);
  expect([cut.cut, cut.out.length, cut.out.startsWith('first')]).toEqual([true, 1_000_000, false]);
  const kept = await runCommand(long, { keepOutput: 2_000_000 });
  expect([kept.cut, kept.out.length, kept.out.startsWith('first')]).toEqual([undefined, 1_500_006, true]);
});

test("a program's output and its errors come back apart as well as together, and stream apart, so a warning is never parsed as output", async () => {
  const streamed = { stdout: '', stderr: '' };
  const result = await runCommand(['sh', '-c', 'echo 12 /a; echo "du: /b: Permission denied" >&2; echo 34 /c'], {
    output: (chunk, stream) => void (streamed[stream] += chunk),
  });
  expect(streamed).toEqual({ stdout: '12 /a\n34 /c\n', stderr: 'du: /b: Permission denied\n' });
  expect(result.stdout).toBe('12 /a\n34 /c\n');
  expect(result.stderr).toBe('du: /b: Permission denied\n');
  expect(result.out.split('\n').sort()).toEqual(['', '12 /a', '34 /c', 'du: /b: Permission denied']);
  const missing = await runCommand(['no-such-program-anywhere']);
  expect(missing).toMatchObject({ code: 127, stdout: '' });
  expect(missing.stderr).toContain('no-such-program-anywhere');
});

test('input reaches a program through a pipe, which 1Password reads a template from and a socket it ignores', async () => {
  // op item create reads its template only when standard input is a pipe (op 2.41.1, 2026-11-05).
  const piped = await runCommand(['sh', '-c', 'if test -p /dev/stdin; then echo pipe; else echo other; fi; cat; exit 3', 'ignored'], { input: 'the "template" $HOME' });
  expect(piped).toMatchObject({ code: 3, stdout: 'pipe\nthe "template" $HOME' });
  const missing = await runCommand(['no-such-program-anywhere'], { input: 'x' });
  expect(missing.code).toBe(127);
  expect(missing.stderr).toContain('no-such-program-anywhere');
});

test("a file's bytes reach a program as its standard input, as a git bundle reaches the worker door", async () => {
  const place = scratch('command-line-input-file-');
  try {
    const file = join(place.folder, 'bundle');
    writeFileSync(file, Buffer.from([0, 1, 2, 255, 10]));
    const read = await runCommand(['od', '-An', '-tu1'], { inputFile: file });
    expect(read.code).toBe(0);
    expect(read.stdout.trim().split(/\s+/)).toEqual(['0', '1', '2', '255', '10']);
  } finally {
    place.done();
  }
});

test('a character whose bytes arrive in two reads comes through whole', async () => {
  const place = scratch('command-line-split-');
  try {
    // The program writes é's first byte, then waits until the runner has passed on what came before it, and only
    // then writes the second, so the two bytes are certain to arrive in separate reads.
    const go = join(place.folder, 'go');
    Bun.spawnSync(['mkfifo', go]);
    let told = false;
    const result = await runCommand(['sh', '-c', `printf 'caf\\303'; read x < '${go}'; printf '\\251 /a\\n'`], {
      output: () => {
        if (!told) writeFileSync(go, 'go\n');
        told = true;
      },
    });
    expect(result).toMatchObject({ code: 0, stdout: 'café /a\n', out: 'café /a\n' });
  } finally {
    place.done();
  }
});

test('a program past its time limit is stopped with everything it started, and one that ends takes its leftovers with it', async () => {
  const place = scratch('command-line-run-');
  try {
    const marker = join(place.folder, 'outlived');
    const stopped = await runCommand(['sh', '-c', `echo started; (sleep 2; touch ${marker}) & sleep 600`], { timeoutMs: 200 });
    expect(stopped).toEqual({ code: -1, out: 'started\n', stdout: 'started\n', stderr: '', timedOut: true });
    const ended = await runCommand(['sh', '-c', `(sleep 2; touch ${marker}) & echo done`]);
    expect(ended).toEqual({ code: 0, out: 'done\n', stdout: 'done\n', stderr: '', timedOut: false });
    // Neither group's sleeper is left to touch the marker.
    expect(Bun.spawnSync(['pgrep', '-f', `touch ${marker}`]).stdout.toString()).toBe('');
    expect(existsSync(marker)).toBe(false);
  } finally {
    place.done();
  }
});

/** How many programs run with `marker` in their command line. */
const alive = (marker: string) => Bun.spawnSync(['pgrep', '-f', marker]).stdout.toString().split('\n').filter(Boolean).length;

/** The process groups of the programs below that have not ended, which ignore the polite signal. */
const stubborn = new Set<number>();
// A test that fails before the forced signal is due would leave its program running, its clock never moved that far.
afterEach(() => {
  for (const group of stubborn) {
    try {
      process.kill(-group, 'SIGKILL');
    } catch {
      // it has ended
    }
  }
  stubborn.clear();
});

/**
 * Runs `script` until `stopIt` stops it, once it has said `ready` with its process group, with the five seconds of grace
 * on a clock this moves: the programs and the signals are real, and only the wait between the polite signal and the
 * forced one is not sat through. Holds that a program with `marker` outlives the polite signal up to the last
 * millisecond.
 */
async function stoppedAfterGrace(script: string, marker: string, options: (stopIt: AbortSignal) => RunOptions) {
  const stop = new AbortController();
  let ready = (_group: number) => {};
  const said = new Promise<number>((done) => {
    ready = done;
  });
  // The real clock, for the moments the programs themselves need.
  const { setTimeout: realTimeout } = globalThis;
  const moment = (ms: number) => new Promise<void>((done) => void realTimeout(done, ms));
  jest.useFakeTimers();
  try {
    let settled = false;
    const given = options(stop.signal);
    const running = runCommand(['sh', '-c', script], {
      ...given,
      output: (chunk, stream) => {
        const [, group] = /ready (\d+)/.exec(chunk) ?? [];
        if (group) ready(Number(group));
        return given.output?.(chunk, stream);
      },
    }).finally(() => {
      settled = true;
    });
    const group = await said;
    stubborn.add(group);
    // A moment after it says so, so the polite signal never lands while the shell is still starting its sleep.
    await moment(200);
    stop.abort();
    jest.advanceTimersByTime(0);
    // Everything but the one that ignores it ends on the polite signal.
    while (alive(marker) > 1) await moment(10);
    for (let passed = 0; passed < 4_950; passed += 50) {
      jest.advanceTimersByTime(50);
      await moment(1);
    }
    jest.advanceTimersByTime(49);
    // At least one: a shell about to start its next sleep is counted twice for an instant.
    expect(alive(marker)).toBeGreaterThan(0);
    expect(settled).toBe(false);
    jest.advanceTimersByTime(1);
    // The forced signal went out on that millisecond, and nothing here outlives it.
    while (alive(marker) > 0) await moment(10);
    // The run looks for the end of the group on the same clock.
    while (!settled) {
      await moment(1);
      jest.advanceTimersByTime(50);
    }
    stubborn.delete(group);
    return await running;
  } finally {
    jest.useRealTimers();
  }
}

test('a program in a stopped group that ignores the polite signal is forced to stop after the grace period', async () => {
  const marker = `ignores-term-${process.pid}-${Date.now()}`;
  // The first program ends on the polite signal; the one it started ignores it and holds the output open.
  const stopped = await stoppedAfterGrace(`(trap '' TERM; echo ready $$; while :; do sleep 1; : ${marker}; done) & sleep 600`, marker, () => ({
    output: (chunk) => (chunk.includes('ready') ? 0 : undefined),
  }));
  expect(stopped).toMatchObject({ code: -1, timedOut: true });
});

test('a program run until told stops with everything it started when its stop is aborted, and says when it had to be forced', async () => {
  const marker = `stop-signal-${process.pid}-${Date.now()}`;
  const stop = new AbortController();
  const stopped = await runCommand(['sh', '-c', `(while :; do sleep 1; : ${marker}; done) & echo ready; sleep 600`], {
    stop: stop.signal,
    // A moment after it says so, so the polite signal never lands while the shell is still starting its sleep.
    output: (chunk) => void (chunk.includes('ready') && setTimeout(() => stop.abort(), 200)),
  });
  expect(stopped).toMatchObject({ code: -1, timedOut: false, out: 'ready\n' });
  expect(stopped.forced).toBeUndefined();
  expect(alive(marker)).toBe(0);

  const forced = await stoppedAfterGrace(`trap '' TERM; echo ready $$; while :; do sleep 1; : ${marker}-stubborn; done`, `${marker}-stubborn`, (stopIt) => ({ stop: stopIt }));
  expect(forced).toMatchObject({ timedOut: false, forced: true });
});

test('a stopped program whose output closes while something it started is still running ends only once that has', async () => {
  const marker = `stop-left-${process.pid}-${Date.now()}`;
  // The launcher ends on the polite signal; what it started ignores it and has let go of the output, so the output
  // closes while that is still running, and only the forced signal ends it.
  const stopped = await stoppedAfterGrace(`(trap '' TERM; echo ready $$; exec >/dev/null 2>&1; while :; do sleep 1; : ${marker}; done) & sleep 600`, marker, (stopIt) => ({ stop: stopIt }));
  expect(stopped).toMatchObject({ code: -1, timedOut: false, forced: true });
});

test('a time limit can be replaced as the output comes', async () => {
  const result = await runCommand(['sh', '-c', 'echo building; sleep 0.5; echo uploading; sleep 600'], {
    timeoutMs: 600_000,
    output: (chunk) => (chunk.includes('uploading') ? 100 : undefined),
  });
  expect(result).toMatchObject({ code: -1, timedOut: true });
  expect(result.out).toBe('building\nuploading\n');
});
