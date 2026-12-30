// A page's popup of its own site opens as a window of the app's own, in a real window: the mocked runtime has no web
// view, so lib.rs's tests can only hold which requests open one. The main window is the one `Site::window` builds, onto
// pages this test serves on loopback, never shown. Its page calls window.open with a size, as the films window of an
// app's visit does, and the test reads what the opened page reports in its own address: the main page's storage, its
// window.opener's page and an answer from the app through the grant. A second window.open with the same name must load
// in the same window and bring it forward, a window.open with no size and the opened page's link to another site must
// go out (to a stand-in for the default browser, so none opens), and once the opened window is closed the main page
// must still reach the app and a new popup must open a window again. An app's window-state plugin holds a size saved for
// the opened window's label in an earlier run, which must not replace the size the page asked for, and the popup moving
// on by itself must not bring it forward. A popup asked for larger than any screen, and off every one, must be made to fit
// inside one before it shows. On Windows the test ends by closing the main window with a popup open, which
// must close the popup too, so the app quits.
//
// On the Mac the process is barred from the Dock and the menu bar and never activates, and every window is borderless,
// far off every screen, fully transparent and deaf to the mouse: the opened window is made so while still hidden, before
// the plugin shows it, and the test stops if a window of its is on a screen. macOS runs a web view only on the main
// thread, so this test is its own program (harness = false in Cargo.toml). On Windows it runs on GitHub's Windows
// machine (.github/workflows/windows-window-test.yml), whose screen no one is looking at.
//
// Not held here: that the opened window takes focus from the app in front, which a process barred from the Dock never
// can on the Mac.

#[cfg(any(target_os = "macos", target_os = "windows"))]
mod real {
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;
    use std::sync::{mpsc, Mutex};
    use std::time::{Duration, Instant};

    use tauri::webview::PageLoadEvent;
    use std::sync::atomic::{AtomicBool, Ordering};
    use tauri::ipc::CapabilityBuilder;
    use tauri::{AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindow, Wry};
    use tauri_plugin_window_state::StateFlags;
    use tauri_plugin_app_kit_window::{Site, MAIN, OPENED_PREFIX};

    /// How long the test waits for a page to load or a window to open before it calls the step failed. Each takes well
    /// under a second; this only keeps a broken window from holding the test run forever.
    const GIVE_UP_AFTER: Duration = Duration::from_secs(30);
    /// How often the test looks while it waits.
    const LOOK_EVERY: Duration = Duration::from_millis(50);
    /// The opened page's report once the app has answered it: the address it was opened on, then what it found.
    const ANSWERED: &str = "&storage=from-main&opener=%2F&app=answered";

    /// The size the page asks for, and the one an earlier run's window-state saved for opened-1, in pixels.
    const ASKED: (f64, f64) = (640.0, 480.0);
    const SAVED: (u32, u32) = (1100, 800);

    /// Set once the test closes the main window on Windows, when the app quitting is the step passing.
    static CLOSING_MAIN: AtomicBool = AtomicBool::new(false);

    /// The plugin's log lines, as the app's log file would hold them.
    static LINES: Mutex<Vec<String>> = Mutex::new(Vec::new());
    /// The windows that have finished loading a page. wry stops the app when a window with no page yet is asked its
    /// address, so only these are asked.
    static LOADED: Mutex<Vec<String>> = Mutex::new(Vec::new());
    /// What the window sent out, which the default browser would have been handed.
    static SENT_OUT: Mutex<Vec<String>> = Mutex::new(Vec::new());

    struct Lines;

    impl log::Log for Lines {
        fn enabled(&self, metadata: &log::Metadata) -> bool {
            metadata.target().starts_with("tauri_plugin_app_kit_window")
        }
        fn log(&self, record: &log::Record) {
            if self.enabled(record.metadata()) {
                // Each line as it comes too, so a run that stops says how far it got.
                eprintln!("plugin: {}", record.args());
                LINES.lock().unwrap().push(record.args().to_string());
            }
        }
        fn flush(&self) {}
    }

    fn logged_times(start: &str) -> usize {
        LINES.lock().unwrap().iter().filter(|line| line.starts_with(start)).count()
    }

