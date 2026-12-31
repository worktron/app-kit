//! The Mac menu bar every window app on the kit shows, as practices' desktop app rule lists it: the app's menu with
//! About, Check for Updates… when the app updates itself (updates.rs), Settings… (⌘,) and Sign Out when the app has
//! them, Services, Hide and Quit; File's Close Window (⌘W); the Edit
//! menu, without which a text field loses ⌘C and ⌘V, with Find… (⌘F), Find Next (⌘G) and Find Previous (⇧⌘G) in its
//! Find submenu, which the plugin carries out in the find bar of the window in front (find.rs), or, for an app whose page has its own
//! search (`find_handed_to_page`), Find… handed to the page and the find bar on Find in Page… (⇧⌘F); View's zoom, Reload (⌘R) and full screen; History's Back (⌘[) and
//! Forward (⌘]), where Safari and Chrome keep them; and Window's Minimize (⌘M), Zoom and Bring All to Front, where
//! macOS lists the open windows. Close Window, Minimize and the rest of macOS's own items are macOS's, with its shortcuts
//! and its handling. The plugin carries out the zoom in the main window, and Reload, Back and Forward in the window in
//! front (front.rs); Settings, Sign Out and a Find… handed to
//! the page are the page's, which the window brings forward and tells (`MENU_EVENT`), keeping Settings and Sign Out ten
//! seconds for a page still loading (`KeptChoice`), unless the app asks for the kit's
//! own Settings window (`settings_window`, settings.rs), which the plugin opens.
//! The page's names are tauri/window/names.ts's, and test/tauri-window.test.ts holds them to it.

use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::menu::{AboutMetadata, Menu, MenuBuilder, MenuItem, MenuItemBuilder, SubmenuBuilder, WINDOW_SUBMENU_ID};
use tauri::{AppHandle, Manager, Runtime, Webview};

/// The window event that hands the page a menu item it carries out, with the item's name as its detail.
const MENU_EVENT: &str = "app-kit-menu";
/// The names of the items the page carries out, as the event's detail.
const SETTINGS: &str = "settings";
const SIGN_OUT: &str = "sign-out";
const FIND: &str = "find";
/// The flag that holds Settings or Sign Out for a page that was still loading as it was chosen, and the window event that
/// tells a page which has begun to listen since.
const MENU_KEPT_FLAG: &str = "__APP_KIT_MENU_KEPT__";
const MENU_KEPT_EVENT: &str = "app-kit-menu-kept";
/// How long a choice is kept for a page still loading. After it the choice is forgotten, so nobody is signed out long
/// after they asked.
const KEPT_FOR: Duration = Duration::from_secs(10);

const SETTINGS_ITEM: &str = "app-kit-settings";
/// Settings… when it opens the kit's own Settings window rather than going to the page.
pub(crate) const SETTINGS_WINDOW_ITEM: &str = "app-kit-settings-window";
const SIGN_OUT_ITEM: &str = "app-kit-sign-out";
/// Find… when it goes to the page, which has its own search (`AppMenu::find_handed_to_page`).
pub(crate) const FIND_HANDED_TO_PAGE_ITEM: &str = "app-kit-find-handed-to-page";
pub(crate) const RELOAD_ITEM: &str = "app-kit-reload";
pub(crate) const BACK_ITEM: &str = "app-kit-back";
pub(crate) const FORWARD_ITEM: &str = "app-kit-forward";
const HISTORY_MENU: &str = "app-kit-history";

/// The ids of the File and View menus, where an app adds items of its own: `menu.get(FILE_MENU)`, then the
/// submenu's `insert`, `prepend` or `append`.
pub const FILE_MENU: &str = "app-kit-file";
pub const VIEW_MENU: &str = "app-kit-view";

/// The menu bar, built by `build` for `tauri::Builder::menu`. The app names what it has beyond what every app has.
#[derive(Clone, Debug, Default)]
pub struct AppMenu {
    settings: Settings,
    sign_out: bool,
    find_handed_to_page: bool,
    commit: Option<String>,
    open_at_login_by_default: bool,
    back_and_forward_pages: Option<crate::menu_check::NamedPages>,
}

/// What Settings… does, if the app has it: hand it to the page, or open the kit's own Settings window.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
enum Settings {
    #[default]
    None,
    Page,
    Window,
}

impl AppMenu {
    pub fn new() -> Self {
        Self::default()
    }

    /// Settings… (⌘,), which the page opens. Called after `open_at_login_by_default`, it takes that one's place too,
    /// since the switch that turns it off is in the kit's window.
    pub fn settings(mut self) -> Self {
        self.settings = Settings::Page;
        self.open_at_login_by_default = false;
        self
    }

