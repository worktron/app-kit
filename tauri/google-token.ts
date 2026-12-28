/*
 * Google's access token for a service account, which Google Play's upload (play/google-play.ts) and Android's calls
 * (calls/firebase.ts) both need: a request signed with the account's own key (RS256), traded for a token good for an
 * hour, as Google's server-to-server sign-in asks
 * (https://developers.google.com/identity/protocols/oauth2/service-account#httprest). Node's crypto and fetch only.
 */
import { createPrivateKey, sign } from 'node:crypto';

/** What a service account's JSON key holds that a token request needs. */
export type ServiceAccount = { client_email: string; private_key: string; token_uri?: string };

export const TOKEN_URL = 'https://oauth2.googleapis.com/token';

const b64url = (data: string | Buffer) => Buffer.from(data).toString('base64url');

/** The signed request Google's token service trades for an access token to `scope`. */
export function tokenRequest(account: ServiceAccount, scope: string, nowMs: number): string {
  const iat = Math.floor(nowMs / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify({ iss: account.client_email, scope, aud: account.token_uri ?? TOKEN_URL, iat, exp: iat + 3600 }));
  const signature = sign('sha256', Buffer.from(`${head}.${body}`), createPrivateKey(account.private_key));
  return `${head}.${body}.${b64url(signature)}`;
}

/** Google would not give the service account a token, with its status and its reason when it gives one. */
export class TokenRefused extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly reason: string,
  ) {
    super(message);
  }
}

/** Trades one signed request for an access token. Throws `TokenRefused` when Google says no. */
export async function accessToken(
  account: ServiceAccount,
  scope: string,
  options: { fetch: typeof fetch; nowMs: number; tokenUrl?: string; signal?: AbortSignal },
): Promise<{ token: string; lifeMs: number }> {
  const answer = await options.fetch(options.tokenUrl ?? account.token_uri ?? TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: tokenRequest(account, scope, options.nowMs) }),
    signal: options.signal,
  });
  const body = (await answer.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string; error?: string };
  if (!answer.ok || !body.access_token) {
    throw new TokenRefused(`Google refused the service account ${account.client_email}: ${body.error_description ?? body.error ?? answer.status}`, answer.status, body.error ?? '');
  }
  return { token: body.access_token, lifeMs: (body.expires_in ?? 3600) * 1000 };
}
