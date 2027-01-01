// The kit's offline worker: when the server does not answer, it opens the app from the copy the page kept on this device
// (page.ts). A plain classic script, which the Vite plugin (vite.js) serves at /offline-worker.js with a few lines
// before it: the app's addresses it answers for, the files its build made, and, in an app that has the kit's notification
// worker too, that worker taken in with importScripts, since one site has one worker.
//
// It answers three things and passes everything else untouched, the page's own looks for a newer build (new-build.ts)
// included, which ask for / with fetch and are no page load:
//   - a page load at one of the app's addresses, and Clerk's scripts: the network first, and the copy when it fails, when
//     a proxy answers for a server that is down, or when nothing has answered in five seconds;
//   - a file under /assets/: the copy first for one its build made, which is named after what it holds, so a page from the
//     copy never waits for its own code. Any other, one the app put there itself or one of another build's than this
//     worker's, may have changed under its name: the network first, and the copy also when a deploy removed it.
//
// It never calls skipWaiting or clients.claim: a new version takes over at the next launch, never under an open page.
// It writes nothing: the page keeps the copy, once it has drawn.

// Checked by its own tsconfig.json beside it, under the service worker's types rather than the page's. In a function of
// its own, since the notification worker taken in beside it has top-level names too.
(() => {
  const worker = /** @type {ServiceWorkerGlobalScope & { offlinePages: string[], builtFiles: string[] }} */ (/** @type {unknown} */ (self));

  const COPY_PREFIX = 'app-kit-offline:';
  const COPY_PAGE = '/';
  const BUILT_FILES = '/assets/';
  const CLERK_SCRIPTS = '/npm/@clerk/';
  const LOG_PREFIX = '[offline copy]';

  /** How long the network has to answer before the copy does. */
  const ANSWER_WAIT_MS = 5000;

  /** What a proxy answers when the server behind it is down or restarting. */
  const PROXY_FAILURES = [502, 503, 504];

  const pages = worker.offlinePages;
  const built = new Set(worker.builtFiles);

  /**
   * What is kept under an address, from the newest build that has it, or undefined. Read by the cache's name rather than
   * opened, since opening one the page has just deleted would make it again, empty.
   * @param {string} address
   */
  async function kept(address) {
    try {
      const names = (await worker.caches.keys()).filter((name) => name.startsWith(COPY_PREFIX));
      for (const cacheName of names.reverse()) {
        const found = await worker.caches.match(address, { cacheName, ignoreVary: true });
        if (found) return found;
      }
    } catch (error) {
      console.warn(`${LOG_PREFIX} could not read the copy`, error);
    }
    return undefined;
  }

  /**
   * The network's answer, or the copy when it gives none in time. With no copy it is the network's own answer, however
   * late and whatever it says.
   * @param {Request} request
   * @param {string} address what the copy is kept under
   * @param {number[]} failures the answers that count as none
   */
  async function networkFirst(request, address, failures = PROXY_FAILURES) {
    /** @type {Promise<{ response: Response, why: string | null } | { error: unknown, why: string }>} */
    const network = fetch(request).then(
      (response) => ({ response, why: failures.includes(response.status) ? `the server answered ${response.status}` : null }),
      (error) => ({ error, why: 'the network failed' }),
    );
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    /** @type {Promise<null>} */
    const late = new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), ANSWER_WAIT_MS);
    });
    const first = await Promise.race([network, late]);
    clearTimeout(timer);
    const why = first ? first.why : `no answer in ${ANSWER_WAIT_MS / 1000} seconds`;
    if (why) {
      const copy = await kept(address);
      console.log(`${LOG_PREFIX} ${new URL(request.url).pathname}: ${why}, ${copy ? 'answered from the copy' : 'and there is no copy'}`);
      if (copy) return copy;
    }
    const answer = first ?? (await network);
    if ('error' in answer) throw answer.error;
    return answer.response;
  }

  /** @param {Request} request */
  const copyFirst = async (request) => (await kept(request.url)) ?? fetch(request);

  // What the worker may answer, as the browser matches it without asking the worker. Everything else goes straight to the
  // network: Chromium loses a request sent with `keepalive` as its page leaves, a beacon too, when it has to ask a worker
  // first, even one that would leave the request alone. Wider than the fetch listener below, which still decides, never
  // narrower. Clerk's pattern names any host, since a part left out is taken from this worker's own address.
  const MAY_ANSWER = [
    { requestMode: 'navigate' },
    { urlPattern: `${BUILT_FILES}*` },
    { urlPattern: { protocol: '*', hostname: '*', port: '*', pathname: `${CLERK_SCRIPTS}*` } },
  ];
  const PAST_THE_WORKER = { condition: { not: { or: MAY_ANSWER.map((condition) => ({ ...condition, requestMethod: 'GET' })) } }, source: 'network' };

  worker.addEventListener('install', (event) => {
    // Not in TypeScript's own types yet, nor in every browser: without it every request is asked about, as before.
    const install = /** @type {ExtendableEvent & { addRoutes?: (rules: object) => Promise<void> }} */ (event);
    if (!install.addRoutes) return;
    // A browser that refuses the rule still gets the worker: a rejection left in waitUntil would fail the install.
    install.waitUntil(install.addRoutes(PAST_THE_WORKER).catch((error) => console.warn(`${LOG_PREFIX} could not send requests past the worker`, error)));
  });

  worker.addEventListener('fetch', (event) => {
    const { request } = event;
    // A part of a file, as a player asks for sound, cannot be answered with the whole one.
    if (request.method !== 'GET' || request.headers.has('range')) return;
    const url = new URL(request.url);
    if (url.origin !== worker.location.origin) {
      if (url.pathname.startsWith(CLERK_SCRIPTS)) event.respondWith(networkFirst(request, request.url));
    } else if (request.mode === 'navigate') {
      if (pages.includes(url.pathname)) event.respondWith(networkFirst(request, new URL(COPY_PAGE, url.origin).href));
    } else if (url.pathname.startsWith(BUILT_FILES)) {
      event.respondWith(built.has(url.pathname) ? copyFirst(request) : networkFirst(request, request.url, [...PROXY_FAILURES, 404]));
    }
  });
})();
