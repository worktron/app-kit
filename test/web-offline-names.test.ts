// The offline worker and its Vite plugin are plain JavaScript that cannot import web/offline/names.ts, so this reads them
// and holds their copies of its names, and loads the plugin by its import name under Node, as an app's vite.config does,
// from inside node_modules.
import { afterAll, expect, test } from 'bun:test';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isProxyFailure } from '../web/connection';
import { BUILT_FILES, CLERK_SCRIPTS, COPY_PAGE, COPY_PREFIX, OFFLINE_LOG_PREFIX, OFFLINE_WORKER_ADDRESS, OFFLINE_WORKER_META, offlineWorkerAddress } from '../web/offline/names';
import { offlineCopy } from '../web/offline/vite';
import { WORKER_ADDRESS } from '../web/push/names';
import { pushWorker } from '../web/push/vite';

const root = join(import.meta.dir, '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');

test("the worker's and the plugin's copies of the names are the names", () => {
  const worker = read('web/offline/worker.js');
  for (const [name, value] of Object.entries({ COPY_PREFIX, COPY_PAGE, BUILT_FILES, CLERK_SCRIPTS, LOG_PREFIX: OFFLINE_LOG_PREFIX })) {
    expect(worker).toContain(`const ${name} = '${value}';`);
  }
  const failures = [...Array(600).keys()].filter(isProxyFailure);
  expect(worker).toContain(`const PROXY_FAILURES = [${failures.join(', ')}];`);
  const plugin = read('web/offline/vite.js');
  for (const [name, value] of Object.entries({ OFFLINE_WORKER_ADDRESS, OFFLINE_WORKER_META, BUILT_FILES, PUSH_PLUGIN: pushWorker().name, PUSH_WORKER_ADDRESS: WORKER_ADDRESS })) {
    expect(plugin).toContain(`const ${name} = '${value}';`);
  }
});

/** The worker as a build with these plugins writes it. */
function built(plugins: { name: string }[]) {
  const plugin = offlineCopy({ pages: ['/', '/account'] });
  plugin.configResolved({ plugins: [plugin, ...plugins] });
  const emitted: { type: string; fileName: string; source: string }[] = [];
  const bundle = { 'index.html': {}, 'assets/index-Ab12.js': {}, 'assets/index-Cd34.css': {} };
  plugin.generateBundle.handler.call({ emitFile: (file) => (emitted.push(file), 'id') }, {}, bundle);
  expect(emitted).toHaveLength(1);
  return emitted[0]!;
}

test("the build writes the worker at its address with the app's addresses and the files it made, and the notification worker taken in only where the app has it", () => {
  const source = read('web/offline/worker.js');
  const given = 'self.offlinePages = ["/","/account"];\nself.builtFiles = ["/assets/index-Ab12.js","/assets/index-Cd34.css"];\n';
  expect(built([])).toEqual({ type: 'asset', fileName: OFFLINE_WORKER_ADDRESS.slice(1), source: `${given}${source}` });
  expect(built([pushWorker()]).source).toBe(`${given}importScripts('${WORKER_ADDRESS}');\n${source}`);
});

test('a built page names the worker for the page half, and the dev server\'s page does not', () => {
  const plugin = offlineCopy({ pages: ['/'] });
  const tags = plugin.transformIndexHtml('', {})!;
  expect(tags).toEqual([{ tag: 'meta', attrs: { name: OFFLINE_WORKER_META, content: OFFLINE_WORKER_ADDRESS }, injectTo: 'head' }]);
  expect(plugin.transformIndexHtml('', { server: {} })).toBeUndefined();
  const page = (head: string) => new DOMParser().parseFromString(`<html><head>${head}</head></html>`, 'text/html') as unknown as Document;
  expect(offlineWorkerAddress(page(`<meta name="${OFFLINE_WORKER_META}" content="${OFFLINE_WORKER_ADDRESS}">`))).toBe(OFFLINE_WORKER_ADDRESS);
  expect(offlineWorkerAddress(page(''))).toBeNull();
});

test('pages that are no exact address of the app are refused as the build starts', () => {
  expect(() => offlineCopy({ pages: [] })).toThrow("as ['/', '/account']");
  for (const wrong of ['account', '/items/*', '/?tab=1', 'https://app.example.com/']) expect(() => offlineCopy({ pages: ['/', wrong] })).toThrow(`not ${JSON.stringify(wrong)}`);
});

const app = mkdtempSync(join(tmpdir(), 'app-kit-offline-plugin-'));
afterAll(() => rmSync(app, { recursive: true, force: true }));

test('an app loads the plugin by its import name with Node, from inside node_modules, and it reads the worker beside it', () => {
  const kit = join(app, 'node_modules', 'app-kit');
  mkdirSync(join(kit, 'web/offline'), { recursive: true });
  cpSync(join(root, 'package.json'), join(kit, 'package.json'));
  for (const file of ['web/offline/vite.js', 'web/offline/worker.js']) cpSync(join(root, file), join(kit, file));
  const load = "const { offlineCopy } = await import('app-kit/web/offline/vite'); const files = []; offlineCopy({ pages: ['/'] }).generateBundle.handler.call({ emitFile: (f) => files.push(f.fileName + ' ' + f.source.includes('networkFirst')) }, {}, {}); console.log(files.join());";
  const done = Bun.spawnSync(['node', '--input-type=module', '-e', load], { cwd: app, stdout: 'pipe', stderr: 'pipe' });
  expect(done.stderr.toString()).toBe('');
  expect(done.stdout.toString().trim()).toBe('offline-worker.js true');
});
