//! The Mac app's restart, after an update installs or into a newer build installed over it: the app quits first, and a
//! helper it leaves behind opens it again through macOS once this copy has exited.
//!
//! Tauri's own restart (since 2.12.2, tauri-apps/tauri#16449, open as of 2.12.6) runs `open -n` while this copy is
//! still running, and when two copies of one app run at once the Dock gives the new one an icon of its own beside the
//! pinned one, which then stays in the Dock's recent apps: another icon after every update. Opening the app only once
//! the old copy is gone keeps it in the icon the person pinned. Once Tauri fixes its restart, this file can go, and
//! its tests say what it held.
//!
//! The restart also tells the new copy what it restarted from, in two arguments of its own after the app's: the version
//! it ran (`--app-kit-updated-from=0.1.18`), so the new copy can tell the page it updated, and, after an update installed
//! by itself, that it comes back quietly (`--app-kit-quiet-restart`), opened in the background with its window left
//! closed. Each restart drops the ones it was started with before adding its own.

use std::ffi::OsString;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, Runtime};

/// Set once a relaunch is asked for, taken as the app exits.
static ASKED: Mutex<Option<Relaunch>> = Mutex::new(None);
/// macOS's opener, which opens the app through LaunchServices, so launchd owns it and it comes back in front as itself.
pub(crate) const OPENER: &str = "/usr/bin/open";
/// How long the helper waits for this copy to quit, in tenths of a second, before it opens the app anyway: an app slow
/// to quit gets a second icon rather than no restart.
const WAIT_TENTHS: u32 = 100;

/// The helper's script, run by `/bin/sh -c` with the arguments `pid tenths opener quiet bundle program args...`. It
/// waits for the process to exit, at most `tenths` tenths of a second, then opens the bundle with the app's arguments,
/// and if the opener fails, starts the program itself with them, as Tauri's restart does. The app comes back in front,
/// unless `quiet` is 1, when the opener's `-g` leaves it in the background.
const SCRIPT: &str = r#"pid=$1 tenths=$2 opener=$3 quiet=$4 bundle=$5 program=$6
shift 6
waited=0
while /bin/kill -0 "$pid" 2>/dev/null && [ "$waited" -lt "$tenths" ]; do
  /bin/sleep 0.1
  waited=$((waited + 1))
done
if [ "$quiet" = 1 ]; then
  "$opener" -n -g "$bundle" --args "$@"
else
  "$opener" -n "$bundle" --args "$@"
fi || exec "$program" "$@""#;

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

/// The arguments the new copy is opened with: the app's own, without the ones an earlier restart added, then this
/// restart's.
pub(crate) fn relaunch_args<'a>(args: impl IntoIterator<Item = &'a OsString>, relaunch: &Relaunch) -> Vec<OsString> {
    let ours = |arg: &OsString| arg.to_str().is_some_and(|arg| arg == QUIET || arg.starts_with(UPDATED_FROM));
    let mut kept: Vec<OsString> = args.into_iter().filter(|arg| !ours(arg)).cloned().collect();
    kept.push(format!("{UPDATED_FROM}{}", relaunch.from).into());
    if relaunch.quiet {
        kept.push(QUIET.into());
    }
    kept
}

/// What a copy was started after, read from its arguments: the restart it came from, if any.
pub(crate) fn launched_after<'a>(args: impl IntoIterator<Item = &'a OsString>) -> Option<Relaunch> {
    let args: Vec<&str> = args.into_iter().filter_map(|arg| arg.to_str()).collect();
    let from = args.iter().find_map(|arg| arg.strip_prefix(UPDATED_FROM))?;
    Some(Relaunch { quiet: args.contains(&QUIET), from: from.to_string() })
}

/// The app bundle a program runs from, `<name>.app` for `<name>.app/Contents/MacOS/<program>`, or none outside one, as
/// a dev run is.
pub(crate) fn bundle_of(program: &Path) -> Option<PathBuf> {
    if !crate::updates::in_app_bundle(program) {
        return None;
    }
    program.ancestors().nth(3).map(Path::to_path_buf)
}

