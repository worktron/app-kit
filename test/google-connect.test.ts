import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { googleConnection, GoogleConnectionError, missingScopes, type GoogleConnection } from '../server/google/connect';
import { withoutPage } from './dom';

/*
 * Google's answers are the ones its pages document (OAuth 2.0 for web server applications, OpenID Connect) or an app
 * recorded, with every token, account and client a stand-in. Nothing here calls Google: each test answers for it.
 */

// Server code: Bun's own Response, not the simulated page's.
let putPageBack: () => void = () => {};
beforeAll(async () => {
  putPageBack = await withoutPage();
});
afterAll(() => putPageBack());

const CLIENT = { clientId: 'made-up-client-id', clientSecret: 'made-up/client+secret', redirectAddress: 'https://app.example.com/api/google/connected' };
const CODE = '4/0made-up+code';
const VERIFIER = 'made-up-verifier';
const REFRESH = '1//made-up-refresh-token';
const EVENTS = 'https://www.googleapis.com/auth/calendar.events';
const LIST = 'https://www.googleapis.com/auth/calendar.calendarlist.readonly';
const EMAIL = 'https://www.googleapis.com/auth/userinfo.email';

const idToken = (claims: object) => ['{"alg":"RS256"}', JSON.stringify(claims), 'signature'].map((part) => Buffer.from(part).toString('base64url')).join('.');
/** The token endpoint's answer to a code, as Google's OpenID Connect page lists its fields. */
const TOKENS = {
  access_token: 'made-up-access-token',
  expires_in: 3599,
  refresh_token: REFRESH,
  scope: `openid ${EMAIL} ${EVENTS}`,
  token_type: 'Bearer',
  // An accented name, since the claims are UTF-8.
  id_token: idToken({ iss: 'https://accounts.google.com', aud: CLIENT.clientId, sub: '10769150350006150715', email: 'dana@example.com', email_verified: true, name: 'Dáná' }),
};
/** Its answer to a refresh: no refresh token and no id token. */
const REFRESHED = { access_token: 'made-up-second-access-token', expires_in: 3599, scope: TOKENS.scope, token_type: 'Bearer' };

/** Recorded: the token endpoint on a grant that is revoked or expired. */
const GRANT_GONE = { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' };
/** Recorded: the token endpoint on a client it does not know. */
const NO_CLIENT = { error: 'invalid_client', error_description: 'The OAuth client was not found.' };
/** Recorded: the revoke endpoint on a token that is not, or no longer, one. */
const TOKEN_GONE = { error: 'invalid_token' };
/** Google's page on why a refresh token stops working names this error; its description there is not given. */
const ADMIN_BLOCKS = { error: 'admin_policy_enforced' };

/** A connection whose calls to Google get this answer, with what was sent and logged. */
function answered(answer: (() => Response | Promise<Response>) | { status?: number; body: unknown; headers?: Record<string, string> }) {
  const sent: { address: string; method?: string; form: Record<string, string> }[] = [];
  const logged: string[] = [];
  const google = googleConnection(CLIENT, {
    log: (line) => logged.push(line),
    fetch: async (address, init) => {
      sent.push({ address, method: init.method, form: Object.fromEntries(new URLSearchParams(String(init.body))) });
      if (typeof answer === 'function') return answer();
      return new Response(typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body), { status: answer.status ?? 200, headers: answer.headers });
    },
  });
  return { google, sent, logged };
}

/** The refusal a call throws; a call that does not throw one fails the test. */
async function refusal(call: Promise<unknown>): Promise<GoogleConnectionError> {
  const thrown: unknown = await call.then(
    () => 'nothing was thrown',
    (error: unknown) => error,
  );
  if (!(thrown instanceof GoogleConnectionError)) throw new Error(`not a refusal: ${String(thrown)}`);
  return thrown;
}

const secondsFromNow = (at: Date | null) => ((at?.getTime() ?? NaN) - Date.now()) / 1000;

describe('the address to send the person to', () => {
  const start = (asked: Parameters<GoogleConnection['start']>[0]) => {
    const started = googleConnection(CLIENT).start(asked);
    const address = new URL(started.address);
    return { ...started, page: address.origin + address.pathname, asks: Object.fromEntries(address.searchParams) };
  };

  test('adding an account asks which one, for lasting access, with the account named beside the scopes', () => {
    const { page, asks, state } = start({ scopes: [EVENTS, 'email'] });
    expect(page).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(asks).toEqual({
      client_id: CLIENT.clientId,
      redirect_uri: CLIENT.redirectAddress,
      response_type: 'code',
      scope: `openid email ${EVENTS}`,
      access_type: 'offline',
      prompt: 'select_account consent',
      state,
      code_challenge: expect.any(String),
      code_challenge_method: 'S256',
    });
  });

  test('reconnecting one names it and asks only for consent', () => {
    const { asks } = start({ scopes: [EVENTS], reconnect: 'dana@example.com' });
    expect(asks).toMatchObject({ prompt: 'consent', login_hint: 'dana@example.com', access_type: 'offline', scope: `openid email ${EVENTS}` });
  });

  test('the verifier stays with the app: the address holds only its SHA-256, and each start has its own state and verifier', () => {
    const one = start({ scopes: [EVENTS] });
    const other = start({ scopes: [EVENTS] });
    expect(one.asks.code_challenge).toBe(new Bun.CryptoHasher('sha256').update(one.verifier).digest('base64url'));
    expect(one.address).not.toContain(one.verifier);
    expect(one.address).not.toContain(encodeURIComponent(CLIENT.clientSecret));
    expect(one.verifier.length).toBeGreaterThanOrEqual(43);
    expect(one.state).not.toBe(other.state);
    expect(one.verifier).not.toBe(other.verifier);
  });
});