    /// Settings… (⌘,), which opens the kit's own Settings window, with a switch that opens the app when the person logs
    /// in. The window is a page bundled beside the start page, so the app's frontendDist is the kit's start folder.
    /// Called after `settings`, it takes that one's place, and the other way round.
    pub fn settings_window(mut self) -> Self {
        self.settings = Settings::Window;
        self
    }

    /// The kit's Settings window, as `settings_window`, with the app opening at login by default: the first launch of a
    /// copy the release command built turns the switch on, once, and after that the app never changes it again, so a
    /// person who turns it off keeps it off (login_item.rs).
    pub fn open_at_login_by_default(mut self) -> Self {
        self.settings = Settings::Window;
        self.open_at_login_by_default = true;
        self
    }

    /// Sign Out, which the page carries out, for an app that signs in.
    pub fn sign_out(mut self) -> Self {
        self.sign_out = true;
        self
    }

    /// Find… (⌘F) handed to the page, for an app whose page has its own search: the page in the window in front, the main
    /// one or a popup's, hears `find`, or with neither in front the main window comes forward and its page hears it. An
    /// open find bar closes first, so the page takes the keys. The find bar moves to Find in Page… (⇧⌘F), with Find Next
    /// (⌘G) and Find Previous (⇧⌘G) as they were.
    pub fn find_handed_to_page(mut self) -> Self {
        self.find_handed_to_page = true;
        self
    }

    /// The commit the build was made from, which About shows after the version, as "Version 1.4.0 (3f2a9c1)".
    pub fn commit(mut self, commit: impl Into<String>) -> Self {
        self.commit = Some(commit.into());
        self
    }

    /// Two of the site's pages, by their path from the site's address (`"/inbox"`, `"/inbox?item=7"`), for the release's
    /// menu check to step between: it opens `from`, then `to`, and requires Back to land on `from` and Forward on `to`
    /// again, logging the page's address before and after each (menu_check.rs). Only a copy started with
    /// `APP_KIT_MENU_CHECK=1` reads them, so the pages must stay on the site for every release to pass.
    pub fn check_back_and_forward(mut self, from: impl Into<String>, to: impl Into<String>) -> Self {
        self.back_and_forward_pages = Some(crate::menu_check::NamedPages { from: from.into(), to: to.into() });
        self
    }

    /// What About shows: the app's name, its version, and the commit, which macOS writes in brackets after it.
    fn about(&self, info: &tauri::PackageInfo, copyright: Option<String>) -> AboutMetadata<'static> {
        AboutMetadata {
            name: Some(info.name.clone()),
            version: Some(info.version.to_string()),
            short_version: self.commit.clone(),
            copyright,
            ..Default::default()
        }
    }

    /// Settings…'s id: the page's, the kit's window's, or none.
    fn settings_item(&self) -> Option<&'static str> {
        match self.settings {
            Settings::None => None,
            Settings::Page => Some(SETTINGS_ITEM),
            Settings::Window => Some(SETTINGS_WINDOW_ITEM),
        }
    }

    /// Edit's Find submenu: the kit's `find_items`, or with `find_handed_to_page`, Find… for the page and Find in Page…
    /// for the find bar ahead of the bar's Find Next and Find Previous.
    fn find_items<R: Runtime>(&self, app: &AppHandle<R>) -> tauri::Result<Vec<MenuItem<R>>> {
        if !self.find_handed_to_page {
            return Ok(crate::find_items(app)?.into());
        }
        let [next, previous] = crate::find_step_items(app)?;
        Ok(vec![
            MenuItemBuilder::with_id(FIND_HANDED_TO_PAGE_ITEM, "Find…").accelerator("CmdOrCtrl+F").build(app)?,
            MenuItemBuilder::with_id(crate::find::FIND_ITEM, "Find in Page…").accelerator("Shift+CmdOrCtrl+F").build(app)?,
            next,
            previous,
        ])
    }

    pub fn build<R: Runtime>(&self, app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
        if self.open_at_login_by_default {
            crate::login_item::asked(app);
        }
        if let Some(pages) = &self.back_and_forward_pages {
            app.manage(pages.clone());
        }
        let info = app.package_info();
        let about = self.about(info, app.config().bundle.copyright.clone());
        // macOS would name About, Hide and Quit after the program's file; the app's own name is the one it shows.
        let name = &info.name;
        let mut first = SubmenuBuilder::new(app, name).about_with_text(format!("About {name}"), Some(about));
        if crate::updates::configured(app.config()) {
            first = first.item(&update_item(app)?);
        }
        first = first.separator();
        if let Some(id) = self.settings_item() {
            first = first.item(&MenuItemBuilder::with_id(id, "Settings…").accelerator("CmdOrCtrl+,").build(app)?).separator();
        }
        first = first.services().separator().hide_with_text(format!("Hide {name}")).hide_others().show_all().separator();
        if self.sign_out {
            first = first.item(&MenuItemBuilder::with_id(SIGN_OUT_ITEM, "Sign Out").build(app)?).separator();
        }
        let first = first.quit_with_text(format!("Quit {name}")).build()?;
        let file = SubmenuBuilder::with_id(app, FILE_MENU, "File").close_window().build()?;
        let find = self.find_items(app)?;
        let find = SubmenuBuilder::with_id(app, crate::find::FIND_MENU, "Find")
            .items(&find.iter().map(|item| item as &dyn tauri::menu::IsMenuItem<R>).collect::<Vec<_>>())
            .build()?;
        let edit = SubmenuBuilder::new(app, "Edit")
            .undo()
            .redo()
            .separator()
            .cut()
            .copy()
            .paste()
            .select_all()
            .separator()
            .item(&find)
            .build()?;
        let zoom = crate::zoom_items(app)?;
        let view = SubmenuBuilder::with_id(app, VIEW_MENU, "View")
            .items(&zoom.each_ref().map(|item| item as &dyn tauri::menu::IsMenuItem<R>))
            .separator()
            .item(&MenuItemBuilder::with_id(RELOAD_ITEM, "Reload").accelerator("CmdOrCtrl+R").build(app)?)
            .separator()
            .fullscreen_with_text("Enter Full Screen")
            .build()?;
        let history = crate::history_items(app)?;
        let history = SubmenuBuilder::with_id(app, HISTORY_MENU, "History")
            .items(&history.each_ref().map(|item| item as &dyn tauri::menu::IsMenuItem<R>))
            .build()?;
        // Under Tauri's id, macOS lists the app's windows in it.
        let window = SubmenuBuilder::with_id(app, WINDOW_SUBMENU_ID, "Window")
            .minimize()
            .maximize_with_text("Zoom")
            .separator()
            .bring_all_to_front()
            .build()?;
        MenuBuilder::new(app).items(&[&first, &file, &edit, &view, &history, &window]).build()
    }
}

