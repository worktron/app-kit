// Find in page from the kit's Edit menu, in a real Mac web view: the mocked runtime has no web view, so menu.rs's tests
// can only hold that each Find item reaches the plugin. The window is the one `Site::window` builds, onto a page this
// test serves on loopback with twelve matches, one of them in a frame the page embeds, with the menu `AppMenu` builds;
// each item is chosen as a click reaches it, its action performed from macOS's main queue, and the words go into the
// find bar's field through its field editor, as typed text does. The process is barred from the Dock and the menu bar
// and never activates, and the window is borderless, far off every screen, fully transparent and deaf to the mouse
// before Find… shows it, so nothing reaches the screen; the test stops, before anything is found, if it is on one. macOS runs a web view only on the main thread, so this test is its own program
// (harness = false in Cargo.toml).
//
// It writes two pictures to look at, the bar on its own and the page with its matches marked, to find-bar.png and
// find-page.png in target/find-pictures/<its process id>/ in the plugin's folder, and fails unless the page's picture
// holds the marks' yellow.
//
// Last, the menu is swapped for the one an app whose page has its own search builds (`AppMenu::find_handed_to_page`):
// Find in Page… opens the bar, and Find… closes it, gives the web view the keys back and hands the page `find`.
//
// Before that menu, a popup the page opens is put in front (real_window/mod.rs says which window is, since macOS never
// makes one of this process's the key window): Find… opens the bar in the popup's window and finds in its page, the bar
// in the main window closes with its marks gone, and the main window stays behind; with that menu, Find… goes to the
// popup's page. The popup's window is made off screen and transparent while still hidden, as the main one is.
//
// Not held here: a key pressed on the keyboard. A window in a process barred from the Dock can never be the key window,
// so ⌘F, ⌘G and ⇧⌘G are chosen from the menu, whose shortcuts tests/menu.rs reads off the real menu bar.

#[cfg(target_os = "macos")]
mod real_window;

#[cfg(target_os = "macos")]
mod mac {
    use super::real_window::{hide_from_every_screen, put_in_front};
    use std::cell::RefCell;
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;
    use std::path::{Path, PathBuf};
    use std::sync::mpsc;
    use std::time::{Duration, Instant};

    use objc2::rc::{Retained, Weak};
    use objc2::runtime::{AnyClass, AnyObject, Sel};
    use objc2::{msg_send, sel, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSEventModifierFlags, NSEventType, NSScreen, NSView, NSWindow, NSWindowStyleMask};
    use objc2_foundation::{NSPoint, NSRect, NSString};
    use tauri::webview::PageLoadEvent;
    use tauri::{ActivationPolicy, Manager, Url, WebviewUrl, WebviewWindow, Wry};
    use tauri_plugin_app_kit_window::{AppMenu, Site, FIND_BAR, FIND_COUNT, FIND_DONE, FIND_FIELD, MAIN, OPENED_PREFIX};

    /// How long the test waits for a page, the bar or a count before it calls the step failed. Each takes well under a
    /// second; this only keeps a broken window from holding the test run forever.
    const GIVE_UP_AFTER: Duration = Duration::from_secs(30);
    const LOOK_EVERY: Duration = Duration::from_millis(50);
    /// Where the window is put, in points from the main screen's corner: past any arrangement of displays.
    const OFF_SCREEN: f64 = -40000.0;

    fn overlaps(a: NSRect, b: NSRect) -> bool {
        a.origin.x < b.origin.x + b.size.width && b.origin.x < a.origin.x + a.size.width && a.origin.y < b.origin.y + b.size.height && b.origin.y < a.origin.y + a.size.height
    }

    /// Find… shows the window, as it must for a person. Here it is borderless, which macOS never pulls back onto a
    /// screen, far off every screen, transparent and deaf to the mouse, and WebKit's yellow flash on the current match,
    /// a little window of its own beside the match, lands off screen with it. This runs once the page has loaded,
    /// since Tauri places a new window by a move it sends after the window is built, which would undo one made then.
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

    /// Stops the test before anything is found when a window of the test's is on any screen, or would be once shown,
    /// so nothing it does is ever seen.
    fn hold_off_screen(when: &'static str) {
        let on_screen = on_main(|mtm| {
            let windows = NSApplication::sharedApplication(mtm).windows();
            let screens = NSScreen::screens(mtm);
            windows
                .iter()
                // The app's own window counts even while hidden, since Find… shows it; macOS's own windows (the text
                // input helper it makes for a field taking the keys) count once they show.
                .filter(|window| window.isVisible() || window.class().name().to_string_lossy().contains("TaoWindow"))
                .filter(|window| screens.iter().any(|screen| overlaps(window.frame(), screen.frame())))
                .map(|window| format!("{} {:?} style {:?}", window.class().name().to_string_lossy(), window.frame(), window.styleMask()))
                .next()
        });
        if let Some(window) = on_screen {
            finish(1, &format!("failed: {when}, a window of the test's was on a screen ({window}), so the test stopped"));
        }
    }

