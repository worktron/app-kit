//! The app's updates from its releases on the Mac and Windows, as practices' desktop app rule asks: the window asks the
//! releases at launch and each time it comes forward, never two asks at once and never while an update installs; on the
//! Mac also once an hour by itself, and the app's menu has Check for Updates…, which shows the result in place and
//! installs the newer version once one is found; and the page is told where the update stands, as each page loads too,
//! so it can offer Update, a link to `<scheme>://update`, which is the only way in on Windows, where there is no menu
//! bar. Update with no newer version found asks the releases first, installs one if they name it, and otherwise
//! reloads the page, so the page's one Update, which a newer deploy of the site offers too, never misses a release.
//!
//! On the Mac a release found also installs by itself, with nobody pressing anything, once no window of the app has
//! been on screen for five minutes (`Timing`), and a window behind a locked screen (screen_lock.rs) is not on it: it
//! downloads and puts the newer version in place, then asks the page
//! whether a restart would lose anything (`__APP_KIT_MAY_RESTART__`, which the kit's update line installs: no hold from
//! holdNewBuild, no request still writing, nothing entered), and restarts into it in the background, with a closed window
//! still closed and one that was open behind the lock shown again on the page it was on, never taking the keyboard. The
//! next time the person sees it the update line says the app updated (relaunch.rs). A window on screen, any window but
//! the main one still open, a page that holds it or says nothing, waits; the log names each decision, and each wait once, then once an hour.
//!
//! An app turns this on with `plugins.updater` in its tauri.conf.json, the public key and the releases' address that
//! `app-kit mac key` prints, and nothing in its shell: the window registers Tauri's updater itself. A build that is not
//! the installed app, as a dev run is, never asks, since there is no installed app to put an update in place of.
//!
//! On the Mac the update replaces the app bundle and the app restarts through macOS (relaunch.rs). On Windows Tauri's
//! updater runs the release's installer in its passive mode, a progress bar only, with `/UPDATE /R`, and ends this copy
//! itself; the installer opens the app again once it is done. Closing the window there quits the app, so there is no closed
//! window to update behind and nothing installs by itself, except in an app that works in the background
//! (`Site::in_background`), which updates while its window is closed (updates/in_background.rs).
//!
//! Ported from Timescale's shell, where each rule here was learned: an update found is told again to each page that
//! loads, a later release takes the place of the one found, and nothing is asked while an update installs.
//! The page's names are tauri/window/names.ts's, and test/tauri-window.test.ts holds them to it.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use std::time::Instant;
use tauri::menu::MenuItem;
use tauri::{AppHandle, Manager, Runtime, Url};
use tauri_plugin_updater::{Update, UpdaterExt};

#[cfg(target_os = "macos")]
use crate::relaunch;
#[cfg(any(target_os = "windows", test))]
pub(crate) mod in_background;

/// The host of the link the page opens to install the newer version found, `<scheme>://update`.
const UPDATE_HOST: &str = "update";
/// The flag and window event that tell the page where an update stands: "available", "installing" or "failed".
const UPDATE_FLAG: &str = "__APP_KIT_UPDATE__";
const UPDATE_EVENT: &str = "app-kit-update";
/// The flag that tells the page this window asks the releases when Update finds no newer version yet, so the page's
/// Update for a newer deploy of the site comes here too. A window built before it ignores the link with none found.
const UPDATE_ASKS_FLAG: &str = "__APP_KIT_UPDATE_ASKS__";
/// The flag and window event that tell the page the version the app updated to, after a restart from an older one.
const UPDATED_FLAG: &str = "__APP_KIT_UPDATED__";
const UPDATED_EVENT: &str = "app-kit-updated";
/// The function the page installs that says whether a restart would lose anything, and its answers: "yes", or "held"
/// by holdNewBuild, or "entered" for something the person entered (tauri/window/lines.tsx).
const MAY_RESTART: &str = "__APP_KIT_MAY_RESTART__";
const MAY_RESTART_ANSWERS: [&str; 3] = ["yes", "held", "entered"];
/// The menu item Check for Updates…, after About.
#[cfg(target_os = "macos")]
pub(crate) const UPDATE_ITEM: &str = "app-kit-check-for-updates";
/// How long the page has to say whether a restart would lose anything. It answers at once; a page that is reloading or
/// stuck counts as no.
const PAGE_ANSWERS_WITHIN: Duration = Duration::from_secs(10);

/// When the window looks whether to install by itself: how often it looks, how long no window of the app must have
/// been on screen first, how often it asks the releases by itself, and how long they have to answer. A test passes shorter ones (`Site::update_test`).
#[derive(Clone, Copy, Debug)]
#[doc(hidden)]
pub struct Timing {
    pub look_every: Duration,
    pub away_for: Duration,
    pub ask_every: Duration,
    /// Without it a server that takes the connection and never answers holds the check, and every later one, until the
    /// app is restarted. It is the check's alone: a download takes as long as it needs.
    pub check_within: Duration,
}

pub(crate) const TIMING: Timing = Timing {
    look_every: Duration::from_secs(60),
    away_for: Duration::from_secs(5 * 60),
    ask_every: Duration::from_secs(60 * 60),
    check_within: Duration::from_secs(60),
};

/// Whether the app's tauri.conf.json turns updates on.
pub(crate) fn configured(config: &tauri::Config) -> bool {
    config.plugins.0.contains_key("updater")
}

/// Whether the program is the installed app, which an update replaces: on the Mac inside an app bundle, on Windows in the
/// folder Tauri's installer put it in, which holds the installer's `uninstall.exe` beside it (its NSIS template writes
/// `$INSTDIR\uninstall.exe` and the program into `$INSTDIR`). A dev run's program is in the build folder, with neither.
pub(crate) fn installed(program: &Path) -> bool {
    if cfg!(target_os = "windows") {
        installed_by_windows_installer(program)
    } else {
        in_app_bundle(program)
    }
}

/// Whether the program sits beside the `uninstall.exe` Tauri's Windows installer writes into the folder it installs to.
pub(crate) fn installed_by_windows_installer(program: &Path) -> bool {
    program.parent().is_some_and(|folder| folder.join("uninstall.exe").is_file())
}

/// Whether the program is inside an app bundle, `<name>.app/Contents/MacOS/<program>`, which an update replaces. A dev
/// run's program is in the build folder.
pub(crate) fn in_app_bundle(program: &Path) -> bool {
    let mut parts = program.ancestors().skip(1);
    let (macos, contents, app) = (parts.next(), parts.next(), parts.next());
    let named = |path: Option<&Path>, name: &str| path.and_then(Path::file_name).is_some_and(|file| file == name);
    named(macos, "MacOS") && named(contents, "Contents") && app.and_then(Path::extension).is_some_and(|ext| ext == "app")
}

pub(crate) fn is_update_link(url: &Url, scheme: Option<&str>) -> bool {
    scheme.is_some_and(|scheme| url.scheme() == scheme) && url.host_str() == Some(UPDATE_HOST)
}

/// Where an update stands, as the page is told it. The names are `AppUpdate` in tauri/window/index.ts.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum UpdateState {
    Available,
    Installing,
    Failed,
}

impl UpdateState {
    fn name(self) -> &'static str {
        match self {
            UpdateState::Available => "available",
            UpdateState::Installing => "installing",
            UpdateState::Failed => "failed",
        }
    }
}

pub(crate) fn update_script(state: UpdateState) -> String {
    format!("window.{UPDATE_FLAG} = {:?}; window.dispatchEvent(new Event({UPDATE_EVENT:?}));", state.name())
}

/// The script that tells the page there is no update after all: with no flag it offers none.
fn no_update_script() -> String {
    format!("delete window.{UPDATE_FLAG}; window.dispatchEvent(new Event({UPDATE_EVENT:?}));")
}

/// The script that tells the page the app updated to `version` since the copy before it: the update line says so.
pub(crate) fn updated_script(version: &str) -> String {
    format!("window.{UPDATED_FLAG} = {version:?}; window.dispatchEvent(new Event({UPDATED_EVENT:?}));")
}

fn update_asks_script() -> String {
    format!("window.{UPDATE_ASKS_FLAG} = true;")
}

/// What the window keeps about updates: whether Tauri's updater is registered, whether the releases are being asked and
/// when they last were, the newer version they named, kept until it is installed, what the page was last told, which
/// each page that loads is told again, the program an update replaces, and on the Mac where installing by itself
/// stands.
pub(crate) struct Updates {
    ready: AtomicBool,
    asking: AtomicBool,
    /// How many checks have started, each numbered by it. One chosen from the menu runs beside one under way, which can
    /// answer after it.
    checks: AtomicU64,
    /// The latest check whose answer was taken, held until the menu and the page show that answer, so answers are taken
    /// one at a time. The main thread, which the menu is changed on, never takes it.
    answered: Mutex<u64>,
    checked: Mutex<Option<Instant>>,
    found: Mutex<Option<Update>>,
    told: Mutex<Option<UpdateState>>,
    program: Option<PathBuf>,
    timing: Timing,
    /// Whether the screen is locked now: `screen_lock::locked`, or a test's stand-in.
    #[cfg(target_os = "macos")]
    locked: fn() -> bool,
    #[cfg(target_os = "macos")]
    by_itself: Mutex<ByItself>,
}

