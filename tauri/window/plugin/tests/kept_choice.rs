// Settings… and Sign Out chosen before the page listens, in a real Mac web view, with the page half an app's site has
// (kept_choice/page.tsx, which bun bundles here): the mocked runtime loads no page, so menu.rs's tests can only hold what
// the window keeps. The window opens on a page of another address, as on the start page, then goes to the site, whose
// code this test holds back until it has chosen. The last item chosen before the page listened runs once it does, alone,
// and not again on the page after a reload. One chosen while a reload still waits for the site runs on the page that comes,
// and on the one that stayed when none does, never on both. One a page has run is not run again by a page at another host
// the window keeps, which cannot read what the page before it noted, going there or coming back.
//
// The process is barred from the Dock and the menu bar and never activates, and the window is borderless, far off every
// screen, fully transparent and deaf to the mouse before an item shows it, so nothing reaches the screen. macOS runs a web
// view only on the main thread, so this test is its own program (harness = false in Cargo.toml).
//
// Not held here: that a choice is forgotten after ten seconds, which menu.rs's tests and test/tauri-window.test.ts hold
// with times of their own.

#[cfg(target_os = "macos")]
mod mac {
    use std::io::{BufRead, BufReader, Write};
    use std::net::{TcpListener, TcpStream};
    use std::sync::{mpsc, Condvar, Mutex};
    use std::time::{Duration, Instant};

    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::{msg_send, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSMenu, NSWindowStyleMask};
    use objc2_foundation::{NSPoint, NSString};
    use tauri::webview::PageLoadEvent;
    use tauri::{ActivationPolicy, Manager, Url, WebviewUrl, WebviewWindow, Wry};
    use tauri_plugin_app_kit_window::{AppMenu, Site, MAIN};

    /// How long the test waits for a step before it calls it failed. Each takes well under a second; this only keeps a
    /// broken window from holding the test run forever.
    const GIVE_UP_AFTER: Duration = Duration::from_secs(30);
    const LOOK_EVERY: Duration = Duration::from_millis(50);

    /// What the site's server holds back until the test lets it go, "/" or "/app.js", whether it hangs up on "/" instead of
    /// answering, and how often "/" was asked for.
    struct Server {
        held: Option<&'static str>,
        hangs_up: bool,
        pages_asked: usize,
    }
    static SERVER: Mutex<Server> = Mutex::new(Server { held: None, hangs_up: false, pages_asked: 0 });
    static CHANGED: Condvar = Condvar::new();

    fn hold(held: Option<&'static str>) {
        SERVER.lock().unwrap().held = held;
        CHANGED.notify_all();
    }

    fn hang_up(hangs_up: bool) {
        SERVER.lock().unwrap().hangs_up = hangs_up;
    }

    fn pages_asked() -> usize {
        SERVER.lock().unwrap().pages_asked
    }

    /// What the plugin logs and each page's load, as it comes, so a failure says what the window did.
    struct Lines;

    impl log::Log for Lines {
        fn enabled(&self, metadata: &log::Metadata) -> bool {
            metadata.target().starts_with("tauri_plugin_app_kit_window")
        }
        fn log(&self, record: &log::Record) {
            if self.enabled(record.metadata()) {
                eprintln!("plugin: {}", record.args());
            }
        }
        fn flush(&self) {}
    }

    fn finish(code: i32, line: &str) -> ! {
        if code == 0 {
            println!("{line}");
        } else {
            eprintln!("{line}");
        }
        std::process::exit(code)
    }

    fn wait_until(what: &str, check: impl Fn() -> bool) {
        let started = Instant::now();
        while !check() {
            if started.elapsed() > GIVE_UP_AFTER {
                finish(1, &format!("failed: {what}"));
            }
            std::thread::sleep(LOOK_EVERY);
        }
    }

    /// The page's code as an app's build makes it, with bun, which the repository's tests run on.
    fn bundle() -> Vec<u8> {
        let page = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/kept_choice/page.tsx");
        let built = std::process::Command::new("bun").args(["build", page, "--target=browser", "--define", "process.env.NODE_ENV=\"production\""]).output();
        match built {
            Ok(built) if built.status.success() => built.stdout,
            Ok(built) => finish(1, &format!("failed: bun could not build the page: {}", String::from_utf8_lossy(&built.stderr))),
            Err(error) => finish(1, &format!("failed: bun could not be run to build the page: {error}")),
        }
    }