describe('the exchange of a code', () => {
  test('gives the tokens, when they end, the scopes and the account', async () => {
    const { google, sent, logged } = answered({ body: TOKENS });
    const grant = await google.exchange({ code: CODE, verifier: VERIFIER });
    expect(grant).toEqual({
      accessToken: 'made-up-access-token',
      accessTokenEndsAt: expect.any(Date),
      refreshToken: REFRESH,
      grantEndsAt: null,
      scopes: ['openid', EMAIL, EVENTS],
      account: { sub: '10769150350006150715', email: 'dana@example.com' },
    });
    expect(Math.abs(secondsFromNow(grant.accessTokenEndsAt) - 3599)).toBeLessThan(60);
    expect(sent).toEqual([
      {
        address: 'https://oauth2.googleapis.com/token',
        method: 'POST',
        form: { grant_type: 'authorization_code', code: CODE, code_verifier: VERIFIER, redirect_uri: CLIENT.redirectAddress, client_id: CLIENT.clientId, client_secret: CLIENT.clientSecret },
      },
    ]);
    expect(logged).toEqual([]);
  });

  test('one that brings no refresh token is refused in words', async () => {
    const { refresh_token: _, ...noRefreshToken } = TOKENS;
    const refused = await refusal(answered({ body: noRefreshToken }).google.exchange({ code: CODE, verifier: VERIFIER }));
    expect(refused.kind).toBe('startAgain');
    expect(refused.message).toBe('Google connected the account but sent no refresh token, so the connection would end within the hour. Start it again.');
  });

  test('a code that is stale or used starts again, since there is no grant yet to reconnect', async () => {
    const refused = await refusal(answered({ status: 400, body: { error: 'invalid_grant', error_description: 'Bad Request' } }).google.exchange({ code: CODE, verifier: VERIFIER }));
    expect(refused).toMatchObject({ kind: 'startAgain', reason: 'invalid_grant' });
  });

  test('an answer that does not name the account, its scopes or its access token is refused', async () => {
    const lacking = [{ id_token: undefined }, { id_token: 'not a token' }, { id_token: idToken({ sub: '1' }) }, { scope: undefined }, { access_token: undefined }, { expires_in: undefined }];
    for (const without of lacking) {
      expect((await refusal(answered({ body: { ...TOKENS, ...without } }).google.exchange({ code: CODE, verifier: VERIFIER }))).kind).toBe('failed');
    }
  });

  test('a time-limited grant says when it ends, with a line in the log', async () => {
    // Recorded from a Google project in Testing: seven days, less the second the answer took.
    const { google, logged } = answered({ body: { ...TOKENS, refresh_token_expires_in: 604_799 } });
    const grant = await google.exchange({ code: CODE, verifier: VERIFIER });
    expect(Math.abs(secondsFromNow(grant.grantEndsAt) - 604_799)).toBeLessThan(60);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toStartWith('[google] this connection is time-limited: Google disconnects the account in 7.0 days');
    expect(logged[0]).toContain('still in Testing');
  });
});

describe('a refresh', () => {
  test('keeps the old refresh token when Google sends no new one', async () => {
    const { google, sent } = answered({ body: REFRESHED });
    expect(await google.refresh(REFRESH)).toEqual({
      accessToken: 'made-up-second-access-token',
      accessTokenEndsAt: expect.any(Date),
      refreshToken: REFRESH,
      grantEndsAt: null,
      scopes: ['openid', EMAIL, EVENTS],
    });
    expect(sent[0]!.form).toEqual({ grant_type: 'refresh_token', refresh_token: REFRESH, client_id: CLIENT.clientId, client_secret: CLIENT.clientSecret });
  });

  test('gives the new refresh token when Google sends one, and null scopes when Google names none', async () => {
    const { scope: _, ...noScope } = REFRESHED;
    expect(await answered({ body: { ...noScope, refresh_token: '1//made-up-new-one' } }).google.refresh(REFRESH)).toMatchObject({ refreshToken: '1//made-up-new-one', scopes: null });
  });

  test('a time-limited grant says when it ends each time, and only the exchange logs it', async () => {
    const { google, logged } = answered({ body: { ...REFRESHED, refresh_token_expires_in: 86_400 } });
    expect(Math.abs(secondsFromNow((await google.refresh(REFRESH)).grantEndsAt) - 86_400)).toBeLessThan(60);
    expect(logged).toEqual([]);
  });

  test('a grant that is gone asks to reconnect; one an admin blocks does not', async () => {
    expect(await refusal(answered({ status: 400, body: GRANT_GONE }).google.refresh(REFRESH))).toMatchObject({ kind: 'reconnect', reason: 'invalid_grant' });
    expect(await refusal(answered({ status: 400, body: ADMIN_BLOCKS }).google.refresh(REFRESH))).toMatchObject({ kind: 'blockedByAdmin', reason: 'admin_policy_enforced' });
  });

  test("Google's trouble and no network can work later; the app's own set-up fails", async () => {
    expect(await refusal(answered({ status: 503, body: 'Service Unavailable', headers: { 'Retry-After': '30' } }).google.refresh(REFRESH))).toMatchObject({ kind: 'later', retryAfterMs: 30_000 });
    const offline = () => Promise.reject(new TypeError('Unable to connect. Is the computer able to access the url?'));
    expect(await refusal(answered(offline).google.refresh(REFRESH))).toMatchObject({ kind: 'later', message: expect.stringContaining('Google could not be reached to refresh an account') });
    expect(await refusal(answered({ status: 401, body: NO_CLIENT }).google.refresh(REFRESH))).toMatchObject({ kind: 'failed', reason: 'invalid_client' });
  });
});

