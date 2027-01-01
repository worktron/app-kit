//! Updates of an app that works in the background on Windows (background.rs): by themselves while its window is closed,
//! or when Update is pressed.
//!
//! By itself, once no window of the app has been open for five minutes, or at once in a copy that started with its window
//! closed and has not shown it: the update is downloaded and its signature checked, the page is asked whether a restart
//! would lose anything (updates.rs), then the app is (`Site::may_restart`), and Windows' installer runs with nothing on
//! screen and opens the app again with its window still closed. Unlike the Mac's, the installer ends the running app, so
//! everything is asked before it runs, and a window opened meanwhile stops it. The download is kept while something
//! waits, so it comes down once.
//!
//! Update pressed asks only the app, every second for up to ten minutes, and shows the installer's progress bar; the app
//! comes back in front.
//!
//! The installer can fail after this copy has ended, with nobody told. So the version is written to a file before the
//! installer runs: a copy that starts on another version than the one in the file knows that update did not take, and
//! leaves it to Update. A newer version is tried as usual.
//!
//! What the menu shows comes from here (`update`), and it is built again whenever that changes.

use super::{next_step, page_allows, should_log, span, wait_line, Look, Step, Timing, UpdateItem, UpdateState, Updates, Wait, TIMING};
use crate::kept::write_whole;
use crate::launch::{own_args, Relaunch};
use crate::background;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant, SystemTime};
use tauri::{AppHandle, Manager, Runtime};

/// The file, in the app's data folder, that names the version whose installer was last run.
const TRIED: &str = "app-kit-update-tried";
/// The file, in the app's data folder, whose presence turns updates by themselves off.
const OFF: &str = "app-kit-updates-by-themselves-off";

/// Where an update of the app stands, for the menu of an app that works in the background. Each version is as the
/// releases name it.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum Update {
    /// No newer version is known.
    #[default]
    Nothing,
    /// The releases are being asked, because the person chose to.
    Checking,
    /// A newer version is released: `install_update` installs it.
    Found(String),
    /// It is being downloaded for Update, or its installer is about to end the app.
    Installing(String),
    /// It could not be installed; `install_update` tries again.
    Failed(String),
}

/// How often the app looks and asks: the Mac's times, how often the app is asked whether it may end for a pressed
/// Update, and how long before that Update gives up.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Pace {
    pub(crate) timing: Timing,
    pub(crate) ask_app_every: Duration,
    pub(crate) give_up_after: Duration,
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub(crate) const PACE: Pace = Pace { timing: TIMING, ask_app_every: Duration::from_secs(1), give_up_after: Duration::from_secs(10 * 60) };

/// Managed only for an app that works in the background.
pub(crate) struct InBackground {
    pace: Pace,
    data: Option<PathBuf>,
    held: Mutex<Held>,
    /// Told each time a download, a question or an install by itself ends, which a pressed Update waits for.
    ended: Condvar,
}

#[derive(Default)]
struct Held {
    /// Since when no window of the app has been open, as last looked; none while one is.
    away_since: Option<Instant>,
    /// Downloading by itself.
    downloading: bool,
    /// The download whose signature was checked, and its version.
    downloaded: Option<(String, Arc<Vec<u8>>)>,
    /// When a download or an install by itself last failed.
    failed_at: Option<Instant>,
    /// Asking the page, to install by itself.
    asking: bool,
    /// The page said yes, so the app is asked and the installer run.
    installing: bool,
    /// Update was pressed and has not ended.
    pressed: bool,
    /// The version whose installer was run and that this copy is not.
    tried: Option<String>,
    /// The person turned updates by themselves off.
    off: bool,
    waiting: Option<(Wait, Instant)>,
    standing: Update,
    /// What the menu was last built from.
    drawn: Update,
    last_checked: Option<SystemTime>,
}

impl Held {
    fn working(&self) -> bool {
        self.downloading || self.asking || self.installing
    }
}

fn state<R: Runtime>(app: &AppHandle<R>) -> Option<tauri::State<'_, InBackground>> {
    app.try_state::<InBackground>()
}

/// Whether the app works in the background, so its updates go this way.
pub(crate) fn on<R: Runtime>(app: &AppHandle<R>) -> bool {
    state(app).is_some()
}

/// Reads what an earlier start left: whether updates by themselves are off, and the version last tried, which is
/// forgotten once this copy is that version.
pub(crate) fn start<R: Runtime>(app: &AppHandle<R>, data: Option<PathBuf>, pace: Pace) {
    let running = app.package_info().version.to_string();
    let mut held = Held::default();
    if let Some(data) = &data {
        held.off = data.join(OFF).exists();
        let tried = std::fs::read_to_string(data.join(TRIED)).ok().map(|tried| tried.trim().to_string());
        if tried.as_deref() == Some(running.as_str()) {
            if let Err(error) = std::fs::remove_file(data.join(TRIED)) {
                log::warn!("version {running} is installed, but the file that says it was tried could not be removed: {error}");
            }
        } else if let Some(tried) = tried {
            log::warn!("the installer for version {tried} was run, but this copy is version {running}, so that version waits for Update");
            held.tried = Some(tried);
        }
    }
    app.manage(InBackground { pace, data, held: Mutex::new(held), ended: Condvar::new() });
}

/// Where an update stands now.
pub fn update<R: Runtime>(app: &AppHandle<R>) -> Update {
    state(app).map(|state| state.held.lock().unwrap().standing.clone()).unwrap_or_default()
}