/// The helper, which outlives this process: its own process group, nothing of this one's input or output.
fn helper<'a>(
    opener: &Path,
    pid: u32,
    tenths: u32,
    quiet: bool,
    bundle: &Path,
    program: &Path,
    args: impl IntoIterator<Item = &'a OsString>,
) -> Command {
    let mut command = Command::new("/bin/sh");
    command
        .arg("-c")
        .arg(SCRIPT)
        .arg("sh")
        .arg(pid.to_string())
        .arg(tenths.to_string())
        .arg(opener)
        .arg(if quiet { "1" } else { "0" })
        .arg(bundle)
        .arg(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0);
    command
}

/// Restarts the app. Inside an app bundle it quits through the app's usual exit, so the window state and the app's
/// own exit work run, and the helper is started as it exits (`exited`); outside one, Tauri's restart runs.
pub(crate) fn request<R: Runtime>(app: &AppHandle<R>, program: Option<&Path>, relaunch: Relaunch) {
    if program.and_then(bundle_of).is_some() {
        if relaunch.quiet {
            log::info!("restarting once this copy has quit, in the background with the window left closed");
        } else {
            log::info!("restarting once this copy has quit, so the app comes back in the Dock icon the person pinned");
        }
        *ASKED.lock().unwrap() = Some(relaunch);
        app.exit(0);
    } else {
        log::info!("restarting through Tauri, since this build runs outside an app bundle");
        app.request_restart();
    }
}

