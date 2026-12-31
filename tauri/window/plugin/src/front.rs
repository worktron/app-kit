//! Which window the Mac menu's items for a page act on: the one in front, as the person sees it. Reload, Back and Forward
//! take any window in front, except that the kit's Settings window has nothing to reload or go back to; Find takes the
//! main window or one its pages opened. With none of those in front, each takes the main window. The zoom is the main
//! window's alone, and Settings and Sign Out are always its page's.

use std::sync::mpsc;
use tauri::{AppHandle, Manager, Runtime};

use crate::{on_site_window, MAIN, SETTINGS_WINDOW};

/// The label of the app's window in front: the one macOS sends keys to, or, while a panel such as About has them, the
/// one behind it that macOS still counts as the app's main window. Asked of the window each page is in rather than of
/// Tauri's own, since WebKit moves a page into a window of its own while a video on it fills the screen. Called on the
/// main thread, where a menu item's choice arrives and each window answers before this goes on.
pub(crate) fn label<R: Runtime>(app: &AppHandle<R>) -> Option<String> {
    let mut behind_a_panel = None;
    for (label, window) in app.webview_windows() {
        let (sent, answer) = mpsc::channel();
        let _ = window.with_webview(move |platform| {
            // SAFETY: the NSWindow the page is in, held by the runtime for as long as this closure runs, on the main
            // thread; the pointer is not kept past it.
            if let Some(window) = unsafe { (platform.ns_window() as *const objc2_app_kit::NSWindow).as_ref() } {
                let _ = sent.send((window.isKeyWindow(), window.isMainWindow()));
            }
        });
        match answer.try_recv() {
            Ok((true, _)) => return Some(label),
            Ok((false, true)) => behind_a_panel = Some(label),
            _ => {}
        }
    }
    behind_a_panel
}

/// The window Reload, Back and Forward act on with `front` in front, or None for the kit's Settings window, where they do
/// nothing: acting on the main window behind it would lose what was typed there.
pub(crate) fn moved(front: Option<&str>) -> Option<&str> {
    match front {
        Some(SETTINGS_WINDOW) => None,
        Some(label) => Some(label),
        None => Some(MAIN),
    }
}

/// The window Find acts on with `front` in front: the main one or one its pages opened, and the main one otherwise.
pub(crate) fn searched(front: Option<&str>) -> &str {
    front.filter(|label| on_site_window(label)).unwrap_or(MAIN)
}

/// How a log line names the window an item acted on, after the words every app's log has had for the main window alone.
pub(crate) fn named(label: &str) -> String {
    if label == MAIN { String::new() } else { format!(" in {label}") }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reload_back_and_forward_take_the_window_in_front_and_nothing_with_settings_in_front() {
        assert_eq!(moved(Some(MAIN)), Some(MAIN));
        assert_eq!(moved(Some("opened-2")), Some("opened-2"));
        // A window the app opens itself is one the person can be looking at too.
        assert_eq!(moved(Some("notes")), Some("notes"));
        assert_eq!(moved(Some(SETTINGS_WINDOW)), None);
        assert_eq!(moved(None), Some(MAIN));
    }

    #[test]
    fn find_takes_the_main_window_or_a_popup_in_front_and_the_main_window_otherwise() {
        assert_eq!(searched(Some("opened-2")), "opened-2");
        for front in [Some(MAIN), Some(SETTINGS_WINDOW), Some("notes"), None] {
            assert_eq!(searched(front), MAIN, "{front:?}");
        }
    }

    #[test]
    fn a_log_line_names_every_window_but_the_main_one() {
        assert_eq!(named(MAIN), "");
        assert_eq!(named("opened-2"), " in opened-2");
    }
}
