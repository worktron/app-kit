// A Download link in the window saves its file to the Downloads folder and asks for it to be selected in Finder, in a
// real Mac web view: wry cancels every download in a window with no download handler, which a mocked runtime never
// shows. The window is the one `Site::window` builds, hidden as it opens, onto a page this test serves on loopback,
// whose script clicks an `<a download>` twice, as a person does when the first is slow: the first copy is held half
// sent until the second has arrived, and each must be selected as it arrives. The process is barred from the Dock and the menu bar and never activates, so
// nothing reaches the screen, and Finder is never asked: `Site::on_downloaded` hands the finished file to this test.
// wry finds the Downloads folder under $HOME, which this test points at a folder of its own, so this Mac's Downloads
// folder is never touched. macOS runs a web view only on the main thread, so this test is its own program
// (harness = false in Cargo.toml).

#[cfg(target_os = "macos")]
mod mac {
    use std::io::{BufRead, BufReader, Write};
    use std::net::{TcpListener, TcpStream};
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::OnceLock;
    use std::time::Duration;
    use tauri::{ActivationPolicy, WebviewUrl};
    use tauri_plugin_app_kit_window::Site;

    const FILE_NAME: &str = "Exhibit A.pdf";
    /// What wry names a second copy.
    const SECOND_NAME: &str = "Exhibit A (1).pdf";
    const CONTENT: &[u8] = b"%PDF-1.4 a made-up exhibit\n";
    /// How long the test waits before it calls the download lost. A download that works arrives in well under a
    /// second; this only keeps a broken window from holding the test run forever.
    const GIVE_UP_AFTER: Duration = Duration::from_secs(60);

    static HOME: OnceLock<PathBuf> = OnceLock::new();
    /// What the page's server was asked for, so a failure says how far the download got.
    static PAGE_SERVED: AtomicBool = AtomicBool::new(false);
    static FILES_ASKED: AtomicUsize = AtomicUsize::new(0);
    /// How many downloads were handed over to be selected; the first copy is sent whole once one has been.
    static SELECTED: AtomicUsize = AtomicUsize::new(0);

    fn page() -> String {
        format!(
            r#"<!doctype html><a id="download" href="/files/7?token=abc" download="{FILE_NAME}">Download</a>
<script>
const link = document.getElementById("download");
link.click();
fetch("/first-is-saving").then(() => link.click());
</script>"#
        )
    }

    /// Waits until `true_now`, for good: the test's own limit ends it.
    fn wait_until(true_now: impl Fn() -> bool) {
        while !true_now() {
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    fn saved(name: &str) -> PathBuf {
        HOME.get().expect("the test's home folder").join("Downloads").join(name)
    }

    /// Answers each request on its own connection and thread: the page at `/`, the file under `/files/`, its first copy
    /// half sent until the second is selected, and `/first-is-saving` once the first copy is on the disk, when wry
    /// numbers the next.
    fn serve(listener: TcpListener) {
        for stream in listener.incoming() {
            let Ok(stream) = stream else { continue };
            std::thread::spawn(move || answer(stream));
        }
    }

    fn answer(mut stream: TcpStream) {
        let mut request = String::new();
        let _ = BufReader::new(&stream).read_line(&mut request);
        let path = request.split_whitespace().nth(1).unwrap_or("/").to_string();
        let (kind, body, first_copy) = if path.starts_with("/files/") {
            ("application/pdf", CONTENT.to_vec(), FILES_ASKED.fetch_add(1, Ordering::SeqCst) == 0)
        } else if path == "/first-is-saving" {
            wait_until(|| saved(FILE_NAME).exists());
            ("text/plain", b"it is".to_vec(), false)
        } else {
            PAGE_SERVED.store(true, Ordering::SeqCst);
            ("text/html; charset=utf-8", page().into_bytes(), false)
        };
        let head = format!("HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n", body.len());
        let _ = stream.write_all(head.as_bytes());
        let (half, rest) = body.split_at(body.len() / 2);
        let _ = stream.write_all(half);
        let _ = stream.flush();
        if first_copy {
            wait_until(|| SELECTED.load(Ordering::SeqCst) > 0);
        }
        let _ = stream.write_all(rest);
    }

    fn finish(code: i32, line: &str) -> ! {
        if let Some(home) = HOME.get() {
            let _ = std::fs::remove_dir_all(home);
            // The process's folder goes too once nothing else of this process is in it.
            if let Some(process) = home.parent() {
                let _ = std::fs::remove_dir(process);
            }
        }
        if code == 0 {
            println!("{line}");
        } else {
            eprintln!("{line}");
        }
        std::process::exit(code)
    }

    /// Where Finder would have been asked to select the file.
    fn downloaded(path: &Path) {
        // The second copy arrives first.
        let first_arrival = SELECTED.load(Ordering::SeqCst) == 0;
        let expected = saved(if first_arrival { SECOND_NAME } else { FILE_NAME });
        if path != expected {
            finish(1, &format!("failed: the download that arrived was saved to {}, and Finder was asked to select {}", expected.display(), path.display()));
        }
        match std::fs::read(path) {
            Ok(content) if content == CONTENT && first_arrival => {
                SELECTED.fetch_add(1, Ordering::SeqCst);
            }
            Ok(content) if content == CONTENT => {
                finish(0, "ok: a Download link saves its file to the Downloads folder and asks Finder to select it, and of two copies the one that arrived")
            }
            Ok(content) => finish(1, &format!("failed: the downloaded file holds {} bytes, not the {} served", content.len(), CONTENT.len())),
            Err(error) => finish(1, &format!("failed: Finder was asked to select {}, which is not there: {error}", path.display())),
        }
    }

    pub fn main() {
        let home = Path::new("/tmp/app-kit-tests").join(std::process::id().to_string()).join("downloads-home");
        let _ = std::fs::remove_dir_all(&home);
        std::fs::create_dir_all(home.join("Downloads")).unwrap();
        // Before anything reads it: wry finds the Downloads folder as $HOME/Downloads.
        std::env::set_var("HOME", &home);
        HOME.set(home).unwrap();

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address: tauri::Url = format!("http://127.0.0.1:{}/", listener.local_addr().unwrap().port()).parse().unwrap();
        std::thread::spawn(move || serve(listener));
        std::thread::spawn(|| {
            std::thread::sleep(GIVE_UP_AFTER);
            let line = match (PAGE_SERVED.load(Ordering::SeqCst), FILES_ASKED.load(Ordering::SeqCst)) {
                (false, _) => "failed: the window never asked for the page",
                (true, 0) => "failed: the page loaded and its Download link was clicked, but the window never asked for the file: it cancelled the download",
                (true, 1) => "failed: the first copy never reached the disk, or the second click never asked for the file again",
                (true, _) => "failed: both copies were served, but the window never said each finished",
            };
            finish(1, line);
        });

        let site = Site::new(address.clone()).on_downloaded(downloaded);
        let window_site = site.clone();
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        context.config_mut().identifier = "com.example.downloads".into();
        tauri::Builder::default()
            .activate_ignoring_other_apps(false)
            .plugin(tauri_plugin_opener::init())
            .plugin(site.plugin())
            .setup(move |app| {
                app.set_activation_policy(ActivationPolicy::Prohibited);
                window_site.window(app, WebviewUrl::External(address)).build()?;
                Ok(())
            })
            .build(context)
            .unwrap()
            .run(|_, _| {});
        finish(1, "failed: the app ended before a download arrived");
    }
}

#[cfg(target_os = "macos")]
fn main() {
    mac::main()
}

#[cfg(not(target_os = "macos"))]
fn main() {}