impl Updates {
    fn new(program: Option<PathBuf>, timing: Timing, #[cfg(target_os = "macos")] locked: fn() -> bool) -> Self {
        Updates {
            ready: AtomicBool::new(false),
            asking: AtomicBool::new(false),
            checks: AtomicU64::new(0),
            answered: Mutex::new(0),
            checked: Mutex::new(None),
            found: Mutex::new(None),
            told: Mutex::new(None),
            program,
            timing,
            #[cfg(target_os = "macos")]
            locked,
            #[cfg(target_os = "macos")]
            by_itself: Mutex::new(ByItself::default()),
        }
    }
}

/// Where installing by itself stands on the Mac.
#[cfg(target_os = "macos")]
#[derive(Default)]
struct ByItself {
    /// Since when no window of the app has been on screen, as the window last looked; none while one is.
    away_since: Option<Instant>,
    /// Downloading and putting a version in place by itself now.
    installing: bool,
    /// Update was pressed while it installs by itself, so it restarts in front once the version is in place.
    pressed: bool,
    /// Installing the version Update was pressed for.
    pressed_install: bool,
    /// The version put in place by itself, which the app restarts into.
    installed: Option<String>,
    /// When the last install by itself failed, or was left to Update.
    failed_at: Option<Instant>,
    /// Asking the page whether it may restart.
    asking_page: bool,
    /// Restarting, so nothing more is started.
    restarting: bool,
    /// What it last logged it waits on, and when: each wait is logged once, then once an hour.
    waiting: Option<(Wait, Instant)>,
}

#[cfg(target_os = "macos")]
impl ByItself {
    /// Whether a version is installing, in place, or being restarted into, by itself or for Update.
    fn under_way(&self) -> bool {
        self.installing || self.pressed_install || self.restarting || self.installed.is_some()
    }
}

/// Whether the releases may be asked now: not while an update installs, when a newer one found would offer Update
/// beside the install already running.
fn may_check(told: Option<UpdateState>) -> bool {
    !matches!(told, Some(UpdateState::Installing))
}

/// Whether the releases may be asked now: as `may_check`, and not once a version is in place waiting for the restart,
/// which would find that same version again, since the running copy is still the older one.
fn may_ask<R: Runtime>(app: &AppHandle<R>) -> bool {
    let told = *app.state::<Updates>().told.lock().unwrap();
    #[cfg(any(target_os = "windows", test))]
    if in_background::installing(app) {
        return false;
    }
    may_check(told) && installed_by_itself(app).is_none()
}

/// The version installed by itself that the app has not yet restarted into.
fn installed_by_itself<R: Runtime>(_app: &AppHandle<R>) -> Option<String> {
    #[cfg(target_os = "macos")]
    return _app.state::<Updates>().by_itself.lock().unwrap().installed.clone();
    #[cfg(not(target_os = "macos"))]
    None
}

/// Whether the releases are due to be asked by themselves: never asked, or not within `every`.
fn ask_due(last: Option<Instant>, now: Instant, every: Duration) -> bool {
    last.map_or(true, |last| now.duration_since(last) >= every)
}

/// Whether the version the releases name is news: none was found before, or one since released after it. The releases
/// only go up, so any other version than the one held is newer.
fn newly_found(held: Option<&str>, found: &str) -> bool {
    held != Some(found)
}

/// What a release waits on before it installs or restarts by itself.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Wait {
    /// A window of the app is on screen, with the screen unlocked, so the person may be using it.
    OnScreen,
    /// No window is on screen, but not yet for `Timing::away_for`.
    AwayBriefly,
    /// Installing it by itself failed, or would need an administrator's password, within the last `ask_every`.
    Failed,
    /// The page holds it, through holdNewBuild, a request still writing, or an update line that lets no restart happen
    /// while the person is away (restartsWhileAway).
    Held,
    /// The page holds something the person entered.
    Entered,
    /// The page did not say it may restart: a page built before it, one reloading, or one stuck.
    NoAnswer,
    /// Another window of the app than the main one is still open, one a page opened, Settings or one of the app's own, on
    /// screen or hidden. A restart would close it with anything typed in it, and only the main window's page is asked
    /// what would be lost.
    OtherWindow,
    /// The app itself is at work on something (`Site::may_restart`).
    #[cfg(any(target_os = "windows", test))]
    App,
    /// This version's installer was run already, and the app is still on another version.
    #[cfg(any(target_os = "windows", test))]
    Tried,
    /// The person turned updates by themselves off.
    #[cfg(any(target_os = "windows", test))]
    Off,
}

/// What the window does next about a release, when it looks.
#[derive(Debug, PartialEq)]
pub(crate) enum Step {
    Nothing,
    Wait(Wait),
    Install,
    AskPage,
}

/// What the window sees when it looks: how long no window has been on screen (none while one is), a locked screen
/// counting as none, whether a newer
/// version is found or already installed by itself, whether something is under way (an install, a question to the
/// page, a restart, or an install Update started), whether a window but the main one is open, on the Mac alone, and how long ago installing by itself last failed.
pub(crate) struct Look {
    pub(crate) away_for: Option<Duration>,
    pub(crate) found: bool,
    pub(crate) installed: bool,
    pub(crate) busy: bool,
    pub(crate) other_window: bool,
    pub(crate) failed_ago: Option<Duration>,
}

/// Every decision about installing by itself, from what the window sees.
pub(crate) fn next_step(look: &Look, timing: &Timing) -> Step {
    if look.busy || !(look.found || look.installed) {
        return Step::Nothing;
    }
    let Some(away) = look.away_for else { return Step::Wait(Wait::OnScreen) };
    if away < timing.away_for {
        return Step::Wait(Wait::AwayBriefly);
    }
    if look.installed {
        return if look.other_window { Step::Wait(Wait::OtherWindow) } else { Step::AskPage };
    }
    if look.failed_ago.is_some_and(|ago| ago < timing.ask_every) {
        return Step::Wait(Wait::Failed);
    }
    Step::Install
}

/// What the page's answer allows: a restart only on its "yes" with no window on screen.
pub(crate) fn page_allows(answer: Option<&str>, on_screen: bool) -> Result<(), Wait> {
    let [yes, held, entered] = MAY_RESTART_ANSWERS;
    match answer {
        _ if on_screen => Err(Wait::OnScreen),
        Some(answer) if answer == yes => Ok(()),
        Some(answer) if answer == held => Err(Wait::Held),
        Some(answer) if answer == entered => Err(Wait::Entered),
        _ => Err(Wait::NoAnswer),
    }
}

/// Whether to log a wait: one that differs from the last logged, or the same one an `every` later.
fn should_log(last: Option<(Wait, Instant)>, wait: Wait, now: Instant, every: Duration) -> bool {
    match last {
        Some((was, at)) if was == wait => now.duration_since(at) >= every,
        _ => true,
    }
}

/// A span as the log says it: whole minutes, or seconds below a minute or between them.
fn span(duration: Duration) -> String {
    let seconds = duration.as_secs();
    let (count, unit) = if seconds >= 60 && seconds % 60 == 0 { (seconds / 60, "minute") } else { (seconds, "second") };
    format!("{count} {unit}{}", if count == 1 { "" } else { "s" })
}

/// The Mac's words for `version` waiting, `installed` by itself already or not yet, which `wait_line` goes on from.
#[cfg(target_os = "macos")]
fn mac_waits(version: &str, installed: bool) -> String {
    if installed { format!("version {version} is installed and waits to restart") } else { format!("version {version} waits to install by itself") }
}

/// The log's line for a wait, from `waits`, which names the version and what it waits to do.
pub(crate) fn wait_line(wait: Wait, waits: &str, timing: &Timing) -> String {
    match wait {
        Wait::OnScreen => format!("{waits}: a window of the app is on screen"),
        Wait::AwayBriefly => format!("{waits} until no window has been on screen for {}", span(timing.away_for)),
        Wait::Failed => format!("{waits} for the next ask of the releases, or for Update, since installing it by itself did not go through"),
        Wait::Held => format!("{waits}: the page holds it (holdNewBuild, a request still writing, or restartsWhileAway false)"),
        Wait::Entered => format!("{waits}: the page holds something the person entered"),
        Wait::NoAnswer => format!("{waits}: the page did not say it may, as a page on a kit before this never does, so it waits for Update"),
        Wait::OtherWindow => format!("{waits}: another window of the app is still open"),
        #[cfg(any(target_os = "windows", test))]
        Wait::App => format!("{waits}: the app is at work on something that must not be cut short"),
        #[cfg(any(target_os = "windows", test))]
        Wait::Tried => format!("{waits} only for Update, since its installer was run once and the app is still on another version"),
        #[cfg(any(target_os = "windows", test))]
        Wait::Off => format!("{waits} only for Update, since updates by themselves are turned off"),
    }
}

