// One question to Claude from an app's server (app-kit/server/ask-model): instructions, the question, an optional
// shape for the answer, effort and the longest answer allowed. Which way it goes is decided on every call from where the
// server runs: on the owner's Mac, through their own signed-in Claude Code, so their Claude plan answers it; hosted,
// through the app's API key. Anthropic's terms keep a plan's sign-in to the owner's own ordinary use and forbid routing
// other people's requests through it (https://code.claude.com/docs/en/legal-and-compliance), so the sign-in way is
// refused on any server that is hosted or not a Mac. Both ways stop at a daily dollar limit per app, and each call
// writes one line saying which way it went and why. Model names come from models.ts, the one table.

import { homedir } from 'node:os';
import { RAILWAY_NAMES } from '../../authentication/server-sign-in/hosted';
import { apiAnswerOf, inputTokens, sdkClient, type ApiClient, type ApiRequest } from './api-key';
import { MODELS, dollarsFor, type ModelName } from './models';
import { NotStarted, signInAnswerOf, signInCommand, signInEnv, spawnRunner, stoppedAfter, type Runner, type SignInRequest } from './sign-in';

export { MODELS, dollarsFor, type Model, type ModelName } from './models';
export { NotStarted, SIGN_IN_ENV, signInCommand, signInEnv, type Runner, type RunResult } from './sign-in';
export type { ApiClient, ApiMessage, ApiRequest } from './api-key';

export type Question = {
  /** What the call is for, in the log line: "draft a rule", "rank the projects". */
  label: string;
  /** The instructions, the whole system prompt. */
  system: string;
  /** The question. */
  user: string;
  /** A JSON Schema the answer must match; the answer's `json` is then its value. */
  schema?: Record<string, unknown>;
  /** `best` unless given. */
  model?: ModelName;
  /** `medium` unless given. */
  effort?: 'low' | 'medium' | 'high';
  /** The longest answer allowed, in tokens. */
  maxTokens: number;
  /** How long a call may take before it is stopped, every try and the whole answer included, five minutes unless given. */
  timeoutMs?: number;
};

export type Way = 'sign-in' | 'api-key';

export type Answer = {
  text: string;
  /** The answer's value, when the question gave a schema. */
  json?: unknown;
  way: Way;
  model: string;
  tokensIn: number;
  tokensOut: number;
  /** What the call cost on the key, or on the sign-in what it would have cost. */
  dollars: number;
};

export type NoAnswerReason = 'turned-off' | 'not-set-up' | 'sign-in-refused' | 'over-limit' | 'failed';

/** Why a question got no answer. Its message is written for the app to show as it is. */
export class NoAnswer extends Error {
  constructor(readonly reason: NoAnswerReason, message: string) {
    super(message);
    this.name = 'NoAnswer';
  }
}

/** The dollars spent today (a UTC date, as Anthropic's cost report counts days), held in the server's memory. */
export type Spend = { day: string; dollars: number };
/** How many sign-in calls this server may still start before the next waits. */
export type Slots = { free: number; waiting: (() => void)[] };

/** Sign-in calls one server runs at once; the rest wait, so a burst never starts a crowd of Claude Code processes. */
export const SIGN_IN_AT_ONCE = 2;
export const DAILY_DOLLARS = 5;
const TIME_LIMIT_MS = 5 * 60 * 1000;
/** Claude Code's own instructions on top of the app's, counted in the most a sign-in call could cost. */
const SIGN_IN_OVERHEAD_TOKENS = 5_000;

const spentHere: Spend = { day: '', dollars: 0 };
const slotsHere: Slots = { free: SIGN_IN_AT_ONCE, waiting: [] };

export type AskOptions = {
  /** `process.env` unless given. */
  env?: Record<string, string | undefined>;
  /** Where the call's line goes, `console.log` unless given. */
  log?: (line: string) => void;
  /** The operating system, `process.platform` unless given. */
  platform?: string;
  /** Whether `claude` is on the PATH, looked up unless given. */
  claudeOnPath?: boolean;
  /** Runs Claude Code on the sign-in way; a test passes its own. */
  runner?: Runner;
  /** The API's client on the key way; a test passes its own. */
  client?: ApiClient;
  /** The day's limit in dollars, else ASK_MODEL_DAILY_DOLLARS, else 5. */
  dailyDollars?: number;
  now?: () => Date;
  /** The day's spend and the sign-in slots, this server's own unless given. */
  spend?: Spend;
  slots?: Slots;
};

