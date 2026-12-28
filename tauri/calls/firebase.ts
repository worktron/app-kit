/*
 * Sending to Android phones through Firebase Cloud Messaging's HTTP v1 API, one POST per phone, as Google documents it
 * (https://firebase.google.com/docs/reference/fcm/rest/v1/projects.messages). The app gives a service account's key for
 * its own Firebase project; what Firebase refuses is matched by the codes Google documents
 * (https://firebase.google.com/docs/reference/fcm/rest/v1/ErrorCode).
 *
 *   FIREBASE_SERVICE_ACCOUNT   the service account's JSON key, as Firebase's console gives it
 */
import type { AppleResult } from '../apple-push';
import { accessToken, type ServiceAccount } from '../google-token';
import { LOG_PREFIX } from './names';

/** An Android phone: Firebase's id for the app on it, which `ringingDevice()` gives as its token. */
export type AndroidDevice = { token: string };
export type FirebaseConfig = ServiceAccount & { project_id: string };

export const FIREBASE_URL = 'https://fcm.googleapis.com';
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

/** The service account from the environment, or null when there is none or it cannot be read, which sends nothing. */
export function firebaseConfig(env: Record<string, string | undefined> = process.env): FirebaseConfig | null {
  const text = env.FIREBASE_SERVICE_ACCOUNT;
  if (!text) return null;
  try {
    const { project_id, client_email, private_key, token_uri } = JSON.parse(text) as Partial<FirebaseConfig>;
    if (project_id && client_email && private_key) return { project_id, client_email, private_key, token_uri };
  } catch {
    // Said below, without the text, which is a secret.
  }
  console.error(`${LOG_PREFIX} FIREBASE_SERVICE_ACCOUNT is not a service account's JSON key, so no Android phone rings`);
  return null;
}

export type FirebaseDeps = {
  config: FirebaseConfig | null;
  fetch: typeof fetch;
  now: () => number;
  /** How long each request to Google may take before it counts as failed. */
  timeoutMs: number;
};

export const defaultFirebaseDeps = (): FirebaseDeps => ({ config: firebaseConfig(), fetch, now: Date.now, timeoutMs: 15_000 });

/** Google's token lasts an hour; one is kept until five minutes before its end. */
const SPARE_MS = 5 * 60 * 1000;
const kept = new Map<string, { token: string; until: number }>();

async function tokenFor(config: FirebaseConfig, deps: FirebaseDeps): Promise<string> {
  const now = deps.now();
  const before = kept.get(config.client_email);
  if (before && now < before.until) return before.token;
  const { token, lifeMs } = await accessToken(config, SCOPE, { fetch: deps.fetch, nowMs: now, signal: AbortSignal.timeout(deps.timeoutMs) });
  kept.set(config.client_email, { token, until: now + lifeMs - SPARE_MS });
  return token;
}

type Refusal = {
  error?: { status?: string; message?: string; details?: { errorCode?: string; fieldViolations?: { field?: string }[] }[] };
};

/**
 * Firebase's answer for one phone. An id it calls unregistered, of another project, or badly written will never work
 * again, so it comes back as gone for the app to remove. INVALID_ARGUMENT is said of a bad message too, so it counts
 * only when Firebase names the id's own field.
 */
export function firebaseOutcome(status: number, body: Refusal): 'sent' | 'gone' | 'failed' {
  if (status === 200) return 'sent';
  const details = body.error?.details ?? [];
  const code = details.find((detail) => detail.errorCode)?.errorCode;
  if (code === 'UNREGISTERED' || code === 'SENDER_ID_MISMATCH') return 'gone';
  const fields = details.flatMap((detail) => detail.fieldViolations ?? []).map((violation) => violation.field);
  if (status === 400 && fields.some((field) => field === 'message.fid' || field === 'message.token')) return 'gone';
  return 'failed';
}

/**
 * Send one message of data to each phone, at once or not at all (`ttl` 0), with the high priority that wakes a phone
 * and lets it ring. Never throws for a phone's failure: it is logged, and an id Firebase has retired comes back in
 * `gone`. With no service account it sends nothing.
 */
export async function sendToFirebase(devices: AndroidDevice[], data: Record<string, string>, deps: FirebaseDeps): Promise<AppleResult> {
  const result: AppleResult = { sent: 0, gone: [], failed: 0 };
  const { config } = deps;
  if (!config || devices.length === 0) return result;
  let token: string;
  try {
    token = await tokenFor(config, deps);
  } catch (err) {
    console.error(`${LOG_PREFIX} no token from Google, so no Android phone rings`, err);
    return { ...result, failed: devices.length };
  }
  await Promise.all(
    devices.map(async (device) => {
      const shortToken = `${device.token.slice(0, 6)}…`;
      try {
        const answer = await deps.fetch(`${FIREBASE_URL}/v1/projects/${encodeURIComponent(config.project_id)}/messages:send`, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ message: { fid: device.token, data, android: { priority: 'HIGH', ttl: '0s' } } }),
          signal: AbortSignal.timeout(deps.timeoutMs),
        });
        const body = (await answer.json().catch(() => ({}))) as Refusal;
        const outcome = firebaseOutcome(answer.status, body);
        if (outcome === 'sent') {
          result.sent++;
          return;
        }
        // A token Google no longer takes is asked for again by the next call.
        if (answer.status === 401) kept.delete(config.client_email);
        if (outcome === 'gone') result.gone.push(device.token);
        else result.failed++;
        const code = body.error?.details?.find((detail) => detail.errorCode)?.errorCode ?? body.error?.status ?? '';
        console.error(`${LOG_PREFIX} Firebase ${outcome === 'gone' ? 'retired' : 'refused'} ${shortToken} (${answer.status} ${code}): ${body.error?.message ?? 'no reason given'}`);
      } catch (err) {
        result.failed++;
        console.error(`${LOG_PREFIX} Firebase send failed for ${shortToken}`, err);
      }
    }),
  );
  return result;
}
