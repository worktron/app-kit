// Closing the Mac's window in full screen leaves full screen first and hides it once it is out, in a real window: hidden
// at once, it would leave its space up, empty and black. The window is the one `Site::window` builds, onto a page this
// test serves on loopback.
//
// No window of this test ever goes into full screen, which would take over the screen of whoever sits at the Mac. Tauri's
// window class is given a `toggleFullScreen:` that is only counted and never reaches macOS, and the test posts the
// notifications macOS sends as a window goes in and out, which Tauri and the plugin both follow. What macOS itself does is
// not held here: that it sends those notifications, in that order, and that the space goes with the window.
//
// The process is barred from the Dock and the menu bar and never activates, and the window is borderless, far off every
// screen, fully transparent and deaf to the mouse. macOS runs a web view only on the main thread, so this test is its own
// program (harness = false in Cargo.toml).

#[cfg(target_os = "macos")]
mod mac {
    use std::ffi::CStr;
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{mpsc, Mutex};
    use std::time::{Duration, Instant};

    use objc2::rc::Retained;
    use objc2::runtime::{AnyObject, Imp, Sel};
    use objc2::{ffi, sel, MainThreadMarker};
    use objc2_app_kit::{
        NSScreen, NSWindow, NSWindowDidEnterFullScreenNotification, NSWindowDidExitFullScreenNotification, NSWindowStyleMask,
        NSWindowWillEnterFullScreenNotification, NSWindowWillExitFullScreenNotification,
    };
    use objc2_foundation::{NSNotificationCenter, NSPoint, NSRect};
    use tauri::webview::PageLoadEvent;
    use tauri::{ActivationPolicy, Manager, RunEvent, Url, WebviewUrl, WebviewWindow, Wry};
    use tauri_plugin_app_kit_window::{show, Site, MAIN};

    /// How long the test waits for a step before it calls it failed. Each takes well under a second; this only keeps a
    /// broken window from holding the test run forever.
    const GIVE_UP_AFTER: Duration = Duration::from_secs(30);
    const LOOK_EVERY: Duration = Duration::from_millis(50);
    /// Where the window is put, in points from the main screen's corner: past any arrangement of displays.
    const OFF_SCREEN: f64 = -40000.0;

    /// How often the window was asked to go into or out of full screen.
    static TOGGLES: AtomicUsize = AtomicUsize::new(0);
    /// The plugin's log lines, as the app's log file would hold them.
    static LINES: Mutex<Vec<String>> = Mutex::new(Vec::new());

    struct Lines;

