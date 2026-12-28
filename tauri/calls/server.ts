/*
 * The server half of calls: the push that rings an iPhone, through Apple's push service with the same key iPhone
 * notifications send with (../apple-push.ts), and the message that rings an Android phone, through the app's own
 * Firebase project (firebase.ts). Where the phones' tokens are kept, which call is ringing and the route a
 * ringing phone asks (README's "Calls") are the app's.
 */
import { defaultAppleDeps, pushToDevices, type AppleDeps, type AppleDevice, type AppleResult } from '../apple-push';
import { defaultFirebaseDeps, sendToFirebase, type AndroidDevice, type FirebaseDeps } from './firebase';
import { LOG_PREFIX } from './names';
import { ringData, ringPayload, type Ring } from './ring';

export { applePushConfig, defaultAppleDeps } from '../apple-push';
export type { AppleConfig, AppleDeps, AppleDevice, AppleEnvironment, AppleRequest, AppleResponse, AppleResult } from '../apple-push';
export { defaultFirebaseDeps, firebaseConfig } from './firebase';
export type { AndroidDevice, FirebaseConfig, FirebaseDeps } from './firebase';
export { RING_SECONDS, TOLD } from './names';
export { ringData, ringPayload } from './ring';
export type { Ring } from './ring';

/**
 * Ring each iPhone for one call. `topic` is the app's bundle id, to which Apple's call pushes add `.voip`. The push
 * goes at once or not at all (`apns-expiration: 0`), since a phone that comes back online after the call must not ring
 * for it. Never throws for a phone's failure: it is logged, and a token Apple has retired comes back in `gone` for the
 * app to remove. With no push key configured it sends nothing.
 */
export async function ringApple(
  devices: AppleDevice[],
  ring: Ring,
  opts: { topic: string },
  deps: AppleDeps = defaultAppleDeps(),
): Promise<AppleResult> {
  const headers = {
    'apns-topic': `${opts.topic}.voip`,
    'apns-push-type': 'voip',
    'apns-priority': '10',
    'apns-expiration': '0',
  };
  return pushToDevices(devices, { headers, body: ringPayload(ring) }, LOG_PREFIX, deps);
}

/** What came of ringing phones, of either kind: how many were sent to, the tokens to remove, and how many failed. */
export type RingResult = AppleResult;

/**
 * Ring each Android phone for one call. The message goes at once or not at all, as an iPhone's push does. Never throws
 * for a phone's failure: it is logged, and a token Firebase has retired comes back in `gone` for the app to remove.
 * With no service account (`FIREBASE_SERVICE_ACCOUNT`) it sends nothing.
 */
export async function ringAndroid(devices: AndroidDevice[], ring: Ring, deps: FirebaseDeps = defaultFirebaseDeps()): Promise<RingResult> {
  return sendToFirebase(devices, ringData(ring), deps);
}
