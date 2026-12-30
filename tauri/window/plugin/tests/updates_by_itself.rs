// A release installs by itself in a real Mac window, from a releases feed this test serves on loopback, into a scratch
// app bundle: published while the app runs, it is found when the window comes forward, waits while the window is on
// screen, is offered no more while it is withdrawn, starts installing once the window has been closed for the time `Site::update_test` gives, waits again when
// the window is opened while it downloads, installs once the window is closed again, waits while the page holds the
// restart, waits on while a popup window of the page's is open though the page says it may, and restarts quietly once
// that is closed, through a stand-in for macOS's opener that records what it
// was asked. Then the app as the restart opens it, with the arguments the stand-in recorded, keeps its window closed,
// tells the page it updated, and makes the window fit its screen the first time it is shown. Last, from the old version again, the page's Update pressed before any newer version was
// found asks the releases, installs the release published meanwhile and restarts into it in front.
//
// Each app is its own process, since an app reads the arguments it was started with and ends by quitting: this program
// starts itself three times, for the app before the update, the app after it and the app whose Update is pressed, and
// checks what each logged
// and what the restart recorded. The windows are borderless, far off every screen, fully transparent and deaf to the
// mouse, and the processes are barred from the Dock and the menu bar and never activate; the test stops if a window of
// its own is on a screen. macOS runs a web view only on the main thread, so this test is its own program (harness =
// false in Cargo.toml).
//
// Not held here: the five minutes and the hour the app waits (updates.rs's unit tests hold `next_step` to them), what
// macOS's opener does with `-g`, which only an installed app shows, and macOS telling the window it came forward, which
// a process that never activates is never told: the test calls what that event calls, `window_came_forward`.

#[cfg(target_os = "macos")]
mod mac {
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;
    use std::path::{Path, PathBuf};
    use std::process::{Command, Stdio};
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::{mpsc, Mutex};
    use std::time::{Duration, Instant};

