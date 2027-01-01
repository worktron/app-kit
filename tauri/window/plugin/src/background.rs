//! An app that works in the background on Windows (`Site::in_background`): closing its window hides it and the app runs
//! on, an icon by the clock brings it back and shows a menu of the app's own items, it opens hidden when the person signs
//! in to Windows (sign_in_entry.rs), and it installs updates by itself while its window is closed
//! (updates/in_background.rs). A Windows app that does not ask for this quits when its window closes, as before.
//!
//! The menu is the app's: a function that builds it from what this module says (`update`, `updates_by_themselves`,
//! `opens_at_sign_in`), called again each time one of those changes, or when the app calls `refresh`. Its items call back
//! into this module from the app's own menu events. The kit holds the facts, so the menu keeps none of its own.
//!
//! Closing hides only once the icon was made: with no icon there would be no way back to the window, so an app whose icon
//! could not be made quits when it is closed, and shows its window if it had started hidden.
//!
//! A menu that is open is never changed: Windows takes the lines out of a menu whose replacement is given while it shows
//! it, leaving a small blank square. The change waits until the menu is closed and the line chosen in it has reached the
//! app, so the menu stays readable and a click reaches the line the person saw.
//!
//! What only Windows does goes through `Pc`, which the tests on the Mac replace: a real icon there would appear in the
//! person's own menu bar.

// Off Windows this is built only for its tests, which leave what only Windows calls unused.
#![cfg_attr(not(target_os = "windows"), allow(dead_code, unused_imports))]

use crate::launch::Relaunch;
use crate::sign_in_entry::{self, SignInEntry};
use crate::{updates, windows};
use std::any::Any;
use std::ffi::OsString;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;
use tauri::menu::Menu;
use tauri::{AppHandle, Manager, Runtime};

pub use crate::updates::in_background::{last_checked, set_updates_by_themselves, update, updates_by_themselves, Update};

/// The icon's id, for an app that changes its picture: `app.tray_by_id(TRAY_ID)`, then `set_icon`.
pub const TRAY_ID: &str = "app-kit-background";

/// How often an open menu with a change waiting is looked at. Only then, and quicker than a person opens it again.
const LOOK_AT_MENU_EVERY: Duration = Duration::from_millis(50);

/// Builds the app's menu for its icon.
pub(crate) type MenuOf<R> = fn(&AppHandle<R>) -> tauri::Result<Menu<R>>;
/// Whether the app itself may end now for an update.
pub(crate) type MayRestart<R> = fn(&AppHandle<R>) -> bool;

const OTHER_RUNTIME: &str = "app-kit's window: the functions passed to Site::in_background and Site::may_restart take the \
    AppHandle of another Tauri runtime than the app's";
const NOT_IN_BACKGROUND: &str = "app-kit's window: Site::may_restart is asked before an update of an app that works in \
    the background, so it needs Site::in_background (README.md, Working in the background on Windows)";

/// What the app asked for, kept in `Site`, which names no runtime: each is a function of the app's runtime.
#[derive(Clone, Debug, Default)]
pub(crate) struct Asked {
    pub(crate) menu: Option<Arc<dyn Any + Send + Sync>>,
    pub(crate) may_restart: Option<Arc<dyn Any + Send + Sync>>,
}

/// What this copy of the app was started as.
#[derive(Clone, Debug, Default)]
pub(crate) struct Started {
    /// Its window stays closed until the person opens it: started at sign-in, or by an update installed by itself.
    pub(crate) hidden: bool,
    /// The update it came back from, if any.
    pub(crate) after: Option<Relaunch>,
    /// Whether it is the installed app, whose sign-in entry the kit turns on at its first start.
    pub(crate) installed: bool,
    /// The app's data folder, which keeps what the kit remembers between starts.
    pub(crate) data: Option<PathBuf>,
}

impl Started {
    pub(crate) fn new(args: &[OsString], installed: bool, data: Option<PathBuf>) -> Self {
        let after = crate::launch::launched_after(args);
        let hidden = crate::launch::at_sign_in(args) || after.as_ref().is_some_and(|after| after.quiet);
        Started { hidden, after, installed, data }
    }
}

