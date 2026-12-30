// app-kit/server/ask-model: which way a question goes from each kind of server, what the sign-in's Claude Code is
// started with, what the key's request holds, the daily limit on both ways, and the line each call writes. The runner and
// the API client are stand-ins: no test here calls a model.
import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Anthropic from '@anthropic-ai/sdk';
import { spawnRunner } from '../server/ask-model/sign-in.ts';
import {
  DAILY_DOLLARS, MODELS, NoAnswer, NotStarted, SIGN_IN_ENV, askModel, dollarsFor, modelWay, money, signInEnv,
  type ApiClient, type ApiMessage, type ApiRequest, type AskOptions, type Question, type RunResult, type Runner, type Slots, type Spend,
} from '../server/ask-model/index.ts';

// The real SDK's client is what the key way is handed in an app; this fails the kit's typecheck if the SDK's shape moves.
// It is a type only: the SDK refuses to be built under the tests' simulated page.
type RealClientFits = Anthropic extends ApiClient ? true : never;
const realClientFits: RealClientFits = true;
void realClientFits;

const MAC_DEV = { PATH: '/usr/bin', ANTHROPIC_API_KEY: 'sk-ant-dev-key' };
const HOSTED = { RAILWAY_ENVIRONMENT: 'production', ANTHROPIC_API_KEY: 'sk-ant-prod-key' };
const question: Question = { label: 'rank the projects', system: 'You rank projects.', user: 'Which first?', maxTokens: 1000 };
const NOON = () => new Date('2026-11-29T12:00:00Z');

/** Claude Code's JSON envelope for a successful run. */
const envelope = (fields: Record<string, unknown> = {}) =>
  JSON.stringify({
    subtype: 'success', is_error: false, result: 'Matter first.', total_cost_usd: 0.021,
    usage: { input_tokens: 1200, output_tokens: 40, cache_read_input_tokens: 3 }, modelUsage: { 'claude-opus-5-5': {} },
    ...fields,
  });

function recordingRunner(result: RunResult | (() => Promise<RunResult>) = { code: 0, out: envelope(), err: '' }) {
  const calls: { cmd: string[]; stdin: string; env: Record<string, string | undefined> }[] = [];
  const runner: Runner = async (cmd, stdin, env) => {
    calls.push({ cmd, stdin, env });
    return typeof result === 'function' ? result() : result;
  };
  return { runner, calls };
}

const message = (fields: Partial<ApiMessage> = {}): ApiMessage => ({
  model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Matter first.' }],
  usage: { input_tokens: 1000, output_tokens: 50 }, ...fields,
});

function recordingClient(reply: ApiMessage | Error = message()) {
  const bodies: ApiRequest[] = [];
  const client: ApiClient = {
    messages: {
      stream: (body) => {
        bodies.push(body);
        return { finalMessage: async () => { if (reply instanceof Error) throw reply; return reply; } };
      },
    },
  };
  return { client, bodies };
}

/** Options for one test: its own spend and slots, a fixed clock, and its log lines kept. */
function setup(extra: AskOptions = {}) {
  const lines: string[] = [];
  const spend: Spend = { day: '', dollars: 0 };
  const slots: Slots = { free: 2, waiting: [] };
  const options: AskOptions = { platform: 'darwin', claudeOnPath: true, now: NOON, log: (line) => lines.push(line), spend, slots, ...extra };
  return { options, lines, spend };
}

async function noAnswer(promise: Promise<unknown>): Promise<NoAnswer> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof NoAnswer) return error;
    throw error;
  }
  throw new Error('it answered');
}

