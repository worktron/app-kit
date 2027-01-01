// The Vite plugin for the offline copy. It writes the kit's offline worker (worker.js) into the build at
// /offline-worker.js, with the app's addresses it answers for and the files this build made, and names it in a meta tag on each built page, which is how
// the page half (page.ts) and the notifications' (web/push/page.ts) know the site's worker is this one. On the dev server
// it does neither: there is no built page to keep. Like the notification worker it is emitted with a file name and no
// name, which keeps it out of Vite's manifest, so serveBuiltPage has the browser ask for it again each time.
// Plain JavaScript, typed by vite.d.ts, since an app's vite.config loads it in Node, which refuses TypeScript from
// inside node_modules, where an app has the kit.
import { readFileSync } from 'node:fs';

const OFFLINE_WORKER_ADDRESS = '/offline-worker.js';
const OFFLINE_WORKER_META = 'app-kit-offline-worker';
const BUILT_FILES = '/assets/';
/** The notification worker's plugin and address (web/push/vite.js). */
const PUSH_PLUGIN = 'app-kit-push-worker';
const PUSH_WORKER_ADDRESS = '/push-worker.js';

/** @type {typeof import('./vite').offlineCopy} */
export function offlineCopy({ pages }) {
  const wrong = pages.filter((page) => !/^\/[^?#*]*$/.test(page));
  if (!pages.length || wrong.length) {
    throw new Error(`app-kit offlineCopy: pages lists the app's addresses that open without a network, as ['/', '/account']${wrong.length ? `; not ${wrong.map((page) => JSON.stringify(page)).join(', ')}` : ''}`);
  }
  let notifications = false;
  return {
    name: 'app-kit-offline-copy',
    configResolved(config) {
      notifications = config.plugins.some((plugin) => plugin.name === PUSH_PLUGIN);
    },
    transformIndexHtml(_html, context) {
      if (context.server) return;
      return [{ tag: 'meta', attrs: { name: OFFLINE_WORKER_META, content: OFFLINE_WORKER_ADDRESS }, injectTo: 'head' }];
    },
    generateBundle: {
      // Last, once every other plugin has added its files, so the list is whole.
      order: 'post',
      handler(_options, bundle) {
        // Only what the build made is named after what it holds: a file an app puts in public/assets/ is copied beside
        // these as it is, and is not in the bundle.
        const built = Object.keys(bundle).map((name) => `/${name}`).filter((file) => file.startsWith(BUILT_FILES));
        const before = [`self.offlinePages = ${JSON.stringify(pages)};`, `self.builtFiles = ${JSON.stringify(built.sort())};`];
        if (notifications) before.push(`importScripts('${PUSH_WORKER_ADDRESS}');`);
        const worker = readFileSync(new URL('./worker.js', import.meta.url), 'utf8');
        this.emitFile({ type: 'asset', fileName: OFFLINE_WORKER_ADDRESS.slice(1), source: `${before.join('\n')}\n${worker}` });
      },
    },
  };
}
