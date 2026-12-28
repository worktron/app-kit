/*
 * The page half of calls: an app's phone rings like a phone for a call on its website. The page carries the call itself
 * (camera, microphone, WebRTC); the plugin in plugin/ only rings, with the phone's own call screen, for a push from the
 * app's server (server.ts), also when the app is closed and the phone locked. On an iPhone that is Apple's call push
 * and CallKit; on Android it is Firebase's message and Android's own incoming call notification, with a screen of the
 * plugin's over the locked phone. Android lets a person refuse both, so an app asks `ringingPermissions`.
 *
 * The plugin keeps an answered call's page until the page takes it, once the phone's call screen has let go of the
 * sound, so the page can take the camera and microphone at once. The page takes it when it starts (an answer that
 * launched the app), each time it comes back in front, and when the plugin's event says one is there. Only a page on
 * the app's own site opens. README's "Calls" says how a shell, a page and a server take it in.
 */
import { isAndroidApp, isIphoneApp } from '../../web/installed-app';
import { tappedPage, type AppleEnvironment, type Invoke } from '../iphone-notifications';
import { ringData, ringPayload, type Ring } from './ring';
import { ADDRESS_EVENT, COMMANDS, DEVICE_EVENT, LOG_PREFIX, PLUGIN, RINGING_SETTINGS } from './names';

export type { AppleEnvironment, Invoke } from '../iphone-notifications';
export type { Ring } from './ring';

/**
 * What the server keeps to ring this phone. `platform` says which half sends to it: `ringApple` for an iPhone,
 * `ringAndroid` for an Android phone.
 */
export type RingingDevice = { platform: 'iphone'; token: string; environment: AppleEnvironment } | { platform: 'android'; token: string };

/** Tauri's invoke. The default imports `@tauri-apps/api/core`; tests pass their own. */
type Bridge = { invoke?: Invoke };

export interface CallsOptions extends Bridge {
  /** Open a page of the app: its path, query and fragment. Pass the router's navigate; the default loads the page. */
  open?: (page: string) => void;
  /**
   * Send the phone's device to the server, which rings it: called at start, and again whenever Apple or Firebase gives
   * the phone another token or its first one late, as after a launch with no network. Return the request's promise: when it
   * rejects, the device is given again the next time the app comes to the front. Never called where the app does not ring.
   */
  onDevice?: (device: RingingDevice) => unknown;
}

const tauriInvoke: Invoke = async (command, args) => (await import('@tauri-apps/api/core')).invoke(command, args);

const plugin = (command: string) => `plugin:${PLUGIN}|${command}`;

const isPhoneApp = () => isIphoneApp() || isAndroidApp();

/**
 * Open the page of each call answered on the phone's call screen, and the app's first page from a missed call's
 * notification. Call it once the page can open one, such as after sign-in. Anywhere but an app that rings it does
 * nothing. Returns a function that stops it.
 */
export function startCalls(options: CallsOptions = {}): () => void {
  if (!isPhoneApp()) return () => {};
  const invoke = options.invoke ?? tauriInvoke;
  const open = options.open ?? ((page: string) => window.location.assign(page));

  let absent = false;
  const take = async () => {
    let address: unknown;
    try {
      address = await invoke(plugin(COMMANDS.takeAddress));
    } catch (err) {
      // An app may ring only on the iPhone: its Android build has no such plugin, which is no error and stays so.
      absent = isAndroidApp() && /not (?:found|allowed)/.test(String(err));
      if (absent) console.log(`${LOG_PREFIX} this app does not ring by itself`, err);
      else console.error(`${LOG_PREFIX} could not take a call's address`, err);
      return;
    }
    if (typeof address !== 'string') return;
    const page = tappedPage(address, window.location.origin);
    if (page === null) {
      console.warn(`${LOG_PREFIX} refused ${address}: not a page of ${window.location.origin}`);
      return;
    }
    console.log(`${LOG_PREFIX} opened ${page}`);
    open(page);
  };
  let sent = '';
  let stopped = false;
  const send = async () => {
    if (!options.onDevice) return;
    const device = await ringingDevice({ invoke });
    if (stopped || !device || device.token === sent) return;
    sent = device.token;
    try {
      await options.onDevice(device);
    } catch (err) {
      console.error(`${LOG_PREFIX} the server did not take this phone; trying again when the app comes to the front`, err);
      if (sent === device.token) sent = '';
    }
  };
  const onVisible = () => {
    if (absent || document.visibilityState !== 'visible') return;
    void take();
    void send();
  };
  const onAddress = () => void take();
  const onDevice = () => void send();

  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener(ADDRESS_EVENT, onAddress);
  window.addEventListener(DEVICE_EVENT, onDevice);
  void take();
  void send();
  return () => {
    stopped = true;
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener(ADDRESS_EVENT, onAddress);
    window.removeEventListener(DEVICE_EVENT, onDevice);
  };
}