export type WayChoice = { way: Way; why: string } | { off: Exclude<NoAnswerReason, 'over-limit' | 'failed'>; why: string };

/** Why the environment says the server is hosted, or null when it runs on the dev Mac. */
function hostedBecause(env: Record<string, string | undefined>): string | null {
  const railway = RAILWAY_NAMES.find((name) => env[name]?.trim());
  if (railway) return `hosted: ${railway} is set`;
  return env.NODE_ENV === 'production' ? 'a production build: NODE_ENV=production' : null;
}

/**
 * Which way a question goes from here, and why: ASK_MODEL_WAY (`sign-in`, `api-key` or `off`) when it is set; else off
 * under tests (`bun test` sets NODE_ENV=test), so an app's test never reaches a real model; else the sign-in on a Mac
 * that is not hosted with `claude` on its PATH; else the key when ANTHROPIC_API_KEY is set. The sign-in is refused on a
 * hosted server or one that is not a Mac, even when ASK_MODEL_WAY names it.
 */
export function modelWay({ env = process.env, platform = process.platform, claudeOnPath }: Pick<AskOptions, 'env' | 'platform' | 'claudeOnPath'> = {}): WayChoice {
  const asked = env.ASK_MODEL_WAY?.trim();
  if (asked && !['sign-in', 'api-key', 'off'].includes(asked)) {
    return { off: 'not-set-up', why: `ASK_MODEL_WAY is '${asked}'; it is sign-in, api-key or off` };
  }
  if (asked === 'off') return { off: 'turned-off', why: 'ASK_MODEL_WAY=off' };
  if (!asked && env.NODE_ENV === 'test') return { off: 'turned-off', why: 'under tests (NODE_ENV=test); set ASK_MODEL_WAY to ask a real model' };
  const hosted = hostedBecause(env);
  const notMac = platform === 'darwin' ? null : `not a Mac (${platform})`;
  const signInBlocked = hosted ?? notMac;
  if (asked === 'sign-in') {
    if (signInBlocked) return { off: 'sign-in-refused', why: `the sign-in is for the owner's Mac only, and this server is ${signInBlocked}` };
    return { way: 'sign-in', why: 'ASK_MODEL_WAY=sign-in' };
  }
  const hasKey = Boolean(env.ANTHROPIC_API_KEY?.trim());
  if (asked === 'api-key') {
    return hasKey ? { way: 'api-key', why: 'ASK_MODEL_WAY=api-key' } : { off: 'not-set-up', why: 'ASK_MODEL_WAY=api-key, and ANTHROPIC_API_KEY is not set' };
  }
  if (!signInBlocked) {
    // The owner's Mac never falls to the key by itself: a development key sits in every app's local settings, and a
    // server started without claude on its PATH would bill it on every call. ASK_MODEL_WAY=api-key asks for it.
    const onPath = claudeOnPath ?? Bun.which('claude', { PATH: env.PATH ?? '' }) !== null;
    if (onPath) return { way: 'sign-in', why: "the owner's Mac, not hosted" };
    return { off: 'not-set-up', why: "the owner's Mac, and claude is not on this server's PATH; add it, or set ASK_MODEL_WAY=api-key to use the key" };
  }
  return hasKey ? { way: 'api-key', why: signInBlocked } : { off: 'not-set-up', why: `${signInBlocked}, and ANTHROPIC_API_KEY is not set` };
}

/** Dollars as the log line and messages write them: cents, four places under a cent, and under $0.0001 said so. */
export function money(dollars: number): string {
  if (dollars > 0 && dollars < 0.0001) return 'under $0.0001';
  return `$${dollars > 0 && dollars < 0.01 ? dollars.toFixed(4) : dollars.toFixed(2)}`;
}

/** How long until the next UTC day, in the words an over-limit message uses, never a clock time. */
function untilTomorrow(now: Date): string {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  const hours = Math.ceil((next - now.getTime()) / 3_600_000);
  return hours <= 1 ? 'within the hour' : `in about ${hours} hours`;
}

