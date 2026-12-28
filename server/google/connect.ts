/**
 * Connecting a person's Google account to an app, by the app's own OAuth client: the address to send them to, the code
 * Google sends back turned into a grant, that grant refreshed, and ended. It is for an app that reads or writes several
 * Google accounts for one person, or one the person does not sign in with. It stores nothing: the app keeps the state and
 * verifier while the person is at Google, and the refresh token after, sealed (`app-kit/server/sealed`).
 *
 * Every refusal is read by `readGoogleRefusal` beside this and thrown as a `GoogleConnectionError`, whose `kind` is what
 * the app acts on. No error and no log line here holds a token, a code, the verifier or the client secret.
 *
 * Google's own pages: https://developers.google.com/identity/protocols/oauth2/web-server and
 * https://developers.google.com/identity/protocols/oauth2#expiration for when a refresh token stops working.
 */
import { createHash, randomBytes } from 'node:crypto';
import { readGoogleRefusal, type GoogleRefusal } from './index';

const CONSENT = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = 'https://oauth2.googleapis.com/token';
const REVOKE = 'https://oauth2.googleapis.com/revoke';
/** Long enough for a slow answer, short enough that a person waiting on Disconnect hears back. */
const WAIT_MS = 20_000;
/** Always asked for beside the app's own scopes, so the id token names the account. */
const NAMES_THE_ACCOUNT = ['openid', 'email'];
/** The short names Google takes in a request and answers with in full. */
const FULL_NAME: Record<string, string> = {
  email: 'https://www.googleapis.com/auth/userinfo.email',
  profile: 'https://www.googleapis.com/auth/userinfo.profile',
};

/** The app's OAuth client, of type Web application, from its Google Cloud project. */
export interface GoogleClient {
  clientId: string;
  clientSecret: string;
  /** Where Google sends the person back to, exactly as the client lists it. */
  redirectAddress: string;
}

/** What to do about a refusal. */
export type GoogleConnectionProblem =
  /** The grant is gone: revoked at Google, expired, or the password changed. The person connects the account again. */
  | 'reconnect'
  /** The account's Workspace admin blocks the app. Connecting again does not help until the admin allows it. */
  | 'blockedByAdmin'
  /** This connection did not finish: its code was stale or used, or Google gave nothing to keep. It starts over. */
  | 'startAgain'
  /** Google could not be reached, was in trouble or limited the app. The same call can work later. */
  | 'later'
  /** Anything else, such as a wrong client secret, which is the app's own set-up. */
  | 'failed';

/** A refusal, with a message for the log. The words a person reads are the app's, chosen by `kind`. */
export class GoogleConnectionError extends Error {
  override name = 'GoogleConnectionError';
  constructor(
    readonly kind: GoogleConnectionProblem,
    message: string,
    /** Google's own reason, such as `invalid_grant`, when it sent one. */
    readonly reason: string | null = null,
    /** How long Google asked the app to wait, when `kind` is `later` and it said. */
    readonly retryAfterMs: number | null = null,
  ) {
    super(message);
  }
}

/** Where to send the person, and what the app keeps until they are back. */
export interface GoogleConnectionStart {
  address: string;
  /** Comes back beside the code. An answer whose state is not the one kept did not start here. */
  state: string;
  /** Goes with the code to `exchange`. Kept where the page cannot read it. */
  verifier: string;
}

interface Access {
  accessToken: string;
  accessTokenEndsAt: Date;
  /** The one to keep from now on. */
  refreshToken: string;
  /** When Google ends the grant however often it is refreshed; null for one with no time limit. */
  grantEndsAt: Date | null;
}

/** What connecting an account gives the app. */
export interface GoogleGrant extends Access {
  /** The scopes Google granted, by their full names. */
  scopes: string[];
  /** The account: `sub` is its id at Google and never changes; the email address is its label and can. */
  account: { sub: string; email: string };
}

export interface GoogleRefreshed extends Access {
  /** The scopes the grant holds, by their full names; null when Google did not say, so the ones kept stand. */
  scopes: string[] | null;
}

