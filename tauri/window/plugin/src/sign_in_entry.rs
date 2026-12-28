//! Opening the app when the person signs in to Windows, for an app that works in the background (background.rs), through
//! Tauri's autostart plugin: an entry under the app's productName in Windows' own list of programs it starts, which
//! Task Manager's Startup apps shows, and which Tauri's uninstaller removes by that name. The entry starts the app with
//! `--app-kit-hidden`, so its window stays closed.
//!
//! What the switch shows is read from Windows every time, never kept: an entry turned off in Task Manager counts as off.
//!
//! The installed app turns the entry on by itself once, at its first start, and never again: a mark in the app's data
//! folder says it was set once, written before Windows is asked and taken away again when Windows refuses, and written
//! by every change made through the switch, so the person's own choice is never overridden. An installer run by hand
//! over the app removes the entry, as its uninstall step does; the app then stays off, since it cannot tell that from
//! the person turning it off, and the log says so. Tests pass a stand-in for Windows, never a real registry.

use crate::kept::write_whole;
use std::path::Path;

/// The mark, in the app's data folder, that the entry has been set once: by itself at a first start, or by the person
/// through the switch.
pub(crate) const MARK: &str = "open-at-sign-in-set-once";

/// Windows' entry for the app, which the kit reads and changes: this PC's, or a test's stand-in.
pub(crate) trait SignInEntry {
    fn on(&self) -> Result<bool, String>;
    fn set(&self, on: bool) -> Result<(), String>;
}

/// What the first start did about the entry.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum FirstStart {
    /// Not the installed app, as a dev run is not, so left as it is.
    NotInstalled,
    /// Set once already, at an earlier start or by the person, so left as it is: on or off.
    SetBefore { on: bool },
    /// The mark could not be kept, with why: an entry turned on with no mark could be turned on again after the person
    /// turned it off, so it is left off.
    MarkNotKept(String),
    TurnedOn,
    /// Windows did not turn it on, with its words; the next start tries again.
    Refused(String),
}

/// Turns the entry on once, at the first start of the installed app.
pub(crate) fn first_start(entry: &dyn SignInEntry, installed: bool, data: Option<&Path>) -> FirstStart {
    if !installed {
        return FirstStart::NotInstalled;
    }
    let Some(data) = data else { return FirstStart::MarkNotKept("the app has no data folder".into()) };
    if data.join(MARK).exists() {
        return FirstStart::SetBefore { on: entry.on().unwrap_or(false) };
    }
    if let Err(error) = write_whole(data, MARK, "turned on at the first start\n") {
        return FirstStart::MarkNotKept(error.to_string());
    }
    let refused = match entry.set(true) {
        Ok(()) => match entry.on() {
            Ok(true) => return FirstStart::TurnedOn,
            Ok(false) => "Windows says it is still off".to_string(),
            Err(error) => error,
        },
        Err(error) => error,
    };
    if let Err(error) = std::fs::remove_file(data.join(MARK)) {
        log::warn!("open at sign-in: could not take away the mark after Windows refused ({error}), so no later start tries again");
    }
    FirstStart::Refused(refused)
}

/// The line the log says for what the first start did, and its level.
pub(crate) fn first_start_line(outcome: &FirstStart) -> (log::Level, String) {
    use log::Level::{Info, Warn};
    match outcome {
        FirstStart::NotInstalled => (Info, "open at sign-in: left as it is, since this build is not the installed app, as a dev run is not".into()),
        FirstStart::SetBefore { on: true } => (Info, "open at sign-in: on".into()),
        FirstStart::SetBefore { on: false } => (
            Info,
            "open at sign-in: off, turned off by the person here or in Task Manager, or removed by an installer run by hand; left so".into(),
        ),
        FirstStart::MarkNotKept(error) => {
            (Warn, format!("open at sign-in: not turned on at the first start, since the mark that it did could not be kept ({error})"))
        }
        FirstStart::TurnedOn => (Info, "open at sign-in: turned on at the first start".into()),
        FirstStart::Refused(error) => {
            (Warn, format!("open at sign-in: could not turn on at the first start ({error}); the next start tries again"))
        }
    }
}

/// Turns the entry on or off through the switch. The person chose, so the mark is written whatever Windows answers, and
/// a first start never overrides them.
pub(crate) fn set(entry: &dyn SignInEntry, on: bool, data: Option<&Path>) {
    let word = if on { "on" } else { "off" };
    let kept = match data {
        Some(data) => write_whole(data, MARK, &format!("turned {word} through the switch\n")).map_err(|error| error.to_string()),
        None => Err("the app has no data folder".into()),
    };
    if let Err(error) = kept {
        log::warn!("open at sign-in: could not keep the mark that it was set once ({error}), so a later start may set it again");
    }
    match entry.set(on) {
        Ok(()) => log::info!("open at sign-in: turned {word}"),
        Err(error) => log::warn!("open at sign-in: could not turn {word}: {error}"),
    }
}