/**
 * What the server needs to ring this phone, now. `startCalls`' `onDevice` is told of it, and of each change.
 * Null in a browser, on a Mac, in an app without the plugin, and while Apple or Firebase has given the phone no token,
 * which takes up to ten seconds to say. An Android phone has one whatever its person allows (`ringingPermissions`).
 */
export async function ringingDevice(options: Bridge = {}): Promise<RingingDevice | null> {
  if (!isPhoneApp()) return null;
  try {
    const device = (await (options.invoke ?? tauriInvoke)(plugin(COMMANDS.ringingDevice))) as { token: string; environment: AppleEnvironment } | null;
    if (!device?.token) {
      console.log(`${LOG_PREFIX} no token from ${isAndroidApp() ? 'Firebase' : 'Apple'}: this phone cannot ring`);
      return null;
    }
    if (isAndroidApp()) return { platform: 'android', token: device.token };
    return { platform: 'iphone', token: device.token, environment: device.environment };
  } catch (err) {
    console.log(`${LOG_PREFIX} this app does not ring by itself`, err);
    return null;
  }
}

/**
 * Whether this app rings by itself, with the phone's own call screen, so the page draws no incoming call of its own.
 * False wherever `ringingDevice` is null, and on an Android phone with notifications off, which shows no call.
 */
export async function canRing(options: Bridge = {}): Promise<boolean> {
  if ((await ringingDevice(options)) === null) return false;
  return !isAndroidApp() || ((await ringingPermissions(options))?.notifications ?? false);
}

/** What an Android phone allows this app when a call comes. */
export type RingingPermissions = {
  /** Its notifications are on. Without them Android shows no call at all, and no missed one. */
  notifications: boolean;
  /**
   * A call takes the whole screen of a locked phone. Without it a call is a notification that rings. Android 14 and
   * later let the person refuse it, and Google Play turns it off at install for an app that has not declared calls.
   */
  fullScreen: boolean;
};

/**
 * What this Android phone allows, for a step in the app that gets the phone ready: `askForMissedCallNotifications` asks
 * for the first, and `openRingingSetting` opens Android's own setting for either. Ask again when the page comes back in
 * front, since the person changes them outside the app. Null anywhere but an Android app that rings: an iPhone needs
 * neither to ring.
 */
export async function ringingPermissions(options: Bridge = {}): Promise<RingingPermissions | null> {
  if (!isAndroidApp()) return null;
  try {
    return (await (options.invoke ?? tauriInvoke)(plugin(COMMANDS.ringingPermissions))) as RingingPermissions;
  } catch (err) {
    console.log(`${LOG_PREFIX} this app does not ring by itself`, err);
    return null;
  }
}

/** Open Android's own setting for one of `ringingPermissions`. Rejects anywhere but an Android app that rings. */
export async function openRingingSetting(setting: keyof RingingPermissions, options: Bridge = {}): Promise<void> {
  await (options.invoke ?? tauriInvoke)(plugin(COMMANDS.openRingingSetting), { setting: RINGING_SETTINGS[setting] });
}

/**
 * Ask the person to allow notifications, which a missed call leaves one of. An iPhone rings without them; an Android
 * phone shows no call without them. iOS asks once and Android twice, and each answers from its settings after that. It
 * is the app's one permission, shared with iPhone notifications.
 * Resolves to whether they are allowed, false anywhere but an app that rings.
 */
export async function askForMissedCallNotifications(options: Bridge = {}): Promise<boolean> {
  if (!isPhoneApp()) return false;
  try {
    const { granted } = (await (options.invoke ?? tauriInvoke)(plugin(COMMANDS.askForNotifications))) as { granted: boolean };
    console.log(`${LOG_PREFIX} notifications ${granted ? 'allowed' : 'not allowed'}`);
    return granted;
  } catch (err) {
    console.error(`${LOG_PREFIX} could not ask for notifications`, err);
    return false;
  }
}

/**
 * Ring the Simulator for a call, as the server's push would ring a phone, to try an app's calls without one: Apple sends
 * the Simulator no calls and its CallKit has no call screen, so an alert with Answer and Decline stands in, and what
 * follows (the server's route, the page opening, the missed call's notification) is the real thing. On Android a debug
 * build rings for it with the real call screen, with no Firebase project. Rejects anywhere else.
 */
export async function ringSimulator(ring: Ring, options: Bridge = {}): Promise<void> {
  await (options.invoke ?? tauriInvoke)(plugin(COMMANDS.ringSimulator), { push: isAndroidApp() ? ringData(ring) : JSON.parse(ringPayload(ring)) });
}
