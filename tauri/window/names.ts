/*
 * The names the page shares with the window's Rust (plugin/src/mac.rs, menu.rs, updates.rs and lib.rs), and the start
 * page (start/index.html) shares with lib.rs, which cannot import them.
 * test/tauri-window.test.ts reads the Rust and holds each to these. The page comes from the app's server and the shell
 * from the installed build, so a rename would leave every build installed before it out of step: these stay as they are.
 */

/** The flag the Mac window sets, and the window event it dispatches, when the window goes into or out of full screen. */
export const FULL_SCREEN_FLAG = '__APP_KIT_FULL_SCREEN__';
export const FULL_SCREEN_EVENT = 'app-kit-full-screen';

/** The flag the Mac window sets, and the window event it dispatches, once a newer build of the app is installed. */
export const NEWER_BUILD_FLAG = '__APP_KIT_NEWER_BUILD__';
export const NEWER_BUILD_EVENT = 'app-kit-newer-build';

/** The host of the app's own link that restarts it into the newer build: `<scheme>://restart`. */
export const RESTART_HOST = 'restart';

/**
 * The host of the app's own link that brings its window to the front, as a Dock click does, and does nothing else:
 * `<scheme>://open` (plugin/src/lib.rs). The window logs `brought the window forward for a link to <scheme>://open`.
 */
export const OPEN_HOST = 'open';

/**
 * The link a web page opens (`location.href = …`) to bring the app's window to the front, as a page in the browser that
 * ends something the app started does. `scheme` is the app's own link scheme, the one `Site::scheme` names. This file
 * imports nothing, so a page the server builds can import it as `app-kit/tauri/window/names`.
 */
export function openAppLink(scheme: string): string {
  return `${scheme}://${OPEN_HOST}`;
}

/**
 * The flag the Mac window sets, and the window event it dispatches, when an update from the app's releases is found,
 * installing or failed (plugin/src/updates.rs), with the flag's value one of `UPDATE_STATES`.
 */
export const UPDATE_FLAG = '__APP_KIT_UPDATE__';
export const UPDATE_EVENT = 'app-kit-update';
export const UPDATE_STATES = ['available', 'installing', 'failed'] as const;

/** The host of the app's own link that installs the update found: `<scheme>://update`. */
export const UPDATE_HOST = 'update';

/**
 * The flag the window sets on each page when its Update, with no newer version found yet, asks the releases first and
 * reloads the page only when they name none (plugin/src/updates.rs), so the page's Update for a newer deploy of the site
 * goes there too. A window built before it ignores that link, so without the flag the page reloads itself.
 */
export const UPDATE_ASKS_FLAG = '__APP_KIT_UPDATE_ASKS__';

/**
 * The flag the window sets, and the window event it dispatches, once the app has restarted from an older version: the
 * flag holds the version it updated to (plugin/src/updates.rs). The Mac's window says it after any update, and on
 * Windows that of an app that works in the background. The update line says so once.
 */
export const UPDATED_FLAG = '__APP_KIT_UPDATED__';
export const UPDATED_EVENT = 'app-kit-updated';

/**
 * The function the update line installs on the page that the window calls before an update by itself ends the app, on the
 * Mac before the restart into an update already installed, and on Windows, for an app that works in the background,
 * before the installer runs, and its answers: "yes", or "held" by `holdNewBuild`, a request still writing or
 * `restartsWhileAway` false, or "entered" for something the person entered on the page (plugin/src/updates.rs). A page without it is never restarted by itself.
 */
export const MAY_RESTART = '__APP_KIT_MAY_RESTART__';
export const MAY_RESTART_ANSWERS = ['yes', 'held', 'entered'] as const;

/** The window event the Mac window dispatches when a menu item the page carries out is chosen, its detail the item. */
export const MENU_EVENT = 'app-kit-menu';
/**
 * The items the page carries out: Settings…, Sign Out, and Find… for an app whose page has its own search
 * (`AppMenu::find_handed_to_page`), chosen once the window has closed its find bar (plugin/src/menu.rs).
 */