/// What only Windows does, or a test's stand-in for it.
pub(crate) trait Pc<R: Runtime>: Send + Sync {
    /// Makes the icon by the clock with the menu `menu` builds, on the main thread.
    fn make_icon(&self, app: &AppHandle<R>, menu: MenuOf<R>) -> tauri::Result<()>;
    /// Gives the icon the menu `menu` builds now, on the main thread.
    fn set_menu(&self, app: &AppHandle<R>, menu: MenuOf<R>) -> tauri::Result<()>;
    /// Whether a menu is open, or a line chosen in one has not reached the app yet, asked on the main thread.
    fn menu_in_use(&self, app: &AppHandle<R>) -> bool;
    fn show_icon(&self, app: &AppHandle<R>, shown: bool);
    /// Where Windows put the icon, for the log: none when Windows has not taken it.
    fn icon_place(&self, app: &AppHandle<R>) -> Option<String>;
    fn hide_window(&self, app: &AppHandle<R>);
    /// Whether any window of the app is open. A minimized one counts: the person has not closed it.
    fn window_open(&self, app: &AppHandle<R>) -> bool;
    /// What the page answers when asked whether a restart would lose anything, waiting for it.
    fn page_answer(&self, app: &AppHandle<R>) -> Option<String>;
    /// Runs `step` on the main thread, the only one that shows a window, so none is shown while it runs.
    fn on_main_thread(&self, app: &AppHandle<R>, step: Box<dyn FnOnce() + Send>) -> Result<(), String> {
        app.run_on_main_thread(step).map_err(|error| error.to_string())
    }
    /// Runs the update's installer, which Windows does by ending this copy: it comes back only when it could not.
    fn run_installer(&self, update: &tauri_plugin_updater::Update, bytes: &[u8], pressed: bool) -> Result<(), String>;
    /// Makes the sign-in entry ready to read and change.
    fn add_sign_in_entry(&self, app: &AppHandle<R>) -> Result<(), String>;
    fn sign_in_entry<'a>(&'a self, app: &'a AppHandle<R>) -> Box<dyn SignInEntry + 'a>;
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Icon {
    NotYet,
    Made,
    Failed,
}

/// What an app that works in the background keeps, managed only for one that asked.
pub(crate) struct Background<R: Runtime> {
    menu: MenuOf<R>,
    may_restart: Option<MayRestart<R>>,
    pub(crate) pc: Box<dyn Pc<R>>,
    pub(crate) started: Started,
    icon: Mutex<Icon>,
    /// Whether a change to the menu waits for it to close.
    change_waits: AtomicBool,
    /// Whether the window has been shown since this copy started.
    shown: AtomicBool,
}

pub(crate) fn of<R: Runtime>(app: &AppHandle<R>) -> Option<tauri::State<'_, Background<R>>> {
    app.try_state::<Background<R>>()
}

/// Takes what the app asked for, in the window plugin's setup, before updates start. Nothing for an app that did not ask.
pub(crate) fn start<R: Runtime>(app: &AppHandle<R>, asked: &Asked, started: Started, pc: Box<dyn Pc<R>>, pace: updates::in_background::Pace) -> Result<(), &'static str> {
    let Some(menu) = &asked.menu else {
        return if asked.may_restart.is_some() { Err(NOT_IN_BACKGROUND) } else { Ok(()) };
    };
    let menu = *menu.downcast_ref::<MenuOf<R>>().ok_or(OTHER_RUNTIME)?;
    let may_restart = match &asked.may_restart {
        Some(may_restart) => Some(*may_restart.downcast_ref::<MayRestart<R>>().ok_or(OTHER_RUNTIME)?),
        None => None,
    };
    log::info!(
        "the app works in the background: closing its window hides it, and the icon by the clock brings it back{}",
        if started.hidden { "; this copy started with its window closed" } else { "" }
    );
    updates::in_background::start(app, started.data.clone(), pace);
    app.manage(Background { menu, may_restart, pc, started, icon: Mutex::new(Icon::NotYet), change_waits: AtomicBool::new(false), shown: AtomicBool::new(false) });
    // The entry's plugin cannot be registered from this plugin's own setup (updates::start).
    let app = app.clone();
    std::thread::spawn(move || first_start_of_entry(&app));
    Ok(())
}

/// Makes the sign-in entry ready, turns it on at the installed app's first start, and redraws the menu, which may have
/// been drawn before it could be read.
pub(crate) fn first_start_of_entry<R: Runtime>(app: &AppHandle<R>) {
    let Some(background) = of(app) else { return };
    if let Err(error) = background.pc.add_sign_in_entry(app) {
        log::warn!("open at sign-in: its switch does nothing, since Tauri's autostart plugin would not start: {error}");
        return;
    }
    let started = &background.started;
    let outcome = sign_in_entry::first_start(&*background.pc.sign_in_entry(app), started.installed, started.data.as_deref());
    let (level, line) = sign_in_entry::first_start_line(&outcome);
    log::log!(level, "{line}");
    refresh(app);
}

/// Makes the icon once the app is ready, so its menu function finds everything the app's own setup made. Sent to the
/// main thread from a thread of its own, since Tauri holds its plugins' lock while it hands out the event this comes
/// from (`settings::open_after_event` has why), and the app's function may take it.
pub(crate) fn ready<R: Runtime>(app: &AppHandle<R>) {
    if of(app).is_none() {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let on_main = app.clone();
        if let Err(error) = app.run_on_main_thread(move || make_icon(&on_main)) {
            log::warn!("the icon by the clock could not be sent to the main thread to be made: {error}");
        }
    });
}