    fn sent_out(url: &Url) {
        SENT_OUT.lock().unwrap().push(url.to_string());
    }

    fn was_sent_out(start: &str) -> bool {
        SENT_OUT.lock().unwrap().iter().any(|url| url.starts_with(start))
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
        while started.elapsed() < GIVE_UP_AFTER {
            if check() {
                return;
            }
            std::thread::sleep(LOOK_EVERY);
        }
        finish(1, &format!("failed: {what}"));
    }

    fn opened(app: &AppHandle<Wry>) -> Vec<WebviewWindow<Wry>> {
        let mut windows: Vec<_> = app.webview_windows().into_iter().filter(|(label, _)| label.starts_with(OPENED_PREFIX)).map(|(_, window)| window).collect();
        windows.sort_by_key(|window| window.label().to_string());
        windows
    }

    /// The address a window's page is on, with what its page reported in it.
    fn reported(window: &WebviewWindow<Wry>) -> String {
        if !LOADED.lock().unwrap().iter().any(|label| label == window.label()) {
            return String::new();
        }
        window.url().map(|url| format!("{}?{}", url.path(), url.query().unwrap_or_default())).unwrap_or_default()
    }

    /// Waits for the one opened window's page to report from `path`, and returns that window.
    fn opened_on(app: &AppHandle<Wry>, path: &str) -> WebviewWindow<Wry> {
        let wanted = format!("{path}{ANSWERED}");
        let started = Instant::now();
        while !opened(app).iter().any(|window| reported(window) == wanted) {
            if started.elapsed() > GIVE_UP_AFTER {
                // A window's address is asked of the main thread, which may be what stopped, so it is asked from
                // another thread and given up on.
                let labels: Vec<_> = opened(app).iter().map(|window| window.label().to_string()).collect();
                eprintln!("failed: no opened window reported {wanted}; opened windows {labels:?}; sent out {:?}", SENT_OUT.lock().unwrap());
                let (sent, answer) = mpsc::channel();
                let handle = app.clone();
                std::thread::spawn(move || {
                    let _ = sent.send(handle.webview_windows().values().map(|window| format!("{} on {}", window.label(), reported(window))).collect::<Vec<_>>());
                });
                match answer.recv_timeout(Duration::from_secs(5)) {
                    Ok(windows) => finish(1, &format!("failed: the windows were on {windows:?}")),
                    Err(_) => finish(1, "failed: the main thread did not answer within 5 seconds"),
                }
            }
            std::thread::sleep(LOOK_EVERY);
        }
        let windows = opened(app);
        if windows.len() != 1 {
            finish(1, &format!("failed: {} opened windows where one was wanted: {:?}", windows.len(), windows.iter().map(reported).collect::<Vec<_>>()));
        }
        windows.into_iter().next().unwrap()
    }

    fn popup(path: &str) -> String {
        format!("window.open('{path}', 'films', 'popup,width=640,height=480')")
    }