export interface GoogleConnectionOptions {
  /** Where a line for the log goes, `console.log` unless given. */
  log?: (line: string) => void;
  /** The calls to Google, `fetch` unless given: an app's tests answer them here. */
  fetch?: (address: string, init: RequestInit) => Promise<Response>;
}

export interface GoogleConnection {
  /** Starts connecting an account: a new one, chosen on Google's page, or with `reconnect` (its email address or `sub`) that one again. */
  start(asked: { scopes: string[]; reconnect?: string }): GoogleConnectionStart;
  /** Turns the code Google sent back into a grant. */
  exchange(back: { code: string; verifier: string }): Promise<GoogleGrant>;
  /** A fresh access token. Its `refreshToken` is Google's new one, or the one given when Google sent none. */
  refresh(refreshToken: string): Promise<GoogleRefreshed>;
  /** Ends the app's access at Google. A grant already gone counts as ended; anything else that is not a yes throws. */
  revoke(refreshToken: string): Promise<void>;
}

/** Connecting Google accounts through one OAuth client. */
export function googleConnection({ clientId, clientSecret, redirectAddress }: GoogleClient, options: GoogleConnectionOptions = {}): GoogleConnection {
  const log = options.log ?? ((line: string) => console.log(line));
  const send = options.fetch ?? ((address: string, init: RequestInit) => fetch(address, init));

  /** Posts a form to Google and gives back its status and body. The secrets go in the form, never in the address. */
  async function post(address: string, doing: string, form: Record<string, string>, secrets: string[]) {
    const clean = (words: string) => without(words, [...secrets, clientSecret]);
    let answer: { ok: boolean; status: number; body: string; retryAfter: string | null };
    try {
      const response = await send(address, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(form).toString(),
        signal: AbortSignal.timeout(WAIT_MS),
      });
      answer = { ok: response.ok, status: response.status, body: await response.text(), retryAfter: response.headers.get('Retry-After') };
    } catch (error) {
      throw new GoogleConnectionError('later', clean(`Google could not be reached to ${doing}: ${error instanceof Error ? error.message : String(error)}`));
    }
    if (answer.ok) return { body: answer.body, refusal: null };
    const read = readGoogleRefusal(answer);
    return { body: answer.body, refusal: { ...read, reason: read.reason && clean(read.reason), message: clean(`Google refused to ${doing}. ${read.message}`) } };
  }

  const token = async (doing: string, form: Record<string, string>, secrets: string[], goneMeans: 'reconnect' | 'startAgain') => {
    const { body, refusal } = await post(TOKEN, doing, { ...form, client_id: clientId, client_secret: clientSecret }, secrets);
    if (refusal) throw refused(refusal, goneMeans);
    return readTokens(body, doing);
  };

  return {
    start({ scopes, reconnect }) {
      const state = randomBytes(24).toString('base64url');
      const verifier = randomBytes(32).toString('base64url');
      const address = new URL(CONSENT);
      // No include_granted_scopes: a grant holds exactly what was asked for now, so a scope the app gave up does not stay.
      address.search = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectAddress,
        response_type: 'code',
        scope: [...new Set([...NAMES_THE_ACCOUNT, ...scopes])].join(' '),
        access_type: 'offline',
        // Without `consent` Google gives a refresh token only the first time an account connects.
        prompt: reconnect ? 'consent' : 'select_account consent',
        ...(reconnect ? { login_hint: reconnect } : {}),
        state,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
      }).toString();
      return { address: address.toString(), state, verifier };
    },

    async exchange({ code, verifier }) {
      const doing = 'connect an account';
      const got = await token(doing, { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirectAddress }, [code, verifier], 'startAgain');
      if (!got.refreshToken) {
        throw new GoogleConnectionError('startAgain', 'Google connected the account but sent no refresh token, so the connection would end within the hour. Start it again.');
      }
      if (!got.scopes) throw unreadable(doing, 'the scopes it granted');
      const account = accountIn(got.idToken);
      if (!account) throw unreadable(doing, 'an id token naming the account');
      if (got.grantEndsAt) log(timeLimitedLine(got.grantEndsAt));
      const { accessToken, accessTokenEndsAt, grantEndsAt, scopes, refreshToken } = got;
      return { accessToken, accessTokenEndsAt, refreshToken, grantEndsAt, scopes, account };
    },

    async refresh(refreshToken) {
      const got = await token('refresh an account', { grant_type: 'refresh_token', refresh_token: refreshToken }, [refreshToken], 'reconnect');
      const { accessToken, accessTokenEndsAt, grantEndsAt, scopes } = got;
      return { accessToken, accessTokenEndsAt, refreshToken: got.refreshToken ?? refreshToken, grantEndsAt, scopes };
    },

    async revoke(refreshToken) {
      const { refusal } = await post(REVOKE, "end the app's access to an account", { token: refreshToken }, [refreshToken]);
      if (!refusal || refusal.reason === 'invalid_token' || refusal.reason === 'invalid_grant') return;
      throw refused(refusal, 'reconnect');
    },
  };
}

