// The one table of Claude models an app asks for, by what it needs rather than by id, so a kit release moves every app
// to the next model at once. Prices are Anthropic's first-party rates in dollars per million tokens, read 2026-11-29
// from https://platform.claude.com/docs/en/about-claude/pricing, and count each answer against the day's limit.

/** What an app asks for: the most capable model, the everyday one, or the quick cheap one. */
export type ModelName = 'best' | 'balanced' | 'fast';

export type Model = {
  id: string;
  /** Dollars per million input and output tokens. */
  input: number;
  output: number;
  /** A higher price for a prompt longer than `tokens` input tokens, where the model has one. */
  long?: { tokens: number; input: number; output: number };
};

export const MODELS: Record<ModelName, Model> = {
  best: { id: 'claude-opus-5-5', input: 4, output: 20 },
  balanced: { id: 'claude-sonnet-5-5', input: 2, output: 10 },
  fast: { id: 'claude-haiku-5-5', input: 0.1, output: 0.5, long: { tokens: 100_000, input: 0.5, output: 2.5 } },
};

/** The highest price in the table, for a model an answer names that the table does not hold. */
const HIGHEST: Model = {
  id: 'unknown',
  input: Math.max(...Object.values(MODELS).map((model) => Math.max(model.input, model.long?.input ?? 0))),
  output: Math.max(...Object.values(MODELS).map((model) => Math.max(model.output, model.long?.output ?? 0))),
};

/** What `tokensIn` and `tokensOut` cost on the model with this id, at the highest price when the table lacks it. */
export function dollarsFor(id: string, tokensIn: number, tokensOut: number): number {
  const model = Object.values(MODELS).find((each) => each.id === id) ?? HIGHEST;
  const price = model.long && tokensIn > model.long.tokens ? model.long : model;
  return (tokensIn * price.input + tokensOut * price.output) / 1_000_000;
}
