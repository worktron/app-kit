// An app that works in the background on Windows, on a real one: its icon by the clock is made and Windows gives it a
// place, closing the window hides it and the app runs on, `open` shows it again, the app's menu and picture change on the
// icon, a menu that is open stays as it is until it closes, opening at sign-in is written where Windows reads it and taken away again, and a copy started as Windows starts
// it at sign-in keeps its window closed until it is opened. The tests on the Mac hold what the plugin decides, with a
// stand-in for Windows (src/background.rs, src/updates/in_background.rs); this holds that Windows does what it is asked.
//
// It runs only on GitHub's Windows machine (.github/workflows/windows-window-test.yml), whose screen no one is looking
// at. On a Mac it does nothing: its icon would stand in the person's own menu bar.
//
// Not held here, since each needs an installed app or a person: the installer an update runs, a real sign-in to
// Windows, and how the icon and its menu look. README.md, "Working in the background on Windows", lists them.

#[cfg(target_os = "windows")]
mod real {
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;
    use std::process::Command;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::{mpsc, Mutex};
    use std::time::{Duration, Instant};

    use tauri::image::Image;
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::TrayIcon;
    use tauri::{AppHandle, Manager, RunEvent, Url, WebviewUrl, Wry};
    use tauri_plugin_app_kit_window::{background, show_once_placed, single_instance, Site, MAIN};
    use windows_sys::Win32::Foundation::{HWND, RECT};
    use windows_sys::Win32::UI::WindowsAndMessaging::{FindWindowW, GetWindowRect, IsWindowVisible, PostMessageW, WM_KEYDOWN, WM_RBUTTONUP};

    /// How long the test waits for Windows before it calls the step failed. Each step takes well under a second; this
    /// only keeps a broken one from holding the run forever.
    const GIVE_UP_AFTER: Duration = Duration::from_secs(30);
    const LOOK_EVERY: Duration = Duration::from_millis(50);
    /// The app's name, which its entry in what Windows starts at sign-in goes by.
    const NAME: &str = "app-kit background test";
    /// What the kit starts the app with at sign-in (src/launch.rs).
    const HIDDEN: &str = "--app-kit-hidden";

    /// Set for the copy that starts with no other running.
    const ALONE: &str = "APP_KIT_BACKGROUND_TEST_ALONE";

    static LINES: Mutex<Vec<String>> = Mutex::new(Vec::new());
    static MENUS_BUILT: AtomicUsize = AtomicUsize::new(0);
    static QUITTING: AtomicBool = AtomicBool::new(false);
    /// The line of the menu each click reached.
    static CHOSEN: Mutex<Vec<String>> = Mutex::new(Vec::new());

    struct Lines;

    impl log::Log for Lines {
        fn enabled(&self, metadata: &log::Metadata) -> bool {
            metadata.target().starts_with("tauri_plugin_app_kit_window")
        }
        fn log(&self, record: &log::Record) {
            if self.enabled(record.metadata()) {
                eprintln!("plugin: {}", record.args());
                LINES.lock().unwrap().push(record.args().to_string());
            }
        }
        fn flush(&self) {}
    }

    fn logged(start: &str) -> Option<String> {
        LINES.lock().unwrap().iter().find(|line| line.starts_with(start)).cloned()
    }

    fn finish(code: i32, line: &str) -> ! {
        if code == 0 {
            println!("{line}");
        } else {
            // A run that stops leaves nothing for Windows to start at the next sign-in.
            for key in RUN_KEYS {
                let _ = Command::new("reg").args(["delete", key, "/v", NAME, "/f"]).output();
            }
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

    fn page(listener: TcpListener) {
        const PAGE: &str = "<!doctype html><title>Background</title><p>The app";
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { continue };
            let mut request = String::new();
            let _ = BufReader::new(&stream).read_line(&mut request);
            let _ = stream.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{PAGE}", PAGE.len()).as_bytes());
        }
    }

    fn picture(shade: u8) -> Image<'static> {
        Image::new_owned([shade, shade, shade, 255].repeat(16 * 16), 16, 16)
    }

