// Back and Forward from the kit's History menu move the window's page, in a real Mac web view: the mocked runtime has
// no web view, so menu.rs's tests can only hold that each item reaches the window. The window is the one
// `Site::window` builds, hidden as it opens, onto two pages this test serves on loopback, with the menu `AppMenu`
// builds; each item is chosen as a click reaches it, its action performed from macOS's main queue. The process is
// barred from the Dock and the menu bar and never activates, so nothing reaches the screen. macOS runs a web view only
// on the main thread, so this test is its own program (harness = false in Cargo.toml).
//
// Then the main page opens a popup, and with its window in front Back, Forward and View's Reload act on it and leave the
// main window's page as it was, with what the person typed there; with the Settings window in front they do nothing. The
// popup's window is made off screen and transparent while still hidden, and which window is in front is the test's to say
// (real_window/mod.rs).
//
// Not held here: which wins when the page itself takes ⌘[ or ⌘]. A window in a process barred from the Dock can never
// be the key window, so a key pressed in this test would go to the menu without passing the page, which a real window
// never does. That stays unknown.

#[cfg(target_os = "macos")]
mod real_window;

#[cfg(target_os = "macos")]
mod mac {
    use super::real_window::{hide_from_every_screen, put_in_front};
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;
    use std::sync::{mpsc, Mutex};
    use std::time::{Duration, Instant};
    use tauri::webview::PageLoadEvent;
    use tauri::{ActivationPolicy, AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Wry};
    use tauri_plugin_app_kit_window::{AppMenu, Site, MAIN, OPENED_PREFIX, SETTINGS_WINDOW};

    /// How long the test waits for a page to load or move before it calls the step failed. A move that works takes well
    /// under a second; this only keeps a broken window from holding the test run forever.
    const GIVE_UP_AFTER: Duration = Duration::from_secs(30);
    /// How often the test looks at the window's address while it waits for a move.
    const LOOK_EVERY: Duration = Duration::from_millis(50);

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