    /// The page: eleven matches in its own text, in three cases, and a twelfth in the frame it embeds.
    const PAGE: &str = "<!doctype html><title>Lease renewal</title>\
        <h1>Lease renewal</h1>\
        <p>The landlord's notice arrived on 3 March. A Notice sent by post counts from the day after delivery.</p>\
        <p>The earlier NOTICE from January was never signed. Keep the notice and the envelope.</p>\
        <p>A reply to the notice goes by recorded delivery. notice, notice, notice.</p>\
        <p>Open question: whether the second page was a notice at all, or only a notice of a notice.</p>\
        <iframe src=\"/frame\" style=\"width:300px;height:60px\"></iframe>\
        <input id=\"search\">\
        <script>addEventListener(\"app-kit-menu\", (event) => { search.focus(); document.title = \"heard \" + event.detail; });</script>";
    const FRAME: &str = "<!doctype html><p>The agent's copy of the notice</p>";
    /// The popup's page: three matches of a word of its own, and none of the main page's.
    const POPUP: &str = "<!doctype html><title>Films</title><p>The first reel, the second reel and the last reel.</p>\
        <script>addEventListener(\"app-kit-menu\", (event) => { document.title = \"heard \" + event.detail; });</script>";

    fn serve(listener: TcpListener) {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { continue };
            let mut request = String::new();
            let _ = BufReader::new(&stream).read_line(&mut request);
            let path = request.split_whitespace().nth(1).unwrap_or("/").to_string();
            let body = match path.as_str() {
                "/frame" => FRAME,
                "/films" => POPUP,
                _ => PAGE,
            };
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

    /// Runs `work` on the main thread from macOS's main queue, as a click's action arrives, and waits for its answer.
    fn on_main<T: Send + 'static>(work: impl FnOnce(MainThreadMarker) -> T + Send + 'static) -> T {
        let (sent, answer) = mpsc::channel();
        dispatch2::DispatchQueue::main().exec_async(move || {
            let _ = sent.send(work(MainThreadMarker::new().expect("the main queue runs on the main thread")));
        });
        answer.recv_timeout(GIVE_UP_AFTER).unwrap_or_else(|_| finish(1, "failed: the main thread stopped answering"))
    }

