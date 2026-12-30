// The Clerk test page's server: its built page, sent by the kit's own server half on the kit's server start.
import { join } from 'path';
import { appServer, listen } from '../../../server/start';
import { serveBuiltPage } from '../../../web/server';

// A run started any other way would test an old build (web/e2e/serve.ts).
if (!process.env.E2E_BUILT) throw new Error('Run the Clerk browser test through scripts/e2e-clerk.sh, which builds the page it opens.');

const page = serveBuiltPage(join(import.meta.dir, 'page', 'dist'));
const app = appServer({ service: 'clerk-page', print: (line) => console.log(`[clerk-page] ${line}`) });
app.get('*', (c) => page(c.req.raw));
// Any free port, held from here on. Playwright reads which from the line this prints (playwright.config.ts).
listen(app, { port: 0, hostname: 'localhost', print: (line) => console.log(`[clerk-page] ${line}`) });