/// When the releases last answered, since this copy started.
pub fn last_checked<R: Runtime>(app: &AppHandle<R>) -> Option<SystemTime> {
    state(app)?.held.lock().unwrap().last_checked
}

/// Whether a newer version installs by itself while the window is closed. On unless the person turned it off.
pub fn updates_by_themselves<R: Runtime>(app: &AppHandle<R>) -> bool {
    state(app).is_some_and(|state| !state.held.lock().unwrap().off)
}

/// Turns updates by themselves on or off, kept for later starts, and builds the menu again. Off, the releases are still
/// asked and Update still installs.
pub fn set_updates_by_themselves<R: Runtime>(app: &AppHandle<R>, on: bool) {
    let Some(state) = state(app) else { return };
    let kept = match &state.data {
        None => Err("the app has no data folder".to_string()),
        Some(data) if on => match std::fs::remove_file(data.join(OFF)) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error.to_string()),
            _ => Ok(()),
        },
        Some(data) => write_whole(data, OFF, "turned off through the app\n").map_err(|error| error.to_string()),
    };
    state.held.lock().unwrap().off = !on;
    let word = if on { "on" } else { "off" };
    match kept {
        Ok(()) => log::info!("updates by themselves: turned {word}"),
        Err(error) => log::warn!("updates by themselves: turned {word}, but only until the app quits, since it could not be kept: {error}"),
    }
    background::refresh(app);
}

/// Sets where the update stands, and builds the menu again when it shows something else.
fn stands<R: Runtime>(app: &AppHandle<R>, standing: Update) {
    let Some(state) = state(app) else { return };
    state.held.lock().unwrap().standing = standing;
    redraw_if_changed(app, &state);
}

fn redraw_if_changed<R: Runtime>(app: &AppHandle<R>, state: &InBackground) {
    let changed = {
        let held = state.held.lock().unwrap();
        held.drawn != held.standing
    };
    if changed {
        background::refresh(app);
    }
}

/// The menu is about to be built from where the update stands now. A change after this builds it again.
pub(crate) fn drawing<R: Runtime>(app: &AppHandle<R>) {
    if let Some(state) = state(app) {
        let mut held = state.held.lock().unwrap();
        held.drawn = held.standing.clone();
    }
}

/// Takes where the update stands from what the menu's own update item is told on the Mac (`show_update_item`).
pub(super) fn item_shows<R: Runtime>(app: &AppHandle<R>, item: &UpdateItem) {
    if !on(app) {
        return;
    }
    let standing = match item {
        UpdateItem::Checking => Update::Checking,
        UpdateItem::Ready(version) => Update::Found(version.to_string()),
        UpdateItem::Installing(version) => Update::Installing(version.to_string()),
        UpdateItem::Failed(version) => Update::Failed(version.to_string()),
        UpdateItem::Check | UpdateItem::UpToDate(..) | UpdateItem::CheckFailed | UpdateItem::OutsideApp => found(app).map_or(Update::Nothing, Update::Found),
    };
    stands(app, standing);
}

/// The newer version the releases named.
fn found<R: Runtime>(app: &AppHandle<R>) -> Option<String> {
    app.state::<Updates>().found.lock().unwrap().as_ref().map(|update| update.version.clone())
}

/// The releases answered: the menu may show when.
pub(super) fn releases_answered<R: Runtime>(app: &AppHandle<R>) {
    let Some(state) = state(app) else { return };
    state.held.lock().unwrap().last_checked = Some(SystemTime::now());
    background::refresh(app);
}

/// The releases could not be asked. A copy that started hidden, as at sign-in, may be running before the network is, so
/// until its window is shown it asks again at the next look, not an hour later.
pub(super) fn releases_unreachable<R: Runtime>(app: &AppHandle<R>) {
    if background::never_shown(app) {
        *app.state::<Updates>().checked.lock().unwrap() = None;
    }
}

/// Whether an install has begun, by itself or for Update, when the releases are not asked.
pub(super) fn installing<R: Runtime>(app: &AppHandle<R>) -> bool {
    state(app).is_some_and(|state| {
        let held = state.held.lock().unwrap();
        held.installing || held.pressed
    })
}

/// The window came forward, so the time with none open starts again.
pub(super) fn came_forward<R: Runtime>(app: &AppHandle<R>) {
    if let Some(state) = state(app) {
        state.held.lock().unwrap().away_since = None;
    }
}

/// What the installer is given after what Tauri gives it: `/S` for nothing on screen, by itself, `/R` to open the app
/// again, and `/ARGS` with what the new copy is told (launch.rs). Tauri would pass on this copy's own arguments, so one
/// that started hidden would come back hidden after a pressed Update too.
fn installer_args(from: String, pressed: bool) -> Vec<String> {
    let mut args: Vec<String> = if pressed { vec![] } else { vec!["/S".into()] };
    args.extend(["/R".into(), "/ARGS".into()]);
    args.extend(own_args(&Relaunch { quiet: !pressed, from, ..Relaunch::default() }));
    args
}

/// Tauri's updater, whose installer runs by itself or for a pressed Update. Its own step before the app ends hides every
/// window and takes every icon away, and leaves them so when Windows refuses to run the installer, so it is replaced.
pub(super) fn updater<R: Runtime>(app: &AppHandle<R>, pressed: bool) -> tauri_plugin_updater::Result<tauri_plugin_updater::Updater> {
    let args = installer_args(app.package_info().version.to_string(), pressed);
    let within = state(app).map_or(TIMING.check_within, |state| state.pace.timing.check_within);
    let builder = super::updater_builder(app).timeout(within).restart_after_install(false).installer_args(args).on_before_exit(|| {});
    match app.state::<Updates>().program.as_deref() {
        Some(program) => builder.executable_path(program).build(),
        None => builder.build(),
    }
}

