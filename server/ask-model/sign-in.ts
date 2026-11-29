// The sign-in way: one question to the owner's own signed-in Claude Code on their Mac, in print mode, so their Claude
// plan answers it instead of a metered key. Claude Code runs bare of the Mac's setup (--safe-mode: no CLAUDE.md,
// plugins, hooks or MCP servers), with no tools and no saved session, the app's instructions as the whole system
// prompt and the question on standard input, since a long question can pass macOS's limit on a command's length. A
// structured answer comes back checked against the schema in the JSON envelope's `structured_output`. --bare is never
// used: it never reads the sign-in, and Anthropic says it will become print mode's default, which is why the command
// names --safe-mode.

/**
 * The variables that send Claude Code anywhere but the account's own sign-in: an API key or token that bills in its
 * place, another base URL, or a cloud provider. In print mode an ANTHROPIC_API_KEY silently wins over the sign-in
 * (https://code.claude.com/docs/en/authentication), so the child starts without every one of them.
 */
export const SIGN_IN_ENV = [
  'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY',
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

export const spawnRunner: Runner = async (cmd, stdin, env, timeoutMs) => {
  let child;
  try {
    child = Bun.spawn({ cmd, env, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' });
  } catch (error) {
    throw new NotStarted(error instanceof Error ? error.message : String(error));
  }
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill();
  }, timeoutMs);
  try {
    child.stdin.write(stdin);
    await child.stdin.end();
    const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
    return { code: await child.exited, out: out.trim(), err: err.trim(), timedOut };
  } finally {
    clearTimeout(timer);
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

/** The answer in a run's output, or Claude Code's own reason there is none. */
export function signInAnswerOf(run: RunResult, request: SignInRequest, timeoutMs: number): SignInAnswer | { why: string } {
  if (run.timedOut) return { why: `stopped after ${Math.round(timeoutMs / 1000)}s with no answer` };
  const exit = run.code === 0 ? '' : `, exit ${run.code}`;
  let envelope: Envelope;
  try {
    envelope = JSON.parse(run.out) as Envelope;
  } catch {
    return { why: `${firstLine(run.err) || firstLine(run.out) || 'no output'}${exit}` };
  }
  if (!envelope || typeof envelope !== 'object') return { why: `its answer was not JSON${exit}` };
  if (envelope.is_error === true || envelope.subtype !== 'success' || run.code !== 0) {
    const errors = Array.isArray(envelope.errors) ? envelope.errors.filter((each) => typeof each === 'string').join('; ') : '';
    const said = (typeof envelope.result === 'string' && envelope.result.trim()) || errors || firstLine(run.err) || 'no reason given';
    return { why: `${said} (${String(envelope.subtype ?? 'no subtype')}${exit})` };
  }
  const text = request.schema
    ? envelope.structured_output && typeof envelope.structured_output === 'object' ? JSON.stringify(envelope.structured_output) : ''
    : typeof envelope.result === 'string' ? envelope.result.trim() : '';
  if (!text) return { why: request.schema ? 'no answer in the asked shape' : 'its answer was empty' };
  const usage = envelope.usage ?? {};
  return {
    text,
    model: Object.keys(envelope.modelUsage ?? {})[0] ?? request.model,
    tokensIn: (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
    tokensOut: usage.output_tokens ?? 0,
    dollars: typeof envelope.total_cost_usd === 'number' ? envelope.total_cost_usd : null,
  };
}