#[cfg(all(target_os = "windows", not(test)))]
pub(crate) use this_pc::{register, ThisPc};

#[cfg(all(target_os = "windows", not(test)))]
mod this_pc {
    use super::SignInEntry;
    use tauri::{AppHandle, Manager, Runtime};
    use tauri_plugin_autostart::AutoLaunchManager;

    /// This PC's own entry, through Tauri's autostart plugin, which `register` adds; off until then.
    pub(crate) struct ThisPc<'a, R: Runtime>(pub(crate) &'a AppHandle<R>);

    impl<R: Runtime> ThisPc<'_, R> {
        fn ask<T>(&self, what: impl FnOnce(&AutoLaunchManager) -> Result<T, tauri_plugin_autostart::Error>) -> Result<T, String> {
            let entry = self.0.try_state::<AutoLaunchManager>().ok_or("Tauri's autostart plugin has not started")?;
            what(&entry).map_err(|error| error.to_string())
        }
    }

    impl<R: Runtime> SignInEntry for ThisPc<'_, R> {
        fn on(&self) -> Result<bool, String> {
            self.ask(|entry| entry.is_enabled())
        }

        fn set(&self, on: bool) -> Result<(), String> {
            self.ask(|entry| if on { entry.enable() } else { entry.disable() })
        }
    }

    /// Adds Tauri's autostart plugin, whose commands no page is granted. Called from a thread of its own, as the updater
    /// is registered (updates.rs), since Tauri holds its plugins' lock while each sets up.
    pub(crate) fn register<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
        app.plugin(tauri_plugin_autostart::Builder::new().arg(crate::launch::HIDDEN).build()).map_err(|error| error.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::Folder;
    use std::cell::{Cell, RefCell};

    /// A stand-in for Windows: whether the entry is on, whether it refuses a change, and each change asked for.
    struct StandIn {
        on: Cell<bool>,
        refuses: Cell<bool>,
        changes: RefCell<Vec<bool>>,
    }

    impl StandIn {
        fn new() -> Self {
            StandIn { on: Cell::new(false), refuses: Cell::new(false), changes: RefCell::new(Vec::new()) }
        }
    }

    impl SignInEntry for StandIn {
        fn on(&self) -> Result<bool, String> {
            Ok(self.on.get())
        }
        fn set(&self, on: bool) -> Result<(), String> {
            self.changes.borrow_mut().push(on);
            if self.refuses.get() {
                return Err("Access is denied.".into());
            }
            self.on.set(on);
            Ok(())
        }
    }

    #[test]
    fn the_installed_app_turns_it_on_at_its_first_start_and_never_again() {
        let data = Folder::new("sign-in-once");
        let windows = StandIn::new();
        assert_eq!(first_start(&windows, false, Some(&data.0)), FirstStart::NotInstalled);
        assert!(windows.changes.borrow().is_empty());
        assert_eq!(first_start(&windows, true, Some(&data.0)), FirstStart::TurnedOn);
        assert_eq!(first_start(&windows, true, Some(&data.0)), FirstStart::SetBefore { on: true });
        // Turned off in Task Manager, or removed by an installer run by hand: every later start leaves it off.
        windows.on.set(false);
        let left = first_start(&windows, true, Some(&data.0));
        assert_eq!(left, FirstStart::SetBefore { on: false });
        assert!(first_start_line(&left).1.contains("off, turned off by the person here or in Task Manager"));
        assert_eq!(*windows.changes.borrow(), [true]);
    }

    #[test]
    fn a_refusal_is_tried_again_at_the_next_start() {
        let data = Folder::new("sign-in-refused");
        let windows = StandIn::new();
        windows.refuses.set(true);
        let refused = first_start(&windows, true, Some(&data.0));
        assert_eq!(refused, FirstStart::Refused("Access is denied.".into()));
        assert_eq!(first_start_line(&refused).0, log::Level::Warn);
        windows.refuses.set(false);
        assert_eq!(first_start(&windows, true, Some(&data.0)), FirstStart::TurnedOn);
    }

    #[test]
    fn a_change_through_the_switch_before_the_first_start_ends_is_never_overridden() {
        for on in [true, false] {
            let data = Folder::new(if on { "sign-in-switch-on" } else { "sign-in-switch-off" });
            let windows = StandIn::new();
            set(&windows, on, Some(&data.0));
            assert_eq!(first_start(&windows, true, Some(&data.0)), FirstStart::SetBefore { on });
            assert_eq!(*windows.changes.borrow(), [on]);
        }
    }

    #[test]
    fn with_nowhere_to_keep_the_mark_it_stays_off() {
        let windows = StandIn::new();
        assert!(matches!(first_start(&windows, true, None), FirstStart::MarkNotKept(_)));
        let data = Folder::new("sign-in-unwritable");
        let file = data.0.join("a-file");
        std::fs::write(&file, "").unwrap();
        assert!(matches!(first_start(&windows, true, Some(&file)), FirstStart::MarkNotKept(_)));
        assert!(windows.changes.borrow().is_empty());
    }
}