/// Looks every `Timing::look_every`, for as long as the app runs.
pub(super) fn start_looking<R: Runtime>(app: AppHandle<R>) {
    let Some(every) = state(&app).map(|state| state.pace.timing.look_every) else { return };
    std::thread::spawn(move || loop {
        std::thread::sleep(every);
        look(&app);
    });
}

/// Every decision about installing by itself: the Mac's (`updates::next_step`), and before them whether the person
/// turned it off and whether this version's installer was run already and did not take.
fn step(look: &Look, off: bool, tried: bool, timing: &Timing) -> Step {
    if !look.busy && look.found {
        if off {
            return Step::Wait(Wait::Off);
        }
        if tried {
            return Step::Wait(Wait::Tried);
        }
    }
    next_step(look, timing)
}

/// Logs what `version` waits on, once and then once an hour.
fn waits_on(held: &mut Held, wait: Wait, version: &str, timing: &Timing) {
    let now = Instant::now();
    if should_log(held.waiting, wait, now, timing.ask_every) {
        held.waiting = Some((wait, now));
        let downloaded = if held.downloaded.is_some() { "is downloaded and waits" } else { "waits" };
        log::info!("{}", wait_line(wait, &format!("version {version} {downloaded} to install by itself"), timing));
    }
}

/// One look: asks the releases once an hour, and takes the next step toward installing by itself.
pub(super) fn look<R: Runtime>(app: &AppHandle<R>) {
    let (Some(state), Some(background)) = (state(app), background::of(app)) else { return };
    let open = background.pc.window_open(app);
    let now = Instant::now();
    let updates = app.state::<Updates>();
    if super::ask_due(*updates.checked.lock().unwrap(), now, state.pace.timing.ask_every) {
        super::check_for_update(app.clone(), false);
    }
    let found = found(app);
    let mut timing = state.pace.timing;
    if background::never_shown(app) {
        timing.away_for = Duration::ZERO;
    }
    let step = {
        let mut held = state.held.lock().unwrap();
        if open {
            held.away_since = None;
        } else if held.away_since.is_none() {
            held.away_since = Some(now);
        }
        // A newer version than the one downloaded takes its place.
        if !held.working() && !held.pressed && held.downloaded.as_ref().is_some_and(|(version, _)| Some(version) != found.as_ref()) {
            held.downloaded = None;
        }
        let look = Look {
            away_for: held.away_since.map(|since| now.duration_since(since)),
            found: found.is_some(),
            installed: held.downloaded.is_some(),
            busy: held.working() || held.pressed,
            other_window: false,
            failed_ago: held.failed_at.map(|at| now.duration_since(at)),
        };
        let step = step(&look, held.off, held.tried.is_some() && held.tried == found, &timing);
        match step {
            Step::Wait(wait) => waits_on(&mut held, wait, &found.clone().unwrap_or_default(), &timing),
            Step::Install => held.downloading = true,
            Step::AskPage => held.asking = true,
            Step::Nothing => {}
        }
        step
    };
    match step {
        Step::Install => download(app, &timing),
        Step::AskPage => {
            let app = app.clone();
            std::thread::spawn(move || {
                let answer = background::of(&app).and_then(|background| background.pc.page_answer(&app));
                page_answered(&app, answer.as_deref());
            });
        }
        Step::Wait(_) | Step::Nothing => {}
    }
}

/// Downloads the version found and checks its signature, then looks again: the person may have opened a window.
fn download<R: Runtime>(app: &AppHandle<R>, timing: &Timing) {
    let update = app.state::<Updates>().found.lock().unwrap().clone();
    let app = app.clone();
    if let Some(update) = &update {
        if timing.away_for.is_zero() {
            log::info!("the app started with its window closed, downloading version {} to install by itself", update.version);
        } else {
            log::info!("no window has been open for {}, downloading version {} to install by itself", span(timing.away_for), update.version);
        }
    }
    tauri::async_runtime::spawn(async move {
        let result = match &update {
            Some(update) => update.download(|_, _| {}, || {}).await.map(|bytes| (update.version.clone(), bytes)).map_err(|error| (update.version.clone(), error)),
            None => {
                finished(&app, |held| held.downloading = false);
                return;
            }
        };
        match result {
            Ok((version, bytes)) => {
                log::info!("version {version} is downloaded, and its signature is the app's");
                finished(&app, |held| {
                    held.downloading = false;
                    held.downloaded = Some((version, Arc::new(bytes)));
                });
                look(&app);
            }
            Err((version, error)) => {
                log::warn!("version {version} could not be downloaded to install by itself: {error}");
                let pressed = finished(&app, |held| {
                    held.downloading = false;
                    held.failed_at = Some(Instant::now());
                    held.pressed
                });
                // A pressed Update downloads it itself, and says how that went.
                if pressed != Some(true) {
                    failed(&app, &version);
                }
            }
        }
    });
}

/// Changes what is under way by itself, and wakes a pressed Update waiting for it to end.
fn finished<R: Runtime, T>(app: &AppHandle<R>, change: impl FnOnce(&mut Held) -> T) -> Option<T> {
    let state = state(app)?;
    let changed = change(&mut state.held.lock().unwrap());
    state.ended.notify_all();
    Some(changed)
}