/// Where the menu's update item stands, which its words and whether it can be clicked follow.
#[derive(Debug, PartialEq)]
pub(crate) enum UpdateItem<'a> {
    /// Before anyone has asked, and again once the version offered is withdrawn.
    Check,
    Checking,
    UpToDate(&'a str, &'a str),
    CheckFailed,
    Ready(&'a str),
    Installing(&'a str),
    Failed(&'a str),
    OutsideApp,
}

/// The update item's words, and whether it can be clicked: not while it is checking or installing.
pub(crate) fn update_item_text(item: UpdateItem) -> (String, bool) {
    match item {
        UpdateItem::Check => ("Check for Updates…".into(), true),
        UpdateItem::Checking => ("Checking for Updates…".into(), false),
        UpdateItem::UpToDate(name, version) => (format!("{name} {version} Is Up to Date"), true),
        UpdateItem::CheckFailed => ("Could Not Check for Updates, Try Again".into(), true),
        UpdateItem::Ready(version) => (format!("Update to {version}"), true),
        UpdateItem::Installing(version) => (format!("Updating to {version}…"), false),
        UpdateItem::Failed(version) => (format!("Could Not Update to {version}, Try Again"), true),
        UpdateItem::OutsideApp => ("Updates Only in the Installed App".into(), false),
    }
}

/// The menu's update item, kept so its words can follow the update. AppMenu builds it, or `update_item` for an app that
/// builds its own menu.
pub(crate) struct UpdateMenuItem<R: Runtime>(pub(crate) Mutex<Option<MenuItem<R>>>);

#[cfg(target_os = "macos")]
pub(crate) fn keep_menu_item<R: Runtime>(app: &AppHandle<R>, item: MenuItem<R>) {
    match app.try_state::<UpdateMenuItem<R>>() {
        Some(kept) => *kept.0.lock().unwrap() = Some(item),
        None => {
            app.manage(UpdateMenuItem(Mutex::new(Some(item))));
        }
    }
}

fn show_update_item<R: Runtime>(app: &AppHandle<R>, item: UpdateItem) {
    #[cfg(any(target_os = "windows", test))]
    in_background::item_shows(app, &item);
    let (text, enabled) = update_item_text(item);
    let Some(kept) = app.try_state::<UpdateMenuItem<R>>() else { return };
    // Cloned out of the lock, since the menu is changed on the main thread.
    let item = kept.0.lock().unwrap().clone();
    if let Some(item) = item {
        let _ = item.set_text(text);
        let _ = item.set_enabled(enabled);
    }
}

fn tell_page<R: Runtime>(app: &AppHandle<R>, state: UpdateState) {
    *app.state::<Updates>().told.lock().unwrap() = Some(state);
    if let Some(window) = app.get_webview_window(crate::MAIN) {
        let _ = window.eval(update_script(state));
    }
}

/// The script that tells a page that has just loaded what this window does with Update, and where the update stands if
/// the page has been told anything. Nothing for a build that never asks the releases.
pub(crate) fn page_loaded_script<R: Runtime>(app: &AppHandle<R>) -> Option<String> {
    let updates = app.try_state::<Updates>()?;
    if !updates.ready.load(Ordering::SeqCst) {
        return None;
    }
    let told = *updates.told.lock().unwrap();
    Some(format!("{}{}", update_asks_script(), told.map(update_script).unwrap_or_default()))
}

/// Turns updates on at launch, with `locked` saying whether the Mac's screen is locked, when the app's config asks for them, for the app launched from `program`. Tauri's updater
/// cannot be registered from this plugin's own setup, since Tauri holds its plugins' lock while each sets up, so a
/// thread of its own registers it once the lock is let go, as `AppHandle::plugin`'s own documentation shows.
pub(crate) fn start<R: Runtime>(
    app: &AppHandle<R>,
    program: Option<PathBuf>,
    timing: Timing,
    #[cfg(target_os = "macos")] locked: fn() -> bool,
) {
    app.manage(Updates::new(
        program.clone(),
        timing,
        #[cfg(target_os = "macos")]
        locked,
    ));
    if !configured(app.config()) {
        log::info!("tauri.conf.json has no plugins.updater, so the app does not update itself");
        return;
    }
    if !program.as_deref().is_some_and(installed) {
        log::info!("this build is not the installed app, as a dev run is not, so it never asks the releases for updates");
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || register(&app));
}

/// Registers Tauri's updater, then asks the releases once, since the window may have come forward before it was ready,
/// and on the Mac starts looking whether to install by itself. Until it is registered nothing asks the updater, whose
/// state does not exist before then.
pub(crate) fn register<R: Runtime>(app: &AppHandle<R>) {
    match app.plugin(tauri_plugin_updater::Builder::new().build()) {
        Ok(()) => {
            app.state::<Updates>().ready.store(true, Ordering::SeqCst);
            #[cfg(any(target_os = "windows", test))]
            if in_background::on(app) {
                log::info!("updates are on, asking the releases now, each time the window comes forward and once an hour, and installing a newer version by itself while the window is closed");
                if let Some(window) = app.get_webview_window(crate::MAIN) {
                    let _ = window.eval(update_asks_script());
                }
                check_for_update(app.clone(), false);
                in_background::start_looking(app.clone());
                return;
            }
            #[cfg(target_os = "macos")]
            log::info!("updates are on, asking the releases now, each time the window comes forward and once an hour, and installing a newer version by itself once no window is on screen");
            #[cfg(not(target_os = "macos"))]
            log::info!("updates are on, asking the releases now and each time the window comes forward");
            // A page that loaded before now learns that Update asks the releases.
            if let Some(window) = app.get_webview_window(crate::MAIN) {
                let _ = window.eval(update_asks_script());
            }
            check_for_update(app.clone(), false);
            #[cfg(target_os = "macos")]
            start_looking(app.clone());
        }
        Err(error) => log::warn!("updates are off: Tauri's updater would not start with plugins.updater in tauri.conf.json: {error}"),
    }
}

fn ready<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.try_state::<Updates>().is_some_and(|updates| updates.ready.load(Ordering::SeqCst))
}

/// Tauri's updater builder. On Windows every request it makes, the download's and a redirect's included, goes through the
/// proxy Windows uses for that address (windows_proxy.rs), where Tauri's own reads only one set by address.
fn updater_builder<R: Runtime>(app: &AppHandle<R>) -> tauri_plugin_updater::UpdaterBuilder {
    let builder = app.updater_builder();
    #[cfg(target_os = "windows")]
    let builder = builder.configure_client(|client| client.proxy(reqwest::Proxy::custom(crate::proxy_for_address)));
    builder
}

/// Tauri's updater, putting an update in place of the program the app was launched from.
fn updater<R: Runtime>(app: &AppHandle<R>) -> tauri_plugin_updater::Result<tauri_plugin_updater::Updater> {
    #[cfg(any(target_os = "windows", test))]
    if in_background::on(app) {
        return in_background::updater(app, false);
    }
    let updates = app.state::<Updates>();
    // The update the check returns has no limit of its own, so its download is not cut.
    let builder = updater_builder(app).timeout(updates.timing.check_within);
    match updates.program.as_deref() {
        Some(program) => builder.executable_path(program).build(),
        None => builder.build(),
    }
}

/// Each time the window comes forward it asks the releases, and on the Mac the person is back, so the time with no
/// window on screen starts again.
pub(crate) fn came_forward<R: Runtime>(app: &AppHandle<R>) {
    #[cfg(target_os = "macos")]
    if let Some(updates) = app.try_state::<Updates>() {
        updates.by_itself.lock().unwrap().away_since = None;
    }
    #[cfg(any(target_os = "windows", test))]
    in_background::came_forward(app);
    check_for_update(app.clone(), false);
}

/// Asks the releases whether there is a newer version than this one, and tells the menu and the page if there is.
/// Unless asked from the menu, it does nothing while an ask is under way. It goes on asking once one is found, so a
/// window left open across releases offers the newest, not the first it found.
pub(crate) fn check_for_update<R: Runtime>(app: AppHandle<R>, asked: bool) {
    if !ready(&app) {
        if asked {
            log::info!("Check for Updates chosen, but this build is not the installed app, so it never asks the releases");
            show_update_item(&app, UpdateItem::OutsideApp);
        }
        return;
    }
    if !may_ask(&app) {
        return;
    }
    {
        let updates = app.state::<Updates>();
        if updates.asking.swap(true, Ordering::SeqCst) && !asked {
            return;
        }
        *updates.checked.lock().unwrap() = Some(Instant::now());
    }
    if asked {
        show_update_item(&app, UpdateItem::Checking);
    }
    let check = next_check(&app);
    tauri::async_runtime::spawn(async move {
        let found = match updater(&app) {
            Ok(updater) => updater.check().await,
            Err(error) => Err(error),
        };
        app.state::<Updates>().asking.store(false, Ordering::SeqCst);
        answered(&app, check, asked, found);
    });
}

/// The number of a check that starts now.
pub(crate) fn next_check<R: Runtime>(app: &AppHandle<R>) -> u64 {
    app.state::<Updates>().checks.fetch_add(1, Ordering::SeqCst) + 1
}

/// A check that answered after a later one had: what is offered stays as the later one left it, and a menu that waits on
/// this one says so.
fn answered_late<R: Runtime>(app: &AppHandle<R>, asked: bool) {
    log::info!("a check answered after a later one had, so its answer is left out");
    if !asked {
        return;
    }
    let offered = app.state::<Updates>().found.lock().unwrap().as_ref().map(|update| update.version.clone());
    match offered {
        Some(version) => show_update_item(app, UpdateItem::Ready(&version)),
        None => {
            let info = app.package_info();
            show_update_item(app, UpdateItem::UpToDate(&info.name, &info.version.to_string()));
        }
    }
}

/// What the releases answered to the check of this number.
pub(crate) fn answered<R: Runtime>(app: &AppHandle<R>, check: u64, asked: bool, found: tauri_plugin_updater::Result<Option<Update>>) {
    #[cfg(any(target_os = "windows", test))]
    match &found {
        Ok(_) => in_background::releases_answered(app),
        Err(_) => in_background::releases_unreachable(app),
    }
    let updates = app.state::<Updates>();
    let mut latest = updates.answered.lock().unwrap();
    if found.is_ok() {
        if check < *latest {
            answered_late(app, asked);
            return;
        }
        *latest = check;
    }
    match found {
        Ok(Some(update)) => {
            // Asked again, since an install may have started while the releases answered.
            if !may_ask(app) {
                log::info!("version {} is released, but an update is installing or waits to restart, so it waits", update.version);
                return;
            }
            let version = update.version.clone();
            let newly = {
                let mut held = updates.found.lock().unwrap();
                let newly = newly_found(held.as_ref().map(|held| held.version.as_str()), &version);
                if newly {
                    log::info!("version {version} is released, running {}, offering Update", update.current_version);
                    *held = Some(update);
                }
                newly
            };
            // The menu is changed outside the lock, on the main thread, where install_update and menu_event take it.
            if !newly {
                log::info!("version {version} is still the newest released, already offered");
                if asked {
                    show_update_item(app, UpdateItem::Ready(&version));
                }
                return;
            }
            show_update_item(app, UpdateItem::Ready(&version));
            tell_page(app, UpdateState::Available);
            // A copy that started hidden installs it at once, not at its next look a minute later.
            #[cfg(any(target_os = "windows", test))]
            in_background::look(app);
        }
        Ok(None) => {
            log::info!("no newer version is released");
            let withdrawn = match withdraw(app) {
                Offer::UnderWay => {
                    log::info!("an update is installing or waits to restart, so it is left as it is");
                    return;
                }
                Offer::Withdrawn(version) => {
                    log::info!("version {version} is no longer released, so it is no longer offered");
                    true
                }
                Offer::None => false,
            };
            if asked {
                let info = app.package_info();
                show_update_item(app, UpdateItem::UpToDate(&info.name, &info.version.to_string()));
            } else if withdrawn {
                show_update_item(app, UpdateItem::Check);
            }
            if withdrawn {
                if let Some(window) = app.get_webview_window(crate::MAIN) {
                    let _ = window.eval(no_update_script());
                }
            }
        }
        Err(error) => {
            log::info!("could not ask the releases for a newer version: {error}");
            if asked {
                show_update_item(app, UpdateItem::CheckFailed);
            }
        }
    }
}

/// What became of the version offered once the releases name no newer one.
enum Offer {
    None,
    Withdrawn(String),
    /// It is installing, or in place already, which nothing takes back.
    UnderWay,
}

/// Takes back the version found, so the menu, the page and installing by itself offer it no more, unless it is already
/// installing or in place.
fn withdraw<R: Runtime>(app: &AppHandle<R>) -> Offer {
    if !may_ask(app) {
        return Offer::UnderWay;
    }
    let updates = app.state::<Updates>();
    // Decided under the lock every install on the Mac starts under, so none starts in between.
    #[cfg(target_os = "macos")]
    let by_itself = updates.by_itself.lock().unwrap();
    #[cfg(target_os = "macos")]
    if by_itself.under_way() {
        return Offer::UnderWay;
    }
    let Some(update) = updates.found.lock().unwrap().take() else { return Offer::None };
    *updates.told.lock().unwrap() = None;
    Offer::Withdrawn(update.version)
}

/// Update, from the menu or the page: restarts into a version already installed by itself; restarts once one being
/// installed by itself is in place; installs the newer version found; and with none found asks the releases now,
/// installing what they name and otherwise reloading the page, since the page's Update for a newer deploy comes here.
pub(crate) fn install_update<R: Runtime>(app: AppHandle<R>) {
    #[cfg(any(target_os = "windows", test))]
    if in_background::takes_update(&app) {
        in_background::pressed(&app);
        return;
    }
    #[cfg(target_os = "macos")]
    {
        let updates = app.state::<Updates>();
        let mut by_itself = updates.by_itself.lock().unwrap();
        if by_itself.restarting {
            log::info!("Update asked for while the app restarts; ignored");
            return;
        }
        if let Some(version) = by_itself.installed.clone() {
            by_itself.restarting = true;
            drop(by_itself);
            log::info!("Update asked for with version {version} installed, restarting into it");
            restart(&app, false);
            return;
        }
    }
    let found = app.state::<Updates>().found.lock().unwrap().clone();
    match found {
        Some(update) => install_found(app, update),
        None => ask_then_install(app),
    }
}

/// Update with no newer version found: asks the releases now and installs what they name, or reloads the page.
fn ask_then_install<R: Runtime>(app: AppHandle<R>) {
    if !ready(&app) || !may_ask(&app) {
        log::info!("Update asked for with no newer version found, and this build does not ask the releases now, reloading the page");
        reload_page(&app);
        return;
    }
    log::info!("Update asked for before a newer version was found, asking the releases now");
    tauri::async_runtime::spawn(async move {
        let found = match updater(&app) {
            Ok(updater) => updater.check().await,
            Err(error) => Err(error),
        };
        match found {
            Ok(Some(update)) => {
                log::info!("version {} is released, running {}, installing it for Update", update.version, update.current_version);
                *app.state::<Updates>().found.lock().unwrap() = Some(update.clone());
                show_update_item(&app, UpdateItem::Ready(&update.version));
                install_found(app, update);
            }
            Ok(None) => {
                log::info!("no newer version is released, so Update reloads the page for the site's newer deploy");
                reload_page(&app);
            }
            Err(error) => {
                log::info!("could not ask the releases for a newer version ({error}), so Update reloads the page for the site's newer deploy");
                reload_page(&app);
            }
        }
    });
}

fn reload_page<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window(crate::MAIN) {
        let _ = window.reload();
    }
}