describe('ending the access', () => {
  test('sends the token in the form, never in the address', async () => {
    const { google, sent } = answered({ body: {} });
    await google.revoke(REFRESH);
    expect(sent).toEqual([{ address: 'https://oauth2.googleapis.com/revoke', method: 'POST', form: { token: REFRESH } }]);
  });

  test('a grant already gone at Google counts as ended', async () => {
    await answered({ status: 400, body: TOKEN_GONE }).google.revoke(REFRESH);
    await answered({ status: 400, body: GRANT_GONE }).google.revoke(REFRESH);
  });

  test('no network, a 5xx and any other refusal throw, so the app keeps the account', async () => {
    expect((await refusal(answered(() => Promise.reject(new TypeError('Unable to connect.'))).google.revoke(REFRESH))).kind).toBe('later');
    for (const status of [500, 502, 503, 504]) expect((await refusal(answered({ status, body: '<html>Server Error</html>' }).google.revoke(REFRESH))).kind).toBe('later');
    expect((await refusal(answered({ status: 501, body: '' }).google.revoke(REFRESH))).kind).toBe('failed');
    expect((await refusal(answered({ status: 400, body: { error: 'invalid_request' } }).google.revoke(REFRESH))).kind).toBe('failed');
  });
});

test('the scopes a person left unticked are named, whichever of its two names Google gives one', () => {
  const granted = ['openid', EMAIL, EVENTS];
  expect(missingScopes([EVENTS, LIST], granted)).toEqual([LIST]);
  expect(missingScopes(['email', EMAIL, 'openid', EVENTS], granted)).toEqual([]);
  expect(missingScopes(['profile', EVENTS], ['openid', EMAIL])).toEqual(['profile', EVENTS]);
});

test('no error and no log line holds a token, a code, the verifier or the client secret, even when an answer quotes what was sent', async () => {
  const given = [TOKENS.access_token, REFRESHED.access_token, TOKENS.id_token];
  const answers: ((quoted: string) => Response | Promise<Response>)[] = [
    (quoted) => Response.json({ error: 'invalid_grant', error_description: quoted }, { status: 400 }),
    (quoted) => Response.json({ error: 'admin_policy_enforced', error_description: quoted }, { status: 400 }),
    (quoted) => Response.json({ error: quoted }, { status: 400 }),
    (quoted) => new Response(quoted, { status: 500 }),
    // A yes that is not JSON, which a parser's own message would quote.
    (quoted) => new Response(`${given.join(' ')} ${quoted}`),
    () => Response.json({ ...TOKENS, refresh_token: undefined }),
    () => Response.json({ ...TOKENS, id_token: undefined }),
    () => Response.json({ ...TOKENS, expires_in: 'soon' }),
    () => Response.json({ ...TOKENS, refresh_token_expires_in: 604_799 }),
    (quoted) => Promise.reject(new Error(`could not send ${quoted}`)),
  ];
  const calls: [secrets: string[], call: (google: GoogleConnection) => Promise<unknown>][] = [
    [[CODE, VERIFIER, CLIENT.clientSecret], (google) => google.exchange({ code: CODE, verifier: VERIFIER })],
    [[REFRESH, CLIENT.clientSecret], (google) => google.refresh(REFRESH)],
    [[REFRESH, CLIENT.clientSecret], (google) => google.revoke(REFRESH)],
  ];
  let said = 0;
  for (const answer of answers) {
    for (const [secrets, call] of calls) {
      const written = secrets.flatMap((secret) => [secret, encodeURIComponent(secret)]);
      const { google, logged } = answered(() => answer(written.join(' ')));
      const lines: string[] = [];
      await call(google).catch((error: unknown) => lines.push(Bun.inspect(error), String((error as Error).stack), JSON.stringify(error)));
      lines.push(...logged);
      said += lines.length;
      expect(lines.filter((line) => [...written, REFRESH, ...given].some((secret) => line.includes(secret)))).toEqual([]);
    }
  }
  expect(said).toBeGreaterThan(50);
});