    impl log::Log for Lines {
        fn enabled(&self, metadata: &log::Metadata) -> bool {
            metadata.target().starts_with("tauri_plugin_app_kit_window")
        }
        fn log(&self, record: &log::Record) {
            if self.enabled(record.metadata()) {
                LINES.lock().unwrap().push(record.args().to_string());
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
            eprintln!("{line}\nlogged:\n{}", LINES.lock().unwrap().join("\n"));
        }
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

    fn overlaps(a: NSRect, b: NSRect) -> bool {
        a.origin.x < b.origin.x + b.size.width && b.origin.x < a.origin.x + a.size.width && a.origin.y < b.origin.y + b.size.height && b.origin.y < a.origin.y + a.size.height
    }

    /// The window's NSWindow, which macOS lists among the app's only once it has been shown.
    fn ns_window(window: &WebviewWindow<Wry>, _: MainThreadMarker) -> Retained<NSWindow> {
        // SAFETY: Tauri hands over the NSWindow it built, alive while the window is, on the main thread.
        unsafe { Retained::retain(window.ns_window().unwrap().cast()) }.unwrap()
    }

    extern "C-unwind" fn counted(_: *mut AnyObject, _: Sel, _: *mut AnyObject) {
        TOGGLES.fetch_add(1, Ordering::SeqCst);
    }

    extern "C-unwind" fn left_as_it_is(_: *mut AnyObject, _: Sel, frame: NSRect, _: *mut AnyObject) -> NSRect {
        frame
    }

    /// Adds `imp` to Tauri's own window class as `method`, in place of AppKit's, which the class inherits. The window's
    /// class itself is left alone: WebKit observes the window, for which macOS gives it a class of its own.
    fn replace_inherited(window: &NSWindow, method: Sel, imp: Imp, types: &CStr) {
        let mut class = window.class();
        while class.name() != c"TaoWindow" {
            class = class.superclass().unwrap_or_else(|| finish(1, "failed: the window is not of Tauri's window class"));
        }
        // SAFETY: `imp` has the signature `types` describes, the method's own, and this is the thread windows are used on.
        let added = unsafe { ffi::class_addMethod(std::ptr::from_ref(class).cast_mut(), method, imp, types.as_ptr()) };
        if !added.as_bool() {
            finish(1, &format!("failed: Tauri's window class has a {method} of its own now"));
        }
    }

    /// Puts the window off every screen, and has going into full screen only counted, before anything asks for it.
    fn make_still(window: &WebviewWindow<Wry>) {
        let still = window.clone();
        on_main(move |mtm| {
            let window = ns_window(&still, mtm);
            // SAFETY: each function has the signature of the method it stands for.
            let (counted, left) = unsafe {
                (
                    std::mem::transmute::<extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject), Imp>(counted),
                    std::mem::transmute::<extern "C-unwind" fn(*mut AnyObject, Sel, NSRect, *mut AnyObject) -> NSRect, Imp>(left_as_it_is),
                )
            };
            replace_inherited(&window, sel!(toggleFullScreen:), counted, c"v@:@");
            // Tauri gives the window its title bar back as it leaves full screen, and macOS moves one with a title bar onto a
            // screen as it shows.
            replace_inherited(&window, sel!(constrainFrameRect:toScreen:), left, c"{CGRect={CGPoint=dd}{CGSize=dd}}@:{CGRect={CGPoint=dd}{CGSize=dd}}@");
            window.setStyleMask(NSWindowStyleMask::Borderless);
            window.setFrameOrigin(NSPoint::new(OFF_SCREEN, OFF_SCREEN));
            window.setAlphaValue(0.0);
            window.setIgnoresMouseEvents(true);
        });
        hold_off_screen(window, "before it was shown");
    }

    /// Stops the test when its window is on any screen, or would be once shown.
    fn hold_off_screen(window: &WebviewWindow<Wry>, when: &str) {
        let window = window.clone();
        let on_screen = on_main(move |mtm| {
            let frame = ns_window(&window, mtm).frame();
            NSScreen::screens(mtm).iter().any(|screen| overlaps(frame, screen.frame()))
        });
        if on_screen {
            finish(1, &format!("failed: {when}, the window was on a screen, so the test stopped"));
        }
    }

    #[derive(Clone, Copy)]
    enum Says {
        WillEnter,
        DidEnter,
        WillExit,
        DidExit,
    }

    /// Posts what macOS posts as the window goes into or out of full screen, then waits for the main queue to run what
    /// that queued.
    fn macos_says(window: &WebviewWindow<Wry>, says: Says) {
        let window = window.clone();
        on_main(move |mtm| {
            // SAFETY: AppKit's own names, posted with the window they are about, as AppKit does.
            unsafe {
                let name = match says {
                    Says::WillEnter => NSWindowWillEnterFullScreenNotification,
                    Says::DidEnter => NSWindowDidEnterFullScreenNotification,
                    Says::WillExit => NSWindowWillExitFullScreenNotification,
                    Says::DidExit => NSWindowDidExitFullScreenNotification,
                };
                let window = ns_window(&window, mtm);
                NSNotificationCenter::defaultCenter().postNotificationName_object(name, Some(&window));
            }
        });
        on_main(|_| ());
    }

    fn enter_full_screen(window: &WebviewWindow<Wry>) {
        macos_says(window, Says::WillEnter);
        macos_says(window, Says::DidEnter);
        if window.is_fullscreen().ok() != Some(true) {
            finish(1, "failed: the notifications did not put the window in full screen as Tauri sees it");
        }
    }

    fn shown(window: &WebviewWindow<Wry>) -> bool {
        window.is_visible().unwrap()
    }