/// Downloads the newer version found, checks its signature against the public key in tauri.conf.json, puts it in place
/// of this app and restarts into it, in front. The page is told it is installing, and that it failed if it does.
fn install_found<R: Runtime>(app: AppHandle<R>, update: Update) {
    // Decided under the lock installing by itself takes, so the two never both download.
    #[cfg(target_os = "macos")]
    {
        let updates = app.state::<Updates>();
        let mut by_itself = updates.by_itself.lock().unwrap();
        if by_itself.restarting {
            log::info!("Update asked for while the app restarts; ignored");
            return;
        }
        // Put in place by itself just now: restart into it.
        if by_itself.installed.is_some() {
            by_itself.restarting = true;
            drop(by_itself);
            log::info!("Update asked for with version {} installed, restarting into it", update.version);
            restart(&app, false);
            return;
        }
        if by_itself.installing {
            by_itself.pressed = true;
            drop(by_itself);
            log::info!("Update asked for while version {} installs by itself, restarting into it once it is in place", update.version);
            show_update_item(&app, UpdateItem::Installing(&update.version));
            tell_page(&app, UpdateState::Installing);
            return;
        }
        if std::mem::replace(&mut by_itself.pressed_install, true) {
            log::info!("Update asked for while version {} installs; ignored", update.version);
            return;
        }
    }
    #[cfg(not(target_os = "macos"))]
    if *app.state::<Updates>().told.lock().unwrap() == Some(UpdateState::Installing) {
        log::info!("Update asked for while version {} installs; ignored", update.version);
        return;
    }
    log::info!("Update asked for, installing version {}", update.version);
    show_update_item(&app, UpdateItem::Installing(&update.version));
    tell_page(&app, UpdateState::Installing);
    tauri::async_runtime::spawn(async move {
        #[cfg(target_os = "windows")]
        log::info!("downloading version {}; Windows then runs its installer, this copy ends and the app opens again", update.version);
        match update.download_and_install(|_, _| {}, || {}).await {
            // On Windows Tauri's updater ends the app once the installer starts, so this is the Mac's alone.
            #[cfg(target_os = "macos")]
            Ok(()) => {
                // The app quits and opens again through macOS once it has, so the newer version comes back in front
                // as itself and in the Dock icon the person pinned (relaunch.rs).
                log::info!("version {} installed, restarting into it", update.version);
                app.state::<Updates>().by_itself.lock().unwrap().restarting = true;
                restart(&app, false);
            }
            #[cfg(not(target_os = "macos"))]
            Ok(()) => log::warn!("version {} installed, but the app did not end for its installer", update.version),
            Err(error) => {
                log::warn!("version {} could not be installed: {error}", update.version);
                #[cfg(target_os = "macos")]
                {
                    app.state::<Updates>().by_itself.lock().unwrap().pressed_install = false;
                }
                show_update_item(&app, UpdateItem::Failed(&update.version));
                tell_page(&app, UpdateState::Failed);
            }
        }
    });
}

