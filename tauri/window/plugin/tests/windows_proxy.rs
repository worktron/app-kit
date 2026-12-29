// The app's updates behind a proxy that a script in Windows' settings names (an automatic configuration address), on a
// real Windows: the releases are asked, and the newer version downloaded, through the proxy the script answers with, and
// an app asking for its own requests (`proxy_for_address`) is given it. The
// releases' addresses exist nowhere, so only the proxy can answer for them.
//
// It runs only on GitHub's Windows machine (.github/workflows/windows-window-test.yml), since it changes the settings
// Windows keeps for the person signed in. Anywhere else it does nothing.

#[cfg(target_os = "windows")]
mod real {
    use base64::Engine;
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;
    use std::process::Command;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Mutex;
    use std::time::{Duration, Instant};
    use tauri::{WebviewUrl, Url};
    use tauri_plugin_app_kit_window::{background, proxy_for_address, show_once_placed, single_instance, Site};

    /// How long the test waits for a step before it calls it failed.
    const GIVE_UP_AFTER: Duration = Duration::from_secs(60);
    const SETTINGS: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings";
    const RELEASES: &str = "http://releases.example.invalid/latest.json";
    const DOWNLOAD: &str = "http://downloads.example.invalid/setup.exe";

    static LINES: Mutex<Vec<String>> = Mutex::new(Vec::new());
    /// Each request the proxy was sent, by its first line.
    static PROXIED: Mutex<Vec<String>> = Mutex::new(Vec::new());

    /// Whether the script's address and the installer's file are this test's own, to take away as it ends.
    static ADDRESS_SET: AtomicBool = AtomicBool::new(false);
    static UNINSTALLER_MADE: AtomicBool = AtomicBool::new(false);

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

    fn finish(code: i32, line: &str) -> ! {
        if ADDRESS_SET.load(Ordering::SeqCst) {
            let _ = Command::new("reg").args(["delete", SETTINGS, "/v", "AutoConfigURL", "/f"]).output();
        }
        if UNINSTALLER_MADE.load(Ordering::SeqCst) {
            let _ = std::fs::remove_file(uninstaller());
        }
        if code == 0 {
            println!("{line}");
        } else {
            eprintln!("{line}\nthe proxy was sent {:?}", PROXIED.lock().unwrap());
        }
        std::process::exit(code)
    }

    fn wait_until(what: &str, check: impl Fn() -> bool) {
        let started = Instant::now();
        while started.elapsed() < GIVE_UP_AFTER {
            if check() {
                return;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        finish(1, &format!("failed: {what}"));
    }

    /// What the installer leaves beside an installed app, and a build has not: with it the app asks for updates.
    fn uninstaller() -> std::path::PathBuf {
        std::env::current_exe().unwrap().with_file_name("uninstall.exe")
    }

    /// Answers every request with what `answer` gives for its first line, and returns the port.
    fn serve(answer: impl Fn(&str) -> (&'static str, String) + Send + 'static) -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { continue };
                let mut lines = BufReader::new(&stream).lines();
                let Some(Ok(first)) = lines.next() else { continue };
                // The rest of the head is read, or closing would cut the answer off.
                while lines.next().is_some_and(|line| line.is_ok_and(|line| !line.is_empty())) {}
                let (kind, body) = answer(&first);
                let head = format!("HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                let _ = stream.write_all((head + &body).as_bytes());
            }
        });
        port
    }

    fn proxied(address: &str) -> bool {
        PROXIED.lock().unwrap().iter().any(|line| line.starts_with(&format!("GET {address} ")))
    }

    fn base64(text: String) -> String {
        base64::engine::general_purpose::STANDARD.encode(text)
    }