    fn page(listener: TcpListener) {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { continue };
            let mut request = String::new();
            let _ = BufReader::new(&stream).read_line(&mut request);
            let body = "<!doctype html><title>Full screen</title><p>The app's page</p>";
            let head = format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
            let _ = stream.write_all(head.as_bytes());
            let _ = stream.write_all(body.as_bytes());
        }
    }

    pub fn main() {
        log::set_logger(&Lines).unwrap();
        log::set_max_level(log::LevelFilter::Info);

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address: Url = format!("http://127.0.0.1:{}/", listener.local_addr().unwrap().port()).parse().unwrap();
        std::thread::spawn(move || page(listener));

        let (loaded, loads) = mpsc::channel::<()>();
        let watcher = tauri::plugin::Builder::<Wry>::new("close-in-full-screen-test")
            .on_page_load(move |webview, payload| {
                if webview.label() == MAIN && payload.event() == PageLoadEvent::Finished {
                    let _ = loaded.send(());
                }
            })
            .build();
        let site = Site::new(address.clone());
        let window_site = site.clone();
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        context.config_mut().identifier = "com.example.closeinfullscreen".into();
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
            let window = handle.get_webview_window(MAIN).unwrap();
            make_still(&window);

            show(&handle);
            wait_until("the window never showed", || shown(&window));
            window.close().unwrap();
            let hidden = "the window was closed, so it is hidden and the app runs on; Quit ends it";
            wait_until("an ordinary window never hid", || times_logged(hidden) == 1 && !shown(&window));
            if TOGGLES.load(Ordering::SeqCst) != 0 {
                finish(1, "failed: closing an ordinary window asked for full screen");
            }
            println!("ok: closed from an ordinary window, it hides at once");

            show(&handle);
            wait_until("the window never showed again", || shown(&window));
            enter_full_screen(&window);
            window.close().unwrap();
            wait_until("closed in full screen, the window never answered", || TOGGLES.load(Ordering::SeqCst) == 1 || !shown(&window));
            if !shown(&window) {
                finish(1, "failed: the window was hidden while still in full screen, which leaves its space up, empty and black");
            }
            macos_says(&window, Says::WillExit);
            // Closed again while it leaves: the window is looked at once a later event of the same window has been handled.
            window.close().unwrap();
            window.set_title("closed twice").unwrap();
            wait_until("the window never took its title", || window.title().unwrap() == "closed twice");
            if !shown(&window) {
                finish(1, "failed: the window was hidden before it was out of full screen");
            }
            macos_says(&window, Says::DidExit);
            let out = "the window is out of full screen, so it is hidden and the app runs on; Quit ends it";
            wait_until("out of full screen, the window never hid", || times_logged(out) == 1 && !shown(&window));
            if TOGGLES.load(Ordering::SeqCst) != 1 {
                finish(1, "failed: the window was asked to leave full screen more than once");
            }
            hold_off_screen(&window, "once it left full screen");
            println!("ok: closed in full screen, it leaves full screen first and hides once it is out");

            show(&handle);
            wait_until("the window never showed after full screen", || shown(&window));
            enter_full_screen(&window);
            window.close().unwrap();
            wait_until("closed in full screen again, the window never left it", || TOGGLES.load(Ordering::SeqCst) == 2);
            macos_says(&window, Says::WillExit);
            show(&handle);
            macos_says(&window, Says::DidExit);
            if !shown(&window) {
                finish(1, "failed: the window was hidden though the person had brought it back");
            }
            println!("ok: brought back before it is out of full screen, it stays");

            enter_full_screen(&window);
            macos_says(&window, Says::WillExit);
            macos_says(&window, Says::DidExit);
            if !shown(&window) || times_logged(out) != 1 {
                finish(1, "failed: leaving full screen without closing hid the window");
            }
            hold_off_screen(&window, "at the end");
            finish(0, "ok: leaving full screen without closing leaves the window up");
        });
        // On the Mac this ends the process itself and never returns, so an app that quits early is caught as it quits.
        app.run(|_, event| {
            if matches!(event, RunEvent::Exit) {
                finish(1, "failed: the app ended before the test did");
            }
        });
        unreachable!("the app ends the process");
    }
}

#[cfg(target_os = "macos")]
fn main() {
    mac::main()
}

#[cfg(not(target_os = "macos"))]
fn main() {}