fn failed<R: Runtime>(app: &AppHandle<R>, version: &str) {
    super::show_update_item(app, UpdateItem::Failed(version));
    super::tell_page(app, UpdateState::Failed);
}

/// Installs on the page's "yes", once the app agrees too and no window has opened meanwhile, or logs what it waits on.
/// The update stands as installing before the app is asked, so an app that looks at `update` before it starts something
/// that must not be cut short cannot start it in between; the menu is not built again for that.
fn page_answered<R: Runtime>(app: &AppHandle<R>, answer: Option<&str>) {
    let (Some(state), Some(background)) = (state(app), background::of(app)) else { return };
    let timing = state.pace.timing;
    let open = background.pc.window_open(app);
    let update = app.state::<Updates>().found.lock().unwrap().clone();
    let agreed = finished(app, |held| {
        held.asking = false;
        if held.pressed || held.off {
            return None;
        }
        // A newer version found meanwhile is downloaded at the next look.
        let (version, bytes) = held.downloaded.clone()?;
        let update = update.filter(|update| update.version == version)?;
        if let Err(wait) = page_allows(answer, open) {
            if open {
                held.away_since = None;
            }
            waits_on(held, wait, &version, &timing);
            return None;
        }
        held.installing = true;
        held.standing = Update::Installing(version);
        Some((update, bytes))
    });
    let Some((update, bytes)) = agreed.flatten() else { return };
    if !background::app_allows(app) {
        return not_now(app, &update.version, Some(Wait::App));
    }
    let version = update.version.clone();
    let on_main = app.clone();
    if let Err(error) = background.pc.on_main_thread(app, Box::new(move || install_unless_opened(&on_main, &update, &bytes))) {
        log::warn!("version {version} could not be sent to the main thread to install by itself: {error}");
        not_now(app, &version, None);
    }
}

/// Puts everything back to the version found, to look again in a minute.
fn not_now<R: Runtime>(app: &AppHandle<R>, version: &str, wait: Option<Wait>) {
    let Some(state) = state(app) else { return };
    finished(app, |held| {
        held.installing = false;
        // A pressed Update says itself where it stands.
        if !held.pressed {
            held.standing = Update::Found(version.to_string());
        }
        if let Some(wait) = wait {
            if wait == Wait::OnScreen {
                held.away_since = None;
            }
            waits_on(held, wait, version, &state.pace.timing);
        }
    });
    redraw_if_changed(app, &state);
}

/// The last look for an open window and the installer's start, as one step on the main thread. A window is shown only
/// from that thread, so none can open between the two and be closed in front of the person: a window asked for before
/// this step is seen by it, and one asked for during it is not shown by a copy that is ending.
fn install_unless_opened<R: Runtime>(app: &AppHandle<R>, update: &tauri_plugin_updater::Update, bytes: &[u8]) {
    let (Some(state), Some(background)) = (state(app), background::of(app)) else { return };
    let version = &update.version;
    if background.pc.window_open(app) {
        return not_now(app, version, Some(Wait::OnScreen));
    }
    let stopped = {
        let held = state.held.lock().unwrap();
        held.pressed || held.off
    };
    if stopped {
        return not_now(app, version, None);
    }
    // Without the file a version that never takes would be tried again and again, ending the app each time.
    if let Err(error) = remember_tried(&state, version) {
        log::warn!("version {version} is not installed by itself for {}, since the app could not keep that it was tried: {error}", span(state.pace.timing.ask_every));
        {
            // Dropped, since a version downloaded is asked about at every look, however lately it failed.
            let mut held = state.held.lock().unwrap();
            held.downloaded = None;
            held.failed_at = Some(Instant::now());
        }
        return not_now(app, version, None);
    }
    log::info!("installing version {version} by itself: no window is open, and the page and the app say nothing would be lost; the app opens again with its window closed");
    if let Err(error) = run_installer(app, update, bytes, false) {
        log::warn!("version {version} could not be installed by itself, and waits for Update: {error}");
        finished(app, |held| held.installing = false);
        failed(app, version);
    }
}

fn remember_tried(state: &InBackground, version: &str) -> Result<(), String> {
    let data = state.data.as_deref().ok_or("the app has no data folder")?;
    write_whole(data, TRIED, &format!("{version}\n")).map_err(|error| error.to_string())?;
    state.held.lock().unwrap().tried = Some(version.to_string());
    Ok(())
}

/// Runs the installer, which ends this copy. The icon goes first, or Windows would leave it there until the pointer
/// passed over it, and comes back when Windows refuses to run the installer.
fn run_installer<R: Runtime>(app: &AppHandle<R>, update: &tauri_plugin_updater::Update, bytes: &[u8], pressed: bool) -> Result<(), String> {
    let Some(background) = background::of(app) else { return Ok(()) };
    background.pc.show_icon(app, false);
    let ran = background.pc.run_installer(update, bytes, pressed);
    if ran.is_err() {
        background.pc.show_icon(app, true);
    }
    ran
}

/// How a pressed Update ended, when the installer did not end the app.
enum Ended {
    /// The installer runs.
    Installing,
    /// There is no newer version, so the page is loaded again, for the site's newer deploy (`install_update`).
    Reload(String),
    Failed { version: String, why: String },
}

