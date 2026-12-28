/*
 * The server half of iPhone notifications: what Apple's push service is sent for an alert, a badge or a keep list, and
 * the sending. The key it is signed with, from APPLE_PUSH_KEY_ID, APPLE_PUSH_TEAM_ID and APPLE_PUSH_KEY, and the POST
 * itself are ../apple-push.ts, which calls share. Where the device tokens are kept is the app's: it passes them in, and
 * removes the ones the result says Apple has retired. Node's http2 and crypto only, so any server on Bun or Node
 * imports it.
 */
import { defaultAppleDeps, pushToDevices, type AppleDeps, type AppleDevice, type AppleResult } from '../apple-push';
import { ADDRESS_KEY, ANSWER_KEY, COVERS_KEY, KEEP_KEY, LOG_PREFIX, SENT_KEY } from './names';

export { APPLE_HOSTS, applePushConfig, defaultAppleDeps, http2Post, outcomeOf, PROVIDER_TOKEN_LIFE_MS, providerToken } from '../apple-push';
export type { AppleConfig, AppleDeps, AppleDevice, AppleEnvironment, AppleRequest, AppleResponse, AppleResult } from '../apple-push';

type AppleAlert = {
  title: string;
  body: string;
  /** The number on the app's icon; 0 clears it. The plugin never changes it, so the count is the server's. */
  badge?: number;
  /**
   * The tags this alert stands for, such as a summary of several things. A keep list removes it only once none of them
   * is on the list; without it, the alert's own tag is what the list is read against.
   */
  covers?: string[];
  /**
   * The buttons iOS shows on it: the id of a category the app's shell registers with `Builder::notification_buttons`,
   * written as Apple's `aps.category`. iOS shows them on the lock screen, in Notification Center and on the copy an Apple
   * Watch gets. An id the shell never registered shows no buttons.
   */
  buttons?: string;
  /**
   * Where a press of one of the buttons sends its answer: the plugin POSTs `{ ...body, button: <the button's id> }` as
   * JSON to the shell's site plus `path`, in the background, with no window and no sign-in. So `body` carries what the
   * server needs to trust the answer, such as a code good for this one notification.
   */
  answer?: AppleAnswer;
} & (
  | {
      /** Goes to the Notification Center list without lighting the screen or playing anything. */
      quiet?: boolean;
      timeSensitive?: false;
    }
  | {
      quiet?: false;
      /**
       * Apple's time-sensitive level: it sounds and shows through a Focus and the Scheduled Summary, where the person
       * allows it. The app's iPhone build needs the Time Sensitive Notifications entitlement, or iOS shows it as a
       * plain alert.
       */
      timeSensitive?: boolean;
    }
);

/** Where a press of a notification's button sends its answer: a path on the shell's site, and the JSON it sends. */
export type AppleAnswer = { path: string; body: Record<string, unknown> };

/** Only the number on the app's icon: nothing shows and nothing plays. */
type AppleBadge = {
  title?: never;
  body?: never;
  quiet?: never;
  timeSensitive?: never;
  /** The number on the app's icon; 0 clears it. */
  badge: number;
  covers?: never;
  buttons?: never;
  answer?: never;
};

/**
 * A silent push that removes what was handled elsewhere: the plugin removes each delivered notification sent before
 * this list whose tag is not on it. It shows nothing, sounds nothing and leaves the icon's number alone, and Apple
 * delivers it when it chooses, keeping only the newest one it holds for a phone.
 */
export type AppleKeep = {
  /** The tags whose notifications stay. An empty list removes every notification sent before it. */
  keep: string[];
  title?: never;
  body?: never;
  quiet?: never;
  timeSensitive?: never;
  badge?: never;
  covers?: never;
  buttons?: never;
  answer?: never;
  url?: never;
  tag?: never;
};

/**
 * What the phone shows, and the page a tap opens: an alert, an alert with a badge, or a badge alone; or a keep list,
 * which shows nothing and removes what was handled elsewhere.
 */
export type ApplePayload =
  | ((AppleAlert | AppleBadge) & {
      /** The page a tap opens: a path, or an address on the app's site. Defaults to '/' on an alert. */
      url?: string;
      /**
       * A newer notification with the same tag replaces the older one instead of stacking. It is the notification's
       * identifier on the phone, so a keep list names notifications by it. Apple takes 64 bytes of it.
       */
      tag?: string;
      keep?: never;
    })
  | AppleKeep;