/// As the app exits, after a relaunch was asked for: starts the helper, through `opener`, or restarts through Tauri if
/// it cannot start.
pub(crate) fn exited<R: Runtime>(app: &AppHandle<R>, program: Option<&Path>, opener: &Path) {
    let Some(relaunch) = ASKED.lock().unwrap().take() else { return };
    let env = app.env();
    let pid = std::process::id();
    let args = relaunch_args(env.args_os.iter().skip(1), &relaunch);
    let started = match program.and_then(|program| bundle_of(program).map(|bundle| (bundle, program))) {
        Some((bundle, program)) => {
            helper(opener, pid, WAIT_TENTHS, relaunch.quiet, &bundle, program, &args).spawn().map_err(|error| error.to_string())
        }
        None => Err("the program is no longer inside an app bundle".to_string()),
    };
    match started {
        Ok(_) => log::info!("relaunch helper started, waiting for process {pid} to quit before opening the app again"),
        Err(error) => {
            log::warn!("could not start the relaunch helper ({error}), restarting through Tauri");
            tauri::process::restart(&env);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    use std::time::{Duration, Instant};

    /// A folder of its own for one test, emptied first.
    fn folder(name: &str) -> PathBuf {
        let folder = std::env::temp_dir().join(format!("app-kit-relaunch-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(&folder).unwrap();
        folder
    }

    /// A stand-in program that records whether process `$OLD` was still running, its own name, and each argument on a
    /// line of its own, then exits with `status`.
    fn stand_in(folder: &Path, name: &str, status: u8) -> PathBuf {
        let path = folder.join(name);
        let record = folder.join("record");
        let script = format!(
            "#!/bin/sh\nif /bin/kill -0 \"$OLD\" 2>/dev/null; then s=running; else s=exited; fi\nprintf '%s\\n' \"$s\" {name} \"$@\" >> '{}'\nexit {status}\n",
            record.display()
        );
        std::fs::write(&path, script).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path
    }

    fn args() -> Vec<OsString> {
        vec![OsString::from("--flag"), OsString::from("two words"), OsString::from("it's \"quoted\"")]
    }

    fn wait_for(what: &str, mut done: impl FnMut() -> bool) {
        let deadline = Instant::now() + Duration::from_secs(20);
        while !done() {
            assert!(Instant::now() < deadline, "{what} never happened");
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    fn record(folder: &Path) -> String {
        std::fs::read_to_string(folder.join("record")).unwrap_or_default()
    }

    const ARGS: &str = "--flag\ntwo words\nit's \"quoted\"\n";

    #[test]
    fn the_app_opens_only_once_the_old_copy_has_quit_with_its_arguments_intact() {
        let folder = folder("waits");
        let opener = stand_in(&folder, "open", 0);
        let program = stand_in(&folder, "program", 0);
        let mut old = Command::new("/bin/sleep").arg("60").spawn().unwrap();
        let bundle = Path::new("/Applications/Example App.app");
        let args = args();
        let mut waiter =
            helper(&opener, old.id(), WAIT_TENTHS, false, bundle, &program, &args).env("OLD", old.id().to_string()).spawn().unwrap();
        // The old copy quits only once the helper is polling it, and is reaped, since macOS still finds an unreaped
        // child by `kill -0`; the real app's parent, launchd, reaps it.
        let helper_pid = waiter.id().to_string();
        wait_for("the helper polling", || {
            Command::new("/usr/bin/pgrep").args(["-P", &helper_pid, "sleep"]).stdout(Stdio::null()).status().unwrap().success()
        });
        assert_eq!(record(&folder), "", "the helper opened the app while the old copy ran");
        old.kill().unwrap();
        old.wait().unwrap();
        wait_for("the helper finishing", || waiter.try_wait().unwrap().is_some());
        assert_eq!(record(&folder), format!("exited\nopen\n-n\n/Applications/Example App.app\n--args\n{ARGS}"));
        let _ = std::fs::remove_dir_all(&folder);
    }

    #[test]
    fn an_old_copy_that_never_quits_is_opened_after_the_wait_anyway() {
        let folder = folder("bound");
        let opener = stand_in(&folder, "open", 0);
        let program = stand_in(&folder, "program", 0);
        let mut old = Command::new("/bin/sleep").arg("60").spawn().unwrap();
        let args = args();
        let mut waiter = helper(&opener, old.id(), 3, false, Path::new("/Applications/Example.app"), &program, &args)
            .env("OLD", old.id().to_string())
            .spawn()
            .unwrap();
        wait_for("the helper finishing", || waiter.try_wait().unwrap().is_some());
        assert!(record(&folder).starts_with("running\nopen\n-n\n"), "{}", record(&folder));
        old.kill().unwrap();
        old.wait().unwrap();
        let _ = std::fs::remove_dir_all(&folder);
    }

    #[test]
    fn a_failing_opener_falls_back_to_starting_the_program_itself() {
        let folder = folder("fallback");
        let opener = stand_in(&folder, "open", 1);
        let program = stand_in(&folder, "program", 0);
        let args = args();
        // A process id that has exited, so the helper does not wait.
        let mut gone = Command::new("/usr/bin/true").spawn().unwrap();
        gone.wait().unwrap();
        let mut waiter = helper(&opener, gone.id(), WAIT_TENTHS, false, Path::new("/Applications/Example.app"), &program, &args)
            .env("OLD", gone.id().to_string())
            .spawn()
            .unwrap();
        wait_for("the helper finishing", || waiter.try_wait().unwrap().is_some());
        assert_eq!(
            record(&folder),
            format!("exited\nopen\n-n\n/Applications/Example.app\n--args\n{ARGS}exited\nprogram\n{ARGS}")
        );
        let _ = std::fs::remove_dir_all(&folder);
    }

    #[test]
    fn a_quiet_restart_opens_the_app_in_the_background() {
        let folder = folder("quiet");
        let opener = stand_in(&folder, "open", 0);
        let program = stand_in(&folder, "program", 0);
        let args = args();
        let mut gone = Command::new("/usr/bin/true").spawn().unwrap();
        gone.wait().unwrap();
        let mut waiter = helper(&opener, gone.id(), WAIT_TENTHS, true, Path::new("/Applications/Example.app"), &program, &args)
            .env("OLD", gone.id().to_string())
            .spawn()
            .unwrap();
        wait_for("the helper finishing", || waiter.try_wait().unwrap().is_some());
        assert_eq!(record(&folder), format!("exited\nopen\n-n\n-g\n/Applications/Example.app\n--args\n{ARGS}"));
        let _ = std::fs::remove_dir_all(&folder);
    }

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

    #[test]
    fn the_bundle_is_found_only_from_a_program_inside_one() {
        assert_eq!(
            bundle_of(Path::new("/Applications/Example App.app/Contents/MacOS/example")),
            Some(PathBuf::from("/Applications/Example App.app"))
        );
        assert_eq!(bundle_of(Path::new("/work/example/src-tauri/target/debug/example")), None);
        assert_eq!(bundle_of(Path::new("/work/Contents/MacOS/example")), None);
    }
}