    pub fn main() {
        if std::env::var_os("GITHUB_ACTIONS").is_none() {
            println!("skipped: this changes Windows' proxy settings, so it runs only on GitHub's Windows machine");
            return;
        }
        log::set_logger(&Lines).unwrap();
        log::set_max_level(log::LevelFilter::Info);

        // The download is signed by another key than the app's, so nothing is ever installed.
        let key = minisign::KeyPair::generate_unencrypted_keypair().unwrap();
        let other = minisign::KeyPair::generate_unencrypted_keypair().unwrap();
        let signature = base64(minisign::sign(None, &other.sk, &b"installer"[..], Some("version:0.2.0"), None).unwrap().into_string());
        let latest = serde_json::json!({
            "version": "0.2.0",
            "platforms": { "windows-x86_64": { "signature": signature, "url": DOWNLOAD } },
        })
        .to_string();
        let proxy = serve(move |first| {
            PROXIED.lock().unwrap().push(first.to_string());
            if first.contains("/latest.json") { ("application/json", latest.clone()) } else { ("application/octet-stream", "installer".into()) }
        });
        let script = serve(move |_| {
            ("application/x-ns-proxy-autoconfig", format!(r#"function FindProxyForURL(url, host) {{ return host === "direct.example.invalid" ? "DIRECT" : "PROXY 127.0.0.1:{proxy}; DIRECT"; }}"#))
        });
        let page = serve(|_| ("text/html", "<!doctype html><title>Proxy</title><p>The app".into()));
        if Command::new("reg").args(["query", SETTINGS, "/v", "AutoConfigURL"]).output().unwrap().status.success() {
            finish(1, "failed: Windows' settings name a script already, which this test would replace");
        }
        let set = Command::new("reg").args(["add", SETTINGS, "/v", "AutoConfigURL", "/t", "REG_SZ", "/d", &format!("http://127.0.0.1:{script}/proxy.pac"), "/f"]).output().unwrap();
        if !set.status.success() {
            finish(1, "failed: the script's address could not be put in Windows' settings");
        }
        ADDRESS_SET.store(true, Ordering::SeqCst);
        if let Err(error) = std::fs::File::create_new(uninstaller()) {
            finish(1, &format!("failed: the uninstaller's file could not be made beside the test: {error}"));
        }
        UNINSTALLER_MADE.store(true, Ordering::SeqCst);
        let chosen = |address: &str| proxy_for_address(&address.parse().unwrap()).map(String::from);
        let named = Some(format!("http://127.0.0.1:{proxy}/"));
        for (address, expected) in [(RELEASES, &named), ("https://releases.example.invalid/", &named), ("https://direct.example.invalid/", &None), ("http://127.0.0.1/", &None)] {
            let answer = chosen(address);
            if answer != *expected {
                finish(1, &format!("failed: the proxy for {address} is {answer:?}, not {expected:?}"));
            }
        }
        println!("ok: an app asking for its own requests is given the proxy the script names, and none where it names none");

        let address: Url = format!("http://127.0.0.1:{page}/").parse().unwrap();
        let site = Site::new(address.clone());
        let window_site = site.clone();
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        context.config_mut().identifier = "com.example.windows-proxy".into();
        let updater = serde_json::json!({
            "pubkey": base64(key.pk.to_box().unwrap().into_string()),
            "endpoints": [RELEASES],
            "dangerousInsecureTransportProtocol": true,
        });
        context.config_mut().plugins.0.insert("updater".into(), updater);
        let app = single_instance(tauri::Builder::default())
            .plugin(tauri_plugin_opener::init())
            .plugin(site.plugin())
            .setup(move |app| {
                show_once_placed(&window_site.window(app, WebviewUrl::External(address)).build()?);
                Ok(())
            })
            .build(context)
            .unwrap();
        let handle = app.handle().clone();
        std::thread::spawn(move || {
            wait_until("the releases were never asked through the script's proxy", || proxied(RELEASES));
            println!("ok: the releases are asked through the proxy the script names");
            let found = || LINES.lock().unwrap().iter().any(|line| line.starts_with("version 0.2.0 is released"));
            wait_until("the newer version the proxy answered with was never found", found);
            background::install_update(&handle);
            wait_until("the newer version was never downloaded through the script's proxy", || proxied(DOWNLOAD));
            println!("ok: the newer version is downloaded through it");
            let refused = || LINES.lock().unwrap().iter().any(|line| line.starts_with("version 0.2.0 could not be installed"));
            wait_until("a download signed by another key was never refused", refused);
            finish(0, "ok: a download signed by another key is refused");
        });
        app.run(|_, _| {});
        finish(1, "failed: the app ended before the test did");
    }
}

#[cfg(target_os = "windows")]
fn main() {
    real::main()
}

#[cfg(not(target_os = "windows"))]
fn main() {
    println!("skipped: this runs on Windows, whose settings name the proxy");
}