    fn serve(listener: TcpListener) {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { continue };
            let mut request = String::new();
            let _ = BufReader::new(&stream).read_line(&mut request);
            let path = request.split_whitespace().nth(1).unwrap_or("/").to_string();
            let body = format!("<!doctype html><title>{path}</title><p>The page at {path}</p>");
            let head = format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
            let _ = stream.write_all(head.as_bytes());
            let _ = stream.write_all(body.as_bytes());
        }
    }

    fn finish(code: i32, line: &str) -> ! {
        if code == 0 {
            println!("{line}");
        } else {
            eprintln!("{line}");
        }
        std::process::exit(code)
    }

    /// Chooses the item titled `title` in the menu titled `menu`, as a click does: its action goes to its target, from
    /// macOS's main queue, never from inside one of Tauri's callbacks.
    fn choose(menu: &'static str, title: &'static str) {
        dispatch2::DispatchQueue::main().exec_async(move || {
            use objc2::MainThreadMarker;
            use objc2_app_kit::NSApplication;
            let main_thread = MainThreadMarker::new().expect("the main queue runs on the main thread");
            let Some(bar) = NSApplication::sharedApplication(main_thread).mainMenu() else {
                finish(1, "failed: the app has no menu bar");
            };
            let Some(submenu) = (0..bar.numberOfItems()).filter_map(|at| bar.itemAtIndex(at)?.submenu()).find(|submenu| submenu.title().to_string() == menu)
            else {
                let titles: Vec<String> = (0..bar.numberOfItems()).filter_map(|at| bar.itemAtIndex(at)).map(|item| item.submenu().map_or(format!("{} (no submenu)", item.title()), |submenu| submenu.title().to_string())).collect();
                finish(1, &format!("failed: the menu bar has no {menu} menu, only {titles:?}"));
            };
            let Some(index) = (0..submenu.numberOfItems()).find(|at| submenu.itemAtIndex(*at).is_some_and(|item| item.title().to_string() == title)) else {
                finish(1, &format!("failed: the {menu} menu has no {title}"));
            };
            submenu.performActionForItemAtIndex(index);
        });
    }

    /// Waits until the main window's address is `expected`, and fails the test with `what` if it never is.
    fn wait_for(app: &AppHandle<Wry>, expected: &Url, what: &str) {
        wait_in(&app.get_webview_window(MAIN).expect("the window"), expected, what);
    }

    /// Waits until `window`'s address is `expected`, and fails the test with `what` if it never is.
    fn wait_in(window: &WebviewWindow<Wry>, expected: &Url, what: &str) {
        let started = Instant::now();
        let mut last = None;
        while started.elapsed() < GIVE_UP_AFTER {
            last = window.url().ok();
            if last.as_ref() == Some(expected) {
                return;
            }
            std::thread::sleep(LOOK_EVERY);
        }
        let last = last.map_or("nothing".into(), |url| url.path().to_string());
        finish(1, &format!("failed: {what}: {} stayed at {last}, not {}", window.label(), expected.path()));
    }

    /// Has the page write what the person typed there, `window.typed`, into its own address, and waits for `expected`
    /// ("undefined" on a page loaded since). Asked until it answers so, since a page being reloaded still answers as the
    /// old one until the new one takes its place.
    fn wait_for_typed(window: &WebviewWindow<Wry>, expected: &str, what: &str) {
        let wanted = format!("typed={expected}");
        let started = Instant::now();
        let mut last = None;
        while started.elapsed() < GIVE_UP_AFTER {
            window.eval("history.replaceState(null, '', location.pathname + '?typed=' + window.typed)").unwrap();
            std::thread::sleep(LOOK_EVERY);
            last = window.url().ok().and_then(|url| url.query().map(str::to_string));
            if last.as_deref() == Some(&wanted) {
                return;
            }
        }
        finish(1, &format!("failed: {what}: the page in {} answered {last:?}, not {wanted}", window.label()));
    }

    fn wait_for_line(line: &str) {
        let started = Instant::now();
        while !LINES.lock().unwrap().iter().any(|logged| logged == line) {
            if started.elapsed() > GIVE_UP_AFTER {
                finish(1, &format!("failed: the plugin never logged {line:?}, only {:?}", LINES.lock().unwrap()));
            }
            std::thread::sleep(LOOK_EVERY);
        }
    }

    pub fn main() {
        log::set_logger(&Lines).unwrap();
        log::set_max_level(log::LevelFilter::Info);
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address: Url = format!("http://127.0.0.1:{}/", listener.local_addr().unwrap().port()).parse().unwrap();
        std::thread::spawn(move || serve(listener));
        let (one, two) = (address.join("/one").unwrap(), address.join("/two").unwrap());

        // Each page a window finishes loading, with the window's label, from a plugin of the test's own.
        let (loaded, loads) = mpsc::channel::<(String, Url)>();
        let watcher = tauri::plugin::Builder::<Wry>::new("back-forward-test")
            .on_page_load(move |webview, payload| {
                if payload.event() == PageLoadEvent::Finished {
                    let _ = loaded.send((webview.label().to_string(), payload.url().clone()));
                }
            })
            .build();
        let site = Site::new(address.clone()).on_window_opened(hide_from_every_screen);
        let window_site = site.clone();
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        context.config_mut().identifier = "com.example.back-forward".into();
        let first = one.clone();
        let app = tauri::Builder::default()
            .activate_ignoring_other_apps(false)
            .plugin(tauri_plugin_opener::init())
            .plugin(site.plugin())
            .plugin(watcher)
            .menu(|app| AppMenu::new().build(app))
            .setup(move |app| {
                app.set_activation_policy(ActivationPolicy::Prohibited);
                window_site.window(app, WebviewUrl::External(first)).build()?;
                Ok(())
            })
            .build(context)
            .unwrap();

        let handle = app.handle().clone();
        std::thread::spawn(move || {
            let loaded_in = |label: &str, expected: &Url, what: &str| loop {
                match loads.recv_timeout(GIVE_UP_AFTER) {
                    Ok((loaded, url)) if loaded == label && &url == expected => return,
                    Ok(_) => continue,
                    Err(_) => finish(1, &format!("failed: {what} never finished loading")),
                }
            };
            let loaded_page = |expected: &Url, what: &str| loaded_in(MAIN, expected, what);
            loaded_page(&one, "the first page");
            let window = handle.get_webview_window(MAIN).expect("the window");
            window.navigate(two.clone()).unwrap();
            loaded_page(&two, "the second page");

            choose("History", "Back");
            wait_for(&handle, &one, "Back from the second page");
            choose("History", "Forward");
            wait_for(&handle, &two, "Forward from the first page again");
            // With nothing further forward, Forward leaves the page where it is: Back then still lands on the first page,
            // which it would not if Forward had moved the window anywhere.
            choose("History", "Forward");
            choose("History", "Back");
            wait_for(&handle, &one, "Back after a Forward with nothing to go forward to");
            println!("ok: with no window in front, Back and Forward move the main window's page");

            // A popup of the page's, in front, over a page with something typed in it.
            let (small_one, small_two) = (address.join("/small/one").unwrap(), address.join("/small/two").unwrap());
            window.eval("window.typed = 'kept'; window.open('/small/one', 'small', 'popup,width=400,height=300')").unwrap();
            let label = format!("{OPENED_PREFIX}1");
            loaded_in(&label, &small_one, "the popup's first page");
            let popup = handle.get_webview_window(&label).expect("the popup's window");
            popup.navigate(small_two.clone()).unwrap();
            loaded_in(&label, &small_two, "the popup's second page");
            put_in_front(Some(&popup));
            choose("History", "Back");
            wait_in(&popup, &small_one, "Back with the popup in front");
            choose("History", "Forward");
            wait_in(&popup, &small_two, "Forward with the popup in front");
            popup.eval("window.typed = 'kept'").unwrap();
            choose("View", "Reload");
            wait_for_typed(&popup, "undefined", "Reload with the popup in front never reloaded its page");
            wait_for(&handle, &one, "the main window, behind the popup");
            wait_for_typed(&window, "kept", "the main window's page, behind the popup, lost what was typed there");
            println!("ok: with a popup in front, Back, Forward and Reload act on its page, and the main window keeps its own");

            // The kit's Settings window, by its label, never shown here.
            let settings = WebviewWindowBuilder::new(&handle, SETTINGS_WINDOW, WebviewUrl::App("settings.html".into())).visible(false).build().unwrap();
            put_in_front(Some(&settings));
            choose("History", "Forward");
            choose("View", "Reload");
            wait_for_line("Forward chosen with Settings in front, so it does nothing");
            wait_for_line("Reload chosen with Settings in front, so it does nothing");
            wait_for_typed(&window, "kept", "the main window's page, behind Settings, lost what was typed there");
            println!("ok: with Settings in front, Forward and Reload do nothing");

            put_in_front(Some(&window));
            choose("View", "Reload");
            wait_for_typed(&window, "undefined", "Reload with the main window in front never reloaded its page");
            finish(0, "ok: Back, Forward and Reload act on the page of the window in front");
        });
        app.run(|_, _| {});
        finish(1, "failed: the app ended before Back and Forward were chosen");
    }
}

#[cfg(target_os = "macos")]
fn main() {
    mac::main()
}

#[cfg(not(target_os = "macos"))]
fn main() {}
