#!/usr/bin/env bun
// One real question through app-kit/server/ask-model, run by hand to see a way work end to end: the unit tests
// (test/ask-model.test.ts) never call a model. It asks the fast model for one short answer in the shape of a schema, so a
// call through the key costs well under a cent, and prints the call's line and the answer.
//
//   bun scripts/ask-model-live.ts sign-in    through the signed-in Claude Code on this Mac
//   ANTHROPIC_API_KEY=... bun scripts/ask-model-live.ts api-key
//
// Exit 0 with an answer, 1 when there was none (its reason printed), 2 on wrong usage.

import { askModel, NoAnswer } from '../server/ask-model/index.ts';

const way = process.argv[2];
if (way !== 'sign-in' && way !== 'api-key') {
  console.error('usage: bun scripts/ask-model-live.ts sign-in|api-key');
  process.exit(2);
}

try {
  const answer = await askModel(
    {
      label: `live check through the ${way}`,
      system: 'You answer in one word.',
      user: 'What colour is a clear daytime sky?',
      schema: { type: 'object', properties: { colour: { type: 'string' } }, required: ['colour'], additionalProperties: false },
      model: 'fast',
      effort: 'low',
      maxTokens: 200,
    },
    { env: { ...process.env, ASK_MODEL_WAY: way, NODE_ENV: undefined } },
  );
  console.log(`answer: ${JSON.stringify(answer.json)} (${answer.way}, ${answer.model})`);
} catch (error) {
  if (error instanceof NoAnswer) process.exit(1);
  throw error;
}