pub(crate) fn make_icon<R: Runtime>(app: &AppHandle<R>) {
    let Some(background) = of(app) else { return };
    updates::in_background::drawing(app);
    match background.pc.make_icon(app, background.menu) {
        Ok(()) => {
            *background.icon.lock().unwrap() = Icon::Made;
            log::info!("the icon by the clock is made");
        }
        Err(error) => {
            *background.icon.lock().unwrap() = Icon::Failed;
            log::warn!("the icon by the clock could not be made ({error}), so closing the window quits the app");
            if never_shown(app) {
                log::info!("the window opens, since with no icon nothing else would bring it back");
                windows::bring_forward(app);
            }
        }
    }
}

/// Builds the app's menu again and gives it to the icon: for an app whose menu shows something of its own that changed.
/// The kit calls it whenever something it holds changes. Before the icon is made it does nothing, and while the menu is
/// open the change waits until it closes.
pub fn refresh<R: Runtime>(app: &AppHandle<R>) {
    let on_main = app.clone();
    if let Err(error) = app.run_on_main_thread(move || redraw(&on_main)) {
        log::warn!("the menu of the icon by the clock could not be sent to the main thread to change: {error}");
    }
}

fn redraw<R: Runtime>(app: &AppHandle<R>) {
    let Some(background) = of(app) else { return };
    if *background.icon.lock().unwrap() != Icon::Made {
        return;
    }
    if background.pc.menu_in_use(app) {
        if !background.change_waits.swap(true, Ordering::SeqCst) {
            log::info!("the menu of the icon by the clock is open, so its change waits until it closes");
            redraw_once_closed(app);
        }
        return;
    }
    updates::in_background::drawing(app);
    if let Err(error) = background.pc.set_menu(app, background.menu) {
        log::warn!("the menu of the icon by the clock could not change, so it keeps the one before: {error}");
    }
}

/// Looks at the open menu from a thread of its own until it is closed, then builds it as things stand then, once however
/// many changes came meanwhile. Each look is on the main thread, which goes on taking work while Windows shows a menu.
fn redraw_once_closed<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(LOOK_AT_MENU_EVERY);
        let (looked, still_open) = mpsc::channel();
        let on_main = app.clone();
        let sent = app.run_on_main_thread(move || {
            let Some(background) = of(&on_main) else { return };
            let open = background.pc.menu_in_use(&on_main);
            if !open {
                background.change_waits.store(false, Ordering::SeqCst);
                redraw(&on_main);
            }
            let _ = looked.send(open);
        });
        // No answer is an app that is ending.
        if sent.is_err() || still_open.recv() != Ok(true) {
            return;
        }
    });
}

/// The main window is closing: hides it instead, with the windows its pages opened closed, and says whether it did. An
/// app that did not ask to work in the background, or whose icon was not made, closes.
pub(crate) fn hide_instead<R: Runtime>(app: &AppHandle<R>) -> bool {
    let Some(background) = of(app) else { return false };
    if *background.icon.lock().unwrap() != Icon::Made {
        log::info!("the window was closed with no icon by the clock to bring it back, so the app quits");
        return false;
    }
    windows::close_opened(app);
    background.pc.hide_window(app);
    let place = background.pc.icon_place(app).unwrap_or_else(|| "which Windows has not placed yet".into());
    log::info!("the window was closed, so it is hidden and the app runs on; the icon by the clock, {place}, brings it back");
    true
}

/// Whether the window is to stay closed as the app starts (`show_once_placed`).
pub(crate) fn stays_closed<R: Runtime>(app: &AppHandle<R>) -> bool {
    never_shown(app) && of(app).is_some_and(|background| *background.icon.lock().unwrap() != Icon::Failed)
}

/// Whether this copy started with its window closed and the window has not been shown since.
pub(crate) fn never_shown<R: Runtime>(app: &AppHandle<R>) -> bool {
    of(app).is_some_and(|background| background.started.hidden && !background.shown.load(Ordering::SeqCst))
}

/// The window is about to show. The first time after a hidden start it is made to fit its screen, as
/// `show_once_placed` does for any other.
pub(crate) fn showing<R: Runtime>(app: &AppHandle<R>) {
    let Some(background) = of(app) else { return };
    if !background.shown.swap(true, Ordering::SeqCst) && background.started.hidden {
        #[cfg(target_os = "windows")]
        if let Some(window) = app.get_webview_window(crate::MAIN) {
            crate::fit::fit_to_screen(&window);
        }
        log::info!("the window is shown for the first time since the app started with it closed");
    }
}

