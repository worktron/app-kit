//! The menu check a Mac release runs on a worker Mac before it publishes (tauri/mac-release/menu-check.ts): started
//! with `APP_KIT_MENU_CHECK=1`, the app chooses each item in its own menu bar, the kit's and its own, the way a click
//! reaches it, and logs each choice and whether the app still answers after it. The release's judge on the worker
//! (tauri/mac-release/menu-check-entry.ts) reads these lines, and the kit's own line for each kit item, and refuses to
//! publish a build that froze. Without the variable nothing here runs.
//!
//! Each choice is queued on macOS's main queue, as a click's action arrives, never from inside one of Tauri's own
//! callbacks: Quit chosen from inside `run_on_main_thread` froze even a healthy app, waiting on a lock Tauri holds
//! there, which no click ever does. The round trip through `run_on_main_thread` after each choice is what proves Tauri's
//! event loop still answers, since the item's menu event reaches the app through it. `performActionForItemAtIndex:`
//! does not validate the menu, so each submenu is updated first, and an item a person could not choose, greyed out or
//! hidden, is left alone. Submenus are walked to any depth, but for macOS's own (Services, Writing Tools, Speech).
//!
//! A freshly started app has nothing to go back to, so for an app that names two of its pages
//! (`AppMenu::check_back_and_forward`), the check opens them just before Back or Forward, by the web view's own loads,
//! and requires Back to land on the first and Forward on the second, logging the page's address before and after each.
//!
//! The line words are tauri/window/names.ts's, which test/tauri-window.test.ts holds these to.

use std::sync::mpsc;
use std::time::Duration;
use tauri::{AppHandle, Manager, Runtime, Url};

use crate::menu::Way;
use crate::menu_walk::{menu_at, skipped, walk_bar, Item};

/// The variable that starts the check, which only the release's run on a worker sets.
pub(crate) const MENU_CHECK_VARIABLE: &str = "APP_KIT_MENU_CHECK";
/// What every line of the check starts with.
const MENU_CHECK_LINE: &str = "menu check: ";
const STARTING: &str = "starting";
/// Followed by the items as a JSON list of their titles, in the order they are chosen, Quit last.
const HOLDS: &str = "the menu holds ";
/// Followed by the names of the kit's Back and Forward as a JSON list; logged only when the menu has them.
const KIT_HISTORY: &str = "the kit's Back and Forward are ";
const CHOOSING: &str = "choosing ";
const ANSWERED: &str = " answered";
/// Followed by the titles a person could not choose, greyed out or hidden, as a JSON list, which the check leaves alone.
const LEFT_ALONE: &str = "left alone, greyed out or hidden: ";
const STOPPED: &str = "the app stopped answering after ";
const STOPPED_END: &str = " was chosen";
/// The menu walked before any item was chosen, when the app did not answer even that.
const NEVER_ANSWERED: &str = "the app did not answer before any item was chosen";
/// For an app that names two pages for Back and Forward: that the check opened them, where the page was before and after
/// each, and that one did not land where it should, which is logged as an error and so fails the check.
const OPENED: &str = "opened ";
const OPENED_END: &str = " for Back and Forward to step between";
const PAGE_WAS: &str = "the page was at ";
const MISSED: &str = " did not land on ";
const OTHER_ADDRESS: &str = "another address on ";

/// How long after the plugin's setup the check starts: the window is up and its page loading by then.
const START_AFTER: Duration = Duration::from_secs(3);
/// How long the check waits for the update check the app makes at launch, while Check for Updates… is greyed out.
const UPDATE_CHECK_WITHIN: Duration = Duration::from_secs(15);
/// How long a choice, and the round trip after it, may take before the app counts as stuck.
const ANSWER_WITHIN: Duration = Duration::from_secs(10);
/// The pause between items, so an item's own work (a window opening, the page reloading) settles before the next.
const BETWEEN: Duration = Duration::from_millis(500);

/// Quit, as the kit's menu names it ("Quit <name>") and macOS's default does.
fn is_quit(title: &str) -> bool {
    title == "Quit" || title.starts_with("Quit ")
}

/// The items in the order they are chosen: those not skipped, in the menu bar's order, and Quit last, which ends the app.
fn in_order(items: Vec<Item>) -> Vec<Item> {
    let (quit, rest): (Vec<Item>, Vec<Item>) = items.into_iter().filter(|item| !skipped(&item.title)).partition(|item| is_quit(&item.title));
    rest.into_iter().chain(quit.into_iter().take(1)).collect()
}