    /// Its first line names the menu it is in, so a click says which one it reached.
    fn menu(app: &AppHandle<Wry>) -> tauri::Result<Menu<Wry>> {
        let built = MENUS_BUILT.fetch_add(1, Ordering::SeqCst) + 1;
        let open = MenuItem::with_id(app, first_line(built), format!("Open, menu {built}"), true, None::<&str>)?;
        let at_sign_in = MenuItem::with_id(app, "sign-in", format!("Open at sign-in: {}", background::opens_at_sign_in(app)), true, None::<&str>)?;
        Menu::with_items(app, &[&open, &at_sign_in])
    }

    fn first_line(built: usize) -> String {
        format!("open-{built}")
    }

    /// The menu Windows shows now, and where: a menu is a window of the class `#32768`.
    fn open_menu() -> Option<(i32, i32, i32, i32)> {
        let class: Vec<u16> = "#32768\0".encode_utf16().collect();
        let mut rect = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        // SAFETY: `class` ends in a zero and outlives the call, and `rect` is written only during its own.
        unsafe {
            let window = FindWindowW(class.as_ptr(), std::ptr::null());
            if window.is_null() || IsWindowVisible(window) == 0 || GetWindowRect(window, &mut rect) == 0 {
                return None;
            }
        }
        Some((rect.left, rect.top, rect.right, rect.bottom))
    }

    /// Sends the icon's own window a message, as Windows does for a click on the icon and a key pressed in its menu.
    fn send(icon: &TrayIcon<Wry>, message: u32, wparam: usize, lparam: isize) {
        let window = icon.with_inner_tray_icon(|icon| icon.window_handle() as isize).unwrap();
        // SAFETY: a posted message holds numbers alone.
        if unsafe { PostMessageW(window as HWND, message, wparam, lparam) } == 0 {
            finish(1, &format!("failed: message {message} could not be sent to the icon"));
        }
    }

    /// The menu open while the app changes it: it stays as it is, a click reaches the line shown, and the change is in
    /// the menu the next time.
    fn menu_changed_while_open(app: &AppHandle<Wry>, icon: &TrayIcon<Wry>) {
        /// What the tray library has Windows send its window for the icon's clicks.
        const ICON_CLICKED: u32 = 6002;
        const VK_DOWN: usize = 0x28;
        const VK_RETURN: usize = 0x0D;
        send(icon, ICON_CLICKED, 0, WM_RBUTTONUP as isize);
        wait_until("a right click on the icon never opened its menu", || open_menu().is_some_and(|(left, top, right, bottom)| right - left > 50 && bottom - top > 30));
        // Read once the menu is open, which nothing changes: the app's first start draws one at a moment of its own.
        let built = MENUS_BUILT.load(Ordering::SeqCst);
        let before = open_menu();
        for change in 1..=20 {
            background::refresh(app);
            // The main thread takes this after the change, so the change has been dealt with once it answers.
            let (dealt_with, once_dealt_with) = mpsc::channel::<()>();
            app.run_on_main_thread(move || {
                let _ = dealt_with.send(());
            })
            .unwrap();
            if once_dealt_with.recv_timeout(GIVE_UP_AFTER).is_err() {
                finish(1, &format!("failed: with the menu open, the app never came to change {change}"));
            }
            let now = open_menu();
            if now != before {
                finish(1, &format!("failed: change {change} to the open menu moved it from {before:?} to {now:?}"));
            }
        }
        if MENUS_BUILT.load(Ordering::SeqCst) != built {
            finish(1, "failed: the menu was built again while it was open");
        }
        println!("ok: the open menu stays at {:?} through 20 changes", before.unwrap());

        send(icon, WM_KEYDOWN, VK_DOWN, 0);
        send(icon, WM_KEYDOWN, VK_RETURN, 0);
        wait_until("a line chosen in the menu never reached the app", || !CHOSEN.lock().unwrap().is_empty());
        let chosen = CHOSEN.lock().unwrap().clone();
        if chosen != [first_line(built)] {
            finish(1, &format!("failed: the first line of menu {built} was chosen, and the app was told {chosen:?}"));
        }
        wait_until("the menu closed and never took its change", || MENUS_BUILT.load(Ordering::SeqCst) > built);
        println!("ok: the line chosen is the one shown, and the closed menu takes the change");
    }

