// An app's site for the offline copy's tests, on a port of its own: the files of one built folder, with the index page a
// deploy would serve, and a server that can go down the ways a real one does. A test of its own rather than the fixture's
// shared server, which other tests use at the same time, and rather than Playwright's interception, which a service
// worker's own requests can pass by.
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join } from 'node:path';

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.woff2': 'font/woff2' };

export interface Site {
  origin: string;
  /** The page the app's addresses answer with, as the build deployed now has it. */
  index: string;
  /** `up`, a proxy's 502 for everything, or `cut`: every connection is dropped with no answer. */
  state: 'up' | '502' | 'cut';
  /** Every address asked for, in order. */
  asked: string[];
  close(): Promise<void>;
}

const listening = async (server: Server) => {
  await new Promise<void>((resolve) => server.listen(0, 'localhost', resolve));
  return `http://localhost:${(server.address() as AddressInfo).port}`;
};
const closed = (server: Server) =>
  new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });

/** `folder`'s built app, whose addresses are all answered with `index`. */
export async function builtSite(folder: string, index: string): Promise<Site> {
  const site: Site = { origin: '', index, state: 'up', asked: [], close: () => closed(server) };
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url!, 'http://localhost');
    site.asked.push(pathname);
    if (site.state === 'cut') return void request.socket.destroy();
    if (site.state === '502') return void response.writeHead(502).end('down');
    const file = extname(pathname) ? pathname : site.index;
    readFile(join(folder, file)).then(
      (body) => response.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' }).end(body),
      () => response.writeHead(404).end('Not found'),
    );
  });
  site.origin = await listening(server);
  return site;
}

/** Clerk's host as the kit sees it: another origin that serves its script under /npm/@clerk/, open to the app's. */
export async function clerkHost(): Promise<{ origin: string; state: 'up' | 'cut'; close(): Promise<void> }> {
  const host = { origin: '', state: 'up' as 'up' | 'cut', close: () => closed(server) };
  const server = createServer((request, response) => {
    if (host.state === 'cut') return void request.socket.destroy();
    response.writeHead(200, { 'Content-Type': 'text/javascript', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store', Vary: 'Origin' }).end('window.clerkScript = true;');
  });
  host.origin = await listening(server);
  return host;
}