/// An item as the lines name it: its title and its place, so two items with one title stay apart.
fn named(item: &Item, place: usize, total: usize) -> String {
    format!("{} ({place} of {total})", item.title)
}

fn holds_line(items: &[Item]) -> String {
    let titles: Vec<&str> = items.iter().map(|item| item.title.as_str()).collect();
    format!("{MENU_CHECK_LINE}{HOLDS}{}", serde_json::to_string(&titles).unwrap_or_default())
}

fn choosing_line(name: &str) -> String {
    format!("{MENU_CHECK_LINE}{CHOOSING}{name}")
}

fn answered_line(name: &str) -> String {
    format!("{MENU_CHECK_LINE}{name}{ANSWERED}")
}

fn stopped_line(name: &str) -> String {
    format!("{MENU_CHECK_LINE}{STOPPED}{name}{STOPPED_END}")
}

/// Starts the check when the app was started with `APP_KIT_MENU_CHECK=1`. `site` is the site's address, which the
/// pages an app names for Back and Forward are paths from.
pub(crate) fn start_if_asked<R: Runtime>(app: &AppHandle<R>, site: &Url) {
    if std::env::var(MENU_CHECK_VARIABLE).as_deref() != Ok("1") {
        return;
    }
    log::info!("{MENU_CHECK_LINE}{STARTING}");
    let app = app.clone();
    let site = site.clone();
    std::thread::spawn(move || run(&app, &site));
}

fn run<R: Runtime>(app: &AppHandle<R>, site: &Url) {
    std::thread::sleep(START_AFTER);
    // The app asks the releases as it starts, and its update item is greyed out until they answer, so the check waits
    // for that, or the item would be left out as one a person could not choose.
    let checking = crate::updates::update_item_text(crate::updates::UpdateItem::Checking).0;
    let waited_from = std::time::Instant::now();
    while waited_from.elapsed() < UPDATE_CHECK_WITHIN {
        let titles = on_main_queue(|| menu_items_with(false).into_iter().map(|item| item.title).collect::<Vec<_>>());
        if !titles.is_some_and(|titles| titles.contains(&checking)) {
            break;
        }
        std::thread::sleep(BETWEEN);
    }
    let Some(items) = on_main_queue(menu_items) else {
        log::error!("{MENU_CHECK_LINE}{NEVER_ANSWERED}");
        return;
    };
    let unchoosable: Vec<String> = on_main_queue(|| {
        let choosable = menu_items();
        menu_items_with(false).into_iter().filter(|item| !choosable.contains(item)).map(|item| item.title).collect()
    })
    .unwrap_or_default();
    if !unchoosable.is_empty() {
        log::info!("{MENU_CHECK_LINE}{LEFT_ALONE}{}", serde_json::to_string(&unchoosable).unwrap_or_default());
    }
    let items = in_order(items);
    log::info!("{}", holds_line(&items));
    let total = items.len();
    if let Some(line) = history_line(&items) {
        log::info!("{line}");
    }
    // The pages the app named for Back and Forward, opened just before the first of them is chosen, since a freshly
    // started app has nothing to go back to. Without them, Back and Forward are chosen as any other item.
    let mut pages = app.try_state::<NamedPages>().map(|pages| pages.inner().clone());
    let mut opened = false;
    for (place, item) in items.iter().enumerate() {
        let name = named(item, place + 1, total);
        let way = way_of(item);
        if let (Some(_), Some(named_pages), false) = (way, &pages, opened) {
            opened = true;
            if !open_pages(app, site, named_pages) {
                pages = None;
            }
        }
        let before = way.and(pages.as_ref()).and_then(|_| settled_address(app, |_| true));
        log::info!("{}", choosing_line(&name));
        let path = item.path.clone();
        if is_quit(&item.title) {
            // Quit ends the app before it can answer; the judge on the worker waits for it to end.
            on_main_queue_only(move || choose(&path));
            return;
        }
        if on_main_queue(move || choose(&path)).is_none() || !event_loop_answers(app) {
            log::error!("{}", stopped_line(&name));
            return;
        }
        log::info!("{}", answered_line(&name));
        if let (Some(way), Some(named_pages)) = (way, &pages) {
            let expected = page_address(site, named_pages.expected(way));
            let after = settled_address(app, |address| Some(address) == expected.as_ref());
            log::info!("{}", moved_line(&name, &describe(before.as_ref(), site, named_pages), &describe(after.as_ref(), site, named_pages)));
            if after.is_none() || after != expected {
                log::error!("{}", missed_line(&name, named_pages.expected(way), &describe(after.as_ref(), site, named_pages)));
            }
        }
        std::thread::sleep(BETWEEN);
    }
}