    /// Where Windows reads what to start at sign-in: for this person, and for every user of the machine, where Tauri's
    /// autostart plugin writes when the app runs as an administrator, as everything on GitHub's machine does.
    const RUN_KEYS: [&str; 2] = [r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run", r"HKLM\Software\Microsoft\Windows\CurrentVersion\Run"];

    /// What Windows starts at sign-in under the app's name, read by Windows' own program.
    fn entry() -> Option<String> {
        RUN_KEYS.iter().find_map(|key| {
            let output = Command::new("reg").args(["query", key, "/v", NAME]).output().unwrap();
            output.status.success().then(|| String::from_utf8_lossy(&output.stdout).into_owned())
        })
    }

    fn visible(app: &AppHandle<Wry>) -> bool {
        app.get_webview_window(MAIN).is_some_and(|window| window.is_visible().unwrap())
    }

    pub fn main() {
        log::set_logger(&Lines).unwrap();
        log::set_max_level(log::LevelFilter::Info);
        let hidden = std::env::args().any(|arg| arg == HIDDEN);
        let alone = std::env::var_os(ALONE).is_some();

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address: Url = format!("http://127.0.0.1:{}/", listener.local_addr().unwrap().port()).parse().unwrap();
        std::thread::spawn(move || page(listener));

        let site = Site::new(address.clone()).in_background(menu);
        let window_site = site.clone();
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        // One copy runs per identifier, so the copy started as at sign-in with none running goes by another.
        context.config_mut().identifier = if alone { "com.example.background.alone" } else { "com.example.background" }.into();
        context.config_mut().product_name = Some(NAME.into());
        context.package_info_mut().name = NAME.into();
        context.set_default_window_icon(Some(picture(40)));
        let (set_up, once_set_up) = mpsc::channel::<()>();
        let app = single_instance(tauri::Builder::default())
            .plugin(tauri_plugin_opener::init())
            .plugin(site.plugin())
            .on_menu_event(|_, event| CHOSEN.lock().unwrap().push(event.id().0.clone()))
            .setup(move |app| {
                let window = window_site.window(app, WebviewUrl::External(address)).build()?;
                show_once_placed(&window);
                let _ = set_up.send(());
                Ok(())
            })
            .build(context)
            .unwrap();

        let handle = app.handle().clone();
        std::thread::spawn(move || {
            once_set_up.recv().unwrap();
            wait_until("the icon by the clock was never made", || logged("the icon by the clock is made").is_some());
            if hidden {
                as_started_at_sign_in(&handle)
            } else {
                as_opened(&handle)
            }
        });
        app.run(|_, event| {
            if let RunEvent::Exit = event {
                if QUITTING.load(Ordering::SeqCst) {
                    println!("ok: Quit ends the app");
                } else {
                    finish(1, "failed: the app ended before the test did");
                }
            }
        });
        // Windows' event loop ends the program itself, so this is not always reached.
        std::process::exit(if QUITTING.load(Ordering::SeqCst) { 0 } else { 1 });
    }

    fn as_opened(app: &AppHandle<Wry>) {
        wait_until("the window never opened", || visible(app));
        let icon = app.tray_by_id(background::TRAY_ID).unwrap_or_else(|| finish(1, "failed: the app has no icon under TRAY_ID"));
        wait_until("Windows never gave the icon a place", || icon.rect().unwrap().is_some());
        println!("ok: the icon is by the clock, at {:?}", icon.rect().unwrap().unwrap());

        app.get_webview_window(MAIN).unwrap().close().unwrap();
        wait_until("closing the window never hid it", || !visible(app));
        wait_until("the closing was never logged", || logged("the window was closed, so it is hidden and the app runs on").is_some());
        if app.get_webview_window(MAIN).is_none() {
            finish(1, "failed: closing the window ended it rather than hiding it");
        }
        println!("ok: closing the window hides it and the app runs on");

        background::open(app);
        wait_until("the window never came back", || visible(app));
        println!("ok: opened again, the window shows");

        let built = MENUS_BUILT.load(Ordering::SeqCst);
        background::refresh(app);
        wait_until("the menu was never built again", || MENUS_BUILT.load(Ordering::SeqCst) > built);
        icon.set_icon(Some(picture(200))).unwrap_or_else(|error| finish(1, &format!("failed: the icon's picture could not change: {error}")));
        if let Some(line) = logged("the menu of the icon by the clock could not") {
            finish(1, &format!("failed: {line}"));
        }
        println!("ok: the icon takes another menu and another picture");
        menu_changed_while_open(app, &icon);

        wait_until("the first start's line for opening at sign-in never came", || logged("open at sign-in").is_some());
        // A build that is not the installed app never adds itself to what Windows starts.
        if let Some(entry) = entry() {
            finish(1, &format!("failed: a build that is not installed added itself to what Windows starts: {entry}"));
        }
        background::set_opens_at_sign_in(app, true);
        let entry_now = entry().unwrap_or_else(|| finish(1, "failed: turned on, opening at sign-in is not where Windows reads it"));
        let program = std::env::current_exe().unwrap();
        if !entry_now.contains(HIDDEN) || !entry_now.contains(&*program.file_name().unwrap().to_string_lossy()) {
            finish(1, &format!("failed: the entry does not start this program hidden: {entry_now}"));
        }
        if !background::opens_at_sign_in(app) {
            finish(1, "failed: turned on, opening at sign-in reads as off");
        }
        println!("ok: opening at sign-in is written where Windows reads it: {}", entry_now.trim());
        background::set_opens_at_sign_in(app, false);
        if entry().is_some() || background::opens_at_sign_in(app) {
            finish(1, "failed: turned off, opening at sign-in is still there");
        }
        println!("ok: turned off, the entry is gone");

        app.get_webview_window(MAIN).unwrap().close().unwrap();
        wait_until("closing the window a second time never hid it", || !visible(app));
        // A second copy hands over to this one and quits, whatever it was started for.
        let second = |arguments: &[&str]| {
            let copy = Command::new(&program).args(arguments).status().unwrap();
            if !copy.success() {
                finish(1, &format!("failed: a second copy started with {arguments:?} ended with {copy}"));
            }
        };
        second(&[HIDDEN]);
        wait_until("a second copy started as at sign-in never handed over", || logged("Windows started another copy of the app at sign-in").is_some());
        if visible(app) {
            finish(1, "failed: a second copy started as at sign-in opened the window");
        }
        second(&[]);
        wait_until("a second copy, as from the Start menu, never brought the window back", || visible(app));
        println!("ok: a second copy brings the hidden window back, and one started as at sign-in leaves it hidden");

        // The copy Windows would start at sign-in with none running, which ends with its own steps' code.
        let copy = Command::new(&program).arg(HIDDEN).env(ALONE, "1").status().unwrap();
        if !copy.success() {
            finish(1, &format!("failed: the copy started as at sign-in ended with {copy}"));
        }
        QUITTING.store(true, Ordering::SeqCst);
        background::quit(app);
    }

    fn as_started_at_sign_in(app: &AppHandle<Wry>) {
        wait_until("the start with the window closed was never logged", || logged("the window stays closed, as the app started").is_some());
        if visible(app) {
            finish(1, "failed: started as at sign-in, the window is open");
        }
        background::open(app);
        wait_until("the window of a copy started as at sign-in never opened", || visible(app));
        println!("ok: started as at sign-in, the window stays closed until it is opened");
        QUITTING.store(true, Ordering::SeqCst);
        background::quit(app);
    }
}

#[cfg(target_os = "windows")]
fn main() {
    real::main()
}

#[cfg(not(target_os = "windows"))]
fn main() {
    println!("skipped: this runs on Windows, whose clock its icon stands by");
}