/// Update pressed, in the menu or on the page.
pub(super) fn pressed<R: Runtime>(app: &AppHandle<R>) {
    let Some(state) = state(app) else { return };
    if std::mem::replace(&mut state.held.lock().unwrap().pressed, true) {
        log::info!("Update asked for while it is under way; ignored");
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        match install_pressed(&app) {
            Ended::Installing => return,
            Ended::Reload(why) => {
                log::info!("{why}, so Update reloads the page for the site's newer deploy");
                *app.state::<Updates>().told.lock().unwrap() = None;
                let info = app.package_info();
                super::show_update_item(&app, UpdateItem::UpToDate(&info.name, &info.version.to_string()));
                super::reload_page(&app);
            }
            Ended::Failed { version, why } => {
                log::warn!("version {version} could not be installed: {why}");
                failed(&app, &version);
            }
        }
        finished(&app, |held| held.pressed = false);
    });
}

fn install_pressed<R: Runtime>(app: &AppHandle<R>) -> Ended {
    let Some(state) = state(app) else { return Ended::Installing };
    let installs = |version: &str| {
        super::show_update_item(app, UpdateItem::Installing(version));
        super::tell_page(app, UpdateState::Installing);
    };
    let known = found(app);
    match &known {
        Some(version) => {
            log::info!("Update asked for, installing version {version}");
            installs(version);
        }
        None => {
            log::info!("Update asked for before a newer version was found, asking the releases now");
            super::show_update_item(app, UpdateItem::Checking);
        }
    }
    // Anything under way by itself stops at its next step, since Update was pressed.
    drop(state.ended.wait_while(state.held.lock().unwrap(), |held| held.working()).unwrap());
    // Asked again, since what the installer is told goes with the answer (`updater`).
    let answer = tauri::async_runtime::block_on(async {
        match updater(app, true) {
            Ok(updater) => updater.check().await,
            Err(error) => Err(error),
        }
    });
    let update = match (answer, known.clone()) {
        (Ok(Some(update)), _) => update,
        (Ok(None), _) => {
            *app.state::<Updates>().found.lock().unwrap() = None;
            return Ended::Reload("no newer version is released".into());
        }
        (Err(error), None) => return Ended::Reload(format!("could not ask the releases for a newer version ({error})")),
        (Err(error), Some(version)) => return Ended::Failed { version, why: format!("the releases could not be asked: {error}") },
    };
    let version = update.version.clone();
    let fails = |why: String| Ended::Failed { version: version.clone(), why };
    if known.as_deref() != Some(version.as_str()) {
        log::info!("version {version} is released, running {}, installing it for Update", update.current_version);
        installs(&version);
    }
    let kept = state.held.lock().unwrap().downloaded.clone().filter(|(downloaded, _)| *downloaded == version);
    let bytes = match kept {
        Some((_, bytes)) => bytes,
        None => match tauri::async_runtime::block_on(update.download(|_, _| {}, || {})) {
            Ok(bytes) => {
                let bytes = Arc::new(bytes);
                state.held.lock().unwrap().downloaded = Some((version.clone(), bytes.clone()));
                bytes
            }
            Err(error) => return fails(error.to_string()),
        },
    };
    let asked_since = Instant::now();
    let mut said = false;
    while !background::app_allows(app) {
        if asked_since.elapsed() >= state.pace.give_up_after {
            return fails(format!("the app was still at work after {}", span(state.pace.give_up_after)));
        }
        if !std::mem::replace(&mut said, true) {
            log::info!("version {version} is downloaded and waits for the app to finish what it is doing, for up to {}", span(state.pace.give_up_after));
        }
        std::thread::sleep(state.pace.ask_app_every);
    }
    if let Err(error) = remember_tried(&state, &version) {
        log::warn!("the app could not keep that version {version} was tried, so if it does not take it may be tried again by itself: {error}");
    }
    log::info!("installing version {version} for Update: Windows runs its installer, this copy ends and the app opens again");
    match run_installer(app, &update, &bytes, true) {
        Ok(()) => Ended::Installing,
        Err(error) => fails(error),
    }
}

/// Whether the updater is ready, for `install_update`: before that Update only reloads the page.
pub(super) fn takes_update<R: Runtime>(app: &AppHandle<R>) -> bool {
    on(app) && app.state::<Updates>().ready.load(Ordering::SeqCst)
}

/// The whole way of an update, on the signed feed updates.rs's tests serve and a stand-in for Windows.
#[cfg(test)]
mod tests {
    use super::*;
    use crate::background::stand_in::{app as background_app, wait_until, StandIn, Windows, PACE as TEST_PACE};
    use crate::test_support::Folder;
    use crate::updates::feed::{key, serve_counting, serve_silence, signature, updater_config, ARCHIVE, VERSION};
    use crate::updates::{check_for_update, install_update, register};
    use std::sync::atomic::AtomicUsize;
    use tauri::test::MockRuntime;

    struct Ran {
        app: tauri::App<MockRuntime>,
        windows: StandIn,
        downloads: Arc<AtomicUsize>,
        data: Folder,
    }

    impl Ran {
        fn installed(&self) -> Vec<(String, bool)> {
            self.windows.see(|windows| windows.installed.iter().map(|(version, bytes, pressed)| {
                assert_eq!(bytes, ARCHIVE);
                (version.clone(), *pressed)
            }).collect())
        }
        fn stands(&self) -> Update {
            update(self.app.handle())
        }
        fn waits(&self, wait: Wait) {
            wait_until(&format!("the update never came to wait on {wait:?}"), || {
                let held = held(&self.app);
                !held.working() && held.waiting.map(|(wait, _)| wait) == Some(wait)
            });
        }
        /// A look a minute later, which forgets what was last logged so the next wait is seen.
        fn look_again(&self) {
            held(&self.app).waiting = None;
            look(self.app.handle());
        }
    }