/// Whether the app itself says an update may end it now; an app that gave no function always may.
pub(crate) fn app_allows<R: Runtime>(app: &AppHandle<R>) -> bool {
    of(app).and_then(|background| background.may_restart).map_or(true, |may_restart| may_restart(app))
}

/// The script that tells a page that has just loaded the version the app updated to, after an update.
pub(crate) fn updated_script<R: Runtime>(app: &AppHandle<R>) -> Option<String> {
    let version = of(app)?.started.after.as_ref()?.updated_to(app.package_info().version.to_string())?;
    Some(updates::updated_script(&version))
}

/// Opens the window, or brings it to the front: for the menu's Open, and for an app that started with it closed.
pub fn open<R: Runtime>(app: &AppHandle<R>) {
    windows::bring_forward(app);
}

/// Asks the releases for a newer version now; `update` says where it stands, and the menu is built again as it changes.
pub fn check_for_updates<R: Runtime>(app: &AppHandle<R>) {
    updates::check_for_update(app.clone(), true);
}

/// Installs the newer version, with the installer's progress bar showing, and opens the app again with its window.
pub fn install_update<R: Runtime>(app: &AppHandle<R>) {
    updates::install_update(app.clone());
}

/// Quits the app, which closing its window does not.
pub fn quit<R: Runtime>(app: &AppHandle<R>) {
    log::info!("Quit asked for");
    app.exit(0);
}

/// Whether the app opens when the person signs in to Windows, as Windows says now: turned off in Task Manager is off.
pub fn opens_at_sign_in<R: Runtime>(app: &AppHandle<R>) -> bool {
    of(app).is_some_and(|background| {
        background.pc.sign_in_entry(app).on().unwrap_or_else(|error| {
            log::warn!("open at sign-in: could not read whether it is on, so it shows as off: {error}");
            false
        })
    })
}

/// Turns opening at sign-in on or off, and builds the menu again.
pub fn set_opens_at_sign_in<R: Runtime>(app: &AppHandle<R>, on: bool) {
    let Some(background) = of(app) else { return };
    sign_in_entry::set(&*background.pc.sign_in_entry(app), on, background.started.data.as_deref());
    refresh(app);
}

#[cfg(all(target_os = "windows", not(test)))]
pub(crate) use this_pc::ThisPc;

#[cfg(all(target_os = "windows", not(test)))]
mod this_pc {
    use super::*;
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    use windows_sys::Win32::System::Threading::GetCurrentThreadId;
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetGUIThreadInfo, PeekMessageW, GUITHREADINFO, GUI_INMENUMODE, GUI_POPUPMENUMODE, MSG, PM_NOREMOVE, WM_COMMAND};

    /// The person's own PC.
    pub(crate) struct ThisPc;

    impl<R: Runtime> Pc<R> for ThisPc {
        fn make_icon(&self, app: &AppHandle<R>, menu: MenuOf<R>) -> tauri::Result<()> {
            let menu = menu(app)?;
            let mut icon = TrayIconBuilder::with_id(TRAY_ID)
                .tooltip(&app.package_info().name)
                .menu(&menu)
                // Tauri's default shows the menu on a left click too, where Windows apps open.
                .show_menu_on_left_click(false)
                .on_tray_icon_event(|icon, event| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                        open(icon.app_handle());
                    }
                });
            match app.default_window_icon() {
                Some(picture) => icon = icon.icon(picture.clone()),
                None => log::warn!("the app has no icon of its own (bundle.icon in tauri.conf.json), so its place by the clock is blank"),
            }
            icon.build(app).map(|_| ())
        }

        fn set_menu(&self, app: &AppHandle<R>, menu: MenuOf<R>) -> tauri::Result<()> {
            let menu = menu(app)?;
            app.tray_by_id(TRAY_ID).map_or(Ok(()), |icon| icon.set_menu(Some(menu)))
        }

        fn menu_in_use(&self, _: &AppHandle<R>) -> bool {
            let mut thread = GUITHREADINFO { cbSize: std::mem::size_of::<GUITHREADINFO>() as u32, ..Default::default() };
            let mut command = MSG::default();
            // SAFETY: Windows fills the two during the calls, and `thread` says its own size.
            unsafe {
                let open = GetGUIThreadInfo(GetCurrentThreadId(), &mut thread) != 0 && thread.flags & (GUI_INMENUMODE | GUI_POPUPMENUMODE) != 0;
                // Windows closes the menu first and then sends the line chosen, which only the menu it was in can read.
                open || PeekMessageW(&mut command, std::ptr::null_mut(), WM_COMMAND, WM_COMMAND, PM_NOREMOVE) != 0
            }
        }

        fn show_icon(&self, app: &AppHandle<R>, shown: bool) {
            if let Some(icon) = app.tray_by_id(TRAY_ID) {
                let _ = icon.set_visible(shown);
            }
        }

        fn icon_place(&self, app: &AppHandle<R>) -> Option<String> {
            let rect = app.tray_by_id(TRAY_ID)?.rect().ok()??;
            let position = rect.position.to_physical::<i32>(1.0);
            Some(format!("at {},{}", position.x, position.y))
        }

        fn hide_window(&self, app: &AppHandle<R>) {
            if let Some(window) = app.get_webview_window(crate::MAIN) {
                let _ = window.hide();
            }
        }

        fn window_open(&self, app: &AppHandle<R>) -> bool {
            app.webview_windows().values().any(|window| window.is_visible().unwrap_or(true))
        }

        fn page_answer(&self, app: &AppHandle<R>) -> Option<String> {
            updates::page_answer(app)
        }

        fn run_installer(&self, update: &tauri_plugin_updater::Update, bytes: &[u8], _pressed: bool) -> Result<(), String> {
            update.install(bytes).map_err(|error| error.to_string())
        }

        fn add_sign_in_entry(&self, app: &AppHandle<R>) -> Result<(), String> {
            sign_in_entry::register(app)
        }

        fn sign_in_entry<'a>(&'a self, app: &'a AppHandle<R>) -> Box<dyn SignInEntry + 'a> {
            Box::new(sign_in_entry::ThisPc(app))
        }
    }
}