/// Check for Updates…, for an app that builds its own menu instead of `AppMenu`, which adds it after About when the
/// app's tauri.conf.json has plugins.updater. The plugin carries it out, and its words follow the update: checking, up
/// to date, Update to the version found, installing, or failed.
pub fn update_item<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<MenuItem<R>> {
    use crate::updates::{keep_menu_item, update_item_text, UpdateItem, UPDATE_ITEM};
    let (text, enabled) = update_item_text(UpdateItem::Check);
    let item = MenuItemBuilder::with_id(UPDATE_ITEM, text).enabled(enabled).build(app)?;
    keep_menu_item(app, item.clone());
    Ok(item)
}

/// The page's name for a menu item it carries out, or None for an item that is not the page's.
pub(crate) fn page_command(id: &str) -> Option<&'static str> {
    match id {
        SETTINGS_ITEM => Some(SETTINGS),
        SIGN_OUT_ITEM => Some(SIGN_OUT),
        FIND_HANDED_TO_PAGE_ITEM => Some(FIND),
        _ => None,
    }
}

/// The script that hands the page `command`.
pub(crate) fn page_script(command: &str) -> String {
    format!("window.dispatchEvent(new CustomEvent({MENU_EVENT:?}, {{ detail: {command:?} }}));")
}

/// Settings or Sign Out, the last one chosen, with when: a page hears `MENU_EVENT` only once its code listens, so one
/// chosen while the page loads, or while the start page still waits for the site, would do nothing. It is put on the page
/// as it is chosen, and on each page of the site that loads in the ten seconds after, and the page takes it once
/// (index.ts). The window is not told that it did, so a page on a kit older than this, which never reads it, is never
/// handed one twice. What a page took is noted where only pages of its own address read it, so one chosen on a page at
/// another address, such as a subdomain's, is that page's alone, and no page there is handed one chosen before it.
#[derive(Default)]
pub(crate) struct KeptChoice(Mutex<Option<Kept>>);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Kept {
    command: &'static str,
    /// When it was chosen, by which a page knows a choice it took already.
    chosen: SystemTime,
    /// Whether no page has been handed it yet, since the one there as it was chosen was about to be replaced, as after
    /// Reload with the site slow to answer: what that page did with it would go with the page.
    waiting: bool,
}