    fn held(app: &tauri::App<MockRuntime>) -> std::sync::MutexGuard<'_, Held> {
        app.state::<InBackground>().inner().held.lock().unwrap()
    }

    /// An app with its icon made whose releases hold `VERSION`, or are out of reach, before the releases are asked.
    fn ready(name: &str, args: &[&str], pace: Pace, set: impl FnOnce(&mut Windows)) -> Ran {
        let key = key();
        let downloads = Arc::new(AtomicUsize::new(0));
        let address = serve_counting(signature(&key, ARCHIVE, VERSION), downloads.clone());
        with_feed(name, args, pace, updater_config(&key.public, &address), downloads, set)
    }

    fn with_feed(name: &str, args: &[&str], pace: Pace, feed: serde_json::Value, downloads: Arc<AtomicUsize>, set: impl FnOnce(&mut Windows)) -> Ran {
        let data = Folder::new(name);
        let windows = StandIn::default();
        windows.see(|windows| windows.page = [Some("yes")].into());
        windows.see(set);
        let app = background_app(&windows, args, true, &data, Some(feed), pace);
        background::make_icon(app.handle());
        Ran { app, windows, downloads, data }
    }

    fn running(name: &str, args: &[&str], set: impl FnOnce(&mut Windows)) -> Ran {
        let ran = ready(name, args, TEST_PACE, set);
        register(ran.app.handle());
        ran
    }

    #[test]
    fn an_update_installs_by_itself_once_the_window_is_closed_and_never_while_it_is_open() {
        let ran = running("by-itself", &[], |windows| windows.open = true);
        ran.waits(Wait::OnScreen);
        assert_eq!(ran.stands(), Update::Found(VERSION.into()));
        ran.look_again();
        ran.waits(Wait::OnScreen);
        assert_eq!(ran.downloads.load(Ordering::SeqCst), 0);
        // The person closes it.
        assert!(background::hide_instead(ran.app.handle()));
        look(ran.app.handle());
        wait_until("the update never installed with the window closed", || !ran.installed().is_empty());
        assert_eq!(ran.installed(), [(VERSION.to_string(), false)]);
        // Kept for the copy that starts next.
        assert_eq!(std::fs::read_to_string(ran.data.0.join(TRIED)).unwrap().trim(), VERSION);
    }

    #[test]
    fn it_waits_five_minutes_with_no_window_open_unless_the_app_started_with_it_closed() {
        let pace = Pace { timing: Timing { away_for: TIMING.away_for, ..TEST_PACE.timing }, ..TEST_PACE };
        let ran = ready("five-minutes", &[], pace, |_| {});
        register(ran.app.handle());
        ran.waits(Wait::AwayBriefly);
        assert_eq!(ran.downloads.load(Ordering::SeqCst), 0);

        let hidden = ready("at-sign-in", &["--app-kit-hidden"], pace, |_| {});
        register(hidden.app.handle());
        wait_until("an app that started hidden never installed its update", || !hidden.installed().is_empty());
        assert_eq!(hidden.installed(), [(VERSION.to_string(), false)]);

        // Once its window has been opened it waits as any other.
        let opened = ready("at-sign-in-opened", &["--app-kit-hidden"], pace, |_| {});
        background::open(opened.app.handle());
        register(opened.app.handle());
        opened.waits(Wait::AwayBriefly);
    }

    #[test]
    fn a_page_that_holds_it_or_says_nothing_waits_with_one_download_across_the_waits() {
        let ran = running("page-holds", &["--app-kit-hidden"], |windows| windows.page = [Some("held"), Some("entered"), None, Some("yes")].into());
        for wait in [Wait::Held, Wait::Entered, Wait::NoAnswer] {
            ran.waits(wait);
            assert!(ran.installed().is_empty());
            assert_eq!(ran.stands(), Update::Found(VERSION.into()));
            ran.look_again();
        }
        wait_until("the page's yes never installed it", || !ran.installed().is_empty());
        assert_eq!(ran.downloads.load(Ordering::SeqCst), 1);
    }

    // Each step looks for itself: what it would have done next has not happened.
    #[test]
    fn a_window_opened_at_any_step_stops_it_there() {
        type Opens = fn(&mut Windows);
        let steps: [(&str, Opens, usize, usize); 4] = [
            ("during-the-download", |windows| windows.opens_after_looks = Some(1), 0, 0),
            ("while-the-page-answers", |windows| windows.opens_while_page_answers = true, 1, 0),
            ("while-the-app-answers", |windows| windows.opens_while_app_answers = true, 1, 1),
            ("just-before-the-last-step", |windows| windows.opens_before_main_thread_step = true, 1, 1),
        ];
        for (name, opens, page_asked, app_asked) in steps {
            let ran = running(name, &["--app-kit-hidden"], opens);
            ran.waits(Wait::OnScreen);
            assert_eq!(ran.downloads.load(Ordering::SeqCst), 1, "{name}");
            assert_eq!(ran.windows.see(|windows| (windows.page_asked, windows.app_asked.len())), (page_asked, app_asked), "{name}");
            assert!(ran.installed().is_empty(), "{name}");
            assert!(!ran.data.0.join(TRIED).exists(), "{name}");
            assert_eq!(ran.stands(), Update::Found(VERSION.into()), "{name}");
        }
    }

    // The app is asked last, with the update already standing as installing, so it starts nothing in between.
    #[test]
    fn an_app_at_work_holds_an_update_by_itself_until_it_is_done() {
        let ran = running("app-at-work", &["--app-kit-hidden"], |windows| windows.app_at_work = 2);
        ran.waits(Wait::App);
        assert_eq!(ran.stands(), Update::Found(VERSION.into()));
        assert!(ran.installed().is_empty());
        // A check asked for as the app is asked: its answer changes nothing by then, so the menu must not stay on it.
        held(&ran.app).standing = Update::Checking;
        ran.look_again();
        ran.waits(Wait::App);
        assert_eq!(ran.stands(), Update::Found(VERSION.into()));
        ran.look_again();
        wait_until("the update never installed once the app was done", || !ran.installed().is_empty());
        let installing = Update::Installing(VERSION.into());
        assert_eq!(ran.windows.see(|windows| windows.app_asked.clone()), [installing.clone(), installing.clone(), installing.clone()]);
        // Asking the app never built the menu again.
        assert!(!ran.windows.see(|windows| windows.menus.contains(&installing)));
    }

    #[test]
    fn pressed_it_installs_with_the_window_open_asking_only_the_app() {
        let ran = running("pressed", &[], |windows| {
            windows.open = true;
            windows.page = [Some("entered")].into();
            windows.app_at_work = 3;
        });
        ran.waits(Wait::OnScreen);
        install_update(ran.app.handle().clone());
        install_update(ran.app.handle().clone());
        wait_until("a pressed Update never installed", || !ran.installed().is_empty());
        assert_eq!(ran.installed(), [(VERSION.to_string(), true)]);
        assert_eq!(ran.windows.see(|windows| windows.app_asked.len()), 4);
        assert_eq!(ran.stands(), Update::Installing(VERSION.into()));
        assert!(ran.windows.see(|windows| windows.menus.contains(&Update::Installing(VERSION.into()))));
    }

    #[test]
    fn pressed_before_a_version_was_found_it_asks_the_releases_and_installs() {
        let ran = ready("pressed-first", &[], TEST_PACE, |windows| windows.open = true);
        // Ready, with nobody having asked yet.
        ran.app.handle().plugin(tauri_plugin_updater::Builder::new().build()).unwrap();
        ran.app.state::<Updates>().ready.store(true, Ordering::SeqCst);
        install_update(ran.app.handle().clone());
        wait_until("Update never installed what the releases named", || !ran.installed().is_empty());
        assert_eq!(ran.installed(), [(VERSION.to_string(), true)]);
    }

    #[test]
    fn a_pressed_update_the_app_never_allows_ends_as_failed_and_can_be_pressed_again() {
        let ran = running("app-never-done", &[], |windows| {
            windows.open = true;
            windows.app_at_work = usize::MAX;
        });
        ran.waits(Wait::OnScreen);
        install_update(ran.app.handle().clone());
        let failed = Update::Failed(VERSION.into());
        wait_until("the pressed Update never gave up", || ran.stands() == failed && !held(&ran.app).pressed);
        assert!(ran.installed().is_empty());
        ran.windows.see(|windows| windows.app_at_work = 0);
        install_update(ran.app.handle().clone());
        wait_until("Update pressed again never installed", || !ran.installed().is_empty());
        assert_eq!(ran.downloads.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn an_installer_windows_refuses_to_run_leaves_the_app_as_it_was_and_the_version_to_update() {
        let ran = running("refused", &["--app-kit-hidden"], |windows| windows.refuses_installer = true);
        wait_until("the refusal never showed", || ran.stands() == Update::Failed(VERSION.into()));
        assert!(ran.windows.see(|windows| windows.icon_shown), "the icon did not come back");
        assert_eq!(ran.installed().len(), 1);
        ran.look_again();
        ran.waits(Wait::Tried);
        assert_eq!(ran.installed().len(), 1);
        // Pressed, it is tried again.
        ran.windows.see(|windows| windows.refuses_installer = false);
        install_update(ran.app.handle().clone());
        wait_until("Update never ran the installer again", || ran.installed().len() == 2);
        assert_eq!(ran.installed()[1], (VERSION.to_string(), true));
    }

    // The installer failed after it ended the app: the copy that starts next is still the older version.
    #[test]
    fn a_version_that_did_not_take_is_left_to_update_and_one_that_did_is_forgotten() {
        let folder = |name: &str, tried: &str| {
            let ran = ready(name, &["--app-kit-hidden"], TEST_PACE, |_| {});
            write_whole(&ran.data.0, TRIED, tried).unwrap();
            ran
        };
        // What the first start left, read by the next.
        let left = folder("did-not-take", VERSION);
        let next = StandIn::default();
        let data = Folder::new("did-not-take-next");
        std::fs::copy(left.data.0.join(TRIED), data.0.join(TRIED)).unwrap();
        let app = background_app(&next, &[], true, &data, None, TEST_PACE);
        assert_eq!(held(&app).tried.as_deref(), Some(VERSION));

        let took = Folder::new("took");
        write_whole(&took.0, TRIED, "0.1.0\n").unwrap();
        let app = background_app(&StandIn::default(), &[], true, &took, None, TEST_PACE);
        assert_eq!(held(&app).tried, None);
        assert!(!took.0.join(TRIED).exists());
    }

    #[test]
    fn with_nowhere_to_keep_that_it_was_tried_it_is_not_installed_or_asked_about_again_for_an_hour() {
        let ran = ready("not-kept", &["--app-kit-hidden"], TEST_PACE, |_| {});
        // A folder where the file is first written, so writing it fails.
        std::fs::create_dir(ran.data.0.join(format!("{TRIED}.writing"))).unwrap();
        register(ran.app.handle());
        wait_until("the update never failed to be kept as tried", || {
            let held = held(&ran.app);
            held.failed_at.is_some() && !held.working()
        });
        ran.look_again();
        ran.waits(Wait::Failed);
        assert_eq!(ran.windows.see(|windows| (windows.page_asked, windows.app_asked.len())), (1, 1));
        assert!(ran.installed().is_empty());
        assert_eq!(ran.stands(), Update::Found(VERSION.into()));
    }

    #[test]
    fn turned_off_nothing_installs_by_itself_and_update_still_does() {
        let ran = ready("turned-off", &["--app-kit-hidden"], TEST_PACE, |_| {});
        assert!(updates_by_themselves(ran.app.handle()));
        set_updates_by_themselves(ran.app.handle(), false);
        assert!(!updates_by_themselves(ran.app.handle()));
        register(ran.app.handle());
        ran.waits(Wait::Off);
        assert_eq!(ran.stands(), Update::Found(VERSION.into()));
        assert_eq!(ran.downloads.load(Ordering::SeqCst), 0);
        // Kept for the next start, until it is turned on again.
        let next = background_app(&StandIn::default(), &[], true, &ran.data, None, TEST_PACE);
        assert!(!updates_by_themselves(next.handle()));
        set_updates_by_themselves(next.handle(), true);
        let next = background_app(&StandIn::default(), &[], true, &ran.data, None, TEST_PACE);
        assert!(updates_by_themselves(next.handle()));
        install_update(ran.app.handle().clone());
        wait_until("Update never installed with updates by themselves off", || !ran.installed().is_empty());
    }

    // At sign-in the app can be up before the network is.
    #[test]
    fn a_hidden_start_with_no_network_asks_again_at_the_next_look() {
        let nowhere = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
        for (name, args, asks_again) in [("offline-hidden", &["--app-kit-hidden"][..], true), ("offline-open", &[], false)] {
            let feed = updater_config(&key().public, &format!("http://{nowhere}"));
            let ran = with_feed(name, args, TEST_PACE, feed, Arc::default(), |windows| windows.open = !asks_again);
            register(ran.app.handle());
            let updates = ran.app.state::<Updates>();
            wait_until("the releases never failed to answer", || !updates.asking.load(Ordering::SeqCst) && (!asks_again || updates.checked.lock().unwrap().is_none()));
            assert_eq!(updates.checked.lock().unwrap().is_none(), asks_again, "{name}");
            assert_eq!(last_checked(ran.app.handle()), None);
        }
    }

    #[test]
    fn the_menu_is_built_again_as_the_update_moves_on() {
        let ran = running("menu", &[], |windows| windows.open = true);
        ran.waits(Wait::OnScreen);
        assert!(last_checked(ran.app.handle()).is_some());
        check_for_update(ran.app.handle().clone(), true);
        wait_until("the check never ended", || ran.stands() == Update::Found(VERSION.into()));
        let mut menus = ran.windows.see(|windows| windows.menus.clone());
        menus.dedup();
        let found = Update::Found(VERSION.into());
        assert_eq!(menus[..2], [Update::Nothing, found.clone()]);
        assert_eq!(menus.last(), Some(&found));
        // The first answer names a new version, the second the same one again.
        assert!(!ran.windows.see(|windows| windows.menu_built_while_found_held));
    }

    #[test]
    fn a_check_the_releases_never_answer_gives_up_and_can_be_tried_again() {
        assert_eq!(PACE.timing.check_within, Duration::from_secs(60));
        let pace = Pace { timing: Timing { check_within: Duration::from_millis(100), ..TEST_PACE.timing }, ..TEST_PACE };
        let ran = with_feed("silent", &[], pace, updater_config(&key().public, &serve_silence()), Arc::default(), |windows| windows.open = true);
        register(ran.app.handle());
        let updates = ran.app.state::<Updates>();
        wait_until("the check never gave up", || !updates.asking.load(Ordering::SeqCst));
        check_for_update(ran.app.handle().clone(), true);
        wait_until("the check chosen in the menu never gave up", || ran.stands() == Update::Nothing && !updates.asking.load(Ordering::SeqCst));
    }

    #[test]
    fn a_release_withdrawn_is_offered_and_installed_no_more() {
        let ran = running("withdrawn", &[], |windows| windows.open = true);
        ran.waits(Wait::OnScreen);
        crate::updates::answered(ran.app.handle(), crate::updates::next_check(ran.app.handle()), false, Ok(None));
        assert_eq!(ran.stands(), Update::Nothing);
        assert_eq!(ran.windows.see(|windows| windows.menus.last().cloned()), Some(Update::Nothing));
        // The menu shows an answer before the next one is taken, so an older answer never shows last.
        assert!(ran.windows.see(|windows| windows.menu_built_with_answer));
        // The person closes the window: there is nothing to install.
        assert!(background::hide_instead(ran.app.handle()));
        look(ran.app.handle());
        assert!(!held(&ran.app).working());
        assert_eq!(ran.downloads.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn the_installer_shows_nothing_by_itself_and_the_new_copy_is_told_how_to_open() {
        assert_eq!(installer_args("0.1.0".into(), false), ["/S", "/R", "/ARGS", "--app-kit-updated-from=0.1.0", "--app-kit-quiet-restart"]);
        assert_eq!(installer_args("0.1.0".into(), true), ["/R", "/ARGS", "--app-kit-updated-from=0.1.0"]);
    }
}