/**
 * The wanted scopes a grant came back without. Google's consent screen has a checkbox for each, so a person can connect
 * an account and leave out the one the app needs.
 */
export function missingScopes(wanted: string[], granted: string[]): string[] {
  const has = new Set(granted.map(fullName));
  return wanted.filter((scope) => !has.has(fullName(scope)));
}

const fullName = (scope: string) => FULL_NAME[scope] ?? scope;

/** Google's refusal as what the app does about it. */
function refused(refusal: GoogleRefusal, goneMeans: 'reconnect' | 'startAgain'): GoogleConnectionError {
  const { reason, message } = refusal;
  if (reason === 'admin_policy_enforced') return new GoogleConnectionError('blockedByAdmin', message, reason);
  if (refusal.kind === 'reconnect' && refusal.why === 'revoked') return new GoogleConnectionError(goneMeans, message, reason);
  if (refusal.kind === 'later') return new GoogleConnectionError('later', message, reason, refusal.retryAfterMs);
  return new GoogleConnectionError('failed', message, reason);
}

const unreadable = (doing: string, without: string) =>
  new GoogleConnectionError('failed', `Google said yes when asked to ${doing}, but its answer lacked ${without}.`);

function object(json: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(json);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    // The parser's own message quotes the text, which can hold a token.
    return {};
  }
}

const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null);
const inSeconds = (seconds: number) => new Date(Date.now() + seconds * 1000);

/** The token endpoint's yes. */
function readTokens(body: string, doing: string) {
  const said = object(body);
  const accessToken = text(said.access_token);
  if (!accessToken || typeof said.expires_in !== 'number') throw unreadable(doing, 'an access token and when it ends');
  return {
    accessToken,
    accessTokenEndsAt: inSeconds(said.expires_in),
    refreshToken: text(said.refresh_token),
    grantEndsAt: typeof said.refresh_token_expires_in === 'number' ? inSeconds(said.refresh_token_expires_in) : null,
    scopes: typeof said.scope === 'string' ? said.scope.split(/\s+/).filter(Boolean).map(fullName) : null,
    idToken: text(said.id_token),
  };
}

/**
 * The account an id token names. Its signature is not checked: it came straight from Google over https in answer to the
 * client secret, which Google's page says is enough. One that came any other way, such as from a page, is not for this.
 */
function accountIn(idToken: string | null): GoogleGrant['account'] | null {
  const claims = object(Buffer.from(idToken?.split('.')[1] ?? '', 'base64url').toString());
  const sub = text(claims.sub);
  const email = text(claims.email);
  return sub && email ? { sub, email } : null;
}

function timeLimitedLine(endsAt: Date): string {
  const days = ((endsAt.getTime() - Date.now()) / 86_400_000).toFixed(1);
  return `[google] this connection is time-limited: Google disconnects the account in ${days} days, however often it is refreshed. The Google Cloud project is most likely still in Testing, where every connection ends after 7 days; publish it to In production, then connect the account again.`;
}

/** Google's words with the call's own secrets taken out, as sent and as a form writes them, should an answer quote one. */
function without(words: string, secrets: string[]): string {
  return secrets
    .filter(Boolean)
    .flatMap((secret) => [secret, encodeURIComponent(secret)])
    .reduce((cleaned, secret) => cleaned.replaceAll(secret, '[left out]'), words);
}