/// What becomes of a choice waiting for a page, each time the window looks (`KeptChoice::look`).
#[derive(Debug, PartialEq, Eq)]
enum Look {
    /// The next page is still on its way.
    Wait,
    /// None came, so the page that stayed is handed it.
    HandOver,
    /// Its ten seconds are over, and it is forgotten.
    Forgotten,
    /// A page has it, or another choice took its place.
    Over,
}

impl KeptChoice {
    /// Keeps `command`, chosen at `now`, in place of any kept before it; `waiting` when the page there is about to go.
    fn keep(&self, command: &'static str, now: SystemTime, waiting: bool) {
        *self.0.lock().unwrap() = Some(Kept { command, chosen: now, waiting });
    }

    /// Forgets the choice kept, and answers the script that takes it off the page.
    fn forget(&self) -> String {
        *self.0.lock().unwrap() = None;
        format!("window.{MENU_KEPT_FLAG} = null;")
    }

    /// The choice kept, for a page that begins at `now`, while it is not ten seconds old.
    fn for_page(&self, now: SystemTime) -> Option<(&'static str, SystemTime)> {
        let mut kept = self.0.lock().unwrap();
        let kept = kept.as_mut().filter(|kept| kept.lives(now))?;
        kept.waiting = false;
        Some((kept.command, kept.chosen))
    }

    /// Looks at the choice made at `chosen` while it waits for a page. `stayed` says that no page has been on its way for
    /// two looks in a row: one that arrives between them has begun, and taken the choice, by the second.
    fn look(&self, chosen: SystemTime, now: SystemTime, stayed: bool) -> Look {
        let mut kept = self.0.lock().unwrap();
        let Some(kept) = kept.as_mut().filter(|kept| kept.chosen == chosen && kept.waiting) else { return Look::Over };
        if !kept.lives(now) {
            kept.waiting = false;
            return Look::Forgotten;
        }
        if !stayed {
            return Look::Wait;
        }
        kept.waiting = false;
        Look::HandOver
    }
}

impl Kept {
    fn lives(&self, now: SystemTime) -> bool {
        now.duration_since(self.chosen).is_ok_and(|age| age < KEPT_FOR)
    }
}

/// How far along WebKit says a load is until its page takes the place of the one before it.
const NOT_ARRIVED: f64 = 0.1;

/// Whether the page in `window` is about to be replaced: another is loading and the site has not answered with it. Called
/// on the main thread, where the window answers before this goes on.
fn leaving<R: Runtime>(window: &tauri::WebviewWindow<R>) -> bool {
    let (sent, answer) = std::sync::mpsc::channel();
    let _ = window.with_webview(move |platform| {
        use objc2::msg_send;
        use objc2::runtime::AnyObject;
        // SAFETY: the WKWebView, held by wry for as long as this closure runs; the pointer is not kept past it.
        let Some(view) = (unsafe { (platform.inner() as *const AnyObject).as_ref() }) else { return };
        let (loading, progress): (bool, f64) = unsafe { (msg_send![view, isLoading], msg_send![view, estimatedProgress]) };
        let _ = sent.send(loading && progress <= NOT_ARRIVED);
    });
    answer.try_recv().unwrap_or(false)
}

/// Whether the page in `window` is at another address than the site's (`Site::elsewhere`).
fn elsewhere<R: Runtime>(window: &tauri::WebviewWindow<R>, site: &crate::Site) -> bool {
    window.url().is_ok_and(|url| site.elsewhere(&url, window.app_handle().config().build.dev_url.as_ref()))
}

/// How often the window looks whether the page a choice waits for is still on its way.
const LOOK_EVERY: Duration = Duration::from_millis(100);

/// Follows `command`, chosen at `chosen` while the main window's page was about to be replaced, until the page that
/// replaces it is handed it (`page_began`). When none comes, as with the site out of reach, the page that stayed is.
fn follow<R: Runtime>(app: &AppHandle<R>, site: &crate::Site, command: &'static str, chosen: SystemTime) {
    log::info!("{command} waits for the page on its way to the window");
    let (app, site) = (app.clone(), site.clone());
    std::thread::spawn(move || {
        let mut left_before = true;
        loop {
            std::thread::sleep(LOOK_EVERY);
            let (sent, answer) = std::sync::mpsc::channel();
            let (looking, site) = (app.clone(), site.clone());
            let asked = app.run_on_main_thread(move || {
                let Some(window) = looking.get_webview_window(crate::MAIN) else { return };
                let leaves = leaving(&window);
                let kept = looking.state::<KeptChoice>();
                let look = kept.look(chosen, SystemTime::now(), !leaves && !left_before);
                if look == Look::HandOver {
                    log::info!("no page of the site came, so {command} goes to the one in the window");
                    if elsewhere(&window, &site) {
                        kept.forget();
                    }
                    let _ = window.eval(format!("{} {}", kept_script(command, chosen), page_script(command)));
                }
                if look == Look::Forgotten {
                    log::info!("no page came in ten seconds, so {command} is forgotten");
                }
                let _ = sent.send((leaves, look));
            });
            // With no answer the window or the app is gone.
            let Some((leaves, Look::Wait)) = asked.ok().and_then(|()| answer.recv().ok()) else { return };
            left_before = leaves;
        }
    });
}

