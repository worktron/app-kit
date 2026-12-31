// An oxlint plugin with one rule, app-kit/clock-waits: no loop that waits for the clock (clock-waits.js), in any file lint
// checks. In .oxlintrc.json:
//   "jsPlugins": ["app-kit/testing/clock-waits/oxlint"], "rules": { "app-kit/clock-waits": "error" }
// Plain JavaScript with no import but the kit's own and Node's, since oxlint loads it with Node.
import { relative } from 'node:path';
import { clockWaitProblems } from './clock-waits.js';

/** @type {typeof import('./clock-waits-oxlint').default} */
const plugin = {
  meta: { name: 'app-kit' },
  rules: {
    'clock-waits': {
      meta: { type: 'problem', docs: { description: 'Refuse a loop that waits for the clock to move: on a clock a test has stopped it never ends.' } },
      create: (context) => ({
        Program() {
          for (const { line, message } of clockWaitProblems(relative(context.cwd, context.filename), context.sourceCode.text)) context.report({ loc: { line, column: 0 }, message });
        },
      }),
    },
  },
};
export default plugin;