describe('the way a question goes', () => {
  test("the owner's Mac takes the sign-in even with the app's key set", () => {
    expect(modelWay({ env: MAC_DEV, platform: 'darwin', claudeOnPath: true })).toEqual({ way: 'sign-in', why: "the owner's Mac, not hosted" });
  });

  test('a hosted server takes the key, for each of the ways it says it is hosted', () => {
    expect(modelWay({ env: HOSTED, platform: 'darwin', claudeOnPath: true })).toEqual({ way: 'api-key', why: 'hosted: RAILWAY_ENVIRONMENT is set' });
    expect(modelWay({ env: { RAILWAY_PROJECT_ID: 'p', ANTHROPIC_API_KEY: 'k' }, platform: 'linux', claudeOnPath: true })).toEqual({ way: 'api-key', why: 'hosted: RAILWAY_PROJECT_ID is set' });
    expect(modelWay({ env: { NODE_ENV: 'production', ANTHROPIC_API_KEY: 'k' }, platform: 'darwin', claudeOnPath: true })).toEqual({ way: 'api-key', why: 'a production build: NODE_ENV=production' });
  });

  test('a server that is not a Mac never takes the sign-in', () => {
    expect(modelWay({ env: MAC_DEV, platform: 'linux', claudeOnPath: true })).toEqual({ way: 'api-key', why: 'not a Mac (linux)' });
  });

  test('the sign-in is refused on a hosted server or off a Mac even when ASK_MODEL_WAY names it', () => {
    expect(modelWay({ env: { ...HOSTED, ASK_MODEL_WAY: 'sign-in' }, platform: 'darwin', claudeOnPath: true })).toEqual({
      off: 'sign-in-refused', why: "the sign-in is for the owner's Mac only, and this server is hosted: RAILWAY_ENVIRONMENT is set",
    });
    expect(modelWay({ env: { ASK_MODEL_WAY: 'sign-in' }, platform: 'linux', claudeOnPath: true })).toMatchObject({ off: 'sign-in-refused' });
  });

  test('ASK_MODEL_WAY sends a Mac call through the key, or turns asking off', () => {
    expect(modelWay({ env: { ...MAC_DEV, ASK_MODEL_WAY: 'api-key' }, platform: 'darwin', claudeOnPath: true })).toEqual({ way: 'api-key', why: 'ASK_MODEL_WAY=api-key' });
    expect(modelWay({ env: { ...MAC_DEV, ASK_MODEL_WAY: 'off' }, platform: 'darwin', claudeOnPath: true })).toEqual({ off: 'turned-off', why: 'ASK_MODEL_WAY=off' });
    expect(modelWay({ env: { ASK_MODEL_WAY: 'api-key' }, platform: 'darwin', claudeOnPath: true })).toMatchObject({ off: 'not-set-up' });
    expect(modelWay({ env: { ASK_MODEL_WAY: 'codex' }, platform: 'darwin', claudeOnPath: true })).toMatchObject({ off: 'not-set-up' });
  });

  test("an app's tests never reach a real model unless ASK_MODEL_WAY says so", () => {
    expect(modelWay({ env: { ...MAC_DEV, NODE_ENV: 'test' }, platform: 'darwin', claudeOnPath: true })).toMatchObject({ off: 'turned-off' });
    expect(modelWay({ env: { ...MAC_DEV, NODE_ENV: 'test', ASK_MODEL_WAY: 'sign-in' }, platform: 'darwin', claudeOnPath: true })).toMatchObject({ way: 'sign-in' });
  });

  test("the owner's Mac without Claude Code never falls to the key by itself, and a host with no key has nothing set up", () => {
    expect(modelWay({ env: MAC_DEV, platform: 'darwin', claudeOnPath: false })).toEqual({
      off: 'not-set-up', why: "the owner's Mac, and claude is not on this server's PATH; add it, or set ASK_MODEL_WAY=api-key to use the key",
    });
    expect(modelWay({ env: { ...MAC_DEV, ASK_MODEL_WAY: 'api-key' }, platform: 'darwin', claudeOnPath: false })).toMatchObject({ way: 'api-key' });
    expect(modelWay({ env: { RAILWAY_ENVIRONMENT: 'production' }, platform: 'linux', claudeOnPath: false })).toEqual({
      off: 'not-set-up', why: 'hosted: RAILWAY_ENVIRONMENT is set, and ANTHROPIC_API_KEY is not set',
    });
  });

  test('no way throws NoAnswer with a line an app can show, and logs it', async () => {
    const { options, lines } = setup({ env: { RAILWAY_ENVIRONMENT: 'production' } });
    const error = await noAnswer(askModel(question, options));
    expect(error.reason).toBe('not-set-up');
    expect(error.message).toBe('Claude is not set up on this server: hosted: RAILWAY_ENVIRONMENT is set, and ANTHROPIC_API_KEY is not set.');
    expect(lines).toEqual([`[ask-model] rank the projects: no answer, not-set-up: ${error.message}`]);
  });
});

