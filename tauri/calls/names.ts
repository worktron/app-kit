/*
 * The names the calls page half shares with the plugin's Rust, Swift and Kotlin (plugin/) and with the server half.
 * test/calls-names.test.ts reads the plugin's sources and holds each to these, so a rename on one side fails a test
 * rather than every call.
 */

/** The plugin's name, as an app's shell registers it, and the start of its permission, `calls:default`. */
export const PLUGIN = 'calls';

/** The page's commands, each `plugin:calls|<command>`. */
export const COMMANDS = {
  ringingDevice: 'ringing_device',
  takeAddress: 'take_address',
  askForNotifications: 'ask_for_notifications',
  ringingPermissions: 'ringing_permissions',
  openRingingSetting: 'open_ringing_setting',
  ringSimulator: 'ring_simulator',
} as const;

/**
 * The window event the plugin dispatches when it keeps an address for the page: a call answered, or a missed call's
 * notification tapped. It carries nothing: the page takes the address with `take_address`, as it does at start and on
 * coming to the front.
 */
export const ADDRESS_EVENT = 'app-kit-call-address';

/** What an Android phone must allow for a call to ring: its notifications, and taking the whole screen of a locked phone. */
export const RINGING_SETTINGS = { notifications: 'notifications', fullScreen: 'fullScreen' } as const;

/**
 * The window event the plugin dispatches when Apple or Firebase gives the phone a token, which can come long after the
 * app started.
 */
export const DEVICE_EVENT = 'app-kit-ringing-device';

/** The keys of the push that rings: beside an empty `aps` for an iPhone, the message's data for Android. */
export const RING_KEYS = {
  call: 'call',
  name: 'name',
  address: 'address',
  ring: 'ring',
  secret: 'secret',
  missed: 'missed',
  title: 'title',
  body: 'body',
} as const;

/** The keys of what the phone and the app's server say to each other about a ring. */
export const ASK_KEYS = { secret: 'secret', phone: 'phone', what: 'what', ringing: 'ringing', missed: 'missed' } as const;

/**
 * What the phone tells the server, as the POST's `what`: the person answered, the person declined or hung up before the
 * page opened, or a Focus kept the phone quiet, which only an iPhone can say.
 */
export const TOLD = { answered: 'answered', declined: 'declined', silenced: 'silenced' } as const;

/** How long the phone rings before it gives up, in seconds. The server's own limit is the same. */
export const RING_SECONDS = 45;

/** How long an answered call waits for the phone to be unlocked and the app to be in front, in seconds. */
export const OPEN_SECONDS = 30;

/** How often a ringing phone asks the server whether the call still rings, in seconds. */
export const ASK_SECONDS = 1;

/** The page a missed call's notification opens. */
export const MISSED_ADDRESS = '/';

/** The key of a missed call's notification that holds the page it opens, the one iPhone notifications reads too. */
export const MISSED_ADDRESS_KEY = 'url';

/** What every log line of the page half, the server half and the plugin starts with. */
export const LOG_PREFIX = '[calls]';
