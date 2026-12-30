// The app's own `<scheme>://open` brings a closed window back, and a sign-in's link loads a page that does not listen for
// one again with it, in a real Mac window: the mocked runtime reports every
// window as visible and records no show, so lib.rs's tests can only hold which links are taken. The window is the one
// `Site::window` builds, onto a page this test serves on loopback, hidden as closing it hides it. The link reaches the
// app as macOS sends one, an Apple Event asking it to open a URL, here sent by the test to its own process; AppKit hands
// it to Tauri's open event, which the plugin takes. The process is barred from the Dock and the menu bar and never
// activates, and the window is borderless, far off every screen, fully transparent and deaf to the mouse before the
// link shows it, so nothing reaches the screen; the test stops, before the link is sent, if it is on one. macOS runs a
// web view only on the main thread, so this test is its own program (harness = false in Cargo.toml).
//
// Not held here: that the app takes focus from the app in front. A process barred from the Dock can never be the
// active app, so focus shows only in an installed app.

#[cfg(target_os = "macos")]
mod mac {
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{mpsc, Mutex};
    use std::time::{Duration, Instant};

    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject};
    use objc2::{msg_send, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSScreen, NSWindowStyleMask};
    use objc2_foundation::{NSPoint, NSRect, NSString};
    use tauri::webview::PageLoadEvent;
    use tauri::{ActivationPolicy, Manager, Url, WebviewUrl, Wry};
    use tauri_plugin_app_kit_window::{Site, MAIN};

    /// Written with capitals, as a developer may: the links arrive in lower case all the same.
    const SCHEME: &str = "Com.Example.OpenLink";
    /// How long the test waits for the page to load or the window to come back before it calls the step failed. Each
    /// takes well under a second; this only keeps a broken window from holding the test run forever.
    const GIVE_UP_AFTER: Duration = Duration::from_secs(30);
    /// How often the test looks at the window while it waits.
    const LOOK_EVERY: Duration = Duration::from_millis(50);
    /// Where the window is put, in points from the main screen's corner: past any arrangement of displays.
    const OFF_SCREEN: f64 = -40000.0;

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

    fn logged(line: &str) -> bool {
        LINES.lock().unwrap().iter().any(|logged| logged == line)
    }

    fn finish(code: i32, line: &str) -> ! {
        if code == 0 {
            println!("{line}");
        } else {
            eprintln!("{line}");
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

    /// The link shows the window, as it must for a person. Here it is borderless, which macOS never pulls back onto a
    /// screen, far off every screen, transparent and deaf to the mouse. This runs once the page has loaded, since Tauri
    /// places a new window by a move it sends after the window is built, which would undo one made then.
    fn put_off_screen() {
        on_main(|mtm| {
            for window in NSApplication::sharedApplication(mtm).windows().iter() {
                window.setStyleMask(NSWindowStyleMask::Borderless);
                window.setFrameOrigin(NSPoint::new(OFF_SCREEN, OFF_SCREEN));
                window.setAlphaValue(0.0);
                window.setIgnoresMouseEvents(true);
            }
        });
    }

    /// Stops the test when a window of the test's is on any screen, or would be once shown, so nothing it does is
    /// ever seen. The app's own window counts even while hidden, since the link shows it.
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

    /// A four-character code, as Apple Events name their classes, ids and keywords.
    fn code(name: &[u8; 4]) -> u32 {
        u32::from_be_bytes(*name)
    }

    /// Sends this process the Apple Event macOS sends an app to open `link` (kInternetEventClass, kAEGetURL, the link
    /// as its direct object). An event sent to the process itself goes straight to its handler.
    fn open_link(link: &'static str) {
        let sent = on_main(move |_| unsafe {
            let class = AnyClass::get(c"NSAppleEventDescriptor").expect("Foundation has NSAppleEventDescriptor");
            let target: Retained<AnyObject> = msg_send![class, currentProcessDescriptor];
            let event: Retained<AnyObject> = msg_send![
                class,
                appleEventWithEventClass: code(b"GURL"),
                eventID: code(b"GURL"),
                targetDescriptor: &*target,
                returnID: -1i16,
                transactionID: 0i32
            ];
            let url: Retained<AnyObject> = msg_send![class, descriptorWithString: &*NSString::from_str(link)];
            let _: () = msg_send![&*event, setParamDescriptor: &*url, forKeyword: code(b"----")];
            // No reply wanted, and never interact: NSAppleEventSendNoReply | NSAppleEventSendNeverInteract.
            let reply: Option<Retained<AnyObject>> = msg_send![&*event, sendEventWithOptions: 1usize | 16usize, timeout: 5.0f64, error: std::ptr::null_mut::<*mut AnyObject>()];
            reply.is_some()
        });
        if !sent {
            finish(1, &format!("failed: the Apple Event to open {link} could not be sent to the test's own process"));
        }
    }

    /// How many times the window asked for its page.
    static PAGES_ASKED: AtomicUsize = AtomicUsize::new(0);

    fn page(listener: TcpListener) {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { continue };
            let mut request = String::new();
            let _ = BufReader::new(&stream).read_line(&mut request);
            if request.starts_with("GET / ") {
                PAGES_ASKED.fetch_add(1, Ordering::SeqCst);
            }
            let body = "<!doctype html><title>Open link</title><p>The app's page</p>";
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
        let watcher = tauri::plugin::Builder::<Wry>::new("open-link-test")
            .on_page_load(move |webview, payload| {
                if webview.label() == MAIN && payload.event() == PageLoadEvent::Finished {
                    let _ = loaded.send(());
                }
            })
            .build();
        let site = Site::new(address.clone()).scheme(SCHEME);
        let window_site = site.clone();
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        context.config_mut().identifier = "com.example.openlink".into();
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
            hold_off_screen("before the window was closed");
            let window = handle.get_webview_window(MAIN).unwrap();
            // Closing the window on the Mac hides it, and the app keeps running.
            window.hide().unwrap();
            wait_until("the window never hid", || window.is_visible().ok() == Some(false));
            hold_off_screen("once the window was closed");

            // A path after open, which the app does not handle, leaves the window closed; the log line that says so comes
            // after the decision, so the window is looked at once it is written.
            open_link("com.example.openlink://open/elsewhere");
            wait_until("a link with a path after open was never logged as ignored", || {
                logged("ignored a link to com.example.openlink://open: neither the app's open link nor a sign-in with a ticket and nonce it could take")
            });
            if window.is_visible().ok() != Some(false) {
                finish(1, "failed: a link with a path after open showed the window");
            }
            println!("ok: a link with a path after open leaves the closed window closed");

            open_link("com.example.openlink://open?from=a-page");
            wait_until("the open link never showed the closed window", || window.is_visible().ok() == Some(true));
            hold_off_screen("once the open link showed the window");
            if window.is_minimized().ok() != Some(false) {
                finish(1, "failed: the window came back minimized");
            }
            wait_until("the open link was never logged", || logged("brought the window forward for a link to com.example.openlink://open"));
            if window.url().unwrap().path() != "/" {
                finish(1, &format!("failed: the open link moved the page to {}", window.url().unwrap()));
            }
            println!("ok: the app's open link shows the closed window, logs it, and leaves the page where it was");

            // The page is at the site's front address and listens for no sign-in, as an old or an error page: it is loaded
            // again with the sign-in after the #, which alone would change the address and load nothing.
            let asked = PAGES_ASKED.load(Ordering::SeqCst);
            open_link("com.example.openlink://sign-in?ticket=a-ticket&nonce=0b6e2f5c-8d1a-4c3e-9f70-2a4b6c8d0e1f");
            wait_until("a page at the site's front address that does not listen was never loaded again with the sign-in", || {
                PAGES_ASKED.load(Ordering::SeqCst) > asked
            });
            if loads.recv_timeout(GIVE_UP_AFTER).is_err() {
                finish(1, "failed: the page loaded again with the sign-in never finished loading");
            }
            let url = window.url().unwrap();
            if url.path() != "/" || url.fragment() != Some("desktop_sign_in_ticket=a-ticket&desktop_sign_in_nonce=0b6e2f5c-8d1a-4c3e-9f70-2a4b6c8d0e1f") {
                finish(1, &format!("failed: the page loaded again without the sign-in, at {url}"));
            }
            hold_off_screen("once the sign-in came back");
            finish(0, "ok: a sign-in that comes back to a page at the site's front address loads it again with the sign-in");
        });
        app.run(|_, _| {});
        finish(1, "failed: the app ended before the open link was sent");
    }
}

#[cfg(target_os = "macos")]
fn main() {
    mac::main()
}

#[cfg(not(target_os = "macos"))]
fn main() {}
