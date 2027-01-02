/*
 * The one way a command runs another program, so tests can stand in for every outside program it uses: the kit's own
 * (the TestFlight part, `iphone run`, `icons render`) and an app's. Each program starts in a process group of its own,
 * so a step that runs past its time limit is stopped with everything it started (Xcode's build starts many), which
 * Bun.spawn's own timeout does not do: it signals the program alone. A group of its own is out of reach of a signal to its parent's group, so a
 * program that is stopped itself stops the groups it started (`stopRunning`), as the upload does when the watcher's
 * time limit stops it.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';

export type RunOptions = {
  cwd?: string;
  /** The program's whole environment; the caller's own when left out. */
  env?: Record<string, string | undefined>;
  /** Text written to its standard input. */
  input?: string;
  /** A file whose bytes are its standard input, for input that is not text, such as a git bundle; `input` wins. */
  inputFile?: string;
  /** How long it may run before its process group is stopped, in milliseconds; no limit when left out. */
  timeoutMs?: number;
  /** The most characters of its output the result keeps, in each of its three texts; the last 1,000,000 when left out. */
  keepOutput?: number;
  /**
   * Each piece of its output and errors as it comes, with which of the two it came on. Return a new time limit, in
   * milliseconds from now, to replace the one running: the upload says when its build is done, and the upload's own
   * limit starts then.
   */
  output?: (chunk: string, stream: 'stdout' | 'stderr') => number | void;
  /**
   * Stops a program that runs until it is told to, such as a server or a log stream, when aborted: its process group
   * gets the polite signal, then the forced one after the grace period, as at a time limit, and the promise resolves once
   * the program has ended. A program started with a signal already aborted is stopped at once.
   */
  stop?: AbortSignal;
};

/**
 * How a program ended: its exit code (-1 when stopped), the end of its output and errors together as they came (`out`),
 * and the end of each apart, for a caller that parses the output and must not read a warning as part of it. Each holds
 * the whole of it unless `cut` is there.
 */
export type RunResult = {
  code: number;
  out: string;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** Present when it printed more than the result keeps, so the start is missing: a caller that reads a list must not take it for the whole. */
  cut?: true;
  /** Present when the program was stopped (its time limit or `stop`) and was still running at the forced signal. */
  forced?: true;
};

export type Run = (command: string[], options?: RunOptions) => Promise<RunResult>;

/** The most of a program's output a result keeps unless its caller asks for more, in each of its three texts: the end, which holds the error. */
const KEPT_OUTPUT = 1_000_000;
/** How long a stopped process group has between the polite signal and the forced one. */
const GRACE_MS = 5_000;
/** The signals that stop a command that runs programs here (the upload, the watcher, `iphone run`), as launchd and a terminal send them. */
export const STOP_SIGNALS: NodeJS.Signals[] = ['SIGTERM', 'SIGINT', 'SIGHUP'];
/** Every program this process started through `runCommand` that has not ended. */
const running = new Set<ChildProcess>();

/** Sends `signal` to the process group of every program this process started and that is still running. */
export function stopRunning(signal: NodeJS.Signals): void {
  for (const child of running) {
    try {
      if (child.pid) process.kill(-child.pid, signal);
    } catch {
      // the group has already exited
    }
  }
}

/**
 * Stops every program this process started, for a command that is itself being stopped: the polite signal, up to
 * `graceMs` for them to end, then the forced one to any still running, and gives back once none is. It holds this process
 * until then, so nothing else of the command goes on meanwhile, such as its next step starting another program.
 */
export function stopRunningNow(graceMs: number): void {
  const groups = [...running].flatMap((child) => child.pid ?? []);
  const gone = (pid: number) => {
    try {
      return !process.kill(-pid, 0);
    } catch {
      // No such group, or only its ended programs, which this process has yet to be told of.
      return true;
    }
  };
  const wait = (ms: number) => {
    const until = performance.now() + ms;
    while (!groups.every(gone) && performance.now() < until) Bun.sleepSync(20);
  };
  stopRunning('SIGTERM');
  wait(graceMs);
  stopRunning('SIGKILL');
  // The forced signal cannot be ignored; it takes a moment to land.
  wait(1_000);
}