export const MENU_SETTINGS = 'settings';
export const MENU_SIGN_OUT = 'sign-out';
export const MENU_FIND = 'find';

/**
 * The flag the Mac window sets as Settings… or Sign Out is chosen, and again as each page of the site loads in the ten
 * seconds after, with the event it dispatches then (plugin/src/menu.rs): `{ item, chosen, until }`, the item and when it
 * was chosen and is forgotten, in milliseconds since 1970. A page that was still loading when the item was chosen takes it from here
 * once it listens. A page on a kit older than this never reads it, and hears `MENU_EVENT` alone.
 */
export const MENU_KEPT_FLAG = '__APP_KIT_MENU_KEPT__';
export const MENU_KEPT_EVENT = 'app-kit-menu-kept';

/**
 * Where the window hands the kit's start page its settings before the page's script runs (Site::start_page_window):
 * `{ address, health, name, background, text }`, the site's address, its health route's path, the app's name and its
 * two colors, `opensOn` on the Mac after a restart into an update, the page the window was on, which it goes on to in
 * place of the site's address, and `mayRestart: true` for an app that works in the background on Windows, whose start page then answers
 * `MAY_RESTART` with "yes", since it holds nothing to lose.
 */
export const START_PAGE_SETTINGS = '__APP_KIT_START_PAGE__';
/** The health route the start page asks by default, which every server on app-kit/server/start answers. */
export const START_PAGE_HEALTH = '/api/health';

/**
 * The kit's Settings window on the Mac (plugin/src/settings.rs, start/settings.html): its label, the only window
 * granted the switch's commands, and its page, beside the start page.
 */
export const SETTINGS_WINDOW = 'app-kit-settings';
export const SETTINGS_PAGE = 'settings.html';
/** Where the window hands the Settings page its settings before the page's script runs: `{ name, background?, text? }`. */
export const SETTINGS_PAGE_SETTINGS = '__APP_KIT_SETTINGS_PAGE__';
/** The plugin's commands behind the switch that opens the app at login (plugin/build.rs), called as `plugin:app-kit-window|<command>`. */
export const OPEN_AT_LOGIN_COMMANDS = ['open_at_login_status', 'open_at_login_set', 'open_login_items'] as const;
/** The plugin's command that brings a window a page opened forward when the page's window.open finds it by its name (plugin/src/lib.rs). */
export const BRING_FORWARD_COMMAND = 'bring_forward';
/** What the switch is told the login item is, as macOS reports it (plugin/src/login_item.rs). */
export const OPEN_AT_LOGIN_STATES = ['enabled', 'requires-approval', 'off', 'not-available'] as const;

/**
 * The menu check a Mac release runs on a worker Mac before it publishes (plugin/src/menu_check.rs, and the judge,
 * tauri/mac-release/menu-check-entry.ts): the variable that starts it in the app, and the words of its log lines,
 * `menu check: ` and then one of `starting`, `left alone, greyed out or hidden: ["Undo", …]`,
 * `the menu holds ["About Example", …, "Quit Example"]`,
 * `choosing <title> (<n> of <total>)`, `<title> (<n> of <total>) answered`,
 * `the app stopped answering after <title> (<n> of <total>) was chosen`, or that the app did not answer before any
 * item was chosen. For an app that names two pages for Back and Forward (`AppMenu::check_back_and_forward`), also
 * `opened <from>, then <to> for Back and Forward to step between` and
 * `the page was at <to> before Back (<n> of <total>) and is at <from> after`, and, logged as an error, which the judge
 * fails on as any warning or error of the kit's, `Back (<n> of <total>) did not land on <from>: the page is at <where>`.
 */
export const MENU_CHECK_VARIABLE = 'APP_KIT_MENU_CHECK';