/// The two pages an app names for the check to step between (`AppMenu::check_back_and_forward`), as paths from the
/// site's address.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct NamedPages {
    pub(crate) from: String,
    pub(crate) to: String,
}

impl NamedPages {
    /// Where Back or Forward must land, once the check has opened `from` and then `to`.
    fn expected(&self, way: Way) -> &str {
        match way {
            Way::Back => &self.from,
            Way::Forward => &self.to,
        }
    }
}

/// Back or Forward, by the title and the shortcut the kit gives them, ⌘ with its key alone (`history_items`), in whatever
/// menu an app puts them: an app's own Back, with another shortcut (⌥⌘[ too) or none, is chosen as any other item.
fn way_of(item: &Item) -> Option<Way> {
    [Way::Back, Way::Forward].into_iter().find(|way| way.title() == item.title && way.key() == item.command_key)
}

/// The line naming the kit's Back and Forward among `items`, which the judge holds to the kit's lines, or None when the
/// menu has neither.
fn history_line(items: &[Item]) -> Option<String> {
    let total = items.len();
    let names: Vec<String> = items.iter().enumerate().filter(|(_, item)| way_of(item).is_some()).map(|(place, item)| named(item, place + 1, total)).collect();
    (!names.is_empty()).then(|| format!("{MENU_CHECK_LINE}{KIT_HISTORY}{}", serde_json::to_string(&names).unwrap_or_default()))
}

/// The site's address for one of the named pages, or None for a path that leaves the site (`//other.example.com/page`,
/// a full address elsewhere), which the check never opens: the window would hand it to the browser.
fn page_address(site: &Url, path: &str) -> Option<Url> {
    site.join(path).ok().filter(|address| address.origin() == site.origin())
}

/// An address as the lines name it: one of the app's named pages, which the app wrote in its own code, or else by its
/// host alone, as the plugin logs every address, since a path can hold a sign-in ticket.
fn describe(address: Option<&Url>, site: &Url, pages: &NamedPages) -> String {
    let Some(address) = address else { return "no address the window would give".into() };
    [&pages.from, &pages.to]
        .into_iter()
        .find(|path| page_address(site, path).as_ref() == Some(address))
        .cloned()
        .unwrap_or_else(|| format!("{OTHER_ADDRESS}{}", crate::links::loggable(address)))
}

fn opened_line(pages: &NamedPages) -> String {
    format!("{MENU_CHECK_LINE}{OPENED}{}, then {}{OPENED_END}", pages.from, pages.to)
}

fn moved_line(name: &str, before: &str, after: &str) -> String {
    format!("{MENU_CHECK_LINE}{PAGE_WAS}{before} before {name} and is at {after} after")
}

fn missed_line(name: &str, expected: &str, after: &str) -> String {
    format!("{MENU_CHECK_LINE}{name}{MISSED}{expected}: the page is at {after}")
}

/// Opens the named pages in the main window, `from` and then `to`, each by the web view's own load rather than a script,
/// so WebKit keeps both in its list of pages the way it keeps pages a person opened. Answers whether both opened. The main
/// window comes forward first, since Back and Forward act on the window in front (front.rs) and an earlier item can have
/// left another there: Settings… opens the kit's Settings window, where they do nothing.
fn open_pages<R: Runtime>(app: &AppHandle<R>, site: &Url, pages: &NamedPages) -> bool {
    let Some(window) = app.get_webview_window(crate::MAIN) else { return false };
    crate::show(app);
    for path in [&pages.from, &pages.to] {
        let Some(address) = page_address(site, path) else {
            log::error!("{MENU_CHECK_LINE}{path} is not a path on the site, so Back and Forward are not checked");
            return false;
        };
        let _ = window.navigate(address.clone());
        let reached = settled_address(app, |loaded| *loaded == address);
        if reached.as_ref() != Some(&address) {
            log::error!("{MENU_CHECK_LINE}could not open {path} for Back and Forward to step between: the page is at {}", describe(reached.as_ref(), site, pages));
            return false;
        }
    }
    log::info!("{}", opened_line(pages));
    true
}

/// How often the check looks at where the page is while it waits for it to get somewhere.
const LOOK_EVERY: Duration = Duration::from_millis(100);