/// The script that puts `command`, chosen at `chosen`, on the page, with its times in milliseconds since 1970 as the
/// page's own clock gives them.
fn kept_script(command: &str, chosen: SystemTime) -> String {
    let chosen = chosen.duration_since(UNIX_EPOCH).unwrap_or_default().as_millis();
    let until = chosen + KEPT_FOR.as_millis();
    format!("window.{MENU_KEPT_FLAG} = {{ item: {command:?}, chosen: {chosen}, until: {until} }};")
}

/// A page has begun to load in the main window: when it is the site's, Settings or Sign Out chosen in the ten seconds before is put on it, and it
/// is told, since its code may listen by the time this reaches it.
pub(crate) fn page_began<R: Runtime>(webview: &Webview<R>, site: &crate::Site, url: &tauri::Url) {
    if !site.on_site(url) {
        return;
    }
    let Some((command, chosen)) = webview.app_handle().try_state::<KeptChoice>().and_then(|kept| kept.for_page(SystemTime::now())) else { return };
    log::info!("{command} was chosen just before this page began to load, keeping it there in case no page took it");
    let _ = webview.eval(format!("{} window.dispatchEvent(new Event({MENU_KEPT_EVENT:?}));", kept_script(command, chosen)));
}

/// Which way Back or Forward moves the page.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Way {
    Back,
    Forward,
}

impl Way {
    pub(crate) fn of(id: &str) -> Option<Way> {
        match id {
            BACK_ITEM => Some(Way::Back),
            FORWARD_ITEM => Some(Way::Forward),
            _ => None,
        }
    }

    pub(crate) fn title(self) -> &'static str {
        match self {
            Way::Back => "Back",
            Way::Forward => "Forward",
        }
    }

    /// The key of its shortcut with ⌘, as macOS holds it, by which the menu check knows the kit's item (menu_check.rs).
    pub(crate) fn key(self) -> &'static str {
        match self {
            Way::Back => "[",
            Way::Forward => "]",
        }
    }

    /// The line logged once it is chosen, which the release's menu check requires (names.ts).
    pub(crate) fn chosen_line(self) -> String {
        match self {
            Way::Back => "Back chosen, going back a page".into(),
            Way::Forward => "Forward chosen, going forward a page".into(),
        }
    }
}

/// Moves the window's page back or forward a page as the browser's buttons do, through the web view's own list of the
/// pages it has shown, its in-page moves included: Tauri passes no such call on, so it is made on the live WKWebView,
/// as iphone.rs turns on the swipe. With nothing that way it does nothing, as Safari does, and says so.
fn go<R: Runtime>(window: &tauri::WebviewWindow<R>, way: Way) {
    log::info!("{}{}", way.chosen_line(), crate::front::named(window.label()));
    let reached = window.with_webview(move |platform| {
        use objc2::msg_send;
        use objc2::runtime::AnyObject;
        // The WKWebView, held by wry for as long as this closure runs; the pointer is not kept past it.
        let Some(view) = (unsafe { (platform.inner() as *const AnyObject).as_ref() }) else { return };
        let can: bool = match way {
            Way::Back => unsafe { msg_send![view, canGoBack] },
            Way::Forward => unsafe { msg_send![view, canGoForward] },
        };
        if !can {
            log::info!("{} did nothing: the page has nothing to go {} to", way.title(), if way == Way::Back { "back" } else { "forward" });
            return;
        }
        // Each answers the navigation it started, which nothing here needs.
        let _: *mut AnyObject = match way {
            Way::Back => unsafe { msg_send![view, goBack] },
            Way::Forward => unsafe { msg_send![view, goForward] },
        };
    });
    if reached.is_err() {
        log::warn!("could not reach the window's web view to go {}", if way == Way::Back { "back" } else { "forward" });
    }
}

