// A simulated page for the unit tests, made before React loads. A script tag added to it counts as loaded, never run.
import { GlobalRegistrator } from '@happy-dom/global-registrator';

const PAGE = { url: 'http://localhost:5173/', settings: { handleDisabledFileLoadingAsSuccess: true } };

/**
 * Bun's own Request, for a test of server code that sends the headers only a browser sets: the simulated page's
 * Request drops `Origin` and `Sec-Fetch-Site`, as a page's script may not set them.
 */
export const ServerRequest = globalThis.Request;

/**
 * What the page sent with `navigator.sendBeacon`, as the sign-in record sends each step, in order, kept here: the
 * simulated page's own would go to a server nobody runs. `sentBeacons` reads them, `beacons.length = 0` forgets them.
 */
export const beacons: { url: string; body: Promise<string> }[] = [];

/** Each beacon sent so far, its body read. */
export async function sentBeacons(): Promise<{ url: string; body: string }[]> {
  return Promise.all(beacons.map(async ({ url, body }) => ({ url, body: await body })));
}

function registerPage() {
  GlobalRegistrator.register(PAGE);
  navigator.sendBeacon = (url: string | URL, data?: BodyInit | null): boolean => {
    beacons.push({ url: String(url), body: data instanceof Blob ? data.text() : Promise.resolve(String(data ?? '')) });
    return true;
  };
}

registerPage();

/**
 * For a test of server code, which never runs in a page: the simulated page's Response cannot send a file, as Bun's can.
 * Call it in beforeAll; the returned function puts the page back, for afterAll, since every test file shares one process.
 */
export async function withoutPage(): Promise<() => void> {
  await GlobalRegistrator.unregister();
  return registerPage;
}

/**
 * Makes the page run the built entry `src`, as its index page names it, in place of any entry set before, or none.
 * Only module scripts are touched: emptying the head would also remove Emotion's style tags, which its cache still
 * remembers, and the next file to mount a theme with CSS variables then throws, inserting its page-wide styles before a
 * tag no longer there.
 */
export function pageRuns(src: string | null) {
  for (const script of document.head.querySelectorAll('script[type="module"]')) script.remove();
  if (src) document.head.insertAdjacentHTML('beforeend', `<script type="module" src="${src}"></script>`);
}