export const runCommand: Run = ([program = '', ...args], options = {}) =>
  new Promise((resolve) => {
    const kept = { out: '', stdout: '', stderr: '' };
    const most = options.keepOutput ?? KEPT_OUTPUT;
    let cut = false;
    let timedOut = false;
    let stopping = false;
    let forced = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let grace: ReturnType<typeof setTimeout> | undefined;
    // Bun hands a child's standard input over as a socket, and some programs read input only from a pipe: 1Password's
    // op ignores a template on anything else and asks for a category. With input, the program is the end of a shell
    // pipeline, whose standard input is a pipe; exec keeps its exit code and its place in the group.
    const [file, argv] = options.input === undefined ? [program, args] : ['/bin/sh', ['-c', 'cat | exec "$0" "$@"', program, ...args]];
    // A file is opened here and handed over as the program's standard input, then closed in this process, which the
    // program's own copy outlives.
    const inputFile = options.input === undefined && options.inputFile !== undefined ? openSync(options.inputFile, 'r') : undefined;
    const child = spawn(file, argv, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      detached: true,
      stdio: [options.input !== undefined ? 'pipe' : (inputFile ?? 'ignore'), 'pipe', 'pipe'],
    });
    if (inputFile !== undefined) closeSync(inputFile);
    running.add(child);
    const stopGroup = (why: 'time limit' | 'stop') => {
      if (stopping) return;
      stopping = true;
      if (why === 'time limit') timedOut = true;
      const signal = (name: NodeJS.Signals) => {
        try {
          if (child.pid) process.kill(-child.pid, name);
        } catch {
          // the group has already exited
        }
      };
      signal('SIGTERM');
      grace = setTimeout(() => {
        forced = true;
        signal('SIGKILL');
      }, GRACE_MS);
    };
    const onStop = () => stopGroup('stop');
    const limit = (ms: number | undefined) => {
      if (timer) clearTimeout(timer);
      timer = ms === undefined ? undefined : setTimeout(() => stopGroup('time limit'), ms);
    };
    limit(options.timeoutMs);
    const take = (stream: 'stdout' | 'stderr') => (chunk: string) => {
      // `out` holds both streams, so it is the first of the three to pass the limit.
      if (kept.out.length + chunk.length > most) cut = true;
      kept.out = (kept.out + chunk).slice(-most);
      kept[stream] = (kept[stream] + chunk).slice(-most);
      const next = options.output?.(chunk, stream);
      if (typeof next === 'number' && !stopping) limit(next);
    };
    // Decoded as a stream, so a character whose bytes two reads split comes through whole.
    child.stdout?.setEncoding('utf8').on('data', take('stdout'));
    child.stderr?.setEncoding('utf8').on('data', take('stderr'));
    if (options.input !== undefined) child.stdin?.end(options.input);
    if (options.stop?.aborted) onStop();
    else options.stop?.addEventListener('abort', onStop, { once: true });
    child.on('error', (error) => {
      running.delete(child);
      limit(undefined);
      options.stop?.removeEventListener('abort', onStop);
      resolve({ code: 127, out: `${kept.out}${error.message}`, stdout: kept.stdout, stderr: `${kept.stderr}${error.message}`, timedOut });
    });
    // When the program ends, anything it left running in its group goes with it, so nothing outlives a step, and
    // nothing left holding its output keeps the step from ending. A group stopped at its time limit keeps its grace
    // period instead: the first program in it can end on the polite signal at once (caffeinate does), while another,
    // the upload, is still putting things back.
    child.on('exit', () => {
      running.delete(child);
      if (stopping) return;
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL');
      } catch {
        // nothing left
      }
    });
    child.on('close', (code) => {
      limit(undefined);
      options.stop?.removeEventListener('abort', onStop);
      // The forced signal stays due while anything in the stopped group is left, so a program that ignores the polite
      // one does not outlive the step; with the group gone, nothing waits for it. A stopped program's output can close
      // while something it started is still in its group, having let go of the output, so a stopped run ends only once
      // its group has: whoever awaits it can then trust that nothing it started is running.
      const groupLeft = () => {
        try {
          return child.pid ? process.kill(-child.pid, 0) : false;
        } catch {
          return false;
        }
      };
      const finish = () => resolve({ code: timedOut ? -1 : (code ?? -1), ...kept, timedOut, ...(cut ? { cut: true as const } : {}), ...(forced ? { forced: true as const } : {}) });
      if (!groupLeft()) {
        if (grace) clearTimeout(grace);
        finish();
        return;
      }
      if (!stopping) {
        finish();
        return;
      }
      const gone = setInterval(() => {
        if (groupLeft()) return;
        clearInterval(gone);
        if (grace) clearTimeout(grace);
        finish();
      }, 50);
    });
  });