/**
 * The variable `app-kit mac release` builds with, set to the commit it builds (tauri/mac-release/release.ts), which the
 * window plugin reads at compile time (plugin/src/login_item.rs): only a copy the release command built turns open at
 * login on by itself at its first launch, for an app whose menu asks for that (`AppMenu::open_at_login_by_default`).
 */
export const MAC_RELEASE_VARIABLE = 'APP_KIT_MAC_RELEASE';
export const MENU_CHECK_LINE = 'menu check: ';
export const MENU_CHECK_STARTING = 'starting';
export const MENU_CHECK_HOLDS = 'the menu holds ';
/** Followed by the names of the kit's Back and Forward, known by their titles and shortcuts, as a JSON list. */
export const MENU_CHECK_KIT_HISTORY = "the kit's Back and Forward are ";
export const MENU_CHECK_CHOOSING = 'choosing ';
export const MENU_CHECK_ANSWERED = ' answered';
export const MENU_CHECK_LEFT_ALONE = 'left alone, greyed out or hidden: ';
export const MENU_CHECK_STOPPED = 'the app stopped answering after ';
export const MENU_CHECK_STOPPED_END = ' was chosen';
export const MENU_CHECK_NEVER_ANSWERED = 'the app did not answer before any item was chosen';

/**
 * What the kit logs for each of its own menu items once it is chosen, which the menu check requires after choosing it:
 * the item's title as the kit's menu writes it (the whole title, or with `end`, how it ends), and words any one of
 * which in a later line of the kit's says it acted. The update item's title follows the update (plugin/src/updates.rs):
 * the check sees it as Check for Updates…, as up to date, or as failed to check, and it answers once the releases
 * answer, so its line may come after later items. Back and Forward, with `history`, are the kit's only when the check
 * names them (`MENU_CHECK_KIT_HISTORY`), by their shortcuts ⌘[ and ⌘]: an app's own item of that title owes no kit line.
 */
/** What the kit logs, after the item's name, of Settings…, Sign Out or Find… handed to the page (plugin/src/menu.rs). */
const HANDED_TO_PAGE = 'chosen from the menu, bringing the window forward and handing it to the page';

export const MENU_CHECK_KIT_ITEMS: readonly { title: string; end?: true; history?: true; lines: readonly string[] }[] = [
  ...['Check for Updates…', 'Could Not Check for Updates, Try Again', ' Is Up to Date'].map((title) => ({
    title,
    ...(title.startsWith(' ') ? { end: true as const } : {}),
    lines: ['no newer version is released', 'is released', 'is still the newest released', 'could not ask the releases', 'Check for Updates chosen, but'],
  })),
  { title: 'Settings…', lines: ['Settings opened', 'Settings chosen from the menu with the window open', HANDED_TO_PAGE] },
  { title: 'Sign Out', lines: [HANDED_TO_PAGE] },
  { title: 'Actual Size', lines: ['zoomed to'] },
  { title: 'Zoom In', lines: ['zoomed to'] },
  { title: 'Zoom Out', lines: ['zoomed to'] },
  { title: 'Reload', lines: ['Reload chosen'] },
  { title: 'Back', history: true, lines: ['Back chosen'] },
  { title: 'Forward', history: true, lines: ['Forward chosen'] },
  // Edit's Find submenu (plugin/src/find.rs), which logs each choice before it reaches the web view. With Find… handed
  // to the page, the find bar is on Find in Page… and Find… is the page's.
  { title: 'Find…', lines: ['Find chosen, opening the find bar', HANDED_TO_PAGE] },
  { title: 'Find in Page…', lines: ['Find chosen, opening the find bar'] },
  { title: 'Find Next', lines: ['Find Next chosen'] },
  { title: 'Find Previous', lines: ['Find Previous chosen'] },
];

/** The log target of the kit's window plugin: a warning or error under it during the menu check fails the check. */
export const MENU_CHECK_KIT_TARGET = 'tauri_plugin_app_kit_window';
