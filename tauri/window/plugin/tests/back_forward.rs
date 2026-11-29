// Back and Forward from the kit's History menu move the window's page, in a real Mac web view: the mocked runtime has
// no web view, so menu.rs's tests can only hold that each item reaches the window. The window is the one
// `Site::window` builds, hidden as it opens, onto two pages this test serves on loopback, with the menu `AppMenu`
// builds; each item is chosen as a click reaches it, its action performed from macOS's main queue. The process is
// barred from the Dock and the menu bar and never activates, so nothing reaches the screen. macOS runs a web view only
// on the main thread, so this test is its own program (harness = false in Cargo.toml).
//
// Not held here: which wins when the page itself takes ⌘[ or ⌘]. A window in a process barred from the Dock can never
// be the key window, so a key pressed in this test would go to the menu without passing the page, which a real window
// never does. That stays unknown.

#[cfg(target_os = "macos")]
mod mac {
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;
    use std::sync::mpsc;
    use std::time::{Duration, Instant};
    use tauri::webview::PageLoadEvent;
    use tauri::{ActivationPolicy, AppHandle, Manager, Url, WebviewUrl, Wry};
    use tauri_plugin_app_kit_window::{AppMenu, Site, MAIN};

    /// How long the test waits for a page to load or move before it calls the step failed. A move that works takes well
    /// under a second; this only keeps a broken window from holding the test run forever.
    const GIVE_UP_AFTER: Duration = Duration::from_secs(30);
    /// How often the test looks at the window's address while it waits for a move.
    const LOOK_EVERY: Duration = Duration::from_millis(50);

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

    /// Waits until the window's address is `expected`, and fails the test with `what` if it never is.
    fn wait_for(app: &AppHandle<Wry>, expected: &Url, what: &str) {
        let window = app.get_webview_window(MAIN).expect("the window");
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
        finish(1, &format!("failed: {what}: the window stayed at {last}, not {}", expected.path()));
    }

    pub fn main() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address: Url = format!("http://127.0.0.1:{}/", listener.local_addr().unwrap().port()).parse().unwrap();
        std::thread::spawn(move || serve(listener));
        let (one, two) = (address.join("/one").unwrap(), address.join("/two").unwrap());

        // Each page the window finishes loading, from a plugin of the test's own.
        let (loaded, loads) = mpsc::channel::<Url>();
        let watcher = tauri::plugin::Builder::<Wry>::new("back-forward-test")
            .on_page_load(move |webview, payload| {
                if webview.label() == MAIN && payload.event() == PageLoadEvent::Finished {
                    let _ = loaded.send(payload.url().clone());
                }
            })
            .build();
        let site = Site::new(address.clone());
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
            let loaded_page = |expected: &Url, what: &str| loop {
                match loads.recv_timeout(GIVE_UP_AFTER) {
                    Ok(url) if &url == expected => return,
                    Ok(_) => continue,
                    Err(_) => finish(1, &format!("failed: {what} never finished loading")),
                }
            };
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
            finish(0, "ok: Back and Forward from the History menu move the window's page back and forward a page");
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