/// Restarts into the version in place, on the page the window is on: in front for Update, or `quiet`, in the background
/// with the window as it is now, closed or open behind the lock.
#[cfg(target_os = "macos")]
fn restart<R: Runtime>(app: &AppHandle<R>, quiet: bool) {
    let program = app.state::<Updates>().program.clone();
    relaunch::request(app, program.as_deref(), crate::relaunch_from_here(app, quiet));
}

/// Looks every `Timing::look_every` whether to ask the releases or install by itself, for as long as the app runs.
#[cfg(target_os = "macos")]
fn start_looking<R: Runtime>(app: AppHandle<R>) {
    let every = app.state::<Updates>().timing.look_every;
    std::thread::spawn(move || loop {
        std::thread::sleep(every);
        look(&app);
    });
}

/// Whether any window of the app is on screen where someone can see it: the screen is unlocked and a window shows.
#[cfg(target_os = "macos")]
fn on_screen<R: Runtime>(app: &AppHandle<R>) -> bool {
    !(app.state::<Updates>().locked)() && app.webview_windows().values().any(shows)
}

/// Whether `window` is shown and not minimized, behind the lock or not. A window of a hidden app (⌘H) is not visible.
#[cfg(target_os = "macos")]
pub(crate) fn shows<R: Runtime>(window: &tauri::WebviewWindow<R>) -> bool {
    window.is_visible().unwrap_or(true) && !window.is_minimized().unwrap_or(false)
}

/// Whether any window but the main one is open, on screen or not.
#[cfg(target_os = "macos")]
fn other_window<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.webview_windows().keys().any(|label| label != crate::MAIN)
}

/// One look: asks the releases once an hour, notes since when no window has been on screen, and takes the next step
/// toward installing by itself, logging what it waits on.
#[cfg(target_os = "macos")]
pub(crate) fn look<R: Runtime>(app: &AppHandle<R>) {
    let now = Instant::now();
    let on_screen = on_screen(app);
    let updates = app.state::<Updates>();
    if ask_due(*updates.checked.lock().unwrap(), now, updates.timing.ask_every) {
        check_for_update(app.clone(), false);
    }
    let found = updates.found.lock().unwrap().as_ref().map(|update| update.version.clone());
    let step = {
        let mut by_itself = updates.by_itself.lock().unwrap();
        if on_screen {
            by_itself.away_since = None;
        } else if by_itself.away_since.is_none() {
            by_itself.away_since = Some(now);
        }
        let look = Look {
            away_for: by_itself.away_since.map(|since| now.duration_since(since)),
            found: found.is_some(),
            installed: by_itself.installed.is_some(),
            busy: by_itself.installing || by_itself.asking_page || by_itself.restarting || by_itself.pressed_install,
            other_window: other_window(app),
            failed_ago: by_itself.failed_at.map(|at| now.duration_since(at)),
        };
        let step = next_step(&look, &updates.timing);
        match step {
            Step::Wait(wait) => {
                if should_log(by_itself.waiting, wait, now, updates.timing.ask_every) {
                    by_itself.waiting = Some((wait, now));
                    let version = by_itself.installed.clone().or(found.clone()).unwrap_or_default();
                    log::info!("{}", wait_line(wait, &mac_waits(&version, look.installed), &updates.timing));
                }
            }
            Step::Install => by_itself.installing = true,
            Step::AskPage => by_itself.asking_page = true,
            Step::Nothing => {}
        }
        step
    };
    match step {
        Step::Install => install_by_itself(app),
        Step::AskPage => ask_page(app),
        Step::Wait(_) | Step::Nothing => {}
    }
}

/// Whether the app can write `folder`, as putting an update in place of the app needs of both the app bundle and the
/// folder it is in: otherwise Tauri's updater asks for an administrator's password, which nobody is there to give. It
/// writes and removes a file of its own there, so nothing is left behind.
#[cfg(target_os = "macos")]
fn writable(folder: &Path) -> bool {
    let probe = folder.join(format!(".app-kit-update-check-{}", std::process::id()));
    match std::fs::OpenOptions::new().write(true).create_new(true).open(&probe) {
        Ok(_) => {
            let _ = std::fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

/// Downloads the newer version found and puts it in place, telling the page and the menu nothing unless it fails or
/// Update was pressed meanwhile. Once it is in place the app restarts into it at the next look the page allows.
#[cfg(target_os = "macos")]
fn install_by_itself<R: Runtime>(app: &AppHandle<R>) {
    let updates = app.state::<Updates>();
    let found = updates.found.lock().unwrap().clone();
    let Some(update) = found else {
        updates.by_itself.lock().unwrap().installing = false;
        return;
    };
    let bundle = updates.program.as_deref().and_then(relaunch::bundle_of);
    let blocked = bundle.as_deref().is_some_and(|bundle| !writable(bundle) || bundle.parent().is_some_and(|folder| !writable(folder)));
    if blocked {
        log::info!(
            "version {} waits for Update: the app, or the folder it is in, cannot be written without an administrator's password, which nobody is there to give",
            update.version
        );
        let mut by_itself = updates.by_itself.lock().unwrap();
        by_itself.installing = false;
        by_itself.failed_at = Some(Instant::now());
        return;
    }
    let locked = if (updates.locked)() { " (the screen is locked)" } else { "" };
    log::info!("no window has been on screen for {}{locked}, installing version {} by itself", span(updates.timing.away_for), update.version);
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let result = match update.download(|_, _| {}, || {}).await {
            Ok(bytes) => {
                // Looked at again, since the person may have opened a window, or unlocked the screen, while it downloaded: then it waits, unless
                // they pressed Update meanwhile. on_screen asks the main thread, so it is read before the lock is taken.
                let shown = on_screen(&app);
                let waits = {
                    let updates = app.state::<Updates>();
                    let mut by_itself = updates.by_itself.lock().unwrap();
                    let waits = shown && !by_itself.pressed;
                    if waits {
                        by_itself.installing = false;
                    }
                    waits
                };
                if waits {
                    log::info!(
                        "version {} downloaded, but a window of the app came on screen meanwhile, so it waits to install by itself",
                        update.version
                    );
                    return;
                }
                update.install(bytes)
            }
            Err(error) => Err(error),
        };
        let updates = app.state::<Updates>();
        let pressed = {
            let mut by_itself = updates.by_itself.lock().unwrap();
            by_itself.installing = false;
            match &result {
                Ok(()) => by_itself.installed = Some(update.version.clone()),
                Err(_) => by_itself.failed_at = Some(Instant::now()),
            }
            let pressed = std::mem::take(&mut by_itself.pressed);
            if result.is_ok() && pressed {
                by_itself.restarting = true;
            }
            pressed
        };
        match result {
            Ok(()) => {
                *updates.found.lock().unwrap() = None;
                if pressed {
                    log::info!("version {} installed, restarting into it for Update", update.version);
                    restart(&app, false);
                } else {
                    log::info!("version {} installed by itself; it restarts into it once no window is on screen and the page says nothing would be lost", update.version);
                    look(&app);
                }
            }
            Err(error) => {
                log::warn!("version {} could not be installed by itself: {error}", update.version);
                show_update_item(&app, UpdateItem::Failed(&update.version));
                tell_page(&app, UpdateState::Failed);
            }
        }
    });
}

/// The script that asks the page whether a restart would lose anything. A page with no answer says "unknown".
fn may_restart_script() -> String {
    format!("typeof window.{MAY_RESTART} === 'function' ? String(window.{MAY_RESTART}()) : 'unknown'")
}

/// What the page answers when asked whether a restart would lose anything, waiting up to `PAGE_ANSWERS_WITHIN` for it:
/// never called on the main thread, where the page's answer arrives.
pub(crate) fn page_answer<R: Runtime>(app: &AppHandle<R>) -> Option<String> {
    let window = app.get_webview_window(crate::MAIN)?;
    let (sent, answer) = std::sync::mpsc::channel::<String>();
    let sent = Mutex::new(Some(sent));
    window
        .eval_with_callback(may_restart_script(), move |answer| {
            if let Some(sent) = sent.lock().unwrap().take() {
                let _ = sent.send(answer);
            }
        })
        .ok()?;
    // The answer comes back as JSON, a string in quotes.
    answer.recv_timeout(PAGE_ANSWERS_WITHIN).ok().and_then(|answer| serde_json::from_str::<String>(&answer).ok())
}

/// Asks the page whether a restart would lose anything; its answer goes to `page_answered`.
#[cfg(target_os = "macos")]
fn ask_page<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    std::thread::spawn(move || page_answered(&app, page_answer(&app).as_deref()));
}