describe('the sign-in way', () => {
  test("starts Claude Code bare of the Mac's setup, without any variable that would bill instead, and logs the call", async () => {
    const { runner, calls } = recordingRunner();
    const { options, lines } = setup({ env: { ...MAC_DEV, ANTHROPIC_AUTH_TOKEN: 't', CLAUDE_CODE_OAUTH_TOKEN: 'o', HOME_THING: 'kept' }, runner });
    const answer = await askModel({ ...question, effort: 'high' }, options);
    expect(answer).toEqual({ text: 'Matter first.', way: 'sign-in', model: 'claude-opus-5-5', tokensIn: 1203, tokensOut: 40, dollars: 0.021 });
    expect(calls[0].cmd).toEqual([
      'claude', '-p', '--safe-mode', '--model', 'claude-opus-5-5', '--effort', 'high', '--tools=', '--strict-mcp-config',
      '--no-session-persistence', '--system-prompt', 'You rank projects.', '--output-format', 'json',
    ]);
    expect(calls[0].stdin).toBe('Which first?');
    for (const name of SIGN_IN_ENV) expect(calls[0].env[name]).toBeUndefined();
    expect(calls[0].env.HOME_THING).toBe('kept');
    expect(calls[0].env.CLAUDE_CODE_MAX_OUTPUT_TOKENS).toBe('1000');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^\[ask-model\] rank the projects: sign-in \(~\/\.claude\), claude-opus-5-5 \(the owner's Mac, not hosted\), 1203 in, 40 out, \d+\.\ds, would have cost \$0\.02, \$0\.02 of \$5\.00 today$/);
  });

  test("Claude Code starts without a setting of the owner's shell that sends it to a cloud provider", () => {
    const providers = [
      'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY',
      'CLAUDE_CODE_USE_ANTHROPIC_AWS', 'CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD', 'CLAUDE_CODE_USE_MANTLE',
    ];
    const env = signInEnv({ ...Object.fromEntries(providers.map((name) => [name, '1'])), HOME_THING: 'kept' }, 1000);
    expect(env).toEqual({ HOME_THING: 'kept', CLAUDE_CODE_MAX_OUTPUT_TOKENS: '1000' });
  });

  test('a schema goes to Claude Code and the structured answer comes back as json', async () => {
    const schema = { type: 'object', properties: { first: { type: 'string' } }, required: ['first'], additionalProperties: false };
    const { runner, calls } = recordingRunner({ code: 0, out: envelope({ structured_output: { first: 'matter' } }), err: '' });
    const { options } = setup({ env: MAC_DEV, runner });
    const answer = await askModel({ ...question, schema, model: 'fast' }, options);
    expect(calls[0].cmd.slice(-2)).toEqual(['--json-schema', JSON.stringify(schema)]);
    expect(calls[0].cmd).toContain('claude-haiku-5-5');
    expect(answer.json).toEqual({ first: 'matter' });
  });

  test("a failed run gives Claude Code's own reason and never falls back to the key", async () => {
    const { runner } = recordingRunner({ code: 1, out: envelope({ subtype: 'error_during_execution', is_error: true, result: 'Claude usage limit reached' }), err: '' });
    const { client, bodies } = recordingClient();
    const { options, spend } = setup({ env: MAC_DEV, runner, client });
    const error = await noAnswer(askModel(question, options));
    expect(error.reason).toBe('failed');
    expect(error.message).toBe('Claude gave no answer through the sign-in: Claude usage limit reached (error_during_execution, exit 1).');
    expect(bodies).toEqual([]);
    // Claude Code said what the run cost, so that is what counts against the day.
    expect(spend.dollars).toBeCloseTo(0.021, 10);
  });

  test('a signed-out Claude Code, whose answer says it cost nothing, never uses up the day', async () => {
    const { runner, calls } = recordingRunner({ code: 1, out: envelope({ is_error: true, result: 'Not logged in · Please run /login', total_cost_usd: 0, modelUsage: {} }), err: '' });
    const { options, spend } = setup({ env: MAC_DEV, runner, dailyDollars: 1 });
    // Each could cost more than half the day's dollar.
    const long = { ...question, maxTokens: 25_000 };
    for (let asked = 1; asked <= 3; asked++) {
      const error = await noAnswer(askModel(long, options));
      expect(error.message).toBe('Claude gave no answer through the sign-in: Not logged in · Please run /login (success, exit 1).');
      expect(spend.dollars).toBe(0);
      expect(calls).toHaveLength(asked);
    }
  });

  test('an empty answer counts what it cost, and a run that says no cost keeps the most it could', async () => {
    const counted = async (result: RunResult) => {
      const { options, spend } = setup({ env: MAC_DEV, runner: recordingRunner(result).runner });
      await noAnswer(askModel(question, options));
      return spend.dollars;
    };
    expect(await counted({ code: 0, out: envelope({ result: '' }), err: '' })).toBeCloseTo(0.021, 10);
    const most = await counted({ code: 1, out: 'Segmentation fault', err: '' });
    expect(most).toBeGreaterThan(0.021);
    expect(await counted({ code: 1, out: envelope({ is_error: true, total_cost_usd: undefined }), err: '' })).toBe(most);
    expect(await counted({ code: -1, out: envelope({ total_cost_usd: 0 }), err: '', timedOut: true })).toBe(most);
  });

  test('Claude Code that does not start is a NoAnswer with its line, and holds nothing against the day', async () => {
    const runner: Runner = async () => { throw new NotStarted('Executable not found in $PATH: "claude"'); };
    const { options, spend, lines } = setup({ env: { ...MAC_DEV, ASK_MODEL_WAY: 'sign-in' }, runner });
    const error = await noAnswer(askModel(question, options));
    expect(error.reason).toBe('failed');
    expect(error.message).toBe('Claude gave no answer through the sign-in: Claude Code did not start: Executable not found in $PATH: "claude".');
    expect(lines).toEqual([`[ask-model] rank the projects: no answer, failed: ${error.message}`]);
    expect(spend.dollars).toBe(0);
  });

  test('Claude Code that stops part way may have been billed, so it keeps the most it could cost', async () => {
    const runner: Runner = async () => { throw new Error('Broken pipe'); };
    const { options, spend } = setup({ env: { ...MAC_DEV, ASK_MODEL_WAY: 'sign-in' }, runner });
    const error = await noAnswer(askModel(question, options));
    expect(error.message).toBe('Claude gave no answer through the sign-in: Claude Code stopped: Broken pipe.');
    expect(spend.dollars).toBeGreaterThan(0);
  });

  test('the real runner says Claude Code did not start when it is not there', async () => {
    const missing = spawnRunner(['/nonexistent/claude-for-this-test'], '', {}, 5000);
    await expect(missing).rejects.toBeInstanceOf(NotStarted);
  });

  describe('Claude Code that does not stop when asked', () => {
    // The test moves the clock, once the shell has written that it is up, so the signal never comes before its trap is set.
    beforeEach(() => void jest.useFakeTimers());
    afterEach(() => void jest.useRealTimers());

    /** A shell command that writes its own id and that of what it started to `pids`, and waits. */
    const stuck = (script: string) => {
      const pids = join(mkdtempSync(join(tmpdir(), 'ask-model-')), 'pids');
      return { command: ['sh', '-c', `${script} & echo $$ $! > "$0.part"; mv "$0.part" "$0"; wait`, pids], pids };
    };
    // The shell ignores the stop signal, and so does the sleep it starts, which holds the output open as it does.
    const ignoresStop = 'trap "" TERM; sleep 60';
    const env = { PATH: process.env.PATH };
    // Bun.sleep waits on the clock the test holds, so this lets the process's own events run between looks instead.
    const until = async (done: () => boolean) => {
      while (!done()) {
        Bun.sleepSync(5);
        await new Promise((resolve) => setImmediate(resolve));
      }
    };
    const running = (pid: number) => {
      try {
        return process.kill(pid, 0);
      } catch {
        return false;
      }
    };
    /** Waits until the shell and what it started have both ended. */
    const allEnded = async (pids: string) => {
      for (const pid of readFileSync(pids, 'utf8').trim().split(' ')) await until(() => !running(Number(pid)));
    };

    test('is ended by force with what it started, and the next question runs', async () => {
      const { command, pids } = stuck(ignoresStop);
      const runner: Runner = (_cmd, ...rest) => spawnRunner(command, ...rest);
      const slots: Slots = { free: 1, waiting: [] };
      const { options, spend } = setup({ env: { ...MAC_DEV, ...env }, runner, slots });
      const first = noAnswer(askModel({ ...question, timeoutMs: 60_000 }, options));
      const next = askModel(question, { ...options, runner: recordingRunner().runner });
      await until(() => existsSync(pids));
      jest.advanceTimersByTime(60_000);
      jest.advanceTimersByTime(5_000);
      expect((await first).message).toBe('Claude gave no answer through the sign-in: stopped after 60s with no answer.');
      expect((await next).text).toBe('Matter first.');
      expect(slots).toEqual({ free: 1, waiting: [] });
      // It may have been billed, so it keeps the most it could cost, beside the next one's real cost.
      expect(spend.dollars).toBeGreaterThan(0.021);
      await allEnded(pids);
    });

    test('ends at its limit with a question it never read, too long to hand over at once', async () => {
      const { command, pids } = stuck(ignoresStop);
      const run = spawnRunner(command, 'x'.repeat(4_000_000), env, 60_000);
      await until(() => existsSync(pids));
      jest.advanceTimersByTime(60_000);
      jest.advanceTimersByTime(5_000);
      expect((await run).timedOut).toBe(true);
      await allEnded(pids);
    });

    test('and what it started that outlives its own end is ended by force after it', async () => {
      // The shell ends at the signal; its child ignores it and has let go of the output, so the answer does not wait on it.
      const { command, pids } = stuck('(trap "" TERM; exec sleep 60 >/dev/null 2>&1 </dev/null)');
      const run = spawnRunner(command, '', env, 60_000);
      await until(() => existsSync(pids));
      const child = Number(readFileSync(pids, 'utf8').split(' ')[1]);
      // The child's trap is set by the time it has become the sleep.
      await until(() => Bun.spawnSync(['ps', '-o', 'command=', '-p', String(child)]).stdout.toString().startsWith('sleep'));
      jest.advanceTimersByTime(60_000);
      expect((await run).timedOut).toBe(true);
      expect(running(child)).toBe(true);
      jest.advanceTimersByTime(5_000);
      await allEnded(pids);
    });
  });

  /** A process asking through a stand-in for Claude Code, ended by `end` once that is up; how it ended, and that the stand-in did too. */
  async function askingProcess(end: string, handler = '') {
    const pids = join(mkdtempSync(join(tmpdir(), 'ask-model-')), 'pids');
    const script = `
      const { spawnRunner } = await import(${JSON.stringify(join(import.meta.dir, '../server/ask-model/sign-in.ts'))});
      const { existsSync } = await import('node:fs');
      ${handler}
      void spawnRunner(['sh', '-c', 'echo $$ > "$0.part"; mv "$0.part" "$0"; exec sleep 60', ${JSON.stringify(pids)}], '', process.env, 60_000);
      while (!existsSync(${JSON.stringify(pids)})) await Bun.sleep(5);
      ${end}`;
    const asking = Bun.spawn(['bun', '-e', script], { stdout: 'ignore' });
    await asking.exited;
    const pid = Number(readFileSync(pids, 'utf8'));
    for (;;) {
      try {
        process.kill(pid, 0);
      } catch {
        return { code: asking.exitCode, signal: asking.signalCode };
      }
      await Bun.sleep(5);
    }
  }

  test('a server that exits stops the Claude Code it is waiting on', async () => {
    expect(await askingProcess('process.exit(0);')).toEqual({ code: 0, signal: null });
  });

  test('so does a script ended by Ctrl-C, a stop or a closed terminal, which still ends by that signal', async () => {
    const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
    const ended = await Promise.all(signals.map((signal) => askingProcess(`process.kill(process.pid, '${signal}');`)));
    expect(ended.map((each) => each.signal)).toEqual([...signals]);
  });

  test("a signal the app handles stays the app's, and its own exit stops Claude Code", async () => {
    const ended = await Promise.all(['on', 'once'].map((listen) => askingProcess("process.kill(process.pid, 'SIGTERM');", `process.${listen}('SIGTERM', () => setTimeout(() => process.exit(3), 1));`)));
    expect(ended).toEqual([{ code: 3, signal: null }, { code: 3, signal: null }]);
  });

  test('runs two at once in a server and queues the rest', async () => {
    // Each run is held until the test lets it go, so the order is the test's, never a guess at time.
    const held: (() => void)[] = [];
    let heldChanged = () => {};
    const { runner } = recordingRunner(async () => {
      const run = Promise.withResolvers<void>();
      held.push(run.resolve);
      heldChanged();
      await run.promise;
      return { code: 0, out: envelope(), err: '' };
    });
    const untilHeld = (count: number) => new Promise<void>((resolve) => {
      heldChanged = () => held.length >= count && resolve();
      heldChanged();
    });
    const { options } = setup({ env: MAC_DEV, runner, dailyDollars: 100 });
    const slots = options.slots as Slots;
    const asked = Array.from({ length: 3 }, () => askModel(question, options));
    await untilHeld(2);
    expect(slots.waiting).toHaveLength(1);
    held[0]();
    await untilHeld(3);
    expect(slots.waiting).toHaveLength(0);
    held[1]();
    held[2]();
    await Promise.all(asked);
    expect(slots.free).toBe(2);
  });
});

describe('the key way', () => {
  test('sends the question with effort and the model from the table, and logs the cost', async () => {
    const { client, bodies } = recordingClient(message({ model: 'claude-haiku-5-5' }));
    const { options, lines } = setup({ env: HOSTED, client, platform: 'linux' });
    const answer = await askModel({ ...question, model: 'fast', effort: 'low' }, options);
    expect(bodies).toEqual([{
      model: 'claude-haiku-5-5', max_tokens: 1000, system: 'You rank projects.',
      messages: [{ role: 'user', content: 'Which first?' }], output_config: { effort: 'low' },
    }]);
    expect(answer).toEqual({ text: 'Matter first.', way: 'api-key', model: 'claude-haiku-5-5', tokensIn: 1000, tokensOut: 50, dollars: dollarsFor('claude-haiku-5-5', 1000, 50) });
    expect(lines[0]).toMatch(/^\[ask-model\] rank the projects: api key, claude-haiku-5-5 \(hosted: RAILWAY_ENVIRONMENT is set\), 1000 in, 50 out, \d+\.\ds, \$0\.0001, \$0\.0001 of \$5\.00 today$/);
  });

  test('a schema becomes the structured output format and its answer comes back as json', async () => {
    const schema = { type: 'object', properties: { first: { type: 'string' } }, required: ['first'], additionalProperties: false };
    const { client, bodies } = recordingClient(message({ content: [{ type: 'text', text: '{"first":"matter"}' }] }));
    const { options } = setup({ env: HOSTED, client });
    const answer = await askModel({ ...question, schema }, options);
    expect(bodies[0].output_config).toEqual({ effort: 'medium', format: { type: 'json_schema', schema } });
    expect(answer.json).toEqual({ first: 'matter' });
  });

  test('only an answer that ended by itself is returned, and one that stopped early says so and counts its tokens', async () => {
    for (const stop_reason of ['end_turn', 'stop_sequence']) {
      const { options } = setup({ env: HOSTED, client: recordingClient(message({ stop_reason })).client });
      expect((await askModel(question, options)).text).toBe('Matter first.');
    }
    // The endings the SDK names today, one it may add, and none given.
    for (const stop_reason of ['model_context_window_exceeded', 'pause_turn', 'tool_use', 'an_ending_added_later', null]) {
      const { options, spend } = setup({ env: HOSTED, client: recordingClient(message({ stop_reason })).client });
      const error = await noAnswer(askModel(question, options));
      expect(error.reason).toBe('failed');
      expect(error.message).toBe(`Claude gave no answer through the key: the answer stopped before it ended (${stop_reason ?? 'no reason given'}).`);
      expect(spend.dollars).toBeCloseTo(dollarsFor('claude-opus-5-5', 1000, 50), 10);
    }
  });

  test("a refusal, a cut-off answer and the API's error each say why, and the billed tokens still count", async () => {
    for (const [reply, why] of [
      [message({ stop_reason: 'refusal', content: [] }), 'Claude declined to answer (refusal)'],
      [message({ stop_reason: 'max_tokens' }), 'the answer reached the longest answer allowed before it ended (max_tokens)'],
      [new Error('529 overloaded'), '529 overloaded'],
    ] as const) {
      const { client } = recordingClient(reply);
      const { options, spend } = setup({ env: HOSTED, client });
      const error = await noAnswer(askModel(question, options));
      expect(error.message).toBe(`Claude gave no answer through the key: ${why}.`);
      expect(spend.dollars).toBeGreaterThan(0);
    }
  });
});

test('a refused key costs nothing, and any other failure of the API keeps the most it could cost', async () => {
  const counted = async (status: number | undefined) => {
    const { client } = recordingClient(Object.assign(new Error(`${status} from the API`), { status }));
    const { options, spend } = setup({ env: HOSTED, client });
    const error = await noAnswer(askModel(question, options));
    expect(error.message).toBe(`Claude gave no answer through the key: ${status} from the API.`);
    return spend.dollars;
  };
  expect(await counted(401)).toBe(0);
  for (const status of [undefined, 403, 429, 500, 529]) expect(await counted(status)).toBeGreaterThan(0);
});

describe('the time limit on the key way', () => {
  beforeEach(() => void jest.useFakeTimers());
  afterEach(() => void jest.useRealTimers());

  /** A client whose answer never comes, which says when it was asked and what it was handed to stop by. */
  function silentClient(endsWhenStopped: boolean) {
    const asked = Promise.withResolvers<AbortSignal>();
    const client: ApiClient = {
      messages: {
        stream: (_body, { signal }) => {
          asked.resolve(signal);
          return { finalMessage: () => new Promise((_resolve, reject) => endsWhenStopped && signal.addEventListener('abort', () => reject(new Error('Request was aborted.')))) };
        },
      },
    };
    return { client, asked: asked.promise };
  }

  for (const endsWhenStopped of [true, false]) {
    test(`a question stops at its limit, ${endsWhenStopped ? 'and its request with it' : "even when the API's client goes on waiting"}`, async () => {
      const { client, asked } = silentClient(endsWhenStopped);
      const { options, spend, lines } = setup({ env: HOSTED, client });
      const failed = noAnswer(askModel({ ...question, timeoutMs: 30_000 }, options));
      const signal = await asked;
      const held = spend.dollars;
      jest.advanceTimersByTime(29_999);
      expect(signal.aborted).toBe(false);
      jest.advanceTimersByTime(1);
      expect(signal.aborted).toBe(true);
      const error = await failed;
      expect(error.reason).toBe('failed');
      expect(error.message).toBe('Claude gave no answer through the key: stopped after 30s with no answer.');
      expect(lines).toEqual([`[ask-model] rank the projects: no answer, failed: ${error.message}`]);
      // Anthropic may bill a call that was stopped, so it keeps the most it could cost.
      expect(held).toBeGreaterThan(0);
      expect(spend.dollars).toBe(held);
    });
  }

  test('an answer before the limit leaves nothing to stop', async () => {
    const { client } = recordingClient();
    const { options } = setup({ env: HOSTED, client });
    expect((await askModel({ ...question, timeoutMs: 30_000 }, options)).text).toBe('Matter first.');
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe('the daily limit', () => {
  test('stops a call that could pass it, on the key, saying how long until it comes back', async () => {
    const { client, bodies } = recordingClient();
    const { options, spend, lines } = setup({ env: HOSTED, client });
    Object.assign(spend, { day: '2026-11-29', dollars: DAILY_DOLLARS - 0.001 });
    const error = await noAnswer(askModel(question, options));
    expect(error.reason).toBe('over-limit');
    expect(error.message).toBe("Claude has used today's $5.00 for this app and comes back in about 12 hours.");
    expect(bodies).toEqual([]);
    expect(lines[0]).toContain('no answer, over-limit');
  });

  test('stops the sign-in too, so a loop on the Mac cannot eat the plan', async () => {
    const { runner, calls } = recordingRunner();
    const { options, spend } = setup({ env: MAC_DEV, runner, dailyDollars: 1 });
    Object.assign(spend, { day: '2026-11-29', dollars: 0.999 });
    expect((await noAnswer(askModel(question, options))).reason).toBe('over-limit');
    expect(calls).toEqual([]);
  });

  // Every comparison with NaN is false, so a limit worked out from a missing setting once meant no limit at all.
  for (const dailyDollars of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
    test(`a dailyDollars of ${dailyDollars} is a bad setting, never no limit`, async () => {
      const { client, bodies } = recordingClient();
      const { options, spend, lines } = setup({ env: HOSTED, client, dailyDollars });
      Object.assign(spend, { day: '2026-11-29', dollars: 900 });
      const error = await noAnswer(askModel(question, options));
      expect(error.reason).toBe('not-set-up');
      expect(error.message).toBe(`Claude is not set up on this server: dailyDollars is ${dailyDollars}, not a number of dollars.`);
      expect(bodies).toEqual([]);
      expect(lines[0]).toContain('no answer, not-set-up');
    });
  }

  for (const maxTokens of [Number.NaN, -5000, 0, 1.5]) {
    test(`a maxTokens of ${maxTokens} is refused before anything is held against the day`, async () => {
      const { client, bodies } = recordingClient();
      const { options, spend } = setup({ env: HOSTED, client, dailyDollars: 1 });
      Object.assign(spend, { day: '2026-11-29', dollars: 0.5 });
      const error = await noAnswer(askModel({ ...question, maxTokens }, options));
      expect(error.reason).toBe('failed');
      expect(error.message).toBe(`Claude is not asked: maxTokens is ${maxTokens}, not a whole number of tokens above zero.`);
      expect(bodies).toEqual([]);
      // One bad question once turned the day's total into NaN, and every later one ran past the limit.
      expect(spend).toEqual({ day: '2026-11-29', dollars: 0.5 });
      // So the next question is asked, and one past the limit is still stopped.
      await askModel(question, options);
      expect(bodies).toHaveLength(1);
      spend.dollars = 1;
      expect((await noAnswer(askModel(question, options))).reason).toBe('over-limit');
      expect(bodies).toHaveLength(1);
    });
  }

  test('a dailyDollars of 0 is a limit, and stops every question', async () => {
    const { client, bodies } = recordingClient();
    const { options } = setup({ env: HOSTED, client, dailyDollars: 0 });
    expect((await noAnswer(askModel(question, options))).reason).toBe('over-limit');
    expect(bodies).toEqual([]);
  });

  test("counts each call's real cost once it ends, and starts again on a new day", async () => {
    const { client } = recordingClient(message({ usage: { input_tokens: 1_000_000, output_tokens: 0 } }));
    let now = new Date('2026-11-29T23:59:00Z');
    const { options, spend } = setup({ env: HOSTED, client, now: () => now, dailyDollars: 10 });
    await askModel(question, options);
    expect(spend).toEqual({ day: '2026-11-29', dollars: 4 });
    now = new Date('2026-11-30T00:01:00Z');
    await askModel(question, options);
    expect(spend).toEqual({ day: '2026-11-30', dollars: 4 });
  });

  test('calls at once cannot pass it together', async () => {
    const { client, bodies } = recordingClient();
    // The most one call could cost: a token for each byte of its question, and its longest answer, on Opus.
    const one = dollarsFor(MODELS.best.id, Buffer.byteLength('You rank projects.Which first?'), 1000);
    const { options } = setup({ env: HOSTED, client, dailyDollars: one * 2.5 });
    const settled = await Promise.allSettled([askModel(question, options), askModel(question, options), askModel(question, options)]);
    expect(bodies).toHaveLength(2);
    expect(settled.filter((each) => each.status === 'rejected')).toHaveLength(1);
  });

  test("holds a token for every byte of the question, so text in any language never counts short", async () => {
    const release = Promise.withResolvers<void>();
    const asked = Promise.withResolvers<void>();
    const client: ApiClient = { messages: { stream: () => ({ finalMessage: async () => { asked.resolve(); await release.promise; return message(); } }) } };
    const { options, spend } = setup({ env: HOSTED, client, dailyDollars: 100 });
    const user = '日本語の質問'.repeat(100);
    const call = askModel({ ...question, user }, options);
    await asked.promise;
    expect(spend.dollars).toBeCloseTo(dollarsFor(MODELS.best.id, Buffer.byteLength(question.system) + Buffer.byteLength(user), 1000));
    release.resolve();
    await call;
  });

  test('a question that alone could cost more than the day allows says so, rather than that it comes back tomorrow', async () => {
    const { client, bodies } = recordingClient();
    const { options, spend } = setup({ env: HOSTED, client, dailyDollars: 0.01 });
    const error = await noAnswer(askModel(question, options));
    expect(error.reason).toBe('over-limit');
    expect(error.message).toBe('Claude is not asked: this question could cost up to $0.02, more than the $0.01 a day this app allows.');
    expect(bodies).toEqual([]);
    expect(spend.dollars).toBe(0);
  });

  test('ASK_MODEL_DAILY_DOLLARS sets it, and a setting that is not a number is said plainly', async () => {
    const { client } = recordingClient();
    const { options, spend } = setup({ env: { ...HOSTED, ASK_MODEL_DAILY_DOLLARS: '0.01' }, client });
    expect((await noAnswer(askModel(question, options))).reason).toBe('over-limit');
    expect(spend.dollars).toBe(0);
    const bad = setup({ env: { ...HOSTED, ASK_MODEL_DAILY_DOLLARS: 'five' }, client });
    expect((await noAnswer(askModel(question, bad.options))).message).toBe("Claude is not set up on this server: ASK_MODEL_DAILY_DOLLARS is 'five', not a number of dollars.");
  });
});

describe('the model table', () => {
  test('names each model once and prices it', () => {
    expect(Object.fromEntries(Object.entries(MODELS).map(([name, model]) => [name, model.id]))).toEqual({
      best: 'claude-opus-5-5', balanced: 'claude-sonnet-5-5', fast: 'claude-haiku-5-5',
    });
    expect(dollarsFor('claude-opus-5-5', 1_000_000, 1_000_000)).toBe(24);
  });

  test('writes a tiny cost as under a hundredth of a cent rather than $0.0000', () => {
    expect([money(0.000028), money(0.000125), money(0.021), money(0), money(5)]).toEqual(['under $0.0001', '$0.0001', '$0.02', '$0.00', '$5.00']);
  });

  test("prices Haiku's long prompts at their own rate, and a model the table lacks at its highest", () => {
    expect(dollarsFor('claude-haiku-5-5', 100_000, 0)).toBeCloseTo(0.01);
    expect(dollarsFor('claude-haiku-5-5', 200_000, 0)).toBeCloseTo(0.1);
    expect(dollarsFor('claude-some-other', 1_000_000, 1_000_000)).toBe(24);
  });
});