function dailyLimit(options: AskOptions, env: Record<string, string | undefined>): number | { why: string } {
  // Every comparison with NaN is false, so a limit that is not a number would limit nothing.
  const usable = (dollars: number) => Number.isFinite(dollars) && dollars >= 0;
  if (options.dailyDollars !== undefined) return usable(options.dailyDollars) ? options.dailyDollars : { why: `dailyDollars is ${options.dailyDollars}, not a number of dollars` };
  const setting = env.ASK_MODEL_DAILY_DOLLARS?.trim();
  if (!setting) return DAILY_DOLLARS;
  const dollars = Number(setting);
  return usable(dollars) ? dollars : { why: `ASK_MODEL_DAILY_DOLLARS is '${setting}', not a number of dollars` };
}

/** Where the sign-in's account lives, for the log line, with the home folder written as ~. */
function claudeFolder(env: Record<string, string | undefined>): string {
  const folder = env.CLAUDE_CONFIG_DIR?.trim();
  if (!folder) return '~/.claude';
  const home = homedir();
  return folder.startsWith(`${home}/`) ? `~${folder.slice(home.length)}` : folder;
}

async function inSlot<T>(slots: Slots, work: () => Promise<T>): Promise<T> {
  if (slots.free > 0) slots.free--;
  else await new Promise<void>((resolve) => slots.waiting.push(resolve));
  try {
    return await work();
  } finally {
    const next = slots.waiting.shift();
    if (next) next();
    else slots.free++;
  }
}

/**
 * Asks Claude one question and gives back its answer, or throws NoAnswer with a message the app can show. Writes one
 * line per call: the way, the model and why, the tokens, the time, the dollars and the day's total, never the question.
 */