/// Restarts quietly on the page's "yes" with no window on screen and none but the main one open, or logs what it waits
/// on.
#[cfg(target_os = "macos")]
fn page_answered<R: Runtime>(app: &AppHandle<R>, answer: Option<&str>) {
    let now = Instant::now();
    let on_screen = on_screen(app);
    let updates = app.state::<Updates>();
    let mut by_itself = updates.by_itself.lock().unwrap();
    by_itself.asking_page = false;
    let Some(version) = by_itself.installed.clone() else { return };
    if by_itself.restarting {
        return;
    }
    // Looked at again, since the page may have opened one while it was asked.
    let allowed = page_allows(answer, on_screen).and_then(|()| if other_window(app) { Err(Wait::OtherWindow) } else { Ok(()) });
    match allowed {
        Ok(()) => {
            by_itself.restarting = true;
            drop(by_itself);
            log::info!("restarting into version {version} quietly: no window is on screen and the page says nothing would be lost");
            restart(app, true);
        }
        Err(wait) => {
            if on_screen {
                by_itself.away_since = None;
            }
            if should_log(by_itself.waiting, wait, now, updates.timing.ask_every) {
                by_itself.waiting = Some((wait, now));
                log::info!("{}", wait_line(wait, &mac_waits(&version, true), &updates.timing));
            }
        }
    }
}

/// The menu's update item: a version already found is installed; otherwise the releases are asked now.
#[cfg(target_os = "macos")]
pub(crate) fn menu_event<R: Runtime>(app: &AppHandle<R>, id: &str) {
    if id != UPDATE_ITEM {
        return;
    }
    let found = app.try_state::<Updates>().is_some_and(|updates| updates.found.lock().unwrap().is_some());
    if found || installed_by_itself(app).is_some() {
        install_update(app.clone());
    } else {
        check_for_update(app.clone(), true);
    }
}

/// Whether nothing holds the version found, as the main thread needs while the menu changes.
#[cfg(test)]
pub(crate) fn found_is_free<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.state::<Updates>().found.try_lock().is_ok()
}

