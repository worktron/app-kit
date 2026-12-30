// The sign-in way: one question to the owner's own signed-in Claude Code on their Mac, in print mode, so their Claude
// plan answers it instead of a metered key. Claude Code runs bare of the Mac's setup (--safe-mode: no CLAUDE.md,
// plugins, hooks or MCP servers), with no tools and no saved session, the app's instructions as the whole system
// prompt and the question on standard input, since a long question can pass macOS's limit on a command's length. A
// structured answer comes back checked against the schema in the JSON envelope's `structured_output`. --bare is never
// used: it never reads the sign-in, and Anthropic says it will become print mode's default, which is why the command
// names --safe-mode.

import { STOP_SIGNALS } from '../../command-line/run';

/**
 * The variables that send Claude Code anywhere but the account's own sign-in: an API key or token that bills in its
 * place, another base URL, or a cloud provider. In print mode an ANTHROPIC_API_KEY silently wins over the sign-in
 * (https://code.claude.com/docs/en/authentication), so the child starts without every one of them. Every CLAUDE_CODE_USE_
 * name here is in https://code.claude.com/docs/en/env-vars, and `claude auth status` names that provider when it is set.
 */
export const SIGN_IN_ENV = [
  'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY',
  'CLAUDE_CODE_USE_ANTHROPIC_AWS', 'CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD', 'CLAUDE_CODE_USE_MANTLE',
] as const;

export type RunResult = { code: number; out: string; err: string; timedOut?: boolean };
/** Runs one command to its end with `stdin` written to it. A test passes its own, so no test calls a model. */
export type Runner = (cmd: string[], stdin: string, env: Record<string, string | undefined>, timeoutMs: number) => Promise<RunResult>;

export type SignInRequest = {
  model: string;
  effort: 'low' | 'medium' | 'high';
  system: string;
  user: string;
  maxTokens: number;
  schema?: Record<string, unknown>;
};

export type SignInAnswer = { text: string; model: string; tokensIn: number; tokensOut: number; dollars: number | null };

/** The command for one question. */
export function signInCommand(request: SignInRequest): string[] {
  return [
    'claude', '-p', '--safe-mode', '--model', request.model, '--effort', request.effort,
    '--tools=', '--strict-mcp-config', '--no-session-persistence',
    '--system-prompt', request.system, '--output-format', 'json',
    ...(request.schema ? ['--json-schema', JSON.stringify(request.schema)] : []),
  ];
}

/** The caller's environment without any variable that would bill in place of the sign-in, and with the answer's limit. */
export function signInEnv(env: Record<string, string | undefined>, maxTokens: number): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = { ...env, CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(maxTokens) };
  for (const name of SIGN_IN_ENV) delete out[name];
  return out;
}

/** Claude Code never started, so nothing reached Claude; a runner throws it so the day's limit holds nothing for the call. */
export class NotStarted extends Error {}

/** Why a question past its limit has no answer, on both ways. */
export const stoppedAfter = (timeoutMs: number) => `stopped after ${Math.round(timeoutMs / 1000)}s with no answer`;

/** How long a run past its limit has between the polite stop signal and the forced one. */
const GRACE_MS = 5_000;

/** Signals a run's process group, Claude Code and what it started; false when nothing is left of it. */
function signalGroup(pid: number, signal: NodeJS.Signals | 0): boolean {
  try {
    return process.kill(-pid, signal);
  } catch {
    return false;
  }
}

/** The runs under way. Each is in a group of its own, out of reach of what stops the asking process's, so that stops them as it ends. */
const runs = new Set<number>();
const stopRuns = () => {
  for (const pid of runs) signalGroup(pid, 'SIGTERM');
};
/** A signal that ends the process at once skips its exit listeners. One the app handles is the app's: its exit stops the runs. */
const onSignal = (signal: NodeJS.Signals) => {
  if (process.listenerCount(signal) > 1) return;
  stopRuns();
  process.off(signal, onSignal);
  process.kill(process.pid, signal);
};
function addRun(pid: number): void {
  if (runs.size === 0) {
    process.on('exit', stopRuns);
    // First in line, since a listener the app added with `once` is gone from the count by the time it runs.
    for (const signal of STOP_SIGNALS) process.prependListener(signal, onSignal);
  }
  runs.add(pid);
}
function removeRun(pid: number): void {
  runs.delete(pid);
  if (runs.size > 0) return;
  process.off('exit', stopRuns);
  for (const signal of STOP_SIGNALS) process.off(signal, onSignal);
}

