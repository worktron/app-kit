import { isProxyFailure, markReachable, markUnreachable } from './connection';
import { pageLeaving } from './leaving';
import { currentSession } from './sign-in/current';
import { NoConnectionError } from './sign-in/provider';

/** A server that refuses a session this soon after a sign-in on the page refuses every session, so sign-in is not offered again. */
export const SIGN_IN_LOOP_MS = 15_000;

export class ApiError extends Error {
  constructor(
    message: string,
    /** The response's status, or 0 when the server could not be reached. */
    readonly status: number,
    readonly body: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Error bodies are often not the app's JSON (a proxy's HTML 502, a gateway's timeout text), so they are parsed if they can be. */
function parseBody(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function messageIn(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const { error, message } = body as { error?: unknown; message?: unknown };
  if (typeof error === 'string') return error;
  if (typeof message === 'string') return message;
  return null;
}

/**
 * Whether a request to this address goes to the page's own origin, reading the address as fetch does: against the page's
 * base address, so a path does and `//other.example/x` does not. One that is no address at all is left for fetch to refuse.
 */
function onOwnOrigin(path: string): boolean {
  try {
    return new URL(path, document.baseURI).origin === window.location.origin;
  } catch {
    return false;
  }
}

/**
 * The token for a send. A keepalive request's first send takes the one the provider holds now, without waiting, so its
 * fetch starts in the same task: a page being left may be gone before a token that has to be asked for arrives. Its
 * retry after a 401 waits for a fresh one, as any request does, since a page that got an answer is still there.
 */
function tokenFor(path: string, init: RequestInit, fresh: boolean): string | null | Promise<string | null> {
  const session = onOwnOrigin(path) ? currentSession() : null;
  if (!session) return null;
  if (!init.keepalive || fresh) return session.token(fresh ? { fresh: true } : undefined);
  const now = session.tokenNow();
  if (!now) console.log('[app-kit] keepalive: no token held that is still good, sent without one', init.method ?? 'GET');
  return now;
}

function fetchWith(path: string, init: RequestInit, token: string | null | undefined): Promise<Response> {
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  return fetch(path, { ...init, headers });
}

/**
 * Marks the server unreachable, for the line that says so, and gives the error the request fails with. A request to
 * another origin marks nothing, since it never asked the app's own server. Nor does one while the page is being left: the
 * browser cancels the page's requests then, which says nothing of the server. A page that stays after all hears of a
 * server that is down from the next request that fails.
 */
function unreachable(own: boolean): ApiError {
  if (own && !pageLeaving()) markUnreachable();
  return new ApiError('The server could not be reached.', 0, null);
}

/**
 * What a request with no answer, or one cut off partway, fails with. One the app cancelled fails with the reason the app
 * gave, whatever the browser made of it, and says nothing of the server; any other marks the server unreachable, unless
 * it went to another origin (`own` is false) or the page is being left.
 */
function noAnswer(init: RequestInit, own: boolean): unknown {
  return init.signal?.aborted ? init.signal.reason : unreachable(own);
}

async function send(path: string, init: RequestInit, fresh: boolean): Promise<{ res: Response; token: string | null; own: boolean }> {
  const asked = tokenFor(path, init, fresh);
  // A token already in hand, as a keepalive request's first send has it, starts the fetch before any await.
  const asking =
    asked instanceof Promise
      ? await asked.catch((error: unknown) => {
          // A token is asked for only when the request is to the page's own origin.
          throw error instanceof NoConnectionError ? noAnswer(init, true) : error;
        })
      : asked;
  // Read again as the fetch starts, since the page's base address may have changed while the token was asked for.
  const own = onOwnOrigin(path);
  const token = own ? (asking ?? null) : null;
  const response = fetchWith(path, init, token);
  try {
    return { res: await response, token, own };
  } catch {
    throw noAnswer(init, own);
  }
}

/** The requests that change something and are not finished: every method but the two that only read. */
let writes = 0;

/** Whether a request that changes something is unfinished, which holds the Mac app's restart into an update. */
export function writing(): boolean {
  return writes > 0;
}

/**
 * The one way an app asks its server for something. It sends the session's token, reads the status before the body,
 * and returns the parsed JSON (null for an empty body). A 401 is asked once more with a fresh token, since the cached
 * one may have just expired; refused again, the sign-in gate brings sign-in up over the current address. A server
 * that cannot be reached, or a proxy saying it is down, shows the server-unreachable line until it is back.
 *
 * The token goes only to the page's own origin. A request to any other goes without it, with the headers it was given,
 * and a 401 from there is an error that leaves the session alone. Nor does any answer from there, or none, say whether
 * the app's own server can be reached: the line neither shows nor goes for it.
 *
 * A request marked `keepalive`, as one sent while the page is being left, starts at once, with the token the provider
 * holds now: see tokenFor.
 *
 * Until one that changes something (any method but GET and HEAD) is answered or fails, the Mac app does not restart by
 * itself into an update.
 */
export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (['GET', 'HEAD'].includes((init.method ?? 'GET').toUpperCase())) return ask<T>(path, init);
  writes += 1;
  try {
    return await ask<T>(path, init);
  } finally {
    writes -= 1;
  }
}

async function ask<T>(path: string, init: RequestInit): Promise<T> {
  const first = await send(path, init, false);
  let { res, own } = first;
  // Another origin's answer says nothing about the session.
  const session = first.own ? currentSession() : null;
  // Asked once more only when a token went, or might have: a request sent with none because nobody is signed in, as in
  // an open sign-in gate, would only be sent again without one. A keepalive request went with whatever token was held,
  // so a fresh one may still answer.
  if (res.status === 401 && session && (first.token || init.keepalive)) ({ res, own } = await send(path, init, true));
  if (own && isProxyFailure(res.status)) markUnreachable();
  const text = await res.text().catch(() => {
    throw noAnswer(init, own);
  });
  // Back only once the whole answer is here: said at its headers, an answer cut off each time would have the app load
  // again, and be cut off again, with no wait between.
  if (own && !isProxyFailure(res.status)) markReachable();
  const body = parseBody(text);

  if (res.status === 401) {
    if (session && Date.now() - session.signedInAt > SIGN_IN_LOOP_MS) {
      session.refused();
      throw new ApiError('Signed out: sign in again.', 401, body);
    }
    throw new ApiError(messageIn(body) ?? 'The server refused the session.', 401, body);
  }
  if (!res.ok) throw new ApiError(messageIn(body) ?? `HTTP ${res.status}`, res.status, body);
  if (text && body === text) throw new ApiError(`The server's answer was not JSON (HTTP ${res.status}).`, res.status, text);
  return body as T;
}
