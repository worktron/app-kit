// The key way: one question to Anthropic's Messages API with the app's own key, through @anthropic-ai/sdk, an optional
// peer dependency loaded only here and only when this way is taken, so a script that only ever runs on the Mac needs no
// SDK. Its name is held in a variable, so an app's typecheck never looks for a package it has not installed; ApiClient
// is the part of the SDK's client this uses, and test/ask-model.test.ts holds the real client to it.

/** The SDK this way loads, `>=0.78.0`, the oldest whose stable messages carry `output_config` with `format` and `effort`. */
const SDK = '@anthropic-ai/sdk';

export type ApiRequest = {
  model: string;
  max_tokens: number;
  system: string;
  messages: { role: 'user'; content: string }[];
  output_config: { effort: 'low' | 'medium' | 'high'; format?: { type: 'json_schema'; schema: Record<string, unknown> } };
};

export type ApiMessage = {
  model: string;
  stop_reason: string | null;
  content: { type: string; text?: string }[];
  usage: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null };
};

/** The part of the SDK's client the key way uses; a test passes its own, so no test calls a model. */
export type ApiClient = { messages: { stream(body: ApiRequest, options: { signal: AbortSignal }): { finalMessage(): Promise<ApiMessage> } } };

/** A client for `apiKey` from the installed SDK, or why there is none. */
export async function sdkClient(apiKey: string, timeoutMs: number): Promise<ApiClient | { why: string }> {
  let sdk: { default: new (options: { apiKey: string; timeout: number; maxRetries: number }) => ApiClient };
  try {
    sdk = (await import(SDK)) as typeof sdk;
  } catch {
    return { why: `${SDK} is not installed; add it to the app's dependencies to ask through the key` };
  }
  return new sdk.default({ apiKey, timeout: timeoutMs, maxRetries: 2 });
}

/** How an answer that ended by itself says so. */
const FINISHED = ['end_turn', 'stop_sequence'];

/** The answer in a message, or why it holds none. */
export function apiAnswerOf(message: ApiMessage, structured: boolean): { text: string } | { why: string } {
  if (message.stop_reason === 'refusal') return { why: 'Claude declined to answer (refusal)' };
  if (message.stop_reason === 'max_tokens') return { why: 'the answer reached the longest answer allowed before it ended (max_tokens)' };
  // The finished endings are named, never the cut-off ones, so an ending the API adds later is not taken for a whole answer.
  if (!FINISHED.includes(message.stop_reason ?? '')) return { why: `the answer stopped before it ended (${message.stop_reason ?? 'no reason given'})` };
  const text = message.content.flatMap((block) => (block.type === 'text' && block.text ? [block.text] : [])).join('').trim();
  if (!text) return { why: structured ? 'no answer in the asked shape' : 'its answer was empty' };
  return { text };
}

/** Every input token a message was billed for, cached or not. */
export function inputTokens(usage: ApiMessage['usage']): number {
  return usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
}