/**
 * Runs Claude Code. Past `timeoutMs` its whole process group gets the stop signal, then the forced one after the
 * grace, and the run ends then whatever still holds its output or has not read the question.
 */
export const spawnRunner: Runner = async (cmd, stdin, env, timeoutMs) => {
  let child: Bun.Subprocess<'pipe', 'pipe', 'pipe'>;
  try {
    child = Bun.spawn({ cmd, env, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe', detached: true });
  } catch (error) {
    throw new NotStarted(error instanceof Error ? error.message : String(error));
  }
  const { pid } = child;
  addRun(pid);
  let timedOut = false;
  let grace: ReturnType<typeof setTimeout> | undefined;
  const stopped: RunResult = { code: -1, out: '', err: '', timedOut: true };
  const forced = Promise.withResolvers<RunResult>();
  const timer = setTimeout(() => {
    timedOut = true;
    signalGroup(pid, 'SIGTERM');
    grace = setTimeout(() => {
      signalGroup(pid, 'SIGKILL');
      forced.resolve(stopped);
    }, GRACE_MS);
  }, timeoutMs);
  const run = async (): Promise<RunResult> => {
    child.stdin.write(stdin);
    await child.stdin.end();
    const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
    return { code: await child.exited, out: out.trim(), err: err.trim(), timedOut };
  };
  try {
    return await Promise.race([run(), forced.promise]);
  } catch (error) {
    // Stopped before it had read the question, its input breaks; that is the limit's doing, not a fault of its own.
    if (timedOut) return stopped;
    throw error;
  } finally {
    clearTimeout(timer);
    // The forced signal stays due while anything that ignored the polite one is left.
    if (!signalGroup(pid, 0)) clearTimeout(grace);
    removeRun(pid);
  }
};

type Envelope = {
  subtype?: unknown;
  is_error?: unknown;
  result?: unknown;
  errors?: unknown;
  structured_output?: unknown;
  total_cost_usd?: unknown;
  usage?: { input_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number; output_tokens?: number };
  modelUsage?: Record<string, unknown>;
};

const firstLine = (text: string) => text.split('\n').map((line) => line.trim()).find(Boolean) ?? '';

/** The answer in a run's output, or Claude Code's own reason there is none, each with what it says the run cost, null when it does not say. */
export function signInAnswerOf(run: RunResult, request: SignInRequest, timeoutMs: number): SignInAnswer | { why: string; dollars: number | null } {
  if (run.timedOut) return { why: stoppedAfter(timeoutMs), dollars: null };
  const exit = run.code === 0 ? '' : `, exit ${run.code}`;
  let envelope: Envelope;
  try {
    envelope = JSON.parse(run.out) as Envelope;
  } catch {
    return { why: `${firstLine(run.err) || firstLine(run.out) || 'no output'}${exit}`, dollars: null };
  }
  if (!envelope || typeof envelope !== 'object') return { why: `its answer was not JSON${exit}`, dollars: null };
  const dollars = typeof envelope.total_cost_usd === 'number' ? envelope.total_cost_usd : null;
  if (envelope.is_error === true || envelope.subtype !== 'success' || run.code !== 0) {
    const errors = Array.isArray(envelope.errors) ? envelope.errors.filter((each) => typeof each === 'string').join('; ') : '';
    const said = (typeof envelope.result === 'string' && envelope.result.trim()) || errors || firstLine(run.err) || 'no reason given';
    return { why: `${said} (${String(envelope.subtype ?? 'no subtype')}${exit})`, dollars };
  }
  const text = request.schema
    ? envelope.structured_output && typeof envelope.structured_output === 'object' ? JSON.stringify(envelope.structured_output) : ''
    : typeof envelope.result === 'string' ? envelope.result.trim() : '';
  if (!text) return { why: request.schema ? 'no answer in the asked shape' : 'its answer was empty', dollars };
  const usage = envelope.usage ?? {};
  return {
    text,
    model: Object.keys(envelope.modelUsage ?? {})[0] ?? request.model,
    tokensIn: (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
    tokensOut: usage.output_tokens ?? 0,
    dollars,
  };
}