    /// Answers a request. The page takes its code as a module, as an app's build has it: as a plain script the bundle's own
    /// functions would be the window's, and React's `dispatchEvent` would stand in place of the one the menu calls.
    fn answer(mut stream: TcpStream, code: &[u8]) {
        let mut request = String::new();
        let _ = BufReader::new(&stream).read_line(&mut request);
        let path = request.split_whitespace().nth(1);
        eprintln!("server: {request:?}");
        {
            let mut server = SERVER.lock().unwrap();
            if path == Some("/") {
                server.pages_asked += 1;
            }
            let server = CHANGED.wait_while(server, |server| server.held.is_some() && server.held == path).unwrap();
            if path == Some("/") && server.hangs_up {
                return;
            }
        }
        let (kind, body): (&str, &[u8]) = match path {
            Some("/app.js") => ("text/javascript", code),
            Some("/start") => ("text/html", b"<!doctype html><title>Waiting for the site</title>"),
            _ => ("text/html", b"<!doctype html><title>Loading</title><div id=\"root\"></div><script type=\"module\" src=\"/app.js\"></script>"),
        };
        let head = format!("HTTP/1.1 200 OK\r\nContent-Type: {kind}; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
        let _ = stream.write_all(head.as_bytes());
        let _ = stream.write_all(body);
    }

    /// Serves the pages on a loopback port of its own, each request on a thread of its own, since one can be held.
    fn serve(code: &'static [u8]) -> Url {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://127.0.0.1:{}/", listener.local_addr().unwrap().port()).parse().unwrap();
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                std::thread::spawn(move || answer(stream, code));
            }
        });
        address
    }

    /// Runs `work` on the main thread from macOS's main queue, as a click's action arrives, and waits for its answer.
    fn on_main<T: Send + 'static>(work: impl FnOnce(MainThreadMarker) -> T + Send + 'static) -> T {
        let (sent, answer) = mpsc::channel();
        dispatch2::DispatchQueue::main().exec_async(move || {
            let _ = sent.send(work(MainThreadMarker::new().expect("the main queue runs on the main thread")));
        });
        answer.recv_timeout(GIVE_UP_AFTER).unwrap_or_else(|_| finish(1, "failed: the main thread stopped answering"))
    }

    fn put_off_screen() {
        on_main(|mtm| {
            for window in NSApplication::sharedApplication(mtm).windows().iter() {
                window.setStyleMask(NSWindowStyleMask::Borderless);
                window.setFrameOrigin(NSPoint::new(-40000.0, -40000.0));
                window.setAlphaValue(0.0);
                window.setIgnoresMouseEvents(true);
            }
        });
    }

    /// Chooses the item titled `title` in the app's own menu, the first, as a click does.
    fn choose(title: &'static str) {
        let chosen = on_main(move |mtm| {
            let menu: Option<Retained<NSMenu>> = NSApplication::sharedApplication(mtm).mainMenu().and_then(|bar| bar.itemAtIndex(0)?.submenu());
            let Some(menu) = menu else { return false };
            let Some(index) = (0..menu.numberOfItems()).find(|at| menu.itemAtIndex(*at).is_some_and(|item| item.title().to_string() == title)) else { return false };
            menu.performActionForItemAtIndex(index);
            true
        });
        if !chosen {
            finish(1, &format!("failed: the app's menu has no {title}"));
        }
    }

    fn page_title(window: &WebviewWindow<Wry>) -> String {
        let (sent, answer) = mpsc::channel::<String>();
        window
            .with_webview(move |platform| {
                let title: Option<Retained<NSString>> = unsafe { msg_send![platform.inner() as *mut AnyObject, title] };
                let _ = sent.send(title.map_or(String::new(), |title| title.to_string()));
            })
            .unwrap();
        answer.recv_timeout(GIVE_UP_AFTER).unwrap_or_else(|_| finish(1, "failed: the web view never gave its title"))
    }

    /// What the page itself says of its title and the choice it holds and took, for a failure's line.
    fn page_state(window: &WebviewWindow<Wry>) -> String {
        let (sent, answer) = mpsc::channel::<String>();
        let script = "JSON.stringify({ title: document.title, kept: window.__APP_KIT_MENU_KEPT__ ?? null, taken: sessionStorage.getItem('app-kit-menu-taken'), shown: document.visibilityState, now: Date.now() })";
        let asked = window.eval_with_callback(script, move |state| {
            let _ = sent.send(state);
        });
        asked.map_or_else(|error| error.to_string(), |()| answer.recv_timeout(GIVE_UP_AFTER).unwrap_or_else(|_| "nothing, its scripts do not run".into()))
    }

    fn wait_for_title(window: &WebviewWindow<Wry>, what: &str, expected: &str) {
        let started = Instant::now();
        while page_title(window) != expected {
            if started.elapsed() > GIVE_UP_AFTER {
                let title = page_title(window);
                finish(1, &format!("failed: {what}: the page's title is {title:?}, not {expected:?}; the page says {}", page_state(window)));
            }
            std::thread::sleep(LOOK_EVERY);
        }
        println!("ok: {what}");
    }

    pub fn main() {
        log::set_logger(&Lines).unwrap();
        log::set_max_level(log::LevelFilter::Info);
        let code: &'static [u8] = Box::leak(bundle().into_boxed_slice());
        let (site_address, start_address) = (serve(code), serve(code).join("/start").unwrap());
        let (loaded, loads) = mpsc::channel::<()>();
        let watcher = tauri::plugin::Builder::<Wry>::new("kept-choice-test")
            .on_page_load(move |webview, payload| {
                eprintln!("page: {:?} {}", payload.event(), payload.url().path());
                if webview.label() == MAIN && payload.event() == PageLoadEvent::Finished && payload.url().path() == "/start" {
                    let _ = loaded.send(());
                }
            })
            .build();
        // The same pages at another host, this Mac by its name.
        let other_address: Url = format!("http://localhost:{}/", start_address.port().unwrap()).parse().unwrap();
        let site = Site::new(site_address.clone()).keep_in_window("localhost");
        let window_site = site.clone();
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        context.config_mut().identifier = "com.example.kept-choice".into();
        // The start page is served here, as `tauri dev` serves it.
        context.config_mut().build.dev_url = Some(start_address.clone());
        let app = tauri::Builder::default()
            .activate_ignoring_other_apps(false)
            .plugin(tauri_plugin_opener::init())
            .plugin(site.plugin())
            .plugin(watcher)
            .menu(|app| AppMenu::new().settings().sign_out().build(app))
            .setup(move |app| {
                app.set_activation_policy(ActivationPolicy::Prohibited);
                window_site.window(app, WebviewUrl::External(start_address)).build()?;
                Ok(())
            })
            .build(context)
            .unwrap();

        let handle = app.handle().clone();
        std::thread::spawn(move || {
            if loads.recv_timeout(GIVE_UP_AFTER).is_err() {
                finish(1, "failed: the start page never finished loading");
            }
            put_off_screen();
            let window = handle.get_webview_window(MAIN).expect("the window");

            choose("Sign Out");
            choose("Settings…");
            window.navigate(site_address.clone()).unwrap();
            wait_for_title(&window, "Settings chosen after Sign Out on the start page runs once the site's page is up, and Sign Out does not", "listening, settings");

            // The page is there, with the title it has until its code runs.
            hold(Some("/app.js"));
            window.reload().unwrap();
            wait_for_title(&window, "the reloaded page is there, without its code", "Loading");
            choose("Sign Out");
            hold(None);
            wait_for_title(&window, "Sign Out chosen while the page's code was still loading runs once the page is up", "listening, sign-out");

            window.reload().unwrap();
            wait_for_title(&window, "the page after it does not run Sign Out again", "listening");
            choose("Settings…");
            wait_for_title(&window, "Settings chosen with the page listening runs at once, and nothing else has", "listening, settings");

            hold(Some("/"));
            let before = pages_asked();
            window.reload().unwrap();
            wait_until("the reload never asked the site for the page", || pages_asked() > before);
            choose("Sign Out");
            if page_title(&window) != "listening, settings" {
                finish(1, &format!("failed: the page about to go heard Sign Out: its title is {:?}", page_title(&window)));
            }
            hold(None);
            wait_for_title(&window, "Sign Out chosen while a reload waits for the site runs on the page that comes", "listening, sign-out");
            window.reload().unwrap();
            wait_for_title(&window, "and not on the one after that", "listening");

            hold(Some("/"));
            hang_up(true);
            let before = pages_asked();
            window.reload().unwrap();
            wait_until("the reload never asked the site for the page", || pages_asked() > before);
            choose("Settings…");
            hold(None);
            wait_for_title(&window, "when the site never answers the reload, the page that stayed runs what was chosen", "listening, settings");
            hang_up(false);
            window.reload().unwrap();
            wait_for_title(&window, "and the page after it does not", "listening");

            choose("Sign Out");
            wait_for_title(&window, "Sign Out runs on the site's page", "listening, sign-out");
            window.navigate(other_address).unwrap();
            wait_for_title(&window, "a page at another host, opened just after, does not run it again", "listening");
            choose("Settings…");
            wait_for_title(&window, "Settings chosen there runs there, and nothing else has", "listening, settings");
            window.navigate(site_address).unwrap();
            wait_for_title(&window, "back on the site just after, its page does not run Settings again", "listening");
            choose("Sign Out");
            wait_for_title(&window, "where only Sign Out, chosen there, runs", "listening, sign-out");
            finish(0, "ok: Settings and Sign Out chosen before the page listens run once it does");
        });
        app.run(|_, _| {});
        finish(1, "failed: the app ended before the test did");
    }
}

#[cfg(target_os = "macos")]
fn main() {
    mac::main()
}

#[cfg(not(target_os = "macos"))]
fn main() {}