    use base64::Engine;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyObject, Imp, Sel};
    use objc2::{ffi, sel, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSScreen, NSWindow, NSWindowStyleMask};
    use objc2_foundation::{NSPoint, NSRect, NSSize};
    use tauri::webview::PageLoadEvent;
    use tauri::{ActivationPolicy, Manager, RunEvent, Url, WebviewUrl, WebviewWindow, Wry};
    use tauri_plugin_app_kit_window::{show, show_once_placed, window_came_forward, Site, UpdateTest, MAIN};

    const SCHEME: &str = "com.example.updatesbyitself";
    const BEFORE: &str = "0.1.0";
    const AFTER: &str = "0.2.0";
    /// Which app this process is: none for the test itself, which starts the two apps.
    const PHASE: &str = "APP_KIT_UPDATES_BY_ITSELF_PHASE";
    /// The test's scratch folder, which the apps share with it.
    const SCRATCH: &str = "APP_KIT_UPDATES_BY_ITSELF_SCRATCH";
    /// How long the test waits for a step before it calls the step failed. Each takes well under a few seconds; this
    /// only keeps a broken app from holding the test run forever.
    const GIVE_UP_AFTER: Duration = Duration::from_secs(60);
    const LOOK_EVERY: Duration = Duration::from_millis(50);
    const OFF_SCREEN: f64 = -40000.0;
    /// What each app prints for each line the plugin logs, which the test reads from its output.
    const LOGGED: &str = "logged: ";

    static LINES: Mutex<Vec<String>> = Mutex::new(Vec::new());
    /// Set once the app is meant to quit, for its restart.
    static QUITS: AtomicBool = AtomicBool::new(false);
    /// Whether the feed names the newer version yet: it is published while the app runs.
    static PUBLISHED: AtomicBool = AtomicBool::new(false);
    /// While set, a download of the release is held unanswered, until the test lets it go.
    static DOWNLOAD_HELD: AtomicBool = AtomicBool::new(false);
    /// How many downloads of the release the app has started.
    static DOWNLOADS: AtomicUsize = AtomicUsize::new(0);

    struct Lines;

    impl log::Log for Lines {
        fn enabled(&self, metadata: &log::Metadata) -> bool {
            metadata.target().starts_with("tauri_plugin_app_kit_window")
        }
        fn log(&self, record: &log::Record) {
            if self.enabled(record.metadata()) {
                let line = record.args().to_string();
                println!("{LOGGED}{line}");
                let _ = std::io::stdout().flush();
                LINES.lock().unwrap().push(line);
            }
        }
        fn flush(&self) {}
    }

    fn times_logged(line: &str) -> usize {
        LINES.lock().unwrap().iter().filter(|logged| *logged == line).count()
    }

    fn finish(code: i32, line: &str) -> ! {
        if code == 0 {
            println!("{line}");
        } else {
            eprintln!("{line}");
        }
        let _ = std::io::stdout().flush();
        std::process::exit(code)
    }

    fn on_main<T: Send + 'static>(work: impl FnOnce(MainThreadMarker) -> T + Send + 'static) -> T {
        let (sent, answer) = mpsc::channel();
        dispatch2::DispatchQueue::main().exec_async(move || {
            let _ = sent.send(work(MainThreadMarker::new().expect("the main queue runs on the main thread")));
        });
        answer.recv_timeout(GIVE_UP_AFTER).unwrap_or_else(|_| finish(1, "failed: the main thread stopped answering"))
    }

    fn wait_until(what: &str, check: impl Fn() -> bool) {
        let started = Instant::now();
        while started.elapsed() < GIVE_UP_AFTER {
            if check() {
                return;
            }
            std::thread::sleep(LOOK_EVERY);
        }
        finish(1, &format!("failed: {what}"));
    }

    fn wait_for_line(line: &str) {
        wait_for_lines(line, 1);
    }

    fn wait_for_lines(line: &str, times: usize) {
        let check = || times_logged(line) >= times;
        let started = Instant::now();
        while started.elapsed() < GIVE_UP_AFTER {
            if check() {
                return;
            }
            std::thread::sleep(LOOK_EVERY);
        }
        finish(1, &format!("failed: logged \"{line}\" fewer than {times} times; logged:\n{}", LINES.lock().unwrap().join("\n")));
    }

    fn overlaps(a: NSRect, b: NSRect) -> bool {
        a.origin.x < b.origin.x + b.size.width && b.origin.x < a.origin.x + a.size.width && a.origin.y < b.origin.y + b.size.height && b.origin.y < a.origin.y + a.size.height
    }

    fn hide(window: &NSWindow) {
        window.setStyleMask(NSWindowStyleMask::Borderless);
        window.setFrameOrigin(NSPoint::new(OFF_SCREEN, OFF_SCREEN));
        window.setAlphaValue(0.0);
        window.setIgnoresMouseEvents(true);
    }

    fn put_off_screen() {
        on_main(|mtm| {
            for window in NSApplication::sharedApplication(mtm).windows().iter() {
                hide(&window);
            }
        });
    }

    /// The plugin calls this with a popup's window while it is still hidden, on the main thread.
    fn hide_from_every_screen(ns_window: *mut std::ffi::c_void) {
        // SAFETY: the plugin hands over the NSWindow Tauri built, alive for this call, on the main thread.
        hide(unsafe { &*(ns_window as *const NSWindow) });
    }

    fn inside(window: NSRect, screen: NSRect) -> bool {
        // Half a point for the rounding to the screen's pixels.
        let within = |start: f64, length: f64, room_start: f64, room: f64| start >= room_start - 0.5 && start + length <= room_start + room + 0.5;
        within(window.origin.x, window.size.width, screen.origin.x, screen.size.width) && within(window.origin.y, window.size.height, screen.origin.y, screen.size.height)
    }

    /// The window's NSWindow, which macOS lists among the app's only once it has been shown.
    fn ns_window(window: &WebviewWindow<Wry>, _: MainThreadMarker) -> Retained<NSWindow> {
        // SAFETY: Tauri hands over the NSWindow it built, alive while the window is, on the main thread.
        unsafe { Retained::retain(window.ns_window().unwrap().cast()) }.unwrap()
    }

    /// How often the window was asked to show, once `count_shows` has run.
    static SHOWS: AtomicUsize = AtomicUsize::new(0);

    /// Where the window was each of those times.
    static SHOWN_AT: Mutex<Vec<NSRect>> = Mutex::new(Vec::new());

    extern "C-unwind" fn counted(window: *mut AnyObject, _: Sel, _: *mut AnyObject) {
        // SAFETY: AppKit calls this on a window of the class it was added to, on the main thread.
        SHOWN_AT.lock().unwrap().push(unsafe { &*window.cast::<NSWindow>() }.frame());
        SHOWS.fetch_add(1, Ordering::SeqCst);
    }

    /// Has the app's window only count being shown: Tauri's own window class is given a `makeKeyAndOrderFront:`, which
    /// Tauri shows a window by, in place of AppKit's, which it inherits. The window's class itself is left alone: WebKit
    /// observes the window, for which macOS gives it a class of its own.
    fn count_shows(window: &NSWindow) {
        let mut class = window.class();
        while class.name() != c"TaoWindow" {
            class = class.superclass().unwrap_or_else(|| finish(1, "failed: the window is not of Tauri's window class"));
        }
        // SAFETY: `counted` has the method's own signature, and this is the thread windows are used on.
        let added = unsafe {
            let counted = std::mem::transmute::<extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject), Imp>(counted);
            ffi::class_addMethod(std::ptr::from_ref(class).cast_mut(), sel!(makeKeyAndOrderFront:), counted, c"v@:@".as_ptr())
        };
        if !added.as_bool() {
            finish(1, "failed: Tauri's window class shows a window its own way now");
        }
    }

    fn frame_of(window: &WebviewWindow<Wry>) -> NSRect {
        let window = window.clone();
        on_main(move |mtm| ns_window(&window, mtm).frame())
    }

    fn put_at(window: &WebviewWindow<Wry>, frame: NSRect) {
        let window = window.clone();
        on_main(move |mtm| ns_window(&window, mtm).setFrame_display(frame, false));
    }

    /// Stops the test when a window of the test's is on any screen, or would be once shown.
    fn hold_off_screen(when: &'static str) {
        let on_screen = on_main(|mtm| {
            let windows = NSApplication::sharedApplication(mtm).windows();
            let screens = NSScreen::screens(mtm);
            windows
                .iter()
                .filter(|window| window.isVisible() || window.class().name().to_string_lossy().contains("TaoWindow"))
                .filter(|window| screens.iter().any(|screen| overlaps(window.frame(), screen.frame())))
                .map(|window| format!("{} {:?}", window.class().name().to_string_lossy(), window.frame()))
                .next()
        });
        if let Some(window) = on_screen {
            finish(1, &format!("failed: {when}, a window of the test's was on a screen ({window}), so the test stopped"));
        }
    }

    /// Serves `respond`'s answer to each request's path until the process ends, each request on its own thread, so one
    /// held answer holds no other; returns the address.
    fn serve(respond: impl Fn(&str) -> (&'static str, Vec<u8>) + Send + Sync + 'static) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        let respond = std::sync::Arc::new(respond);
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { continue };
                let respond = respond.clone();
                std::thread::spawn(move || {
                let mut reader = BufReader::new(&stream);
                let mut request = String::new();
                let _ = reader.read_line(&mut request);
                // The rest of the head, so the client is not cut off mid-request.
                let mut line = String::new();
                while reader.read_line(&mut line).is_ok_and(|read| read > 2) {
                    line.clear();
                }
                let path = request.split(' ').nth(1).unwrap_or("/").to_string();
                let (kind, body) = respond(&path);
                let head = format!("HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                let _ = stream.write_all(head.as_bytes()).and_then(|()| stream.write_all(&body));
                });
            }
        });
        address
    }

    /// The page, whose answer to whether the app may restart is `window.answer`, "held" until the test changes it.
    fn page() -> String {
        serve(|_| {
            let body = "<!doctype html><title>Updates by itself</title><script>window.__APP_KIT_MAY_RESTART__ = () => window.answer || 'held';</script><p>The app's page</p>";
            ("text/html; charset=utf-8", body.as_bytes().to_vec())
        })
    }

    /// The site's scheme and host, as the log names it.
    fn address(window: &WebviewWindow<Wry>) -> String {
        let url = window.url().unwrap();
        format!("{}://{}", url.scheme(), url.host_str().unwrap())
    }

    /// What the page answers to `script`, as JSON.
    fn page_says(window: &WebviewWindow<Wry>, script: &str) -> String {
        let (sent, told) = mpsc::channel::<String>();
        let sent = Mutex::new(Some(sent));
        window
            .eval_with_callback(script, move |answer| {
                if let Some(sent) = sent.lock().unwrap().take() {
                    let _ = sent.send(answer);
                }
            })
            .unwrap();
        told.recv_timeout(GIVE_UP_AFTER).unwrap_or_else(|_| finish(1, "failed: the page never answered"))
    }

    fn scratch() -> PathBuf {
        PathBuf::from(std::env::var_os(SCRATCH).expect("the test passes its scratch folder"))
    }

    fn bundle() -> PathBuf {
        scratch().join("Applications/Example.app")
    }

    fn program() -> PathBuf {
        bundle().join("Contents/MacOS/example")
    }

    fn opener() -> PathBuf {
        scratch().join("open")
    }

    /// What the stand-in opener was asked, written under another name and renamed into place once it is whole.
    fn record() -> PathBuf {
        scratch().join("open.record")
    }

    /// An app bundle at `bundle` whose program says `version`.
    fn make_bundle(bundle: &Path, version: &str) {
        std::fs::create_dir_all(bundle.join("Contents/MacOS")).unwrap();
        std::fs::write(bundle.join("Contents/MacOS/example"), format!("#!/bin/sh\n# version {version}\n")).unwrap();
        let plist = format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<plist version=\"1.0\"><dict><key>CFBundleExecutable</key><string>example</string><key>CFBundleShortVersionString</key><string>{version}</string></dict></plist>\n"
        );
        std::fs::write(bundle.join("Contents/Info.plist"), plist).unwrap();
    }

    fn the_app<F: FnOnce(tauri::AppHandle<Wry>) + Send + 'static>(version: &str, updater: Option<serde_json::Value>, then: F) -> ! {
        log::set_logger(&Lines).unwrap();
        log::set_max_level(log::LevelFilter::Info);
        let address: Url = format!("{}/", page()).parse().unwrap();
        let (loaded, loads) = mpsc::channel::<()>();
        let watcher = tauri::plugin::Builder::<Wry>::new("updates-by-itself-test")
            .on_page_load(move |webview, payload| {
                if webview.label() == MAIN && payload.event() == PageLoadEvent::Finished {
                    let _ = loaded.send(());
                }
            })
            .build();
        let site = Site::new(address.clone()).scheme(SCHEME).on_window_opened(hide_from_every_screen).update_test(UpdateTest {
            program: program(),
            opener: opener(),
            look_every: Duration::from_millis(100),
            away_for: Duration::from_secs(1),
            ask_every: Duration::from_secs(60 * 60),
            check_within: Duration::from_secs(60),
        });
        let window_site = site.clone();
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        context.config_mut().identifier = SCHEME.into();
        context.package_info_mut().version = version.parse().unwrap();
        if let Some(updater) = updater {
            context.config_mut().plugins.0.insert("updater".into(), updater);
        }
        let app = tauri::Builder::default()
            .activate_ignoring_other_apps(false)
            .plugin(tauri_plugin_opener::init())
            .plugin(site.plugin())
            .plugin(watcher)
            .setup(move |app| {
                app.set_activation_policy(ActivationPolicy::Prohibited);
                window_site.window(app, WebviewUrl::External(address)).build()?;
                Ok(())
            })
            .build(context)
            .unwrap();
        let handle = app.handle().clone();
        std::thread::spawn(move || {
            if loads.recv_timeout(GIVE_UP_AFTER).is_err() {
                finish(1, "failed: the page never finished loading");
            }
            put_off_screen();
            hold_off_screen("once the page loaded");
            then(handle);
        });
        // On the Mac this ends the process itself and never returns, so an app that quits early is caught as it quits.
        app.run(|_, event| {
            if matches!(event, RunEvent::Exit) && !QUITS.load(Ordering::SeqCst) {
                finish(1, "failed: the app ended before the test was done with it");
            }
        });
        finish(0, "ok: the app quit to restart");
    }

    /// The minisign key a release is signed with, and the public half as tauri.conf.json holds it.
    fn signed_feed(archive: Vec<u8>) -> serde_json::Value {
        let pair = minisign::KeyPair::generate_unencrypted_keypair().unwrap();
        let public = base64::engine::general_purpose::STANDARD.encode(pair.pk.to_box().unwrap().into_string());
        let comment = format!("timestamp:1791649051\tfile:Example.app.tar.gz\tversion:{AFTER}");
        let signed = minisign::sign(None, &pair.sk, archive.as_slice(), Some(&comment), Some("signature from tauri secret key")).unwrap();
        let signature = base64::engine::general_purpose::STANDARD.encode(signed.into_string());
        let fixture = include_str!("../../../../test/fixtures/mac-release/latest.json").to_string();
        // The feed as it is before the newer version is published, naming the running one, and after.
        let latest = std::sync::Arc::new(Mutex::new([String::new(), String::new()]));
        let served = latest.clone();
        let address = serve(move |path| {
            if path == "/latest.json" {
                let published = PUBLISHED.load(Ordering::SeqCst) as usize;
                ("application/json", served.lock().unwrap()[published].as_bytes().to_vec())
            } else {
                DOWNLOADS.fetch_add(1, Ordering::SeqCst);
                while DOWNLOAD_HELD.load(Ordering::SeqCst) {
                    std::thread::sleep(LOOK_EVERY);
                }
                ("application/gzip", archive.clone())
            }
        });
        let feed = |version: &str| {
            fixture
                .replace("{version}", version)
                .replace("{pub_date}", "2026-11-30T21:31:00Z")
                .replace("{signature}", &signature)
                .replace("{url}", &format!("{address}/Example.app.tar.gz"))
        };
        *latest.lock().unwrap() = [feed(BEFORE), feed(AFTER)];
        serde_json::json!({
            "pubkey": public,
            "endpoints": [format!("{address}/latest.json")],
            "dangerousInsecureTransportProtocol": true,
        })
    }

    /// The app before the update: finds the release published while it runs once its window comes forward, waits while
    /// the window is on screen, starts installing once it is closed, waits again when it is opened during the download,
    /// installs once it is closed again, waits while the page holds the restart, and restarts quietly once it says yes.
    fn before() -> ! {
        let archive = std::fs::read(scratch().join("Example.app.tar.gz")).unwrap();
        let feed = signed_feed(archive);
        let restart_line = format!("restarting into version {AFTER} quietly: no window is on screen and the page says nothing would be lost");
        the_app(BEFORE, Some(feed), move |app| {
            let window = app.get_webview_window(MAIN).unwrap();
            window.show().unwrap();
            wait_until("the window never showed", || window.is_visible().ok() == Some(true));
            hold_off_screen("once the window showed");
            wait_for_line("no newer version is released");
            PUBLISHED.store(true, Ordering::SeqCst);
            window_came_forward(&app);
            wait_for_line(&format!("version {AFTER} is released, running {BEFORE}, offering Update"));
            println!("ok: a release published while the app runs is found when its window comes forward");
            wait_for_line(&format!("version {AFTER} waits to install by itself: a window of the app is on screen"));
            if std::fs::read_to_string(program()).unwrap().contains(AFTER) {
                finish(1, "failed: the release installed while the window was on screen");
            }
            println!("ok: a release found waits to install while the window is on screen");

            // The release is withdrawn, then published again.
            if page_says(&window, "window.__APP_KIT_UPDATE__ ?? 'none'") != "\"available\"" {
                finish(1, "failed: the page was not told of the release found");
            }
            PUBLISHED.store(false, Ordering::SeqCst);
            window_came_forward(&app);
            wait_for_line(&format!("version {AFTER} is no longer released, so it is no longer offered"));
            let told = page_says(&window, "window.__APP_KIT_UPDATE__ ?? 'none'");
            if told != "\"none\"" {
                finish(1, &format!("failed: the page still offers a release that was withdrawn: {told}"));
            }
            PUBLISHED.store(true, Ordering::SeqCst);
            window_came_forward(&app);
            wait_for_lines(&format!("version {AFTER} is released, running {BEFORE}, offering Update"), 2);
            println!("ok: a release withdrawn is offered on the page no more, and again once it is released again");

            let installing = format!("no window has been on screen for 1 second, installing version {AFTER} by itself");
            DOWNLOAD_HELD.store(true, Ordering::SeqCst);
            window.hide().unwrap();
            wait_for_line(&format!("version {AFTER} waits to install by itself until no window has been on screen for 1 second"));
            wait_for_line(&installing);
            wait_until("the app never started downloading the release", || DOWNLOADS.load(Ordering::SeqCst) == 1);
            window.show().unwrap();
            wait_until("the window never showed again", || window.is_visible().ok() == Some(true));
            hold_off_screen("once the window showed again");
            DOWNLOAD_HELD.store(false, Ordering::SeqCst);
            wait_for_line(&format!(
                "version {AFTER} downloaded, but a window of the app came on screen meanwhile, so it waits to install by itself"
            ));
            if std::fs::read_to_string(program()).unwrap().contains(AFTER) {
                finish(1, "failed: the release installed though the window was opened while it downloaded");
            }
            println!("ok: a window opened while the release downloads keeps it from installing");

            window.hide().unwrap();
            wait_for_lines(&installing, 2);
            wait_for_line(&format!(
                "version {AFTER} installed by itself; it restarts into it once no window is on screen and the page says nothing would be lost"
            ));
            if !std::fs::read_to_string(program()).unwrap().contains(AFTER) {
                finish(1, "failed: the app said it installed the release, but its bundle still holds the old program");
            }
            println!("ok: once the window was closed, the release installed by itself into the app's bundle");

            wait_for_line(&format!("version {AFTER} is installed and waits to restart: the page holds it (holdNewBuild, or reloadsItself false)"));
            if record().exists() {
                finish(1, "failed: the app restarted while the page held it");
            }
            println!("ok: the installed release waits to restart while the page holds it");

            // A popup window of the page's, hidden with the app as ⌘H hides it. Then the page says yes.
            // wry stops the app when the window a page's window.open comes from is on no screen, so the main window, hidden
            // all the while, is on one until the popup is open.
            if window.is_visible().ok() != Some(false) {
                finish(1, "failed: the main window was not hidden before the popup opened");
            }
            on_main(|mtm| {
                for window in NSApplication::sharedApplication(mtm).windows().iter() {
                    window.setFrameOrigin(NSPoint::new(100.0, 100.0));
                }
            });
            window.eval("window.open('/popup', 'popup', 'popup,width=300,height=200')").unwrap();
            wait_for_line(&format!("opened a window of the app's own, opened-1, for a popup of {}", address(&window)));
            put_off_screen();
            let popup = app.get_webview_window("opened-1").unwrap();
            wait_until("the popup never showed", || popup.is_visible().ok() == Some(true));
            hold_off_screen("once the popup opened");
            popup.hide().unwrap();
            window.eval("window.answer = 'yes'").unwrap();
            wait_for_line(&format!("version {AFTER} is installed and waits to restart: a popup window of the app is still open"));
            if record().exists() {
                finish(1, "failed: the app restarted with a popup window open");
            }
            println!("ok: the installed release waits to restart while a popup window is open, though the page says it may");

            QUITS.store(true, Ordering::SeqCst);
            popup.close().unwrap();
            wait_for_line(&restart_line);
            hold_off_screen("as the app restarted");
            // The app quits now; the test reads what the restart asked of the opener.
        });
    }

    /// The app whose page's Update is pressed before any newer version was found: it asks the releases then, installs
    /// the release published meanwhile and restarts into it, in front, as Update does.
    fn pressed() -> ! {
        let archive = std::fs::read(scratch().join("Example.app.tar.gz")).unwrap();
        let feed = signed_feed(archive);
        the_app(BEFORE, Some(feed), move |app| {
            let window = app.get_webview_window(MAIN).unwrap();
            window.show().unwrap();
            wait_until("the window never showed", || window.is_visible().ok() == Some(true));
            hold_off_screen("once the window showed");
            wait_for_line("no newer version is released");
            PUBLISHED.store(true, Ordering::SeqCst);
            QUITS.store(true, Ordering::SeqCst);
            // What the update line's Update does in an app whose window asks the releases first (lines.tsx takeUpdate).
            window.eval(format!("window.location.href = '{SCHEME}://update'")).unwrap();
            hold_off_screen("as Update was pressed");
            // The app quits once the release is in place, which can be before anything here prints, so the test reads
            // what it logged and what the restart asked of the opener; this only keeps an app that never quits from
            // holding the run.
            wait_for_line("this app never quits: the release Update asked for was never installed");
        });
    }

    /// The app after the update, as the restart opens it: its window stays closed, and the page is told it updated.
    fn after() -> ! {
        the_app(AFTER, None, |app| {
            wait_for_line(&format!(
                "updated from version {BEFORE} to {AFTER}, by itself while the window was closed, so the window stays closed; the update line says so"
            ));
            let window = app.get_webview_window(MAIN).unwrap();
            show_once_placed(&window);
            wait_for_line("the window stays closed, as it was when the update installed by itself; the Dock opens it");
            if window.is_visible().ok() != Some(false) {
                finish(1, "failed: the window showed after a quiet restart");
            }
            let told = page_says(&window, "window.__APP_KIT_UPDATED__ ?? null");
            if told != format!("\"{AFTER}\"") {
                finish(1, &format!("failed: the page was told it updated to {told}, not \"{AFTER}\""));
            }
            hold_off_screen("after the quiet restart");

            // The window comes back larger than any screen left, and off it, and the Dock opens it. From here showing it is
            // only counted (`count_shows`), so it can be placed on a screen with nothing drawn there.
            let counted = window.clone();
            on_main(move |mtm| count_shows(&ns_window(&counted, mtm)));
            put_at(&window, NSRect::new(NSPoint::new(OFF_SCREEN, OFF_SCREEN), NSSize::new(20000.0, 20000.0)));
            // Twice at once, as by a Dock click beside a link: the second does not get ahead of the fit.
            let twice = app.clone();
            on_main(move |_| {
                show(&twice);
                show(&twice);
            });
            wait_until("the Dock never showed the window", || SHOWS.load(Ordering::SeqCst) == 2);
            let shown_at = SHOWN_AT.lock().unwrap().clone();
            for frame in shown_at {
                if !on_main(move |mtm| NSScreen::screens(mtm).iter().any(|screen| inside(frame, screen.visibleFrame()))) {
                    finish(1, &format!("failed: the window first shown after the quiet restart was not made to fit a screen: {frame:?}"));
                }
            }
            // Only the first time: from then on the window stays where the person puts it.
            let left = NSRect::new(NSPoint::new(OFF_SCREEN, OFF_SCREEN), NSSize::new(500.0, 400.0));
            put_at(&window, left);
            show(&app);
            wait_until("the Dock never showed the window again", || SHOWS.load(Ordering::SeqCst) == 3);
            if frame_of(&window) != left {
                finish(1, "failed: the window was moved again the second time it was shown");
            }
            hold_off_screen("once the window was shown after the quiet restart");
            println!("ok: the first time the window shows after the quiet restart it is made to fit its screen, and only then");
            finish(0, "ok: after the quiet restart the window stays closed and the page is told the app updated");
        });
    }

    /// Runs this program as one of the apps, with `args`, and returns what it printed; fails the test if it failed.
    fn run_app(phase: &str, args: &[&str]) -> String {
        let mut child = Command::new(std::env::current_exe().unwrap())
            .args(args)
            .env(PHASE, phase)
            .env(SCRATCH, scratch_root())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let mut out = String::new();
        let mut err = String::new();
        child.stdout.take().unwrap().read_to_string(&mut out).unwrap();
        child.stderr.take().unwrap().read_to_string(&mut err).unwrap();
        let status = child.wait().unwrap();
        for line in out.lines().filter(|line| line.starts_with("ok: ")) {
            println!("{line}");
        }
        if !status.success() {
            eprintln!("{out}{err}");
            finish(1, &format!("failed: the app {phase} the update ended with {status}"));
        }
        out
    }

    /// The test's own folder, under the kit's folder for its tests' processes, never the system temporary folder.
    fn scratch_root() -> PathBuf {
        Path::new("/tmp/app-kit-tests").join(std::process::id().to_string()).join("updates-by-itself")
    }

    /// The test: makes the scratch app and the release, runs the app before the update and checks the restart it asked
    /// for, then runs the app the restart opens.
    fn test() -> ! {
        let root = scratch_root();
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        std::env::set_var(SCRATCH, &root);
        make_bundle(&bundle(), BEFORE);
        let release = root.join("release");
        make_bundle(&release.join("Example.app"), AFTER);
        let archived = Command::new("/usr/bin/tar")
            .arg("-czf")
            .arg(root.join("Example.app.tar.gz"))
            .arg("-C")
            .arg(&release)
            .arg("Example.app")
            .status()
            .unwrap();
        assert!(archived.success(), "tar could not make the release's archive");
        // The stand-in for macOS's opener, which records each argument on a line of its own.
        let record = record();
        std::fs::write(
            opener(),
            format!("#!/bin/sh\nprintf '%s\\n' \"$@\" > {0:?}.partial && /bin/mv {0:?}.partial {0:?}\n", record.display().to_string()),
        )
        .unwrap();
        Command::new("/bin/chmod").arg("+x").arg(opener()).status().unwrap();

        let out = run_app("before", &[]);
        if !out.contains(&format!("{LOGGED}restarting once this copy has quit, in the background with the window left closed")) {
            finish(1, "failed: the app before the update never asked for a quiet restart");
        }
        let quiet = format!("-n\n-g\n{}\n--args\n--app-kit-updated-from={BEFORE}\n--app-kit-quiet-restart\n", bundle().display());
        opener_asked(&quiet);
        println!("ok: the app restarts quietly, opened in the background, told the version it came from");

        run_app("after", &[&format!("--app-kit-updated-from={BEFORE}"), "--app-kit-quiet-restart"]);

        make_bundle(&bundle(), BEFORE);
        std::fs::remove_file(&record).unwrap();
        let out = run_app("pressed", &[]);
        for line in [
            "Update asked for before a newer version was found, asking the releases now".to_string(),
            format!("version {AFTER} is released, running {BEFORE}, installing it for Update"),
        ] {
            if !out.contains(&format!("{LOGGED}{line}\n")) {
                finish(1, &format!("failed: the app whose Update was pressed never logged \"{line}\""));
            }
        }
        println!("ok: Update pressed before a release was found asks the releases and installs the one they name");
        if !out.contains(&format!("{LOGGED}restarting once this copy has quit, so the app comes back in the Dock icon the person pinned")) {
            finish(1, "failed: the app whose Update was pressed never asked for a restart in front");
        }
        if !std::fs::read_to_string(program()).unwrap().contains(AFTER) {
            finish(1, "failed: Update said it installed the release, but the app's bundle still holds the old program");
        }
        opener_asked(&format!("-n\n{}\n--args\n--app-kit-updated-from={BEFORE}\n", bundle().display()));
        println!("ok: after Update the app restarts into the release in front, told the version it came from");
        let _ = std::fs::remove_dir_all(&root);
        finish(0, "ok: a release installs by itself while the window is closed and the app comes back quietly, saying it updated, and Update asks the releases first");
    }

    /// Checks the restart asked the stand-in opener for `expected`. The restart's helper outlives the app, waits for it
    /// to quit, then runs the opener, which renames its record into place once it is whole.
    fn opener_asked(expected: &str) {
        let record = record();
        let started = Instant::now();
        while !record.exists() && started.elapsed() < GIVE_UP_AFTER {
            std::thread::sleep(LOOK_EVERY);
        }
        let asked = std::fs::read_to_string(&record).unwrap_or_else(|_| finish(1, "failed: the restart never ran the opener"));
        if asked != expected {
            finish(1, &format!("failed: the restart asked the opener for\n{asked}rather than\n{expected}"));
        }
    }

    pub fn main() {
        match std::env::var(PHASE).as_deref() {
            Ok("before") => before(),
            Ok("after") => after(),
            Ok("pressed") => pressed(),
            _ => test(),
        }
    }
}

#[cfg(target_os = "macos")]
fn main() {
    mac::main()
}

#[cfg(not(target_os = "macos"))]
fn main() {}
