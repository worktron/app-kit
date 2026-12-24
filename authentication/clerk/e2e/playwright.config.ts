import { defineConfig, devices } from '@playwright/test';
import { webkitWithoutDockIcon } from '../../../web/playwright-webkit.js';

// The kit's browser test against the App Kit Clerk development instance, run by scripts/e2e-clerk.sh with a free port
// and the instance's keys. One worker, tests in order: shared.e2e.ts's five tests share one user, and each.e2e.ts runs
// the same five making a user each, so the counts global-setup.ts checks compare the two. moved-return.e2e.ts makes no
// user: it lands Google's return in a browser that did not start the sign-in. microsoft.e2e.ts makes none either: it
// reads the address Clerk sends the browser to for Microsoft. renew.e2e.ts runs in WebKit, the browser that caps Clerk's
// cookie, and makes a user of its own. sign-out.e2e.ts fails a sign-out three ways, with a user of its own each time.
const port = Number(process.env.E2E_PORT);
if (!port) throw new Error('Run the Clerk browser test through scripts/e2e-clerk.sh, which gives it its own port.');

export default defineConfig({
  testDir: '.',
  forbidOnly: true,
  reporter: 'list',
  workers: 1,
  fullyParallel: false,
  globalSetup: './global-setup.ts',
  use: { baseURL: `http://localhost:${port}`, ...devices['Desktop Chrome'] },
  projects: [
    { name: 'shared', testMatch: 'shared.e2e.ts' },
    { name: 'each', testMatch: 'each.e2e.ts' },
    { name: 'moved-return', testMatch: 'moved-return.e2e.ts' },
    { name: 'microsoft', testMatch: 'microsoft.e2e.ts' },
    { name: 'sign-out', testMatch: 'sign-out.e2e.ts' },
    { name: 'renew', testMatch: 'renew.e2e.ts', use: { ...devices['Desktop Safari'], launchOptions: webkitWithoutDockIcon() } },
  ],
  webServer: { command: 'bun serve.ts', url: `http://localhost:${port}`, reuseExistingServer: false },
});
