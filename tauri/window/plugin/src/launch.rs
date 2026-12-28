//! What a copy of the app was started after, told in arguments of the kit's own after the app's.
//!
//! A restart into an update names the version it ran (`--app-kit-updated-from=0.1.18`), so the new copy can tell the page
//! it updated, and, after an update installed by itself, says that it comes back quietly (`--app-kit-quiet-restart`),
//! with its window left closed. Each restart drops the ones it was started with before adding its own. On the Mac
//! relaunch.rs passes them; on Windows the update's installer does (updates/in_background.rs), and an app that works in
//! the background is started at sign-in with `--app-kit-hidden` (sign_in_entry.rs).

use std::ffi::OsString;

/// The argument that names the version a restart came from, `--app-kit-updated-from=<version>`, and the one that says
/// it came back quietly, after an update installed by itself.
const UPDATED_FROM: &str = "--app-kit-updated-from=";
const QUIET: &str = "--app-kit-quiet-restart";

/// A restart asked for: from the version running now, and whether quietly, in the background with the window closed.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Relaunch {
    pub(crate) quiet: bool,
    pub(crate) from: String,
}

impl Relaunch {
    /// The version the app updated to, when this restart brought it from another one than `running`: the page says so in
    /// the update line.
    pub(crate) fn updated_to(&self, running: String) -> Option<String> {
        (self.from != running).then_some(running)
    }
}

/// The argument Windows starts the app with when the person signs in, for an app that works in the background
/// (background.rs): the window stays closed.
#[cfg(any(target_os = "windows", test))]
pub(crate) const HIDDEN: &str = "--app-kit-hidden";

/// Whether Windows started this copy at sign-in, with its window to stay closed.
#[cfg(any(target_os = "windows", test))]
pub(crate) fn at_sign_in(args: impl IntoIterator<Item = impl AsRef<std::ffi::OsStr>>) -> bool {
    args.into_iter().any(|arg| arg.as_ref() == HIDDEN)
}

/// This restart's own arguments: the version it came from, and whether it comes back quietly.
pub(crate) fn own_args(relaunch: &Relaunch) -> Vec<String> {
    let mut own = vec![format!("{UPDATED_FROM}{}", relaunch.from)];
    if relaunch.quiet {
        own.push(QUIET.into());
    }
    own
}

/// The arguments the new copy is opened with: the app's own, without the ones an earlier restart added, then this
/// restart's.
#[cfg(target_os = "macos")]
pub(crate) fn relaunch_args<'a>(args: impl IntoIterator<Item = &'a OsString>, relaunch: &Relaunch) -> Vec<OsString> {
    let ours = |arg: &OsString| arg.to_str().is_some_and(|arg| arg == QUIET || arg.starts_with(UPDATED_FROM));
    let mut kept: Vec<OsString> = args.into_iter().filter(|arg| !ours(arg)).cloned().collect();
    kept.extend(own_args(relaunch).into_iter().map(OsString::from));
    kept
}

/// What a copy was started after, read from its arguments: the restart it came from, if any.
pub(crate) fn launched_after<'a>(args: impl IntoIterator<Item = &'a OsString>) -> Option<Relaunch> {
    let args: Vec<&str> = args.into_iter().filter_map(|arg| arg.to_str()).collect();
    let from = args.iter().find_map(|arg| arg.strip_prefix(UPDATED_FROM))?;
    Some(Relaunch { quiet: args.contains(&QUIET), from: from.to_string() })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_start_at_sign_in_says_so() {
        assert!(at_sign_in(["C:\\Example\\example.exe", "--app-kit-hidden"]));
        assert!(!at_sign_in(["C:\\Example\\example.exe", "com.example.app://open", "--app-kit-hidden=1"]));
    }

    #[cfg(target_os = "macos")]
    fn args() -> Vec<OsString> {
        vec![OsString::from("--flag"), OsString::from("two words"), OsString::from("it's \"quoted\"")]
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_new_copy_is_told_what_it_restarted_from_and_an_earlier_restarts_words_are_dropped() {
        let quiet = Relaunch { quiet: true, from: "0.1.18".into() };
        let pressed = Relaunch { quiet: false, from: "0.1.20".into() };
        let first = relaunch_args(&args(), &quiet);
        assert_eq!(first[..3], args()[..]);
        assert_eq!(first[3..], [OsString::from("--app-kit-updated-from=0.1.18"), OsString::from("--app-kit-quiet-restart")]);
        assert_eq!(launched_after(&first), Some(quiet));
        // The copy that came back quietly restarts again for Update: only the new restart's words are passed on.
        let second = relaunch_args(&first, &pressed);
        assert_eq!(second[3..], [OsString::from("--app-kit-updated-from=0.1.20")]);
        assert_eq!(launched_after(&second), Some(pressed));
        assert_eq!(launched_after(&args()), None);
    }
}