/// A stand-in for Windows, which records what the app asked of it, and a mock app that works in the background on it.
#[cfg(test)]
pub(crate) mod stand_in {
    use super::*;
    use crate::test_support::Folder;
    use crate::updates::{in_background::Pace, Timing};
    use std::collections::VecDeque;
    use std::time::Duration;
    use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};

    #[derive(Default)]
    pub(crate) struct Windows {
        pub(crate) refuses_icon: bool,
        pub(crate) refuses_installer: bool,
        /// Refuses the sign-in entry, so the app's first start never draws the menu on a thread of its own.
        pub(crate) refuses_entry: bool,
        /// Whether a window is open, changed by the app hiding it, or by a test for the person.
        pub(crate) open: bool,
        pub(crate) icon_shown: bool,
        /// Where the update stood each time the menu was built.
        pub(crate) menus: Vec<Update>,
        /// Whether the person has the menu open, and how many times the app has looked.
        pub(crate) menu_open: bool,
        pub(crate) menu_looked_at: usize,
        /// Whether the menu was ever built while the version found was held, which freezes a Mac app: there the menu
        /// changes on the main thread, which takes that version for Update.
        pub(crate) menu_built_while_found_held: bool,
        /// Whether the menu was last built as part of taking an answer of the releases, so no other answer came between.
        pub(crate) menu_built_with_answer: bool,
        /// What the page answers, in order, the last one for good; none is a page that says nothing.
        pub(crate) page: VecDeque<Option<&'static str>>,
        pub(crate) page_asked: usize,
        /// Opens a window while the page answers, while the app does, or once the app has looked for one this many
        /// times, as the person can at any moment.
        pub(crate) opens_while_page_answers: bool,
        pub(crate) opens_while_app_answers: bool,
        /// Opens a window as a step sent to the main thread is about to run there.
        pub(crate) opens_before_main_thread_step: bool,
        pub(crate) on_main_thread: bool,
        pub(crate) opens_after_looks: Option<usize>,
        /// How many more times the app says it is at work; it is then done.
        pub(crate) app_at_work: usize,
        pub(crate) app_asked: Vec<Update>,
        /// Each installer run: its version, its bytes, and whether for a pressed Update.
        pub(crate) installed: Vec<(String, Vec<u8>, bool)>,
        pub(crate) entry: bool,
        pub(crate) entry_changes: Vec<bool>,
    }

    /// Shared with the test, and kept in the app for its menu's and its own functions.
    #[derive(Clone, Default)]
    pub(crate) struct StandIn(pub(crate) Arc<Mutex<Windows>>);

    impl StandIn {
        pub(crate) fn see<T>(&self, see: impl FnOnce(&mut Windows) -> T) -> T {
            see(&mut self.0.lock().unwrap())
        }
    }

    struct Entry(StandIn);

    impl SignInEntry for Entry {
        fn on(&self) -> Result<bool, String> {
            Ok(self.0.see(|windows| windows.entry))
        }
        fn set(&self, on: bool) -> Result<(), String> {
            self.0.see(|windows| {
                windows.entry = on;
                windows.entry_changes.push(on);
            });
            Ok(())
        }
    }

    impl Pc<MockRuntime> for StandIn {
        fn make_icon(&self, app: &AppHandle<MockRuntime>, menu: MenuOf<MockRuntime>) -> tauri::Result<()> {
            let _ = menu(app);
            if self.see(|windows| windows.refuses_icon) {
                return Err(tauri::Error::WindowNotFound);
            }
            self.see(|windows| windows.icon_shown = true);
            Ok(())
        }
        fn set_menu(&self, app: &AppHandle<MockRuntime>, menu: MenuOf<MockRuntime>) -> tauri::Result<()> {
            let _ = menu(app);
            Ok(())
        }
        fn menu_in_use(&self, _: &AppHandle<MockRuntime>) -> bool {
            self.see(|windows| {
                windows.menu_looked_at += 1;
                windows.menu_open
            })
        }
        fn show_icon(&self, _: &AppHandle<MockRuntime>, shown: bool) {
            self.see(|windows| windows.icon_shown = shown);
        }
        fn icon_place(&self, _: &AppHandle<MockRuntime>) -> Option<String> {
            None
        }
        fn hide_window(&self, _: &AppHandle<MockRuntime>) {
            self.see(|windows| windows.open = false);
        }
        fn window_open(&self, _: &AppHandle<MockRuntime>) -> bool {
            self.see(|windows| {
                let open = windows.open;
                if let Some(looks) = windows.opens_after_looks {
                    windows.open |= looks <= 1;
                    windows.opens_after_looks = looks.checked_sub(1);
                }
                open
            })
        }
        fn page_answer(&self, _: &AppHandle<MockRuntime>) -> Option<String> {
            self.see(|windows| {
                windows.page_asked += 1;
                windows.open |= windows.opens_while_page_answers;
                let answer = if windows.page.len() > 1 { windows.page.pop_front() } else { windows.page.front().copied() };
                answer.flatten().map(String::from)
            })
        }
        fn on_main_thread(&self, _: &AppHandle<MockRuntime>, step: Box<dyn FnOnce() + Send>) -> Result<(), String> {
            self.see(|windows| {
                windows.open |= windows.opens_before_main_thread_step;
                windows.on_main_thread = true;
            });
            step();
            self.see(|windows| windows.on_main_thread = false);
            Ok(())
        }
        fn run_installer(&self, update: &tauri_plugin_updater::Update, bytes: &[u8], pressed: bool) -> Result<(), String> {
            self.see(|windows| {
                assert!(pressed || windows.on_main_thread, "a window could have opened as the installer started");
                assert!(!windows.icon_shown, "the icon was still by the clock as the installer ran");
                windows.installed.push((update.version.clone(), bytes.to_vec(), pressed));
                if windows.refuses_installer { Err("Access is denied. (os error 5)".into()) } else { Ok(()) }
            })
        }
        fn add_sign_in_entry(&self, _: &AppHandle<MockRuntime>) -> Result<(), String> {
            if self.see(|windows| windows.refuses_entry) { Err("refused".into()) } else { Ok(()) }
        }
        fn sign_in_entry<'a>(&'a self, _: &'a AppHandle<MockRuntime>) -> Box<dyn SignInEntry + 'a> {
            Box::new(Entry(self.clone()))
        }
    }

    /// The app's own menu. A Mac makes a menu only on its main thread, where no test here runs, so this one says what it
    /// would have shown and makes none, which the stand-in takes for a menu.
    fn menu(app: &AppHandle<MockRuntime>) -> tauri::Result<Menu<MockRuntime>> {
        let stands = update(app);
        let held = !crate::updates::found_is_free(app);
        let with_answer = crate::updates::takes_an_answer(app);
        app.state::<StandIn>().see(|windows| {
            windows.menus.push(stands);
            windows.menu_built_while_found_held |= held;
            windows.menu_built_with_answer = with_answer;
        });
        Err(tauri::Error::WindowNotFound)
    }

    fn may_restart(app: &AppHandle<MockRuntime>) -> bool {
        let stands = update(app);
        app.state::<StandIn>().see(|windows| {
            windows.app_asked.push(stands);
            windows.open |= windows.opens_while_app_answers;
            let done = windows.app_at_work == 0;
            windows.app_at_work = windows.app_at_work.saturating_sub(1);
            done
        })
    }

    /// Looks only when a test calls for it, and waits for the app for a second of a test's time.
    pub(crate) const PACE: Pace = Pace {
        timing: Timing { look_every: Duration::from_secs(60 * 60), away_for: Duration::ZERO, ask_every: Duration::from_secs(60 * 60), check_within: Duration::from_secs(60) },
        ask_app_every: Duration::from_millis(1),
        give_up_after: Duration::from_millis(200),
    };

    pub(crate) fn site() -> crate::Site {
        crate::Site::new("https://app.example.com".parse().unwrap()).scheme("com.example.app").in_background(menu).may_restart(may_restart)
    }

    /// A mock app, its window built, that works in the background on `windows`, started with `args` and keeping its
    /// files in `data`.
    pub(crate) fn app(windows: &StandIn, args: &[&str], installed: bool, data: &Folder, updater: Option<serde_json::Value>, pace: Pace) -> tauri::App<MockRuntime> {
        let mut context = mock_context(noop_assets());
        if let Some(updater) = updater {
            context.config_mut().plugins.0.insert("updater".into(), updater);
        }
        let app = mock_builder().plugin(tauri_plugin_opener::init()).plugin(site().plugin()).build(context).unwrap();
        app.manage(windows.clone());
        site().window(&app, tauri::WebviewUrl::App("index.html".into())).build().unwrap();
        let args: Vec<OsString> = args.iter().map(OsString::from).collect();
        let started = Started::new(&args, installed, Some(data.0.clone()));
        start(app.handle(), &site().background, started, Box::new(windows.clone()), pace).unwrap();
        app
    }

    /// Waits for a fact another thread makes true, failing after a minute rather than hanging.
    pub(crate) fn wait_until(what: &str, mut fact: impl FnMut() -> bool) {
        for _ in 0..6000 {
            if fact() {
                return;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        panic!("{what}, after a minute");
    }
}

#[cfg(test)]
mod tests {
    use super::stand_in::{app, site, wait_until, StandIn, PACE};
    use super::*;
    use crate::test_support::Folder;
    use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};

    fn started(name: &str, args: &[&str], set: impl FnOnce(&mut stand_in::Windows)) -> (tauri::App<MockRuntime>, StandIn, Folder) {
        let data = Folder::new(name);
        let windows = StandIn::default();
        windows.see(set);
        let app = app(&windows, args, true, &data, None, PACE);
        (app, windows, data)
    }

    #[test]
    fn closing_the_window_hides_it_once_the_icon_is_made_and_quits_without_one() {
        let (app, windows, _data) = started("background-close", &[], |windows| windows.open = true);
        // Before the icon is made nothing would bring the window back.
        assert!(!hide_instead(app.handle()));
        make_icon(app.handle());
        assert!(windows.see(|windows| windows.icon_shown));
        assert!(hide_instead(app.handle()));
        assert!(!windows.see(|windows| windows.open), "the window was left open");

        let (app, windows, _data) = started("background-close-no-icon", &[], |windows| {
            windows.open = true;
            windows.refuses_icon = true;
        });
        make_icon(app.handle());
        assert!(!hide_instead(app.handle()));
        assert!(windows.see(|windows| windows.open));
    }

    #[test]
    fn a_menu_that_is_open_changes_once_it_is_closed() {
        let (app, windows, _data) = started("background-open-menu", &[], |windows| windows.refuses_entry = true);
        make_icon(app.handle());
        windows.see(|windows| windows.menu_open = true);
        let (drawn, looked) = windows.see(|windows| (windows.menus.len(), windows.menu_looked_at));
        for _ in 0..3 {
            refresh(app.handle());
        }
        wait_until("the open menu was never looked at again", || windows.see(|windows| windows.menu_looked_at) > looked + 5);
        assert_eq!(windows.see(|windows| windows.menus.len()), drawn, "the menu was given another while it was open");
        windows.see(|windows| windows.menu_open = false);
        // One menu takes all three changes, the next change goes in at once, and the next open menu waits again.
        wait_until("the closed menu never took its change", || windows.see(|windows| windows.menus.len()) > drawn);
        refresh(app.handle());
        assert_eq!(windows.see(|windows| windows.menus.len()), drawn + 2);
        windows.see(|windows| windows.menu_open = true);
        refresh(app.handle());
        assert_eq!(windows.see(|windows| windows.menus.len()), drawn + 2);
        windows.see(|windows| windows.menu_open = false);
        wait_until("the menu closed a second time never took its change", || windows.see(|windows| windows.menus.len()) > drawn + 2);
    }

    #[test]
    fn an_app_that_did_not_ask_quits_when_closed_and_has_none_of_it() {
        let app = mock_builder().plugin(tauri_plugin_opener::init()).plugin(crate::Site::new("https://app.example.com".parse().unwrap()).plugin()).build(mock_context(noop_assets())).unwrap();
        let handle = app.handle();
        start(handle, &Asked::default(), Started::default(), Box::new(StandIn::default()), PACE).unwrap();
        assert!(of(handle).is_none());
        assert!(!hide_instead(handle));
        assert!(!stays_closed(handle));
        assert!(!opens_at_sign_in(handle));
        assert!(!updates_by_themselves(handle));
        assert_eq!(update(handle), Update::Nothing);
        refresh(handle);
        ready(handle);
    }

    #[test]
    fn asking_the_app_before_an_update_needs_an_app_that_works_in_the_background() {
        let app = mock_builder().plugin(tauri_plugin_opener::init()).plugin(crate::Site::new("https://app.example.com".parse().unwrap()).plugin()).build(mock_context(noop_assets())).unwrap();
        let mut asked = site().background;
        asked.menu = None;
        assert_eq!(start(app.handle(), &asked, Started::default(), Box::new(StandIn::default()), PACE), Err(NOT_IN_BACKGROUND));
        // Functions of another runtime than the app's are told so, never called.
        let other: MenuOf<tauri::Wry> = |app| Menu::new(app);
        asked.menu = Some(Arc::new(other));
        assert_eq!(start(app.handle(), &asked, Started::default(), Box::new(StandIn::default()), PACE), Err(OTHER_RUNTIME));
    }

    #[test]
    fn a_start_at_sign_in_or_after_an_update_by_itself_keeps_the_window_closed_until_it_is_opened() {
        for (name, args, closed) in [
            ("background-hidden", &["--app-kit-hidden"][..], true),
            ("background-quiet", &["--app-kit-updated-from=0.0.9", "--app-kit-quiet-restart"], true),
            ("background-pressed", &["--app-kit-updated-from=0.0.9"], false),
            ("background-plain", &[], false),
        ] {
            let (app, _windows, _data) = started(name, args, |_| {});
            assert_eq!(stays_closed(app.handle()), closed, "{name}");
            make_icon(app.handle());
            assert_eq!(stays_closed(app.handle()), closed, "{name}, with its icon");
            open(app.handle());
            assert!(!never_shown(app.handle()), "{name}, once opened");
        }
    }

    // With no icon nothing would ever show the window of a copy that started with it closed.
    #[test]
    fn a_hidden_start_whose_icon_cannot_be_made_opens_its_window() {
        let (app, _windows, _data) = started("background-hidden-no-icon", &["--app-kit-hidden"], |windows| windows.refuses_icon = true);
        make_icon(app.handle());
        assert!(!never_shown(app.handle()));
        assert!(!stays_closed(app.handle()));
    }

    #[test]
    fn the_page_is_told_the_version_an_update_brought() {
        let (app, _windows, _data) = started("background-updated", &["--app-kit-updated-from=0.0.9", "--app-kit-quiet-restart"], |_| {});
        assert_eq!(updated_script(app.handle()).as_deref(), Some(r#"window.__APP_KIT_UPDATED__ = "0.1.0"; window.dispatchEvent(new Event("app-kit-updated"));"#));
        // The installer ran and the app is still the version it was.
        let (app, _windows, _data) = started("background-not-updated", &["--app-kit-updated-from=0.1.0"], |_| {});
        assert_eq!(updated_script(app.handle()), None);
        let (app, _windows, _data) = started("background-not-restarted", &[], |_| {});
        assert_eq!(updated_script(app.handle()), None);
    }

    #[test]
    fn it_opens_at_sign_in_from_its_first_start_until_the_person_turns_it_off() {
        let (app, windows, data) = started("background-sign-in", &[], |_| {});
        wait_until("the first start never turned open at sign-in on", || opens_at_sign_in(app.handle()));
        make_icon(app.handle());
        let before = windows.see(|windows| windows.menus.len());
        set_opens_at_sign_in(app.handle(), false);
        assert!(!opens_at_sign_in(app.handle()));
        assert!(windows.see(|windows| windows.menus.len()) > before, "the menu was not built again");
        // The next start leaves it off.
        let again = stand_in::app(&windows, &[], true, &data, None, PACE);
        first_start_of_entry(again.handle());
        assert!(!opens_at_sign_in(again.handle()));
        assert_eq!(windows.see(|windows| windows.entry_changes.clone()), [true, false]);
    }

    #[test]
    fn a_build_that_is_not_the_installed_app_never_turns_it_on() {
        let data = Folder::new("background-dev-run");
        let windows = StandIn::default();
        let app = app(&windows, &[], false, &data, None, PACE);
        first_start_of_entry(app.handle());
        assert!(windows.see(|windows| windows.entry_changes.is_empty()));
    }

    // The start page holds nothing to lose, so an app whose site is down still takes the update that mends it.
    #[test]
    fn only_a_background_apps_start_page_says_an_update_may_end_the_app() {
        use tauri::window::Color;
        let page = crate::StartPage::new(Color(10, 14, 31, 255), Color(224, 226, 235, 255));
        assert!(site().start_page_script("Example", &page, None).contains(r#""mayRestart":true"#));
        let other = crate::Site::new("https://app.example.com".parse().unwrap());
        assert!(!other.start_page_script("Example", &page, None).contains("mayRestart"));
        let start = include_str!("../../start/index.html");
        assert!(start.contains("if (settings?.mayRestart) window.__APP_KIT_MAY_RESTART__ = () => 'yes';"));
    }
}