    /// Chooses the item at the end of `path` of titles from the menu bar down, as a click does.
    fn choose(path: &'static [&'static str]) {
        let found = on_main(move |mtm| {
            let Some(mut menu) = NSApplication::sharedApplication(mtm).mainMenu() else { return Err("the app has no menu bar".to_string()) };
            let (last, down) = path.split_last().unwrap();
            for title in down {
                let Some(item) = (0..menu.numberOfItems()).filter_map(|at| menu.itemAtIndex(at)).find(|item| item.title().to_string() == *title || item.submenu().is_some_and(|submenu| submenu.title().to_string() == *title)) else {
                    return Err(format!("no {title} menu"));
                };
                menu = item.submenu().ok_or(format!("{title} has no submenu"))?;
            }
            let Some(index) = (0..menu.numberOfItems()).find(|at| menu.itemAtIndex(*at).is_some_and(|item| item.title().to_string() == *last)) else {
                return Err(format!("no {last} item"));
            };
            menu.performActionForItemAtIndex(index);
            Ok(())
        });
        if let Err(why) = found {
            finish(1, &format!("failed: choosing {path:?}: {why}"));
        }
    }

    /// The view under `view` with the identifier `identifier`.
    fn find_view(view: &NSView, identifier: &str) -> Option<Retained<NSView>> {
        let own: Option<Retained<NSString>> = unsafe { msg_send![view, identifier] };
        if own.is_some_and(|own| own.to_string() == identifier) {
            return Some(unsafe { Retained::retain(view as *const NSView as *mut NSView) }.unwrap());
        }
        view.subviews().iter().find_map(|child| find_view(&child, identifier))
    }

    fn bar_view(mtm: MainThreadMarker, identifier: &str) -> Option<Retained<NSView>> {
        NSApplication::sharedApplication(mtm).windows().iter().find_map(|window| window.contentView().and_then(|view| find_view(&view, identifier)))
    }

    /// Whether the bar is open with its field taking the keys.
    fn bar_open(mtm: MainThreadMarker) -> bool {
        let (Some(bar), Some(field)) = (bar_view(mtm, FIND_BAR), bar_view(mtm, FIND_FIELD)) else { return false };
        let Some(window) = field.window() else { return false };
        let Some(responder) = window.firstResponder() else { return false };
        // The field takes the keys through its field editor, a text view whose delegate it is. Until the bar opens the
        // page has the keys, and it has no delegate to ask.
        let text_view = AnyClass::get(c"NSTextView").expect("AppKit is loaded");
        let is_text_view: bool = unsafe { msg_send![&*responder, isKindOfClass: text_view] };
        if !is_text_view {
            return false;
        }
        let editor_of_field = unsafe {
            let delegate: *mut AnyObject = msg_send![&*responder, delegate];
            std::ptr::eq(delegate, Retained::as_ptr(&field) as *mut AnyObject)
        };
        !bar.isHidden() && editor_of_field
    }

    /// Whether the bar is closed with the web view taking the keys again.
    fn bar_closed(mtm: MainThreadMarker) -> bool {
        let Some(bar) = bar_view(mtm, FIND_BAR) else { return false };
        let Some(responder) = bar.window().and_then(|window| window.firstResponder()) else { return false };
        let web_view = AnyClass::get(c"WKWebView").expect("WebKit is loaded");
        let is_web_view: bool = unsafe { msg_send![&*responder, isKindOfClass: web_view] };
        bar.isHidden() && is_web_view
    }

    /// Whether the bar is in `window`, open with its field taking the keys, and no other window holds one.
    fn bar_open_in(window: &WebviewWindow<Wry>) -> bool {
        let wanted = window.ns_window().expect("the window's NSWindow") as usize;
        on_main(move |mtm| {
            let bars: Vec<usize> = NSApplication::sharedApplication(mtm)
                .windows()
                .iter()
                .filter(|window| window.contentView().is_some_and(|view| find_view(&view, FIND_BAR).is_some()))
                .map(|window| Retained::as_ptr(&window) as usize)
                .collect();
            bars == [wanted] && bar_open(mtm)
        })
    }

    /// Each of the app's windows that holds a bar, and what takes the keys there, for a failure's line.
    fn bars_found(wanted: &WebviewWindow<Wry>) -> String {
        let wanted = wanted.ns_window().expect("the window's NSWindow") as usize;
        on_main(move |mtm| {
            let windows = NSApplication::sharedApplication(mtm).windows();
            let bars: Vec<String> = windows
                .iter()
                .filter_map(|window| {
                    let bar = find_view(&*window.contentView()?, FIND_BAR)?;
                    let whose = if Retained::as_ptr(&window) as usize == wanted { "the window asked for" } else { "another window" };
                    let keys = window.firstResponder().map_or("nothing".into(), |responder| responder.class().name().to_string_lossy().into_owned());
                    Some(format!("a bar in {whose}, {}, with {keys} taking the keys", if bar.isHidden() { "closed" } else { "open" }))
                })
                .collect();
            format!("{} windows, and {}", windows.count(), if bars.is_empty() { "no bar in any".into() } else { bars.join("; ") })
        })
    }

    fn wait_for_bar_in(what: &str, window: &WebviewWindow<Wry>) {
        let started = Instant::now();
        while !bar_open_in(window) {
            if started.elapsed() > GIVE_UP_AFTER {
                finish(1, &format!("failed: {what}; {}", bars_found(window)));
            }
            std::thread::sleep(LOOK_EVERY);
        }
        println!("ok: {}", what.replace("never opened", "opens"));
    }

    /// Whether `front` is ordered in front of `behind` on screen, both being shown.
    fn ordered_in_front(front: &WebviewWindow<Wry>, behind: &WebviewWindow<Wry>) -> bool {
        let (front, behind) = (front.ns_window().unwrap() as usize, behind.ns_window().unwrap() as usize);
        on_main(move |mtm| {
            let ordered: Retained<objc2_foundation::NSArray<AnyObject>> = unsafe { msg_send![&*NSApplication::sharedApplication(mtm), orderedWindows] };
            let place = |wanted: usize| ordered.iter().position(|window| Retained::as_ptr(&window) as usize == wanted);
            matches!((place(front), place(behind)), (Some(front), Some(behind)) if front < behind)
        })
    }

    thread_local! {
        /// The popup's web view, held weakly, on the main thread.
        static POPUP_VIEW: RefCell<Weak<AnyObject>> = RefCell::new(Weak::default());
    }

    fn count(mtm: MainThreadMarker) -> String {
        bar_view(mtm, FIND_COUNT).map_or(String::new(), |count| {
            let text: Retained<NSString> = unsafe { msg_send![&*count, stringValue] };
            text.to_string()
        })
    }

    /// Waits until `check` holds on the main thread, and fails the test with `what` if it never does.
    fn wait_until(what: &str, check: impl Fn(MainThreadMarker) -> bool + Send + Sync + Copy + 'static) {
        let started = Instant::now();
        while started.elapsed() < GIVE_UP_AFTER {
            if on_main(check) {
                return;
            }
            std::thread::sleep(LOOK_EVERY);
        }
        finish(1, &format!("failed: {what}"));
    }

    fn wait_for_count(what: &str, expected: &'static str) {
        let started = Instant::now();
        let mut last = String::new();
        while started.elapsed() < GIVE_UP_AFTER {
            last = on_main(count);
            if last == expected {
                println!("ok: {what}: {expected}");
                return;
            }
            std::thread::sleep(LOOK_EVERY);
        }
        finish(1, &format!("failed: {what}: the count said {last:?}, not {expected:?}"));
    }

    /// The title of the page in `window`, which the page sets to "heard <item>" once the menu hands it an item.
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

    fn wait_for_title(window: &WebviewWindow<Wry>, expected: &str) {
        let started = Instant::now();
        while page_title(window) != expected {
            if started.elapsed() > GIVE_UP_AFTER {
                finish(1, &format!("failed: the page in {} never heard find, its title is {:?}", window.label(), page_title(window)));
            }
            std::thread::sleep(LOOK_EVERY);
        }
    }

    /// Whether the menu bar holds Edit > Find > Find in Page….
    fn has_find_in_page(mtm: MainThreadMarker) -> bool {
        let Some(bar) = NSApplication::sharedApplication(mtm).mainMenu() else { return false };
        let menus = (0..bar.numberOfItems()).filter_map(|at| bar.itemAtIndex(at)).filter_map(|item| item.submenu());
        let Some(edit) = menus.into_iter().find(|menu| menu.title().to_string() == "Edit") else { return false };
        let Some(find) = (0..edit.numberOfItems()).filter_map(|at| edit.itemAtIndex(at)).find_map(|item| item.submenu().filter(|menu| menu.title().to_string() == "Find")) else { return false };
        (0..find.numberOfItems()).filter_map(|at| find.itemAtIndex(at)).any(|item| item.title().to_string() == "Find in Page…")
    }

    /// Types `words` over what the field holds, through its field editor, as typed text arrives.
    fn type_words(words: &'static str) {
        on_main(move |mtm| {
            let field = bar_view(mtm, FIND_FIELD).expect("the find field");
            let editor: Option<Retained<AnyObject>> = unsafe { msg_send![&*field, currentEditor] };
            let editor = editor.unwrap_or_else(|| finish(1, "failed: the find field has no field editor, so it is not taking the keys"));
            unsafe {
                let _: () = msg_send![&*editor, selectAll: std::ptr::null::<AnyObject>()];
                let _: () = msg_send![&*editor, insertText: &*NSString::from_str(words)];
            }
        });
    }

    /// WebKit's answer to a search the field has since typed over, as one that arrives late does: it leaves the count
    /// for the words in the field. The answer goes to the bar's delegate on the main thread and the count is read in
    /// the same turn, so nothing could come between them.
    fn stale_answer_leaves_the_count() {
        let (before, after) = on_main(|mtm| {
            let field = bar_view(mtm, FIND_FIELD).expect("the find field");
            let delegate: Option<Retained<AnyObject>> = unsafe { msg_send![&*field, delegate] };
            let delegate = delegate.unwrap_or_else(|| finish(1, "failed: the find field has no delegate"));
            let before = count(mtm);
            let null = std::ptr::null::<AnyObject>();
            unsafe {
                let _: () = msg_send![&*delegate, _webView: null, didCountMatches: 0usize, forString: &*NSString::from_str("notic")];
                let _: () = msg_send![&*delegate, _webView: null, didFailToFindString: &*NSString::from_str("zzzz")];
            }
            (before, count(mtm))
        });
        if before != after {
            finish(1, &format!("failed: an answer to earlier words changed the count from {before:?} to {after:?}"));
        }
        println!("ok: an answer to words since typed over leaves the count: {after}");
    }

    /// Sends the field a key's command, as its field editor does for Enter (`insertNewline:`) or Escape
    /// (`cancelOperation:`).
    fn press(command: Sel) {
        on_main(move |mtm| {
            let field = bar_view(mtm, FIND_FIELD).expect("the find field");
            let editor: Option<Retained<AnyObject>> = unsafe { msg_send![&*field, currentEditor] };
            let editor = editor.unwrap_or_else(|| finish(1, "failed: the find field has no field editor"));
            let _: () = unsafe { msg_send![&*editor, doCommandBySelector: command] };
        });
    }

    /// Sends the field Enter's command while the app's current event, the last one macOS handed it, is one of the
    /// app's own carrying Shift, as an event of any kind carries the keyboard's modifiers of its moment: Shift held for
    /// a key in another app. The command goes in the same turn of the main thread that finds that event current, so no
    /// other event can come between them.
    fn press_enter_with_shift_on_the_last_event() {
        let started = Instant::now();
        while started.elapsed() < GIVE_UP_AFTER {
            on_main(|mtm| {
                let class = AnyClass::get(c"NSEvent").expect("NSEvent");
                let location = NSPoint::new(0.0, 0.0);
                let null = std::ptr::null::<AnyObject>();
                let event: Option<Retained<AnyObject>> = unsafe {
                    msg_send![class, otherEventWithType: NSEventType::ApplicationDefined, location: location, modifierFlags: NSEventModifierFlags::Shift, timestamp: 0.0f64, windowNumber: 0isize, context: null, subtype: 0i16, data1: 0isize, data2: 0isize]
                };
                let event = event.unwrap_or_else(|| finish(1, "failed: could not make an event carrying Shift"));
                let _: () = unsafe { msg_send![&*NSApplication::sharedApplication(mtm), postEvent: &*event, atStart: true] };
            });
            let sent = on_main(|mtm| {
                let carries_shift = NSApplication::sharedApplication(mtm)
                    .currentEvent()
                    .is_some_and(|event| event.r#type() == NSEventType::ApplicationDefined && event.modifierFlags().contains(NSEventModifierFlags::Shift));
                if carries_shift {
                    let field = bar_view(mtm, FIND_FIELD).expect("the find field");
                    let editor: Option<Retained<AnyObject>> = unsafe { msg_send![&*field, currentEditor] };
                    let editor = editor.unwrap_or_else(|| finish(1, "failed: the find field has no field editor"));
                    let _: () = unsafe { msg_send![&*editor, doCommandBySelector: sel!(insertNewline:)] };
                }
                carries_shift
            });
            if sent {
                return;
            }
            std::thread::sleep(LOOK_EVERY);
        }
        finish(1, "failed: the app never took the event carrying Shift");
    }

    /// Where this run leaves its two pictures for a person to look at: a folder of its own, so runs at the same time
    /// never write over each other's.
    fn pictures_folder() -> PathBuf {
        let folder = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/find-pictures").join(std::process::id().to_string());
        std::fs::create_dir_all(&folder).unwrap_or_else(|error| finish(1, &format!("failed: could not make {}: {error}", folder.display())));
        folder
    }

    /// Writes `representation` (an NSBitmapImageRep) as a PNG at `path`.
    fn write_png(representation: &AnyObject, path: &Path) {
        let properties: Retained<AnyObject> = unsafe { msg_send![AnyClass::get(c"NSDictionary").unwrap(), dictionary] };
        // NSBitmapImageFileTypePNG
        let png: Option<Retained<AnyObject>> = unsafe { msg_send![representation, representationUsingType: 4usize, properties: &*properties] };
        let png = png.unwrap_or_else(|| finish(1, "failed: the picture could not be made a PNG"));
        let written: bool = unsafe { msg_send![&*png, writeToFile: &*NSString::from_str(&path.to_string_lossy()), atomically: true] };
        if !written {
            finish(1, &format!("failed: could not write {}", path.display()));
        }
    }

    /// The bar's own drawing, as AppKit draws it into a picture rather than on screen.
    fn picture_of_bar() {
        let path = pictures_folder().join("find-bar.png");
        let written = path.clone();
        on_main(move |mtm| {
            let bar = bar_view(mtm, FIND_BAR).expect("the find bar");
            let bounds = bar.bounds();
            let Some(representation) = bar.bitmapImageRepForCachingDisplayInRect(bounds) else { finish(1, "failed: the bar has no picture") };
            bar.cacheDisplayInRect_toBitmapImageRep(bounds, &representation);
            write_png(&representation, &written);
        });
        println!("ok: the bar's picture is at {}", path.display());
    }

    /// WebKit's own picture of the page in `window`, written out as `name` and searched for the marks' yellow, which it
    /// must hold when `marked` and must not otherwise.
    fn picture_of_page(window: &WebviewWindow<Wry>, name: &str, marked: bool) {
        let path = pictures_folder().join(name);
        let (sent, answer) = mpsc::channel::<Result<(), String>>();
        let path_for_block = path.clone();
        window
            .with_webview(move |platform| {
                let web_view = platform.inner() as *mut AnyObject;
                let sent = sent.clone();
                let path = path_for_block.clone();
                let block = block2::RcBlock::new(move |image: *mut AnyObject, _error: *mut AnyObject| {
                    let result = (|| {
                        let image = unsafe { image.as_ref() }.ok_or("WebKit gave no picture of the page")?;
                        let tiff: Option<Retained<AnyObject>> = unsafe { msg_send![image, TIFFRepresentation] };
                        let tiff = tiff.ok_or("the page's picture has no data")?;
                        let representation: Option<Retained<AnyObject>> = unsafe { msg_send![AnyClass::get(c"NSBitmapImageRep").unwrap(), imageRepWithData: &*tiff] };
                        let representation = representation.ok_or("the page's picture could not be read")?;
                        write_png(&representation, &path);
                        let (wide, high): (isize, isize) = unsafe { (msg_send![&*representation, pixelsWide], msg_send![&*representation, pixelsHigh]) };
                        let mut yellow = 0usize;
                        for y in (0..high).step_by(2) {
                            for x in (0..wide).step_by(2) {
                                let color: Option<Retained<AnyObject>> = unsafe { msg_send![&*representation, colorAtX: x, y: y] };
                                let Some(color) = color else { continue };
                                let (r, g, b): (f64, f64, f64) = unsafe { (msg_send![&*color, redComponent], msg_send![&*color, greenComponent], msg_send![&*color, blueComponent]) };
                                if r > 0.85 && g > 0.7 && b < 0.45 {
                                    yellow += 1;
                                }
                            }
                        }
                        if marked && yellow < 20 {
                            return Err(format!("the page's picture holds no marked match ({yellow} yellow points)"));
                        }
                        if !marked && yellow > 0 {
                            return Err(format!("the page's picture still holds marked matches ({yellow} yellow points)"));
                        }
                        Ok(())
                    })();
                    let _ = sent.send(result);
                });
                let _: () = unsafe { msg_send![web_view, takeSnapshotWithConfiguration: std::ptr::null::<AnyObject>(), completionHandler: &*block] };
            })
            .unwrap();
        match answer.recv_timeout(GIVE_UP_AFTER) {
            Ok(Ok(())) => println!("ok: the page's picture shows {}, at {}", if marked { "the matches marked" } else { "no match marked" }, path.display()),
            Ok(Err(why)) => finish(1, &format!("failed: {why}; the picture is at {}", path.display())),
            Err(_) => finish(1, "failed: WebKit never answered with a picture of the page"),
        }
    }

    /// With the popup in front the bar opens there and finds in its page, and the main window stays behind with its own
    /// search closed; a page loading in the other window leaves the search alone, and one in the popup is searched
    /// again. With the main window in front the bar comes back to it.
    fn find_in_the_window_in_front(main: &WebviewWindow<Wry>, popup: &WebviewWindow<Wry>, loaded_in: &dyn Fn(&str, &str, &str)) {
        choose(&["Edit", "Find", "Find…"]);
        wait_for_bar_in("Find… with no window in front never opened the bar in the main window", main);
        type_words("notice");
        wait_for_count("the word in the main window's page", "1 of 12");

        popup.show().unwrap();
        popup.set_focus().unwrap();
        put_in_front(Some(popup));
        wait_until_ordered(popup, main);
        choose(&["Edit", "Find", "Find…"]);
        wait_for_bar_in("Find… with a popup in front never opened the bar in the popup's window", popup);
        if !ordered_in_front(popup, main) {
            finish(1, "failed: Find… with a popup in front brought the main window forward");
        }
        println!("ok: the main window stays behind the popup");
        picture_of_page(main, "find-page-behind.png", false);
        hold_off_screen("once Find… opened the bar in the popup");
        type_words("reel");
        wait_for_count("the word in the popup's page", "1 of 3");
        choose(&["Edit", "Find", "Find Next"]);
        wait_for_count("Find Next in the popup's page", "2 of 3");
        picture_of_page(popup, "find-popup.png", true);

        main.reload().unwrap();
        loaded_in(MAIN, "/", "the main window's page reloaded behind the popup");
        choose(&["Edit", "Find", "Find Next"]);
        wait_for_count("a page loading in the main window leaves the popup's search where it was, so Find Next goes on to the last", "3 of 3");
        popup.reload().unwrap();
        loaded_in(popup.label(), "/films", "the popup's page reloaded with the bar open");
        wait_for_count("after the popup's page reloads the words are found again on it", "1 of 3");

        put_in_front(Some(main));
        choose(&["Edit", "Find", "Find Next"]);
        wait_for_bar_in("Find Next with the main window in front never opened the bar in the main window", main);
        press(sel!(cancelOperation:));
        wait_until("Escape never closed the bar in the main window", bar_closed);
    }

    fn wait_until_ordered(front: &WebviewWindow<Wry>, behind: &WebviewWindow<Wry>) {
        let started = Instant::now();
        while !ordered_in_front(front, behind) {
            if started.elapsed() > GIVE_UP_AFTER {
                finish(1, "failed: the popup was never ordered in front of the main window");
            }
            std::thread::sleep(LOOK_EVERY);
        }
    }

    /// A popup closed with the bar open in it takes the bar along, so nothing keeps its page running, and Find… then
    /// opens the bar in the main window. macOS can keep a closed window a while, listed among the app's, when something
    /// still to be let go names it; the test keeps this one itself, so that is so on every run.
    fn close_the_popup_with_the_bar_in_it(main: &WebviewWindow<Wry>, popup: &WebviewWindow<Wry>) {
        choose(&["Edit", "Find", "Find in Page…"]);
        wait_for_bar_in("Find in Page… with a popup in front never opened the bar in the popup's window", popup);
        popup
            .with_webview(|platform| {
                let view = unsafe { Retained::retain(platform.inner() as *mut AnyObject) }.expect("the popup's web view");
                POPUP_VIEW.with(|kept| *kept.borrow_mut() = Weak::from_retained(&view));
            })
            .unwrap();
        put_in_front(None);
        let window = popup.ns_window().expect("the popup's NSWindow") as usize;
        // SAFETY: Tauri's NSWindow, alive as this runs, on the main thread; it is let go below, there too.
        on_main(move |_| std::mem::forget(unsafe { Retained::retain(window as *mut NSWindow) }));
        popup.close().unwrap();
        wait_until("the closed popup's web view was kept, so its page would run on", |_| POPUP_VIEW.with(|kept| kept.borrow().load().is_none()));
        println!("ok: a popup closed with the bar open in it is let go");
        choose(&["Edit", "Find", "Find in Page…"]);
        wait_for_bar_in("Find in Page… once the popup closed never opened the bar in the main window", main);
        on_main(move |_| drop(unsafe { Retained::from_raw(window as *mut NSWindow) }));
    }

    pub fn main() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address: Url = format!("http://127.0.0.1:{}/", listener.local_addr().unwrap().port()).parse().unwrap();
        std::thread::spawn(move || serve(listener));

        let (loaded, loads) = mpsc::channel::<(String, Url)>();
        let watcher = tauri::plugin::Builder::<Wry>::new("find-test")
            .on_page_load(move |webview, payload| {
                if payload.event() == PageLoadEvent::Finished {
                    let _ = loaded.send((webview.label().to_string(), payload.url().clone()));
                }
            })
            .build();
        let site = Site::new(address.clone()).on_window_opened(hide_from_every_screen);
        let window_site = site.clone();
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        context.config_mut().identifier = "com.example.find".into();
        let first = address.clone();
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
            let loaded_in = |label: &str, path: &str, what: &str| loop {
                match loads.recv_timeout(GIVE_UP_AFTER) {
                    Ok((loaded, url)) if loaded == label && url.path() == path => return,
                    Ok(_) => continue,
                    Err(_) => finish(1, &format!("failed: {what} never finished loading")),
                }
            };
            let loaded_page = |what: &str| loaded_in(MAIN, "/", what);
            loaded_page("the page");
            let main = handle.get_webview_window(MAIN).expect("the window");
            // Opened before the main window is put off every screen, since wry asks which screen the window a page's
            // window.open comes from is on, and stops the app when it is on none (wry 0.57.1 to 0.57.4).
            main.eval("window.open('/films', 'films', 'popup,width=640,height=480')").unwrap();
            let popup_label = format!("{OPENED_PREFIX}1");
            loaded_in(&popup_label, "/films", "the popup's page");
            let popup = handle.get_webview_window(&popup_label).expect("the popup's window");
            put_off_screen();
            hold_off_screen("before Find… was chosen");

            choose(&["Edit", "Find", "Find…"]);
            wait_until("Find… never opened the find bar with its field taking the keys", bar_open);
            hold_off_screen("once Find… showed the window");
            println!("ok: Find… opens the find bar, its field taking the keys");
            wait_for_count("just opened, the count is empty", "");

            type_words("notice");
            wait_for_count("typing a word with twelve matches, one in a frame and in three cases", "1 of 12");
            stale_answer_leaves_the_count();
            choose(&["Edit", "Find", "Find Next"]);
            wait_for_count("Find Next", "2 of 12");
            choose(&["Edit", "Find", "Find Previous"]);
            wait_for_count("Find Previous", "1 of 12");
            choose(&["Edit", "Find", "Find Previous"]);
            wait_for_count("Find Previous from the first wraps to the last", "12 of 12");
            choose(&["Edit", "Find", "Find Next"]);
            wait_for_count("Find Next from the last wraps to the first", "1 of 12");
            press_enter_with_shift_on_the_last_event();
            wait_for_count("Enter in the field steps to the next, whatever modifiers the app's last other event carried", "2 of 12");

            picture_of_bar();
            picture_of_page(&main, "find-page.png", true);
            hold_off_screen("while the matches were marked");

            type_words("zzzz");
            wait_for_count("a word that is not on the page", "Not found");
            type_words("notice");
            wait_for_count("the word again", "1 of 12");

            handle.get_webview_window(MAIN).unwrap().reload().unwrap();
            loaded_page("the page reloaded with the bar open");
            wait_for_count("after a reload the words are found again on the new page", "1 of 12");

            press(sel!(cancelOperation:));
            wait_until("Escape never closed the bar and gave the page back the keys", bar_closed);
            println!("ok: Escape closes the bar and the page takes the keys again");

            choose(&["Edit", "Find", "Find Next"]);
            wait_until("Find Next with the bar closed never opened it", bar_open);
            println!("ok: Find Next with the bar closed opens it");
            on_main(|mtm| {
                let done = bar_view(mtm, FIND_DONE).expect("the Done button");
                let _: () = unsafe { msg_send![&*done, performClick: std::ptr::null::<AnyObject>()] };
            });
            wait_until("Done never closed the bar", bar_closed);
            println!("ok: Done closes the bar");

            find_in_the_window_in_front(&main, &popup, &loaded_in);
            put_in_front(None);

            // An app whose page has its own search: the bar is on Find in Page…, and Find… goes to the page.
            handle.set_menu(AppMenu::new().find_handed_to_page().build(&handle).unwrap()).unwrap();
            wait_until("the menu with Find handed to the page never became the app's", has_find_in_page);
            choose(&["Edit", "Find", "Find in Page…"]);
            wait_until("Find in Page… never opened the find bar with its field taking the keys", bar_open);
            println!("ok: with Find handed to the page, Find in Page… opens the find bar");
            if page_title(&main) != "Lease renewal" {
                finish(1, "failed: the page heard of a menu item before Find… was chosen");
            }
            choose(&["Edit", "Find", "Find…"]);
            wait_until("Find… handed to the page never closed the find bar and gave the page back the keys", bar_closed);
            wait_for_title(&main, "heard find");
            println!("ok: Find… handed to the page closes the open find bar, the web view takes the keys, and the page hears find");

            main.eval("document.title = 'Lease renewal'").unwrap();
            wait_for_title(&main, "Lease renewal");
            put_in_front(Some(&popup));
            choose(&["Edit", "Find", "Find…"]);
            wait_for_title(&popup, "heard find");
            if page_title(&main) != "Lease renewal" {
                finish(1, "failed: the main window's page heard find with the popup in front");
            }
            println!("ok: with a popup in front, Find… handed to the page goes to the popup's page alone");

            close_the_popup_with_the_bar_in_it(&main, &popup);

            let url = main.url().unwrap();
            if url.path() != "/" {
                finish(1, &format!("failed: the window moved to {}", url.path()));
            }
            finish(0, "ok: Find, Find Next and Find Previous find words on the page with a count, Escape and Done close the bar, and Find… handed to the page closes it");
        });
        app.run(|_, _| {});
        finish(1, "failed: the app ended before Find was chosen");
    }
}

#[cfg(target_os = "macos")]
fn main() {
    mac::main()
}

#[cfg(not(target_os = "macos"))]
fn main() {}