/// Whether an answer of the releases is being taken, which holds off every other until the menu and the page show it.
#[cfg(test)]
pub(crate) fn takes_an_answer<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.state::<Updates>().answered.try_lock().is_err()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_program_inside_an_app_bundle_asks_for_updates() {
        assert!(in_app_bundle(Path::new("/Applications/Example App.app/Contents/MacOS/example")));
        assert!(in_app_bundle(Path::new("/Volumes/Apps/Example.app/Contents/MacOS/example")));
        assert!(!in_app_bundle(Path::new("/work/example/src-tauri/target/debug/example")));
        assert!(!in_app_bundle(Path::new("/work/Contents/MacOS/example")));
        assert!(!in_app_bundle(Path::new("example")));
    }

    #[test]
    fn on_windows_only_a_program_beside_the_installers_uninstaller_asks_for_updates() {
        let folder = std::env::temp_dir().join(format!("app-kit-installed-{}", std::process::id()));
        let installed = folder.join("Example App");
        let built = folder.join("src-tauri/target/release");
        std::fs::create_dir_all(&installed).unwrap();
        std::fs::create_dir_all(&built).unwrap();
        std::fs::write(installed.join("uninstall.exe"), b"").unwrap();
        // A folder named uninstall.exe is not the installer's uninstaller.
        std::fs::create_dir_all(built.join("bundle/uninstall.exe")).unwrap();
        assert!(installed_by_windows_installer(&installed.join("example.exe")));
        assert!(!installed_by_windows_installer(&built.join("example.exe")));
        assert!(!installed_by_windows_installer(&built.join("bundle/example.exe")));
        assert!(!installed_by_windows_installer(Path::new("example.exe")));
        let _ = std::fs::remove_dir_all(&folder);
    }

    #[test]
    fn only_the_apps_own_update_link_installs() {
        let url = |s: &str| s.parse::<Url>().unwrap();
        assert!(is_update_link(&url("com.example.app://update"), Some("com.example.app")));
        assert!(!is_update_link(&url("com.example.app://update"), None));
        assert!(!is_update_link(&url("other.app://update"), Some("com.example.app")));
        assert!(!is_update_link(&url("com.example.app://restart"), Some("com.example.app")));
        assert!(!is_update_link(&url("https://update/"), Some("com.example.app")));
    }

    #[test]
    fn the_page_is_told_by_a_flag_it_can_read_late_and_an_event() {
        assert_eq!(
            update_script(UpdateState::Available),
            r#"window.__APP_KIT_UPDATE__ = "available"; window.dispatchEvent(new Event("app-kit-update"));"#
        );
        assert!(update_script(UpdateState::Installing).contains(r#"= "installing";"#));
        assert!(update_script(UpdateState::Failed).contains(r#"= "failed";"#));
    }

    #[test]
    fn the_update_item_says_where_an_update_stands_and_is_clickable_unless_one_is_under_way() {
        let says = |item| update_item_text(item);
        assert_eq!(says(UpdateItem::Check), ("Check for Updates…".to_string(), true));
        assert_eq!(says(UpdateItem::Checking), ("Checking for Updates…".to_string(), false));
        assert_eq!(says(UpdateItem::UpToDate("Example", "0.1.3")), ("Example 0.1.3 Is Up to Date".to_string(), true));
        assert_eq!(says(UpdateItem::CheckFailed), ("Could Not Check for Updates, Try Again".to_string(), true));
        assert_eq!(says(UpdateItem::Ready("0.1.4")), ("Update to 0.1.4".to_string(), true));
        assert_eq!(says(UpdateItem::Installing("0.1.4")), ("Updating to 0.1.4…".to_string(), false));
        assert_eq!(says(UpdateItem::Failed("0.1.4")), ("Could Not Update to 0.1.4, Try Again".to_string(), true));
        assert_eq!(says(UpdateItem::OutsideApp), ("Updates Only in the Installed App".to_string(), false));
    }

    #[test]
    fn the_releases_are_asked_by_themselves_once_an_hour_and_never_while_an_update_installs() {
        let now = Instant::now();
        let hour = Duration::from_secs(60 * 60);
        assert!(ask_due(None, now, hour));
        assert!(!ask_due(Some(now), now + Duration::from_secs(59 * 60), hour));
        assert!(ask_due(Some(now), now + hour, hour));
        assert!(may_check(None));
        assert!(may_check(Some(UpdateState::Available)));
        assert!(may_check(Some(UpdateState::Failed)));
        assert!(!may_check(Some(UpdateState::Installing)));
    }

    #[cfg(target_os = "macos")]
    fn look(away_for: Option<u64>, found: bool, installed: bool, busy: bool, failed_ago: Option<u64>) -> Step {
        let minutes = |m: u64| Duration::from_secs(m * 60);
        next_step(
            &Look { away_for: away_for.map(minutes), found, installed, busy, other_window: false, failed_ago: failed_ago.map(minutes) },
            &TIMING,
        )
    }

    // A popup or a Settings window, shown or hidden: the release still goes in place, and only the restart waits.
    #[cfg(target_os = "macos")]
    #[test]
    fn a_release_in_place_waits_to_restart_while_another_window_is_open() {
        let away = Some(TIMING.away_for);
        let look = |installed: bool, other_window: bool| next_step(&Look { away_for: away, found: !installed, installed, busy: false, other_window, failed_ago: None }, &TIMING);
        assert_eq!(look(true, true), Step::Wait(Wait::OtherWindow));
        assert_eq!(look(true, false), Step::AskPage);
        assert_eq!(look(false, true), Step::Install);
        assert_eq!(wait_line(Wait::OtherWindow, &mac_waits("0.2.0", true), &TIMING), "version 0.2.0 is installed and waits to restart: another window of the app is still open");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_release_installs_by_itself_only_after_five_minutes_with_no_window_on_screen() {
        // Nothing found, or something already under way: nothing to do, and nothing to log.
        assert_eq!(look(Some(60), false, false, false, None), Step::Nothing);
        assert_eq!(look(Some(60), true, false, true, None), Step::Nothing);
        // A window on screen, or gone for less than five minutes: it waits.
        assert_eq!(look(None, true, false, false, None), Step::Wait(Wait::OnScreen));
        assert_eq!(look(Some(4), true, false, false, None), Step::Wait(Wait::AwayBriefly));
        assert_eq!(look(Some(5), true, false, false, None), Step::Install);
        // A failed install by itself is tried again only once the hour after it is out.
        assert_eq!(look(Some(30), true, false, false, Some(59)), Step::Wait(Wait::Failed));
        assert_eq!(look(Some(30), true, false, false, Some(60)), Step::Install);
        // Once in place, the page is asked, never a second download; a window back on screen still waits.
        assert_eq!(look(Some(5), false, true, false, None), Step::AskPage);
        assert_eq!(look(Some(5), true, true, false, Some(1)), Step::AskPage);
        assert_eq!(look(None, false, true, false, None), Step::Wait(Wait::OnScreen));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn only_the_pages_yes_with_no_window_on_screen_restarts() {
        assert_eq!(page_allows(Some("yes"), false), Ok(()));
        assert_eq!(page_allows(Some("yes"), true), Err(Wait::OnScreen));
        assert_eq!(page_allows(Some("held"), false), Err(Wait::Held));
        assert_eq!(page_allows(Some("entered"), false), Err(Wait::Entered));
        // A page on an older kit, one reloading or stuck: no.
        assert_eq!(page_allows(Some("unknown"), false), Err(Wait::NoAnswer));
        assert_eq!(page_allows(None, false), Err(Wait::NoAnswer));
        assert_eq!(MAY_RESTART_ANSWERS, ["yes", "held", "entered"]);
        assert_eq!(may_restart_script(), "typeof window.__APP_KIT_MAY_RESTART__ === 'function' ? String(window.__APP_KIT_MAY_RESTART__()) : 'unknown'");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn each_wait_is_logged_once_then_once_an_hour_and_says_what_it_waits_on() {
        let now = Instant::now();
        let hour = Duration::from_secs(60 * 60);
        assert!(should_log(None, Wait::OnScreen, now, hour));
        assert!(!should_log(Some((Wait::OnScreen, now)), Wait::OnScreen, now + Duration::from_secs(60), hour));
        assert!(should_log(Some((Wait::OnScreen, now)), Wait::Held, now + Duration::from_secs(60), hour));
        assert!(should_log(Some((Wait::Held, now)), Wait::Held, now + hour, hour));
        assert_eq!(wait_line(Wait::OnScreen, &mac_waits("0.2.0", false), &TIMING), "version 0.2.0 waits to install by itself: a window of the app is on screen");
        assert_eq!(wait_line(Wait::AwayBriefly, &mac_waits("0.2.0", false), &TIMING), "version 0.2.0 waits to install by itself until no window has been on screen for 5 minutes");
        assert_eq!(wait_line(Wait::Held, &mac_waits("0.2.0", true), &TIMING), "version 0.2.0 is installed and waits to restart: the page holds it (holdNewBuild, a request still writing, or restartsWhileAway false)");
        assert_eq!(span(Duration::from_secs(60)), "1 minute");
        assert_eq!(span(Duration::from_secs(90)), "90 seconds");
        assert_eq!(span(Duration::from_secs(1)), "1 second");
    }

    #[test]
    fn a_version_released_after_the_one_found_replaces_it_and_the_same_one_is_not_offered_again() {
        assert!(newly_found(None, "0.1.4"));
        assert!(!newly_found(Some("0.1.4"), "0.1.4"));
        assert!(newly_found(Some("0.1.4"), "0.1.5"));
    }
}

/// The window against a releases feed this test serves on a local port, holding a release signed as `tauri build` signs
/// one: the minisign signature of the archive, its trusted comment naming the version, base64-encoded, and the public
/// key the same way. The feed's latest.json is the one `app-kit mac release` writes (test/fixtures/mac-release/).
#[cfg(test)]
pub(crate) mod feed {
    use super::*;
    use base64::Engine;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::atomic::AtomicUsize;
    use std::sync::Arc;
    use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};

    pub(crate) const VERSION: &str = "0.2.0";
    pub(crate) const ARCHIVE: &[u8] = b"the bytes of Example.app.tar.gz";

    pub(crate) struct Key {
        pub(crate) public: String,
        secret: minisign::SecretKey,
    }

    pub(crate) fn key() -> Key {
        let pair = minisign::KeyPair::generate_unencrypted_keypair().unwrap();
        let public = base64::engine::general_purpose::STANDARD.encode(pair.pk.to_box().unwrap().into_string());
        Key { public, secret: pair.sk }
    }

    /// The `.sig` file's contents, as the Tauri command-line tool writes them.
    pub(crate) fn signature(key: &Key, data: &[u8], version: &str) -> String {
        let comment = format!("timestamp:1791649051\tfile:Example.app.tar.gz\tversion:{version}");
        let signed = minisign::sign(None, &key.secret, data, Some(&comment), Some("signature from tauri secret key")).unwrap();
        base64::engine::general_purpose::STANDARD.encode(signed.into_string())
    }

    /// Serves latest.json and the archive at a local address until the test process ends; returns the feed's address.
    fn serve(signature: String) -> String {
        serve_counting(signature, Arc::default())
    }

    /// As `serve`, counting each time the archive is downloaded.
    pub(crate) fn serve_counting(signature: String, downloads: Arc<AtomicUsize>) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        let fixture = include_str!("../../../../test/fixtures/mac-release/latest.json");
        let latest = fixture
            .replace("{version}", VERSION)
            .replace("{pub_date}", "2026-11-05T12:00:00Z")
            .replace("{signature}", &signature)
            .replace("{url}", &format!("{address}/Example.app.tar.gz"));
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { continue };
                let mut request = Vec::new();
                let mut chunk = [0u8; 1024];
                while !request.windows(4).any(|w| w == b"\r\n\r\n") {
                    match stream.read(&mut chunk) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => request.extend_from_slice(&chunk[..n]),
                    }
                }
                let body: &[u8] = if request.starts_with(b"GET /latest.json") {
                    latest.as_bytes()
                } else {
                    downloads.fetch_add(1, Ordering::SeqCst);
                    ARCHIVE
                };
                let head = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                let _ = stream.write_all(head.as_bytes()).and_then(|()| stream.write_all(body));
            }
        });
        address
    }

    /// Takes each connection and never answers, until the test process ends; returns its address.
    pub(crate) fn serve_silence() -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            let _held: Vec<_> = listener.incoming().collect();
        });
        address
    }

    /// A mock app on the window plugin, with `updater` as its tauri.conf.json's plugins.updater when given.
    fn app(updater: Option<serde_json::Value>) -> tauri::App<MockRuntime> {
        app_on(crate::Site::new("https://app.example.com".parse().unwrap()).scheme("com.example.app"), updater)
    }

    fn app_on(site: crate::Site, updater: Option<serde_json::Value>) -> tauri::App<MockRuntime> {
        let mut context = mock_context(noop_assets());
        if let Some(updater) = updater {
            context.config_mut().plugins.0.insert("updater".into(), updater);
        }
        mock_builder().plugin(tauri_plugin_opener::init()).plugin(site.plugin()).build(context).unwrap()
    }

    pub(crate) fn updater_config(public: &str, address: &str) -> serde_json::Value {
        serde_json::json!({
            "pubkey": public,
            "endpoints": [format!("{address}/latest.json")],
            "dangerousInsecureTransportProtocol": true,
            "requireSignedVersion": true,
        })
    }

    /// Waits for the releases' answer, the fact the check ends on, failing after a minute rather than hanging.
    fn wait_for_answer(app: &tauri::App<MockRuntime>) -> Option<Update> {
        let updates = app.state::<Updates>();
        for _ in 0..6000 {
            if let Some(found) = updates.found.lock().unwrap().clone() {
                return Some(found);
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        None
    }

    /// Waits for the page to be told where the update stands, which `answered` does after it sets the menu's words,
    /// failing after a minute rather than hanging.
    fn wait_for_page(app: &tauri::App<MockRuntime>) -> Option<UpdateState> {
        let updates = app.state::<Updates>();
        for _ in 0..6000 {
            if let Some(told) = *updates.told.lock().unwrap() {
                return Some(told);
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        None
    }

    #[test]
    fn a_release_in_the_feed_is_found_offered_to_the_page_and_the_menu_and_downloads_with_its_signature_checked() {
        let key = key();
        let address = serve(signature(&key, ARCHIVE, VERSION));
        let app = app(Some(updater_config(&key.public, &address)));
        // The menu's update item, as AppMenu builds it, before anyone has asked.
        let item = crate::menu::update_item(app.handle()).unwrap();
        assert_eq!(item.text().unwrap(), "Check for Updates…");
        // The test program is not inside an app bundle, so the plugin's own start left updates off.
        assert!(!ready(app.handle()));
        register(app.handle());
        assert!(ready(app.handle()));
        let found = wait_for_answer(&app).expect("the check at registration found the release");
        assert_eq!(found.version, VERSION);
        assert_eq!(found.current_version, "0.1.0");
        // The minute is for the check alone: the download has no limit.
        assert_eq!(found.timeout, None);
        let told = wait_for_page(&app).expect("the page was told the release was found");
        assert_eq!(told, UpdateState::Available);
        // The page learns that Update asks the releases, and where the update stands.
        assert_eq!(page_loaded_script(app.handle()), Some(format!("{}{}", update_asks_script(), update_script(UpdateState::Available))));
        // Found in the background, with nobody asking: the menu offers the version, and choosing it installs it.
        assert_eq!(item.text().unwrap(), format!("Update to {VERSION}"));
        assert!(item.is_enabled().unwrap());
        let downloaded = tauri::async_runtime::block_on(found.download(|_, _| {}, || {}));
        assert_eq!(downloaded.unwrap(), ARCHIVE);
    }

    /// An app that has found and offered `VERSION`, with its menu item.
    #[cfg(target_os = "macos")]
    fn offering() -> (tauri::App<MockRuntime>, MenuItem<MockRuntime>) {
        let key = key();
        let address = serve(signature(&key, ARCHIVE, VERSION));
        let app = app(Some(updater_config(&key.public, &address)));
        let item = crate::menu::update_item(app.handle()).unwrap();
        register(app.handle());
        wait_for_page(&app).expect("the page was told the release was found");
        assert_eq!(item.text().unwrap(), format!("Update to {VERSION}"));
        (app, item)
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_release_withdrawn_is_offered_no_more_in_the_menu_on_the_page_or_by_itself() {
        for (asked, says) in [(false, "Check for Updates…"), (true, " 0.1.0 Is Up to Date")] {
            let (app, item) = offering();
            answered(app.handle(), next_check(app.handle()), asked, Ok(None));
            assert!(item.text().unwrap().ends_with(says), "{}", item.text().unwrap());
            assert!(item.is_enabled().unwrap());
            let updates = app.state::<Updates>();
            // What installs by itself takes only this.
            assert!(updates.found.lock().unwrap().is_none());
            // A page that loads now is told only that Update asks the releases.
            assert_eq!(page_loaded_script(app.handle()), Some(update_asks_script()));
        }
        assert_eq!(no_update_script(), r#"delete window.__APP_KIT_UPDATE__; window.dispatchEvent(new Event("app-kit-update"));"#);
    }

    // The menu's words are the last thing a check changes, so a check that ended reads as one that failed there.
    #[cfg(target_os = "macos")]
    #[test]
    fn a_check_the_releases_never_answer_gives_up_and_can_be_tried_again() {
        assert_eq!(TIMING.check_within, Duration::from_secs(60));
        let site = crate::Site::new("https://app.example.com".parse().unwrap()).update_test(crate::UpdateTest {
            program: "example".into(),
            opener: "example".into(),
            look_every: TIMING.look_every,
            away_for: TIMING.away_for,
            ask_every: TIMING.ask_every,
            check_within: Duration::from_millis(100),
            locked: || false,
        });
        let app = app_on(site, Some(updater_config(&key().public, &serve_silence())));
        let item = crate::menu::update_item(app.handle()).unwrap();
        app.handle().plugin(tauri_plugin_updater::Builder::new().build()).unwrap();
        app.state::<Updates>().ready.store(true, Ordering::SeqCst);
        let checking = "Checking for Updates…";
        // Chosen twice: the second is asked only once the first has given up.
        for time in ["first", "second"] {
            check_for_update(app.handle().clone(), true);
            for _ in 0..6000 {
                if item.text().unwrap() != checking {
                    break;
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            assert_eq!(item.text().unwrap(), "Could Not Check for Updates, Try Again", "the {time} check");
            assert!(item.is_enabled().unwrap());
            assert!(!app.state::<Updates>().asking.load(Ordering::SeqCst));
        }
    }

    // One under way when another is chosen from the menu can answer last.
    #[cfg(target_os = "macos")]
    #[test]
    fn a_check_that_answers_after_a_later_one_changes_nothing() {
        let (app, item) = offering();
        let updates = app.state::<Updates>();
        let version = || updates.found.lock().unwrap().as_ref().map(|found| found.version.clone());
        let (first, second, third) = (next_check(app.handle()), next_check(app.handle()), next_check(app.handle()));
        let release = updates.found.lock().unwrap().clone();

        // Asked before the release, answered after the check that found it.
        answered(app.handle(), second, false, Ok(release.clone()));
        for asked in [false, true] {
            answered(app.handle(), first, asked, Ok(None));
            assert_eq!(version().as_deref(), Some(VERSION), "asked {asked}");
            assert_eq!(item.text().unwrap(), format!("Update to {VERSION}"), "asked {asked}");
        }

        // Asked before it was withdrawn, answered after the check that found it gone.
        answered(app.handle(), third, false, Ok(None));
        assert_eq!(item.text().unwrap(), "Check for Updates…");
        answered(app.handle(), second, false, Ok(release.clone()));
        assert_eq!(version(), None);
        assert_eq!(item.text().unwrap(), "Check for Updates…");
        answered(app.handle(), second, true, Ok(release));
        assert_eq!(version(), None);
        assert!(item.text().unwrap().ends_with(" 0.1.0 Is Up to Date"), "{}", item.text().unwrap());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_check_that_failed_or_an_install_under_way_leaves_the_offer_as_it_is() {
        let (app, item) = offering();
        let updates = app.state::<Updates>();
        let offered = |when: &str| {
            assert_eq!(updates.found.lock().unwrap().as_ref().map(|found| found.version.clone()).as_deref(), Some(VERSION), "{when}");
            assert_eq!(*updates.told.lock().unwrap(), Some(UpdateState::Available), "{when}");
            assert_eq!(item.text().unwrap(), format!("Update to {VERSION}"), "{when}");
        };
        answered(app.handle(), next_check(app.handle()), false, Err(tauri_plugin_updater::Error::ReleaseNotFound));
        offered("after a check that failed");
        for (when, set) in [
            ("installing by itself", (|by_itself, on| by_itself.installing = on) as fn(&mut ByItself, bool)),
            ("installing for Update", |by_itself, on| by_itself.pressed_install = on),
            ("restarting", |by_itself, on| by_itself.restarting = on),
            ("in place", |by_itself, on| by_itself.installed = on.then(|| VERSION.to_string())),
        ] {
            set(&mut updates.by_itself.lock().unwrap(), true);
            answered(app.handle(), next_check(app.handle()), false, Ok(None));
            offered(when);
            set(&mut updates.by_itself.lock().unwrap(), false);
        }
    }

    #[test]
    fn a_release_signed_by_another_key_or_for_another_version_is_refused_at_download() {
        let key = key();
        for (signature, why) in [
            (signature(&self::key(), ARCHIVE, VERSION), "another key"),
            (signature(&key, ARCHIVE, "0.1.9"), "another version"),
        ] {
            let address = serve(signature);
            let app = app(Some(updater_config(&key.public, &address)));
            register(app.handle());
            let found = wait_for_answer(&app).expect("the release is found before its download is checked");
            let downloaded = tauri::async_runtime::block_on(found.download(|_, _| {}, || {}));
            assert!(downloaded.is_err(), "a release signed with {why} downloaded");
        }
    }

    #[test]
    fn an_app_without_updater_settings_or_with_broken_ones_never_asks_and_never_panics() {
        let app = app(None);
        assert!(!configured(app.config()));
        check_for_update(app.handle().clone(), true);
        menu_event(app.handle(), UPDATE_ITEM);
        install_update(app.handle().clone());
        assert_eq!(page_loaded_script(app.handle()), None);

        // No public key: Tauri's updater refuses to start, and updates stay off.
        let app = self::app(Some(serde_json::json!({ "endpoints": ["https://example.com/latest.json"] })));
        register(app.handle());
        assert!(!ready(app.handle()));
        check_for_update(app.handle().clone(), true);
        assert!(app.state::<Updates>().found.lock().unwrap().is_none());
    }
}