/// The main window's address once its page has finished loading and the address is one `wanted` takes, looked at until
/// it is or `ANSWER_WITHIN` has passed; then the last address the finished page had, or None if it never finished.
fn settled_address<R: Runtime>(app: &AppHandle<R>, wanted: impl Fn(&Url) -> bool) -> Option<Url> {
    let started = std::time::Instant::now();
    let mut last = None;
    while started.elapsed() < ANSWER_WITHIN {
        if let Some(address) = loaded_address(app) {
            if wanted(&address) {
                return Some(address);
            }
            last = Some(address);
        }
        std::thread::sleep(LOOK_EVERY);
    }
    last
}

/// The main window's address, read from the live WKWebView on the main thread, or None while a page is still loading.
fn loaded_address<R: Runtime>(app: &AppHandle<R>) -> Option<Url> {
    let window = app.get_webview_window(crate::MAIN)?;
    let (sent, answer) = mpsc::channel();
    window
        .with_webview(move |platform| {
            use objc2::msg_send;
            use objc2::rc::Retained;
            use objc2::runtime::AnyObject;
            use objc2_foundation::NSURL;
            // The WKWebView, held by wry for as long as this closure runs; the pointer is not kept past it.
            let Some(view) = (unsafe { (platform.inner() as *const AnyObject).as_ref() }) else {
                let _ = sent.send(None);
                return;
            };
            let loading: bool = unsafe { msg_send![view, isLoading] };
            let address: Option<Retained<NSURL>> = unsafe { msg_send![view, URL] };
            let address = address.and_then(|address| address.absoluteString()).map(|text| text.to_string());
            let _ = sent.send(if loading { None } else { address });
        })
        .ok()?;
    answer.recv_timeout(ANSWER_WITHIN).ok().flatten().and_then(|address| address.parse().ok())
}

/// Runs `work` on the main thread from macOS's main queue, as a click's action arrives, and waits for its answer.
fn on_main_queue<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Option<T> {
    let (sent, answer) = mpsc::channel();
    dispatch2::DispatchQueue::main().exec_async(move || {
        let _ = sent.send(work());
    });
    answer.recv_timeout(ANSWER_WITHIN).ok()
}

/// Queues `work` on the main queue without waiting, for Quit, which never answers.
fn on_main_queue_only(work: impl FnOnce() + Send + 'static) {
    dispatch2::DispatchQueue::main().exec_async(work);
}

/// Whether a message through Tauri's event loop comes back, after the menu event the choice queued there.
fn event_loop_answers<R: Runtime>(app: &AppHandle<R>) -> bool {
    let (sent, answer) = mpsc::channel();
    if app.run_on_main_thread(move || {
        let _ = sent.send(());
    })
    .is_err()
    {
        return false;
    }
    answer.recv_timeout(ANSWER_WITHIN).is_ok()
}

/// Every item a person could choose, in every submenu but macOS's own (src/menu_walk.rs).
fn menu_items() -> Vec<Item> {
    menu_items_with(true)
}

/// The menu bar's items, only those a person could choose when `choosable`, every titled one otherwise.
fn menu_items_with(choosable: bool) -> Vec<Item> {
    use objc2::MainThreadMarker;
    use objc2_app_kit::NSApplication;
    let Some(main_thread) = MainThreadMarker::new() else { return Vec::new() };
    let app = NSApplication::sharedApplication(main_thread);
    let Some(bar) = app.mainMenu() else { return Vec::new() };
    walk_bar(&bar, app.servicesMenu().as_deref(), choosable)
}