    /// The main page, which keeps a value in the site's storage, and the films page, which reports in its own address
    /// what it can reach: the storage, the page that opened it, and the app, through the grant.
    fn page(listener: TcpListener) {
        const MAIN_PAGE: &str = "<!doctype html><title>Visit</title><script>localStorage.setItem('shared', 'from-main')</script><p>The visit";
        const FILMS_PAGE: &str = "<!doctype html><title>Films</title><p>The films<script>
            const here = location.pathname + location.search;
            const opener = window.opener ? encodeURIComponent(window.opener.location.pathname) : 'none';
            const report = (app) => history.replaceState(null, '', here + '&storage=' + localStorage.getItem('shared') + '&opener=' + opener + '&app=' + app);
            const internals = window.__TAURI_INTERNALS__;
            if (internals) internals.invoke('plugin:app-kit-window|bring_forward', { label: 'none' }).then(() => report('answered'), () => report('refused'));
            else report('unreachable');
            </script>";
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { continue };
            let mut request = String::new();
            let _ = BufReader::new(&stream).read_line(&mut request);
            let body = if request.starts_with("GET /films") { FILMS_PAGE } else { MAIN_PAGE };
            let head = format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
            let _ = stream.write_all(head.as_bytes());
            let _ = stream.write_all(body.as_bytes());
        }
    }

    /// A window-state file as an earlier run left it, with opened-1 at another size and far off every screen, in a
    /// folder of this run's own.
    fn saved_state() -> String {
        let folder = std::env::temp_dir().join(format!("app-kit-opened-window-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let file = folder.join("window-state.json");
        let saved = serde_json::json!({ "opened-1": {
            "width": SAVED.0, "height": SAVED.1, "x": -40000, "y": -40000, "prev_x": -40000, "prev_y": -40000,
            "maximized": false, "visible": false, "decorated": true, "fullscreen": false,
        }});
        std::fs::write(&file, saved.to_string()).unwrap();
        file.to_string_lossy().into_owned()
    }

    /// Tauri's permission check as an app's build makes it for this plugin, from the permission files the plugin's build
    /// wrote (as src/test_support.rs reads them, read from this checkout: every app-kit checkout shares one build folder).
    fn plugin_authority() -> tauri::ipc::RuntimeAuthority {
        use tauri::utils::acl::manifest::{Manifest, PermissionFile};
        use tauri::utils::acl::resolved::Resolved;
        let listed = concat!(env!("OUT_DIR"), "/tauri-plugin-app-kit-window-permission-files");
        let paths: Vec<String> = serde_json::from_str(&std::fs::read_to_string(listed).unwrap()).unwrap();
        let here = std::path::PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap()).join("permissions");
        let files: Vec<PermissionFile> = paths
            .iter()
            .map(|path| {
                let path = path.replace('\\', "/");
                let within = path.rsplit_once("/permissions/").map_or(path.as_str(), |(_, within)| within);
                toml::from_str(&std::fs::read_to_string(here.join(within)).unwrap()).unwrap()
            })
            .collect();
        let acl = [("app-kit-window".to_string(), Manifest::new(files, None))].into_iter().collect();
        tauri::ipc::RuntimeAuthority::new(acl, Resolved::default())
    }

    pub fn main() {
        log::set_logger(&Lines).unwrap();
        log::set_max_level(log::LevelFilter::Info);

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address: Url = format!("http://127.0.0.1:{}/", listener.local_addr().unwrap().port()).parse().unwrap();
        std::thread::spawn(move || page(listener));

        let (loaded, loads) = mpsc::channel::<()>();
        let watcher = tauri::plugin::Builder::<Wry>::new("opened-window-test")
            .on_page_load(move |webview, payload| {
                if payload.event() == PageLoadEvent::Finished {
                    LOADED.lock().unwrap().push(webview.label().to_string());
                    if webview.label() == MAIN {
                        let _ = loaded.send(());
                    }
                }
            })
            .build();
        let site = Site::new(address.clone()).send_out_instead(sent_out);
        #[cfg(target_os = "macos")]
        let site = site.on_window_opened(mac::hide_from_every_screen);
        let window_site = site.clone();
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        context.config_mut().identifier = "com.example.openedwindow".into();
        *context.runtime_authority_mut() = plugin_authority();
        let builder = tauri::Builder::default();
        #[cfg(target_os = "windows")]
        let builder = tauri_plugin_app_kit_window::single_instance(builder);
        #[cfg(target_os = "macos")]
        let builder = builder.activate_ignoring_other_apps(false);
        // As the README's shell registers it, with the file in this run's folder: window-state joins its name to the
        // app's folder, which an absolute path replaces.
        let window_state = tauri_plugin_window_state::Builder::new().with_state_flags(StateFlags::all() - StateFlags::VISIBLE).with_filter(tauri_plugin_app_kit_window::keeps_window_state).with_filename(saved_state()).build();
        let app = builder
            .plugin(window_state)
            .plugin(tauri_plugin_opener::init())
            .plugin(site.plugin())
            .plugin(watcher)
            .setup(move |app| {
                #[cfg(target_os = "macos")]
                app.set_activation_policy(tauri::ActivationPolicy::Prohibited);
                // The site's windows and pages, with the one permission the test's pages use: the test's stand-in app
                // knows only this plugin's permissions, where an app's build knows every plugin's and the site's whole
                // grant (src/lib.rs's tests hold what it names).
                let mut grant = CapabilityBuilder::new("opened-window-test").remote(format!("{}*", address.as_str())).window(MAIN).window(format!("{OPENED_PREFIX}*"));
                grant = grant.permission("app-kit-window:allow-bring-forward");
                app.add_capability(grant)?;
                window_site.window(app, WebviewUrl::External(address)).build()?;
                Ok(())
            })
            .build(context)
            .unwrap();

        let handle = app.handle().clone();
        std::thread::spawn(move || {
            if loads.recv_timeout(GIVE_UP_AFTER).is_err() {
                finish(1, "failed: the main page never finished loading");
            }
            let main = handle.get_webview_window(MAIN).unwrap();
            #[cfg(target_os = "macos")]
            mac::hold_off_screen("before the popup");

            println!("step: window.open of /films?image=1 with a size");
            main.eval(popup("/films?image=1")).unwrap();
            let first = opened_on(&handle, "/films?image=1");
            #[cfg(target_os = "macos")]
            mac::hold_off_screen("once the popup opened");
            if logged_times(&format!("opened a window of the app's own, {}, for a popup of http://127.0.0.1", first.label())) != 1 {
                finish(1, "failed: the opened window was never logged");
            }
            println!("ok: the popup opened {}, which shares the main page's storage, has it as window.opener and is answered by the app", first.label());
            let size = first.inner_size().unwrap().to_logical::<f64>(first.scale_factor().unwrap());
            if (size.width - ASKED.0).abs() > 1.0 || (size.height - ASKED.1).abs() > 1.0 {
                finish(1, &format!("failed: the popup opened at {}x{}, not the {}x{} the page asked for", size.width, size.height, ASKED.0, ASKED.1));
            }
            println!("ok: the popup opened at the size its page asked for, with window-state, through keeps_window_state, leaving alone the size it saved for its label");

            let forward = format!("brought {} forward for a window.open of its name", first.label());
            let before = logged_times(&forward);
            main.eval(popup("/films?image=2")).unwrap();
            let again = opened_on(&handle, "/films?image=2");
            if again.label() != first.label() {
                finish(1, &format!("failed: the same name opened {} where {} was open", again.label(), first.label()));
            }
            let started = Instant::now();
            while logged_times(&forward) == before {
                if started.elapsed() > GIVE_UP_AFTER {
                    // What the main page saw: whether its window.open is the kit's, whether it reaches the app, and
                    // the label it reads off the window its name finds.
                    main.eval("const found = window.open('', 'films'); let label; try { label = String(found && found.__APP_KIT_OPENED_WINDOW__); } catch (e) { label = 'refused: ' + e; } history.replaceState(null, '', '/?wrapped=' + window.open.toString().includes('__APP_KIT_OPENED_WINDOW__') + '&internals=' + typeof window.__TAURI_INTERNALS__ + '&found=' + (found ? found.location.pathname : 'none') + '&label=' + encodeURIComponent(label))").unwrap();
                    wait_until("the main page never said what it saw", || reported(&main).contains("label="));
                    finish(1, &format!("failed: the window found again by its name was never brought forward; the main page saw {}", reported(&main)));
                }
                std::thread::sleep(LOOK_EVERY);
            }
            println!("ok: a second window.open with the same name loads in {} and brings it forward", first.label());

            // The popup moving on by itself: once its next page has reported, which comes after any load's start, no
            // window was brought forward for it.
            let after_open = logged_times(&forward);
            first.eval("location.href = '/films?image=5'").unwrap();
            opened_on(&handle, "/films?image=5");
            if logged_times(&forward) != after_open {
                finish(1, "failed: the popup moving on by itself was brought forward");
            }
            println!("ok: the popup moving on to another page by itself stays where it is");

            main.eval("window.open('/films?image=3', 'tab')").unwrap();
            wait_until("a window.open with no size was never sent out", || was_sent_out("http://127.0.0.1"));
            if logged_times("sending a new window for http://127.0.0.1 out of the window, since the site opens a window of the app's own only for a popup with a size") != 1 {
                finish(1, "failed: the window.open with no size was not logged as one a browser opens as a tab");
            }
            if opened(&handle).len() != 1 {
                finish(1, "failed: a window.open with no size opened a window of the app's");
            }
            println!("ok: a window.open of the site with no size goes out, as a browser would open a tab");

            first.eval("location.href = 'https://elsewhere.example.com/'").unwrap();
            wait_until("the opened page's link to another site was never sent out", || was_sent_out("https://elsewhere.example.com/"));
            if reported(&first) != format!("/films?image=5{ANSWERED}") {
                finish(1, &format!("failed: the opened window left its page for {}", reported(&first)));
            }
            println!("ok: a link to another site from the opened window goes to the default browser and the window stays");

            first.close().unwrap();
            wait_until("the opened window never closed", || opened(&handle).is_empty());
            main.eval("window.__TAURI_INTERNALS__.invoke('plugin:app-kit-window|bring_forward', { label: 'none' }).then(() => history.replaceState(null, '', '/?app=answered'), () => history.replaceState(null, '', '/?app=refused'))").unwrap();
            wait_until("the main page lost the app once the opened window closed", || reported(&main) == "/?app=answered");
            main.eval(popup("/films?image=4")).unwrap();
            let next = opened_on(&handle, "/films?image=4");
            if next.label() == first.label() {
                finish(1, "failed: a new opened window took the closed one's label");
            }
            #[cfg(target_os = "macos")]
            mac::hold_off_screen("once the second popup opened");
            println!("ok: once the opened window closes the main page still reaches the app, and a popup opens a new window");

            // A popup larger than any screen, asked for on a screen that is not there: to the right and below, since WebView2
            // hands a negative place over as a huge one, which overflows in a debug build of tao.
            next.close().unwrap();
            wait_until("the second opened window never closed", || opened(&handle).is_empty());
            main.eval("window.open('/films?image=6', 'films', 'popup,width=20000,height=20000,left=30000,top=30000')").unwrap();
            let large = opened_on(&handle, "/films?image=6");
            #[cfg(target_os = "macos")]
            let inside = {
                mac::hold_off_screen("once the large popup opened");
                mac::was_inside_a_screen()
            };
            #[cfg(target_os = "windows")]
            let inside = {
                // What is seen of it, less the borders Windows draws nothing in, which a snapped window hangs out by too.
                let (seen, area) = (windows::seen(&large), windows::work_area(&large));
                seen[0] >= area[0] && seen[1] >= area[1] && seen[2] <= area[2] && seen[3] <= area[3]
            };
            if !inside {
                finish(1, &format!("failed: {}, asked for larger than the screen and off it, was not made to fit before it showed", large.label()));
            }
            println!("ok: a popup asked for larger than the screen and off it is made to fit inside it before it shows");
            #[cfg(target_os = "windows")]
            windows::a_snapped_window_shows_where_it_was_left(&main);
            #[cfg(target_os = "macos")]
            finish(0, "ok: the Mac's main window hides when closed, so the popup stays");
            #[cfg(target_os = "windows")]
            {
                CLOSING_MAIN.store(true, Ordering::SeqCst);
                main.close().unwrap();
                wait_until("closing the main window left the app running", || false);
            }
        });
        app.run(|_, event| {
            // Tauri quits only once no window is left, so the app quitting after the main window closed is the popup
            // having closed with it.
            if let RunEvent::Exit = event {
                if CLOSING_MAIN.load(Ordering::SeqCst) && logged_times("the main window was closed, so the window its pages opened closes with it") == 1 {
                    finish(0, "ok: closing the main window closed the popup with it, and the app quit");
                }
            }
        });
        finish(1, "failed: the app ended before the test did");
    }

    #[cfg(target_os = "windows")]
    mod windows {
        use super::{finish, wait_until, LINES};
        use tauri::{PhysicalPosition, PhysicalSize, WebviewWindow};
        use windows_sys::Win32::Foundation::RECT;
        use windows_sys::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_EXTENDED_FRAME_BOUNDS};

        /// The frame a person sees of the window, less the borders Windows adds and draws nothing in: its left, top,
        /// right and bottom.
        pub fn seen(window: &WebviewWindow) -> [i32; 4] {
            let mut rect = RECT { left: 0, top: 0, right: 0, bottom: 0 };
            let (hwnd, size) = (window.hwnd().unwrap(), std::mem::size_of::<RECT>() as u32);
            // SAFETY: the window is alive, and `rect` is as large as it is said to be.
            let result = unsafe { DwmGetWindowAttribute(hwnd.0, DWMWA_EXTENDED_FRAME_BOUNDS as u32, (&mut rect as *mut RECT).cast(), size) };
            assert_eq!(result, 0, "Windows would not say what is seen of the window");
            [rect.left, rect.top, rect.right, rect.bottom]
        }

        /// The window's own rectangle, those borders included.
        pub fn outer(window: &WebviewWindow) -> [i32; 4] {
            let (place, size) = (window.outer_position().unwrap(), window.outer_size().unwrap());
            [place.x, place.y, place.x + size.width as i32, place.y + size.height as i32]
        }

        /// The screen the window is on, less the taskbar.
        pub fn work_area(window: &WebviewWindow) -> [i32; 4] {
            let area = *window.current_monitor().unwrap().expect("the window is on a screen").work_area();
            [area.position.x, area.position.y, area.position.x + area.size.width as i32, area.position.y + area.size.height as i32]
        }

        /// The window as Windows leaves one snapped to the screen's left half, what is seen of it flush with the edges, is
        /// hidden and shown again as at the app's next launch, and must be where it was.
        pub fn a_snapped_window_shows_where_it_was_left(window: &WebviewWindow) {
            println!("hidden: seen {:?} of {:?}", seen(window), outer(window));
            window.show().unwrap();
            wait_until("the main window never showed", || window.is_visible().unwrap());
            let (sees, has, area) = (seen(window), outer(window), work_area(window));
            println!("shown: seen {sees:?} of {has:?}, client {:?}, on {area:?}, scale {}", window.inner_size().unwrap(), window.scale_factor().unwrap());
            let snapped = [
                area[0] - (sees[0] - has[0]),
                area[1] - (sees[1] - has[1]),
                (area[0] + area[2]) / 2 + (has[2] - sees[2]),
                area[3] + (has[3] - sees[3]),
            ];
            let inner = window.inner_size().unwrap();
            let frame = (has[2] - has[0] - inner.width as i32, has[3] - has[1] - inner.height as i32);
            window.set_position(PhysicalPosition::new(snapped[0], snapped[1])).unwrap();
            window.set_size(PhysicalSize::new((snapped[2] - snapped[0] - frame.0) as u32, (snapped[3] - snapped[1] - frame.1) as u32)).unwrap();
            wait_until("the window was never put where a snapped one is", || outer(window) == snapped);
            window.hide().unwrap();
            wait_until("the main window never hid", || !window.is_visible().unwrap());
            println!("hidden again: seen {:?} of {:?}", seen(window), outer(window));
            let moved = || LINES.lock().unwrap().iter().filter(|line| line.contains("did not fit inside its screen's work area")).count();
            let before = moved();
            let (shows, shown) = std::sync::mpsc::channel();
            let showing = window.clone();
            window
                .run_on_main_thread(move || {
                    tauri_plugin_app_kit_window::show_once_placed(&showing);
                    let _ = shows.send(());
                })
                .unwrap();
            shown.recv().unwrap();
            wait_until("the snapped window never showed again", || window.is_visible().unwrap());
            if moved() != before || outer(window) != snapped {
                finish(1, &format!("failed: a window left snapped at {snapped:?} came back at {:?}: {:?}", outer(window), LINES.lock().unwrap().last()));
            }
            println!("ok: a window left snapped to the side of the screen comes back exactly where it was");
        }
    }

    #[cfg(target_os = "macos")]
    mod mac {
        use objc2::MainThreadMarker;
        use objc2_app_kit::{NSApplication, NSScreen, NSWindow, NSWindowStyleMask};
        use objc2_foundation::{NSPoint, NSRect};
        use std::sync::{mpsc, Mutex};

        /// Where the last opened window was, and the screens less their menu bar and Dock, as the plugin was about to show it.
        static ABOUT_TO_SHOW: Mutex<Option<(NSRect, Vec<NSRect>)>> = Mutex::new(None);

        /// Whether the last opened window lay inside a screen as the plugin was about to show it.
        pub fn was_inside_a_screen() -> bool {
            let about = ABOUT_TO_SHOW.lock().unwrap();
            let (window, screens) = about.as_ref().expect("a popup opened");
            // Half a point for the rounding to the screen's pixels.
            let within = |start: f64, length: f64, room_start: f64, room: f64| start >= room_start - 0.5 && start + length <= room_start + room + 0.5;
            let inside = screens.iter().any(|screen| {
                within(window.origin.x, window.size.width, screen.origin.x, screen.size.width) && within(window.origin.y, window.size.height, screen.origin.y, screen.size.height)
            });
            if !inside {
                eprintln!("the popup was about to show at {window:?}, on the screens {screens:?}");
            }
            inside
        }

        /// Where every window is put, in points from the main screen's corner: past any arrangement of displays.
        const OFF_SCREEN: f64 = -40000.0;

        fn hide(window: &NSWindow) {
            window.setStyleMask(NSWindowStyleMask::Borderless);
            window.setFrameOrigin(NSPoint::new(OFF_SCREEN, OFF_SCREEN));
            window.setAlphaValue(0.0);
            window.setIgnoresMouseEvents(true);
        }

        /// The plugin calls this with the opened window while it is still hidden, on the main thread, before it shows
        /// it: borderless, which macOS never pulls back onto a screen, far off every screen, transparent and deaf to the
        /// mouse. The main window is never shown, so it stays where Tauri put it: wry asks which screen the window a
        /// page's window.open comes from is on, and stops the app when it is on none (wry 0.57.1 to 0.57.4).
        pub fn hide_from_every_screen(ns_window: *mut std::ffi::c_void) {
            // SAFETY: the plugin hands over the NSWindow Tauri built, alive for this call, on the main thread.
            let window = unsafe { &*(ns_window as *const NSWindow) };
            let mtm = MainThreadMarker::new().expect("the plugin calls this on the main thread");
            *ABOUT_TO_SHOW.lock().unwrap() = Some((window.frame(), NSScreen::screens(mtm).iter().map(|screen| screen.visibleFrame()).collect()));
            hide(window);
        }

        fn overlaps(a: NSRect, b: NSRect) -> bool {
            a.origin.x < b.origin.x + b.size.width && b.origin.x < a.origin.x + a.size.width && a.origin.y < b.origin.y + b.size.height && b.origin.y < a.origin.y + a.size.height
        }

        /// Stops the test when a visible window of the test's is on any screen, so nothing it does is ever seen.
        pub fn hold_off_screen(when: &'static str) {
            let (sent, answer) = mpsc::channel();
            dispatch2::DispatchQueue::main().exec_async(move || {
                let mtm = MainThreadMarker::new().expect("the main queue runs on the main thread");
                let screens = NSScreen::screens(mtm);
                let on_screen = NSApplication::sharedApplication(mtm)
                    .windows()
                    .iter()
                    .filter(|window| window.isVisible() && window.alphaValue() > 0.0)
                    .filter(|window| screens.iter().any(|screen| overlaps(window.frame(), screen.frame())))
                    .map(|window| format!("{} {:?}", window.class().name().to_string_lossy(), window.frame()))
                    .next();
                let _ = sent.send(on_screen);
            });
            match answer.recv_timeout(super::GIVE_UP_AFTER) {
                Ok(None) => {}
                Ok(Some(window)) => super::finish(1, &format!("failed: {when}, a window of the test's was on a screen ({window}), so the test stopped")),
                Err(_) => super::finish(1, "failed: the main thread stopped answering"),
            }
        }
    }
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn main() {
    real::main()
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn main() {}