/**
 * Apple's payload: the alert, and the page a tap opens as a path, query and fragment. The page opens only a page of
 * its own site, so the server's own address is left out, and a debug build whose page runs on a dev server opens the
 * same path there. A quiet alert is Apple's passive level with no sound, and a time-sensitive one Apple's time-sensitive
 * level with the default sound. A badge alone has no alert and no sound, and no `content-available`, which Apple
 * reserves for a silent update that leaves out `alert`, `badge` and `sound`. A keep list is that silent update:
 * `content-available` alone in `aps`, beside the list. An alert's buttons are Apple's `aps.category`, and where a press
 * answers goes beside the address.
 *
 * `sentAt`, in milliseconds, is when the server sent it, which `sendToApple` gives every alert and keep list. Apple can
 * deliver pushes out of order, so the phone compares the two times and a late list never removes a newer alert.
 */
export function applePayload(payload: ApplePayload, sentAt?: number): string {
  const sent = sentAt === undefined ? {} : { [SENT_KEY]: sentAt };
  if (payload.keep !== undefined) return JSON.stringify({ aps: { 'content-available': 1 }, [KEEP_KEY]: payload.keep, ...sent });
  const aps: Record<string, unknown> = {};
  if (payload.title !== undefined) {
    aps.alert = { title: payload.title, body: payload.body };
    if (payload.quiet) aps['interruption-level'] = 'passive';
    else {
      if (payload.timeSensitive) aps['interruption-level'] = 'time-sensitive';
      aps.sound = 'default';
    }
    if (payload.buttons !== undefined) aps.category = payload.buttons;
  }
  if (payload.badge !== undefined) aps.badge = payload.badge;
  if (payload.title === undefined && payload.url === undefined) return JSON.stringify({ aps });
  const url = new URL(payload.url ?? '/', 'https://app.example.com');
  const covers = payload.covers === undefined ? {} : { [COVERS_KEY]: payload.covers };
  const answer = payload.title === undefined || payload.answer === undefined ? {} : { [ANSWER_KEY]: payload.answer };
  return JSON.stringify({
    aps,
    [ADDRESS_KEY]: `${url.pathname}${url.search}${url.hash}`,
    ...(payload.title === undefined ? {} : sent),
    ...covers,
    ...answer,
  });
}

/**
 * Send one payload to each device. `topic` is the iPhone app's bundle id: Apple delivers only to the app it names.
 * Never throws for a device's failure: it is logged, and a token Apple has retired comes back in `gone`. With no push
 * key configured it sends nothing. An alert goes as Apple's `alert` push at priority 10; a keep list as a `background`
 * push at priority 5 with no collapse id, the only way Apple takes a push that wakes the app and shows nothing.
 * `ttlSeconds` is how long Apple keeps the push for a phone that is offline, sent as `apns-expiration` = now + ttl.
 * While a phone is offline Apple keeps one push per app, normally the last sent, so a later push replaces an earlier
 * one. `ttlSeconds: 0` sends `apns-expiration: 0`, Apple's "attempt once, don't store": the push reaches a phone that
 * is online and is dropped for one that is not, so it never pushes a stored push off.
 */
export async function sendToApple(
  devices: AppleDevice[],
  payload: ApplePayload,
  opts: { topic: string; ttlSeconds: number },
  deps: AppleDeps = defaultAppleDeps(),
): Promise<AppleResult> {
  if (!deps.config || devices.length === 0) return { sent: 0, gone: [], failed: 0 };
  const keep = payload.keep !== undefined;
  const headers: Record<string, string> = {
    'apns-topic': opts.topic,
    'apns-push-type': keep ? 'background' : 'alert',
    'apns-priority': keep ? '5' : '10',
    'apns-expiration': opts.ttlSeconds === 0 ? '0' : String(Math.floor(deps.now() / 1000) + opts.ttlSeconds),
  };
  if (payload.tag) headers['apns-collapse-id'] = payload.tag.slice(0, 64);
  return pushToDevices(devices, { headers, body: applePayload(payload, deps.now()) }, LOG_PREFIX, deps);
}