/// Chooses an item as a click does: its action goes to its target, or to the first responder for macOS's own.
fn choose(path: &[isize]) {
    use objc2::MainThreadMarker;
    use objc2_app_kit::NSApplication;
    let Some(main_thread) = MainThreadMarker::new() else { return };
    let Some(bar) = NSApplication::sharedApplication(main_thread).mainMenu() else { return };
    if let Some((menu, index)) = menu_at(bar, path) {
        menu.performActionForItemAtIndex(index);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(title: &str) -> Item {
        Item { path: vec![0, 0], title: title.into(), command_key: String::new() }
    }

    /// The kit's Back or Forward, with its shortcut's key, ⌘ alone.
    fn kits(title: &str) -> Item {
        Item { command_key: if title == "Back" { "[" } else { "]" }.into(), ..item(title) }
    }

    #[test]
    fn macos_submenus_and_an_update_offering_to_install_are_left_alone_by_title() {
        for title in ["AutoFill", "Services", "Writing Tools", "Speech", "Update to 0.1.5", "Could Not Update to 0.1.5, Try Again"] {
            assert!(skipped(title), "{title}");
        }
        // macOS's Hide items are known by their action (tests/menu.rs), so an app's own Hide item is still chosen.
        for title in ["About Example", "Check for Updates…", "Example 0.1.4 Is Up to Date", "Settings…", "Sign Out", "Close Window", "Copy", "Reload", "Zoom In", "Minimize", "Hearing Listener", "Hide Sidebar"] {
            assert!(!skipped(title), "{title}");
        }
    }

    #[test]
    fn quit_is_chosen_last_and_once() {
        let items = vec![item("About Example"), item("Quit Example"), item("Settings…"), item("Copy"), item("Quit Example")];
        let titles: Vec<String> = in_order(items).into_iter().map(|item| item.title).collect();
        assert_eq!(titles, ["About Example", "Settings…", "Copy", "Quit Example"]);
        assert!(is_quit("Quit"));
        assert!(!is_quit("Quitting Time"));
    }

    #[test]
    fn back_and_forward_are_known_by_the_history_menus_titles_and_land_on_the_named_pages() {
        assert_eq!(way_of(&kits("Back")), Some(Way::Back));
        assert_eq!(way_of(&kits("Forward")), Some(Way::Forward));
        assert_eq!(way_of(&Item { title: "Back to Top".into(), ..kits("Back") }), None);
        // An app's own Back, with no shortcut or another, is not the kit's: the check neither opens the pages for it nor
        // names it, in any menu.
        assert_eq!(way_of(&item("Back")), None);
        assert_eq!(way_of(&Item { command_key: "b".into(), ..item("Back") }), None);
        let items = [item("Back"), kits("Back"), kits("Forward"), item("Quit Example")];
        assert_eq!(history_line(&items).as_deref(), Some(r#"menu check: the kit's Back and Forward are ["Back (2 of 4)","Forward (3 of 4)"]"#));
        assert_eq!(history_line(&[item("Back"), item("Quit Example")]), None);
        let pages = NamedPages { from: "/inbox".into(), to: "/inbox?item=7".into() };
        assert_eq!(pages.expected(Way::Back), "/inbox");
        assert_eq!(pages.expected(Way::Forward), "/inbox?item=7");
    }

    #[test]
    fn an_address_is_named_by_the_apps_own_path_for_it_and_any_other_by_its_host_alone() {
        let site: Url = "https://app.example.com".parse().unwrap();
        let pages = NamedPages { from: "/inbox".into(), to: "/inbox?item=7".into() };
        let at = |address: &str| describe(Some(&address.parse().unwrap()), &site, &pages);
        assert_eq!(at("https://app.example.com/inbox"), "/inbox");
        assert_eq!(at("https://app.example.com/inbox?item=7"), "/inbox?item=7");
        // A path, a query or a fragment the app did not name can hold a sign-in ticket, so only the host is logged.
        assert_eq!(at("https://app.example.com/sign-in?ticket=abc"), "another address on https://app.example.com");
        assert_eq!(describe(None, &site, &pages), "no address the window would give");
        // A named page that leaves the site is never opened, whatever form it takes.
        assert_eq!(page_address(&site, "/inbox"), Some("https://app.example.com/inbox".parse().unwrap()));
        for elsewhere in ["//other.example.com/inbox", "https://other.example.com/inbox", "http://app.example.com/inbox"] {
            assert_eq!(page_address(&site, elsewhere), None, "{elsewhere}");
        }
        let name = named(&item("Back"), 3, 9);
        assert_eq!(opened_line(&pages), "menu check: opened /inbox, then /inbox?item=7 for Back and Forward to step between");
        assert_eq!(moved_line(&name, "/inbox?item=7", "/inbox"), "menu check: the page was at /inbox?item=7 before Back (3 of 9) and is at /inbox after");
        assert_eq!(missed_line(&name, "/inbox", "another address on https://app.example.com"), "menu check: Back (3 of 9) did not land on /inbox: the page is at another address on https://app.example.com");
    }

    #[test]
    fn the_lines_name_each_item_by_its_title_and_place() {
        let items = vec![item("Settings…"), item("Quit Example")];
        assert_eq!(holds_line(&items), r#"menu check: the menu holds ["Settings…","Quit Example"]"#);
        let name = named(&items[0], 1, 2);
        assert_eq!(choosing_line(&name), "menu check: choosing Settings… (1 of 2)");
        assert_eq!(answered_line(&name), "menu check: Settings… (1 of 2) answered");
        assert_eq!(stopped_line(&name), "menu check: the app stopped answering after Settings… (1 of 2) was chosen");
    }
}