export async function askModel(question: Question, options: AskOptions = {}): Promise<Answer> {
  const env = options.env ?? process.env;
  const log = options.log ?? console.log;
  const now = options.now ?? (() => new Date());
  const spend = options.spend ?? spentHere;
  const refuse = (reason: NoAnswerReason, message: string): never => {
    log(`[ask-model] ${question.label}: no answer, ${reason}: ${message}`);
    throw new NoAnswer(reason, message);
  };

  const choice = modelWay(options);
  if ('off' in choice) {
    const message = choice.off === 'not-set-up' ? `Claude is not set up on this server: ${choice.why}.` : choice.off === 'sign-in-refused' ? `Claude is off: ${choice.why}.` : `Claude is turned off here: ${choice.why}.`;
    return refuse(choice.off, message);
  }
  const limit = dailyLimit(options, env);
  if (typeof limit !== 'number') return refuse('not-set-up', `Claude is not set up on this server: ${limit.why}.`);

  // The most a call could cost is worked out from it, so a bad one would undo the day's limit for every call after it.
  if (!Number.isInteger(question.maxTokens) || question.maxTokens <= 0) {
    return refuse('failed', `Claude is not asked: maxTokens is ${question.maxTokens}, not a whole number of tokens above zero.`);
  }

  const model = MODELS[question.model ?? 'best'];
  const effort = question.effort ?? 'medium';
  const timeoutMs = question.timeoutMs ?? TIME_LIMIT_MS;
  // Claude's tokens are made from the text's UTF-8 bytes and each holds at least one, so the bytes are an upper bound
  // on the question's tokens in any language, and the most a call could cost is never short.
  const askedBytes = Buffer.byteLength(question.system) + Buffer.byteLength(question.user) + (question.schema ? Buffer.byteLength(JSON.stringify(question.schema)) : 0);
  const mostIn = askedBytes + (choice.way === 'sign-in' ? SIGN_IN_OVERHEAD_TOKENS : 0);
  const most = dollarsFor(model.id, mostIn, question.maxTokens);
  if (most > limit) {
    return refuse('over-limit', `Claude is not asked: this question could cost up to ${money(most)}, more than the ${money(limit)} a day this app allows.`);
  }

  // The key way's client is built before anything is held against the day, since a call that never leaves the server
  // cannot be billed.
  let client: ApiClient | undefined;
  if (choice.way === 'api-key') {
    const built = options.client ?? (await sdkClient(env.ANTHROPIC_API_KEY?.trim() ?? '', timeoutMs));
    if ('why' in built) return refuse('not-set-up', `Claude is not set up on this server: ${built.why}.`);
    client = built;
  }

  const day = now().toISOString().slice(0, 10);
  if (spend.day !== day) Object.assign(spend, { day, dollars: 0 });
  if (spend.dollars + most > limit) {
    return refuse('over-limit', `Claude has used today's ${money(limit)} for this app and comes back ${untilTomorrow(now())}.`);
  }
  // The most it could cost is held until the call ends, so calls at once cannot pass the limit together; a call that
  // fails keeps it unless its cost is known, since Anthropic may bill a call that never answered.
  spend.dollars += most;
  const settle = (dollars: number) => {
    if (spend.day === day) spend.dollars += dollars - most;
  };
  const started = performance.now();
  const seconds = () => `${((performance.now() - started) / 1000).toFixed(1)}s`;

  let text: string;
  let answer: Omit<Answer, 'text' | 'json'>;
  // The key way built its client above; the sign-in way has none.
  if (!client) {
    const request: SignInRequest = { model: model.id, effort, system: question.system, user: question.user, maxTokens: question.maxTokens, schema: question.schema };
    const runner = options.runner ?? spawnRunner;
    let run;
    try {
      run = await inSlot(options.slots ?? slotsHere, () => runner(signInCommand(request), question.user, signInEnv(env, question.maxTokens), timeoutMs));
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      // Claude Code that never started sent nothing, so it holds nothing; one that stopped part way may have been billed,
      // so it keeps the most it could cost, as any failed call does.
      if (error instanceof NotStarted) {
        settle(0);
        return refuse('failed', `Claude gave no answer through the sign-in: Claude Code did not start: ${why}.`);
      }
      return refuse('failed', `Claude gave no answer through the sign-in: Claude Code stopped: ${why}.`);
    }
    const got = signInAnswerOf(run, request, timeoutMs);
    if ('why' in got) {
      if (got.dollars !== null) settle(got.dollars);
      return refuse('failed', `Claude gave no answer through the sign-in: ${got.why}.`);
    }
    const dollars = got.dollars ?? dollarsFor(got.model, got.tokensIn, got.tokensOut);
    settle(dollars);
    text = got.text;
    answer = { way: 'sign-in', model: got.model, tokensIn: got.tokensIn, tokensOut: got.tokensOut, dollars };
    log(`[ask-model] ${question.label}: sign-in (${claudeFolder(env)}), ${got.model} (${choice.why}), ${got.tokensIn} in, ${got.tokensOut} out, ${seconds()}, would have cost ${money(dollars)}, ${money(spend.dollars)} of ${money(limit)} today`);
  } else {
    const body: ApiRequest = {
      model: model.id,
      max_tokens: question.maxTokens,
      system: question.system,
      messages: [{ role: 'user', content: question.user }],
      output_config: { effort, ...(question.schema ? { format: { type: 'json_schema', schema: question.schema } } : {}) },
    };
    // The SDK's own time limit covers one try and ends once the answer starts, so the question's limit is kept here, over
    // every try and the whole answer.
    const stop = new AbortController();
    const limitPassed = Promise.withResolvers<never>();
    const timer = setTimeout(() => {
      stop.abort();
      limitPassed.reject(new Error('the time limit'));
    }, timeoutMs);
    let message;
    try {
      message = await Promise.race([client.messages.stream(body, { signal: stop.signal }).finalMessage(), limitPassed.promise]);
    } catch (error) {
      // A key the API refused (401) was billed nothing.
      if (!stop.signal.aborted && error instanceof Error && 'status' in error && error.status === 401) settle(0);
      const why = stop.signal.aborted ? stoppedAfter(timeoutMs) : error instanceof Error ? error.message : String(error);
      return refuse('failed', `Claude gave no answer through the key: ${why}.`);
    } finally {
      clearTimeout(timer);
    }
    const tokensIn = inputTokens(message.usage);
    const dollars = dollarsFor(message.model, tokensIn, message.usage.output_tokens);
    settle(dollars);
    const got = apiAnswerOf(message, Boolean(question.schema));
    if ('why' in got) return refuse('failed', `Claude gave no answer through the key: ${got.why}.`);
    text = got.text;
    answer = { way: 'api-key', model: message.model, tokensIn, tokensOut: message.usage.output_tokens, dollars };
    log(`[ask-model] ${question.label}: api key, ${message.model} (${choice.why}), ${tokensIn} in, ${answer.tokensOut} out, ${seconds()}, ${money(dollars)}, ${money(spend.dollars)} of ${money(limit)} today`);
  }

  if (!question.schema) return { text, ...answer };
  try {
    return { text, json: JSON.parse(text) as unknown, ...answer };
  } catch {
    return refuse('failed', 'Claude gave no answer in the asked shape: its answer was not JSON.');
  }
}