/// Carries out the plugin's own menu items: Reload, Back and Forward in the window in front, or nothing with the kit's
/// Settings window there; the kit's Settings window; and Settings, Sign Out and Find… handed to the page. Settings and Sign
/// Out are the main window's page's, brought forward since each can be chosen with it closed; Find… goes to the page of the
/// window in front, a popup's too, and closes the find bar first, so the page's own search takes the keys. The zoom is `change_zoom`'s.
/// It runs inside the plugin's event handler, where no window may be built (`settings::open_after_event`).
pub(crate) fn menu_event<R: Runtime>(app: &AppHandle<R>, id: &str, site: &crate::Site) {
    if id == SETTINGS_WINDOW_ITEM {
        log::info!("Settings chosen from the menu, opening the kit's Settings window");
        // Only the last of two choices happens, so a Sign Out no page has taken yet is forgotten.
        if let (Some(kept), Some(window)) = (app.try_state::<KeptChoice>(), app.get_webview_window(crate::MAIN)) {
            let _ = window.eval(kept.forget());
        }
        crate::settings::open_after_event(app);
        return;
    }
    let way = Way::of(id);
    if id == RELOAD_ITEM || way.is_some() {
        let front = crate::front::label(app);
        let Some(label) = crate::front::moved(front.as_deref()) else {
            log::info!("{} chosen with Settings in front, so it does nothing", way.map_or("Reload", Way::title));
            return;
        };
        let Some(window) = app.get_webview_window(label) else { return };
        if let Some(way) = way {
            go(&window, way);
        } else {
            log::info!("Reload chosen, reloading the page{}", crate::front::named(label));
            let _ = window.reload();
        }
        return;
    }
    let Some(command) = page_command(id) else { return };
    let front = if command == FIND { crate::front::label(app) } else { None };
    let label = crate::front::searched(front.as_deref());
    let Some(window) = app.get_webview_window(label) else { return };
    log::info!("{command} chosen from the menu, bringing the window forward and handing it to the page{}", crate::front::named(label));
    if label == crate::MAIN {
        crate::show(app);
    }
    if command == FIND {
        // Sent ahead of the script, which runs after it: both reach the web view in the order sent.
        crate::find::close_for_the_page(&window);
        let _ = window.eval(page_script(command));
        return;
    }
    let (chosen, waiting) = (SystemTime::now(), leaving(&window));
    if let Some(kept) = app.try_state::<KeptChoice>() {
        kept.keep(command, chosen, waiting);
        if waiting {
            follow(app, site, command, chosen);
            return;
        }
        if elsewhere(&window, site) {
            kept.forget();
        }
    }
    // Kept first, on the page before the page hears of it, so a page that listens takes it and none takes it again.
    let _ = window.eval(format!("{} {}", kept_script(command, chosen), page_script(command)));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn about_shows_the_version_and_the_commit_the_build_was_made_from() {
        let info = tauri::PackageInfo {
            name: "Example".into(),
            version: "1.4.0".parse().unwrap(),
            authors: "",
            description: "",
            crate_name: "example",
        };
        let about = AppMenu::new().commit("3f2a9c1").about(&info, None);
        assert_eq!(about.name.as_deref(), Some("Example"));
        assert_eq!(about.version.as_deref(), Some("1.4.0"));
        assert_eq!(about.short_version.as_deref(), Some("3f2a9c1"));
        assert_eq!(AppMenu::new().about(&info, None).short_version, None);
    }

    #[test]
    fn the_settings_window_item_opens_the_kits_window_and_settings_still_goes_to_the_page() {
        assert_eq!(AppMenu::new().settings_item(), None);
        assert_eq!(AppMenu::new().settings().settings_item(), Some(SETTINGS_ITEM));
        assert_eq!(AppMenu::new().settings_window().settings_item(), Some(SETTINGS_WINDOW_ITEM));
        // The later call wins, so an app never has two Settings… items.
        assert_eq!(AppMenu::new().settings().settings_window().settings_item(), Some(SETTINGS_WINDOW_ITEM));
        assert_eq!(AppMenu::new().settings_window().settings().settings_item(), Some(SETTINGS_ITEM));
        // Open at login by default is the kit's window's, whose switch turns it off.
        let by_default = AppMenu::new().open_at_login_by_default();
        assert_eq!(by_default.settings_item(), Some(SETTINGS_WINDOW_ITEM));
        assert!(by_default.open_at_login_by_default);
        assert!(AppMenu::new().settings().open_at_login_by_default().open_at_login_by_default);
        assert!(by_default.clone().settings_window().open_at_login_by_default);
        let handed_to_the_page = by_default.settings();
        assert_eq!(handed_to_the_page.settings_item(), Some(SETTINGS_ITEM));
        assert!(!handed_to_the_page.open_at_login_by_default, "never on with no switch to turn it off");
        // The kit's window is the plugin's to open, never handed to the page.
        assert_eq!(page_command(SETTINGS_WINDOW_ITEM), None);
    }

    // Each item the plugin carries out, chosen the way Tauri hands a choice out: inside its run loop, under its lock on
    // the plugins, through the plugin's own event handler. A window built there waits on that lock forever, which is how
    // Settings… froze the app in 0.71.0. About, Services, Hide, Quit, Close Window, the Edit items, Enter Full Screen and
    // Window's items are macOS's own, which send Tauri no event at all (tests/menu.rs holds that they are there).

    use crate::test_support::{choose_from_menu, Folder};
    use tauri::Manager;

    /// Whether the app's thread logged `line`.
    fn logged(lines: &[String], line: &str) -> bool {
        lines.iter().any(|logged| logged == line)
    }

    #[test]
    fn settings_from_the_menu_opens_the_kits_settings_window_without_freezing_the_app() {
        let opened = choose_from_menu(SETTINGS_WINDOW_ITEM, |_| {}, |app, lines| {
            let window = app.get_webview_window(crate::SETTINGS_WINDOW)?;
            logged(lines, "Settings opened").then(|| window.url().unwrap().to_string())
        });
        assert_eq!(opened, "tauri://localhost/settings.html");
    }

    #[test]
    fn settings_and_sign_out_from_the_menu_are_handed_to_the_page() {
        for (item, command) in [(SETTINGS_ITEM, SETTINGS), (SIGN_OUT_ITEM, SIGN_OUT)] {
            let line = format!("{command} chosen from the menu, bringing the window forward and handing it to the page");
            choose_from_menu(item, |_| {}, move |_, lines| logged(lines, &line).then_some(()));
        }
    }

    #[test]
    fn back_and_forward_from_the_menu_move_the_page_without_freezing_the_app() {
        // The mock runtime has no web view to move, so this holds that each reaches the window and says so; the move
        // itself is tests/back_forward.rs's, in a real web view.
        for (item, way) in [(BACK_ITEM, Way::Back), (FORWARD_ITEM, Way::Forward)] {
            let line = way.chosen_line();
            choose_from_menu(item, |_| {}, move |_, lines| logged(lines, &line).then_some(()));
        }
        assert_eq!(Way::of(RELOAD_ITEM), None);
        assert_eq!(page_command(BACK_ITEM), None);
    }

    #[test]
    fn reload_from_the_menu_reloads_the_page() {
        choose_from_menu(RELOAD_ITEM, |_| {}, |_, lines| logged(lines, "Reload chosen, reloading the page").then_some(()));
    }

    /// Chooses a zoom item in an app whose saved zoom is `saved`, and answers the zoom the window keeps and the one
    /// saved for the next launch.
    fn zoom_from_the_menu(item: &'static str, saved: f64, name: &str) -> (f64, f64) {
        let folder = Folder::new(name);
        crate::mac::save_zoom(&folder.0, saved).unwrap();
        let data = folder.0.clone();
        choose_from_menu(
            item,
            move |context| {
                context.config_mut().app.app_directories_override =
                    Some(tauri::utils::config::AppDirectoriesOverride::Root(data));
            },
            |app, lines| {
                let zoom = (*app.state::<crate::MacWindow>().zoom.lock().unwrap())?;
                let saved = crate::mac::saved_zoom(&app.path().app_data_dir().unwrap());
                logged(lines, &format!("zoomed to {zoom}, saved for the next launch")).then_some((zoom, saved))
            },
        )
    }

    #[test]
    fn the_zoom_items_from_the_menu_zoom_the_page_and_keep_it_for_the_next_launch() {
        assert_eq!(zoom_from_the_menu(crate::mac::ZOOM_IN, 1.0, "zoom-in"), (1.15, 1.15));
        assert_eq!(zoom_from_the_menu(crate::mac::ZOOM_OUT, 1.0, "zoom-out"), (0.85, 0.85));
        assert_eq!(zoom_from_the_menu(crate::mac::ACTUAL_SIZE, 1.5, "actual-size"), (1.0, 1.0));
    }

    #[test]
    fn find_find_next_and_find_previous_from_the_menu_reach_the_find_bar() {
        // tests/find.rs holds what each does in a real web view; the mocked runtime has none, so this holds that the
        // plugin takes each choice, under Tauri's lock, without freezing.
        for (item, line) in [
            (crate::find::FIND_ITEM, "Find chosen, opening the find bar"),
            (crate::find::FIND_NEXT_ITEM, "Find Next chosen"),
            (crate::find::FIND_PREVIOUS_ITEM, "Find Previous chosen"),
        ] {
            choose_from_menu(item, |_| {}, move |_, lines| logged(lines, line).then_some(()));
            assert_eq!(page_command(item), None, "the page never hears of {item}");
        }
    }

    #[test]
    fn check_for_updates_from_the_menu_answers_in_a_build_that_is_not_the_installed_app() {
        // A test is never the installed app, which is the only build that asks the releases (updates.rs).
        let line = "Check for Updates chosen, but this build is not the installed app, so it never asks the releases";
        choose_from_menu(crate::updates::UPDATE_ITEM, |_| {}, move |_, lines| logged(lines, line).then_some(()));
    }

    #[test]
    fn an_item_the_app_adds_itself_passes_through_the_plugin_untouched() {
        let lines = choose_from_menu("example-own-item", |_| {}, |app, lines| {
            Some((app.webview_windows().into_keys().collect::<Vec<_>>(), lines.to_vec()))
        });
        assert_eq!(lines.0, [crate::MAIN.to_string()]);
        assert!(!lines.1.iter().any(|line| line.contains("chosen") || line.contains("zoomed")), "{:?}", lines.1);
    }

    #[test]
    fn the_last_of_settings_and_sign_out_is_kept_ten_seconds_for_a_page_still_loading() {
        let at = |millis: u64| UNIX_EPOCH + Duration::from_millis(millis);
        let kept = KeptChoice::default();
        assert_eq!(kept.for_page(at(1_000)), None);
        kept.keep(SIGN_OUT, at(1_000), false);
        assert_eq!(kept_script(SIGN_OUT, at(1_000)), r#"window.__APP_KIT_MENU_KEPT__ = { item: "sign-out", chosen: 1000, until: 11000 };"#);
        assert_eq!(kept.for_page(at(1_000)), Some((SIGN_OUT, at(1_000))));
        kept.keep(SETTINGS, at(4_000), false);
        assert_eq!(kept.for_page(at(13_999)), Some((SETTINGS, at(4_000))), "the last one alone, with its own ten seconds");
        assert_eq!(kept.for_page(at(14_000)), None, "ten seconds on it is forgotten");
        kept.keep(SIGN_OUT, at(20_000), false);
        assert_eq!(kept.forget(), "window.__APP_KIT_MENU_KEPT__ = null;");
        assert_eq!(kept.for_page(at(20_001)), None);
    }

    #[test]
    fn one_chosen_as_the_page_was_about_to_go_waits_for_the_next_page_or_goes_to_the_one_that_stayed() {
        let at = |millis: u64| UNIX_EPOCH + Duration::from_millis(millis);
        let kept = KeptChoice::default();
        kept.keep(SIGN_OUT, at(1_000), true);
        assert_eq!(kept.look(at(1_000), at(1_100), false), Look::Wait);
        assert_eq!(kept.for_page(at(1_150)), Some((SIGN_OUT, at(1_000))));
        assert_eq!(kept.look(at(1_000), at(1_200), true), Look::Over, "the page that came has it");

        kept.keep(SIGN_OUT, at(2_000), true);
        assert_eq!(kept.look(at(2_000), at(2_200), true), Look::HandOver);
        assert_eq!(kept.look(at(2_000), at(2_300), true), Look::Over, "handed over once");

        kept.keep(SIGN_OUT, at(3_000), true);
        kept.keep(SETTINGS, at(3_050), true);
        assert_eq!(kept.look(at(3_000), at(3_100), true), Look::Over, "only the last one chosen happens");
        assert_eq!(kept.look(at(3_050), at(13_050), true), Look::Forgotten);
    }

    #[test]
    fn the_kits_settings_window_chosen_after_sign_out_forgets_it() {
        // The mocked runtime loads no page, so this holds what the window keeps; tests/kept_choice.rs holds what a page
        // does with it.
        let kept = choose_from_menu(SIGN_OUT_ITEM, |_| {}, |app, _| {
            let kept = || app.state::<KeptChoice>().for_page(SystemTime::now()).map(|(command, _)| command);
            let before = kept();
            menu_event(app, SETTINGS_WINDOW_ITEM, &crate::Site::new("https://app.example.com".parse().unwrap()));
            Some((before, kept()))
        });
        assert_eq!(kept, (Some(SIGN_OUT), None));
    }

    #[test]
    fn settings_and_sign_out_go_to_the_page_and_nothing_else_does() {
        assert_eq!(page_command(SETTINGS_ITEM), Some("settings"));
        assert_eq!(page_command(SIGN_OUT_ITEM), Some("sign-out"));
        assert_eq!(page_command(RELOAD_ITEM), None);
        assert_eq!(page_command(crate::mac::ZOOM_IN), None);
        assert_eq!(
            page_script("sign-out"),
            r#"window.dispatchEvent(new CustomEvent("app-kit-menu", { detail: "sign-out" }));"#
        );
    }
}
